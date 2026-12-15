# dsh-prompt-optimizer

为 DeepSeek Harness 对话输入框添加 ✨ 优化提示词按钮：读取当前草稿，通过当前会话的模型路由改写为结构化提示词，并直接回填输入框。

- 客户端：`conversation.input.right` 槽位按钮（order 97），使用 `useInput` 读取草稿、`inputActions.setDraft` 回填。
- 宿主：注册 `/dsh-prompt-optimizer/optimize` 本地路由，经 `ctx.llm.stream()` 调用已配置的模型路由。
- 无需额外 API Key；不修改宿主文件。

详见 [docs/DETAIL.md](docs/DETAIL.md)。
