# 重构前的回放与历史基准（P0-4）

**固定回放共节省 54,061 token。** 当前实现记录了 3 次 L1 归档、1 次已确认 L3 折叠。L2 提议改写 1 批，推迟 1 批，确认 0 批。以下先给出这组可复现的本地结果，再列出仓库历次真实模型测评。两组数据分别比较。

## 本地固定回放

运行环境为 Windows、Node v24.24.0。源码来自 `746de0b`（v0.3.4），使用 P0-1 的 `fb99943` [十个 golden 场景](../test/fixtures/golden/README.md)，Pi 1.11.0 宿主替身和 `glm-5.3-flash` 模型替身。每个场景独立读取自己的 `host.json`、`projection.json` 和 `events.jsonl`。在仓库根目录运行以下命令，无需联网。

```sh
node test/replay-stats.mjs
```

[统计脚本](../test/replay-stats.mjs) 串行调用 [replayTranscript](../test/support/golden-host.mjs)，执行旧入口 `src/extension.js`。每个场景的返回值及日志必须与已有 `returns.json` 完全一致，否则命令失败。统计使用本次回放的会话计数器、决策返回值和日志。输出的每行以场景目录名开头，最后一行为合计。

```text
total {"savedTokens":54061,"offloads":3,"rewriteProposed":1,"proposedCuts":2,"proposedTokens":3312,"rewriteDeferred":1,"rewriteConfirmed":0,"cuts":0,"folds":1,"native":1,"cancelled":0,"decideModes":{"urgent":1},"reasons":{"append_only.protected-replay":1,"turn.cache_rewrite":1,"turn.evaluated":1,"compact.threshold":1,"turn.after_compact":1,"ownership.explicit":1,"unsupported_host.missing_boundary_fields":1}}
```

下表来源为上述命令的同名输出行。原因按 `event.reason` 计数，表中每项均出现 1 次。横线表示该场景没有带 `reason` 的日志。

| 场景 | 已计入的节省量（token） | 行为 | 日志原因 |
|---|---:|---|---|
| `append-only-protection` | 0 | 保护签名内容 | `append_only.protected-replay` |
| `fork` | 11,142 | 子会话 L1 归档 1 次 | — |
| `l1-archive` | 11,142 | L1 归档 1 次 | — |
| `l2-cache-rewrite` | 0 | 推迟 1 批 | `turn.cache_rewrite` |
| `l2-small-cut` | 0 | 提议 1 批 2 条，预计节省 3,312 | `turn.evaluated` |
| `l3-invite-fold-confirm` | 20,635 | `decide` 返回 `urgent`，确认 1 次折叠 | — |
| `native-compaction-let-through` | 0 | 原生压缩 1 次，取消 0 次 | `compact.threshold`、`turn.after_compact` |
| `owner-handoff` | 0 | 让权 | `ownership.explicit` |
| `persist-probe-missing` | 11,142 | 缺少探测方法时仍归档 1 次 | — |
| `unsupported-permanent` | 0 | 异常边界触发停用 | `unsupported_host.missing_boundary_fields` |

### 计数与复核

