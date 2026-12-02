// -----------------------------------------------------------------------------
// Device orchestration: discovery, polling, commands and camera images.
//
// This module bridges the FreeboxClient (raw API) and the Gladys SDK. It holds
// no connection state of its own: the FreeboxClient instance and the app token
// getter are injected by index.js.
// -----------------------------------------------------------------------------

import {
  createLogger,
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
} from '@gladysassistant/integration-sdk';
import {
  buildServerDevice,
  convertDevice,
  convertPlayer,
  getPlayerBaseUrl,
  readConnection,
  readServerExtras,
} from './freebox/convert.js';
import { readFtth, readSystem } from './freebox/read.js';
import { readValues, writeValues, COVER_STATE } from './freebox/deviceMapping.js';
import { captureCameraImage } from './freebox/camera.js';
import { PLAYER, SERVER } from './freebox/constants.js';
import { toPublishedDevice, toNativeId, forLog } from './externalId.js';

const logger = createLogger({ name: 'freebox-devices' });

// A home command is tried twice: the Freebox home system drops a write now and
// then, mostly towards io-homecontrol shutters. Both attempts and the pause
// between them fit in the 5 s the core waits for the acknowledgement, hence
// the request timeout well below the default 10 s.
const WRITE_ATTEMPTS = 2;
const WRITE_TIMEOUT_MS = 1800;
const WRITE_RETRY_DELAY_MS = 400;

// Gladys television feature types -> Freebox player media commands, sent to
// `/control/mediactrl`. These act on the MEDIA currently played: "next" is the
// next track/chapter, never the next TV channel (zapping goes through `open`).
//
// Only the commands listed by the official documentation are used here. Note
// there is NO separate `play` / `pause`: the API exposes the single
// `play_pause` toggle, which both Gladys features therefore share.
// @see https://dev.freebox.fr/sdk/os/player/ ("Control the active media player")
const MEDIA_COMMANDS = {
  [DEVICE_FEATURE_TYPES.TELEVISION.PLAY]: 'play_pause',
  [DEVICE_FEATURE_TYPES.TELEVISION.PAUSE]: 'play_pause',
  [DEVICE_FEATURE_TYPES.TELEVISION.STOP]: 'stop',
  [DEVICE_FEATURE_TYPES.TELEVISION.PREVIOUS]: 'prev',
  [DEVICE_FEATURE_TYPES.TELEVISION.NEXT]: 'next',
  // Undocumented, but reported working on a Devialet player: the doc lists them
  // as `PlayerStatusCapabilities` fields without exposing them as mediactrl
  // commands. Kept because they work, unlike the equally undocumented
  // `play`/`pause` they used to sit next to.
  [DEVICE_FEATURE_TYPES.TELEVISION.REWIND]: 'seek_backward',
  [DEVICE_FEATURE_TYPES.TELEVISION.FORWARD]: 'seek_forward',
};

// Gladys television feature types -> Freebox remote control keys, sent to
// `/control/remote`.
//
// WARNING: this endpoint is NOT in the official Freebox API documentation —
// which describes only `status`, `mediactrl`, `volume` and `open` — so these
// keys come from community reverse engineering and may break without notice.
// They are kept because they are the only way to reach the navigation keys
// (arrows, OK, back) that no documented endpoint exposes.
// @see https://github.com/Aymkdn/assistant-freebox-cloud/wiki/Player-API
const REMOTE_KEYS = {
  [DEVICE_FEATURE_TYPES.TELEVISION.CHANNEL_UP]: 'prgm_inc',
  [DEVICE_FEATURE_TYPES.TELEVISION.CHANNEL_DOWN]: 'prgm_dec',
  [DEVICE_FEATURE_TYPES.TELEVISION.SOURCE]: 'tv',
  [DEVICE_FEATURE_TYPES.TELEVISION.MENU]: 'home',
  [DEVICE_FEATURE_TYPES.TELEVISION.GUIDE]: 'epg',
  [DEVICE_FEATURE_TYPES.TELEVISION.INFO]: 'info',
  [DEVICE_FEATURE_TYPES.TELEVISION.UP]: 'up',
  [DEVICE_FEATURE_TYPES.TELEVISION.DOWN]: 'down',
  [DEVICE_FEATURE_TYPES.TELEVISION.LEFT]: 'left',
  [DEVICE_FEATURE_TYPES.TELEVISION.RIGHT]: 'right',
  [DEVICE_FEATURE_TYPES.TELEVISION.ENTER]: 'ok',
  [DEVICE_FEATURE_TYPES.TELEVISION.RETURN]: 'back',
  [DEVICE_FEATURE_TYPES.TELEVISION.RECORD]: 'rec',
};

