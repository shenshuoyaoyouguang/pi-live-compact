# 重构执行台账（refactor-status）

> 由执行者（Codex）每完成一个任务更新一次；人工审核只看本文件 + `git log`。**不要**去勾选或修改 `docs/refactor-plan.md` 正文。

## 基线锁定（只读，不得改动）

| 项 | 值 |
|---|---|
| 仓库 / 分支 / 基线 commit | `pi-live-compact` / `main` / `746de0b`（v0.3.4） |
| 方案文件 | `docs/refactor-plan.md` v2.1（1048 行） |
| 方案 SHA-256 | `db0c777a8401af93338935980c3363630ba5f907788bb7c5f36dd18b46c1e5a9` |
| 运行时 | Node v22.23.2（`node:sqlite` 首次加载有 ExperimentalWarning，Node ≥22.13 免 flag） |
| 测试基线 | `npm test` → 265 pass（迁移/新增后总数只增不减；低于 265 打回） |
| 当前阶段 / 分支 | P0 未开始 / 待建 `refactor/p0` |
| 最后更新 | （任务完成时填 `YYYY-MM-DD 任务编号`） |

## 执行规则速查

按 `docs/refactor-prompts.md` 的任务顺序逐个执行；每个任务：读提示词 → 复述 5 行 → 改代码 → 跑验收 → 更新本表并 commit。方案冲突 → 写「偏差申请」并停，不要自行决定。

## P0 行为固化（无运行时改动）

| 任务 | 方案条目 | 内容 | 状态 | commit | 验收摘要 | 偏差 |
|---|---|---|---|---|---|---|
| P0-1 | §5.1-2 | golden transcripts：8 主场景 + 2 现状基线夹具 + 离线回放器 | done | `fb99943` | golden 10/10；`npm test` 275 pass（Node v22.23.4） | - |
| P0-2 | §5.1-3 | 行为契约冻结文档 `docs/behavior-contract.md` | done | `92c5285` | §4.7 与 §8 六项逐条核对，24 种日志事件；`npm test` 275 pass（含 golden 10/10，Node v24.24.0） | §4.7 预览按现有末行记录，已获批准 |
| P0-3 | §5.1-4 | 265 测试可迁移性盘点 `docs/test-migration-inventory.md` | done | `023f30b` | A 56 + B 122 + C 87 = 265，逐项对照测试名与行号，C 全部保留；`npm test` 275 pass（含 golden 10/10，Node v24.24.0） | - |
| P0-4 | §5.1-5 | 基准基线记录 `docs/refactor-baseline.md` + replay 统计 | done | `5870031` | 29 份历史资料；`node test/replay-stats.mjs` 10/10，已计 54,061 token，L2 提议/推迟/确认 1/1/0，L3 确认 1；`npm test` 275 pass（Node v24.24.0） | - |
| P0-5 | §5.1-1 | 真实宿主 CI 门禁加固（固定版本矩阵、缓存、golden、pack dry-run） | done | `da258f2`、`8f92cf3` | 本地及两平台 Node 24 均 275 pass、golden 10/10、Pi 1.5.2/1.7.0/1.11.0/1.12.0 通过，Ubuntu 的 Billion 通过，CI pack 29 文件 | 经批准固定回放路径计费长度，仅保留 Ubuntu/Windows Node 24 |

## P1 抽核心、换装配（行为零变化）

