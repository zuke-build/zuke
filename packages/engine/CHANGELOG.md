# Changelog

## [1.14.0](https://github.com/zuke-build/zuke/compare/engine-v1.13.0...engine-v1.14.0) (2026-12-14)


### Features

* **astro:** manage background servers with stop, status and logs ([#1328](https://github.com/zuke-build/zuke/issues/1328)) ([3c4380e](https://github.com/zuke-build/zuke/commit/3c4380e7fb630a5b0ebba15cac1876ec958ea901))

## [1.13.0](https://github.com/zuke-build/zuke/compare/engine-v1.12.0...engine-v1.13.0) (2026-12-14)


### Features

* **astro:** add a typed wrapper for the Astro CLI ([#1325](https://github.com/zuke-build/zuke/issues/1325)) ([c910736](https://github.com/zuke-build/zuke/commit/c9107364e3542c7ea0d34ff5801475dff5ad3709))

## [1.12.0](https://github.com/zuke-build/zuke/compare/engine-v1.11.1...engine-v1.12.0) (2026-12-12)


### Features

* **ai:** let a trusted push review approve, one review per PR at a time ([#1319](https://github.com/zuke-build/zuke/issues/1319)) ([7aa891b](https://github.com/zuke-build/zuke/commit/7aa891b0d42fb2c031bb1490ce554eff1dd6f063))

## [1.11.1](https://github.com/zuke-build/zuke/compare/engine-v1.11.0...engine-v1.11.1) (2026-12-09)


### Bug Fixes

* **ai:** skip review decisions on the token's own pull request ([#1300](https://github.com/zuke-build/zuke/issues/1300)) ([d8e071c](https://github.com/zuke-build/zuke/commit/d8e071c7f3c7a578542441a3ad1e5804adb4d050))

## [1.11.0](https://github.com/zuke-build/zuke/compare/engine-v1.10.0...engine-v1.11.0) (2026-12-08)


### Features

* **ai:** let a clean AI review approve the pull request ([#1295](https://github.com/zuke-build/zuke/issues/1295)) ([2b90ac2](https://github.com/zuke-build/zuke/commit/2b90ac2781993ca833d831e1de8e689e19823192))

## [1.10.0](https://github.com/zuke-build/zuke/compare/engine-v1.9.0...engine-v1.10.0) (2026-12-07)


### Features

* **ai:** re-run a command's pull request review in code, not in the workflow YAML ([#1287](https://github.com/zuke-build/zuke/issues/1287)) ([755df63](https://github.com/zuke-build/zuke/commit/755df63d706f14da4c3c7e692d4ffaed30e5155f))

## [1.9.0](https://github.com/zuke-build/zuke/compare/engine-v1.8.0...engine-v1.9.0) (2026-12-07)


### Features

* **ai:** review with a Claude subscription through the Claude Code CLI ([#1281](https://github.com/zuke-build/zuke/issues/1281)) ([51adb55](https://github.com/zuke-build/zuke/commit/51adb555fdb7f6d9e9d13fd359fc1a4e51179ee9))

## [1.8.0](https://github.com/zuke-build/zuke/compare/engine-v1.7.0...engine-v1.8.0) (2026-11-30)


### Features

* **cli:** install a pinned uv when a Python build needs one ([#1248](https://github.com/zuke-build/zuke/issues/1248)) ([3530480](https://github.com/zuke-build/zuke/commit/3530480cd2dfd9e53d7e3b0ab84882c7a29ea721))

## [1.7.0](https://github.com/zuke-build/zuke/compare/engine-v1.6.0...engine-v1.7.0) (2026-11-26)


### Features

* **dprint:** format given text through --stdin ([#1190](https://github.com/zuke-build/zuke/issues/1190)) ([62b3769](https://github.com/zuke-build/zuke/commit/62b3769c327334978a6efcfe03ac888382a84537))

## [1.6.0](https://github.com/zuke-build/zuke/compare/engine-v1.5.0...engine-v1.6.0) (2026-11-23)


### Features

* **deno:** add DenoTasks.bundle, and build the release binaries with Node ([#1132](https://github.com/zuke-build/zuke/issues/1132)) ([3dae30e](https://github.com/zuke-build/zuke/commit/3dae30e977a09c18ca8a65fbd26309cf1bb947ff))

## [1.5.0](https://github.com/zuke-build/zuke/compare/engine-v1.4.0...engine-v1.5.0) (2026-11-20)


### Features

* publish the packages to npm as @zuke-build/* ([#1080](https://github.com/zuke-build/zuke/issues/1080)) ([3ce39eb](https://github.com/zuke-build/zuke/commit/3ce39eb2409cc2d12efb41660ee1de04b091f1db))

## [1.4.0](https://github.com/zuke-build/zuke/compare/engine-v1.3.0...engine-v1.4.0) (2026-11-04)


### Features

* **cli:** an SDK project never needs Deno, its launchers and CI run the zuke binary ([#984](https://github.com/zuke-build/zuke/issues/984)) ([a4fd57e](https://github.com/zuke-build/zuke/commit/a4fd57ea4853294083890c0c33d5acf5939cbd52))

## [1.3.0](https://github.com/zuke-build/zuke/compare/engine-v1.2.2...engine-v1.3.0) (2026-11-04)


### Features

* **cli:** the zuke binary runs a Python build on an engine compiled into it, with no Deno ([#982](https://github.com/zuke-build/zuke/issues/982)) ([25f82ab](https://github.com/zuke-build/zuke/commit/25f82ab177c8790478d574deab07df9242879c10))

## [1.2.2](https://github.com/zuke-build/zuke/compare/engine-v1.2.1...engine-v1.2.2) (2026-11-03)


### Bug Fixes

* **engine:** the tool spec carries the tasks a task interface inherits ([#973](https://github.com/zuke-build/zuke/issues/973)) ([981db21](https://github.com/zuke-build/zuke/commit/981db2184c86b7f7189b2cddf4ec48c9809f4d18))

## [1.2.1](https://github.com/zuke-build/zuke/compare/engine-v1.2.0...engine-v1.2.1) (2026-11-03)


### Bug Fixes

* **core:** harden secret redaction, the remote cache, registry launches and the release pipeline ([#966](https://github.com/zuke-build/zuke/issues/966)) ([cd1d3cb](https://github.com/zuke-build/zuke/commit/cd1d3cba395f1e03d9123a4ca3b7a1cd3a3b4c8c))

## [1.2.0](https://github.com/zuke-build/zuke/compare/engine-v1.1.1...engine-v1.2.0) (2026-11-03)


### Features

* **ai:** AiTasks, the reviewers as a task a worker reaches through tool.call ([#959](https://github.com/zuke-build/zuke/issues/959)) ([f87a916](https://github.com/zuke-build/zuke/commit/f87a916d28a4102de9e72a410b732331b67c025b))
* **engine:** publish the tool spec SDK generators read ([#950](https://github.com/zuke-build/zuke/issues/950)) ([87a4f2f](https://github.com/zuke-build/zuke/commit/87a4f2f5046049b3083dedec9205b9154e546f63))

## [1.1.1](https://github.com/zuke-build/zuke/compare/engine-v1.1.0...engine-v1.1.1) (2026-11-03)


### Bug Fixes

* **engine:** answer a tool.call the cancel cut short as cancelled, with its conformance cases ([#941](https://github.com/zuke-build/zuke/issues/941)) ([e401c4e](https://github.com/zuke-build/zuke/commit/e401c4e6a9e52c40ad70a162e35311db33e5b4bc))

## [1.1.0](https://github.com/zuke-build/zuke/compare/engine-v1.0.0...engine-v1.1.0) (2026-11-02)


### Features

* **engine:** serve tool.call, a worker's call to any wrapper's task ([#933](https://github.com/zuke-build/zuke/issues/933)) ([2d7978b](https://github.com/zuke-build/zuke/commit/2d7978b95abea2814aef639d2ee955de718f0777))

## 1.0.0 (2026-11-01)


### ⚠ BREAKING CHANGES

* **cli:** run a build another SDK hosts through @zuke/engine, from the launchers and the zuke command ([#919](https://github.com/zuke-build/zuke/issues/919))

### Features

* **cli:** run a build another SDK hosts through @zuke/engine, from the launchers and the zuke command ([#919](https://github.com/zuke-build/zuke/issues/919)) ([9fbc82e](https://github.com/zuke-build/zuke/commit/9fbc82e86eb390099548180cd0233ebdf2cb0f19))