/**
 * Build the full list of Gladys devices discovered on the Freebox
 * (home-automation devices + players). Published as-is with
 * publishDiscoveredDevices(): the user picks which ones to create in Gladys.
 * External ids are prefixed with `ext:<selector>:` as the core requires.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @returns {Promise<object[]>} Gladys devices.
 * @example
 * const devices = await buildDiscoveredDevices(gladys, client, appToken);
 */
export async function buildDiscoveredDevices(gladys, client, appToken) {
  const devices = [];

  let homeDevices = [];
  try {
    homeDevices = await client.loadDevices(appToken);
  } catch (e) {
    logger.error('Unable to load Freebox home devices', e);
  }
  homeDevices.forEach((device) => {
    try {
      devices.push(convertDevice(device));
    } catch (e) {
      logger.error('Error converting Freebox device', e);
    }
  });

  let players = [];
  try {
    players = await client.loadPlayers(appToken);
  } catch (e) {
    logger.warn('Unable to load Freebox players (check the "player" permission in Freebox OS)');
    logger.debug(e);
  }
  players.forEach((player) => {
    try {
      devices.push(convertPlayer(player));
    } catch (e) {
      logger.error(
        `Error converting Freebox player "${player && player.device_name}": ${e.message}`,
      );
      logger.debug(e);
    }
  });

  // The internet connection of the box: always readable once paired, whatever
  // permissions the user ticked. The system state only adds the temperature
  // sensors, the fiber status the optical power: a box that answers neither
  // (a DSL line has no fiber module) still gets its server device.
  let system = null;
  try {
    system = readSystem(await client.loadSystem(appToken));
  } catch (e) {
    logger.warn(`Unable to read the Freebox system state: ${e.message}`);
  }
  let ftth = null;
  try {
    ftth = readFtth(await client.loadFtthStatus(appToken));
  } catch (e) {
    logger.debug(`No Freebox fiber status: ${e.message}`);
  }
  devices.push(buildServerDevice(system, ftth));

  logger.info(`Freebox discovery: ${devices.length} device(s) built`);

  const published = devices.map((device) => toPublishedDevice(gladys, device));

  // A duplicated selector makes the core reject the device creation with a
  // generic error, so surface it here rather than at creation time.
  const selectors = new Map();
  published.forEach((device) => {
    [
      { selector: device.selector, label: device.name },
      ...(device.features || []).map((f) => ({
        selector: f.selector,
        label: `${device.name}/${f.name}`,
      })),
    ].forEach(({ selector, label }) => {
      if (!selector) {
        return;
      }
      if (selectors.has(selector)) {
        logger.warn(
          `Freebox: duplicated selector "${selector}" (${selectors.get(selector)} and ${label}) — ` +
            `the core will refuse to create one of them.`,
        );
      }
      selectors.set(selector, label);
    });
  });

  logger.debug(`Freebox published payload: ${JSON.stringify(published)}`);

  return published;
}

/**
 * Return the device with its features, fetching them when the core sent a
 * bare device.
 *
 * The core sends the poll/setValue payload without `features` (nor `name` and
 * `model`), so a handler relying on `device.features` — reading a value,
 * finding the shutter position endpoint — silently does nothing. The SDK keeps
 * a local copy of the devices, refreshed on connection and on every
 * creation/update, so resolve against it and fall back on a fetch.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {object} device - The device received from the core.
 * @returns {Promise<object>} The device, with its features when available.
 * @example
 * const full = await withFeatures(gladys, device);
 */
async function withFeatures(gladys, device) {
  if ((device.features || []).length > 0) {
    return device;
  }

  const findInCache = () =>
    (gladys.devices || []).find((d) => d.external_id === device.external_id);

  let known = findInCache();
  if (!known || (known.features || []).length === 0) {
    // Not in the cache yet (device created while we were running): refresh it.
    try {
      await gladys.getDevices();
      known = findInCache();
    } catch (e) {
      logger.warn(`Freebox: unable to refresh the devices from Gladys: ${e.message}`);
    }
  }

  if (!known || (known.features || []).length === 0) {
    logger.warn(
      `Freebox: "${device.external_id}" has no feature, neither in the poll payload nor in Gladys`,
    );
    return device;
  }

  // Spreading the core payload last would put its `undefined` name/model back
  // over the cached ones, so only keep the keys it actually carries.
  const provided = Object.fromEntries(
    Object.entries(device).filter(([, v]) => v !== undefined && v !== null),
  );
  return { ...known, ...provided, features: known.features };
}

/**
 * Poll a Gladys device: read its current values and publish the states.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {object} device - The Gladys device to poll.
 * @returns {Promise<void>} Resolves when polled.
 * @example
 * await pollDevice(gladys, client, appToken, device);
 */
