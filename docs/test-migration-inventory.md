# 基线测试迁移清单（P0-3）

以 `746de0b` 的 8 个 `test/*.test.mjs` 文件为准。按 Node 实际注册的测试名逐条列出，标题是文件路径，行号指向测试声明。循环生成的不同用例共用行号，分别计数。P0-1 新增的 `test/golden.test.mjs` 有 10 项，单独验收，不计入原有 265 项。

## 迁移规则

- **A 纯函数测试**。用显式输入核对计算、规划、渲染或校验结果。迁移只改 import，原样保留输入和断言。
- **B 替身宿主与适配器集成测试**。保留 Pi 替身及其调用顺序，也保留配置环境、临时目录、真实磁盘、子进程和故障注入等外部边界的契约。比如 `plan.test.mjs:209` 实际写入备份，332 和 360 直接修改并恢复进程环境。
- **C 依赖内部符号的测试**。直接读写控制器字段、替换内部方法，或依靠特定有状态对象的构造和调用顺序。即使同时验证纯函数，也优先列为 C。每行写明绑定点及要保留的行为。此处的内部符号包括包内导出的实现类，不限于 JS 的私有字段语法。

按方案 §5.1 任务 4 和 §6 末尾的要求，全部基线用例保留。C 类在迁移时用等价的快照字段、事件序列或计数器复现观察点，继续核验原有阈值、顺序与次数。本清单没有授权删除或放宽任何断言。

## 数量核对

| 测试文件 | A | B | C | 合计 |
|---|---:|---:|---:|---:|
| [extension.test.mjs](../test/extension.test.mjs) | 0 | 24 | 0 | 24 |
| [owner.test.mjs](../test/owner.test.mjs) | 1 | 1 | 0 | 2 |
| [penro-fusion.test.mjs](../test/penro-fusion.test.mjs) | 24 | 76 | 77 | 177 |
| [penro-policy.test.mjs](../test/penro-policy.test.mjs) | 4 | 0 | 5 | 9 |
| [penro-v120.test.mjs](../test/penro-v120.test.mjs) | 3 | 0 | 5 | 8 |
| [plan.test.mjs](../test/plan.test.mjs) | 24 | 3 | 0 | 27 |
| [recall.test.mjs](../test/recall.test.mjs) | 0 | 8 | 0 | 8 |
| [shadow.test.mjs](../test/shadow.test.mjs) | 0 | 10 | 0 | 10 |
| **合计** | **56** | **122** | **87** | **265** |

## test/extension.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 001 | 56 | `uses the boundary projection and returns a context edit` | B | 保留为适配器契约 |
| 002 | 70 | `fails closed when usage is unknown` | B | 保留为适配器契约 |
| 003 | 82 | `skips the turn after native compaction and length stops` | B | 保留为适配器契约 |
| 004 | 91 | `keeps skipping a split-turn projection until a new user message` | B | 保留为适配器契约 |
| 005 | 105 | `does not leave compaction state stuck after an error turn` | B | 保留为适配器契约 |
| 006 | 116 | `writes bounded telemetry without affecting the handler` | B | 保留为适配器契约 |
| 007 | 130 | `does not persist shadow plaintext for an in-memory session` | B | 保留为适配器契约 |
| 008 | 169 | `logs unsupported_host once and disables the unsupported session` | B | 保留为适配器契约 |
| 009 | 180 | `preserves earlier proposals and blacklists edits discarded at three consecutive boundaries` | B | 保留为适配器契约 |
| 010 | 194 | `does not skip a turn after failed compaction` | B | 保留为适配器契约 |
| 011 | 204 | `strict backup mode stops unavailable cuts` | B | 保留为适配器契约 |
| 012 | 215 | `settle sweep and recall are opt-in and settle returns only entries` | B | 保留为适配器契约 |
| 013 | 244 | `cut telemetry provides metadata and estimates for each proposed edit` | B | 保留为适配器契约 |
| 014 | 256 | `retaining zero rounds still protects current unread tool results` | B | 保留为适配器契约 |
| 015 | 270 | `yields to an earlier compaction draft and skips a previously edited target` | B | 保留为适配器契约 |
| 016 | 280 | `successful compaction skips the first eligible turn after abort and length stops` | B | 保留为适配器契约 |
| 017 | 289 | `preserves post-compaction skip until a completed eligible projection` | B | 保留为适配器契约 |
| 018 | 300 | `an external owner suppresses both boundaries, resumes only on a local turn` | B | 保留为适配器契约 |
| 019 | 316 | `Billion keeps existing cards readable and pins their session without creating new backups` | B | 保留为适配器契约 |
| 020 | 345 | `persisted session fails closed when shadow is unavailable unless explicitly opted out` | B | 保留为适配器契约 |
| 021 | 366 | `cards omit absolute shadow path when live_compact_recall is registered` | B | 保留为适配器契约 |
| 022 | 383 | `multi-message projection entry does not falsely blacklist an applied card` | B | 保留为适配器契约 |
| 023 | 402 | `aborted turn with empty toolResultEntryIds preserves prior unread tool result protection` | B | 保留为适配器契约 |
| 024 | 424 | `default adaptive guard skips active single-user task below pressure, batches completed task on next user, and cuts inside active task at pressure` | B | 保留为适配器契约 |

