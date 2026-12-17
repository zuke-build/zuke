# Changelog

## [1.94.0](https://github.com/zuke-build/zuke/compare/core-v1.93.0...core-v1.94.0) (2026-12-17)


### Features

* **core:** read package-lock.json for outdated on Node ([#1332](https://github.com/zuke-build/zuke/issues/1332)) ([2680386](https://github.com/zuke-build/zuke/commit/26803863e9a3f0940c3d7e7e13e1acc0cdb5ca34))

## [1.93.0](https://github.com/zuke-build/zuke/compare/core-v1.92.1...core-v1.93.0) (2026-12-12)


### Features

* **ai:** let a trusted push review approve, one review per PR at a time ([#1319](https://github.com/zuke-build/zuke/issues/1319)) ([7aa891b](https://github.com/zuke-build/zuke/commit/7aa891b0d42fb2c031bb1490ce554eff1dd6f063))

## [1.92.1](https://github.com/zuke-build/zuke/compare/core-v1.92.0...core-v1.92.1) (2026-12-11)


### Bug Fixes

* **cli:** ask setup's questions on Node, not only on Deno ([#1317](https://github.com/zuke-build/zuke/issues/1317)) ([4f11efb](https://github.com/zuke-build/zuke/commit/4f11efb3903eee4b3477f847d529e9c92d2c450a))

## [1.92.0](https://github.com/zuke-build/zuke/compare/core-v1.91.1...core-v1.92.0) (2026-12-11)


### Features

* **core:** add wait_run, and stop calling a suspended MCP run succeeded ([#1314](https://github.com/zuke-build/zuke/issues/1314)) ([e526275](https://github.com/zuke-build/zuke/commit/e5262758c7721c75a76fbe019c7968f5ee7abd8d))

## [1.91.1](https://github.com/zuke-build/zuke/compare/core-v1.91.0...core-v1.91.1) (2026-12-10)


### Bug Fixes

* **core:** stop a cancelled command together with what it started ([#1311](https://github.com/zuke-build/zuke/issues/1311)) ([b6bf366](https://github.com/zuke-build/zuke/commit/b6bf366a6fa8094bccf099a574ae139b533328e7))

## [1.91.0](https://github.com/zuke-build/zuke/compare/core-v1.90.0...core-v1.91.0) (2026-12-10)


### Features

* **core:** mask a registry run's output like a single-build run's ([#1305](https://github.com/zuke-build/zuke/issues/1305)) ([c31012c](https://github.com/zuke-build/zuke/commit/c31012c7cb21269711b30ee876c74807b82e75ec))


### Bug Fixes

* **core:** return a run's own output from zuke mcp run tools ([#1303](https://github.com/zuke-build/zuke/issues/1303)) ([fb2e606](https://github.com/zuke-build/zuke/commit/fb2e606f8f71d44f5e8a60a9b12b181825a29975))
* **core:** stop a run's body promptly when another process cancels it ([#1309](https://github.com/zuke-build/zuke/issues/1309)) ([5511547](https://github.com/zuke-build/zuke/commit/55115479e7985c62d24c6b742268d0490402aece))

## [1.90.0](https://github.com/zuke-build/zuke/compare/core-v1.89.2...core-v1.90.0) (2026-12-04)


### Features

* **core:** write a command's stdout to a file, and import redirects with it ([#1273](https://github.com/zuke-build/zuke/issues/1273)) ([7b99159](https://github.com/zuke-build/zuke/commit/7b9915900033d27c84d961281d97f825d194bafe))

## [1.89.2](https://github.com/zuke-build/zuke/compare/core-v1.89.1...core-v1.89.2) (2026-12-04)


### Bug Fixes

* **core:** make concurrent installRelease calls robust on Windows ([#1271](https://github.com/zuke-build/zuke/issues/1271)) ([15d2080](https://github.com/zuke-build/zuke/commit/15d20806a6827189832b94c941ae7c6df66e2d68))

## [1.89.1](https://github.com/zuke-build/zuke/compare/core-v1.89.0...core-v1.89.1) (2026-12-02)


### Bug Fixes

* **core:** describe core as typed build automation on Node or Deno ([#1258](https://github.com/zuke-build/zuke/issues/1258)) ([513b9d7](https://github.com/zuke-build/zuke/commit/513b9d7a1f959257de8b8646d3c7adb56e3fe4d4))

## [1.89.0](https://github.com/zuke-build/zuke/compare/core-v1.88.0...core-v1.89.0) (2026-11-30)


### Features

* **core:** install atomically and add RuntimeTasks.confirm; run uv's static build on musl ([#1252](https://github.com/zuke-build/zuke/issues/1252)) ([efb8cad](https://github.com/zuke-build/zuke/commit/efb8cadaae124aeff83cfd3c2025395db616917a))

## [1.88.0](https://github.com/zuke-build/zuke/compare/core-v1.87.0...core-v1.88.0) (2026-11-28)


### Features

* **core:** relaunch registered Node builds with Node, and drop Deno-only wording from the CLI and review jobs ([#1242](https://github.com/zuke-build/zuke/issues/1242)) ([13a736e](https://github.com/zuke-build/zuke/commit/13a736ed276d90d768a6bb4b941734956d5d7952))

## [1.87.0](https://github.com/zuke-build/zuke/compare/core-v1.86.2...core-v1.87.0) (2026-11-27)


### Features

* **core:** stream remote cache uploads to S3 and Azure in parts ([#1233](https://github.com/zuke-build/zuke/issues/1233)) ([fd63d31](https://github.com/zuke-build/zuke/commit/fd63d311a639c3c3ce0575a33209a8b783b4f7ac))


### Bug Fixes

* **core:** cancelling a Node stream never ends the process with an AbortError ([#1228](https://github.com/zuke-build/zuke/issues/1228)) ([90b5f37](https://github.com/zuke-build/zuke/commit/90b5f37531c36bcec12f669548fcc057e2bb76a1))

## [1.86.2](https://github.com/zuke-build/zuke/compare/core-v1.86.1...core-v1.86.2) (2026-11-27)


### Bug Fixes

* **cli:** the launchers bootstrap Deno 2.9.8, on Deno's 2.9 LTS line ([#1226](https://github.com/zuke-build/zuke/issues/1226)) ([2bde807](https://github.com/zuke-build/zuke/commit/2bde80743388aef97910b4bdec48d1c74b45aa4f))

## [1.86.1](https://github.com/zuke-build/zuke/compare/core-v1.86.0...core-v1.86.1) (2026-11-26)


### Bug Fixes

* **core:** find a .cmd tool on PATH on Node on Windows ([#1203](https://github.com/zuke-build/zuke/issues/1203)) ([95b8d9a](https://github.com/zuke-build/zuke/commit/95b8d9a010f2bd5cd4f2e5b47c3dac933c395509))

## [1.86.0](https://github.com/zuke-build/zuke/compare/core-v1.85.0...core-v1.86.0) (2026-11-26)


### Features

* **core:** an append setting for file and stream writes, and more tests on Node ([#1174](https://github.com/zuke-build/zuke/issues/1174)) ([fe70fc2](https://github.com/zuke-build/zuke/commit/fe70fc264339636b61197814914d7ede125667c5))
* **core:** temp directories under a chosen parent, and links in directory listings ([#1159](https://github.com/zuke-build/zuke/issues/1159)) ([7659251](https://github.com/zuke-build/zuke/commit/7659251034bd72f5548243f4c29541ae781cb5e2))


### Bug Fixes

* **core:** give handlers a parseable URL on Deno as on Node ([#1168](https://github.com/zuke-build/zuke/issues/1168)) ([488c154](https://github.com/zuke-build/zuke/commit/488c154773e0839dc0dd8a8601a713b3bde68dcc))

## [1.85.0](https://github.com/zuke-build/zuke/compare/core-v1.84.0...core-v1.85.0) (2026-11-25)


### Features

* **core:** tasks for writing the environment, changing directory, temp files, TCP connections and serving HTTP ([#1154](https://github.com/zuke-build/zuke/issues/1154)) ([7f18230](https://github.com/zuke-build/zuke/commit/7f18230df9d24107b7640ab4dece9ad3fbe605b4))

## [1.84.0](https://github.com/zuke-build/zuke/compare/core-v1.83.2...core-v1.84.0) (2026-11-23)


### Features

* **core:** a node-version input on the action, and nodeVersion in the CI bootstrap ([#1115](https://github.com/zuke-build/zuke/issues/1115)) ([6d44df8](https://github.com/zuke-build/zuke/commit/6d44df88d10e9d6027aa5d34054c8aa40a001c05))
* **core:** tell a Node single executable apart from Node on a script ([#1118](https://github.com/zuke-build/zuke/issues/1118)) ([36e82c8](https://github.com/zuke-build/zuke/commit/36e82c82865fa3f8798391f07bb88fba5e7edd6a))

## [1.83.2](https://github.com/zuke-build/zuke/compare/core-v1.83.1...core-v1.83.2) (2026-11-20)


### Bug Fixes

* **core:** glob skips a directory removed while it walks ([#1099](https://github.com/zuke-build/zuke/issues/1099)) ([3f82ee6](https://github.com/zuke-build/zuke/commit/3f82ee6a967cbacc7d247535cc4756e3093a4d44))

## [1.83.1](https://github.com/zuke-build/zuke/compare/core-v1.83.0...core-v1.83.1) (2026-11-20)


### Bug Fixes

* **core:** untar reads archives the way GNU tar and node-tar do, or refuses them ([#1091](https://github.com/zuke-build/zuke/issues/1091)) ([8e60377](https://github.com/zuke-build/zuke/commit/8e60377a26abde2d08ec2deb0e8807bb421cd0d3))

## [1.83.0](https://github.com/zuke-build/zuke/compare/core-v1.82.0...core-v1.83.0) (2026-11-18)


### Features

* **core:** RuntimeTasks reports cwd, arch and terminals, and exits ([#1072](https://github.com/zuke-build/zuke/issues/1072)) ([e3cdba1](https://github.com/zuke-build/zuke/commit/e3cdba1973c6c430665d4782fc61f3d54a359f88))

## [1.82.0](https://github.com/zuke-build/zuke/compare/core-v1.81.0...core-v1.82.0) (2026-11-18)


### Features

* **core:** a Node backend behind the process seam ([#1027](https://github.com/zuke-build/zuke/issues/1027)) ([af96d17](https://github.com/zuke-build/zuke/commit/af96d1799226b3f8edd136e7095c874cd2294468))
* **core:** run Windows batch files safely from the Node process backend ([#1031](https://github.com/zuke-build/zuke/issues/1031)) ([c4d8f46](https://github.com/zuke-build/zuke/commit/c4d8f463c43218007010bd1cce8b5585ec8d9fe6))
* **core:** runtime-neutral task objects for files, environment, processes, streams and sockets ([#1061](https://github.com/zuke-build/zuke/issues/1061)) ([f9ff22c](https://github.com/zuke-build/zuke/commit/f9ff22cef31cc09642967fee1bc90bd41ca31b3f))
* **core:** serve MCP over HTTP and probe TCP readiness on Node ([#1053](https://github.com/zuke-build/zuke/issues/1053)) ([3a65abe](https://github.com/zuke-build/zuke/commit/3a65abe657b6760aa3eccb034573d0ca56934ff6))
* **core:** start the script behind a node_modules shim directly on Node ([#1033](https://github.com/zuke-build/zuke/issues/1033)) ([4f74194](https://github.com/zuke-build/zuke/commit/4f74194236efc487cef71087a5ec1344bd26fbd4))

## [1.81.0](https://github.com/zuke-build/zuke/compare/core-v1.80.1...core-v1.81.0) (2026-11-04)


### Features

* **cli:** an SDK project never needs Deno, its launchers and CI run the zuke binary ([#984](https://github.com/zuke-build/zuke/issues/984)) ([a4fd57e](https://github.com/zuke-build/zuke/commit/a4fd57ea4853294083890c0c33d5acf5939cbd52))

## [1.80.1](https://github.com/zuke-build/zuke/compare/core-v1.80.0...core-v1.80.1) (2026-11-03)


### Bug Fixes

* **core:** harden secret redaction, the remote cache, registry launches and the release pipeline ([#966](https://github.com/zuke-build/zuke/issues/966)) ([cd1d3cb](https://github.com/zuke-build/zuke/commit/cd1d3cba395f1e03d9123a4ca3b7a1cd3a3b4c8c))

## [1.80.0](https://github.com/zuke-build/zuke/compare/core-v1.79.0...core-v1.80.0) (2026-11-03)


### Features

* **ai:** AiTasks, the reviewers as a task a worker reaches through tool.call ([#959](https://github.com/zuke-build/zuke/issues/959)) ([f87a916](https://github.com/zuke-build/zuke/commit/f87a916d28a4102de9e72a410b732331b67c025b))
* **core:** stream remote cache downloads through a temporary file ([#953](https://github.com/zuke-build/zuke/issues/953)) ([a936c0d](https://github.com/zuke-build/zuke/commit/a936c0df4a5f5290436b520ec99eb58b58701b66))


### Bug Fixes

* **core:** keep a concurrent target's console and service output inside its block ([#958](https://github.com/zuke-build/zuke/issues/958)) ([6e9e5db](https://github.com/zuke-build/zuke/commit/6e9e5dba9ea9bb977d6f2768fc862783ec9d85a8))

## [1.79.0](https://github.com/zuke-build/zuke/compare/core-v1.78.1...core-v1.79.0) (2026-11-03)


### Features

* **core:** stream remote cache archives so memory stays near the compressed size ([#949](https://github.com/zuke-build/zuke/issues/949)) ([1091043](https://github.com/zuke-build/zuke/commit/1091043dfd27996da60ce0cd39212cf88dc7a334))

## [1.78.1](https://github.com/zuke-build/zuke/compare/core-v1.78.0...core-v1.78.1) (2026-11-03)


### Bug Fixes

* **core:** stop the remote cache walk re-entering a looping directory link ([#940](https://github.com/zuke-build/zuke/issues/940)) ([117bf48](https://github.com/zuke-build/zuke/commit/117bf48a089b6794535f176fe6d615b540ca60a2))

## [1.78.0](https://github.com/zuke-build/zuke/compare/core-v1.77.1...core-v1.78.0) (2026-11-02)


### Features

* **core:** keep relative symlinks inside declared outputs in the remote cache ([#935](https://github.com/zuke-build/zuke/issues/935)) ([ed3022d](https://github.com/zuke-build/zuke/commit/ed3022dd300fd2a873b4d052484634751d50b779))

## [1.77.1](https://github.com/zuke-build/zuke/compare/core-v1.77.0...core-v1.77.1) (2026-11-02)


### Bug Fixes

* **core:** keep a concurrent target's command output inside its own block ([#929](https://github.com/zuke-build/zuke/issues/929)) ([e751a8c](https://github.com/zuke-build/zuke/commit/e751a8c4e8ba0f501d08db5a8fb5ea1e93e900fc))

## [1.77.0](https://github.com/zuke-build/zuke/compare/core-v1.76.0...core-v1.77.0) (2026-10-21)


### Features

* **core:** cache SDK outputs with their .git, long paths and a raised size limit ([#893](https://github.com/zuke-build/zuke/issues/893)) ([216de10](https://github.com/zuke-build/zuke/commit/216de102ae73c5c43794bf1e1f2822697313d114))
* **core:** keep tar and zip file modes and zip symlinks on extraction ([#891](https://github.com/zuke-build/zuke/issues/891)) ([a9d3933](https://github.com/zuke-build/zuke/commit/a9d3933c2111768c81312f076af24f101442b117))


### Bug Fixes

* **core:** speed up tar.xz extraction with the system xz ([#892](https://github.com/zuke-build/zuke/issues/892)) ([f86689d](https://github.com/zuke-build/zuke/commit/f86689d8d7398a5f4bc98ad6f5e87b45f2335b14))

## [1.76.0](https://github.com/zuke-build/zuke/compare/core-v1.75.0...core-v1.76.0) (2026-10-21)


### Features

* **core:** remote cache store backed by the GitHub Actions cache ([#877](https://github.com/zuke-build/zuke/issues/877)) ([213d523](https://github.com/zuke-build/zuke/commit/213d5234c03e1fedc314159a77b2f680c2d6c8f5))
* **core:** S3-compatible remote cache store and HTTP store headers ([#883](https://github.com/zuke-build/zuke/issues/883)) ([b3f6ddb](https://github.com/zuke-build/zuke/commit/b3f6ddbb93144d43ca2719a43745a4da12c9cbc8))
* **core:** support tar.xz archives in installRelease and installTree ([#878](https://github.com/zuke-build/zuke/issues/878)) ([88c76a5](https://github.com/zuke-build/zuke/commit/88c76a5e46abcfb33636a4bfabe95d0b7d9118a7))

## [1.75.0](https://github.com/zuke-build/zuke/compare/core-v1.74.0...core-v1.75.0) (2026-10-21)


### Features

* **core:** add an ES256 JWT signer beside the RS256 one ([#869](https://github.com/zuke-build/zuke/issues/869)) ([7681545](https://github.com/zuke-build/zuke/commit/7681545b12c917debe4ff4e77a2bfe76eeec8dda))

## [1.74.0](https://github.com/zuke-build/zuke/compare/core-v1.73.0...core-v1.74.0) (2026-10-19)


### Features

* **core:** render an argv as a paste-able shell command line ([#847](https://github.com/zuke-build/zuke/issues/847)) ([12c43b4](https://github.com/zuke-build/zuke/commit/12c43b4e70a32a2e5ceb08f6ab766fc0aebba724))

## [1.73.0](https://github.com/zuke-build/zuke/compare/core-v1.72.0...core-v1.73.0) (2026-10-14)


### Features

* **cli:** publish the Windows binary to Chocolatey, unsigned until Authenticode lands ([#819](https://github.com/zuke-build/zuke/issues/819)) ([60e24a8](https://github.com/zuke-build/zuke/commit/60e24a814f15ee9603cfc9ebf34f49e7c5e37b7e))


### Bug Fixes

* **core:** wait on a mutex marker Windows reports as access denied ([#822](https://github.com/zuke-build/zuke/issues/822)) ([159da36](https://github.com/zuke-build/zuke/commit/159da364ce6a918672fff8cb05461b284f11ee36)), closes [#821](https://github.com/zuke-build/zuke/issues/821)

## [1.72.0](https://github.com/zuke-build/zuke/compare/core-v1.71.0...core-v1.72.0) (2026-10-12)


### Features

* **cli:** build, sign, attest and tap the zuke CLI as a standalone binary ([#796](https://github.com/zuke-build/zuke/issues/796)) ([e437476](https://github.com/zuke-build/zuke/commit/e437476675e7051547f8e2f50c7598885a28fdda))

## [1.71.0](https://github.com/zuke-build/zuke/compare/core-v1.70.1...core-v1.71.0) (2026-10-11)


### Features

* **core:** add job environments, outputs, sparse matrices, and path filters ([#780](https://github.com/zuke-build/zuke/issues/780)) ([e774671](https://github.com/zuke-build/zuke/commit/e774671891ce8b26ba6510404e5665601ba534f8))

## [1.70.1](https://github.com/zuke-build/zuke/compare/core-v1.70.0...core-v1.70.1) (2026-10-08)


### Bug Fixes

* **core:** register a reshaped secret wherever the query moved it ([#764](https://github.com/zuke-build/zuke/issues/764)) ([714610f](https://github.com/zuke-build/zuke/commit/714610f40b3757f7396424d7cdb7206f7fa25f15))

## [1.70.0](https://github.com/zuke-build/zuke/compare/core-v1.69.0...core-v1.70.0) (2026-10-08)


### Features

* **core:** find the secrets in a credential-bearing command's output ([#761](https://github.com/zuke-build/zuke/issues/761)) ([254e471](https://github.com/zuke-build/zuke/commit/254e471e0d89e94a955d425007c31f6fc9faec17))

## [1.69.0](https://github.com/zuke-build/zuke/compare/core-v1.68.0...core-v1.69.0) (2026-10-08)


### Features

* **core:** keep outdated --update from corrupting the lock; add --min-dep-age and --entrypoint ([#754](https://github.com/zuke-build/zuke/issues/754)) ([3bd7a2d](https://github.com/zuke-build/zuke/commit/3bd7a2d7ba470cf6bad52c9f0e3442fa0573f005))

## [1.68.0](https://github.com/zuke-build/zuke/compare/core-v1.67.0...core-v1.68.0) (2026-10-07)


### Features

* **core:** export the CLI palette and version panel, and follow the lock setting in zuke --version ([#745](https://github.com/zuke-build/zuke/issues/745)) ([2ee5d72](https://github.com/zuke-build/zuke/commit/2ee5d727ea027a66a8e6ef4dc7a5daafc60b0077))


### Bug Fixes

* **core:** list each outdated package once, however many ranges pin it ([#753](https://github.com/zuke-build/zuke/issues/753)) ([b6c723b](https://github.com/zuke-build/zuke/commit/b6c723b07c5d0a39a33cb994d4148e45e5f176ab))

## [1.67.0](https://github.com/zuke-build/zuke/compare/core-v1.66.0...core-v1.67.0) (2026-10-07)


### Features

* **core:** rich build-CLI output with a ZUKE_PLAIN / --plain switch ([#735](https://github.com/zuke-build/zuke/issues/735)) ([e345b58](https://github.com/zuke-build/zuke/commit/e345b5844ecb9fee40cc9843b7f3bf23d2d781bb))

## [1.66.0](https://github.com/zuke-build/zuke/compare/core-v1.65.0...core-v1.66.0) (2026-10-07)


### Features

* **core:** export the plaintext-backend guard, the bounded body reader and an RS256 JWT signer ([#726](https://github.com/zuke-build/zuke/issues/726)) ([88a38f9](https://github.com/zuke-build/zuke/commit/88a38f91f4c00a6322b3048385534cc262028c46))

## [1.65.0](https://github.com/zuke-build/zuke/compare/core-v1.64.0...core-v1.65.0) (2026-10-06)


### Features

* **ai:** one combined pull-request comment for a target's reviewers ([#702](https://github.com/zuke-build/zuke/issues/702)) ([adcfeb8](https://github.com/zuke-build/zuke/commit/adcfeb846c9e5f095b00124abaead2308e1093c8))

## [1.64.0](https://github.com/zuke-build/zuke/compare/core-v1.63.0...core-v1.64.0) (2026-10-05)


### Features

* **ai:** add progress reactions on pull requests ([#693](https://github.com/zuke-build/zuke/issues/693)) ([949cb79](https://github.com/zuke-build/zuke/commit/949cb7970a73f56e3d1ba0d30c204ec88c9eddee))

## [1.63.0](https://github.com/zuke-build/zuke/compare/core-v1.62.0...core-v1.63.0) (2026-10-05)


### Features

* **core:** export one hardened URL redactor every package can share ([#690](https://github.com/zuke-build/zuke/issues/690)) ([549ac27](https://github.com/zuke-build/zuke/commit/549ac272e050e5b5666f68c57a9d9bfb605fcd8f))

## [1.62.0](https://github.com/zuke-build/zuke/compare/core-v1.61.0...core-v1.62.0) (2026-10-05)


### Features

* **core:** run-held locks and in-flight validations ([#685](https://github.com/zuke-build/zuke/issues/685)) ([f71f838](https://github.com/zuke-build/zuke/commit/f71f83835940bce6e5ead223c2f9dc3496cde7b4))

## [1.61.0](https://github.com/zuke-build/zuke/compare/core-v1.60.1...core-v1.61.0) (2026-10-01)


### Features

* **core:** add .onFailure() to cancel runs on target failure ([#680](https://github.com/zuke-build/zuke/issues/680)) ([2c0c14d](https://github.com/zuke-build/zuke/commit/2c0c14dd98a825ea0be5545f82d0a7fdbc1525a8))

## [1.60.1](https://github.com/zuke-build/zuke/compare/core-v1.60.0...core-v1.60.1) (2026-09-30)


### Bug Fixes

* **core:** sort targets alphabetically in --help and --list ([#670](https://github.com/zuke-build/zuke/issues/670)) ([4a02089](https://github.com/zuke-build/zuke/commit/4a020891df9fa6030764038b85ad13619fb76fa5))

## [1.60.0](https://github.com/zuke-build/zuke/compare/core-v1.59.0...core-v1.60.0) (2026-09-21)


### Features

* **core:** resolve doc specs by one rule, and answer --version on the build ([#660](https://github.com/zuke-build/zuke/issues/660)) ([de5af3f](https://github.com/zuke-build/zuke/commit/de5af3f7c2204aafd075ce0be63187d439bb2b77))

## [1.59.0](https://github.com/zuke-build/zuke/compare/core-v1.58.0...core-v1.59.0) (2026-09-21)


### Features

* **cli:** group the help, move detail behind per-command help, merge both surfaces ([#649](https://github.com/zuke-build/zuke/issues/649)) ([50987ff](https://github.com/zuke-build/zuke/commit/50987ff8b3a64fee4efa576e6f211732e1d917a7))
* **core:** add `outdated --update` to bump the versions the lock resolves ([#645](https://github.com/zuke-build/zuke/issues/645)) ([56c9d39](https://github.com/zuke-build/zuke/commit/56c9d39a8ff08ace7c8758532c3eda5f251d5516))

## [1.58.0](https://github.com/zuke-build/zuke/compare/core-v1.57.0...core-v1.58.0) (2026-09-21)


### Features

* **core:** export the default env reader, and drop console's wordmark copy ([#643](https://github.com/zuke-build/zuke/issues/643)) ([0b67f33](https://github.com/zuke-build/zuke/commit/0b67f335f444fc52291b9abddcd571726d5c7c56)), closes [#639](https://github.com/zuke-build/zuke/issues/639)

## [1.57.0](https://github.com/zuke-build/zuke/compare/core-v1.56.0...core-v1.57.0) (2026-09-21)


### Features

* **ai:** remember refutations, adjudicate dropped findings, answer rebuttals on command ([#629](https://github.com/zuke-build/zuke/issues/629)) ([f63dd63](https://github.com/zuke-build/zuke/commit/f63dd6387f8a2b470e2f43572ecfb132028a4f89))
* **core:** open every run with a version and platform banner ([#630](https://github.com/zuke-build/zuke/issues/630)) ([5917780](https://github.com/zuke-build/zuke/commit/59177807f1bb5cb3d211622f9987761b6cae6899))


### Bug Fixes

* **core:** widen the version constant so a bump cannot stale the API docs ([#635](https://github.com/zuke-build/zuke/issues/635)) ([fdefeeb](https://github.com/zuke-build/zuke/commit/fdefeeb2fa3c95a211006be6f6adca9f09303305)), closes [#633](https://github.com/zuke-build/zuke/issues/633)

## [1.56.0](https://github.com/zuke-build/zuke/compare/core-v1.55.1...core-v1.56.0) (2026-09-17)


### Features

* **core:** job-level concurrency and an issue_comment trigger ([#619](https://github.com/zuke-build/zuke/issues/619)) ([8efb253](https://github.com/zuke-build/zuke/commit/8efb2532fb5664ed8164c626ee005d1775e2afbf)), closes [#618](https://github.com/zuke-build/zuke/issues/618)

## [1.55.1](https://github.com/zuke-build/zuke/compare/core-v1.55.0...core-v1.55.1) (2026-09-14)


### Bug Fixes

* **core:** run Deno, not the build, when a compiled build spawns deno ([#604](https://github.com/zuke-build/zuke/issues/604)) ([533d4a5](https://github.com/zuke-build/zuke/commit/533d4a538366c7d9068cea9794cb2e4200d47cf5))

## [1.55.0](https://github.com/zuke-build/zuke/compare/core-v1.54.0...core-v1.55.0) (2026-09-14)


### Features

* **core:** give a validation the run's redactor ([#598](https://github.com/zuke-build/zuke/issues/598)) ([53caca9](https://github.com/zuke-build/zuke/commit/53caca91e33383779075a25c9099907b8fd0c255))
* **core:** let a tool wrapper write to its tool's stdin ([#592](https://github.com/zuke-build/zuke/issues/592)) ([bf29e34](https://github.com/zuke-build/zuke/commit/bf29e348d6e05f7bca2c630b6d154961f133c4c7)), closes [#591](https://github.com/zuke-build/zuke/issues/591)

## [1.54.0](https://github.com/zuke-build/zuke/compare/core-v1.53.0...core-v1.54.0) (2026-09-12)


### Features

* **core:** export cliReporter, the console sink for a command surface ([#584](https://github.com/zuke-build/zuke/issues/584)) ([ef673f1](https://github.com/zuke-build/zuke/commit/ef673f11359144ebf5ddae6cd1fea1123b8b0d68))


### Bug Fixes

* **cli:** route every console write through an escaping sink ([#582](https://github.com/zuke-build/zuke/issues/582)) ([245a3af](https://github.com/zuke-build/zuke/commit/245a3aff2b643f2cbb26a13761f85bef3ef5fbfd))

## [1.53.0](https://github.com/zuke-build/zuke/compare/core-v1.52.0...core-v1.53.0) (2026-09-11)


### Features

* **core:** the seams the credential and scope fixes need ([#566](https://github.com/zuke-build/zuke/issues/566)) ([97cf6ab](https://github.com/zuke-build/zuke/commit/97cf6ab1859911c3dfbfe6f9314ba5d7527af4d1))


### Bug Fixes

* **cli:** neutralise the CLI's own output on an Actions runner ([#571](https://github.com/zuke-build/zuke/issues/571)) ([6a82a5c](https://github.com/zuke-build/zuke/commit/6a82a5cf98bd66ae5fb224b2d8e3c49b9c91bf14))
* **core:** keep a hostile target name inside its summary cell ([#565](https://github.com/zuke-build/zuke/issues/565)) ([9eb334d](https://github.com/zuke-build/zuke/commit/9eb334d513125011747fbacb0cffdc4b317c1e1f)), closes [#554](https://github.com/zuke-build/zuke/issues/554)
* **core:** neutralise every line Zuke prints on an Actions runner, not only the renderer's ([#569](https://github.com/zuke-build/zuke/issues/569)) ([3544830](https://github.com/zuke-build/zuke/commit/354483054e3b4f7390c916a395fedfe8ec556af7)), closes [#567](https://github.com/zuke-build/zuke/issues/567)
* **core:** route every command-surface write through the escaping sink ([#576](https://github.com/zuke-build/zuke/issues/576)) ([2b26631](https://github.com/zuke-build/zuke/commit/2b266312525e027b17e9ffdc6b371254e4a2f743))

## [1.52.0](https://github.com/zuke-build/zuke/compare/core-v1.51.0...core-v1.52.0) (2026-09-10)


### Features

* **core:** refuse symlinked restore paths and bound remote-cache artifacts ([#552](https://github.com/zuke-build/zuke/issues/552)) ([3dcab8d](https://github.com/zuke-build/zuke/commit/3dcab8d34cc1066ea69e78727cb02b8ea1f1e581)), closes [#549](https://github.com/zuke-build/zuke/issues/549)


### Bug Fixes

* **console:** escape the two workflow-command sites [#547](https://github.com/zuke-build/zuke/issues/547) left for later ([#550](https://github.com/zuke-build/zuke/issues/550)) ([ab68a70](https://github.com/zuke-build/zuke/commit/ab68a703b4a3dc4b58afbff620075b0008651c14)), closes [#546](https://github.com/zuke-build/zuke/issues/546)
* **core:** redact the job summary at the one writer that produces it ([#560](https://github.com/zuke-build/zuke/issues/560)) ([11569a2](https://github.com/zuke-build/zuke/commit/11569a289e71199abf85e45ef6ed195efcb69315))

## [1.51.0](https://github.com/zuke-build/zuke/compare/core-v1.50.0...core-v1.51.0) (2026-09-10)


### Features

* **core:** harden the registry launch, scaffold, spawn and workflow-gate paths ([#542](https://github.com/zuke-build/zuke/issues/542)) ([4257b0b](https://github.com/zuke-build/zuke/commit/4257b0bc5ef5e387a44f913349646d4baccd1654))
* **core:** neutralise workflow-command sequences in GitHub-mode output and redact the job summary ([#547](https://github.com/zuke-build/zuke/issues/547)) ([a46fd72](https://github.com/zuke-build/zuke/commit/a46fd7287c913d937b4d0bb46d0c22b87ddd8ba7))


### Bug Fixes

* **core:** correct the lock-refresh advice zuke outdated prints ([#543](https://github.com/zuke-build/zuke/issues/543)) ([5abc20a](https://github.com/zuke-build/zuke/commit/5abc20ae8f123d86fcf4bbdc2221cafce791fe31)), closes [#539](https://github.com/zuke-build/zuke/issues/539) [#541](https://github.com/zuke-build/zuke/issues/541)

## [1.50.0](https://github.com/zuke-build/zuke/compare/core-v1.49.1...core-v1.50.0) (2026-09-10)


### Features

* **core:** expose the resolved run plan to a body and a condition ([#533](https://github.com/zuke-build/zuke/issues/533)) ([be5bb9b](https://github.com/zuke-build/zuke/commit/be5bb9b19333897bd0aad718dbb9919b35f7e135))

## [1.49.1](https://github.com/zuke-build/zuke/compare/core-v1.49.0...core-v1.49.1) (2026-09-09)


### Bug Fixes

* **core:** apply the retained-write check to the effect path too ([#531](https://github.com/zuke-build/zuke/issues/531)) ([13fee96](https://github.com/zuke-build/zuke/commit/13fee96ed3e74c25eb5fee02739961cd0bf91352)), closes [#530](https://github.com/zuke-build/zuke/issues/530)
* **core:** record a resume's parameter overrides in the audit trail ([#523](https://github.com/zuke-build/zuke/issues/523)) ([d59d7af](https://github.com/zuke-build/zuke/commit/d59d7af3ceb5be3b8e3ae7c9652eaf19c756b1e7)), closes [#522](https://github.com/zuke-build/zuke/issues/522)
* **core:** report a held-back state write that a later conflict destroys ([#527](https://github.com/zuke-build/zuke/issues/527)) ([4057e90](https://github.com/zuke-build/zuke/commit/4057e909edece34b6e9d72cb89543f208c1013c9)), closes [#511](https://github.com/zuke-build/zuke/issues/511)
* **core:** settle the targets a terminal run never reached, whichever way it ended ([#528](https://github.com/zuke-build/zuke/issues/528)) ([b04127b](https://github.com/zuke-build/zuke/commit/b04127b29e3ebbf951ada322f8b6079d1cf28340)), closes [#505](https://github.com/zuke-build/zuke/issues/505)

## [1.49.0](https://github.com/zuke-build/zuke/compare/core-v1.48.2...core-v1.49.0) (2026-09-09)


### Features

* **core:** ctx.state.trySet reports whether a durable write landed ([#513](https://github.com/zuke-build/zuke/issues/513)) ([3f6f5f2](https://github.com/zuke-build/zuke/commit/3f6f5f2a88631b0edbc33a47c78e8ad0f91e8d2e))
* **core:** let a parameter declare its CLI flag ([#518](https://github.com/zuke-build/zuke/issues/518)) ([2af2f24](https://github.com/zuke-build/zuke/commit/2af2f2484095628e79ad9c75ac4d06b8fdf02332)), closes [#517](https://github.com/zuke-build/zuke/issues/517)

## [1.48.2](https://github.com/zuke-build/zuke/compare/core-v1.48.1...core-v1.48.2) (2026-09-08)


### Bug Fixes

* **core:** settle a target's wait whenever its run settles ([#507](https://github.com/zuke-build/zuke/issues/507)) ([5714993](https://github.com/zuke-build/zuke/commit/5714993e2fd7112fcee8990e4d6111cd4084a1a0))

## [1.48.1](https://github.com/zuke-build/zuke/compare/core-v1.48.0...core-v1.48.1) (2026-09-08)


### Bug Fixes

* **core:** fan-out jobs no longer add an unpinned checkout after the prelude ([#502](https://github.com/zuke-build/zuke/issues/502)) ([2d109b3](https://github.com/zuke-build/zuke/commit/2d109b36155afc10107239b6d2431fff953f95f6)), closes [#501](https://github.com/zuke-build/zuke/issues/501)

## [1.48.0](https://github.com/zuke-build/zuke/compare/core-v1.47.0...core-v1.48.0) (2026-09-08)


### Features

* **core:** advertise MCP protocol revision 2025-11-25 ([#491](https://github.com/zuke-build/zuke/issues/491)) ([9e0d982](https://github.com/zuke-build/zuke/commit/9e0d982e1cdf5bea6027e2b106e94f26e8bcc206))
* **core:** serve OAuth protected resource metadata from the MCP server ([#488](https://github.com/zuke-build/zuke/issues/488)) ([092dba1](https://github.com/zuke-build/zuke/commit/092dba13fe095bfc3369df02eee121cf78b7065f))

## [1.47.0](https://github.com/zuke-build/zuke/compare/core-v1.46.0...core-v1.47.0) (2026-09-07)


### Features

* **core:** add an McpAuthenticator seam for the MCP server ([#473](https://github.com/zuke-build/zuke/issues/473)) ([6b31312](https://github.com/zuke-build/zuke/commit/6b31312682b8f6106aaf5ff60f047f37cb52e5c0))
* **core:** force a target's outcome on a live run ([#482](https://github.com/zuke-build/zuke/issues/482)) ([94beca0](https://github.com/zuke-build/zuke/commit/94beca0f8505f99d7488adf6f4ec2393514ee6ac))
* **core:** record a run's initiator, distinct from its last writer ([#476](https://github.com/zuke-build/zuke/issues/476)) ([b4ab66c](https://github.com/zuke-build/zuke/commit/b4ab66c71aa6e9ff346c6ce66127bdbbfd4aca2e))
* **core:** refuse a build parameter that renders as a built-in CLI flag ([#486](https://github.com/zuke-build/zuke/issues/486)) ([2605aaf](https://github.com/zuke-build/zuke/commit/2605aaf4cf4584bb2571326a75609c9b9d4a2650))
* **core:** role-based authorization for the MCP server ([#483](https://github.com/zuke-build/zuke/issues/483)) ([d8c2b97](https://github.com/zuke-build/zuke/commit/d8c2b97fac51f2e132e4b4005000b5cd9d88fb14))

## [1.46.0](https://github.com/zuke-build/zuke/compare/core-v1.45.0...core-v1.46.0) (2026-09-02)


### Features

* summary notes in the run record, on the check target, and from the remaining wrappers ([#465](https://github.com/zuke-build/zuke/issues/465)) ([cb25d83](https://github.com/zuke-build/zuke/commit/cb25d8303ac12bbb31335bfc8ef55082a4c7c71f))

## [1.45.0](https://github.com/zuke-build/zuke/compare/core-v1.44.0...core-v1.45.0) (2026-09-02)


### Features

* **core:** reportTestCounts, one summary shape for every test-runner wrapper ([#459](https://github.com/zuke-build/zuke/issues/459)) ([22c1c1b](https://github.com/zuke-build/zuke/commit/22c1c1beef91207412acfbcb1aeed4ba4696ed92)), closes [#456](https://github.com/zuke-build/zuke/issues/456)

## [1.44.0](https://github.com/zuke-build/zuke/compare/core-v1.43.0...core-v1.44.0) (2026-09-02)


### Features

* **core:** per-target summary notes in the build summary ([#450](https://github.com/zuke-build/zuke/issues/450)) ([7882f14](https://github.com/zuke-build/zuke/commit/7882f14967b9109aa391b214d3206a7f5388e027))

## [1.43.0](https://github.com/zuke-build/zuke/compare/core-v1.42.1...core-v1.43.0) (2026-09-02)


### Features

* **core:** `FileTasks.symlink` and `readLink`, with a force mode ([#438](https://github.com/zuke-build/zuke/issues/438)) ([6ce3bd0](https://github.com/zuke-build/zuke/commit/6ce3bd0763a093e4ed039d6fefd47e31b323ee9e))
* **core:** a `zuke outdated` command for stale JSR pins ([#441](https://github.com/zuke-build/zuke/issues/441)) ([4d53db2](https://github.com/zuke-build/zuke/commit/4d53db2c2eb739c59c77b1119c3653b7fad821ed))

## [1.42.1](https://github.com/zuke-build/zuke/compare/core-v1.42.0...core-v1.42.1) (2026-08-26)


### Bug Fixes

* **core:** retry a record publish that loses to a concurrent reader ([#395](https://github.com/zuke-build/zuke/issues/395)) ([77b468b](https://github.com/zuke-build/zuke/commit/77b468b504977cb33fa385fe3912c0feb0fa9470)), closes [#394](https://github.com/zuke-build/zuke/issues/394)

## [1.42.0](https://github.com/zuke-build/zuke/compare/core-v1.41.0...core-v1.42.0) (2026-08-26)


### Features

* **core:** list the locks a state store holds ([#392](https://github.com/zuke-build/zuke/issues/392)) ([1f6c7ed](https://github.com/zuke-build/zuke/commit/1f6c7edfc1cbe1dfa2935adbb0c0044e16e9d570)), closes [#391](https://github.com/zuke-build/zuke/issues/391)

## [1.41.0](https://github.com/zuke-build/zuke/compare/core-v1.40.0...core-v1.41.0) (2026-08-25)


### Features

* **core:** wait for a contended target lock ([#379](https://github.com/zuke-build/zuke/issues/379)) ([67a78b8](https://github.com/zuke-build/zuke/commit/67a78b89067482039c111a1823a38043c1b5358b))


### Bug Fixes

* **core:** match absolute glob patterns ([#375](https://github.com/zuke-build/zuke/issues/375)) ([d57ba82](https://github.com/zuke-build/zuke/commit/d57ba8246db85c103d79632fe9118fd5e8e0ed8a)), closes [#374](https://github.com/zuke-build/zuke/issues/374)

## [1.40.0](https://github.com/zuke-build/zuke/compare/core-v1.39.0...core-v1.40.0) (2026-08-22)


### Features

* **console:** Zuke logo task, gh api task, and a browser opener in core ([#366](https://github.com/zuke-build/zuke/issues/366)) ([2b1453d](https://github.com/zuke-build/zuke/commit/2b1453ddaa3bd6b77437b4b39369ddc224393b8a))

## [1.39.0](https://github.com/zuke-build/zuke/compare/core-v1.38.3...core-v1.39.0) (2026-08-13)


### Features

* **gh:** release-asset uploads, the Gemini extension archive, and a coverage push to 98% ([#352](https://github.com/zuke-build/zuke/issues/352)) ([a678f35](https://github.com/zuke-build/zuke/commit/a678f35c3baea51ebb837dbf2cc0e100760ff0ae))

## [1.38.3](https://github.com/zuke-build/zuke/compare/core-v1.38.2...core-v1.38.3) (2026-08-13)


### Bug Fixes

* **cli:** escape line separators in generated literals; license headers and review docs ([#347](https://github.com/zuke-build/zuke/issues/347)) ([114f842](https://github.com/zuke-build/zuke/commit/114f84246e83fc6fb0bd12b55e8eb04192978074))

## [1.38.2](https://github.com/zuke-build/zuke/compare/core-v1.38.1...core-v1.38.2) (2026-08-11)


### Bug Fixes

* **core:** stop a lost lease from rolling back a run another process owns ([#332](https://github.com/zuke-build/zuke/issues/332)) ([c15aab2](https://github.com/zuke-build/zuke/commit/c15aab2984f4a9b85a36b244a6e2e9c0d243b55a))

## [1.38.1](https://github.com/zuke-build/zuke/compare/core-v1.38.0...core-v1.38.1) (2026-08-11)


### Bug Fixes

* **core:** close three trust gaps at the backend, registry and cache boundaries ([#330](https://github.com/zuke-build/zuke/issues/330)) ([37fbf34](https://github.com/zuke-build/zuke/commit/37fbf3469316dd5e95243d6ea7bb1cdd1b114c3b))

## [1.38.0](https://github.com/zuke-build/zuke/compare/core-v1.37.0...core-v1.38.0) (2026-08-11)


### Features

* **core:** scope run recovery to the build that owns the run ([#328](https://github.com/zuke-build/zuke/issues/328)) ([0aabb2b](https://github.com/zuke-build/zuke/commit/0aabb2b9c0d5149c17201ce755d1b62d1106a68f))

## [1.37.0](https://github.com/zuke-build/zuke/compare/core-v1.36.0...core-v1.37.0) (2026-08-11)


### Features

* **core:** enforce operator token over whole run plan ([#324](https://github.com/zuke-build/zuke/issues/324)) ([4b44379](https://github.com/zuke-build/zuke/commit/4b443799cb11f5e216fdc1be44cf7cc659956677))


### Bug Fixes

* **core:** redact a multi-line secret line by line ([#326](https://github.com/zuke-build/zuke/issues/326)) ([7bbb75a](https://github.com/zuke-build/zuke/commit/7bbb75af025f18d0a4582b8ae514efead72924de))

## [1.36.0](https://github.com/zuke-build/zuke/compare/core-v1.35.0...core-v1.36.0) (2026-08-10)


### Features

* **core:** give a run a lease, so slow and dead stop looking alike ([#322](https://github.com/zuke-build/zuke/issues/322)) ([eb4945b](https://github.com/zuke-build/zuke/commit/eb4945bfbbd30b318fcb7ee6f4bf4ca8ade29d2d))
* **core:** reap abandoned runs and give a run a deadline ([#323](https://github.com/zuke-build/zuke/issues/323)) ([f7832a7](https://github.com/zuke-build/zuke/commit/f7832a792da694d845803c8ea0dc53e67bf0974d))
* **core:** record an effect's intent before it runs, and re-drive it ([#320](https://github.com/zuke-build/zuke/issues/320)) ([909b09c](https://github.com/zuke-build/zuke/commit/909b09c35b4453b29d287e92d53e12021541589f))

## [1.35.0](https://github.com/zuke-build/zuke/compare/core-v1.34.0...core-v1.35.0) (2026-08-10)


### Features

* **core:** expose per-target outcomes on the target context ([#317](https://github.com/zuke-build/zuke/issues/317)) ([c151f42](https://github.com/zuke-build/zuke/commit/c151f42c3f62cfcdd14cb0d1607199bf92b8bb8b))


### Bug Fixes

* **core:** let an always target wait for its dependencies to settle ([#318](https://github.com/zuke-build/zuke/issues/318)) ([ef18769](https://github.com/zuke-build/zuke/commit/ef1876956043a4213e4a1c3df2a57bbbd4e9cae7))

## [1.34.0](https://github.com/zuke-build/zuke/compare/core-v1.33.0...core-v1.34.0) (2026-08-08)


### Features

* **core:** generate the Zuke action as every job's prelude ([#302](https://github.com/zuke-build/zuke/issues/302)) ([0b050e2](https://github.com/zuke-build/zuke/commit/0b050e206bbc65ad8e437ca520923ac7cdfa0fa3))

## [1.33.0](https://github.com/zuke-build/zuke/compare/core-v1.32.1...core-v1.33.0) (2026-08-07)


### Features

* **core:** generate every workflow, sourcing pins from the committed files ([#298](https://github.com/zuke-build/zuke/issues/298)) ([dc12a61](https://github.com/zuke-build/zuke/commit/dc12a61e191f48b13f6f51c9fa7b52228d12c9be))
* **core:** prepare every workflow step for generation ([#295](https://github.com/zuke-build/zuke/issues/295)) ([29e54ee](https://github.com/zuke-build/zuke/commit/29e54ee51335c26d9e50acc0bc69d5d8c0152e95))

## [1.32.1](https://github.com/zuke-build/zuke/compare/core-v1.32.0...core-v1.32.1) (2026-07-28)


### Bug Fixes

* **core:** run compensations for unproven targets and share one filesystem mutex ([#277](https://github.com/zuke-build/zuke/issues/277)) ([7b4b143](https://github.com/zuke-build/zuke/commit/7b4b14325df24561e9aaea530de1616d6cdf6631))

## [1.32.0](https://github.com/zuke-build/zuke/compare/core-v1.31.1...core-v1.32.0) (2026-07-27)


### Features

* **core:** add a wrapper conformance test helper ([#272](https://github.com/zuke-build/zuke/issues/272)) ([0848174](https://github.com/zuke-build/zuke/commit/08481740d176f5fc2b0035f7c4bf6d67200f3090))
* **core:** add splitShellArgs, cap captured output, escalate kills, redact echoes ([#267](https://github.com/zuke-build/zuke/issues/267)) ([08f63fd](https://github.com/zuke-build/zuke/commit/08f63fd33fa2b1010e586637d66aaf8fe435a745))
* **core:** reject unknown CLI flags and refuse degraded resumes ([#265](https://github.com/zuke-build/zuke/issues/265)) ([6168b93](https://github.com/zuke-build/zuke/commit/6168b939096afc446c3eefdd8f2f05a2326248bf))


### Bug Fixes

* **core:** clone forEach builders and expire stale fs-store mutexes ([#266](https://github.com/zuke-build/zuke/issues/266)) ([df52c5e](https://github.com/zuke-build/zuke/commit/df52c5e0862f03a472b426189857849e5385e20f))

## [1.31.1](https://github.com/zuke-build/zuke/compare/core-v1.31.0...core-v1.31.1) (2026-07-24)


### Bug Fixes

* **core:** reconstruct GNU @LongLink tar names and accept any target-body return ([#262](https://github.com/zuke-build/zuke/issues/262)) ([06a5525](https://github.com/zuke-build/zuke/commit/06a5525f31138be2911e77eecc4bb11a3dc7defc))
* **core:** unlink a leaf symlink before writing, and cache ancestor lstats ([#264](https://github.com/zuke-build/zuke/issues/264)) ([76591d5](https://github.com/zuke-build/zuke/commit/76591d5fe5c5253ded3b3e7bce04f51d0a92d7b6))

## [1.31.0](https://github.com/zuke-build/zuke/compare/core-v1.30.4...core-v1.31.0) (2026-07-23)


### Features

* **core:** add a SubcommandSettings base and single-source the HCL wrappers ([#258](https://github.com/zuke-build/zuke/issues/258)) ([53b2719](https://github.com/zuke-build/zuke/commit/53b2719d25f48400c757ac40b7df9f53dd10f7d0))

## [1.30.4](https://github.com/zuke-build/zuke/compare/core-v1.30.3...core-v1.30.4) (2026-07-22)


### Bug Fixes

* **core:** flag dead ordering edges; document the fan-out ordering limit ([#253](https://github.com/zuke-build/zuke/issues/253)) ([807be57](https://github.com/zuke-build/zuke/commit/807be57c87eec3d0c72079756b9cdd10d97560c4))
* **core:** reject wait gates inside a fan-out (forEach) ([#249](https://github.com/zuke-build/zuke/issues/249)) ([2efd81b](https://github.com/zuke-build/zuke/commit/2efd81bce4b348c0dbffd4b68414f8f62ebb1a26))

## [1.30.3](https://github.com/zuke-build/zuke/compare/core-v1.30.2...core-v1.30.3) (2026-07-22)


### Bug Fixes

* **core:** required array parameters stay required ([#245](https://github.com/zuke-build/zuke/issues/245)) ([79d7656](https://github.com/zuke-build/zuke/commit/79d76565f29a5aae0e61b39db45d740fff3590f3))

## [1.30.2](https://github.com/zuke-build/zuke/compare/core-v1.30.1...core-v1.30.2) (2026-07-20)


### Bug Fixes

* **core:** harden executor cancellation, graph validation, and state edge cases ([#226](https://github.com/zuke-build/zuke/issues/226)) ([aa3cedf](https://github.com/zuke-build/zuke/commit/aa3cedfc8a380cd5958da5968cd6f5b6f081ac79))
* **core:** honour the ustar prefix field so long tar paths extract correctly ([#228](https://github.com/zuke-build/zuke/issues/228)) ([0b57325](https://github.com/zuke-build/zuke/commit/0b5732594c36d585745a8ee377fedd89f965f9a5))

## [1.30.1](https://github.com/zuke-build/zuke/compare/core-v1.30.0...core-v1.30.1) (2026-07-20)


### Bug Fixes

* **core:** validate MCP Origin and redact URLs; fix ai diff parsing ([#223](https://github.com/zuke-build/zuke/issues/223)) ([0015ad0](https://github.com/zuke-build/zuke/commit/0015ad0ed5964d0244e344431d2eb6e0ecabadee))

## [1.30.0](https://github.com/zuke-build/zuke/compare/core-v1.29.0...core-v1.30.0) (2026-07-20)


### Features

* **core:** add a doc command to print a package's API in isolation ([#218](https://github.com/zuke-build/zuke/issues/218)) ([03d8744](https://github.com/zuke-build/zuke/commit/03d874445fbd37a65a7eeb50f124c203f75d4a31))
* **core:** add prependPath to put a provisioned dir on PATH ([#217](https://github.com/zuke-build/zuke/issues/217)) ([b581d5b](https://github.com/zuke-build/zuke/commit/b581d5bd9ce7ed82f69bd407970581b5a149c331))
* **core:** install multi-file runtime trees via installTree ([#215](https://github.com/zuke-build/zuke/issues/215)) ([7e4c22d](https://github.com/zuke-build/zuke/commit/7e4c22d62b27f0bd6f20761f5f53ae062505ae53))


### Bug Fixes

* **core:** executor async-safety and durable wait-timeout ([#219](https://github.com/zuke-build/zuke/issues/219)) ([2687bf3](https://github.com/zuke-build/zuke/commit/2687bf3e12128daae5087a4e1b5e806008392ec8))

## [1.29.0](https://github.com/zuke-build/zuke/compare/core-v1.28.0...core-v1.29.0) (2026-07-19)


### Features

* **core:** runs list --counts and typed kubectl getNamespaces ([#211](https://github.com/zuke-build/zuke/issues/211)) ([b0d9a61](https://github.com/zuke-build/zuke/commit/b0d9a615b9e86c72b8965f5982e24c540f9933e9))

## [1.28.0](https://github.com/zuke-build/zuke/compare/core-v1.27.0...core-v1.28.0) (2026-07-19)


### Features

* **core:** npm-package tool provisioning in toolchain() ([#206](https://github.com/zuke-build/zuke/issues/206)) ([e233be2](https://github.com/zuke-build/zuke/commit/e233be2b75b52d1445a84ebd28950aafbd8c1e4d))
* **core:** zip archive support in installRelease ([#207](https://github.com/zuke-build/zuke/issues/207)) ([ba94e4e](https://github.com/zuke-build/zuke/commit/ba94e4e2561f663facb0c7f5dc9955c262e68525))

## [1.27.0](https://github.com/zuke-build/zuke/compare/core-v1.26.0...core-v1.27.0) (2026-07-19)


### Features

* **core:** fan-out items run their own onCancel compensation ([#199](https://github.com/zuke-build/zuke/issues/199)) ([641adfb](https://github.com/zuke-build/zuke/commit/641adfbbfb0c1fd037fbf3e50fb4d06dbc983131))
* **core:** lazy edge provider for batch ordering ([#203](https://github.com/zuke-build/zuke/issues/203)) ([4880229](https://github.com/zuke-build/zuke/commit/4880229d392349d0f8a4c3ba242182545f413c25))
* **core:** run-record retention and runs prune ([#201](https://github.com/zuke-build/zuke/issues/201)) ([ce118fd](https://github.com/zuke-build/zuke/commit/ce118fde070efb20adf418e8958b565ef5e764f8))

## [1.26.0](https://github.com/zuke-build/zuke/compare/core-v1.25.0...core-v1.26.0) (2026-07-19)


### Features

* **core:** concurrent registry MCP serving with a run cap ([#197](https://github.com/zuke-build/zuke/issues/197)) ([d949f45](https://github.com/zuke-build/zuke/commit/d949f4595f39cb2d229465b6a552ea02b9e8b1d6))
* **core:** per-call identity hook for MCP servers ([#196](https://github.com/zuke-build/zuke/issues/196)) ([4cc3c98](https://github.com/zuke-build/zuke/commit/4cc3c98e948315a12c912aaa3444f3c60e32b0fe))
* **core:** registry run-tools accept build parameters ([#194](https://github.com/zuke-build/zuke/issues/194)) ([632069f](https://github.com/zuke-build/zuke/commit/632069f36b1c7034102340ee525b187cb283b5aa))
* **core:** state/registry conformance kit and protocol version ([#198](https://github.com/zuke-build/zuke/issues/198)) ([b2e0b5a](https://github.com/zuke-build/zuke/commit/b2e0b5a63942cd8474c77338be6ea65b70f197dd))

## [1.25.0](https://github.com/zuke-build/zuke/compare/core-v1.24.0...core-v1.25.0) (2026-07-19)


### Features

* **core:** npx-style node_modules/.bin tool resolution ([#192](https://github.com/zuke-build/zuke/issues/192)) ([7e8da19](https://github.com/zuke-build/zuke/commit/7e8da19d62d18baeb6d51ca6009a1e32b0cf9492))

## [1.24.0](https://github.com/zuke-build/zuke/compare/core-v1.23.0...core-v1.24.0) (2026-07-19)


### Features

* **core:** timezone-aware schedules in cicd() ([#190](https://github.com/zuke-build/zuke/issues/190)) ([d005e8c](https://github.com/zuke-build/zuke/commit/d005e8c6f3bd879f7663ab589ad0ac8039eb3d8a))

## [1.23.0](https://github.com/zuke-build/zuke/compare/core-v1.22.0...core-v1.23.0) (2026-07-19)


### Features

* **core:** registry-backed dynamic MCP tool discovery ([#188](https://github.com/zuke-build/zuke/issues/188)) ([d9a7d9e](https://github.com/zuke-build/zuke/commit/d9a7d9ed0b123055212f7a10f5c1a8baac76ae72))

## [1.22.0](https://github.com/zuke-build/zuke/compare/core-v1.21.0...core-v1.22.0) (2026-07-19)


### Features

* **core:** pluggable BuildRegistry and zuke register ([#186](https://github.com/zuke-build/zuke/issues/186)) ([b55a876](https://github.com/zuke-build/zuke/commit/b55a876e5dddc4cd2892d0ffa08e442ffc6cbc35))

## [1.21.0](https://github.com/zuke-build/zuke/compare/core-v1.20.0...core-v1.21.0) (2026-07-19)


### Features

* **core:** external graph edges and deep dry-run ([#184](https://github.com/zuke-build/zuke/issues/184)) ([71d321a](https://github.com/zuke-build/zuke/commit/71d321ac66dfab5de1a735dd12fdf51353b1c326))

## [1.20.0](https://github.com/zuke-build/zuke/compare/core-v1.19.0...core-v1.20.0) (2026-07-18)


### Features

* **gh:** githubWorkflow wait trigger for cross-repo CI ([#182](https://github.com/zuke-build/zuke/issues/182)) ([0a6a39e](https://github.com/zuke-build/zuke/commit/0a6a39e2db7681b4def4a0abe2da5e11a07cff3d))

## [1.19.0](https://github.com/zuke-build/zuke/compare/core-v1.18.0...core-v1.19.0) (2026-07-18)


### Features

* **otel:** OTLP export plugin for runs, targets, and waits ([#180](https://github.com/zuke-build/zuke/issues/180)) ([0f3dbee](https://github.com/zuke-build/zuke/commit/0f3dbeee5d26d37cf588707fb8a863c69abf405a))

## [1.18.0](https://github.com/zuke-build/zuke/compare/core-v1.17.0...core-v1.18.0) (2026-07-18)


### Features

* **core:** compensation targets and zuke cancel ([#177](https://github.com/zuke-build/zuke/issues/177)) ([10ce407](https://github.com/zuke-build/zuke/commit/10ce40732413b9d85dba68b137babae0b11ebf0b))
* **core:** richer plugin lifecycle payloads ([#179](https://github.com/zuke-build/zuke/issues/179)) ([8ddf457](https://github.com/zuke-build/zuke/commit/8ddf457f5ea4eb1df5ef893848240568e1a68186))

## [1.17.0](https://github.com/zuke-build/zuke/compare/core-v1.16.0...core-v1.17.0) (2026-07-18)


### Features

* **core:** add zuke runs list/show ([#171](https://github.com/zuke-build/zuke/issues/171)) ([d154ea7](https://github.com/zuke-build/zuke/commit/d154ea73da2545e4d67cadc9e212356c0741802f))
* **core:** forEach fan-out targets with per-item isolation and reporting ([#173](https://github.com/zuke-build/zuke/issues/173)) ([d562ef7](https://github.com/zuke-build/zuke/commit/d562ef7b37d9dfbad22789e2298c80391f6e7e43))
* **core:** MCP authz tiers, audit log, and run-state tools ([#176](https://github.com/zuke-build/zuke/issues/176)) ([a2e247b](https://github.com/zuke-build/zuke/commit/a2e247b0816265773c4a32bbe9077fdf14dcfd42))
* **core:** MCP streamable-HTTP transport ([#174](https://github.com/zuke-build/zuke/issues/174)) ([01abdd6](https://github.com/zuke-build/zuke/commit/01abdd68cde13ae007ed26688013c4e4c507ba41))

## [1.16.0](https://github.com/zuke-build/zuke/compare/core-v1.15.0...core-v1.16.0) (2026-07-17)


### Features

* **core:** suspendable targets with waitsFor and external signals ([#168](https://github.com/zuke-build/zuke/issues/168)) ([fc06a9f](https://github.com/zuke-build/zuke/commit/fc06a9fcac0f6340a6f57790977f2fad0805c5a0))
* **core:** zuke resume with exactly-once run resumption ([#170](https://github.com/zuke-build/zuke/issues/170)) ([ca91ee7](https://github.com/zuke-build/zuke/commit/ca91ee74caf7ce850ebfbf3976e529c742cf6b3d))

## [1.15.0](https://github.com/zuke-build/zuke/compare/core-v1.14.0...core-v1.15.0) (2026-07-17)


### Features

* **core:** cross-run TTL locks with typed conflict errors ([#167](https://github.com/zuke-build/zuke/issues/167)) ([34465f2](https://github.com/zuke-build/zuke/commit/34465f2b9870a98263eb0708d5c42270dbfae3f6))
* **core:** durable run records with a pluggable StateStore ([#166](https://github.com/zuke-build/zuke/issues/166)) ([41b0432](https://github.com/zuke-build/zuke/commit/41b0432e9cebe7f5736ae5dd52068376e51ef55f))
* **core:** pass a typed TargetContext to target bodies ([#164](https://github.com/zuke-build/zuke/issues/164)) ([7884347](https://github.com/zuke-build/zuke/commit/7884347c71aa57bf8478691d300bfcbb364f2c89))

## [1.14.0](https://github.com/zuke-build/zuke/compare/core-v1.13.0...core-v1.14.0) (2026-07-17)


### Features

* **core:** document all public API symbols to raise JSR score ([#163](https://github.com/zuke-build/zuke/issues/163)) ([6e21b1b](https://github.com/zuke-build/zuke/commit/6e21b1bf312e39faac95473e34c87eeee7398eef))

## [1.13.0](https://github.com/zuke-build/zuke/compare/core-v1.12.0...core-v1.13.0) (2026-07-16)


### Features

* **core:** add service() targets for long-lived processes ([#156](https://github.com/zuke-build/zuke/issues/156)) ([ead5a5c](https://github.com/zuke-build/zuke/commit/ead5a5c1f44364323c8d78cc7fae203b7d031dc7))

## [1.12.0](https://github.com/zuke-build/zuke/compare/core-v1.11.0...core-v1.12.0) (2026-07-14)


### Features

* **core:** add zuke mcp, an MCP server over the build ([#154](https://github.com/zuke-build/zuke/issues/154)) ([f9fbc5e](https://github.com/zuke-build/zuke/commit/f9fbc5e3d438216ed9296659d8e3cfa2107a2a19))

## [1.11.0](https://github.com/zuke-build/zuke/compare/core-v1.10.0...core-v1.11.0) (2026-07-14)


### Features

* **core:** source secrets from a manager and redact them from output ([#153](https://github.com/zuke-build/zuke/issues/153)) ([b644687](https://github.com/zuke-build/zuke/commit/b64468785420d21d45658cac4d9a6756369f7759))
* **core:** verified, cached toolchain provisioning ([#151](https://github.com/zuke-build/zuke/issues/151)) ([a16a01b](https://github.com/zuke-build/zuke/commit/a16a01bbdf29723ced76d165eb873f8047ca240a))

## [1.10.0](https://github.com/zuke-build/zuke/compare/core-v1.9.0...core-v1.10.0) (2026-07-13)


### Features

* **core:** distributed caching, affected-target execution, and CI job fan-out ([#148](https://github.com/zuke-build/zuke/issues/148)) ([2c7e1fe](https://github.com/zuke-build/zuke/commit/2c7e1feff4742c7cce3fc4392cd9de6f487e0a53))

## [1.9.0](https://github.com/zuke-build/zuke/compare/core-v1.8.0...core-v1.9.0) (2026-07-02)


### Features

* **console:** add ConsoleTasks and themed console output ([#138](https://github.com/zuke-build/zuke/issues/138)) ([0476516](https://github.com/zuke-build/zuke/commit/04765167994418014647d214b11d270e6359ef5f))

## [1.8.0](https://github.com/zuke-build/zuke/compare/core-v1.7.0...core-v1.8.0) (2026-06-30)


### Features

* **core:** make the CLI surface discoverable to tools and agents ([#136](https://github.com/zuke-build/zuke/issues/136)) ([abaa7d4](https://github.com/zuke-build/zuke/commit/abaa7d42ad2e753f626a74f14bdf09dacc4de706))

## [1.7.0](https://github.com/zuke-build/zuke/compare/core-v1.6.0...core-v1.7.0) (2026-06-30)


### Features

* **core:** add a completions command for shell completion ([#135](https://github.com/zuke-build/zuke/issues/135)) ([54e7500](https://github.com/zuke-build/zuke/commit/54e7500016b9735e3a2db6042ad20ca97e8fbc20))

## [1.6.0](https://github.com/zuke-build/zuke/compare/core-v1.5.0...core-v1.6.0) (2026-06-28)


### Features

* self-healing builds — recoverWith primitive and aiFixer ([#122](https://github.com/zuke-build/zuke/issues/122)) ([ad6b54a](https://github.com/zuke-build/zuke/commit/ad6b54a1b9a3602a927b08acbc37ea2af6aa0966))

## [1.5.0](https://github.com/zuke-build/zuke/compare/core-v1.4.0...core-v1.5.0) (2026-06-23)


### Features

* **core:** make run() entry-aware so builds drop the import.meta.main guard ([#114](https://github.com/zuke-build/zuke/issues/114)) ([a9dac17](https://github.com/zuke-build/zuke/commit/a9dac1728ea1de5f6d5abfc8400e57b41bc1d9a7))

## [1.4.0](https://github.com/zuke-build/zuke/compare/core-v1.3.0...core-v1.4.0) (2026-06-23)


### Features

* **ai:** generate the AI-review workflow for GitLab, Azure and Bitbucket too ([#111](https://github.com/zuke-build/zuke/issues/111)) ([9a8996b](https://github.com/zuke-build/zuke/commit/9a8996bbfac73ad485514d9feead172ab28b50e2))
* **ai:** generate the AI-review workflow from declared reviewers ([#109](https://github.com/zuke-build/zuke/issues/109)) ([df94a1c](https://github.com/zuke-build/zuke/commit/df94a1c2aac786edee11d582bb9174a9dccf0829))
* **core:** typed CI-host detection and richer CI workflow model ([#107](https://github.com/zuke-build/zuke/issues/107)) ([4df69dc](https://github.com/zuke-build/zuke/commit/4df69dc68d62b733b14f4121f2252f2630413510))

## [1.3.0](https://github.com/zuke-build/zuke/compare/core-v1.2.0...core-v1.3.0) (2026-06-23)


### Features

* **core:** richer console output and end-of-build summary ([#103](https://github.com/zuke-build/zuke/issues/103)) ([404076f](https://github.com/zuke-build/zuke/commit/404076f2e32aca73644a44fb01faba82f3a8abae))

## [1.2.0](https://github.com/zuke-build/zuke/compare/core-v1.1.0...core-v1.2.0) (2026-06-23)


### Features

* add @zuke/ai code-review package and target validations ([#100](https://github.com/zuke-build/zuke/issues/100)) ([710c2be](https://github.com/zuke-build/zuke/commit/710c2be15d5eb9c91d71b89e695b6a4ce7edb645))

## [1.1.0](https://github.com/zuke-build/zuke/compare/core-v1.0.0...core-v1.1.0) (2026-06-22)


### Features

* **core:** document AnnounceTasks and fix wrapper publishing ([#98](https://github.com/zuke-build/zuke/issues/98)) ([d656b69](https://github.com/zuke-build/zuke/commit/d656b69ff151d37c737a9a1b1d16a18f6b301829))

## [1.0.0](https://github.com/zuke-build/zuke/compare/core-v0.14.0...core-v1.0.0) (2026-06-22)


### Documentation

* **core:** document semantic-versioning stability for 1.0.0 ([#91](https://github.com/zuke-build/zuke/issues/91)) ([c9bf2bf](https://github.com/zuke-build/zuke/commit/c9bf2bf172528eb3107d537cc4facc27ec81d9e6))

## [0.14.0](https://github.com/zuke-build/zuke/compare/core-v0.13.0...core-v0.14.0) (2026-06-21)


### Features

* extract reusable build utils and replace CmdTasks in the build ([#88](https://github.com/zuke-build/zuke/issues/88)) ([c0fe3ca](https://github.com/zuke-build/zuke/commit/c0fe3caf4ee14fa4fa24c0f06c6f22827eb483f7))

## [0.13.0](https://github.com/zuke-build/zuke/compare/core-v0.12.0...core-v0.13.0) (2026-06-18)


### Features

* **core:** add a Plugin lifecycle contract for extensions ([#81](https://github.com/zuke-build/zuke/issues/81)) ([eef7ddd](https://github.com/zuke-build/zuke/commit/eef7ddd2cf6e2ae04c035ef53074b01a56eb7d1b))
* **core:** add assertion and control-flow helpers ([#72](https://github.com/zuke-build/zuke/issues/72)) ([fb32c2e](https://github.com/zuke-build/zuke/commit/fb32c2ee3db56619d35db886e1264ef760188637))
* **core:** add defineTool() for user-defined fluent tool wrappers ([#77](https://github.com/zuke-build/zuke/issues/77)) ([ecb988e](https://github.com/zuke-build/zuke/commit/ecb988e1a76cce941473be8b9f40886cb765152e))
* **core:** add gzip and tar/.tar.gz compression helpers ([#75](https://github.com/zuke-build/zuke/issues/75)) ([94583c7](https://github.com/zuke-build/zuke/commit/94583c7eeb2463f8fb070e04bf49d3c60ea90336))
* **core:** add HTTP download/text/json helpers ([#73](https://github.com/zuke-build/zuke/issues/73)) ([99e4e87](https://github.com/zuke-build/zuke/commit/99e4e8720674a7a243c3e1a557346f77b7808e21))
* **core:** add installRelease() to install release binaries ([#78](https://github.com/zuke-build/zuke/issues/78)) ([a7e371b](https://github.com/zuke-build/zuke/commit/a7e371b7456c39a6ee81f2f257d906bb9117cad8))
* **core:** code-first CI config generation (GitHub, GitLab, Azure) ([#80](https://github.com/zuke-build/zuke/issues/80)) ([8c601ae](https://github.com/zuke-build/zuke/commit/8c601aea561798364d9e505c148c0edc5e969aa0))
* **core:** render the build graph with Cytoscape instead of Mermaid ([#66](https://github.com/zuke-build/zuke/issues/66)) ([8fae4c0](https://github.com/zuke-build/zuke/commit/8fae4c074d216a616bbe3ad7cc2ba3f9b11b559b))


### Bug Fixes

* **core:** only write the GitHub job summary on a default-console run ([#74](https://github.com/zuke-build/zuke/issues/74)) ([b83f4c8](https://github.com/zuke-build/zuke/commit/b83f4c84b68d1eb5e24bc457694062c0602685c9))

## [0.12.0](https://github.com/zuke-build/zuke/compare/core-v0.11.0...core-v0.12.0) (2026-06-17)


### Features

* **core:** reusable components, multi-value params, dry-run, glob, timeout/retry ([#57](https://github.com/zuke-build/zuke/issues/57)) ([3dc6f17](https://github.com/zuke-build/zuke/commit/3dc6f17873a90ed448e0a3ab564294197f294353))

## [0.11.0](https://github.com/zuke-build/zuke/compare/core-v0.10.0...core-v0.11.0) (2026-06-16)


### Features

* **core:** cacheKey, finally targets, secrets, artifacts, host detection, prompts ([#52](https://github.com/zuke-build/zuke/issues/52)) ([bfa2e34](https://github.com/zuke-build/zuke/commit/bfa2e34fc826632b42c2c3f83a371fe01fca1d1d))

## [0.10.0](https://github.com/zuke-build/zuke/compare/core-v0.9.0...core-v0.10.0) (2026-06-16)


### Features

* **core:** visualise parallel groups in the graph ([#51](https://github.com/zuke-build/zuke/issues/51)) ([26b8c91](https://github.com/zuke-build/zuke/commit/26b8c9154e1b6a65a7bb130e872b9fec02381008))

## [0.9.0](https://github.com/zuke-build/zuke/compare/core-v0.8.0...core-v0.9.0) (2026-06-16)


### Features

* **core:** incremental caching, conditions, and more target methods ([#47](https://github.com/zuke-build/zuke/issues/47)) ([c80b9f3](https://github.com/zuke-build/zuke/commit/c80b9f3365c355d6aae1e89235d0b5915653070c))

## [0.8.0](https://github.com/zuke-build/zuke/compare/core-v0.7.0...core-v0.8.0) (2026-06-16)


### Features

* **core:** parallel execution — `--parallel` flag and `group()` batches ([#45](https://github.com/zuke-build/zuke/issues/45)) ([764b785](https://github.com/zuke-build/zuke/commit/764b785dda90e2f8d30100a70ed824822b0f3e05))

## [0.7.0](https://github.com/zuke-build/zuke/compare/core-v0.6.0...core-v0.7.0) (2026-06-16)


### Features

* **core:** add typed build parameters from flags and env ([#43](https://github.com/zuke-build/zuke/issues/43)) ([a2e136d](https://github.com/zuke-build/zuke/commit/a2e136d988abd3bfd841047263b5753f024486b8))

## [0.6.0](https://github.com/zuke-build/zuke/compare/core-v0.5.0...core-v0.6.0) (2026-06-16)


### Features

* add `zuke graph` visualisation and repoRoot config ([#41](https://github.com/zuke-build/zuke/issues/41)) ([a40fbea](https://github.com/zuke-build/zuke/commit/a40fbea0a52b620f07211b15355c903cdb40159e))

## [0.5.0](https://github.com/zuke-build/zuke/compare/core-v0.4.0...core-v0.5.0) (2026-06-16)


### Features

* document AbsolutePath support across the tool-wrapper packages ([#37](https://github.com/zuke-build/zuke/issues/37)) ([94c8ccb](https://github.com/zuke-build/zuke/commit/94c8ccb22dde1ccddc7264bff7bdb3b4a2cb5d5e))

## [0.4.0](https://github.com/zuke-build/zuke/compare/core-v0.3.0...core-v0.4.0) (2026-06-16)


### Features

* **core:** add absolutePath, a NUKE-style fluent path type ([#32](https://github.com/zuke-build/zuke/issues/32)) ([08422e8](https://github.com/zuke-build/zuke/commit/08422e8f72493dc06e8445a5a10f6b54a3f4eb2f))

## [0.3.0](https://github.com/zuke-build/zuke/compare/core-v0.2.0...core-v0.3.0) (2026-06-16)


### Features

* add oxlint, eslint, cspell, jest, and vitest tool wrappers ([#26](https://github.com/zuke-build/zuke/issues/26)) ([69a8871](https://github.com/zuke-build/zuke/commit/69a88712439c7396e175c7fa6ca6636a5bed8f45))

## [0.2.0](https://github.com/zuke-build/zuke/compare/core-v0.1.1...core-v0.2.0) (2026-06-15)


### Features

* **core:** CI-aware, coloured build output with a per-target summary ([#19](https://github.com/zuke-build/zuke/issues/19)) ([fe2a379](https://github.com/zuke-build/zuke/commit/fe2a3798dd8ba68d66291b6248f923013bb1d2db))

## [0.1.1](https://github.com/zuke-build/zuke/compare/core-v0.1.0...core-v0.1.1) (2026-06-15)


### Documentation

* add a README to every package (forces 0.1.1) ([#17](https://github.com/zuke-build/zuke/issues/17)) ([6098b4f](https://github.com/zuke-build/zuke/commit/6098b4f63f93ce45155c5f25779aa293135de938))

## 0.1.0 (2026-06-09)


### Features

* NUKE-style tool wrappers (@zuke/deno, @zuke/npm, @zuke/cmd) + workspace ([#2](https://github.com/zuke-build/zuke/issues/2)) ([c98c4a7](https://github.com/zuke-build/zuke/commit/c98c4a7bb7cc25cc727f98316efcc27025b9c9f5))