- **节省量**取各会话控制器最终的 `stats.saved`，同一实例多次配置只计一次。L1 成功即记账，L2 和 L3 等后续投影确认。三个独立 L1 场景各计 11,142，L3 计 21,020 − 385 = 20,635，合计 54,061。依据为 [penro-session.js 第 149–154、268–328 行](../src/penro-session.js#L149)和 [L3 的 stage_fold 记录](../test/fixtures/golden/l3-invite-fold-confirm/returns.json)。
- **L2 改写**按边界分批。`turn` 或 `settle` 中 `accepted > 0` 计提议，`cache_rewrite` 计推迟，`local_prune` 计确认。[小切输入](../test/fixtures/golden/l2-small-cut/events.jsonl)在首次 `turn_end` 结束，两条提议均未获后续投影确认。[报价记录](../test/fixtures/golden/l2-small-cut/returns.json)中 2 × (2,000 − 344) = 3,312 为提议的净节省，4,717 为改写后缀估算成本。两者均不并入 `stats.saved`。计算见 [extension.js 第 78–93、453–472 行](../src/extension.js#L78)。
- **决策与原因**分别统计。[PolicyController.decide](../src/penro-policy.js#L672) 返回 `mode`，没有 `reason` 字段。脚本通过 Node 内置 `mock.method` 保留原方法调用，记录到 1 次 `urgent`。另有 7 条日志带原因，涵盖边界判断、压缩、让权与保护等路径。原生压缩取消按 [defer_threshold](../src/extension.js#L267) 计数，折叠按确认后的 `stats.folds` 计数。
- **后续比较**按方案 §5.3 的单侧 98% 计算，这十个固定输入的整数下限为 `ceil(54,061 × 0.98) = 52,980`。比较时保持输入、计数时点和范围一致，另列 B-1 对原生压缩取消次数的影响。这里只覆盖 1 次 `decide` 调用，后续 §5.4 的仿真还需覆盖基准 transcript 和契约错误。

## 仓库历史测评

每行链接指向原始测评。箭头均按原版 Pi → 插件的顺序。峰值、跨调用累计输入和单次裁切估算的节省量口径不同，不可相加。早期报告未给出直接节省量时，仅记录其公布的指标。

### 2026 年 11 月的对照组

每组 20 题。读取相应 JSON 的 `arms.stock.summary` 与 `arms.plugin.summary` 中的 `fullTaskPasses`、`maxObservedTotalTokens` 和 `actualCuts`，峰值降幅按两者之差除以原版峰值。前 3 组是 20k 起切的实验版本。

| 数据来源 | 模型 | 整题通过 | 峰值 token | 峰值降幅 | 插件小切 |
|---|---|---:|---:|---:|---:|
| [benchmark-pi-dsv41-2026-11-14.json](benchmark-pi-dsv41-2026-11-14.json) · [报告](benchmark-pi-dsv41-2026-11-14.md) | DeepSeek V4.1 Flash | 12 → 14 | 527,676 → 376,501 | 28.65% | 54 |
| [benchmark-pi-glm53-2026-11-14.json](benchmark-pi-glm53-2026-11-14.json) · [报告](benchmark-pi-glm53-2026-11-14.md) · [图](benchmark-pi-glm53-2026-11-14.png) · [汇总图](benchmark-pi-models-2026-11-14.png) | GLM-5.3 Flash | 6 → 8 | 183,886 → 145,944 | 20.63% | 24 |
| [benchmark-pi-step5-2026-11-14.json](benchmark-pi-step5-2026-11-14.json) · [报告](benchmark-pi-step5-2026-11-14.md) | STEP5 Preview | 13 → 14 | 673,483 → 590,380 | 12.34% | 44 |
| [benchmark-pi-glm53-0.1.4-2026-11-16.json](benchmark-pi-glm53-0.1.4-2026-11-16.json) · [报告](benchmark-pi-glm53-0.1.4-2026-11-16.md) · [图](benchmark-pi-glm53-0.1.4-2026-11-16.png) | GLM-5.3 Flash | 6 → 6 | 183,886 → 175,013 | 4.83% | 37 |
| [benchmark-pi-step5-postrelease-2026-11-16.json](benchmark-pi-step5-postrelease-2026-11-16.json) · [报告](benchmark-pi-step5-postrelease-2026-11-16.md) | STEP5 Preview，0.1.4 发布后 | 13 → 14 | 673,483 → 650,264 | 3.45% | 98 |

### GLM-5.3 Flash 版本对照

每组 20 题。下表取各文件的 `arms[].metrics` 或 `thresholdAblation.metrics` 中的 `pass`、`contextMax`、`realCuts` 和 `estimatedSavedTokens`。后续报告复用的旧组只列一次。

| 数据来源 | 组别 | 整题通过 | 峰值 token | 插件小切 | 估算节省 token |
|---|---|---:|---:|---:|---:|
| [benchmark-pi-glm53-three-way-0.1.5.json](benchmark-pi-glm53-three-way-0.1.5.json) · [图](benchmark-pi-glm53-three-way-0.1.5.png) | 0.1.5 | 8 → 7 | 184,647 → 168,157 | 45 | 81,249 |
| [benchmark-pi-glm53-0.1.6.json](benchmark-pi-glm53-0.1.6.json) · [图](benchmark-pi-glm53-0.1.6.png) | 0.1.6 默认 48k | 8 → 10 | 184,647 → 159,800 | 31 | 68,455 |
| [同文件 thresholdAblation](benchmark-pi-glm53-0.1.6.json) | 0.1.6 改用 20k | 8 → 6 | 184,647 → 184,307 | 41 | 69,882 |
| [benchmark-pi-glm53-0.1.7.json](benchmark-pi-glm53-0.1.7.json) · [报告](benchmark-pi-glm53-0.1.7.md) · [图](benchmark-pi-glm53-0.1.7.png) | 0.1.7 默认 | 8 → 12 | 184,422 → 183,723 | 35 | 67,016 |

### 0.1.8 三模型对照

来源为 [benchmark-pi-0.1.8.json](benchmark-pi-0.1.8.json) 的 `models` 和 `pooled60`、[报告](benchmark-pi-0.1.8.md)及[总图](benchmark-pi-0.1.8.png)。每模型 20 题。总输入取 `totalPromptTokens`，小切节省取各模型的 `estimatedSavedTokens`，合计行的节省量为三个模型之和。

| 模型 | 整题通过 | 总输入 token | 插件小切 | 估算节省 token |
|---|---:|---:|---:|---:|
| [GLM-5.3 Flash](benchmark-pi-glm53-0.1.8.png) | 8 → 10 | 27,806,071 → 27,551,957 | 29 | 62,764 |
| [STEP-5](benchmark-pi-step5-0.1.8.png) | 15 → 13 | 88,758,809 → 35,681,720 | 55 | 133,960 |
| [HY4 Flash](benchmark-pi-hy4flash-0.1.8.png) | 15 → 17 | 94,240,561 → 83,258,587 | 40 | 90,783 |
| 合计 | 38 → 40 | 210,805,441 → 146,492,264 | 124 | 287,507 |

合计总输入减少 64,313,177 token（30.5%），同期未缓存输入从 2,710,529 增至 4,750,120（同文件 `pooled60.stock.uncachedInput` 与 `pooled60["0.1.8"].uncachedInput`）。

### 0.3.x 图表测评

下表取各图的总输入和效果指标，M 为百万 token。测评设计及超时说明见 [README 第 11–35 行](../README.md#L11)。0.3.3 的 612 轮包含超时，不能直接外推到 0.3.4。

| 来源 | 模型与任务 | 总输入 token | 效果或限制 |
|---|---|---:|---|
| [benchmark-pi-v030-fe-be.png](benchmark-pi-v030-fe-be.png) | STEP-5、HY4 Flash 前端 | 183.00M → 166.48M | 总输入下降 9.03% |
| [同图后端](benchmark-pi-v030-fe-be.png) | STEP-5、HY4 Flash 后端 | 258.14M → 238.97M | 对比干净基线下降 7.42%，检查项 552/552 |
| [benchmark-pi-v030-paper-swe-longds.png](benchmark-pi-v030-paper-swe-longds.png) | HY4 Flash 1M，LongDS 与 SWE 合并 | 253,962,582 → 192,308,883 | 1,108 次保护，L1、L2、L3 均为 0，不能把输入差额归因于压缩 |
| [benchmark-pi-v033-paper-1m-275k.png](benchmark-pi-v033-paper-1m-275k.png) | STEP-5，LongDS 1M | 150.64M → 320.24M | 准确率 27.59% → 49.66%，L3 为 0 |
| [同图 React 1M](benchmark-pi-v033-paper-1m-275k.png) | STEP-5，React 1M | 251.84M → 923.84M | 均分 68.61% → 45.71%，前 4 阶段超时 |
| [同图 LongDS 275K](benchmark-pi-v033-paper-1m-275k.png) | STEP-5，LongDS 275K | 73.28M → 282.39M | 准确率 37.24% → 45.52%，L3 为 651 次 |
| [同图 React 275K](benchmark-pi-v033-paper-1m-275k.png) | STEP-5，React 275K | 173.92M → 267.38M | 均分 94.82% → 57.36%，L3 为 176 次 |
