# Golden transcript fixtures

这些夹具冻结重构前 legacy 实现的离线行为。每个场景目录含：

- `host.json`：固定的 Pi 宿主形状、Pi 版本标签、固定模型替身、usage、会话探测能力与场景 env；
- `projection.json`：callback 开始前的完整会话 projection 快照；
- `events.jsonl`：按顺序回放的 Pi callbacks、工具调用与宿主应用 `context_edit` 的事件；
- `returns.json`：返回值形状及同一回放产生的 telemetry 记录（`timestamp` / `elapsedMs`、临时根目录和 fold UUID 归一化）。

## 录制与运行环境

- 固定宿主形状版本：Pi `1.11.0`；模型替身固定为 `glm-5.3-flash` / `openai-completions`（场景可显式替换 API 用于 append-only 测试）。
- 离线输入来自现有 `test/compat.mjs` 和 `test/extension.test.mjs` / `test/penro-fusion.test.mjs` 已覆盖的 Pi projection、callback 与 tool-result 形状；回放时不加载 compat 模块、不访问 registry、不需要真实 Pi 包。
- 预期值初次由当前 legacy `src/extension.js` 在上述固定替身上执行生成。仅 `test/support/record-golden.mjs --record` 会创建新预期值；覆盖既有预期值必须显式加 `--overwrite`。普通测试只读 fixtures。
- 在真实 Pi 1.11.0 安装环境下核验宿主行为后，可用其 projection 录制/校正初始快照；后续重构回放保持离线且不联网。

## 场景清单

| 场景 | 固化的行为 |
|---|---|
| `l1-archive` | 长 `read` 输出归档，返回可见预览及原始内容指针 |
| `l2-small-cut` | L2 小切产生针对旧 tool result 的 `context_edit` |
| `l2-cache-rewrite` | 超出 rewrite ratio 时记录 `cache_rewrite` 并推迟小切 |
| `l3-invite-fold-confirm` | 发出邀请、工具折叠排队、boundary 返回 edits、宿主应用后 reconcile |
| `native-compaction-let-through` | 不满足取消门时让原生压缩继续；压缩完成后跳过紧随其后的 boundary |
| `owner-handoff` | Billion owner 生效后本扩展 callback 不改写 projection |
| `append-only-protection` | 有签名 reasoning replay 时保护上下文，不发 L2 编辑 |
| `fork` | fork 事件和隔离子会话继续正常 L1 归档 |
| `persist-probe-missing` | 宿主没有持久化探测方法的现状基线，保留现网默认持久化语义 |
| `unsupported-permanent` | 首个缺失 boundary 字段后，同一会话后续完整 boundary 仍被停用；新会话才重置 |

## 回放

```sh
node --test test/golden.test.mjs
npm test
```