## test/owner.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 025 | 5 | `recognizes the current proxy route, including Responses, without consulting ambient settings` | A | 仅改 import |
| 026 | 13 | `native Pi requires a runtime marker and a command from the official extension` | B | 保留为适配器契约 |

## test/penro-fusion.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 027 | 72 | `Classic registers only original hooks and preserves the adaptive task boundary` | B | 保留为适配器契约 |
| 028 | 86 | `Pure Penro disables local edits including settle but keeps both dynamic layers` | B | 保留为适配器契约 |
| 029 | 98 | `L1 preserves error, details, diagnostic, protected vault and exact line/query recall` | B | 保留为适配器契约 |
| 030 | 121 | `L1 excludes mutations, nested results, images, structured results, vault reads and peer ownership` | B | 保留为适配器契约 |
| 031 | 136 | `L1 handles Pi 1.11 builtin bash/read/powershell text structuredContent while skipping others` | B | 保留为适配器契约 |
| 032 | 155 | `L1 read and error floors, structured preview, overrides and long fast path` | B | 保留为适配器契约 |
| 033 | 168 | `L1 configured floor and fast path, storage failure leaves original intact` | B | 保留为适配器契约 |
| 034 | 180 | `L2 retains ingress pointers and retires only confirmed net reductions before L3` | B | 保留为适配器契约 |
| 035 | 211 | `L2 rewrite ratio accepts zero and positive overrides and defaults to eight` | A | 仅改 import |
| 036 | 233 | `L2 defers a 21-cut batch with a long suffix, then applies it at the pressure threshold` | B | 保留为适配器契约 |
| 037 | 257 | `L2 counts the post-cut suffix once and admits exactly 8x net savings` | B | 保留为适配器契约 |
| 038 | 272 | `L2 reprices the remaining batch when a mismatched archive blocks one planned cut` | B | 保留为适配器契约 |
| 039 | 289 | `Responses and signed items block edits across model switches but allow L1 and recall` | B | 保留为适配器契约 |
| 040 | 324 | `only shown entries are authorized and two rejections silence 40 urgent steps` | B | 保留为适配器契约 |
| 041 | 352 | `storage-full pauses immediately, carries cooldown across turns, native compaction resets` | B | 保留为适配器契约 |
| 042 | 367 | `consecutive cross-turn failures have a finite cooldown, reset by success` | C | 保留。直接调用 `resetRejections` 并读取 `consecutive`，核验 16 步冷却与成功清零。 |
| 043 | 388 | `ignored notices skip 8, 16, then 32 steps even if every step qualifies` | C | 保留。替换 `policy.decide`，读取 `grant` 和 `ignoreStreak`，核验通知间隔及重置。 |
| 044 | 415 | `sustained urgent pressure leaves four quiet requests after every ignored invitation` | B | 保留为适配器契约 |
| 045 | 432 | `a rejected fold gets one scoped follow-up, even under pressure and repeated find` | B | 保留为适配器契约 |
| 046 | 453 | `two rejections pause the turn and retain a short cooldown across user turns` | C | 保留。替换 `policy.decide` 并检查 `paused`，验证两次拒绝后暂停及跨轮 8 步冷却。 |
| 047 | 466 | `only a confirmed fold clears ignores and starts an eight-step quiet window` | C | 保留。写入 `proposed` 后调用 `reconcile`，检查 `ignoreStreak`、`postFoldUntil` 与确认计数。 |
| 048 | 500 | `an urgent fold remains available immediately after a confirmed commit` | B | 保留为适配器契约 |
| 049 | 511 | `reject bundled and stale-user calls` | B | 保留为适配器契约 |
| 050 | 525 | `queued fold cannot overwrite an intervening edit or commit on a different turn` | B | 保留为适配器契约 |
| 051 | 537 | `multi-entry replace preserves active pair and navigable catalog, old recall tool reads folds` | B | 保留为适配器契约 |
| 052 | 561 | `commit checks the stored SHA again and pauses on archive loss` | B | 保留为适配器契约 |
| 053 | 575 | `directory follows only direct earlier stages and keeps tool pointers` | A | 仅改 import |
| 054 | 588 | `cached directory pricing keeps late links and repacks lines at each suffix` | A | 仅改 import |
| 055 | 607 | `streaming checkpoint minima match rendered slices at every group boundary` | A | 仅改 import |
| 056 | 667 | `one fold cannot cross two user tasks, even if both ends are shown` | B | 保留为适配器契约 |
| 057 | 680 | `incomplete call sets are never offered and cannot authorize a solo fold` | B | 保留为适配器契约 |
| 058 | 692 | `L2 proportional rent retirement and repeated context callbacks do not count extra steps` | C | 保留。检查 `policy.rentDone`、`policy.est.prevLatest` 和 `latest`，验证租金折减与回调幂等性。 |
| 059 | 709 | `read-only in-memory host never creates an archive or issues a fold notice` | B | 保留为适配器契约 |
| 060 | 719 | `a model switch invalidates a live grant even on an unguarded route` | B | 保留为适配器契约 |
| 061 | 729 | `small adjacent groups may fund one summary while both IDs remain visible` | B | 保留为适配器契约 |
| 062 | 755 | `fold schema explains inclusive range endpoints and single IDs without a pattern` | B | 保留为适配器契约 |
| 063 | 764 | `fold normalizes a six-digit range without mutating tool arguments or reordering by ID` | B | 保留为适配器契约 |
| 064 | 780 | `replace normalizes Pi summary IDs and preserves null deletion` | B | 保留为适配器契约 |
| 065 | 796 | `single-summary shorthand keeps the canonical ID in an experimental correction` | B | 保留为适配器契约 |
| 066 | 823 | `one completed range includes all twelve small interior groups and produces one checkpoint` | A | 仅改 import |
| 067 | 847 | `notice filters unprofitable and over-budget blocks without granting hidden members` | A | 仅改 import |
| 068 | 874 | `a retry never bridges an interior group whose fingerprint changed` | A | 仅改 import |
| 069 | 886 | `fold errors identify unknown endpoints, reversed or overlapping spans, active call and invalid text` | A | 仅改 import |
| 070 | 902 | `shorthand is exact and never overwrites an explicit end_id` | A | 仅改 import |
| 071 | 914 | `shorthand enforces current grants, intermediate fingerprints, completeness and contiguous work` | A | 仅改 import |
| 072 | 930 | `a shorthand spanning a user turn fails before any archive is written` | B | 保留为适配器契约 |
| 073 | 942 | `shorthand cannot combine work and a summary even when both are listed` | A | 仅改 import |
| 074 | 956 | `pure deletion archives all messages, charges projected savings and guards only a stale threshold` | B | 保留为适配器契约 |
| 075 | 984 | `experimental correction preserves original and replaces only the tail pair` | B | 保留为适配器契约 |
| 076 | 999 | `disjoint summary merge preserves intervening checkpoint and links both originals` | B | 保留为适配器契约 |
| 077 | 1019 | `summary-only notice leaves the frozen prefix intact and invites one explicit merge` | B | 保留为适配器契约 |
| 078 | 1036 | `override explicitly permits a larger experimental rewrite in place` | B | 保留为适配器契约 |
| 079 | 1047 | `latest rejects experimental flags before writing` | B | 保留为适配器契约 |
| 080 | 1065 | `statusbar off clears once, leaves the panel and compaction active, and on redraws immediately` | B | 保留为适配器契约 |
| 081 | 1096 | `panel and statusbar persist independently across restart and session switches` | B | 保留为适配器契约 |
| 082 | 1121 | `PI_LIVE_COMPACT_STATUS defaults on and only an explicit override is saved` | B | 保留为适配器契约 |
| 083 | 1140 | `in-memory visibility changes do not create preferences or survive a restart` | B | 保留为适配器契约 |
| 084 | 1150 | `invalid saved UI values cannot override defaults or discard a valid freeze` | B | 保留为适配器契约 |
| 085 | 1163 | `Classic mode still cuts completed work with the status bar disabled` | B | 保留为适配器契约 |
| 086 | 1172 | `freeze survives restart, preserves projected cards and pauses all three layers` | B | 保留为适配器契约 |
| 087 | 1207 | `private flags and reads stay scoped to the child even with a parent file` | B | 保留为适配器契约 |
| 088 | 1238 | `standalone Penro wins through either tool or command, including late registration` | B | 保留为适配器契约 |
| 089 | 1255 | `group and archive find return a narrowing hint at twenty and paper-v1 errors above twenty` | B | 保留为适配器契约 |
| 090 | 1273 | `ordinary rewrites cannot skip over another authorized work group` | B | 保留为适配器契约 |
| 091 | 1282 | `threshold cancellation ignores an unprojected deletion and near-full length stops` | B | 保留为适配器契约 |
| 092 | 1296 | `fork fallback checks previousSessionFile and refuses an ambiguous reused ID` | B | 保留为适配器契约 |
| 093 | 1309 | `#168 recognizes Pi signatures and correctly bound replay without scanning arbitrary text or data` | A | 仅改 import |
| 094 | 1338 | `v0.3.2 ignores plain openai-completions reasoning field names in thinkingSignature while keeping encrypted/opaque signatures guarded` | B | 保留为适配器契约 |
| 095 | 1380 | `#168 a late guard or stop retains only the cut that Pi actually committed` | B | 保留为适配器契约 |
| 096 | 1406 | `#155 latest counts archive bodies once across aliases, pages, find and both recall tools` | B | 保留为适配器契约 |
| 097 | 1440 | `#155 an empty search or page leaves the ingress trial open and aliases settle it just once` | B | 保留为适配器契约 |
| 098 | 1453 | `#155 the latest source set saturates, while paper and experimental retain their baselines` | C | 保留。调用 `recordRecall` 并读 `stats.miss`、`policy.est.archiveMisses`，验证 256 条上限和各预设计数。 |
| 099 | 1479 | `#164 guarded pressure offloads only new output and leaves the signed prefix intact` | B | 保留为适配器契约 |
| 100 | 1499 | `#164 the full preview must fit on the same auto-compacting route with fresh usage` | B | 保留为适配器契约 |
| 101 | 1526 | `#164 guarded ingress respects presets, limits and successful top-level text requirements` | B | 保留为适配器契约 |
| 102 | 1542 | `#164 honors INGRESS_MIN_TOKENS` | B | 保留为适配器契约 |
| 103 | 1542 | `#164 honors APPEND_ONLY_GUARD` | B | 保留为适配器契约 |
| 104 | 1550 | `#161 disable survives reload, preserves archives and independently gates all three layers` | B | 保留为适配器契约 |
| 105 | 1593 | `#161 disable cancels a queued fold without changing its archive or resurrecting its grant` | B | 保留为适配器契约 |
| 106 | 1608 | `#168 a request-only signature revokes a grant, blocks L2 and clears on a fresh request` | B | 保留为适配器契约 |
| 107 | 1622 | `#161 disabled classic sessions skip L2 and memory-only controls end with the session` | B | 保留为适配器契约 |
| 108 | 1676 | `P0-1 a short length stop cannot cancel threshold compaction over system sections or tools` | B | 保留为适配器契约 |
| 109 | 1697 | `P0-C retained user, custom and toolResult images prevent phantom length cancellation` | B | 保留为适配器契约 |
| 110 | 1721 | `P0-C never cancels at either exact room limit, including the rounded 85% cutoff` | A | 仅改 import |
| 111 | 1729 | `P0-C small-window length stop respects Pi reserve after a model switch` | B | 保留为适配器契约 |
| 112 | 1759 | `P0-A a 9 MiB newest active group still protects the tail at 175949` | C | 保留。取 `policy.cfg` 与 `latest` 重算清单，检查 `grant` 对 9 MiB 尾组的保护。 |
| 113 | 1793 | `P0-B emergency relief cannot add 320-token blocks across an unarchivable gap` | C | 保留。预设 `postFoldUntil` 和 `exchangeTokens`，取 `policy.est` 核对跨障碍收益和空授权。 |
| 114 | 1815 | `P0-B emergency relief selects the profitable side after an oversized barrier` | C | 保留。设置折叠冷却与开销，读 `grant.bypass` 和障碍右侧的授权。 |
| 115 | 1825 | `P0-A / P0-B emergency relaxation keeps active recency across an interior barrier` | C | 保留。用 `policy.cfg` 与 `latest` 重算活跃清单，比对 `grant` 的尾部边界。 |
| 116 | 1845 | `P0-B at 172800 the 1840-token offer before a barrier cannot stop relaxation at B` | C | 保留。直接设 `exchangeTokens` 为 1700，检查 `grant` 的 5520 收益及受保护尾组。 |
| 117 | 1861 | `P1 at 172800 eight 300-token bash pairs split by successful finds cannot stop active relaxation` | C | 保留。依赖 `policy.est` 与 `grant`，核对分隔片段零收益和 4600 授权。 |
| 118 | 1920 | `P0-B equal two-archive covers choose 1960 relief over 1931 at a 1956 minimum` | C | 保留。取 `policy.est` 与 `grant.blocks`，验证双归档选择收益 1960 的划分。 |
| 119 | 1973 | `P0-B1 equal entry costs retain the suffix with a smaller directory, active=false` | C | 保留。通过 `assertCompletedNotice` 拦截 `policy.decide`，核对保护边界和目录成本较低的后缀。 |
| 120 | 1992 | `P0-B2 trailing prefix fits 799 tokens, active=false` | C | 保留。拦截 `policy.decide` 取得 `minimumRelief`，核对紧预算下的前缀。 |
| 121 | 1992 | `P0-B2 trailing prefix fits 800 tokens, active=false` | C | 保留。拦截 `policy.decide` 取得 `minimumRelief`，核对紧预算下的前缀。 |
| 122 | 2006 | `P0-B retain the 778-token A..B / C partition at 3456 required relief` | C | 保留。通过 `assertTightNotice` 监听 `policy.decide`，核对 778 token 的分区及尾部保护。 |
| 123 | 2019 | `P0-B equal-title singleton fits 799 tokens, active=false` | C | 保留。通过 `assertTightNotice` 检查 `policy.decide` 入参和 `grant`，验证同题名单组裁切。 |
| 124 | 2019 | `P0-B equal-title singleton fits 800 tokens, active=false` | C | 保留。通过 `assertTightNotice` 检查 `policy.decide` 入参和 `grant`，验证同题名单组裁切。 |
| 125 | 1973 | `P0-B1 equal entry costs retain the suffix with a smaller directory, active=true` | C | 保留。通过 `assertCompletedNotice` 拦截 `policy.decide`，核对保护边界和目录成本较低的后缀。 |
| 126 | 1992 | `P0-B2 trailing prefix fits 799 tokens, active=true` | C | 保留。拦截 `policy.decide` 取得 `minimumRelief`，核对紧预算下的前缀。 |
| 127 | 1992 | `P0-B2 trailing prefix fits 800 tokens, active=true` | C | 保留。拦截 `policy.decide` 取得 `minimumRelief`，核对紧预算下的前缀。 |
| 128 | 2006 | `P0-B retain the 778-token A..B / C partition before relaxing the active tail` | C | 保留。通过 `assertTightNotice` 监听 `policy.decide`，核对 778 token 的分区及尾部保护。 |
| 129 | 2019 | `P0-B equal-title singleton fits 799 tokens, active=true` | C | 保留。通过 `assertTightNotice` 检查 `policy.decide` 入参和 `grant`，验证同题名单组裁切。 |
| 130 | 2019 | `P0-B equal-title singleton fits 800 tokens, active=true` | C | 保留。通过 `assertTightNotice` 检查 `policy.decide` 入参和 `grant`，验证同题名单组裁切。 |
| 131 | 2031 | `P0-B 97 groups retain A / B..C with 94 tiny groups before the costly C cue` | C | 保留。拦截 `policy.decide`，检查 97 组时的活跃尾部和分区。 |
| 132 | 2046 | `P0-B2 a standalone interior can win but cannot skip either neighbor when joining turns` | C | 保留。设置折叠后开销，读取 `grant.relief` 和 `blocks`，比较独立与跨轮覆盖。 |
| 133 | 2070 | `P0-B 25-group interior plus summaries preserves the active tail, cached=true` | C | 保留。监听 `policy.decide`，用 `policy.cfg.planUrgentWork` 控制缓存路径，核对摘要授权与尾部。 |
| 134 | 2092 | `P0-B 25-group standalone interior clears a 410-token minimum, cached=true` | C | 保留。监听 `policy.decide` 的 410 门槛，用 `cfg.planUrgentWork` 区分缓存路径，核对 419 收益。 |
| 135 | 2070 | `P0-B 25-group interior plus summaries preserves the active tail, cached=false` | C | 保留。监听 `policy.decide`，用 `policy.cfg.planUrgentWork` 控制缓存路径，核对摘要授权与尾部。 |
| 136 | 2092 | `P0-B 25-group standalone interior clears a 410-token minimum, cached=false` | C | 保留。监听 `policy.decide` 的 410 门槛，用 `cfg.planUrgentWork` 区分缓存路径，核对 419 收益。 |
| 137 | 2109 | `single archive trims both tiny edges at 96 groups and just beyond the exact bound` | C | 保留。由 `postFoldSession` 预设开销，读 `grant` 核对 96 和 97 组两端的裁切。 |
| 138 | 2139 | `P0-B3 profitable interior split across 6 groups, active=false` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 139 | 2139 | `P0-B3 profitable interior split across 6 groups, active=true` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 140 | 2139 | `P0-B3 profitable interior split across 96 groups, active=false` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 141 | 2139 | `P0-B3 profitable interior split across 96 groups, active=true` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 142 | 2139 | `P0-B3 profitable interior split across 97 groups, active=false` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 143 | 2139 | `P0-B3 profitable interior split across 97 groups, active=true` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 144 | 2139 | `P0-B3 profitable interior split across 200 groups, active=false` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 145 | 2139 | `P0-B3 profitable interior split across 200 groups, active=true` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 146 | 2139 | `P0-B3 profitable interior split across 500 groups, active=false` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 147 | 2139 | `P0-B3 profitable interior split across 500 groups, active=true` | C | 保留。拦截 `policy.decide` 并检查 `grant.blocks`，保留分区、8 MiB 上限和适用的耗时断言。 |
| 148 | 2170 | `P1 emergency expansion prices an unchanged completed run once across 101 offers` | C | 保留。替换 `policy.cfg.planUrgentWork` 与 `policy.est.expectedSummaryOut`，保留 101 次报价、2 次定价及耗时限制。 |
| 149 | 2191 | `P1 growing work and mixed summary offers match fresh planning at every protected boundary` | C | 保留。覆盖 `policy.cfg.planUrgentWork` 取出 `memo`，逐轮对照无缓存结果。 |
| 150 | 2208 | `cached interior windows respect a shorter offer and subsequent expansion` | C | 保留。取 `policy.est`、`tier` 并构造 `memo.runs` 和 `views`，对照窗口缩放结果。 |
| 151 | 2220 | `single archive prices all 4656 distinct intervals through 96 groups` | A | 仅改 import |
| 152 | 2239 | `P1 plan 96 adjacent log groups in one archive` | C | 保留。读取 `policy.est` 和 `grant.ranges`、`spans`，核验单归档收益与耗时限制。 |
| 153 | 2266 | `P1 two-archive log planning has no cliff between 96 and 97 groups` | C | 保留。用 `policy.est` 和 `grant` 对照 96、97 组的双归档，保留耗时上限及比率。 |
| 154 | 2302 | `P0-B trim a leading CJK cue to fit 2516 relief in the notice at a 2456 minimum` | C | 保留。设定两次会话开销，比较 `grant` 和 `earlier.grant`，核验前置回合变化后的裁切。 |
| 155 | 2334 | `P0-B trim a leading archive group to fit 5516 relief in eight blocks at a 5356 minimum` | C | 保留。设置 `exchangeTokens` 为 5100，核对 `grant` 的八块授权和 5516 收益。 |
| 156 | 2334 | `P0-B trim a leading archive group to fit 5516 relief in eight blocks at a 5356 minimum beside a 9 MiB summary barrier` | C | 保留。设置 `exchangeTokens` 为 5100，核对 `grant` 的八块授权和 5516 收益。 |
| 157 | 2357 | `P0-B an exact 8 MiB singleton splits equal-length partitions by executable relief` | C | 保留。从 `policy.est` 及 `grant` 比较 8 MiB 分隔两侧的可执行收益。 |
| 158 | 2371 | `P0-B partition scoring cannot add savings across a skipped group` | C | 保留。比较 `policy.est` 下的报价与 `grant.blocks`，检查分区未跳组。 |
| 159 | 2389 | `P0-B the 800-token notice keeps six consecutive CJK blocks and the profitable last block` | C | 保留。用 `policy.est` 估价，读 `grant.spans` 核对 800 token 内的连续授权。 |
| 160 | 2414 | `P0-B the eight-block grant trades one work block for an adjacent summary pair` | C | 保留。读取 `grant.ranges` 及决策中工作和摘要的授权，核对八块的替换选择。 |
| 161 | 2414 | `P0-B the eight-block grant trades one work block for one summary beside a 9 MiB barrier` | C | 保留。读取 `grant.ranges` 及决策中工作和摘要的授权，核对八块的替换选择。 |
| 162 | 2446 | `P0-B the best seven work blocks for a mixed notice can lie outside the best eight` | C | 保留。用 `policy.est` 单独报价，对比 `grant.decision` 的混合授权集合。 |
| 163 | 2466 | `P1 a suppressed 920-token emergency leaves the next step free to offer 5520 tokens` | C | 保留。检查 `policy.lastUrgentHeadroom` 与 `steps`，验证被抑制的邀请在下一步恢复。 |
| 164 | 2484 | `P1 a duplicate protected ID leaves unrelated completed work executable` | C | 保留。读 `grant.decision` 和 `relief`，验证重复 ID 只阻止受保护的工作。 |
| 165 | 2496 | `P0-B stop relaxing when one more work group and grantable summaries suffice together` | C | 保留。读 `grant` 的两类授权和总收益，验证及时停止放宽活跃边界。 |
| 166 | 2510 | `P0-B summaries smaller than their minimum checkpoint grant no urgent relief` | C | 保留。依赖 `policy.est` 与 `notice`，核验小摘要零收益且无邀请。 |
| 167 | 2520 | `P0-B at 172800 separated summaries offer only 1320 and cannot displace 2208 active tokens` | C | 保留。从 `tier`、`policy.est` 和 `grant` 比较摘要 1320 与活跃工作 2208 的收益。 |
| 168 | 2540 | `P1-D 24 unprofitable 300-token turns cannot suppress urgent active relief at 175949` | C | 保留。以 `policy.cfg`、`latest` 重算候选，读取 `grant` 核验 24 轮低收益工作无授权。 |
| 169 | 2567 | `P1-D 24 adjacent 300-token groups still pay for one completed checkpoint` | C | 保留。将 `notice` 生成的内部 `grant` 传给 `planFold`，核对 24 组合为一份。 |
| 170 | 2583 | `P0-1 / P1-6 a 9 MiB completed group cannot crowd out 104000 active tokens at 175949` | C | 保留。替换 `log` 并取 `policy.cfg`、`latest`，核验排除日志与候选。 |
| 171 | 2606 | `P0-1 urgent folds cannot recycle their own exchanges or promote the last real work` | B | 保留为适配器契约 |
| 172 | 2631 | `P0-1 post-fold relief includes the prior maintenance exchange and actual new call` | B | 保留为适配器契约 |
| 173 | 2655 | `P0-1 an expanded final maintenance receipt cannot turn an urgent bypass into a net loss` | B | 保留为适配器契约 |
| 174 | 2669 | `P0-1 an experimental append cannot claim the retained summary as urgent relief` | C | 保留。写 `postFoldUntil` 并调用 `queue`，核验追加纠错的收益计算。 |
| 175 | 2680 | `P0-2 repeated successful find calls respect urgent ignore pacing` | B | 保留为适配器契约 |
| 176 | 2696 | `P0-2 a search keeps one silent opportunity to fold the original work` | B | 保留为适配器契约 |
| 177 | 2709 | `P0-2 the silent search grant expires at turn_end without waiting for another context callback` | C | 保留。逐步调用 `observe` 并读 `grant`、`ignoreStreak`，检查静默授权过期。 |
| 178 | 2724 | `P0-3 a later done decision protects the full active tail after emergency unlock` | C | 保留。连续调用同一 `PolicyController.decide`，依赖跨步状态，核对紧急转 done 时恢复完整保护。 |
| 179 | 2747 | `P0-3 a duplicate last ra0 cannot move the protected boundary past stale urgent ra1` | C | 保留。连续调用 `PolicyController.decide` 沿用实例状态，检查重复 ID 和过期授权不能越界。 |
| 180 | 2767 | `P1 duplicate active tail retains scoped work after a rejected solo fold` | C | 保留。通过 `observe` 读取 `grant.retry`、`protectedCount` 和 `protectedTailStartId`，核验授权范围。 |
| 181 | 2767 | `P1 duplicate active tail retains scoped work after a successful solo find` | C | 保留。通过 `observe` 读取 `grant.retry`、`protectedCount` 和 `protectedTailStartId`，核验授权范围。 |
| 182 | 2795 | `P0-3 a duplicate source ID in the protected tail vetoes earlier work with the same ID` | C | 保留。直接调用 `policy.decide` 并取 `latest`、`tier`，核对重复来源无授权。 |
| 183 | 2805 | `P1 rdone cannot delete a result whose source is also the protected rtail` | C | 保留。取 `policy.cfg` 构造禁用 `planUrgentWork` 的控制器，对照两条路径的共享来源保护。 |
| 184 | 2834 | `P1 user, incomplete and unauthorized groups also protect shared result sources` | C | 保留。从 `pressureSession` 获取控制器的 `tier` 传入 `makeGrant`，核验共享来源保护。 |
| 185 | 2852 | `P0-4 refreshed usage replays the same retry and never charges another step` | C | 保留。检查 `grant` 引用相等、`strikes`、`est.stageCalls`、`intervalSteps` 和 `rentDone`，验证刷新不重复计费。 |
| 186 | 2883 | `P0-4 late L2 confirmation cannot reissue an already consumed retry in the same step` | C | 保留。调用 `onLocalPrune` 并检查 `grant`、`est.stageCalls`，核对迟到确认不重发重试。 |
| 187 | 2897 | `P1-5 pre-execute schema errors count as rejections for fold and replace, once each` | C | 保留。检查 `strikes`、`ignoreStreak`、`paused` 和 `grant.retry`，核对两次拒绝与跨轮冷却。 |
| 188 | 2917 | `P1-5 a real concurrent L2 cut narrows the retry to unchanged work` | B | 保留为适配器契约 |
| 189 | 2939 | `P1-5 an empty fingerprint intersection suppresses a fresh urgent invitation` | C | 保留。用 `onLocalPrune` 触发指纹变化，检查 `grant` 清空且无新邀请。 |
| 190 | 2950 | `P1-5 revision-only restrictions survive a rejected offer and pressure refresh` | B | 保留为适配器契约 |
| 191 | 2972 | `P1-6 price the real minimum checkpoint, including directory and ingress links` | A | 仅改 import |
| 192 | 2995 | `P1-6 rebalance both archive boundaries to cover A, B..C, D..E` | A | 仅改 import |
| 193 | 3015 | `P1-6 an unprofitable isolated middle chunk cannot leave two apparently adjacent grants` | A | 仅改 import |
| 194 | 3025 | `P1-6 separate runs cannot hide an unprofitable work group between authorized blocks` | A | 仅改 import |
| 195 | 3034 | `P1-6 equal relief across 97 groups favors the cheaper two-archive notice` | A | 仅改 import |
| 196 | 3046 | `P1-6 a long run stops at an unprofitable archive and only offers a contiguous prefix` | A | 仅改 import |
| 197 | 3057 | `P1-6 split UTF-8 archive payloads at group boundaries and store every authorized ID` | B | 保留为适配器契约 |
| 198 | 3083 | `P1-6 reject crossing adjacent archive blocks and diagnose an individually oversize group` | A | 仅改 import |
| 199 | 3111 | `P1-7 revision IDs are singletons, within both budgets, while economic merges stay contiguous` | A | 仅改 import |
| 200 | 3132 | `P1-8 transfer savings and archive links only to the same pool's retained checkpoint` | A | 仅改 import |
| 201 | 3150 | `P1-8 two independent merges keep separate links, ambiguous recipients are rejected` | A | 仅改 import |
| 202 | 3166 | `P1-9 L2 prices Pi shell, summary, custom, system and unknown suffixes` | B | 保留为适配器契约 |
| 203 | 3195 | `P1-9 retained images count once in the rewrite, including images on the first card` | B | 保留为适配器契约 |