| 任务 | 方案条目 | 内容 | 状态 | commit | 验收摘要 | 偏差 |
|---|---|---|---|---|---|---|
| P1-1 | §5.2-1 | `src/{core,adapters,app}` 骨架 + `core/protocol.js` + `core/ports/*` + `test/boundaries.test.mjs` | done | `1ecc255` | 边界 2/2、19 种事件、3 类工厂与三项 LIMITS 校验通过；`npm test` 277 pass（Node v24.24.0） | 已批准按源码区分单条读回、累计扫描与单条硬上限 |
| P1-2a | §5.2-2 | `plan.mjs` → `core/model/tokens.js`、`core/planner/cards.js`、`core/planner/l2.js`；`extension.js` messageTokens/batchCost → `core/model/message-tokens.js`；env → `app/config.js` | done | `ae779bf` | 独立目录边界 2/2、`npm test` 284 pass；差分 1,331 组 Unicode、72 组卡片、288 组 L2 一致 | 已批准按实际来源提取预报价、补注入类型并提前放入消息共用定义 |
| P1-2b | §5.2-2 | 归档/估算/消息/清单：`penro-ids`、`penro-structure-view`、`penro-read-targets`、`penro-directory`、`penro-estimators`、`penro-route`、`penro-fold` 清单纯函数、`extension.js` `itemsFromProjection` | done | `14d49f8` | 归档/清单 10/10、边界 2/2、`npm test` 294 pass；已核对 19 个估算字段和文件收集结果 | 已批准按实际来源搬移守卫与清单，提前提供两项估算依赖并返回文件集合 |
| P1-2c | §5.2-2 | 策略域：`penro-policy`、`penro-presets`、`penro-rates`、`penro-fold` 其余纯函数 → `core/policy/{decide,pricing,fold-plan,notice}.js`；`resolvePreset` env 上移 `app/config.js` | done | `bae9ae8` | `decide` 387 行逐行一致；策略/折叠新增 7/7、边界 2/2、独立目录 `npm test` 301 pass | - |
| P1-2d | §5.2-2 | 规划/守卫/召回纯渲染：`penro-ingress` → `core/planner/l1.js`；`pi-compaction` → `core/planner/compact-guard.js`；`recall.mjs` 纯渲染 → `core/archive/readable.js` | done | `064a883` | L1/守卫/召回新增 8/8、边界 2/2、`npm test` 309 pass，预览与既有 golden 一致 | 已批准按实际来源提取取消条件，召回纯渲染与读盘分离，预览沿用末行 |
| P1-3 | §5.2-3 | `PenroSessionController` → `SessionSnapshot` + `core/policy/reducer.js`（§4.3 全字段、§4.3.2 事件表） | done | `8862686` | 快照 54 组、会话 3 预设 225 事件对照一致，事件表 20 行覆盖；边界 2/2、reducer 23/23、`npm test` 332 pass | 已批准按原输入、清理与编辑结算时序处理，见偏差申请 |
| P1-4a | §5.2-4 | `StorePort` v3 包装（`adapters/store/v3.js`、`prefs.js`、`adapters/trace/jsonl.js`、`test/support/memory-store.js`） | done | `b06c885` | 边界 2/2、存储对照 7/7、召回及 onRead 对照 112 组、`npm test` 339 pass；未实现 v4 | 已批准同步 StorePort 类型、提前搬 v3/v2 查询并注入渲染 |
| P1-4b | §5.2-4 | Pi 适配器与装配拆分（`adapters/pi/*`、`app/{engine,compose,runtime,config}.js`、`src/index.js`、`package.json` 入口）+ `ENGINE=core\|legacy` 默认 legacy | todo | - | - | - |
| P1-5 | §5.2-5 | 差分测试（snapshot 全字段/StoreOp/HostEffect/stats）+ 属性测试 + 265 迁移测试（core 与 legacy 双跑） | todo | - | - | - |
| P1-6 | §5.2-6 | 默认 `ENGINE=core` + P1 阶段验收收尾（旧文件仍保留） | todo | - | - | - |

## P2 换底层、修账（行为变更仅限 §5.5 B-1..B-6）