export async function pollDevice(gladys, client, appToken, rawDevice) {
  // The device external_id is prefixed with `ext:<selector>:`; parse the native
  // Freebox id ("freebox:{nodeId}...") to extract the node.
  const [prefix, nodeId] = toNativeId(gladys, rawDevice.external_id).split(':');
  if (prefix !== 'freebox') {
    throw new Error(`Freebox device external_id is invalid: "${rawDevice.external_id}"`);
  }

  // The core polls with a bare device: without its features there is nothing
  // to read and nothing to publish.
  const device = await withFeatures(gladys, rawDevice);

  if (nodeId === PLAYER.EXTERNAL_ID_SEGMENT) {
    await pollPlayer(gladys, client, appToken, device);
    return;
  }

  if (nodeId === SERVER.EXTERNAL_ID_SEGMENT) {
    await pollServer(gladys, client, appToken, device);
    return;
  }

  // Cameras are NOT captured here: an ffmpeg snapshot takes ~5s and the poll
  // ack deadline is only 5s. Camera images are pushed by a dedicated loop
  // (startCameraPush) and served fresh on demand through onGetImage (15s ack).
  const hasCamera = (device.features || []).some(
    (f) => f.category === DEVICE_FEATURE_CATEGORIES.CAMERA,
  );
  if (hasCamera) {
    return;
  }

  const data = await client.loadNodeValues(appToken, nodeId);
  const valuesByEndpoint = {};
  data.forEach((endpoint) => {
    valuesByEndpoint[endpoint.ep_id] = endpoint.value;
  });

  // What the box answered, endpoint by endpoint, with the type of each value:
  // a `null` here means the Freebox itself has no value, which is a different
  // problem from an endpoint we failed to read.
  logger.debug(
    `Freebox poll node ${nodeId}: ${data.length} endpoint(s) read from the box -> ` +
      data
        .map((e) => `ep${e.ep_id}(${e.name || '?'})=${JSON.stringify(e.value)}:${typeof e.value}`)
        .join(' '),
  );

  logger.debug(
    `Freebox poll node ${nodeId}: ${(device.features || []).length} feature(s) on the device -> ` +
      (device.features || [])
        .map((f) => {
          const [, , ep] = toNativeId(gladys, f.external_id).split(':');
          return `ep${ep}("${f.name}",${f.category}/${f.type})`;
        })
        .join(' '),
  );

  // A feature whose endpoint is absent from the box answer can never get a
  // value: its external_id and the box disagree. Rare and always a bug, so it
  // stays visible without turning on debug.
  const orphans = (device.features || []).filter((f) => {
    if (f.category === DEVICE_FEATURE_CATEGORIES.CAMERA) {
      return false;
    }
    const [, , ep] = toNativeId(gladys, f.external_id).split(':');
    return !Object.prototype.hasOwnProperty.call(valuesByEndpoint, ep);
  });
  if (orphans.length > 0) {
    logger.warn(
      `Freebox poll node ${nodeId}: ${orphans.length} feature(s) have no matching endpoint ` +
        `on the box -> ${orphans.map((f) => `"${f.name}" (${forLog(gladys, f.external_id)})`).join(', ')}`,
    );
  }

  const states = [];
  (device.features || []).forEach((feature) => {
    // Camera image values are URLs, handled through the image channel above.
    if (feature.category === DEVICE_FEATURE_CATEGORIES.CAMERA) {
      return;
    }
    const [, , epId] = toNativeId(gladys, feature.external_id).split(':');
    const rawValue = valuesByEndpoint[epId];

    const reader = readValues[feature.category] && readValues[feature.category][feature.type];
    if (!reader) {
      logger.debug(
        `Freebox poll: no reader for "${feature.name}" (${feature.category}/${feature.type})`,
      );
      return;
    }
    const transformed = reader(rawValue);
    logger.debug(
      `Freebox poll: "${feature.name}" ep=${epId} raw=${JSON.stringify(rawValue)} ` +
        `(${feature.category}/${feature.type}) -> ${JSON.stringify(transformed)}`,
    );
    if (transformed === null || transformed === undefined) {
      return;
    }
    // Text features (the alarm panel state) travel in `text`, not `state`:
    // `state` is a numeric column and a string in the batch makes the core
    // reject EVERY state of the request, not just this one.
    if (typeof transformed === 'string') {
      states.push({ device_feature_external_id: feature.external_id, text: transformed });
      return;
    }
    states.push({ device_feature_external_id: feature.external_id, state: transformed });
  });

  if (states.length > 0) {
    try {
      // Changes only: every node is read twice a minute, and re-sending an
      // unchanged sensor each time would add a history point per poll and eat
      // into the 300 states per minute Gladys accepts from the integration — a
      // home with twenty sensors already reached half of it.
      const { count } = await gladys.publishChangedStates(states);
      logger.debug(
        `Freebox poll node ${nodeId}: ${count} of ${states.length} state(s) changed and published`,
      );
    } catch (e) {
      // A rejected batch is the difference between "the device is silent" and
      // "the core refused our payload": surface the reason instead of letting
      // the caller log a generic poll failure.
      logger.error(
        `Freebox poll node ${nodeId}: publishing ${states.length} state(s) failed ` +
          `[${e.status || '?'} ${e.code || '?'}]: ${e.message} — payload ${JSON.stringify(states)}`,
      );
      throw e;
    }
  } else {
    logger.debug(`Freebox poll node ${nodeId}: nothing to publish`);
  }
}