## test/penro-policy.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 204 | 23 | `tariff priority, provider namespaces and cliff` | A | 仅改 import |
| 205 | 35 | `cache-equivalent accounting and strict measured ingress inequalities` | A | 仅改 import |
| 206 | 48 | `latest estimators bound tau and separate mixed from pure folds` | C | 保留。实例化 `SessionEstimators`，依赖 `observe*` 更新时序，核验 `getTau`、`getOffloadPrior` 上限及 `expectedFoldOut`。 |
| 207 | 74 | `cliff and urgent decisions keep the active user out of authorized work` | C | 保留。构造 `PolicyController` 并注入 `rentCost`，依赖连续 `decide` 核验模式和授权。 |
| 208 | 86 | `Flash uses Penro lightModel without a second threshold` | A | 仅改 import |
| 209 | 100 | `ski rental accumulates exactly until done, active and summary decisions fire` | C | 保留。通过 `p[key]` 读 `rentDone`、`rentActive` 和 `rentSummary`，核验逐步累积和到期归零。 |
| 210 | 123 | `boundary diagnostics distinguish skipped summaries from protected work (#116)` | A | 仅改 import |
| 211 | 133 | `a surface delta moves the step baseline without observing a synthetic step` | C | 保留。读取 `est.prevLatest` 与 `est.deltas`，检查基线增减、归零和重置不引入额外步骤。 |
| 212 | 149 | `#156 latest ages only excess tau and miss weight once per quiet working turn` | C | 保留。写 `est.doneCompactions` 并读 `baseTau`、`archiveMisses`，核验不同预设的安静回合衰减。 |