| 任务 | 方案条目 | 内容 | 状态 | commit | 验收摘要 | 偏差 |
|---|---|---|---|---|---|---|
| P2-1 | §5.3-1 | BudgetLedger：聚合校准、`price()` 上下界、保守门、batchCost lower/upper；B-1/B-2 先 `POLICY_SHADOW=1` 影子 | todo | - | - | - |
| P2-2a | §5.3-2 | 存储 v4：`v4.js` + `sqlite-index.js`（SQLite/WAL/FTS5 trigram、CAS blob、流式 4 MiB 读、64 MiB 上限、配额、session_refs、GC、原子写/fsync/自检） | todo | - | - | - |
| P2-2b | §5.3-2 | `v3-read.js` 双读与冲突规则 + `search.js`（FTS 候选预筛 + matcher 复核）+ `STORE=auto\|v3\|v4`（auto 验收前解析 v3.js） | todo | - | - | - |
| P2-3 | §5.3-3 | `decide()` 拆为 ≤100 行纯函数流水线，`policyNext` 逐字段差分等价 | todo | - | - | - |
| P2-4 | §5.3-4 | Effect 账本落地：`l2_cut`/`l3_fold`、`mismatch` 直拉黑、L3 commit 四类失败、`excluded/missed`、`targetsFromProjection`/`syncRefs` | todo | - | - | - |
| P2-5 | §5.3-5 | 消除孤儿备份：`planCuts` 先过 `renderCut` 再 `putMany` | todo | - | - | - |
| P2-6 | §5.3-6 | B-4 `isPersisted` 保守化（缺省按内存会话）+ `persist_probe_missing` 夹具 | todo | - | - | - |
| P2-7 | §5.3-7 | B-6 `unsupported` 降级 + 每回合重探 + `contract-warn` 徽标 + `unsupported_recover` 夹具 | todo | - | - | - |
| P2-8 | §5.3-8/9 | B-1..B-6 用例、影子对比 ≥10 次后翻 B-1/B-2 默认、`STORE=auto` 切 v4、基准/性能验收 | todo | - | - | - |

## P3 可观测 + 仿真门禁（可延后独立发版）

| 任务 | 方案条目 | 内容 | 状态 | commit | 验收摘要 | 偏差 |
|---|---|---|---|---|---|---|
| P3-1 | §5.4-1 | `/live-compact why [N]` + 内存环形 trace + 状态徽标 | todo | - | - | - |
| P3-2 | §5.4-2 | 错误四分类 + UI 提示一次 + `events.jsonl` 新字段 | todo | - | - | - |
| P3-3 | §5.4-3 | 离线仿真门禁 `test/simulate.mjs` + CI artifact + 阈值失败 | todo | - | - | - |
| P3-4 | §5.4-4/5 | 影子模式展示接入 + README/CHANGELOG 更新 + P3 验收收尾 | todo | - | - | - |

## 阶段验收记录

