# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/). This file is generated at
each release from the Conventional Commits: do not edit it by hand.

## [1.9.1] - 2026-12-11

### Fixed

- make the manifest inside the image readable by Gladys ([6633d61](https://github.com/William-De71/gladys-freebox/commit/6633d613c14e25ec61d43ea463bc1f8d40984046))

## [1.9.0] - 2026-12-02

### Added

- show the received and sent power of the fiber (dBm) on the Freebox Server and in the box widget ([#7](https://github.com/William-De71/gladys-freebox/pull/7), [08181e3](https://github.com/William-De71/gladys-freebox/commit/08181e338430ef0d4014a8562c4821da33fb5f3b))

## [1.8.0] - 2026-11-02

### Added

- detect shutters that no longer move although the Freebox accepts their commands ([658e3fc](https://github.com/William-De71/gladys-freebox/commit/658e3fc11a2fe5f57a40815c3788e556042becd2))

## [1.7.0] - 2026-10-27

### Added

- retry home commands, detect unreachable shutters and reboot the box from a scene ([dbba299](https://github.com/William-De71/gladys-freebox/commit/dbba299f7935aaba5b94d6d44287a556e26e33a5))

## [1.6.0] - 2026-10-25

### Added

- require Gladys 5.3 and declare catalog keywords and countries ([8a07da8](https://github.com/William-De71/gladys-freebox/commit/8a07da871b0c840dfe36bd2ef4c38dc5baff40a4))

## [1.5.1] - 2026-10-24

### Security

- build the image on Node.js 24.22.1 or later ([7f5c2ea](https://github.com/William-De71/gladys-freebox/commit/7f5c2ea499c5640612a43dff5235002fd621a187))

## [1.5.0] - 2026-10-20

### Added

- page through the network devices and look back in time on the traffic chart ([09e6dc6](https://github.com/William-De71/gladys-freebox/commit/09e6dc63155b335537e4a6cb4122298363ef6e9f))

## [1.4.0] - 2026-10-18

### Added

- add dashboard widgets, phone call and network presence scene triggers, Wake-on-LAN, and the Wi-Fi switch and temperatures of the Freebox Server ([14cfa0a](https://github.com/William-De71/gladys-freebox/commit/14cfa0afc33b7c0bd62278443572c3539525058f))

## [1.3.0] - 2026-10-13

### Added

- **devices:** show the internet connection of the Freebox, with its download and upload rates ([236b2b8](https://github.com/William-De71/gladys-freebox/commit/236b2b8e437da4095edd0206a0bb25d50d6e187b))

### Fixed

- show the state of a device as soon as it is added, and send only the values that change ([15a3e76](https://github.com/William-De71/gladys-freebox/commit/15a3e76c3d556db54a22fb0395fef3d476409ace))

## [1.2.0](https://github.com/William-De71/gladys-freebox/compare/v1.1.0...v1.2.0) (2026-10-11)

### Features

* verify the Freebox certificate, translate into de/es and document with diagrams ([bcc5944](https://github.com/William-De71/gladys-freebox/commit/bcc594436d46680282e00e7735915f78488c9177))

## [1.1.0](https://github.com/William-De71/gladys-freebox/compare/v1.0.8...v1.1.0) (2026-08-20)

### Features

* support SDK 0.12.0, store categories and automatic changelog ([b42e95e](https://github.com/William-De71/gladys-freebox/commit/b42e95e64b8ac68bcf269e1145405622ac7799b6))

## [1.0.8](https://github.com/William-De71/gladys-freebox/compare/v1.0.7...v1.0.8) (2026-08-04)

### Bug Fixes

* **pairing:** survive transient poll failures during Freebox authorization ([ca860c1](https://github.com/William-De71/gladys-freebox/commit/ca860c11989291f25eab88ef4244ded6be0aecb1))
* **player:** align the Player commands with the documented Freebox API ([38be610](https://github.com/William-De71/gladys-freebox/commit/38be610166e37ee992edd273cadc5956ae29e552))
* **player:** make the Freebox Player power feature commandable ([6254d99](https://github.com/William-De71/gladys-freebox/commit/6254d997deffbca32d68f796c485783c245faafc))

## [1.0.7](https://github.com/William-De71/gladys-freebox/compare/v1.0.6...v1.0.7) (2026-08-02)

### Miscellaneous

* **freebox:** drop the integration selector from the logged external ids ([8692861](https://github.com/William-De71/gladys-freebox/commit/869286184144a2846ce34123a9213f9255170c4e))
* **freebox:** move the poll tracing to debug ([6326cee](https://github.com/William-De71/gladys-freebox/commit/6326ceebc62b705d2ede431b2e55f5484c99ee1b))

## [1.0.6](https://github.com/William-De71/gladys-freebox/compare/v1.0.5...v1.0.6) (2026-08-01)

### Bug Fixes

* **freebox:** stop inverting the opening sensor ([8aa381f](https://github.com/William-De71/gladys-freebox/commit/8aa381fe9520b87fc489957998702d3aff25b21a))

## [1.0.5](https://github.com/William-De71/gladys-freebox/compare/v1.0.4...v1.0.5) (2026-08-01)

### Bug Fixes

* **freebox:** resolve the device features the core omits from its payload ([95f46d0](https://github.com/William-De71/gladys-freebox/commit/95f46d0688a2e33cdbdad43e51cd5add8b54469d))

## [1.0.4](https://github.com/William-De71/gladys-freebox/compare/v1.0.3...v1.0.4) (2026-08-01)

### Bug Fixes

* **freebox:** read every tile of a node, and trace the poll end to end ([d5ab8d1](https://github.com/William-De71/gladys-freebox/commit/d5ab8d1275bd084c6c34bec2818ea3747935cbca))

## [1.0.3](https://github.com/William-De71/gladys-freebox/compare/v1.0.2...v1.0.3) (2026-08-01)

### Bug Fixes

* **freebox:** publish valid states and make the shutter commands work ([355612c](https://github.com/William-De71/gladys-freebox/commit/355612cd55647a4336ea7870f567605aaf474752))

## [1.0.2](https://github.com/William-De71/gladys-freebox/compare/v1.0.1...v1.0.2) (2026-07-31)

### Bug Fixes

* **freebox:** publish explicit unique selectors for devices and features ([15fd063](https://github.com/William-De71/gladys-freebox/commit/15fd063b79f19658f98424bfca3bb611278f95a2))

### Continuous Integration

* **release:** keep the manifest Prettier-formatted across releases ([638902c](https://github.com/William-De71/gladys-freebox/commit/638902c2778f79fbaded29454e46c4e8f7e250a5))

## [1.0.1](https://github.com/William-De71/gladys-freebox/compare/v1.0.0...v1.0.1) (2026-07-31)

### Bug Fixes

* **freebox:** always publish a device name ([3a8a755](https://github.com/William-De71/gladys-freebox/commit/3a8a75532ec5a36fea64ff5cae6451a55f8aa95a))
* **freebox:** don't assume the API result is an array ([06577e4](https://github.com/William-De71/gladys-freebox/commit/06577e4d63e2d0dad5dc24de8f1822ff4ebfadc6))

## 1.0.0 (2026-07-24)

[1.9.1]: https://github.com/William-De71/gladys-freebox/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/William-De71/gladys-freebox/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/William-De71/gladys-freebox/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/William-De71/gladys-freebox/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/William-De71/gladys-freebox/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/William-De71/gladys-freebox/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/William-De71/gladys-freebox/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/William-De71/gladys-freebox/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/William-De71/gladys-freebox/compare/v1.2.0...v1.3.0
