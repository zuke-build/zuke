# Changelog

## [1.7.0](https://github.com/zuke-build/zuke/compare/deno-v1.6.0...deno-v1.7.0) (2026-11-28)


### Features

* **core:** relaunch registered Node builds with Node, and drop Deno-only wording from the CLI and review jobs ([#1242](https://github.com/zuke-build/zuke/issues/1242)) ([13a736e](https://github.com/zuke-build/zuke/commit/13a736ed276d90d768a6bb4b941734956d5d7952))

## [1.6.0](https://github.com/zuke-build/zuke/compare/deno-v1.5.0...deno-v1.6.0) (2026-11-23)


### Features

* **deno:** add DenoTasks.bundle, and build the release binaries with Node ([#1132](https://github.com/zuke-build/zuke/issues/1132)) ([3dae30e](https://github.com/zuke-build/zuke/commit/3dae30e977a09c18ca8a65fbd26309cf1bb947ff))

## [1.5.0](https://github.com/zuke-build/zuke/compare/deno-v1.4.2...deno-v1.5.0) (2026-10-21)


### Features

* **deno:** add DenoDeployTasks for Deno Deploy ([#864](https://github.com/zuke-build/zuke/issues/864)) ([85eb252](https://github.com/zuke-build/zuke/commit/85eb25274e005765ac12b28abeb10fc187fbd337))

## [1.4.2](https://github.com/zuke-build/zuke/compare/deno-v1.4.1...deno-v1.4.2) (2026-09-15)


### Bug Fixes

* **deno:** resolve Deno the shared way in the wrapper and the global CLI ([#607](https://github.com/zuke-build/zuke/issues/607)) ([e3891f8](https://github.com/zuke-build/zuke/commit/e3891f8ad01608335b3a2701b28371f5a7d407fc))

## [1.4.1](https://github.com/zuke-build/zuke/compare/deno-v1.4.0...deno-v1.4.1) (2026-09-14)


### Bug Fixes

* **wrappers:** keep credentials off the command line ([#594](https://github.com/zuke-build/zuke/issues/594)) ([d19c7c4](https://github.com/zuke-build/zuke/commit/d19c7c47a5f8a5de16893f5ab6185427bcdd7295)), closes [#593](https://github.com/zuke-build/zuke/issues/593)

## [1.4.0](https://github.com/zuke-build/zuke/compare/deno-v1.3.0...deno-v1.4.0) (2026-09-02)


### Features

* linters and checkers report their findings on the build summary ([#460](https://github.com/zuke-build/zuke/issues/460)) ([dae6ebd](https://github.com/zuke-build/zuke/commit/dae6ebd33efb56c194e847265c56715bef83a6c1)), closes [#458](https://github.com/zuke-build/zuke/issues/458)
* report test counts from every test-runner wrapper ([#461](https://github.com/zuke-build/zuke/issues/461)) ([2256d1e](https://github.com/zuke-build/zuke/commit/2256d1e41609067d42f40e3bc6107d3cec4fd379))

## [1.3.0](https://github.com/zuke-build/zuke/compare/deno-v1.2.0...deno-v1.3.0) (2026-09-02)


### Features

* **deno:** report test counts and coverage percentages into the build summary ([#452](https://github.com/zuke-build/zuke/issues/452)) ([29b974d](https://github.com/zuke-build/zuke/commit/29b974d0be44f9ea5d7abc495a52714ab70880ef))

## [1.2.0](https://github.com/zuke-build/zuke/compare/deno-v1.1.0...deno-v1.2.0) (2026-08-29)


### Features

* **deno:** complete the flags on the subcommands already wrapped ([#418](https://github.com/zuke-build/zuke/issues/418)) ([ca19e1c](https://github.com/zuke-build/zuke/commit/ca19e1c5fe13065837a6cb79faac3f51d6cafeff))

## [1.1.0](https://github.com/zuke-build/zuke/compare/deno-v1.0.1...deno-v1.1.0) (2026-08-29)


### Features

* **deno:** wrap the subcommands the package was missing ([#417](https://github.com/zuke-build/zuke/issues/417)) ([e2c495c](https://github.com/zuke-build/zuke/commit/e2c495c7379aefb6b94f665100e598b58d0b8431))

## [1.0.1](https://github.com/zuke-build/zuke/compare/deno-v1.0.0...deno-v1.0.1) (2026-08-13)


### Bug Fixes

* **cli:** escape line separators in generated literals; license headers and review docs ([#347](https://github.com/zuke-build/zuke/issues/347)) ([114f842](https://github.com/zuke-build/zuke/commit/114f84246e83fc6fb0bd12b55e8eb04192978074))

## [1.0.0](https://github.com/zuke-build/zuke/compare/deno-v0.8.0...deno-v1.0.0) (2026-07-30)


### Miscellaneous Chores

* graduate `@zuke/deno` to 1.0.0 — the package now follows full semver, so a breaking change bumps its major version

## [0.8.0](https://github.com/zuke-build/zuke/compare/deno-v0.7.0...deno-v0.8.0) (2026-07-28)


### Features

* **deno:** add config and no-lock to deno check, verify declared core floors ([#285](https://github.com/zuke-build/zuke/issues/285)) ([3877d2f](https://github.com/zuke-build/zuke/commit/3877d2fdaed6d459c7e9c8a5f1b44203b7b13467))

## [0.7.0](https://github.com/zuke-build/zuke/compare/deno-v0.6.1...deno-v0.7.0) (2026-07-27)


### Features

* add missing typed builders, DenoSettings.frozen, and --frozen scaffolding ([#268](https://github.com/zuke-build/zuke/issues/268)) ([8549b12](https://github.com/zuke-build/zuke/commit/8549b127216a37fd176cfc2e091d558de43c98a8))

## [0.6.1](https://github.com/zuke-build/zuke/compare/deno-v0.6.0...deno-v0.6.1) (2026-07-20)


### Bug Fixes

* satisfy deno doc --lint across all packages and gate it ([#230](https://github.com/zuke-build/zuke/issues/230)) ([28aa1aa](https://github.com/zuke-build/zuke/commit/28aa1aa9833a69ee2ef63c3f1566ce975867f010))

## [0.6.0](https://github.com/zuke-build/zuke/compare/deno-v0.5.1...deno-v0.6.0) (2026-07-20)


### Features

* **deno:** make the coverage gate trustworthy ([#221](https://github.com/zuke-build/zuke/issues/221)) ([5b2c256](https://github.com/zuke-build/zuke/commit/5b2c256542d6f68cd8734ff8c53d2af28e442b37))

## [0.5.1](https://github.com/zuke-build/zuke/compare/deno-v0.5.0...deno-v0.5.1) (2026-07-19)


### Bug Fixes

* pin @zuke/core ^1.25.0 across wrappers so fromNodeModules resolves ([#213](https://github.com/zuke-build/zuke/issues/213)) ([ef9baa5](https://github.com/zuke-build/zuke/commit/ef9baa50e64fa7b2382520c970d255534dbb6daa))

## [0.5.0](https://github.com/zuke-build/zuke/compare/deno-v0.4.0...deno-v0.5.0) (2026-06-23)


### Features

* release @zuke/docs and the @zuke/deno doc wrapper ([#119](https://github.com/zuke-build/zuke/issues/119)) ([bb62164](https://github.com/zuke-build/zuke/commit/bb62164515fd09780fa2b1b1feec13c96e840a59))

## [0.4.0](https://github.com/zuke-build/zuke/compare/deno-v0.3.0...deno-v0.4.0) (2026-06-21)


### Features

* extract reusable build utils and replace CmdTasks in the build ([#88](https://github.com/zuke-build/zuke/issues/88)) ([c0fe3ca](https://github.com/zuke-build/zuke/commit/c0fe3caf4ee14fa4fa24c0f06c6f22827eb483f7))

## [0.3.0](https://github.com/zuke-build/zuke/compare/deno-v0.2.0...deno-v0.3.0) (2026-06-16)


### Features

* document AbsolutePath support across the tool-wrapper packages ([#37](https://github.com/zuke-build/zuke/issues/37)) ([94c8ccb](https://github.com/zuke-build/zuke/commit/94c8ccb22dde1ccddc7264bff7bdb3b4a2cb5d5e))

## [0.2.0](https://github.com/zuke-build/zuke/compare/deno-v0.1.1...deno-v0.2.0) (2026-06-16)


### Features

* add oxlint, eslint, cspell, jest, and vitest tool wrappers ([#26](https://github.com/zuke-build/zuke/issues/26)) ([69a8871](https://github.com/zuke-build/zuke/commit/69a88712439c7396e175c7fa6ca6636a5bed8f45))

## [0.1.1](https://github.com/zuke-build/zuke/compare/deno-v0.1.0...deno-v0.1.1) (2026-06-15)


### Documentation

* add a README to every package (forces 0.1.1) ([#17](https://github.com/zuke-build/zuke/issues/17)) ([6098b4f](https://github.com/zuke-build/zuke/commit/6098b4f63f93ce45155c5f25779aa293135de938))

## 0.1.0 (2026-06-09)


### Features

* NUKE-style tool wrappers (@zuke/deno, @zuke/npm, @zuke/cmd) + workspace ([#2](https://github.com/zuke-build/zuke/issues/2)) ([c98c4a7](https://github.com/zuke-build/zuke/commit/c98c4a7bb7cc25cc727f98316efcc27025b9c9f5))


### Bug Fixes

* **release:** bump deno.json via package-relative extra-files (nothing was publishing) ([#13](https://github.com/zuke-build/zuke/issues/13)) ([bdc4ee6](https://github.com/zuke-build/zuke/commit/bdc4ee630ce08b0cbdf67228f3cdb06fc31e24e9))