| 阶段 | 验收项（摘自方案 §5 验收） | 状态 | 证据（命令/输出摘要/CI run） |
|---|---|---|---|
| P0 | golden 离线重放与现网一致；契约文档逐条核对；CI 门禁、`npm pack --dry-run` 绿 | done | 离线 golden 10/10、契约逐条核对；[CI 52182383095](https://github.com/shenshuoyaoyouguang/pi-live-compact/actions/runs/52182383095) Ubuntu/Windows Node 24 两组全绿，含 Ubuntu Billion、离线 Pi 矩阵及 pack 29 文件 |
| P1 | 265 迁移 + 差分 + 属性 + 边界测试全绿；golden 差分 0；无新增依赖；pack 清单符合预期 | todo | - |
| P2 | 存储 v4 全部集成/崩溃/并发/双读通过；decide 差分 0；B-1..B-6 单独断言；基准 ≥98%；auto 翻转 | todo | - |
| P3 | `/why` 覆盖任意 skip；仿真门禁连续 10 次全绿且耗时 p95 ≤ 基线 +10%；影子数据接入报告 | todo | - |

## 偏差申请（方案与源码/实测冲突时填写，然后停止等待人工确认）

> 格式：`[任务编号] 日期 | 方案章节/行号 | 冲突点（源码文件:行号 + 事实） | 建议处理 | 人工结论`
>
> 例：`[P1-2a] 2026-12-28 | §4.11 plan.mjs:333 | 实际 env 名为 X，文档写 Y | 按源码 X 实现，请确认 | 待确认`

- [P0-2] 2026-12-28 | §4.7 `docs/refactor-plan.md:709` | 方案称 `[Live Compact ingress preview: …]` 为「首行文案」。`src/penro-ingress.js:133-136,154-155` 按正文、`[shadow:ingress:<id>]`、预览提示的顺序返回。`test/fixtures/golden/l1-archive/returns.json:8` 中提示位于第 5 行（末行）。 | 建议 P0-2 按现有末行位置和原文冻结契约，保留正文与两个标记的顺序，方案、源码和夹具均不改。 | 2026-12-28 用户确认「批准，按现有末行位置记录」

- [P0-5] 2026-12-28 | §5.1 `docs/refactor-plan.md:828-829,835-836` | [CI 52181800973](https://github.com/shenshuoyaoyouguang/pi-live-compact/actions/runs/52181800973) Ubuntu Node 22/24 的 `l2-small-cut`、`l2-cache-rewrite` 均未通过 `test/golden.test.mjs:19`。`test/support/golden-host.mjs:51-60,87,101,169,175` 在运行后才替换临时目录前缀，`src/shadow.mjs:333-336,439-440` 生成绝对路径，`src/plan.mjs:218,229-232` 将转义后的路径写进卡片并计费，`src/extension.js:81-91` 汇总重写成本。Ubuntu 使用 `/`，每卡 333、净省 3334；`test/fixtures/golden/l2-small-cut/returns.json:13,25,47-49,63,77` 与 `test/fixtures/golden/l2-cache-rewrite/returns.json:20-22` 冻结 Windows 路径与每卡 344、净省 3312。 | 建议特批 P0-5 仅额外修改 `test/support/golden-host.mjs`，在回放前固定隔离备份路径的转义后计费长度，校验平台原生路径后仅统一临时路径分隔符，保持 token 实测值、断言、夹具、旧源码和方案不变，重跑本地及五轴 CI。 | 2026-12-28 用户确认「批准，仅修复回放器的临时路径处理」。按下条指示调整 CI 验收范围。

- [P0-5] 2026-12-28 | §5.1 `docs/refactor-plan.md:828,835` | 原 `.github/workflows/ci.yml:15-25,32-34` 为 Ubuntu/Windows × Node 22/24 和 macOS Intel × Node 22，Billion 仅非 Windows Node 22。 | 按用户要求仅保留 Ubuntu 和 Windows 的 Node 24（原矩阵最高版本），Billion 改在 Ubuntu Node 24 执行，Pi 版本矩阵不变。 | 2026-12-28 用户指定「linux和windows两个平台足以」「我希望保留最新版本即可 node22可以清理」

- [P1-1] 2026-12-28 | §4.11 `docs/refactor-plan.md:811`、`docs/refactor-prompts.md:138` | 方案将 `src/recall.mjs:12` 列为 8 MiB 的 `RECALL_MAX_BYTES`，实为 64 MiB 的 `RECALL_SCAN_MAX_BYTES`，`src/recall.mjs:199,205,219` 用于跨记录累计扫描。`src/shadow.mjs:10,174` 与 `src/penro-fold.js:7,171` 使用 8 MiB 的单条读回与折叠限制。提示词另要求 64 MiB 单条硬上限。 | 建议 `LIMITS` 分列单条读回 8 MiB、累计扫描 64 MiB、单条硬上限 64 MiB 三个独立常量。保留旧源码和行为，P1 不启用新的单条硬上限。 | 2026-12-28 用户确认「批准，按源码区分三个独立常量」

- [P1-2a] 2026-12-28 | §4.1、§4.11 `docs/refactor-plan.md:149,172-173,799,811`、`docs/refactor-prompts.md:156-161,181` | `src/plan.mjs:320-363` 仅有 `selectCuts`，预报价实际在 `src/extension.js:132-141`。`src/plan.mjs:1-2,168-173,223` 还需 `isAbsolute/resolve/relative/sep`，`src/core/protocol.js:130-131` 未列出。`src/plan.mjs:155-166,263,276,289,313,328-329` 依赖 P1-2b 的 `textOf/isCard`。 | 建议按原顺序抽取预报价为 `planCuts`，不提前 B-2 或可选备份预渲染。保留 `src/plan.mjs:68-83,326,333-341` 的 `cutSettings` 与 `explicitKeep` 显式参数语义。额外允许在 `src/core/protocol.js` 补注入的路径操作（含 P1-2b 所需 POSIX 操作）与字节计数类型，在 `src/core/model/messages.js` 提前仅放 `CARD_MARK/CARD_HEADER/textOf/isCard`，投影留 P1-2b。 | 2026-12-28 用户确认「批准 P1-2a 按实际来源和依赖搬移」

- [P1-2b] 2026-12-28 | §4.1、§4.11 `docs/refactor-plan.md:154,163,170,800,803-807`、`docs/refactor-prompts.md:178-181,184,198` | `protectedReason` 在 `src/extension.js:287-291`，`src/penro-route.js:25,93` 仅提供另外两个守卫。`inventoryContext/safeFoldGroups` 定义在 `src/penro-policy.js:111-186`，`src/penro-fold.js:6` 仅导入。`src/penro-estimators.js:10,52,76-100` 的 19 个字段依赖 `src/penro-presets.js:4,16-20`。`src/penro-read-targets.js:3,43,73,215,237,242-264` 无 fs 探测，有路径操作及 `files` 分支和写入。`src/penro-fold.js:277`、`src/penro-structure-view.js:57,67` 需字节计数。 | 建议按实际来源搬到原定目标，注入守卫依赖、路径和字节计数。外部传入是否收集文件，纯函数用局部 Set 返回目标与文件，适配器负责外部收集。额外允许在 `src/core/policy/pricing.js` 提前仅放 `DEFAULT_ACTIVE_WORK_HYSTERESIS` 与纯 `resolvePreset(value = "latest")`，其余留 P1-2c。 | 2026-12-28 用户确认「批准 P1-2b 按上述范围搬移」

- [P1-2d] 2026-12-28 | §4.1、§4.11、§5.2-2 `docs/refactor-plan.md:169,175,191,813,815,845`、`docs/refactor-prompts.md:214-222` | `src/pi-compaction.js:29-78` 仅提供单项判断，实际取消组合在 `src/extension.js:248-268`。§4.11 将 `excerpt/foldIndex/renderArchive` 列在适配器，§5.2 与提示词将纯渲染列在 core。`src/recall.mjs:73-123` 的 `foldIndex` 混合了 v3 枚举、读盘与输出，`src/core/archive/directory.js:4` 已导入 `readable.js`。 | 建议从 `src/extension.js:261-268` 仅提取窗口、reserve 与两分支组合，前序守卫与投影仍按原顺序执行。按 §5.2 将召回纯渲染放 `readable.js`，由参数传入目录渲染函数和可读的 v3 元数据，保留原过滤、排序与字节计数，IO、跳过损坏记录、vm 与 matcher 留适配器。预览按 P0-2 已确认的末行位置保留。不增加路径或提前 B-1。 | 2026-12-28 用户确认「批准 P1-2d 按纯逻辑和读盘职责分开搬移」

- [P1-3] 2026-12-28 | §4.2、§4.3.1 `docs/refactor-plan.md:208-245,283-294,305-326,357-359,381,385` | `src/extension.js:100,125,166-168,183,187-196,289,324,345` 依赖配置和 L2 两次用量、实时固定会话结果及按值比较的路由。`src/shadow.mjs:414-418,424,432` 还读写 `frozen/enabled`，`src/pi-ui.js:93-99` 在保存失败时显示 `(memory only)`。`src/penro-session.js:19-20,62-76,398-403` 含 Map、函数、Infinity。 | 建议补 `core/protocol.js` 事件和上下文类型，传入五项偏好、模型、设置、独立用量及是否固定会话等纯数据。统一入口依原 `controller` 调用点刷新，回喂不重复刷新。路由按原五元组值比较，快照存有序键值对，序列化保留 undefined 和 Infinity，运行时注入函数。 | 2026-12-28 用户确认「批准按台账这三项处理，P1 保持现有行为」

- [P1-3] 2026-12-28 | §4.3.2 `docs/refactor-plan.md:374,387-398,406`、§4.6 `:687` | `src/extension.js:199-215,337-353,370-388,429-442` 只在新 owner 非空时清理，关闭 stageFold 直接返回，暂停和 unsupported 判断前记 usage，暂停时仍更新 unread，unsupported 只拦 boundary。`src/penro-session.js:39-52,208-228,387-409`、`src/pi-ui.js:71-90` 切换预设清 offload pending/resolved 和 proposed，保留 prepared 与边界 pending，冻结等则清边界 pending 而保留 proposed。 | 建议按上述源码时序区分边界待确认、卸载记录与存储待决。失败调用在 observe 原位置且仍有授权才拒绝一次，不重复抛错。实际 queue 错误按原文传回模型，L3 批量写入及验证按 `src/penro-fold.js:655-667` 与 `src/penro-session.js:412-457` 逐条遇错即停。 | 2026-12-28 用户确认「批准按台账这三项处理，P1 保持现有行为」

- [P1-3] 2026-12-28 | §4.2、§4.3.2、§4.6 `docs/refactor-plan.md:269,273-278,392,398-399,671-677` | `src/extension.js:450-479,496-499`、`test/extension.test.mjs:215` 的 settle 也能返回 L2 编辑，`src/penro-fold.js:673-685` 删除编辑的 replacement 为 null。`src/extension.js:414-427,469-474` 下次 boundary 以同目标任意 isCard 结算 missed，`src/penro-session.js:269-283` 首次 reconcile 按完整文本计节省。`src/plan.mjs:373-377` 未显式处理 full，`src/shadow.mjs:372-375` 仅 archiveKind 才产生 full，当前 L2 无此字段。 | 建议保留 settle 与 null 删除，P1 账本仅承载原边界 pending，统计仍独立精确确认，P2 再改语义。保持 v3 真实 L2 行为，若注入 full 则按 §4.3.2 在必须备份时剔除，仅有 stored 才 prune。 | 2026-12-28 用户确认「批准按台账这三项处理，P1 保持现有行为」

- [P1-4a] 2026-12-28 | §4.5.4 `docs/refactor-plan.md:549-565`、`docs/refactor-prompts.md:250,256` | P1-1 的 `src/core/ports/store.js:20-32` 用 `verify/loadPreferences/savePreferences`，缺 `collect`，`read` 缺省 undefined，`selfCheck` 只返回 ok。`src/shadow.mjs:155-181,282-329,339,395,405-436` 未命中为 undefined，逐条写入可推迟清理，按会话目录与 pin 驱逐、只记日志，没有 v4 引用和孤儿表。 | 建议额外仅修正 `src/core/ports/store.js` 类型，与 §4.5.4 方法名、结果和选项一致，保留 pin/hasSession/records、五项偏好、turnIndex/deferPrune。端口未命中转 null，底层保持原样，collect 按原清理流程计数，v3 的 syncRefs 无操作、v4 专属自检计数为零，不新增落盘行为。 | 2026-12-28 用户确认「批准同步类型并保持 v3 行为」

- [P1-4a] 2026-12-28 | §4.5.4 `docs/refactor-plan.md:556-557,570-571`、`docs/refactor-prompts.md:250-257` | `find` 所需的 matcher、扫描与读取在 `src/recall.mjs:13-81,125-230`，依赖核心目标解析和纯渲染，失败时还会返回 error。方案指定 `adapters/store/search.js`，但 P1-4a 允许路径未含此文件，`test/boundaries.test.mjs:29-31` 禁止 store 直接导入 core 或旧源码。 | 建议特批提前新增 `src/adapters/store/search.js`，仅搬 v3/v2 的召回读取、扫描、匹配，构造参数注入已有 core 解析与渲染，P1-4b 由 compose 接线。保持旧错误、顺序、250 ms 超时和 64 MiB 累计上限，FTS 与 v4 留 P2。 | 2026-12-28 用户确认「批准提前增加 search.js 并注入渲染」

## 已批准偏差（仅人工确认后由人工或按指示填写）

| 任务 | 日期 | 偏差内容 | 批准依据 |
|---|---|---|---|
| - | - | - | - |