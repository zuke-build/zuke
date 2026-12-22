# Changelog

## [2.21.1](https://github.com/zuke-build/zuke/compare/cli-v2.21.0...cli-v2.21.1) (2026-12-22)


### Bug Fixes

* **ai:** show the reviewer nested generics as written ([#1335](https://github.com/zuke-build/zuke/issues/1335)) ([f338b4a](https://github.com/zuke-build/zuke/commit/f338b4ab07d51a4979368c5a01cea50cb41b5ccb))

## [2.21.0](https://github.com/zuke-build/zuke/compare/cli-v2.20.0...cli-v2.21.0) (2026-12-17)


### Features

* **core:** read package-lock.json for outdated on Node ([#1332](https://github.com/zuke-build/zuke/issues/1332)) ([2680386](https://github.com/zuke-build/zuke/commit/26803863e9a3f0940c3d7e7e13e1acc0cdb5ca34))

## [2.20.0](https://github.com/zuke-build/zuke/compare/cli-v2.19.0...cli-v2.20.0) (2026-12-14)


### Features

* **astro:** manage background servers with stop, status and logs ([#1328](https://github.com/zuke-build/zuke/issues/1328)) ([3c4380e](https://github.com/zuke-build/zuke/commit/3c4380e7fb630a5b0ebba15cac1876ec958ea901))

## [2.19.0](https://github.com/zuke-build/zuke/compare/cli-v2.18.1...cli-v2.19.0) (2026-12-14)


### Features

* **astro:** add a typed wrapper for the Astro CLI ([#1325](https://github.com/zuke-build/zuke/issues/1325)) ([c910736](https://github.com/zuke-build/zuke/commit/c9107364e3542c7ea0d34ff5801475dff5ad3709))

## [2.18.1](https://github.com/zuke-build/zuke/compare/cli-v2.18.0...cli-v2.18.1) (2026-12-12)


### Bug Fixes

* **cli:** do before a Node build what the launchers do ([#1322](https://github.com/zuke-build/zuke/issues/1322)) ([1981136](https://github.com/zuke-build/zuke/commit/1981136fca3edab57053f9cacb93f5deaf7de630))

## [2.18.0](https://github.com/zuke-build/zuke/compare/cli-v2.17.1...cli-v2.18.0) (2026-12-12)


### Features

* **ai:** let a trusted push review approve, one review per PR at a time ([#1319](https://github.com/zuke-build/zuke/issues/1319)) ([7aa891b](https://github.com/zuke-build/zuke/commit/7aa891b0d42fb2c031bb1490ce554eff1dd6f063))

## [2.17.1](https://github.com/zuke-build/zuke/compare/cli-v2.17.0...cli-v2.17.1) (2026-12-11)


### Bug Fixes

* **cli:** ask setup's questions on Node, not only on Deno ([#1317](https://github.com/zuke-build/zuke/issues/1317)) ([4f11efb](https://github.com/zuke-build/zuke/commit/4f11efb3903eee4b3477f847d529e9c92d2c450a))

## [2.17.0](https://github.com/zuke-build/zuke/compare/cli-v2.16.1...cli-v2.17.0) (2026-12-11)


### Features

* **core:** add wait_run, and stop calling a suspended MCP run succeeded ([#1314](https://github.com/zuke-build/zuke/issues/1314)) ([e526275](https://github.com/zuke-build/zuke/commit/e5262758c7721c75a76fbe019c7968f5ee7abd8d))

## [2.16.1](https://github.com/zuke-build/zuke/compare/cli-v2.16.0...cli-v2.16.1) (2026-12-10)


### Bug Fixes

* **core:** stop a cancelled command together with what it started ([#1311](https://github.com/zuke-build/zuke/issues/1311)) ([b6bf366](https://github.com/zuke-build/zuke/commit/b6bf366a6fa8094bccf099a574ae139b533328e7))

## [2.16.0](https://github.com/zuke-build/zuke/compare/cli-v2.15.1...cli-v2.16.0) (2026-12-10)


### Features

* **core:** mask a registry run's output like a single-build run's ([#1305](https://github.com/zuke-build/zuke/issues/1305)) ([c31012c](https://github.com/zuke-build/zuke/commit/c31012c7cb21269711b30ee876c74807b82e75ec))


### Bug Fixes

* **core:** return a run's own output from zuke mcp run tools ([#1303](https://github.com/zuke-build/zuke/issues/1303)) ([fb2e606](https://github.com/zuke-build/zuke/commit/fb2e606f8f71d44f5e8a60a9b12b181825a29975))
* **core:** stop a run's body promptly when another process cancels it ([#1309](https://github.com/zuke-build/zuke/issues/1309)) ([5511547](https://github.com/zuke-build/zuke/commit/55115479e7985c62d24c6b742268d0490402aece))

## [2.15.1](https://github.com/zuke-build/zuke/compare/cli-v2.15.0...cli-v2.15.1) (2026-12-09)


### Bug Fixes

* **ai:** skip review decisions on the token's own pull request ([#1300](https://github.com/zuke-build/zuke/issues/1300)) ([d8e071c](https://github.com/zuke-build/zuke/commit/d8e071c7f3c7a578542441a3ad1e5804adb4d050))

## [2.15.0](https://github.com/zuke-build/zuke/compare/cli-v2.14.3...cli-v2.15.0) (2026-12-08)


### Features

* **ai:** let a clean AI review approve the pull request ([#1295](https://github.com/zuke-build/zuke/issues/1295)) ([2b90ac2](https://github.com/zuke-build/zuke/commit/2b90ac2781993ca833d831e1de8e689e19823192))

## [2.14.3](https://github.com/zuke-build/zuke/compare/cli-v2.14.2...cli-v2.14.3) (2026-12-07)


### Bug Fixes

* **ai:** give only the re-run its own job with actions: write ([#1292](https://github.com/zuke-build/zuke/issues/1292)) ([492db5c](https://github.com/zuke-build/zuke/commit/492db5c41f408748f416c6d30610da9ac411ecfc))

## [2.14.2](https://github.com/zuke-build/zuke/compare/cli-v2.14.1...cli-v2.14.2) (2026-12-07)


### Bug Fixes

* **cli:** release the CLI whenever a package its binary embeds changes ([#1285](https://github.com/zuke-build/zuke/issues/1285)) ([4808e27](https://github.com/zuke-build/zuke/commit/4808e27cb2cb8920bfe68cf84fd4d9c3290c741b))
* **cli:** resync the embed record after the ai and engine changes ([#1290](https://github.com/zuke-build/zuke/issues/1290)) ([692548e](https://github.com/zuke-build/zuke/commit/692548e2a91f489285e44b7764f4558b1875078e))

## [2.14.1](https://github.com/zuke-build/zuke/compare/cli-v2.14.0...cli-v2.14.1) (2026-12-04)


### Bug Fixes

* **cli:** print a command's usage on --help instead of running it ([#1276](https://github.com/zuke-build/zuke/issues/1276)) ([e6ee628](https://github.com/zuke-build/zuke/commit/e6ee628d0b1b87b1d763a016756751d80fd97ebb))

## [2.14.0](https://github.com/zuke-build/zuke/compare/cli-v2.13.1...cli-v2.14.0) (2026-12-04)


### Features

* **core:** write a command's stdout to a file, and import redirects with it ([#1273](https://github.com/zuke-build/zuke/issues/1273)) ([7b99159](https://github.com/zuke-build/zuke/commit/7b9915900033d27c84d961281d97f825d194bafe))

## [2.13.1](https://github.com/zuke-build/zuke/compare/cli-v2.13.0...cli-v2.13.1) (2026-12-04)


### Bug Fixes

* **cli:** import package.json scripts as npm run runs them ([#1266](https://github.com/zuke-build/zuke/issues/1266)) ([ab8fdef](https://github.com/zuke-build/zuke/commit/ab8fdefdefdcb9bf957e353bad62b2f1b3bc2490))
* **core:** make concurrent installRelease calls robust on Windows ([#1271](https://github.com/zuke-build/zuke/issues/1271)) ([15d2080](https://github.com/zuke-build/zuke/commit/15d20806a6827189832b94c941ae7c6df66e2d68))

## [2.13.0](https://github.com/zuke-build/zuke/compare/cli-v2.12.0...cli-v2.13.0) (2026-11-30)


### Features

* **cli:** ask before installing a runtime or uv on every zuke, Node included ([#1254](https://github.com/zuke-build/zuke/issues/1254)) ([b1764bf](https://github.com/zuke-build/zuke/commit/b1764bfd889a1f8ee9ab17f3d8344d66314198cb))

## [2.12.0](https://github.com/zuke-build/zuke/compare/cli-v2.11.0...cli-v2.12.0) (2026-11-30)


### Features

* **core:** install atomically and add RuntimeTasks.confirm; run uv's static build on musl ([#1252](https://github.com/zuke-build/zuke/issues/1252)) ([efb8cad](https://github.com/zuke-build/zuke/commit/efb8cadaae124aeff83cfd3c2025395db616917a))

## [2.11.0](https://github.com/zuke-build/zuke/compare/cli-v2.10.0...cli-v2.11.0) (2026-11-30)


### Features

* **cli:** install a pinned uv when a Python build needs one ([#1248](https://github.com/zuke-build/zuke/issues/1248)) ([3530480](https://github.com/zuke-build/zuke/commit/3530480cd2dfd9e53d7e3b0ab84882c7a29ea721))
* **cli:** run the build without the launcher, and install Node or Deno when missing ([#1245](https://github.com/zuke-build/zuke/issues/1245)) ([2d0ee1a](https://github.com/zuke-build/zuke/commit/2d0ee1a14b37695de6a0443f716047d985daf2bf))

## [2.10.0](https://github.com/zuke-build/zuke/compare/cli-v2.9.1...cli-v2.10.0) (2026-11-28)


### Features

* **core:** relaunch registered Node builds with Node, and drop Deno-only wording from the CLI and review jobs ([#1242](https://github.com/zuke-build/zuke/issues/1242)) ([13a736e](https://github.com/zuke-build/zuke/commit/13a736ed276d90d768a6bb4b941734956d5d7952))

## [2.9.1](https://github.com/zuke-build/zuke/compare/cli-v2.9.0...cli-v2.9.1) (2026-11-27)


### Bug Fixes

* **cli:** the launchers bootstrap Deno 2.9.8, on Deno's 2.9 LTS line ([#1226](https://github.com/zuke-build/zuke/issues/1226)) ([2bde807](https://github.com/zuke-build/zuke/commit/2bde80743388aef97910b4bdec48d1c74b45aa4f))

## [2.9.0](https://github.com/zuke-build/zuke/compare/cli-v2.8.0...cli-v2.9.0) (2026-11-27)


### Features

* **cli:** setup defaults to Node, and converts a Deno project in place ([#1209](https://github.com/zuke-build/zuke/issues/1209)) ([faf34d4](https://github.com/zuke-build/zuke/commit/faf34d4aae2d74d1f0205f9f75f7d067169bb908))
* **cli:** tell Deno projects how long Deno support is confirmed ([#1212](https://github.com/zuke-build/zuke/issues/1212)) ([eb54487](https://github.com/zuke-build/zuke/commit/eb54487f309c21296daee513707fe4f624c7aeb4))
* **cli:** zuke import scaffolds Node, and converting moves .mcp.json ([#1220](https://github.com/zuke-build/zuke/issues/1220)) ([c03d1aa](https://github.com/zuke-build/zuke/commit/c03d1aa6d9bc046c1d12850100fd4e7e87a732f8))

## [2.8.0](https://github.com/zuke-build/zuke/compare/cli-v2.7.0...cli-v2.8.0) (2026-11-23)


### Features

* **cli:** zuke add, remove, cache and relock run npm in a Node project ([#1112](https://github.com/zuke-build/zuke/issues/1112)) ([65b895c](https://github.com/zuke-build/zuke/commit/65b895c3413e2905d8857f830eaa22d4e09d02e7))


### Bug Fixes

* **cli:** find the launchers' Deno from the Node binary when PATH has none ([#1128](https://github.com/zuke-build/zuke/issues/1128)) ([9e6d1df](https://github.com/zuke-build/zuke/commit/9e6d1df90b6ce1fe87d49ecae162313b72d87516))
* **cli:** zuke setup --dir creates the directory it names ([#1120](https://github.com/zuke-build/zuke/issues/1120)) ([0c9fed9](https://github.com/zuke-build/zuke/commit/0c9fed997542af5a7b688ed7d88fdb7d8f3a1b0d))

## [2.7.0](https://github.com/zuke-build/zuke/compare/cli-v2.6.0...cli-v2.7.0) (2026-11-22)


### Features

* **cli:** a runtime field in zuke.json runs a build file on Node ([#1104](https://github.com/zuke-build/zuke/issues/1104)) ([7dccb0a](https://github.com/zuke-build/zuke/commit/7dccb0aaf07b87ebddf2667bf810e8730362f6e3))
* **cli:** zuke setup --runtime node, with launchers that bootstrap a pinned Node ([#1107](https://github.com/zuke-build/zuke/issues/1107)) ([715d038](https://github.com/zuke-build/zuke/commit/715d038f3ef2fe7e8ed3a2d0449313d6ac03b06e))

## [2.6.0](https://github.com/zuke-build/zuke/compare/cli-v2.5.0...cli-v2.6.0) (2026-11-20)


### Features

* **cli:** publish @zuke-build/cli to npm ([#1093](https://github.com/zuke-build/zuke/issues/1093)) ([d205884](https://github.com/zuke-build/zuke/commit/d205884714e155e7e7f1cc1c8cabd568b6b3695e))

## [2.5.0](https://github.com/zuke-build/zuke/compare/cli-v2.4.0...cli-v2.5.0) (2026-11-18)


### Features

* **cli:** new projects get build.ts, and the setup wizard asks ([#1001](https://github.com/zuke-build/zuke/issues/1001)) ([db66a9a](https://github.com/zuke-build/zuke/commit/db66a9a28903a096ca5f5f932c9c9790bf74b105))
* **cli:** the build file is named in zuke.json ([#998](https://github.com/zuke-build/zuke/issues/998)) ([cb6ed02](https://github.com/zuke-build/zuke/commit/cb6ed02a9cd66a31bc8fe3b072f131b891180d7a))

## [2.4.0](https://github.com/zuke-build/zuke/compare/cli-v2.3.0...cli-v2.4.0) (2026-11-04)


### Features

* **cli:** an SDK project never needs Deno, its launchers and CI run the zuke binary ([#984](https://github.com/zuke-build/zuke/issues/984)) ([a4fd57e](https://github.com/zuke-build/zuke/commit/a4fd57ea4853294083890c0c33d5acf5939cbd52))

## [2.3.0](https://github.com/zuke-build/zuke/compare/cli-v2.2.0...cli-v2.3.0) (2026-11-04)


### Features

* **cli:** the zuke binary runs a Python build on an engine compiled into it, with no Deno ([#982](https://github.com/zuke-build/zuke/issues/982)) ([25f82ab](https://github.com/zuke-build/zuke/commit/25f82ab177c8790478d574deab07df9242879c10))
* **cli:** zuke import reads a Python project's tasks from pyproject.toml ([#979](https://github.com/zuke-build/zuke/issues/979)) ([df4db27](https://github.com/zuke-build/zuke/commit/df4db2757645bfd8b98c95badf35781447bfa839))

## [2.2.0](https://github.com/zuke-build/zuke/compare/cli-v2.1.1...cli-v2.2.0) (2026-11-03)


### Features

* **cli:** the zuke command treats a Python build as a first-class project, without the launchers ([#969](https://github.com/zuke-build/zuke/issues/969)) ([793043a](https://github.com/zuke-build/zuke/commit/793043aa34fd66326e18ed0c1c0af53e4b12f2f9))

## [2.1.1](https://github.com/zuke-build/zuke/compare/cli-v2.1.0...cli-v2.1.1) (2026-11-03)


### Bug Fixes

* **core:** harden secret redaction, the remote cache, registry launches and the release pipeline ([#966](https://github.com/zuke-build/zuke/issues/966)) ([cd1d3cb](https://github.com/zuke-build/zuke/commit/cd1d3cba395f1e03d9123a4ca3b7a1cd3a3b4c8c))

## [2.1.0](https://github.com/zuke-build/zuke/compare/cli-v2.0.0...cli-v2.1.0) (2026-11-03)


### Features

* **cli:** zuke setup --sdk python scaffolds an engine-hosted build, and zuke upgrade --engine moves its pin ([#961](https://github.com/zuke-build/zuke/issues/961)) ([1f4d52c](https://github.com/zuke-build/zuke/commit/1f4d52c7eb9406e68a71e5ea5d3022225246ac74))

## [2.0.0](https://github.com/zuke-build/zuke/compare/cli-v1.17.0...cli-v2.0.0) (2026-11-01)


### ⚠ BREAKING CHANGES

* **cli:** run a build another SDK hosts through @zuke/engine, from the launchers and the zuke command ([#919](https://github.com/zuke-build/zuke/issues/919))

### Features

* **cli:** run a build another SDK hosts through @zuke/engine, from the launchers and the zuke command ([#919](https://github.com/zuke-build/zuke/issues/919)) ([9fbc82e](https://github.com/zuke-build/zuke/commit/9fbc82e86eb390099548180cd0233ebdf2cb0f19))

## [1.17.0](https://github.com/zuke-build/zuke/compare/cli-v1.16.0...cli-v1.17.0) (2026-10-19)


### Features

* add missing typed builders, DenoSettings.frozen, and --frozen scaffolding ([#268](https://github.com/zuke-build/zuke/issues/268)) ([8549b12](https://github.com/zuke-build/zuke/commit/8549b127216a37fd176cfc2e091d558de43c98a8))
* **cli:** add `zuke upgrade` command to update the installed CLI ([#729](https://github.com/zuke-build/zuke/issues/729)) ([09801ce](https://github.com/zuke-build/zuke/commit/09801ce74bf2a1272179e0798d73d38ceb817f85))
* **cli:** add zuke import to scaffold a build from package.json or a Makefile ([#159](https://github.com/zuke-build/zuke/issues/159)) ([5fa7605](https://github.com/zuke-build/zuke/commit/5fa7605004451822f6c2576981dd681d1c68d3d7))
* **cli:** forward build commands to zuke.ts from global CLI ([#579](https://github.com/zuke-build/zuke/issues/579)) ([f4eb6b9](https://github.com/zuke-build/zuke/commit/f4eb6b9c31d9d5e450059206261be2c7c48389ec))
* **cli:** forward the global zuke through the project's ./zuke launcher ([#675](https://github.com/zuke-build/zuke/issues/675)) ([bbb4546](https://github.com/zuke-build/zuke/commit/bbb45464931693c22884c1784e002be58401fc2b)), closes [#674](https://github.com/zuke-build/zuke/issues/674)
* **cli:** group the help, move detail behind per-command help, merge both surfaces ([#649](https://github.com/zuke-build/zuke/issues/649)) ([50987ff](https://github.com/zuke-build/zuke/commit/50987ff8b3a64fee4efa576e6f211732e1d917a7))
* **cli:** let zuke setup choose launchers that bootstrap a pinned Deno ([#525](https://github.com/zuke-build/zuke/issues/525)) ([48a1e40](https://github.com/zuke-build/zuke/commit/48a1e408571f22d9e2c1084f2bbebc173e7ba609)), closes [#512](https://github.com/zuke-build/zuke/issues/512)
* **cli:** node-repo ergonomics — npm workspaces, setup collision guard, zuke doc ([#209](https://github.com/zuke-build/zuke/issues/209)) ([c0e3e38](https://github.com/zuke-build/zuke/commit/c0e3e382696add8747303f7b6f6b10318b0bdc3c))
* **cli:** open setup with the Zuke logo and close with a star prompt ([#368](https://github.com/zuke-build/zuke/issues/368)) ([3783152](https://github.com/zuke-build/zuke/commit/37831529707b4b99e4d53cd49f7a65a6ff1facb5))
* **cli:** open zuke --help with the logo and paint the build section's heading ([#749](https://github.com/zuke-build/zuke/issues/749)) ([13390e1](https://github.com/zuke-build/zuke/commit/13390e1c6ff3581ea21e86804db00d665a1e8f7e))
* **cli:** point every user-facing doc and setup at the zuke command ([#845](https://github.com/zuke-build/zuke/issues/845)) ([89b8a9d](https://github.com/zuke-build/zuke/commit/89b8a9d288341982fcfe1dd68033da03c5fce062))
* **cli:** publish the Windows binary to Chocolatey, unsigned until Authenticode lands ([#819](https://github.com/zuke-build/zuke/issues/819)) ([60e24a8](https://github.com/zuke-build/zuke/commit/60e24a814f15ee9603cfc9ebf34f49e7c5e37b7e))
* **cli:** report the install source in --version and send Homebrew upgrades to brew ([#787](https://github.com/zuke-build/zuke/issues/787)) ([1a9391d](https://github.com/zuke-build/zuke/commit/1a9391d2db7f452115f121bff1d9b440ce73eea2))
* **cli:** rich global-CLI output and a lock-based zuke --version ([#741](https://github.com/zuke-build/zuke/issues/741)) ([91f6916](https://github.com/zuke-build/zuke/commit/91f6916fcd5d2729723527a68b7143de441f641d))
* **cli:** zuke add, remove, cache and relock, so a project needs only zuke ([#767](https://github.com/zuke-build/zuke/issues/767)) ([166539b](https://github.com/zuke-build/zuke/commit/166539bb67f206ec6be8dd7b820487e225ebd332))
* **cli:** zuke setup --mcp registers the build's MCP server ([#508](https://github.com/zuke-build/zuke/issues/508)) ([f990855](https://github.com/zuke-build/zuke/commit/f990855382b3b33db80bd274c9750c790d44d5a5))
* **core:** add splitShellArgs, cap captured output, escalate kills, redact echoes ([#267](https://github.com/zuke-build/zuke/issues/267)) ([08f63fd](https://github.com/zuke-build/zuke/commit/08f63fd33fa2b1010e586637d66aaf8fe435a745))
* **core:** document all public API symbols to raise JSR score ([#163](https://github.com/zuke-build/zuke/issues/163)) ([6e21b1b](https://github.com/zuke-build/zuke/commit/6e21b1bf312e39faac95473e34c87eeee7398eef))
* **core:** export the CLI palette and version panel, and follow the lock setting in zuke --version ([#745](https://github.com/zuke-build/zuke/issues/745)) ([2ee5d72](https://github.com/zuke-build/zuke/commit/2ee5d727ea027a66a8e6ef4dc7a5daafc60b0077))
* **core:** harden the registry launch, scaffold, spawn and workflow-gate paths ([#542](https://github.com/zuke-build/zuke/issues/542)) ([4257b0b](https://github.com/zuke-build/zuke/commit/4257b0bc5ef5e387a44f913349646d4baccd1654))
* **core:** resolve doc specs by one rule, and answer --version on the build ([#660](https://github.com/zuke-build/zuke/issues/660)) ([de5af3f](https://github.com/zuke-build/zuke/commit/de5af3f7c2204aafd075ce0be63187d439bb2b77))
* **core:** rich build-CLI output with a ZUKE_PLAIN / --plain switch ([#735](https://github.com/zuke-build/zuke/issues/735)) ([e345b58](https://github.com/zuke-build/zuke/commit/e345b5844ecb9fee40cc9843b7f3bf23d2d781bb))


### Bug Fixes

* **cli:** escape line separators in generated literals; license headers and review docs ([#347](https://github.com/zuke-build/zuke/issues/347)) ([114f842](https://github.com/zuke-build/zuke/commit/114f84246e83fc6fb0bd12b55e8eb04192978074))
* **cli:** make zuke upgrade install the release it names on Deno 2.9 ([#762](https://github.com/zuke-build/zuke/issues/762)) ([271fb9f](https://github.com/zuke-build/zuke/commit/271fb9f932fe2cc8193e03013d6025d4303de7c3))
* **cli:** raise the core floor to the version that has splitShellArgs ([#275](https://github.com/zuke-build/zuke/issues/275)) ([0c84ba3](https://github.com/zuke-build/zuke/commit/0c84ba380b82387b5611e9fccf27b61ee2ff8af5))
* **cli:** resolve the real Deno instead of spawning the compiled binary ([#588](https://github.com/zuke-build/zuke/issues/588)) ([c124cfc](https://github.com/zuke-build/zuke/commit/c124cfc2e3dc790e70081a2a4ae600b81394a66d))
* **cli:** route every console write through an escaping sink ([#582](https://github.com/zuke-build/zuke/issues/582)) ([245a3af](https://github.com/zuke-build/zuke/commit/245a3aff2b643f2cbb26a13761f85bef3ef5fbfd))
* **cli:** scaffold bare specifiers in deno.json import map ([#624](https://github.com/zuke-build/zuke/issues/624)) ([90b2bba](https://github.com/zuke-build/zuke/commit/90b2bbaf5c52999bd98033bb3df7b150da9c36df))
* **cli:** ship release binaries through a draft release, which immutable releases require ([#824](https://github.com/zuke-build/zuke/issues/824)) ([113a0f7](https://github.com/zuke-build/zuke/commit/113a0f7d993c2dca97a82b53fb086c3071f5f914)), closes [#823](https://github.com/zuke-build/zuke/issues/823)
* **core:** widen the version constant so a bump cannot stale the API docs ([#635](https://github.com/zuke-build/zuke/issues/635)) ([fdefeeb](https://github.com/zuke-build/zuke/commit/fdefeeb2fa3c95a211006be6f6adca9f09303305)), closes [#633](https://github.com/zuke-build/zuke/issues/633)
* **deno:** resolve Deno the shared way in the wrapper and the global CLI ([#607](https://github.com/zuke-build/zuke/issues/607)) ([e3891f8](https://github.com/zuke-build/zuke/commit/e3891f8ad01608335b3a2701b28371f5a7d407fc))

## [1.16.0](https://github.com/zuke-build/zuke/compare/cli-v1.15.1...cli-v1.16.0) (2026-10-19)


### Features

* **cli:** point every user-facing doc and setup at the zuke command ([#845](https://github.com/zuke-build/zuke/issues/845)) ([89b8a9d](https://github.com/zuke-build/zuke/commit/89b8a9d288341982fcfe1dd68033da03c5fce062))

## [1.15.1](https://github.com/zuke-build/zuke/compare/cli-v1.15.0...cli-v1.15.1) (2026-10-14)


### Bug Fixes

* **cli:** ship release binaries through a draft release, which immutable releases require ([#824](https://github.com/zuke-build/zuke/issues/824)) ([113a0f7](https://github.com/zuke-build/zuke/commit/113a0f7d993c2dca97a82b53fb086c3071f5f914)), closes [#823](https://github.com/zuke-build/zuke/issues/823)

## [1.15.0](https://github.com/zuke-build/zuke/compare/cli-v1.14.0...cli-v1.15.0) (2026-10-14)


### Features

* **cli:** publish the Windows binary to Chocolatey, unsigned until Authenticode lands ([#819](https://github.com/zuke-build/zuke/issues/819)) ([60e24a8](https://github.com/zuke-build/zuke/commit/60e24a814f15ee9603cfc9ebf34f49e7c5e37b7e))

## [1.14.0](https://github.com/zuke-build/zuke/compare/cli-v1.13.0...cli-v1.14.0) (2026-10-12)


### Features

* **cli:** report the install source in --version and send Homebrew upgrades to brew ([#787](https://github.com/zuke-build/zuke/issues/787)) ([1a9391d](https://github.com/zuke-build/zuke/commit/1a9391d2db7f452115f121bff1d9b440ce73eea2))

## [1.13.0](https://github.com/zuke-build/zuke/compare/cli-v1.12.1...cli-v1.13.0) (2026-10-08)


### Features

* **cli:** zuke add, remove, cache and relock, so a project needs only zuke ([#767](https://github.com/zuke-build/zuke/issues/767)) ([166539b](https://github.com/zuke-build/zuke/commit/166539bb67f206ec6be8dd7b820487e225ebd332))

## [1.12.1](https://github.com/zuke-build/zuke/compare/cli-v1.12.0...cli-v1.12.1) (2026-10-08)


### Bug Fixes

* **cli:** make zuke upgrade install the release it names on Deno 2.9 ([#762](https://github.com/zuke-build/zuke/issues/762)) ([271fb9f](https://github.com/zuke-build/zuke/commit/271fb9f932fe2cc8193e03013d6025d4303de7c3))

## [1.12.0](https://github.com/zuke-build/zuke/compare/cli-v1.11.0...cli-v1.12.0) (2026-10-07)


### Features

* **cli:** open zuke --help with the logo and paint the build section's heading ([#749](https://github.com/zuke-build/zuke/issues/749)) ([13390e1](https://github.com/zuke-build/zuke/commit/13390e1c6ff3581ea21e86804db00d665a1e8f7e))
* **core:** export the CLI palette and version panel, and follow the lock setting in zuke --version ([#745](https://github.com/zuke-build/zuke/issues/745)) ([2ee5d72](https://github.com/zuke-build/zuke/commit/2ee5d727ea027a66a8e6ef4dc7a5daafc60b0077))

## [1.11.0](https://github.com/zuke-build/zuke/compare/cli-v1.10.0...cli-v1.11.0) (2026-10-07)


### Features

* **cli:** rich global-CLI output and a lock-based zuke --version ([#741](https://github.com/zuke-build/zuke/issues/741)) ([91f6916](https://github.com/zuke-build/zuke/commit/91f6916fcd5d2729723527a68b7143de441f641d))

## [1.10.0](https://github.com/zuke-build/zuke/compare/cli-v1.9.0...cli-v1.10.0) (2026-10-07)


### Features

* **core:** rich build-CLI output with a ZUKE_PLAIN / --plain switch ([#735](https://github.com/zuke-build/zuke/issues/735)) ([e345b58](https://github.com/zuke-build/zuke/commit/e345b5844ecb9fee40cc9843b7f3bf23d2d781bb))

## [1.9.0](https://github.com/zuke-build/zuke/compare/cli-v1.8.0...cli-v1.9.0) (2026-10-07)


### Features

* **cli:** add `zuke upgrade` command to update the installed CLI ([#729](https://github.com/zuke-build/zuke/issues/729)) ([09801ce](https://github.com/zuke-build/zuke/commit/09801ce74bf2a1272179e0798d73d38ceb817f85))

## [1.8.0](https://github.com/zuke-build/zuke/compare/cli-v1.7.0...cli-v1.8.0) (2026-09-30)


### Features

* **cli:** forward the global zuke through the project's ./zuke launcher ([#675](https://github.com/zuke-build/zuke/issues/675)) ([bbb4546](https://github.com/zuke-build/zuke/commit/bbb45464931693c22884c1784e002be58401fc2b)), closes [#674](https://github.com/zuke-build/zuke/issues/674)

## [1.7.0](https://github.com/zuke-build/zuke/compare/cli-v1.6.0...cli-v1.7.0) (2026-09-21)


### Features

* **core:** resolve doc specs by one rule, and answer --version on the build ([#660](https://github.com/zuke-build/zuke/issues/660)) ([de5af3f](https://github.com/zuke-build/zuke/commit/de5af3f7c2204aafd075ce0be63187d439bb2b77))

## [1.6.0](https://github.com/zuke-build/zuke/compare/cli-v1.5.4...cli-v1.6.0) (2026-09-21)


### Features

* **cli:** group the help, move detail behind per-command help, merge both surfaces ([#649](https://github.com/zuke-build/zuke/issues/649)) ([50987ff](https://github.com/zuke-build/zuke/commit/50987ff8b3a64fee4efa576e6f211732e1d917a7))

## [1.5.4](https://github.com/zuke-build/zuke/compare/cli-v1.5.3...cli-v1.5.4) (2026-09-21)


### Bug Fixes

* **core:** widen the version constant so a bump cannot stale the API docs ([#635](https://github.com/zuke-build/zuke/issues/635)) ([fdefeeb](https://github.com/zuke-build/zuke/commit/fdefeeb2fa3c95a211006be6f6adca9f09303305)), closes [#633](https://github.com/zuke-build/zuke/issues/633)

## [1.5.3](https://github.com/zuke-build/zuke/compare/cli-v1.5.2...cli-v1.5.3) (2026-09-21)


### Bug Fixes

* **cli:** scaffold bare specifiers in deno.json import map ([#624](https://github.com/zuke-build/zuke/issues/624)) ([90b2bba](https://github.com/zuke-build/zuke/commit/90b2bbaf5c52999bd98033bb3df7b150da9c36df))

## [1.5.2](https://github.com/zuke-build/zuke/compare/cli-v1.5.1...cli-v1.5.2) (2026-09-15)


### Bug Fixes

* **deno:** resolve Deno the shared way in the wrapper and the global CLI ([#607](https://github.com/zuke-build/zuke/issues/607)) ([e3891f8](https://github.com/zuke-build/zuke/commit/e3891f8ad01608335b3a2701b28371f5a7d407fc))

## [1.5.1](https://github.com/zuke-build/zuke/compare/cli-v1.5.0...cli-v1.5.1) (2026-09-14)


### Bug Fixes

* **cli:** resolve the real Deno instead of spawning the compiled binary ([#588](https://github.com/zuke-build/zuke/issues/588)) ([c124cfc](https://github.com/zuke-build/zuke/commit/c124cfc2e3dc790e70081a2a4ae600b81394a66d))

## [1.5.0](https://github.com/zuke-build/zuke/compare/cli-v1.4.0...cli-v1.5.0) (2026-09-12)


### Features

* **cli:** forward build commands to zuke.ts from global CLI ([#579](https://github.com/zuke-build/zuke/issues/579)) ([f4eb6b9](https://github.com/zuke-build/zuke/commit/f4eb6b9c31d9d5e450059206261be2c7c48389ec))


### Bug Fixes

* **cli:** route every console write through an escaping sink ([#582](https://github.com/zuke-build/zuke/issues/582)) ([245a3af](https://github.com/zuke-build/zuke/commit/245a3aff2b643f2cbb26a13761f85bef3ef5fbfd))

## [1.4.0](https://github.com/zuke-build/zuke/compare/cli-v1.3.0...cli-v1.4.0) (2026-09-10)


### Features

* **core:** harden the registry launch, scaffold, spawn and workflow-gate paths ([#542](https://github.com/zuke-build/zuke/issues/542)) ([4257b0b](https://github.com/zuke-build/zuke/commit/4257b0bc5ef5e387a44f913349646d4baccd1654))

## [1.3.0](https://github.com/zuke-build/zuke/compare/cli-v1.2.0...cli-v1.3.0) (2026-09-09)


### Features

* **cli:** let zuke setup choose launchers that bootstrap a pinned Deno ([#525](https://github.com/zuke-build/zuke/issues/525)) ([48a1e40](https://github.com/zuke-build/zuke/commit/48a1e408571f22d9e2c1084f2bbebc173e7ba609)), closes [#512](https://github.com/zuke-build/zuke/issues/512)

## [1.2.0](https://github.com/zuke-build/zuke/compare/cli-v1.1.0...cli-v1.2.0) (2026-09-08)


### Features

* **cli:** zuke setup --mcp registers the build's MCP server ([#508](https://github.com/zuke-build/zuke/issues/508)) ([f990855](https://github.com/zuke-build/zuke/commit/f990855382b3b33db80bd274c9750c790d44d5a5))

## [1.1.0](https://github.com/zuke-build/zuke/compare/cli-v1.0.1...cli-v1.1.0) (2026-08-22)


### Features

* **cli:** open setup with the Zuke logo and close with a star prompt ([#368](https://github.com/zuke-build/zuke/issues/368)) ([3783152](https://github.com/zuke-build/zuke/commit/37831529707b4b99e4d53cd49f7a65a6ff1facb5))

## [1.0.1](https://github.com/zuke-build/zuke/compare/cli-v1.0.0...cli-v1.0.1) (2026-08-13)


### Bug Fixes

* **cli:** escape line separators in generated literals; license headers and review docs ([#347](https://github.com/zuke-build/zuke/issues/347)) ([114f842](https://github.com/zuke-build/zuke/commit/114f84246e83fc6fb0bd12b55e8eb04192978074))

## [1.0.0](https://github.com/zuke-build/zuke/compare/cli-v0.8.1...cli-v1.0.0) (2026-07-30)


### Miscellaneous Chores

* graduate `@zuke/cli` to 1.0.0 — the package now follows full semver, so a breaking change bumps its major version

## [0.8.1](https://github.com/zuke-build/zuke/compare/cli-v0.8.0...cli-v0.8.1) (2026-07-27)


### Bug Fixes

* **cli:** raise the core floor to the version that has splitShellArgs ([#275](https://github.com/zuke-build/zuke/issues/275)) ([0c84ba3](https://github.com/zuke-build/zuke/commit/0c84ba380b82387b5611e9fccf27b61ee2ff8af5))

## [0.8.0](https://github.com/zuke-build/zuke/compare/cli-v0.7.0...cli-v0.8.0) (2026-07-27)


### Features

* add missing typed builders, DenoSettings.frozen, and --frozen scaffolding ([#268](https://github.com/zuke-build/zuke/issues/268)) ([8549b12](https://github.com/zuke-build/zuke/commit/8549b127216a37fd176cfc2e091d558de43c98a8))
* **core:** add splitShellArgs, cap captured output, escalate kills, redact echoes ([#267](https://github.com/zuke-build/zuke/issues/267)) ([08f63fd](https://github.com/zuke-build/zuke/commit/08f63fd33fa2b1010e586637d66aaf8fe435a745))

## [0.7.0](https://github.com/zuke-build/zuke/compare/cli-v0.6.0...cli-v0.7.0) (2026-07-19)


### Features

* **cli:** node-repo ergonomics — npm workspaces, setup collision guard, zuke doc ([#209](https://github.com/zuke-build/zuke/issues/209)) ([c0e3e38](https://github.com/zuke-build/zuke/commit/c0e3e382696add8747303f7b6f6b10318b0bdc3c))

## [0.6.0](https://github.com/zuke-build/zuke/compare/cli-v0.5.0...cli-v0.6.0) (2026-07-17)


### Features

* **core:** document all public API symbols to raise JSR score ([#163](https://github.com/zuke-build/zuke/issues/163)) ([6e21b1b](https://github.com/zuke-build/zuke/commit/6e21b1bf312e39faac95473e34c87eeee7398eef))

## [0.5.0](https://github.com/zuke-build/zuke/compare/cli-v0.4.0...cli-v0.5.0) (2026-07-16)


### Features

* **cli:** add zuke import to scaffold a build from package.json or a Makefile ([#159](https://github.com/zuke-build/zuke/issues/159)) ([5fa7605](https://github.com/zuke-build/zuke/commit/5fa7605004451822f6c2576981dd681d1c68d3d7))

## [0.4.0](https://github.com/zuke-build/zuke/compare/cli-v0.3.0...cli-v0.4.0) (2026-06-23)


### Features

* **core:** make run() entry-aware so builds drop the import.meta.main guard ([#114](https://github.com/zuke-build/zuke/issues/114)) ([a9dac17](https://github.com/zuke-build/zuke/commit/a9dac1728ea1de5f6d5abfc8400e57b41bc1d9a7))

## [0.3.0](https://github.com/zuke-build/zuke/compare/cli-v0.2.0...cli-v0.3.0) (2026-06-16)


### Features

* add `zuke graph` visualisation and repoRoot config ([#41](https://github.com/zuke-build/zuke/issues/41)) ([a40fbea](https://github.com/zuke-build/zuke/commit/a40fbea0a52b620f07211b15355c903cdb40159e))

## [0.2.0](https://github.com/zuke-build/zuke/compare/cli-v0.1.1...cli-v0.2.0) (2026-06-16)


### Features

* add oxlint, eslint, cspell, jest, and vitest tool wrappers ([#26](https://github.com/zuke-build/zuke/issues/26)) ([69a8871](https://github.com/zuke-build/zuke/commit/69a88712439c7396e175c7fa6ca6636a5bed8f45))

## [0.1.1](https://github.com/zuke-build/zuke/compare/cli-v0.1.0...cli-v0.1.1) (2026-06-15)


### Documentation

* add a README to every package (forces 0.1.1) ([#17](https://github.com/zuke-build/zuke/issues/17)) ([6098b4f](https://github.com/zuke-build/zuke/commit/6098b4f63f93ce45155c5f25779aa293135de938))

## 0.1.0 (2026-06-09)


### Features

* **cli:** add a --dir flag to scaffold into a chosen directory ([#11](https://github.com/zuke-build/zuke/issues/11)) ([0524413](https://github.com/zuke-build/zuke/commit/05244136ff125f4304036b4397756a67104ef5bc))


### Bug Fixes

* **release:** bump deno.json via package-relative extra-files (nothing was publishing) ([#13](https://github.com/zuke-build/zuke/issues/13)) ([bdc4ee6](https://github.com/zuke-build/zuke/commit/bdc4ee630ce08b0cbdf67228f3cdb06fc31e24e9))