/**
 * Poll a Freebox Player device (power, volume, mute).
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {object} device - The player device.
 * @returns {Promise<void>} Resolves when polled.
 * @example
 * await pollPlayer(gladys, client, appToken, device);
 */
async function pollPlayer(gladys, client, appToken, device) {
  const playerBaseUrl = getPlayerBaseUrl({
    ...device,
    external_id: toNativeId(gladys, device.external_id),
  });
  const states = [];

  const pushState = (featureType, value) => {
    const feature = (device.features || []).find((f) => f.type === featureType);
    if (feature && value !== null && value !== undefined) {
      states.push({ device_feature_external_id: feature.external_id, state: value });
    }
  };

  const statusResponse = await client.playerRequest(appToken, { path: `${playerBaseUrl}/status/` });
  const powerState =
    statusResponse.data && statusResponse.data.result && statusResponse.data.result.power_state;
  pushState(DEVICE_FEATURE_TYPES.TELEVISION.BINARY, powerState === 'running' ? 1 : 0);

  // Volume is only reachable when the player is running.
  if (powerState === 'running') {
    try {
      const volumeResponse = await client.playerRequest(appToken, {
        path: `${playerBaseUrl}/control/volume`,
      });
      const result = (volumeResponse.data && volumeResponse.data.result) || {};
      if (result.volume !== undefined) {
        pushState(DEVICE_FEATURE_TYPES.TELEVISION.VOLUME, result.volume);
      }
      if (result.mute !== undefined) {
        pushState(DEVICE_FEATURE_TYPES.TELEVISION.VOLUME_MUTE, result.mute ? 1 : 0);
      }
    } catch (e) {
      logger.debug(
        `Freebox: unable to get volume of player "${forLog(gladys, device.external_id)}"`,
      );
      logger.debug(e);
    }
  }

  if (states.length > 0) {
    await gladys.publishChangedStates(states);
  }
}

/**
 * Poll the Freebox Server device: state of the internet connection and rates,
 * and the Wi-Fi, temperatures and fiber power when the device carries them.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {object} device - The server device.
 * @returns {Promise<void>} Resolves when polled.
 * @example
 * await pollServer(gladys, client, appToken, device);
 */
async function pollServer(gladys, client, appToken, device) {
  const keys = (device.features || []).map(
    (feature) => toNativeId(gladys, feature.external_id).split(':')[2],
  );
  // Only read what the device carries: a server created before 1.4.0 has
  // neither the Wi-Fi switch nor the temperatures until the user updates it.
  const optional = async (wanted, read, what) => {
    if (!wanted) {
      return null;
    }
    try {
      return await read();
    } catch (e) {
      logger.debug(`Freebox server poll: ${what} unreadable: ${e.message}`);
      return null;
    }
  };
  const [system, wifi, ftth] = await Promise.all([
    optional(
      keys.some((key) => key && key.startsWith(SERVER.SENSOR_PREFIX)),
      async () => readSystem(await client.loadSystem(appToken)),
      'system state',
    ),
    optional(keys.includes(SERVER.WIFI_KEY), () => client.loadWifiConfig(appToken), 'Wi-Fi'),
    optional(
      keys.includes(SERVER.FIBER_RX_KEY) || keys.includes(SERVER.FIBER_TX_KEY),
      async () => readFtth(await client.loadFtthStatus(appToken)),
      'fiber status',
    ),
  ]);
  const values = {
    ...readConnection(await client.loadConnectionStatus(appToken)),
    ...readServerExtras(system, wifi, ftth),
  };
  const states = [];
  (device.features || []).forEach((feature) => {
    const key = toNativeId(gladys, feature.external_id).split(':')[2];
    const value = values[key];
    if (value === undefined) {
      return;
    }
    // The connection state is text: `state` is a numeric column (see pollDevice).
    states.push(
      typeof value === 'string'
        ? { device_feature_external_id: feature.external_id, text: value }
        : { device_feature_external_id: feature.external_id, state: value },
    );
  });
  if (states.length > 0) {
    await gladys.publishChangedStates(states);
  }
}

/**
 * Find the Freebox endpoint id carrying the shutter position of a device.
 * Read from the device features rather than hard-coded, because the endpoint
 * number depends on the shutter model.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {object} device - The Gladys shutter device.
 * @returns {string|undefined} The endpoint id, or undefined when absent.
 * @example
 * findPositionEndpointId(gladys, device); // '3'
 */
