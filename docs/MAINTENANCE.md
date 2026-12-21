# 维护手册

给后续 agent 的升级与修复指南。DSH 升级后先读这里，再动代码。

## 文件职责

| 路径 | 职责 |
|---|---|
| `cordis.patch.yml` | 五个 preset 与三个顶层宿主行（`zh-meow-client`、`meow-team-config`、`zh-meow-tot`） |
| `plugin/index.js` | 段落与工具描述中文化；PTC / 原生双模式执行器；`tools:ptc-merge-rw` 合并读写指引；`meow:team` 团队协议段落；`meow:git-identity` 提交身份段落；漏翻报告 |
| `plugin/team-config.js` | Host 配置服务 `meowTeam`（schemastery Config，volatile 字段，含 `ptc`、`mergeReadWrite`、`soundEnabled`、git 身份三段模板与喵树 `tot` 配置） |
| `plugin/tot-core.js` | 喵树（/ToT）纯逻辑：配置默认值与归一化、方向校验/稳定排序/截断、`prior_failures` 累积上限、停止与预算判定、上下文消息模板、固定摘要与总结渲染（可测，不 import DSH 包） |
| `plugin/tot.js` | 喵树 Host 插件 `zh-meow-tot`：`/tot` 命令、`score_directions` / `return_to_exploration` / `request_subagent` 工具、fork 子 agent 调度、`agent/created` 上下文注入与 pre-step 控制注释、预算统计 |
| `plugin/live-compact.js` | 喵切压缩引擎 `MeowLiveCompact`：继承宿主 `BasicCompactionEngine`，轮末小切（不调模型、不落盘备份）；接管原版 / 码农 / 管家三个 preset 的 compaction 位 |
| `plugin/live-compact-core.js` | 喵切的纯逻辑：阈值线归一化与合成、切片规划、摘录卡构建（可测，不 import DSH 包） |
| `plugin/git-identity.js` | git 提交身份的纯逻辑：占位符渲染、`user.name` / email 前后半拼接、身份值清洗、`meow:git-identity` 段落正文（可测，不 import DSH 包） |
| `plugin/git-commit-reminder.js` | 提交提醒 Host 插件：轮次开始时 / 首次写入后检测工作区未提交修改并一次性提醒（`git-status.js` 纯逻辑提供仓库根 / 分支 / 判脏）；read-only 策略下两个时机都跳过 |
| `plugin/delegate.js` | 委派工具 `subagent_coder` / `subagent_verifier` / `subagent_probe`，探针前言 |
| `plugin/cleanup.js` | 收尾清理工具 `meow_cleanup`：取工作区根、注册工具、渲染结果 |
| `plugin/cleanup-core.js` | 清理的纯逻辑：路径校验、清单收集、keep、真删（可测，不 import DSH 包） |
| `plugin/route.js` | 纯函数：设置里的 `model` / `effort` → `agentOptions` |
| `client/index.js` | 手写 lazy-CJS 浏览器 bundle：设置页（含喵树配置分区）；`/ToT`、`/tot`、`/喵树` slash source 桥接到宿主 `/tot`；交互声音提醒监听器（问答 / 审批 / 主会话结束，Web Audio 合成音） |
| `index.js` | Host 空入口，占裸包名 Loader 行 |
| `plugin/locale/*.json` | 插件显示文案（设置 → 内置插件 的标题与描述，`meta.title` / `meta.description`）；`en.json` 是必需入口，其它语言按文件名识别 |
| `data/*.json` | 中文译文数据（段落、工具描述、参数）；`frames.json` 是框架句替换表，含运行时上下文、通知与会话引用（`## Referenced sessions` 系列）的包装句 |
| `data/ptc.json` | PTC 模式替换表：`run_code` 文案、SDK 固定说明、提权指引（英文整句 → 中文）；外加插件自己产出的 `ptcOnly` / `mergeReadWrite` / `mergeReadWriteHint` 三段中文 |
| `data/team/*.md` | 四个角色的协议正文（管家 / 码农 / 探针 / 校验者） |
| `tests/` | 协议、路由、preset 结构、客户端 bundle、清理逻辑、喵树纯逻辑与插件契约的静态测试 |

