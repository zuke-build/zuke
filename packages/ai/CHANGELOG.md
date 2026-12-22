# Changelog

## [2.19.1](https://github.com/zuke-build/zuke/compare/ai-v2.19.0...ai-v2.19.1) (2026-12-22)


### Bug Fixes

* **ai:** show the reviewer nested generics as written ([#1335](https://github.com/zuke-build/zuke/issues/1335)) ([f338b4a](https://github.com/zuke-build/zuke/commit/f338b4ab07d51a4979368c5a01cea50cb41b5ccb))

## [2.19.0](https://github.com/zuke-build/zuke/compare/ai-v2.18.1...ai-v2.19.0) (2026-12-12)


### Features

* **ai:** let a trusted push review approve, one review per PR at a time ([#1319](https://github.com/zuke-build/zuke/issues/1319)) ([7aa891b](https://github.com/zuke-build/zuke/commit/7aa891b0d42fb2c031bb1490ce554eff1dd6f063))

## [2.18.1](https://github.com/zuke-build/zuke/compare/ai-v2.18.0...ai-v2.18.1) (2026-12-09)


### Bug Fixes

* **ai:** skip review decisions on the token's own pull request ([#1300](https://github.com/zuke-build/zuke/issues/1300)) ([d8e071c](https://github.com/zuke-build/zuke/commit/d8e071c7f3c7a578542441a3ad1e5804adb4d050))

## [2.18.0](https://github.com/zuke-build/zuke/compare/ai-v2.17.1...ai-v2.18.0) (2026-12-08)


### Features

* **ai:** let a clean AI review approve the pull request ([#1295](https://github.com/zuke-build/zuke/issues/1295)) ([2b90ac2](https://github.com/zuke-build/zuke/commit/2b90ac2781993ca833d831e1de8e689e19823192))

## [2.17.1](https://github.com/zuke-build/zuke/compare/ai-v2.17.0...ai-v2.17.1) (2026-12-07)


### Bug Fixes

* **ai:** give only the re-run its own job with actions: write ([#1292](https://github.com/zuke-build/zuke/issues/1292)) ([492db5c](https://github.com/zuke-build/zuke/commit/492db5c41f408748f416c6d30610da9ac411ecfc))

## [2.17.0](https://github.com/zuke-build/zuke/compare/ai-v2.16.0...ai-v2.17.0) (2026-12-07)


### Features

* **ai:** re-run a command's pull request review in code, not in the workflow YAML ([#1287](https://github.com/zuke-build/zuke/issues/1287)) ([755df63](https://github.com/zuke-build/zuke/commit/755df63d706f14da4c3c7e692d4ffaed30e5155f))

## [2.16.0](https://github.com/zuke-build/zuke/compare/ai-v2.15.0...ai-v2.16.0) (2026-12-07)


### Features

* **ai:** review with a Claude subscription through the Claude Code CLI ([#1281](https://github.com/zuke-build/zuke/issues/1281)) ([51adb55](https://github.com/zuke-build/zuke/commit/51adb555fdb7f6d9e9d13fd359fc1a4e51179ee9))

## [2.15.0](https://github.com/zuke-build/zuke/compare/ai-v2.14.0...ai-v2.15.0) (2026-11-28)


### Features

* **core:** relaunch registered Node builds with Node, and drop Deno-only wording from the CLI and review jobs ([#1242](https://github.com/zuke-build/zuke/issues/1242)) ([13a736e](https://github.com/zuke-build/zuke/commit/13a736ed276d90d768a6bb4b941734956d5d7952))

## [2.14.0](https://github.com/zuke-build/zuke/compare/ai-v2.13.2...ai-v2.14.0) (2026-11-27)


### Features

* **ai:** the review command re-runs the pull request's own review ([#1229](https://github.com/zuke-build/zuke/issues/1229)) ([403b1ae](https://github.com/zuke-build/zuke/commit/403b1ae7fef8949394608d6a97d7ced16a5b471b))

## [2.13.2](https://github.com/zuke-build/zuke/compare/ai-v2.13.1...ai-v2.13.2) (2026-11-24)


### Bug Fixes

* release the wrappers the Node binary embeds, now that they run on Node ([#1139](https://github.com/zuke-build/zuke/issues/1139)) ([ca08239](https://github.com/zuke-build/zuke/commit/ca082392f2b51c6b26aaf9baa8eb86e61d7a9497))

## [2.13.1](https://github.com/zuke-build/zuke/compare/ai-v2.13.0...ai-v2.13.1) (2026-11-18)


### Bug Fixes

* **ai:** default to current models and read a thinking Claude reply ([#1049](https://github.com/zuke-build/zuke/issues/1049)) ([4e4c557](https://github.com/zuke-build/zuke/commit/4e4c557a1fc35466c48a203306233d8f32837d0a))

## [2.13.0](https://github.com/zuke-build/zuke/compare/ai-v2.12.1...ai-v2.13.0) (2026-11-03)


### Features

* **ai:** AiTasks, the reviewers as a task a worker reaches through tool.call ([#959](https://github.com/zuke-build/zuke/issues/959)) ([f87a916](https://github.com/zuke-build/zuke/commit/f87a916d28a4102de9e72a410b732331b67c025b))

## [2.12.1](https://github.com/zuke-build/zuke/compare/ai-v2.12.0...ai-v2.12.1) (2026-10-06)


### Bug Fixes

* **ai:** raise the @zuke/gh floor to 1.13.0, the release with the tasks it calls ([#718](https://github.com/zuke-build/zuke/issues/718)) ([e97e9ab](https://github.com/zuke-build/zuke/commit/e97e9abd8dfa0327514d749dac2494bd2870af11))

## [2.12.0](https://github.com/zuke-build/zuke/compare/ai-v2.11.0...ai-v2.12.0) (2026-10-06)


### Features

* **ai:** one combined pull-request comment for a target's reviewers ([#702](https://github.com/zuke-build/zuke/issues/702)) ([adcfeb8](https://github.com/zuke-build/zuke/commit/adcfeb846c9e5f095b00124abaead2308e1093c8))

## [2.11.0](https://github.com/zuke-build/zuke/compare/ai-v2.10.0...ai-v2.11.0) (2026-10-05)


### Features

* **ai:** add progress reactions on pull requests ([#693](https://github.com/zuke-build/zuke/issues/693)) ([949cb79](https://github.com/zuke-build/zuke/commit/949cb7970a73f56e3d1ba0d30c204ec88c9eddee))

## [2.10.0](https://github.com/zuke-build/zuke/compare/ai-v2.9.0...ai-v2.10.0) (2026-09-21)


### Features

* **ai,gh:** wire the review with parameters and a token task, derive the command from the reviewers, choose its callers ([#651](https://github.com/zuke-build/zuke/issues/651)) ([9393c2e](https://github.com/zuke-build/zuke/commit/9393c2e4938a2baf602a9ea4fe2d7cc8a4683e13))

## [2.9.0](https://github.com/zuke-build/zuke/compare/ai-v2.8.1...ai-v2.9.0) (2026-09-21)


### Features

* **ai:** inherit maintainer decisions across files, severities and reviewers, and add the accept command ([#647](https://github.com/zuke-build/zuke/issues/647)) ([51a2c0e](https://github.com/zuke-build/zuke/commit/51a2c0e0550fc2c2e22ab8b1d37c1519aefdaecd))

## [2.8.1](https://github.com/zuke-build/zuke/compare/ai-v2.8.0...ai-v2.8.1) (2026-09-21)


### Bug Fixes

* **ai:** carry an App token on both review jobs so answered threads get resolved ([#634](https://github.com/zuke-build/zuke/issues/634)) ([7b2197f](https://github.com/zuke-build/zuke/commit/7b2197f36a2fa68a1c0170a81acef6afc348475e))

## [2.8.0](https://github.com/zuke-build/zuke/compare/ai-v2.7.0...ai-v2.8.0) (2026-09-21)


### Features

* **ai:** remember refutations, adjudicate dropped findings, answer rebuttals on command ([#629](https://github.com/zuke-build/zuke/issues/629)) ([f63dd63](https://github.com/zuke-build/zuke/commit/f63dd6387f8a2b470e2f43572ecfb132028a4f89))

## [2.7.0](https://github.com/zuke-build/zuke/compare/ai-v2.6.0...ai-v2.7.0) (2026-09-17)


### Features

* **ai:** on-demand review via maintainer comment command ([#617](https://github.com/zuke-build/zuke/issues/617)) ([d7d7c20](https://github.com/zuke-build/zuke/commit/d7d7c2077eb51d713b425cda9d489a535f263c69))

## [2.6.0](https://github.com/zuke-build/zuke/compare/ai-v2.5.1...ai-v2.6.0) (2026-09-14)


### Features

* **ai:** add a criteria document read from the diff base ([#606](https://github.com/zuke-build/zuke/issues/606)) ([6984fb2](https://github.com/zuke-build/zuke/commit/6984fb22f045a07573f87ef0296e5821bee26363))

## [2.5.1](https://github.com/zuke-build/zuke/compare/ai-v2.5.0...ai-v2.5.1) (2026-09-14)


### Bug Fixes

* **ai:** redact what the reviewer publishes to the pull request ([#603](https://github.com/zuke-build/zuke/issues/603)) ([b052481](https://github.com/zuke-build/zuke/commit/b0524818452b123712f932e658acad8a75ad62af))

## [2.5.0](https://github.com/zuke-build/zuke/compare/ai-v2.4.0...ai-v2.5.0) (2026-09-14)


### Features

* **core:** give a validation the run's redactor ([#598](https://github.com/zuke-build/zuke/issues/598)) ([53caca9](https://github.com/zuke-build/zuke/commit/53caca91e33383779075a25c9099907b8fd0c255))


### Bug Fixes

* **ai:** treat every CI system as CI, and redact what the fixers publish ([#596](https://github.com/zuke-build/zuke/issues/596)) ([d72f39c](https://github.com/zuke-build/zuke/commit/d72f39c04b504d4b237862b5b85c8b0b9dfcddf5))

## [2.4.0](https://github.com/zuke-build/zuke/compare/ai-v2.3.1...ai-v2.4.0) (2026-09-11)


### Features

* **core:** the seams the credential and scope fixes need ([#566](https://github.com/zuke-build/zuke/issues/566)) ([97cf6ab](https://github.com/zuke-build/zuke/commit/97cf6ab1859911c3dfbfe6f9314ba5d7527af4d1))


### Bug Fixes

* **ai:** a candidate finding's title cannot forge a fence marker ([#572](https://github.com/zuke-build/zuke/issues/572)) ([183f50e](https://github.com/zuke-build/zuke/commit/183f50e3eff8eb789a93b2afcb9163bcf5dd9201)), closes [#558](https://github.com/zuke-build/zuke/issues/558)

## [2.3.1](https://github.com/zuke-build/zuke/compare/ai-v2.3.0...ai-v2.3.1) (2026-09-10)


### Bug Fixes

* **ai:** fence the project conventions as untrusted data in every prompt ([#557](https://github.com/zuke-build/zuke/issues/557)) ([06e0f9d](https://github.com/zuke-build/zuke/commit/06e0f9dd3be240b70260f820e6b6daeda7b58237))
* **core:** redact the job summary at the one writer that produces it ([#560](https://github.com/zuke-build/zuke/issues/560)) ([11569a2](https://github.com/zuke-build/zuke/commit/11569a289e71199abf85e45ef6ed195efcb69315))

## [2.3.0](https://github.com/zuke-build/zuke/compare/ai-v2.2.1...ai-v2.3.0) (2026-08-30)


### Features

* **ai:** a single runOnly scope for where a fixer may run ([#430](https://github.com/zuke-build/zuke/issues/430)) ([6d0ff7f](https://github.com/zuke-build/zuke/commit/6d0ff7f6e11d141ac049027300340880020b2df8)), closes [#429](https://github.com/zuke-build/zuke/issues/429)

## [2.2.1](https://github.com/zuke-build/zuke/compare/ai-v2.2.0...ai-v2.2.1) (2026-08-14)


### Bug Fixes

* **ai:** let verify remove only what it can disprove ([#360](https://github.com/zuke-build/zuke/issues/360)) ([8760e0d](https://github.com/zuke-build/zuke/commit/8760e0d9d393198c791c41b18218e6cd80f267a4))

## [2.2.0](https://github.com/zuke-build/zuke/compare/ai-v2.1.1...ai-v2.2.0) (2026-08-13)


### Features

* **gh:** release-asset uploads, the Gemini extension archive, and a coverage push to 98% ([#352](https://github.com/zuke-build/zuke/issues/352)) ([a678f35](https://github.com/zuke-build/zuke/commit/a678f35c3baea51ebb837dbf2cc0e100760ff0ae))

## [2.1.1](https://github.com/zuke-build/zuke/compare/ai-v2.1.0...ai-v2.1.1) (2026-08-13)


### Bug Fixes

* **cli:** escape line separators in generated literals; license headers and review docs ([#347](https://github.com/zuke-build/zuke/issues/347)) ([114f842](https://github.com/zuke-build/zuke/commit/114f84246e83fc6fb0bd12b55e8eb04192978074))

## [2.1.0](https://github.com/zuke-build/zuke/compare/ai-v2.0.0...ai-v2.1.0) (2026-08-13)


### Features

* **ai:** drive review discussions on GitLab, Azure and Bitbucket ([#336](https://github.com/zuke-build/zuke/issues/336)) ([f92f929](https://github.com/zuke-build/zuke/commit/f92f929250e6c8411f6790ad1043794b9477bdab))
* **ai:** findings as inline review threads on GitHub ([#343](https://github.com/zuke-build/zuke/issues/343)) ([0f39ce9](https://github.com/zuke-build/zuke/commit/0f39ce9f103b1d38ca560e0e4ef55c4fcae70077))
* **ai:** point a dismissal at the suppress list as the cross-PR override ([#345](https://github.com/zuke-build/zuke/issues/345)) ([11a2b55](https://github.com/zuke-build/zuke/commit/11a2b55880da50bef1a71a1cf60b69b2209fd08c))
* **ai:** resolve a reworded finding onto the identity it already has ([#338](https://github.com/zuke-build/zuke/issues/338)) ([1533b88](https://github.com/zuke-build/zuke/commit/1533b887a8b2e0954092dee5859280cf08600b3c))


### Bug Fixes

* **ai:** compare a reworded finding against still-open findings too ([#341](https://github.com/zuke-build/zuke/issues/341)) ([5b65329](https://github.com/zuke-build/zuke/commit/5b65329e1514a22a3ad63da1a3be54b8952ba508))
* **ai:** stop model text from forging the review state block ([#340](https://github.com/zuke-build/zuke/issues/340)) ([c6b7115](https://github.com/zuke-build/zuke/commit/c6b71157ddd6f1457bb56d296c473bf6ee68f0b7))

## [2.0.0](https://github.com/zuke-build/zuke/compare/ai-v1.8.1...ai-v2.0.0) (2026-08-12)


### ⚠ BREAKING CHANGES

* **ai:** discussion-driven review with adversarial verify and deeper context ([#334](https://github.com/zuke-build/zuke/issues/334))

### Features

* **ai:** discussion-driven review with adversarial verify and deeper context ([#334](https://github.com/zuke-build/zuke/issues/334)) ([3002b69](https://github.com/zuke-build/zuke/commit/3002b69831f8df2cdf8805cf7f8e6dcfadbda3f8))

## [1.8.1](https://github.com/zuke-build/zuke/compare/ai-v1.8.0...ai-v1.8.1) (2026-08-08)


### Bug Fixes

* release v1.0.2, and repair what cutting it exposed ([#308](https://github.com/zuke-build/zuke/issues/308)) ([87ce09d](https://github.com/zuke-build/zuke/commit/87ce09ddae03558efb01fab657e316b362df89f7))

## [1.8.0](https://github.com/zuke-build/zuke/compare/ai-v1.7.0...ai-v1.8.0) (2026-08-08)


### Features

* **ai:** let core render the review workflow's prelude ([#305](https://github.com/zuke-build/zuke/issues/305)) ([a292fa7](https://github.com/zuke-build/zuke/commit/a292fa7b331080d4bf6dab6fa01dc6cc434d37c7))

## [1.7.0](https://github.com/zuke-build/zuke/compare/ai-v1.6.1...ai-v1.7.0) (2026-08-07)


### Features

* **core:** generate every workflow, sourcing pins from the committed files ([#298](https://github.com/zuke-build/zuke/issues/298)) ([dc12a61](https://github.com/zuke-build/zuke/commit/dc12a61e191f48b13f6f51c9fa7b52228d12c9be))
* **core:** prepare every workflow step for generation ([#295](https://github.com/zuke-build/zuke/issues/295)) ([29e54ee](https://github.com/zuke-build/zuke/commit/29e54ee51335c26d9e50acc0bc69d5d8c0152e95))

## [1.6.1](https://github.com/zuke-build/zuke/compare/ai-v1.6.0...ai-v1.6.1) (2026-07-22)


### Bug Fixes

* **ai:** close AI-review security regressions and hardening tail ([#247](https://github.com/zuke-build/zuke/issues/247)) ([473c95d](https://github.com/zuke-build/zuke/commit/473c95d753036082af243adeed96feb8690b5b89))

## [1.6.0](https://github.com/zuke-build/zuke/compare/ai-v1.5.3...ai-v1.6.0) (2026-07-20)


### Features

* **ai:** honour DiffSettings.fetchBase in the reviewer ([#238](https://github.com/zuke-build/zuke/issues/238)) ([63dae90](https://github.com/zuke-build/zuke/commit/63dae907549ab0cb1656ccfe5cb6513a3033fb21))


### Bug Fixes

* **ai:** cache-key and hash correctness ([#235](https://github.com/zuke-build/zuke/issues/235)) ([8972b57](https://github.com/zuke-build/zuke/commit/8972b57e367b3837aff94582c24665e5c4d4d05c))
* **ai:** cap thrown-fetch backoff and create parent dirs on apply ([#237](https://github.com/zuke-build/zuke/issues/237)) ([023d953](https://github.com/zuke-build/zuke/commit/023d9532f99ae82f3784971680a6c1447a809a78))

## [1.5.3](https://github.com/zuke-build/zuke/compare/ai-v1.5.2...ai-v1.5.3) (2026-07-20)


### Bug Fixes

* **core:** validate MCP Origin and redact URLs; fix ai diff parsing ([#223](https://github.com/zuke-build/zuke/issues/223)) ([0015ad0](https://github.com/zuke-build/zuke/commit/0015ad0ed5964d0244e344431d2eb6e0ecabadee))

## [1.5.2](https://github.com/zuke-build/zuke/compare/ai-v1.5.1...ai-v1.5.2) (2026-07-20)


### Bug Fixes

* **ai:** harden the review/fix pipeline against secret and injection risks ([#222](https://github.com/zuke-build/zuke/issues/222)) ([714dc03](https://github.com/zuke-build/zuke/commit/714dc033c4c81c71b64c84f45c122cc0b40971bb))

## [1.5.1](https://github.com/zuke-build/zuke/compare/ai-v1.5.0...ai-v1.5.1) (2026-07-19)


### Bug Fixes

* pin @zuke/core ^1.25.0 across wrappers so fromNodeModules resolves ([#213](https://github.com/zuke-build/zuke/issues/213)) ([ef9baa5](https://github.com/zuke-build/zuke/commit/ef9baa50e64fa7b2382520c970d255534dbb6daa))

## [1.5.0](https://github.com/zuke-build/zuke/compare/ai-v1.4.2...ai-v1.5.0) (2026-07-17)


### Features

* **core:** document all public API symbols to raise JSR score ([#163](https://github.com/zuke-build/zuke/issues/163)) ([6e21b1b](https://github.com/zuke-build/zuke/commit/6e21b1bf312e39faac95473e34c87eeee7398eef))

## [1.4.2](https://github.com/zuke-build/zuke/compare/ai-v1.4.1...ai-v1.4.2) (2026-07-16)


### Bug Fixes

* **ai:** make internal settings fields private to complete the API docs ([#158](https://github.com/zuke-build/zuke/issues/158)) ([9daaeec](https://github.com/zuke-build/zuke/commit/9daaeeca4b308f0cb599dbcc7c56afaeccb047b5))

## [1.4.1](https://github.com/zuke-build/zuke/compare/ai-v1.4.0...ai-v1.4.1) (2026-07-09)


### Bug Fixes

* **ai:** sync harden-runner pin with generated ai-review.yml ([#144](https://github.com/zuke-build/zuke/issues/144)) ([22e8afc](https://github.com/zuke-build/zuke/commit/22e8afce1d396a11deadfe4804e1ce6af39e2931))

## [1.4.0](https://github.com/zuke-build/zuke/compare/ai-v1.3.0...ai-v1.4.0) (2026-06-29)


### Features

* **ai:** make suppressed findings auditable in the review report ([#129](https://github.com/zuke-build/zuke/issues/129)) ([aea4b8b](https://github.com/zuke-build/zuke/commit/aea4b8b09317f00fc65f68953d4f64851812b175))
* **ai:** token/cost budgets, response caching, and learned false-positive suppression ([#126](https://github.com/zuke-build/zuke/issues/126)) ([c8ba51f](https://github.com/zuke-build/zuke/commit/c8ba51fca1e46baada43542a3929d9f6545e30cc))

## [1.3.0](https://github.com/zuke-build/zuke/compare/ai-v1.2.0...ai-v1.3.0) (2026-06-28)


### Features

* **ai:** agent-delegation fixer (agentFixer) and propose-vs-apply reporting ([#125](https://github.com/zuke-build/zuke/issues/125)) ([82d3311](https://github.com/zuke-build/zuke/commit/82d3311a9dc8cf50cbae2ebb864e4f441b575a57))
* self-healing builds — recoverWith primitive and aiFixer ([#122](https://github.com/zuke-build/zuke/issues/122)) ([ad6b54a](https://github.com/zuke-build/zuke/commit/ad6b54a1b9a3602a927b08acbc37ea2af6aa0966))

## [1.2.0](https://github.com/zuke-build/zuke/compare/ai-v1.1.0...ai-v1.2.0) (2026-06-23)


### Features

* **core:** make run() entry-aware so builds drop the import.meta.main guard ([#114](https://github.com/zuke-build/zuke/issues/114)) ([a9dac17](https://github.com/zuke-build/zuke/commit/a9dac1728ea1de5f6d5abfc8400e57b41bc1d9a7))

## [1.1.0](https://github.com/zuke-build/zuke/compare/ai-v1.0.0...ai-v1.1.0) (2026-06-23)


### Features

* **ai:** built-in rubric for genericReviewer, criteria as fine-tuning, Gemini dogfood ([#105](https://github.com/zuke-build/zuke/issues/105)) ([6a48538](https://github.com/zuke-build/zuke/commit/6a4853849c5cba630f02c299e9694fec8cad2ec9))
* **ai:** cross-platform PR commenting — GitLab, Azure, Bitbucket ([#110](https://github.com/zuke-build/zuke/issues/110)) ([eabb0be](https://github.com/zuke-build/zuke/commit/eabb0befc102ec95333983710e34c444ce1cfec9))
* **ai:** generate the AI-review workflow for GitLab, Azure and Bitbucket too ([#111](https://github.com/zuke-build/zuke/issues/111)) ([9a8996b](https://github.com/zuke-build/zuke/commit/9a8996bbfac73ad485514d9feead172ab28b50e2))
* **ai:** generate the AI-review workflow from declared reviewers ([#109](https://github.com/zuke-build/zuke/issues/109)) ([df94a1c](https://github.com/zuke-build/zuke/commit/df94a1c2aac786edee11d582bb9174a9dccf0829))
* **ai:** retry the provider call on transient failures ([#108](https://github.com/zuke-build/zuke/issues/108)) ([e771ac1](https://github.com/zuke-build/zuke/commit/e771ac1555b68940c6da63eb8ad04769165d0550))


### Bug Fixes

* **ai:** validate baseBranch and target before they reach the shell ([#112](https://github.com/zuke-build/zuke/issues/112)) ([c0c245e](https://github.com/zuke-build/zuke/commit/c0c245e9d28a73ff6acd276da189260f6fc50827))

## 1.0.0 (2026-06-23)


### Features

* add @zuke/ai code-review package and target validations ([#100](https://github.com/zuke-build/zuke/issues/100)) ([710c2be](https://github.com/zuke-build/zuke/commit/710c2be15d5eb9c91d71b89e695b6a4ce7edb645))
* **ai:** post the review as a PR comment and report token usage ([#102](https://github.com/zuke-build/zuke/issues/102)) ([159e30f](https://github.com/zuke-build/zuke/commit/159e30f5ceed7af5a395e0b5a99cb48fae8a85ef))