function findPositionEndpointId(gladys, device) {
  const positionFeature = (device.features || []).find(
    (f) =>
      f.category === DEVICE_FEATURE_CATEGORIES.SHUTTER &&
      f.type === DEVICE_FEATURE_TYPES.SHUTTER.POSITION,
  );
  if (!positionFeature) {
    return undefined;
  }
  const [, , epId] = toNativeId(gladys, positionFeature.external_id).split(':');
  return epId;
}

/**
 * Build a readable label for a feature being commanded.
 *
 * The core hands the command handler a MINIMAL feature payload, carrying the
 * external_id/category/type but no `name`, which logged `Freebox set
 * "undefined" = 1`. The resolved device (see withFeatures) does carry the named
 * features, so look the name up there and fall back on the type.
 * @param {object} device - The resolved Gladys device.
 * @param {object} feature - The feature received from the core.
 * @returns {string} The feature name, its type, or the raw external_id.
 * @example
 * featureLabel(device, { external_id: 'freebox:28:1', type: 'state' });
 */
function featureLabel(device, feature) {
  if (feature.name) {
    return feature.name;
  }
  const known = (device.features || []).find((f) => f.external_id === feature.external_id);
  return (known && known.name) || feature.type || feature.external_id;
}

/**
 * Apply a user command on a Gladys device feature.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {object} device - The Gladys device.
 * @param {object} feature - The Gladys device feature.
 * @param {number} value - The new value.
 * @param {object} [options] - Options.
 * @param {number} [options.retryDelayMs] - Pause before the second attempt.
 * @returns {Promise<{ nodeId: string, endpointId: string, target: number }|null|undefined>}
 * Resolves when applied, with the position (Freebox scale, 100 = closed) a
 * shutter should reach when the box can confirm it, nothing otherwise.
 * @example
 * await setDeviceValue(gladys, client, appToken, device, feature, 1);
 */
export async function setDeviceValue(
  gladys,
  client,
  appToken,
  rawDevice,
  feature,
  value,
  { retryDelayMs = WRITE_RETRY_DELAY_MS } = {},
) {
  // external_ids are prefixed with `ext:<selector>:`; parse the native ids.
  const [prefix, nodeId, endpointId] = toNativeId(gladys, feature.external_id).split(':');
  if (prefix !== 'freebox') {
    throw new Error(`Freebox feature external_id is invalid: "${feature.external_id}"`);
  }

  // The core commands with a bare device too, and a shutter open/close needs
  // its position endpoint, which is read from the features.
  const device = await withFeatures(gladys, rawDevice);

  if (nodeId === PLAYER.EXTERNAL_ID_SEGMENT) {
    await setPlayerValue(gladys, client, appToken, device, feature, value);
    return;
  }

  if (nodeId === SERVER.EXTERNAL_ID_SEGMENT) {
    await setServerValue(gladys, client, appToken, feature, endpointId, value);
    return;
  }

  const writer = writeValues[feature.category] && writeValues[feature.category][feature.type];
  const transformedValue = writer ? writer(value) : value;

  let endpointIdToDevice = endpointId;
  let valueToDevice = transformedValue;
  // The position the shutter should reach, when the box can tell whether it did.
  let move = null;

  // A Gladys SHUTTER.STATE command (open / stop / close) has to be translated
  // to whatever the physical Freebox model exposes. `store_slider` shutters —
  // the ones the Freebox reports today — only expose two endpoints: the
  // "Consigne d'ouverture" percentage and a `stop` button, with NO dedicated
  // open/close endpoint. Open and close are therefore writes of 0 / 100 % on
  // the position endpoint, and only "stop" targets the button itself.
  if (feature.type === DEVICE_FEATURE_TYPES.SHUTTER.STATE) {
    const positionEndpointId = findPositionEndpointId(gladys, device);

    switch (device.model) {
      // Legacy shutters expose one endpoint per direction, next to the stop one.
      case 'store':
        valueToDevice = null;
        if (transformedValue === COVER_STATE.CLOSE) {
          endpointIdToDevice = 2;
        } else if (transformedValue === COVER_STATE.OPEN) {
          endpointIdToDevice = 0;
        }
        break;
      case 'store_slider':
      default:
        if (transformedValue === COVER_STATE.CLOSE || transformedValue === COVER_STATE.OPEN) {
          if (positionEndpointId === undefined) {
            throw new Error(
              `Freebox shutter "${device.external_id}" has no position endpoint to open/close`,
            );
          }
          endpointIdToDevice = positionEndpointId;
          // Freebox "Consigne d'ouverture" is reversed vs Gladys: 100 = closed.
          valueToDevice = transformedValue === COVER_STATE.CLOSE ? 100 : 0;
          move = { nodeId, endpointId: positionEndpointId, target: valueToDevice };
        } else {
          // STOP: press the `void` stop button, which takes no payload.
          valueToDevice = null;
        }
        break;
    }
  } else if (
    feature.category === DEVICE_FEATURE_CATEGORIES.SHUTTER &&
    feature.type === DEVICE_FEATURE_TYPES.SHUTTER.POSITION &&
    Number.isFinite(valueToDevice)
  ) {
    move = { nodeId, endpointId, target: valueToDevice };
  } else if (feature.type === DEVICE_FEATURE_TYPES.BUTTON.PUSH) {
    // Alarm commands are `void` endpoints: writing to them triggers the action,
    // and the Freebox rejects a payload.
    valueToDevice = null;
  }

  // A command is a user gesture, not a background loop: keep one readable line
  // per action, with the details behind debug.
  logger.info(
    `Freebox set "${featureLabel(device, feature)}" = ${JSON.stringify(value)} -> ` +
      `${nodeId}/${endpointIdToDevice} = ${JSON.stringify(valueToDevice)}`,
  );
  logger.debug(
    `Freebox set node ${nodeId}: ${feature.category}/${feature.type}, model=${device.model}, ` +
      `PUT /home/endpoints/${nodeId}/${endpointIdToDevice} ${JSON.stringify({ value: valueToDevice })}`,
  );
  await writeWithRetry(client, appToken, nodeId, endpointIdToDevice, valueToDevice, retryDelayMs);
  return move;
}