## 角色与工具矩阵

| 角色 | preset | 读 / 搜 | 写 | 命令 | 编码模式 | 备注 |
|---|---|---|---|---|---|---|
| 管家 | `zh-meow-steward` | `read`（`readImage: false`）+ `tool-fs-search` | `write` 开、`edit` 关 | 无 | 固定原生（`ptc: native`） | 加 `meow_cleanup` 与三个委派工具 |
| 码农 | `zh-meow-coder` | 全开 | 全开 | 有 | 跟随设置 | 可再开一层子 agent（`maxDepth: 2`） |
| 探针 | `zh-meow-probe` | 全开 | 全开 | 有 | 跟随设置 | 不给 `tool-subagent`、`tool-ask-user`、`delegate` |
| 校验者 | `zh-meow-verifier` | 全开 | `write`/`edit` 关 | 有 | 跟随设置 | 不给子 agent 与 `ask_user_question` |

管家必须固定原生模式：PTC 的 `run_code` 程序能 `await import('node:fs')` / `node:child_process`，不受工具列表约束，会绕开「只写 `.meow-team/`、不跑命令」的边界。

`tests/presets.test.mjs` 用文本切片钉住这张表。改工具组合必须同步改测试。

## 关键 DSH API（0.2.1-rc.3）

- `system-prompt/assemble` 瀑布只承载 `sections` / `contexts` / `variables`，**不含 tools**。工具描述由执行器的 `describe()` 提供；`plugin/index.js` 用 `createModeExecutor` 包装原生执行器（并在 PTC 模式下包装 PTC 执行器）。
- 执行器：`ctx.tools.setExecutor(executor)`，每个作用域只允许一个，返回 effect disposer；执行器自带的 `sections`（`tools:ptc-only`、`tools:sdk`）会注册成系统提示词段落，`text` 回调拿到的是本步可见的工具定义。
- PTC：`@deepseek-ai/dsh-tool-executor-ptc` 导出 `PtcExecutor`、`renderToolsSdk`、`renderToolsSdkPy`；执行器要求部署挂 `ptcRuntime`（`@deepseek-ai/dsh-ptc-runtime-node`，base bundle 默认挂）。`run_code` 的 `description` 是 getter：flavor 文案 + `runtime.executionInstructions` + 目录句 + 提权指引，所以译文只能做整句替换（`data/ptc.json`），不能用静态字段。
- 模式开关：`meow-team-config` 的 `ptc` 是 volatile 字段，`plugin/index.js` 每次组装都通过 `ctx.get('meowTeam')?.ptcMode()` 重新解析；缺 PTC 包或 runtime 时退回原生模式。
- git 身份：`meowTeam?.gitIdentity()` 返回 `{ userName, emailLocal, emailDomain }` 三个原始模板（旧格式字符串会回落默认值）；`system-prompt/assemble` 的 `context.modelSelection` 提供本步的 `provider` / `model` / `reasoningEffort`（`context.agent.options` 是 live 兜底），`reasoningEffort` 缺失时用 `ctx.get('llm')?.resolveModelInfo(provider, model)` 的 `reasoning.defaultEffort`。段落 `meow:git-identity` 注册时文本为空，正文在瀑布里按本步值填充；注册顺序是 `getSectionOrder('TEAM_POLICY') + 1`。会话处于「仅可查看」（read-only）策略时（`ctx.get('sandboxPolicy')?.resolve({ session })?.mode === 'read-only'`）瀑布跳过填充：模型改不了文件、也提交不了，git 提示没有意义。
- 合并读写开关：同一个服务的 `mergeReadWrite`（volatile，默认 `true`），`prefersMergeReadWrite` / `resolveMergeReadWrite` 每次组装重新解析。它只控制 `tools:ptc-merge-rw` 段落的文本与 `write` / `edit` SDK 描述末尾那句提醒，**不动执行器、不动 SDK 结构**；原生模式下该段落恒为空。
- `ctx.systemPrompt.section({ name, order, text })` 在预设作用域注册段落；`getSectionOrder('TEAM_POLICY')` 返回 600。`section()` 自带 effect 清理。
- `tool-subagent` 的配置字段：`provider`、`toolName`、`agentPreset`、`allowedAgentPresets`、`agentOptions`、`maxDepth`。
- 子 agent 启动：当前检出的 0.3.0-rc.2 是扁平 spec：`ctx.subagents.startActivation({ provider, childId, label, prompt: [{ type: 'text', text }], parent, maxDepth, agentOptions, agentPreset, signal, delivery })`（旧 0.2.1-rc.3 文档里的 `request: { ... }` 包装已不存在；喵树 `plugin/tot.js` 按扁平 spec 调用；升级后对照 `packages/subagent/subagent/src/index.ts` 与 `types.ts`）。spec 里**没有** permission / sandbox 字段：子 agent 的权限与沙箱由 `captureDelegatedPolicyOverrides(parent)` 在启动时从父 agent 继承，工具与 preset 由父 preset 组合或显式 `agentPreset` 决定。子 agent 结束时 `activation.result` 结算；`activation.dispose()` 幂等。
- 喵树子 agent 上下文注入：`ctx.on('agent/created', ({ agent }) => ...)` 在 `startActivation` 的初始 prompt 投递之前触发（`agents.create` 发布会等待这个串行事件）；这里可以 `agent.inject(createUserMessage({ content, source }))` 把消息放进 next-step 队列（顺序早于 `startActivation.prompt`），并注册 `agent.ctx.systemPrompt.section(...)`、`agent.ctx.tools.restrict({ deny })` 与 scoped `agent/pre-step` 一次性 hook（把控制注释追加在初始方向之后）。子 agent 用 `delivery: 'caller'`，避免结束通知以普通 user 消息进入父上下文。
- 工具按 agent 可见：`new AgentToolRegistry()` + `ctx.tools.include(registry)` + `registry.set(agent, names)`（与 plan-mode 的 `exit_plan_mode` 同款）。`agent.ctx.tools.restrict({ deny })` 只接受 scoped 上下文，`deny` 可写任意工具名，`allow` 必须写继承里存在的工具名，且不能写 `run_code`。
- 喵树终止子 agent：`return_to_exploration` 工具里调用 `exec.concludeTurn()`，本轮工具结果是该子 agent 的终局；规划层等待返回 Promise / `activation.result` / 超时 / 取消，随后 `activation.dispose()`。`activation.result` 对 continuable 子 agent 在其 idle 且 inbox 为空时由 manager 自然结算。
- 喵树消息 source：`createUserMessage` 只要求 `source.kind` 是非空字符串；插件用 `meow-tot-handoff` / `meow-tot-prior-failure` / `meow-tot-task-dispatch` / `meow-tot-control-note` 声明移交数据，`meow-tot-request-supplement` 用 `user` + `metadata.kind`。不要把普通 `assistant/message` 当注入通道：它的校验要求 `source.kind='model'` + provider/model + stream；`developer/message` 用于工具增减，部分 route 会丢弃。
- continuable 子 agent 的初始 prompt 会由 `withContinuableReturnGuidance` 追加父 agent id 与 `send_message` 指引。
- 设置表单：`settings.section` slot（`ui-settings-general` 渲染）+ `ctx.configForms.get(entryId)`；写操作是 `{ op: 'set', path: string[], value: JsonValue }`。Host 端 Config 必须是 schemastery，字段加 `.volatile()` 才能即时编辑。
- 客户端 bundle：`window.__ModuleLoader__.load({ id, factory })` 的 lazy-CJS factory，`require('react')` 来自基座模块表。
- `configForms.get(entryId)` 返回带 `this` 的控制器；传给 React 的 `useSyncExternalStore` 前必须包一层（`() => form.getSnapshot()`、`(listener) => form.subscribe(listener)`），并给第三个 `getServerSnapshot` 参数。
- preset registry 没有 `hidden` 字段；要移除一个官方 preset，只能在 patch 里对它的 Loader 条目写 `disabled: true`。内部 preset 必须保留注册（子 agent 的 `agentPreset` 要挂载它们），无法从选择器隐藏。
- `tool-fs` 的 `read` / `readImage` / `write` / `edit` 是独立开关。
- 工作区根：`ctx.workingDirectory.ensure(agent, signal)`。`meow_cleanup` 靠它定位 `.meow-team/`。