## test/penro-v120.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 213 | 16 | `preset priority, aliases, model transitions, immutable paper settings and invalidation` | C | 保留。写 `grant` 和 `settings.foldConservatism`，读 `policy.settings`、`pending`、`stats`，核对预设切换后的失效与保留。 |
| 214 | 44 | `Pi reserve follows provider/model then global then 16384, including explicit zero` | C | 保留。直接读 `policy.cfg.usableWindow`，验证预留量优先级和可用窗口。 |
| 215 | 55 | `experimental misses decay, quiet turns restore tau and compaction intervals set carry` | C | 保留。保留 `policy.est` 引用，跨轮检查 `archiveMisses`、`getReuseTau` 和 `getCarrySteps` 的变化。 |
| 216 | 75 | `delayed offload rereads transfer a trial once within the experimental 256-entry window` | C | 保留。读 `pending`、`resolved` 的大小和淘汰键及 `getOffloadPrior`，核验 256 条窗口与单次记账。 |
| 217 | 93 | `phantom length requires short output, short thinking and projected headroom` | A | 仅改 import |
| 218 | 105 | `Windows drive, UNC and relative reads survive literal shell parsing and POSIX escapes` | A | 仅改 import |
| 219 | 122 | `only successful read operands teach reuse, including a private Shadow body` | C | 保留。读 `lastRead` 的归一化路径、步号和 `stats`，验证只有成功读取才计入复用。 |
| 220 | 148 | `readable transcript preserves whitespace, duplicate JSON keys, large numbers and Unicode` | A | 仅改 import |