/**
 * Write a home endpoint, once more when the box drops the first attempt.
 * Writing a position, a stop or an alarm command twice is harmless: the second
 * write only repeats what the first one asked.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {string} nodeId - The Freebox node id.
 * @param {string|number} endpointId - The endpoint id.
 * @param {number|null} value - The value to write.
 * @param {number} retryDelayMs - Pause before the second attempt.
 * @returns {Promise<void>} Resolves when one attempt went through.
 * @example
 * await writeWithRetry(client, appToken, '21', '3', 100, 400);
 */
async function writeWithRetry(client, appToken, nodeId, endpointId, value, retryDelayMs) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await client.setEndpointValue(appToken, nodeId, endpointId, value, {
        timeout: WRITE_TIMEOUT_MS,
      });
      if (attempt > 1) {
        logger.info(`Freebox write ${nodeId}/${endpointId} went through on attempt ${attempt}`);
      }
      return;
    } catch (e) {
      if (attempt >= WRITE_ATTEMPTS) {
        throw new Error(
          `The Freebox did not apply the command after ${attempt} attempts (${e.message}). ` +
            'If its home devices stay unreachable, rebooting the Freebox brings them back.',
          { cause: e },
        );
      }
      logger.warn(`Freebox write ${nodeId}/${endpointId} failed, trying again: ${e.message}`);
      await new Promise((resolve) => {
        setTimeout(resolve, retryDelayMs);
      });
    }
  }
}

/**
 * Apply a command on the Freebox Server: only the Wi-Fi switch is writable.
 * The box answers with the configuration it applied, published at once so the
 * dashboard does not wait for the next poll.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {object} feature - The server feature.
 * @param {string} key - The feature key (third segment of its external id).
 * @param {number} value - The new value.
 * @returns {Promise<void>} Resolves when applied.
 * @example
 * await setServerValue(gladys, client, appToken, feature, 'wifi', 0);
 */
async function setServerValue(gladys, client, appToken, feature, key, value) {
  if (key !== SERVER.WIFI_KEY) {
    throw new Error(`Freebox Server: "${key}" is read-only`);
  }
  const enabled = Number(value) === 1;
  logger.info(`Freebox set Wi-Fi = ${enabled ? 'on' : 'off'}`);
  let applied;
  try {
    applied = await client.setWifiEnabled(appToken, enabled);
  } catch (e) {
    if (e.code === 'insufficient_rights') {
      throw new Error(
        'Freebox refused to switch the Wi-Fi: tick the "Freebox settings modification" ' +
          'permission of Gladys Assistant in Freebox OS',
        { cause: e },
      );
    }
    throw e;
  }
  const state = typeof applied.enabled === 'boolean' ? applied.enabled : enabled;
  await gladys
    .publishChangedStates([
      { device_feature_external_id: feature.external_id, state: state ? 1 : 0 },
    ])
    .catch((e) => logger.debug(`Freebox: unable to publish the Wi-Fi state: ${e.message}`));
}

/**
 * Read the current mute state of a player.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {string} playerBaseUrl - The player API base URL.
 * @returns {Promise<boolean|undefined>} The mute state, or undefined when unreadable.
 * @example
 * const muted = await readPlayerMute(client, token, '/player/1/api/v7');
 */
async function readPlayerMute(client, appToken, playerBaseUrl) {
  try {
    const response = await client.playerRequest(appToken, {
      path: `${playerBaseUrl}/control/volume`,
    });
    const result = (response.data && response.data.result) || {};
    return typeof result.mute === 'boolean' ? result.mute : undefined;
  } catch (e) {
    // A player that just woke up may refuse the read: fall back on the value
    // the caller was given rather than dropping the command entirely.
    logger.debug(`Freebox player: unable to read the mute state: ${e.message}`);
    return undefined;
  }
}