## 升级后检查清单

1. `node --test tests/` 全绿。
2. GUI 的 preset 列表出现五个「喵体中文」项，默认仍是原版。
3. 设置页出现「喵体中文」分区；能增删校验者、改模型/强度。
4. 检查 `.untranslated-report.json` 与 `.untranslated-report.<role>.json`：新增的英文段落或工具是否漏翻。
5. 用一个小任务跑一次团队 smoke：任务文件、码农自检、按清单开启校验者、全部 PASS 后清理任务目录、汇报。
6. 把校验者删到 0，再跑一次：确认直接采用码农交付。
7. 跑一次探针：确认它能跑命令、能在 `.meow-team/<task-id>/probe/` 里试写，并且**没有**在仓库里留下改动。
8. 确认动态段落（`plan:policy`、`tool:read/write/edit/glob/grep`）仍带 `dynamic` 标记，空原文时不被替换。
9. 确认校验者清单只出现在管家 prompt 里（`tests/plugin.team.test.mjs` 有一条专门钉这个）。
10. 跑一次 PTC smoke：新会话默认应只看到 `run_code` 一个工具，SDK 说明是中文；在设置页关掉 PTC 后下一轮变回逐个工具 schema。再看宿主日志有无「没有可用的 PTC runtime」的警告。
11. 合并读写 smoke：读一个文件让它过期（改一次内容），再让模型在 PTC 里写它。默认设置下模型应看到 `tools:ptc-merge-rw` 那段指引，撞上 stale read 后在**同一个** `run_code` 里重读重写；在设置页关掉「合并读写」后，那段文字与 `write` / `edit` 描述末尾的提醒都应消失，读写行为本身不变。
12. git 身份 smoke：新会话里模型应读到 `## 提交时的 git 身份`，两行身份按当前模型与强度渲染（例如 `user.name` = `deepseek-v4-pro.high`、`user.email` = `deepseek-official@dsh.meow`）。把设置页三段模板都清空后，下一轮这段应消失；再填回默认值应恢复。管家 prompt 里始终没有这段。切到「仅可查看」策略后，这段与两个时机的提交提醒都应消失；切回 `workspace-write` 应恢复。
13. 对照 `packages/core/tool-executor-ptc/src/ptc.ts`、`ts-types.ts`、`py-types.ts` 与 `packages/ptc-runtime/ptc-runtime-node/src/execution.ts`：若上游改了 PTC 文案措辞，`data/ptc.json` 的 `en` 句子会失配，模型重新读到英文。
14. 引用另一个会话（消息里带 session 引用），确认模型读到的 `## Referenced sessions` 段是中文，`<referenced-sessions>` 里的 JSON 一字未改。GUI「上下文注入 → skill-catalog」面板仍显示英文描述是预期行为（面板读 `source.entries`，见「已知脆弱点」最后几条）。
15. 喵树 smoke：新会话输入 `/ToT <小任务>`，确认主 agent 工具列表出现 `score_directions`、调用后挂起、执行层子 agent 的第一个请求含 `return_to_exploration` / `request_subagent`、第一方向无 `prior_failures` 与控制注释、第二方向包含第一方向失败原因与控制注释；查看设置页「喵树（/ToT）」能保存并在下一次 `/ToT` 生效；`.untranslated-report*.json` 不含三个喵树工具。