## test/plan.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 221 | 50 | `keeps the last three tool rounds raw` | A | 仅改 import |
| 222 | 57 | `skips a result under 1000 tokens instead of borrowing later rounds` | A | 仅改 import |
| 223 | 63 | `a long read is cut inside its own round` | A | 仅改 import |
| 224 | 76 | `cuts every eligible long result in a mixed tool round` | A | 仅改 import |
| 225 | 90 | `does not cut left of the newest card` | A | 仅改 import |
| 226 | 104 | `a 32000-token result becomes a pointer and a failed result stays whole` | A | 仅改 import |
| 227 | 123 | `preserves image blocks when a mixed tool result is cut` | A | 仅改 import |
| 228 | 152 | `can protect the current user span when explicitly requested` | A | 仅改 import |
| 229 | 166 | `cuts old rounds inside a single long user task while keeping the latest three` | A | 仅改 import |
| 230 | 174 | `does not cut before the 48000 urgent line` | A | 仅改 import |
| 231 | 181 | `stops small cuts at 650000` | A | 仅改 import |
| 232 | 186 | `does not cut after compaction when the projection has no user boundary` | A | 仅改 import |
| 233 | 191 | `does not cut the split suffix until a user appears after compaction` | A | 仅改 import |
| 234 | 201 | `resolves a configurable start line without changing the default constants` | A | 仅改 import |
| 235 | 209 | `identical replay is idempotent and a different body is not cut` | B | 保留为适配器契约 |
| 236 | 222 | `matches the exact checkpoint header in old strings and new text blocks` | A | 仅改 import |
| 237 | 230 | `keeps ASCII estimates and weights Han, Kana, and Hangul` | A | 仅改 import |
| 238 | 237 | `applies keep rounds, retention budget and shorter-card guard` | A | 仅改 import |
| 239 | 248 | `detects tool failure boundaries and preserves all allowed diagnostic lines on opt-in` | A | 仅改 import |
| 240 | 270 | `uses backup-aware recovery text and distinguishes a historical read` | A | 仅改 import |
| 241 | 281 | `parses a window percentage while preserving absolute and automatic thresholds` | A | 仅改 import |
| 242 | 290 | `requires an estimated benefit of at least 200 tokens` | A | 仅改 import |
| 243 | 303 | `a normal read card does not extract source code as error messages` | A | 仅改 import |
| 244 | 311 | `card slicing never splits UTF-16 surrogate pairs` | A | 仅改 import |
| 245 | 332 | `backup requirement fails closed for persisted sessions by default` | B | 保留为适配器契约 |
| 246 | 346 | `estimateTokens matches Unicode CJK regex across BMP and astral edge cases` | A | 仅改 import |
| 247 | 360 | `adaptive guard protects the active user span below window pressure and relaxes under pressure` | B | 保留为适配器契约 |