/**
 * Publish the mute state right after a command, without waiting for the poll.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {object} device - The player device.
 * @param {boolean} muted - The state that was just applied.
 * @returns {Promise<void>} Resolves when published.
 * @example
 * await publishMuteState(gladys, device, true);
 */
async function publishMuteState(gladys, device, muted) {
  const feature = (device.features || []).find(
    (f) => f.type === DEVICE_FEATURE_TYPES.TELEVISION.VOLUME_MUTE,
  );
  if (!feature) {
    return;
  }
  try {
    await gladys.publishChangedStates([
      { device_feature_external_id: feature.external_id, state: muted ? 1 : 0 },
    ]);
  } catch (e) {
    // The command itself succeeded: a failed state publish must not surface as
    // a failed command to the user.
    logger.debug(`Freebox player: unable to publish the mute state: ${e.message}`);
  }
}

/**
 * Apply a command on a Freebox Player (volume, mute, media control).
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {object} device - The player device.
 * @param {object} feature - The player feature.
 * @param {number} value - The new value.
 * @returns {Promise<void>} Resolves when applied.
 * @see https://github.com/Aymkdn/assistant-freebox-cloud/wiki/Player-API
 */
async function setPlayerValue(gladys, client, appToken, device, feature, value) {
  const playerBaseUrl = getPlayerBaseUrl({
    ...device,
    external_id: toNativeId(gladys, device.external_id),
  });

  // A command is a user gesture: keep one readable INFO line per action, like
  // the home-automation branch does. Without it a player command left no trace
  // at all in the logs, making it impossible to tell a key that was never sent
  // from one the Freebox silently ignored.
  logger.info(
    `Freebox player: set "${featureLabel(device, feature)}" (${feature.type}) = ` +
      `${JSON.stringify(value)} on ${playerBaseUrl}`,
  );

  // The player API has no on/off endpoint: powering it relies on the remote
  // control "power" key, which TOGGLES the state. Sending it blindly would turn
  // the player off when a scene asks to turn it on and it is already running,
  // so read the current state first and only send the key when it differs.
  if (feature.type === DEVICE_FEATURE_TYPES.TELEVISION.BINARY) {
    const statusResponse = await client.playerRequest(appToken, {
      path: `${playerBaseUrl}/status/`,
    });
    const powerState =
      statusResponse.data && statusResponse.data.result && statusResponse.data.result.power_state;
    const running = powerState === 'running';
    const wanted = Number(value) === 1;
    if (running === wanted) {
      logger.debug(`Freebox player: already ${wanted ? 'on' : 'off'}, power key not sent`);
      return;
    }
    await client.playerRequest(appToken, {
      method: 'POST',
      path: `${playerBaseUrl}/control/remote`,
      data: { key: 'power' },
    });
    return;
  }

  if (feature.type === DEVICE_FEATURE_TYPES.TELEVISION.VOLUME) {
    await client.playerRequest(appToken, {
      method: 'PUT',
      path: `${playerBaseUrl}/control/volume`,
      data: { volume: Math.round(Number(value)) },
    });
    return;
  }

  // The dashboard renders mute as a one-shot button, so both "mute me" and
  // "unmute me" arrive as the SAME value (a click, not a target state). Trusting
  // that value re-sent `mute: true` on every press and the sound never came
  // back. Read the current state and flip it, so the button toggles whatever
  // the dashboard sends, while an explicit 0/1 (a scene, the REST API) is still
  // honoured as a target state.
  if (feature.type === DEVICE_FEATURE_TYPES.TELEVISION.VOLUME_MUTE) {
    const current = await readPlayerMute(client, appToken, playerBaseUrl);
    const wanted = current === undefined ? Number(value) === 1 : !current;

    await client.playerRequest(appToken, {
      method: 'PUT',
      path: `${playerBaseUrl}/control/volume`,
      data: { mute: wanted },
    });

    // The Freebox answers with the volume state it just applied, but the poll
    // may be up to a minute away: publish it now so the dashboard does not sit
    // on a stale value the user would try to "fix" with another click.
    await publishMuteState(gladys, device, wanted);
    return;
  }

  // Tuning a channel by its number is the only DOCUMENTED way to zap: `open`
  // takes a `tv:?channel=N` URL. CHANNEL_UP / CHANNEL_DOWN below still go
  // through the undocumented remote keys, since no documented endpoint offers
  // a relative "next channel".
  if (feature.type === DEVICE_FEATURE_TYPES.TELEVISION.CHANNEL) {
    // Number() rather than parseInt(): the latter truncates silently, turning
    // "1e3" into channel 1 and "12abc" into channel 12 — zapping to the wrong
    // channel is worse than refusing the command.
    const channel = Number(value);
    if (!Number.isInteger(channel) || channel < 1) {
      throw new Error(`Freebox player: invalid channel number "${value}"`);
    }
    await client.playerRequest(appToken, {
      method: 'POST',
      path: `${playerBaseUrl}/control/open`,
      data: { url: `tv:?channel=${channel}` },
    });
    return;
  }

  // Remote keys (navigation, TV screen, relative zapping) are one-shot presses:
  // they are triggered by any write, whatever the value the dashboard sends.
  const key = REMOTE_KEYS[feature.type];
  if (key) {
    await client.playerRequest(appToken, {
      method: 'POST',
      path: `${playerBaseUrl}/control/remote`,
      data: { key },
    });
    return;
  }

  const cmd = MEDIA_COMMANDS[feature.type];
  if (!cmd) {
    throw new Error(`Freebox player: feature type "${feature.type}" is not managed`);
  }
  await client.playerRequest(appToken, {
    method: 'POST',
    path: `${playerBaseUrl}/control/mediactrl`,
    data: { cmd },
  });
}