## 已知脆弱点

- rc.2 曾把工具声明放进 `system-prompt/assemble` 的 `assembled.tools`；升级后该字段为 `undefined`，旧实现会在每个模型请求抛 TypeError。现在的实现不读它。
- `tool-subagent-control` 的 `/list-agents` 子路径在某些版本被移除；不要重复挂载，`list_agents` 由主入口注册。
- `backgroundMode` 不是 0.2.1-rc.3 的 tool-subagent 配置字段；spawn provider 本身是 continuable。
- `settings.section` 的注册参数、`configForms` 的 `set` 语义、客户端基座模块名都可能随版本变化；升级后优先检查这三处。
- `startActivation` 的 spec 字段（`request.maxDepth`、`delivery`）可能变化；对照 `packages/subagent/subagent/src/index.ts`。
- 父 agent id 的注入文案由 `withContinuableReturnGuidance` 提供；若上游改名，码农「直接问管家」的指引需要同步。
- `meow_cleanup` 用 `node:fs` 直接删，**不经过 `ctx.fs` 沙箱**：它的安全边界完全由 `cleanup-core.js` 的路径校验撑着（工作区内、非根、非 `.git`、`extraPaths` 不得被 git 跟踪）。改这个文件时把 `tests/cleanup.test.mjs` 一起跑。
- `meow_cleanup` 依赖 `ctx.get('workingDirectory')`；宿主若改组成没有该服务的部署，工具会报可读错误，不会静默删错地方。
- `.meow-team` 路径写死在 `cleanup-core.js` 的 `TASK_ROOT`；要换位置得同时改协议与测试。
- 探针的「不实现、不改任务相关文件」是**协议约束**，不是技术隔离：DSH 的子 agent 没有单独的 permission 字段。工具注册在前言里的 `PROBE_PREAMBLE` 是第二道保险，但它挡不住刻意越界，所以收尾时要看一眼 `git status`。
- `data/ptc.json` 的英文句子是从上游源码逐句抄来的，**不是**从运行时抓的：DSH 升级若改了措辞，替换会静默失效（模型看到英文，不报错）。改完 PTC 文案后按「升级后检查清单」第 11 条对照一遍。
- PTC 的 `tools:sdk` 文本靠上游 `renderToolsSdk` / `renderToolsSdkPy` 生成声明、我们只预翻译 schema 描述：上游若改了渲染入口的导出名或签名，`loadPtcModules` 会判定 PTC 不可用并退回原生（不是崩溃），但 PTC 模式会悄无声息地消失。
- 模式开关的生效时机是「下一次提示词组装」：它不重装执行器，也不触发 `tools/change`。若将来 DSH 让执行器的 `sections` 只在注册时求值一次，这个设计会退化成「切换后段落不更新」，届时要改成按模式重装执行器。`mergeReadWrite` 走同一条路，受同一个限制。
- 合并读写指引依赖上游的报错原文 `file changed since it was read`。那是 `@deepseek-ai/dsh-fs-observation-policy` 的文案，不在本仓库里：上游改措辞时，指引里的判断示例（`includes('file changed since it was read')`）与 `data/ptc.json` 引用的原文都会对不上。它的失效方式很温和——模型看到的是一段对不上的老提示，不会报错——所以升级后要顺手 grep 一次这个字符串。
- 这条指引**不是**「读一个文件来解锁写另一个文件」：新鲜度只认同一个路径的读取快照。曾经有人（我）把「并行读 A 写 B」当成绕过 stale read 的手段，那只会白白多读一次，写入照样被拦。
- 运行时上下文（working directory / 文件策略 / 审批 / 根 agent 身份 / 检出位置 / GUI 地址 / timeline 状态）在 0.2.x 是**一条** `kind: 'runtime-context'`、`form: 'snapshot'` 的消息，逐段的 `kind`（`working-directory`、`user-approval` …）都不会再出现。`FRAMED_MESSAGE_SOURCES` 里两种都留着，但新增框架段落时，白名单要加的是 `runtime-context`，不是那个段落自己的来源名。
- 同理，`agent/pre-step` 的 waterfall default 会在这一轮里调 `runtimeContext.project(sections)`；而 `step()` 看到 `source.kind === 'runtime-context'` 时会**丢掉决策消息**，只认 `project()` 的返回值。所以在 pre-step 里改写快照文本对入档毫无作用，唯一生效的位置是包装 `agent.runtimeContext.project`；包装还必须发生在 `await next()` **之前**，否则第一条快照来不及。
- 写 `{ "dynamic": true }` 的段落要求上游「不适用就返回空串」。`timeline:planning` 是反例：它永远是**两副非空正文之一**（掌舵版 / worker 版），空串从不出现，只按名字替换会把 worker 换成掌舵说法。这类段落用 `{ "variants": [{ "startsWith", "text" }] }`，按原文前缀选译文；原文为空时同样原样放行。
- 有些工具描述是上游在运行时拼的（例如 `timeline_tasks` 把设置页的 `taskPrompt` 接在固定正文后）。整段替换会把拼上去的部分一起吞掉，而那是主人自己在设置页里写的内容。这类条目加 `descriptionKeepAfter`，把固定正文换成译文，标记之后的内容原样接回。
- `phrases` 是子串替换，短句若恰好是长句的前缀就会截断长句；`parseReplacements` 会按 `en` 长度降序排一遍来防这个。等长时保持文件顺序。
- `skill` 工具结果里的 `<skill_resources>` 块（「Base directory for this skill: …」「Resolve relative paths …」）同样是宿主 `renderSkillContent()` 拼的框架文字，**不是 skill 文件自己写的**。它走工具结果而不是 pre-step 决策，所以在 `createModeExecutor.execute()` 里按标签区间改写；区间外的 `<skill_content name="…">` 属性、`<skill_instructions>` 与正文一律不动（正文是主人的资产，且 `result.value` 里还留着原文）。
- `skill-catalog` 消息有两个面：模型读的是正文 `content`（插件在 pre-step 改写为中文），GUI 的「上下文注入」面板读的是 `source.entries` 里的结构化条目（宿主 `CatalogBody` 的设计，测试名就是「lists its durable entries instead of the model-facing prose」）。所以**面板显示英文描述、模型读到中文**是两条渲染路径的正常差异，不是翻译注入太晚，也不是漏翻。**不要**顺手去改 `source.entries`：宿主的目录去重按入档 `source` 的 digest 比较（`catalogHistory`），换成中文后每步都不相等，整份目录会被反复重发。
- 会话引用（`source.kind === 'session-reference'`）的包装句走 `patterns` 而不是 `phrases`：那条消息里夹着引用会话的原始 JSON，`phrases` 是子串替换，数据里若恰好出现同名句子会被误改；行首锚定的 pattern 只命中独立的框架行（数据行都有缩进或引号）。
- 硬编码运行时值的坑：`data/sections.json` 里的段落译文曾经把检出路径、GUI 地址写成固定字面量，宿主换一个 checkout 或端口就会让模型读到过期值。段落正文只描述「值写在运行时上下文里」，具体值交给 `frames.json` 的 `patterns` 从原句里搬——译文里不要再出现具体路径或端口。
- git 身份的思考强度靠 `ctx.get('llm')?.resolveModelInfo()` 解析 adapter 的 `reasoning.defaultEffort`。这是异步调用：每次遇到新的 `provider + model` 组合会 await 一次，结果按 route 缓存，解析失败不缓存（路由可能还没注册）。自定义 adapter 若把 `resolveModel` 做成网络请求，会影响首次组装延迟；`modelSelection.reasoningEffort` 有显式值时不会触发这次查询。
- 段落 `meow:git-identity` 注册时 `text` 返回空串，正文由 `system-prompt/assemble` 瀑布在 `next()` 之后填入。后续如果有人把瀑布改成「在 `next()` 之前就地改装配对象」，要确认最终 presentation 仍取瀑布的返回值；否则段落会一直为空。
- 三段模板里的占位符只认 `${提供商}` / `${模型名}` / `${思考强度}` 与 `${provider}` / `${model}` / `${effort}`，未知占位符原样保留。改名字要同步 `plugin/git-identity.js` 的映射表、README 的表格与 `tests/git-identity.test.mjs`。
- email 由两半拼接，因此「任一半留空」等于不产出 email：段落会退化成只写 `user.name`。这是有意的窄化，避免模型拿到 `name@` 这种坏地址；若主人要求只配一半也能拼出合法 email（例如缺前半时取默认值），改 `renderGitIdentityParts` 并补测试。
- **喵切卡片必须带消息 id**：宿主读取会话时用 `assertMessageEventShape`（`packages/core/session/src/validation.ts`）校验每条消息事件，`user/message` 的 `data.id` 必须是非空字符串。早期实现漏了 id，写出的卡片让整个会话校验失败（`session event at seq N lacks an identified message`），GUI 读不了那个会话——对话直接「死掉」。现在 `plugin/live-compact.js` 用 `node:crypto` 的 `randomUUID()` 补 id（官方 `createUserMessage` 同款做法）。**改这段代码时永远不要把 id 弄丢**；已经写坏的历史会话需要修复（给缺 id 的消息事件补 UUID）才能重新打开。
- 喵切落地走宿主的 shadow-price 协议：先同步 append 一条 `compaction/prune`（`shadowedRange` / `shadowedSeqs` / `shadowedTokenCount` 三个字段，见 `packages/compaction/compaction/src/types.ts`），紧接着 append 带 `surfaceOp: { op: 'replace', … }` 的 `user/message`，两条之间不能有别的事件或 await。上游若改这个协议，`_runTurnMaintenance` 的落地段要对照着改。
- 喵切的两条线语义：`ratio` / `limit` 的 -1（设置页留空或填负数）是停用哨兵，单项停用就用另一单项，两项都停用整行不参与计算（`resolveLineThreshold` 返回 null，引擎按各线自己的 null 语义兜底：启动线 null = 0、停切线 null = 不停、单刀上限 null = 无限、指针门槛 null = 不指针切）。schemastery 没有 `.nullable()`，所以用 -1 而不是 null 进 Config schema。
- 喵树 `/ToT` 不是宿主命令名：`ctx.commands.register` 的正则只接受 `^[a-z][a-z0-9_-]*$`，中文别名表只覆盖 6 个内置命令。宿主注册 `tot`，`client/index.js` 用 `ctx.inject(['inputTriggers'], ...)` 注册 slash source 接管 `/ToT`、`/tot`、`/喵树` 并通过 `ctx.remote.commands.execute` 提交 `/tot ...`；客户端插件 inject 必须保留 `remote.commands`，`package.json` 的 `dsh.client.inject` 必须保留 `@deepseek-ai/dsh-api-remotes` 与 `@deepseek-ai/dsh-client-ui-input-trigger`。CLI 环境只有 `/tot`。
- 喵树依赖的时序假设：`agent/created` 早于 `startActivation.prompt` 投递；`agent.inject` 进入 next-step 队列并排在初始 prompt 之前；fork provider 的 seed 截到父 session 最后一个 `turn/end`。DSH 升级若改这些时序，第一方向上下文顺序会变，先跑 `tests/tot-core.test.mjs` 与手工 smoke，再检查 `plugin/tot.js` 的 `configureChild` / `runChild`。
- 喵树子 agent 默认用 `fork` provider（保留父上下文与 preset）；provider 未注册时回退 `spawn`（新上下文，但仍继承父 preset/权限）。两个 provider 都必须声明 continuable，因为规划层用保留 `childId` 的本地子 agent 与 `delivery: 'caller'`；`maxDepth` 按 `2 * max_exploration_depth + 1` 余量传绝对深度，防止 DSH 默认 `maxDepth: 1` 拦住嵌套层。
- 喵树 `max_cost` 当前未计量：DSH 的 `LlmModelInfo` / `tokenMeter` 没有模型价格或费用接口；`max_cost` 字段保留并在设置页与总结里说明。上游将来提供价格接口时，在 `plugin/tot-core.js` 的 `checkRunLimits` 与 `plugin/tot.js` 的 usage 统计处接入，并同步 `docs/ToT.md`。