## test/recall.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 248 | 15 | `recall slices 1-based line ranges and limits original text to 20000 characters` | B | 保留为适配器契约 |
| 249 | 27 | `pattern search and exact recall cannot cross sessions` | B | 保留为适配器契约 |
| 250 | 42 | `pattern search times out on catastrophic regex backtracking` | B | 保留为适配器契约 |
| 251 | 50 | `recall validates content and skips corrupt records, symlinks and absent directories` | B | 保留为适配器契约 |
| 252 | 64 | `recall reads v2 and skips a raw output larger than 8 MiB` | B | 保留为适配器契约 |
| 253 | 78 | `the active and rotated logs remain bounded and private` | B | 保留为适配器契约 |
| 254 | 93 | `a long JSON line pages losslessly, including a split surrogate pair` | B | 保留为适配器契约 |
| 255 | 110 | `pattern search returns bounded 1-based matchLines, surrogate-safe previews, multiline regex hits, and enforces scan budget` | B | 保留为适配器契约 |

## test/shadow.test.mjs

| 编号 | 行号 | 测试名 | 类别 | 迁移决定与依据 |
|---:|---:|---|:---:|---|
| 256 | 21 | `uses collision-safe target keys and preserves changed-body protection` | B | 保留为适配器契约 |
| 257 | 37 | `shadow write failures do not block a cut` | B | 保留为适配器契约 |
| 258 | 44 | `a corrupt existing record keeps same-target protection fail-closed` | B | 保留为适配器契约 |
| 259 | 52 | `stores original bytes and metadata privately and reads legacy records` | B | 保留为适配器契约 |
| 260 | 74 | `evicts the oldest other session across both versions and keeps both current directories` | B | 保留为适配器契约 |
| 261 | 96 | `a writer killed after fsync and before rename publishes no partial body and can retry` | B | 保留为适配器契约 |
| 262 | 117 | `a writer in another process cannot evict an active session` | B | 保留为适配器契约 |
| 263 | 148 | `a failed rename cleans temporary artifacts` | B | 保留为适配器契约 |
| 264 | 165 | `falls back to exclusive direct write when linkSync reports a linkless filesystem` | B | 保留为适配器契约 |
| 265 | 190 | `pruneShadow caches unchanged sibling sessions and still evicts when growth crosses limit` | B | 保留为适配器契约 |
