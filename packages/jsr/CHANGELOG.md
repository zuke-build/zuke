# Changelog

## [1.0.3](https://github.com/zuke-build/zuke/compare/jsr-v1.0.2...jsr-v1.0.3) (2026-12-04)


### Bug Fixes

* **jsr:** resolve jsr from node_modules/.bin ([#1269](https://github.com/zuke-build/zuke/issues/1269)) ([bb9eeef](https://github.com/zuke-build/zuke/commit/bb9eeefd68b56ea0353dd021555ce76534525f9a))

## [1.0.2](https://github.com/zuke-build/zuke/compare/jsr-v1.0.1...jsr-v1.0.2) (2026-09-14)


### Bug Fixes

* **wrappers:** keep credentials off the command line ([#594](https://github.com/zuke-build/zuke/issues/594)) ([d19c7c4](https://github.com/zuke-build/zuke/commit/d19c7c47a5f8a5de16893f5ab6185427bcdd7295)), closes [#593](https://github.com/zuke-build/zuke/issues/593)

## [1.0.1](https://github.com/zuke-build/zuke/compare/jsr-v1.0.0...jsr-v1.0.1) (2026-08-13)


### Bug Fixes

* **cli:** escape line separators in generated literals; license headers and review docs ([#347](https://github.com/zuke-build/zuke/issues/347)) ([114f842](https://github.com/zuke-build/zuke/commit/114f84246e83fc6fb0bd12b55e8eb04192978074))

## [1.0.0](https://github.com/zuke-build/zuke/compare/jsr-v0.2.2...jsr-v1.0.0) (2026-07-30)


### Miscellaneous Chores

* graduate `@zuke/jsr` to 1.0.0 — the package now follows full semver, so a breaking change bumps its major version

## [0.2.2](https://github.com/zuke-build/zuke/compare/jsr-v0.2.1...jsr-v0.2.2) (2026-07-20)


### Bug Fixes

* satisfy deno doc --lint across all packages and gate it ([#230](https://github.com/zuke-build/zuke/issues/230)) ([28aa1aa](https://github.com/zuke-build/zuke/commit/28aa1aa9833a69ee2ef63c3f1566ce975867f010))

## [0.2.1](https://github.com/zuke-build/zuke/compare/jsr-v0.2.0...jsr-v0.2.1) (2026-07-19)


### Bug Fixes

* pin @zuke/core ^1.25.0 across wrappers so fromNodeModules resolves ([#213](https://github.com/zuke-build/zuke/issues/213)) ([ef9baa5](https://github.com/zuke-build/zuke/commit/ef9baa50e64fa7b2382520c970d255534dbb6daa))

## [0.2.0](https://github.com/zuke-build/zuke/compare/jsr-v0.1.0...jsr-v0.2.0) (2026-06-21)


### Features

* extract reusable build utils and replace CmdTasks in the build ([#88](https://github.com/zuke-build/zuke/issues/88)) ([c0fe3ca](https://github.com/zuke-build/zuke/commit/c0fe3caf4ee14fa4fa24c0f06c6f22827eb483f7))

## 0.1.0 (2026-06-18)


### Features

* add @zuke/jsr tool wrapper package ([#70](https://github.com/zuke-build/zuke/issues/70)) ([109341c](https://github.com/zuke-build/zuke/commit/109341c499546a6051b94fed7ad72bc43a376172))