## 修改步骤

1. 改协议：只改 `data/team/*.md`，不改代码；跑 `node --test tests/` 确认关键词断言仍然成立。
2. 改工具组合：改 `cordis.patch.yml` 对应 preset 段，同步更新 `tests/presets.test.mjs` 的文本断言。
3. 改模型控制：改 `plugin/route.js` 与 `tests/delegate.test.mjs`；保持「空字符串 = 继承」。
4. 改清理逻辑：改 `plugin/cleanup-core.js` 与 `tests/cleanup.test.mjs`；`plugin/cleanup.js` 只做工具注册与渲染。
5. 改设置页：改 `client/index.js`；保持 lazy-CJS 格式与 `settings.section` 注册，同步更新 `tests/client-bundle.test.mjs`。
6. 改译文：改 `data/*.json`；跑测试并查看漏翻报告。
7. 改 PTC 文案：改 `data/ptc.json`（`phrases` 整句、`patterns` 带动态数字、`ptcOnly` 规则句）；同步跑 `tests/plugin.ptc.test.mjs`。英文原句必须与上游源码逐字一致，否则不会命中。
8. 改 preset 可见性：官方 preset 可以在 `cordis.patch.yml` 末尾用 `- id: preset-standard` + `disabled: true` 禁用；恢复时删掉对应行。码农 / 探针 / 校验者是内部 preset，不能禁用。
9. 改合并读写文案：只改 `data/ptc.json` 的 `mergeReadWrite`（段落正文）与 `mergeReadWriteHint`（工具描述追加句）；它们不是英文句子的译文，所以不需要跟上游措辞对齐。改完跑 `tests/plugin.ptc.test.mjs`：那里钉了「必须点出 stale read 原文」「不能出现『并行』『绕过』」两条底线——这个指引的前提是**照做检查**，不是绕开它。
10. 改 git 身份：三段模板默认值、占位符与拼接规则在 `plugin/git-identity.js`，设置字段在 `plugin/team-config.js`，设置页三个输入框与文案在 `client/index.js`。改完跑 `tests/git-identity.test.mjs` 与 `tests/client-bundle.test.mjs`；占位符或默认值改名时同步 README 的表格。
11. 改喵切：切法与阈值合成在 `plugin/live-compact-core.js`（纯逻辑，跑 `tests/live-compact.test.mjs`），落地与宿主交互在 `plugin/live-compact.js`，Config schema 在 `plugin/team-config.js`，设置页在 `client/index.js`。卡片消息的字段（id / role / source / content）少一个都可能导致会话校验失败，改完务必确认 `checkpointMessage` 仍带 `randomUUID()` 的 id。
12. 改喵树：纯逻辑（配置默认值、排序/截断、`prior_failures` 上限、上下文模板、总结渲染）在 `plugin/tot-core.js`，跑 `tests/tot-core.test.mjs`；调度与 DSH 交互在 `plugin/tot.js`；配置 schema/getter 在 `plugin/team-config.js`；设置页与 `/ToT` 桥接在 `client/index.js`；同步更新 `tests/tot-plugin.test.mjs`、`docs/ToT.md` 与 README 的默认值表。改 `max_exploration_depth` / `max_score_rounds` 等默认值时，`tot-core.js`、`team-config.js`、`client/index.js` 三处与文档必须一致。

## 回滚

```sh
cd D:\zh-meow
git log --oneline
git reset --hard <基线提交>
```

profile 里 `@local/dsh-zh-meow` 是 link，回滚文件后重启宿主即可恢复。