/**
 * Publish everything a device the user just created can show.
 *
 * Gladys drops the states of a feature that does not exist yet, so the values
 * read while the device was only "discovered" never reached it, and since the
 * polls publish CHANGES only, a steady value (a closed door, a battery level)
 * would stay blank until it moved. The SDK already forgot what it published
 * for this device: read it now, and push a first image for a camera instead of
 * waiting a minute for the camera loop.
 * @param {object} gladys - The Gladys SDK instance.
 * @param {import('./freebox/FreeboxClient.js').FreeboxClient} client - Freebox client.
 * @param {string} appToken - The stored app token.
 * @param {object} device - The device Gladys just created.
 * @returns {Promise<void>} Resolves once published.
 * @example
 * await refreshCreatedDevice(gladys, client, appToken, device);
 */
export async function refreshCreatedDevice(gladys, client, appToken, device) {
  if (!toNativeId(gladys, device.external_id).startsWith('freebox:')) {
    return;
  }
  const isCamera = (device.features || []).some(
    (f) => f.category === DEVICE_FEATURE_CATEGORIES.CAMERA,
  );
  if (isCamera) {
    const image = await captureCameraImage(device);
    await gladys.publishCameraImage(device.external_id, image);
    return;
  }
  await pollDevice(gladys, client, appToken, device);
}

/**
 * Capture a fresh camera image (onGetImage handler).
 * @param {object} device - The Gladys camera device.
 * @returns {Promise<string>} `image/jpg;base64,...` string.
 * @example
 * const image = await getDeviceImage(device);
 */
export async function getDeviceImage(device) {
  return captureCameraImage(device);
}

// Push a camera snapshot at most this often (ms). Stay well under the core
// limit of 12 images/minute per device.
const CAMERA_PUSH_INTERVAL_MS = 60000;

/**
 * Start the periodic camera-image push loop. Every interval, it lists the
 * cameras the user created (gladys.getDevices) and pushes a fresh snapshot for
 * each — a channel independent of the 5s poll ack, so a slow ffmpeg capture
 * fits. Returns a cleanup function to stop the loop (on disconnection).
 * @param {object} gladys - The Gladys SDK instance.
 * @returns {function(): void} Cleanup function.
 * @example
 * const stop = startCameraPush(gladys);
 */
export function startCameraPush(gladys) {
  let running = false;

  const tick = async () => {
    // Skip if a previous tick is still capturing (slow network / many cameras).
    if (running) {
      return;
    }
    running = true;
    try {
      const devices = await gladys.getDevices();
      const cameras = (devices || []).filter((device) =>
        (device.features || []).some((f) => f.category === DEVICE_FEATURE_CATEGORIES.CAMERA),
      );
      // Capture sequentially: one ffmpeg at a time keeps the container light.
      for (const camera of cameras) {
        try {
          const image = await captureCameraImage(camera);
          await gladys.publishCameraImage(camera.external_id, image);
          // Once a minute per camera: only interesting when chasing a problem.
          logger.debug(
            `Freebox: camera image pushed for "${camera.name}" ` +
              `(${forLog(gladys, camera.external_id)}, ${image.length} bytes)`,
          );
        } catch (e) {
          logger.warn(`Freebox: camera push failed for "${camera.name}": ${e.message}`);
          logger.debug(e);
        }
      }
    } catch (e) {
      logger.warn(`Freebox: camera push loop error: ${e.message}`);
      logger.debug(e);
    } finally {
      running = false;
    }
  };

  // Run once shortly after start, then on the interval.
  const startTimer = setTimeout(tick, 3000);
  const interval = setInterval(tick, CAMERA_PUSH_INTERVAL_MS);

  return () => {
    clearTimeout(startTimer);
    clearInterval(interval);
  };
}
