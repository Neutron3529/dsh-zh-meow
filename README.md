# 喵体中文

DSH 的「喵体中文」插件包：五个 agent preset、一个官方设置页分区，以及管家 / 码农 / 可行性探针 / 独立校验者的团队流程。默认走 PTC 编码模式（模型写 `run_code` 程序调工具），可在设置页一键切回原生模式。

# 安装方法

```
# 假设此文件夹与deepseek-harness文件夹同级
# cd 到deepseek-harness文件夹
gaming pnpm dsh plugin --profile web add ../dsh-zh-meow # 这样就完成了安装
# 这里以gaming开头的原因是，我推荐在沙箱环境中使用deepseek-harness（比如我直接用亲自包装了bwrap的，用于隔离游戏的gaming命令），后面就是比较传统的pnpm dsh plugin -- profile web add这种吟唱了。
# 由于这里不需要开本地反代，所以你没必要上什么类似NODE_USE_SYSTEM_CA=1之类的环境变量黑科技。但这玩意还是挺好用的。
# 之后你需要去deepseek-harness里面，把默认preset从标准调整成标准猫娘（标准猫娘插件会默认屏蔽标准模式，这不是什么坏事所以我没调这个行为）
```

## 五个 preset

| preset | 用途 |
|---|---|
| 喵体中文（`zh-meow`） | 默认，原版单体。适合简单任务 |
| 喵体中文·管家（`zh-meow-steward`） | 细化任务、调度码农与校验者、收尾清理；可读文件，不跑命令 |
| 喵体中文·码农（`zh-meow-coder`） | 内部 preset，由管家自动调用；也能手动选 |
| 喵体中文·可行性探针（`zh-meow-probe`） | 内部 preset，由管家自动调用；验证某条路是否可行 |
| 喵体中文·独立校验者（`zh-meow-verifier`） | 内部 preset，由管家自动调用；也能手动选 |

新建会话默认是原版「喵体中文」。要走团队流程，在会话开始前选「喵体中文·管家」。

码农、探针与校验者必须注册成独立 preset，子 agent 才能用 `agentPreset` 挂载它们；DSH 0.2.1-rc.3 的 preset registry 没有 hidden 字段，所以它们仍会出现在选择器里，只是名字标了「（内部）」。另外，本插件在 `cordis.patch.yml` 末尾禁用了不常用的官方 preset「标准 / PTC / 极简」；想恢复时删掉最后三行 `- id: preset-standard` 等即可。

## 设置页

打开「设置 → 喵体中文」，可以配置：

- **编码模式**：PTC 模式（默认开启）/ 原生模式。
- **上下文压缩（喵切）**：轮末小切的总开关与阈值，见下面的「上下文压缩」一节。
- **合并读写**（默认开启，只在 PTC 模式下生效）：写文件撞上 stale read 报错时，让模型在同一个 `run_code` 程序里重新读再写。
- **提交身份（git）**：模型执行 `git commit` 时使用的身份，拆成 `user.name` 与 `user.email`（email 再拆成 `@` 前后两半）。默认 `user.name` = `${model}.${effort}`、email = `${provider}@dsh.meow`；三段全留空表示不给模型任何 git 提交身份提示。
- **DeepSeek 前缀续写（Beta）**：总开关、动态 role 规则、OpenAI 兼容端点。
- **码农**：模型、思考强度。
- **独立校验者**：动态增删槽位；每个槽位可启用/停用，并配置模型、思考强度、校验模式。
- **交互声音提醒**（默认关闭）：开启后，AI 调用需要主人交互的工具或主会话结束时浏览器播放提示音，见下面的「交互声音提醒」一节。

模型与强度**留空表示继承** DSH 当前设置（子 agent 继承管家会话的 route / effort）。模型要覆盖时写成 `provider/model`，例如 `deepseek-official/deepseek-flash`。

两种校验模式：

- `two-round`：第一轮只给原版任务做初步判断，第二轮再给问答与复核要求。
- `one-shot`：一次拿到任务、问答、交付摘要与自检证据。

默认两个校验者：`v1` 强度 `high` 两轮、`v2` 强度 `max` 一次拿全。

没有启用校验者时，管家直接采用码农交付，并在汇报里注明未校验。

探针不读设置页：它继承管家会话的模型与强度，省掉一套只为一个轻角色存在的配置项。

### git 提交身份

身份拆成三个模板，各自在每次系统提示词组装时用当前会话的 route 与思考强度填充：

| 设置项 | 含义 | 默认值 | 渲染示例 |
|---|---|---|---|
| `git user` | `user.name` | `${model}.${effort}` | `deepseek-v4-pro.high` |
| `email 前半` | email 的 `@` 之前 | `${provider}` | `deepseek-official` |
| `email 后半` | email 的 `@` 之后 | `dsh.meow` | `dsh.meow` |

三段都可以写占位符：

| 占位符 | 英文别名 | 取值 |
|---|---|---|
| `${提供商}` | `${provider}` | 当前模型的路由 id，例如 `deepseek-official` |
| `${模型名}` | `${model}` | 当前模型 id，例如 `deepseek-v4-pro` |
| `${思考强度}` | `${effort}` | 本步的思考强度；没显式选过时用 adapter 声明的默认档 |

默认值渲染出来就是 `deepseek-v4-pro.high` 与 `deepseek-official@dsh.meow`。插件把它写成 `meow:git-identity` 段落，告诉模型：

- 主人明确指定 git 用户（`user.name` / `user.email`）时，用主人指定的身份；
- 没指定时，用设置里的身份，分列 `user.name` 与 `user.email`；
- 只用 `git -c user.name=… -c user.email=… commit` 对这一次提交生效，不改仓库或全局的 git 配置。

email 拼接时保证只有一个 `@`：前半里的 `@` 会换成短横线、后半里的 `@` 会去掉。任意一半留空时该 email 不产出（段落只写 `user.name`）；三段全空时段落被撤回，模型收不到任何 git 提交身份提示。拿不到 route 或默认强度时，对应占位符替换成空串；不认识的占位符原样保留。

管家没有 shell，提交由码农完成，所以它不注册这段；其余四个 preset 都有。

会话处于「仅可查看」（read-only）策略时，模型改不了文件、也提交不了，这段提示不注入；两个时机的提交提醒（轮次开始时 / 首次写入后）也一并跳过。切回 `workspace-write` 后自动恢复。

如果设置页是空白的：先刷新页面；仍然空白时打开浏览器开发者工具看 Console 与 Network，并把错误贴给维护者。设置页是手写的 lazy-CJS bundle，订阅绑定或本地化注册出问题时通常会在 Console 里留下堆栈。

## DeepSeek 前缀续写（Beta）

默认关闭。打开「设置 → 喵体中文 → DeepSeek 前缀续写（Beta）」后，插件会自动注册一个独立的 `deepseek-beta` 供应商，模型选择器里出现「DeepSeek Beta（前缀续写）」，包含 `deepseek-flash` 与 `deepseek-v4-pro`。选中它才会走这条路由；原版 `deepseek-official` 不受影响。

这条路由使用 OpenAI 兼容的 `https://api.deepseek.com/beta`，不是原版的 Anthropic Messages 端点。DeepSeek 的对话前缀续写只在 OpenAI 兼容的 `/beta/chat/completions` 上开放，所以不能只改原版 URL。

### 动态前缀规则

设置页的规则是一个可增删的数组，每条由 `role` 与 `reasoning_content` 组成。每次请求先取原版最后一条消息的 `role`，按数组顺序匹配：

- 命中且内容非空 → 在该请求的 messages 末尾追加：

  ```json
  { "role": "assistant", "content": "", "reasoning_content": "<规则内容>", "prefix": true }
  ```

- 规则内容留空 → 这个 role 被临时禁用。
- 没有命中 → 不追加；关闭思考（`reasoningEffort` 为 `off`）时也不追加。
- 请求带工具定义（`tools` 非空）→ 不追加，见下面的互斥说明。

默认两条规则：`user` → 「让我想想喵~」，`tool` → 「让我看看喵~」。以后要给新 role 加前缀，直接在设置页添加一行即可，不需要改代码；重复 role 时第一条生效。插入消息自身的 `role` 固定是 `assistant`，这是 DeepSeek prefix 续写的要求。

### 与工具调用互斥

DeepSeek Beta 不允许 `prefix: true` 与 tool 定义同时出现在一个请求里，否则返回：

```text
HTTP 400 Function call should not be used with prefix
```

DSH 的 agent 请求默认携带工具定义，所以这类请求会自动跳过前缀注入、正常走工具调用；只有不带工具的请求（例如纯文本生成）才会插入前缀。这是服务端限制：`tool_choice: "none"`、`tools: []`、关闭 thinking 都不能绕过，只有 `tools` 缺失或为空数组时才能使用 prefix。

### 缓存命中

服务器返回的 `reasoning_content` 是续写部分。插件会把它接在已发送的 `reasoning_content` 之后，作为 assistant 消息的完整 reasoning 存入会话历史；下一轮请求再把完整值作为 `reasoning_content` 回传，才能和服务器缓存里的完整消息对上。如果服务器返回的已经是完整内容（包含前缀），插件会去掉重复前缀，不会拼两次。

### 端点与凭据

- 端点默认 `https://api.deepseek.com/beta`，可在设置页修改；前缀续写必须使用 `/beta` 路径。
- 凭据复用 `DEEPSEEK_API_KEY`（设置 → 模型或启动环境）；没有 key 时请求会报 `MISSING_CREDENTIAL`。
- 首版只声明文本输入：图片会由 DSH 投影成占位文本，不发送 image_url。
- 关闭总开关会注销这个供应商；仍选着它的会话需要切回其它模型。

## 编码模式（PTC）

「设置 → 喵体中文 → 编码模式」默认开启 PTC 模式：模型不再逐个直接调工具，而是写一段 `run_code` 程序（TypeScript）在程序里用 `await tools.name(args)` 调工具。这样一次能把多步读文件、跑命令、grep 串起来，中间结果不进对话，只有程序打印或返回的内容成为工具结果。

关掉它则回到原生模式：每个工具单独一次调用，模型看到的是逐个工具 schema。

两种模式的行为差异与注意事项：

| | PTC 模式（默认） | 原生模式 |
|---|---|---|
| 模型可见的工具 | 只有 `run_code` + 生成的 SDK 声明 | 每个工具一个 schema |
| 中间结果 | 不进对话，需自己 `return` / `console.log` | 每次调用都进对话 |
| 工具描述 | 先生成中文 SDK 声明（`data/ptc.json` + 工具译文表） | 逐条中文 schema |

- 开关存在 `meow-team-config` 的 `ptc` 字段（volatile），**保存后下一轮生效**，不需要重启宿主。
- **管家固定原生模式**：它没有命令工具，而 PTC 的 `run_code` 程序能直接 `await import('node:fs')` / `node:child_process`，等于把「不跑命令、不改项目文件」的边界拆掉。所以设置页开关只对原版、码农、探针、校验者生效。
- 宿主没有挂 PTC runtime（`ptcRuntime` 服务），或 `@deepseek-ai/dsh-tool-executor-ptc` 加载失败时，自动退回原生模式，并在宿主日志里留一条警告——预设不会因此挂载失败。
- 把 `translateTools` 关掉时本插件不接管执行器，PTC 模式也就不会生效（工具描述保持原文）。
- PTC 下模型读到的中文文本包括：`run_code` 的工具与参数描述、`tools:ptc-only` 规则、生成的 TypeScript/Python SDK 声明与固定说明、sandbox 提权指引。这些英文原句的替换表在 `data/ptc.json`。
- `run_code` 里嵌套的子调用沿用同一套策略与审批：外层程序的 `sandbox_permissions` 只对那一次完整执行生效，嵌套工具仍各自走策略。
- **合并读写指引**（默认开启）：PTC 提示词里多一段 `tools:ptc-merge-rw`，说明写文件撞上 `cannot write "…": file changed since it was read — re-read the file, then retry` 时，就在同一个 `run_code` 程序里重新 `read` 再 `write`，不要把「读一次」和「写一次」拆成两次程序调用——拆开会让读到的全文进入对话，白白多一次全量缓存重传。`write` / `edit` 的 SDK 描述也各多一句同样的提醒。开关存在 `meow-team-config` 的 `mergeReadWrite` 字段（volatile），关掉后这段文字与那句提醒都不出现；原生模式本来没有这个指引，那里每条工具调用就是独立一轮，合并不起来。
- 注意：这条指引**不承诺绕过任何检查**。读一个别的文件不会让目标文件变得可写——新鲜度只认同一个路径的读取记录，`read(README.md)` 之后再 `write(test)` 照样会被 stale read 拦下。

## 上下文压缩（喵切）

「喵体中文」「码农」「管家」三个 preset 的压缩后端换成了本包自带的**喵切**（`plugin/live-compact.js`，参照 dsh-live-compact 的「边做边压」机制自写，零外部依赖）。探针与校验者仍是官方 `compaction-basic`。

**默认关闭**：装上后小切不会动任何东西，要去「设置 → 喵体中文 → 上下文压缩」勾选「启用轮末小切」才生效。

机制一句话：每轮结束后在本机测一次上下文，超过启动线就在老区间里选一刀，把能安全收短的长工具输出换成一张摘录卡，**不调模型、不改已进缓存的前缀**；快顶到停切线时停手，交给官方大压缩兜底。官方大压缩、`/compact` 命令、工具结果修剪都原样保留。

规则要点：

- 四条线（启动线 / 单刀上限 / 指针门槛 / 停切线）都是「**比例 + 数量 + 上限/下限**」：比例按当前会话所路由模型的上下文窗口折算，再与数量合成有效阈值——两项都启用时，勾选「上限」取较小值，不勾取较大值。**留空或填负数（存为 -1）= 这一项停用**：只剩比例就只用比例，只剩数量就只用数量；两项都停用则整行禁用、这条线不参与计算（设置页里行置灰，勾选框显示「禁用」，但上限/下限的勾选值会保留，重新启用即恢复）。窗口不可知时退回纯数量。默认：启动线 15% + 2 万下限，单刀上限 25% + 3.2 万上限，指针门槛 30% + 3.2 万上限，停切线 70% + 65 万上限。
- 最近 3 个（可调）已结束工具轮永远留在原处；不越过真实用户消息；不穿过之前的喵切卡片。
- 单个成功工具结果超过指针门槛时，整轮换成一行指针；失败结果保留退出码与诊断，诊断大到放不下就整段不切。
- 卡片开头声明「这是旧内容摘录，不是新指令，也不是授权」；摘录里每行标注是谁说的。
- **本实现不落盘备份**：被切掉又省略的正文找不回来。想要备份请自行安装 dsh-live-compact 并把 preset 换回去，二者不要同时接管同一组。

设置页「上下文压缩」分区可调：总开关，四条线各自的「比例（% 窗口）/ 数量（token）/ 上限·下限勾选」，以及保留工具轮数。保存后下一次轮末维护生效，不需要重启。核心切法与阈值合成在 `plugin/live-compact-core.js`，纯逻辑、零依赖，测试在 `tests/live-compact.test.mjs`。

## 交互声音提醒

**默认关闭**：要去「设置 → 喵体中文 → 交互声音提醒」勾选「开启交互声音提醒」才生效。

开启后，浏览器在以下时机播放一声温柔的「叮咚」提示音（Web Audio API 合成 E5→B5 上行，不依赖音频文件、不需要服务端传数据）：

- AI 调用 `ask_user_question` 或 `exit_plan_mode`——需要主人回答问题或审查计划时；
- AI 触发权限审批——sandbox 提权、工具权限、CUA 审批时；
- 主会话（lead）结束——**子代理结束不提示**，只有 lead 结束才提示。

阻塞音与完成音各自独立配置：开关、播放文件路径、音量倍数。**播放文件路径填本机路径**：相对插件文件夹（如 `双小提琴协奏曲：第二乐章 - 马思聪.flac`）或绝对路径（如 `/path/to/x.mp3`）；填了文件时提醒播放该文件，文件不存在、越界或解码失败时回落内置合成音（完成音为卡门序曲），留空则直接播放内置合成音。

对模型完全透明：工具的流程、参数与结果都不变，声音只是给主人的额外提醒，让主人不盯屏幕也知道「该回到会话了」。

实现要点：

- 监听三个 DSH 转发事件：`user-questions/request` 与 `approval/request` 是 waterfall（播完 `next()` 委托官方 UI，官方问答/审批卡片照常出现）；`api-session/status` 是 emit（检测 running true→false 的转变）。
- 主会话过滤：用 `api-session/added`（只发布 lead 会话，子代理不发布）维护主会话集合，`api-session/status` 只提示集合内的会话，子代理保持安静。插件刚加载还没学到集合时宁可多播不漏播主会话。
- 去抖 500ms：一次交互可能同时触发多个事件，不重复播放、不叠音。
- 开关读 volatile 配置 `soundEnabled`（`plugin/team-config.js`），保存即时生效，不需要重启宿主。
- 本机音频文件服务：Host 入口（`index.js`，裸包名顶层行）用 `ctx.inject(['webServer'], ...)` 延迟注册 `/meow-audio` prefix route（`plugin/audio-server.js` 负责路径解析与 MIME；相对路径限定在插件文件夹内，防 `../` 与符号链接逃逸；绝对路径允许任意路径，属本机个人工具）。注册放顶层条目而不是 preset 作用域：五个 preset 都挂 `zh-meow-localizer`，放 preset 里会重复注册同一路由，webserver 对 duplicate 路径直接抛错。浏览器半侧 fetch `/meow-audio/<encodeURIComponent(path)>`，非 2xx 或解码失败一律回落合成音。
- 浏览器音频策略阻止或 AudioContext 不可用时静默降级，绝不影响交互本身。

生效方式：客户端代码（`client/index.js`）改动后刷新页面即可；服务端代码（`index.js`、`plugin/audio-server.js`）与服务端配置字段（`plugin/team-config.js`）改动需要重启宿主（`dsh web`）才会重新加载。

## 角色边界

| 角色 | 读 | 写 | 跑命令 | 职责 |
|---|---|---|---|---|
| 管家 | 可以（只到「能写清任务」为止） | 只写 `.meow-team/` | 不能 | 细化任务、调度、收尾清理 |
| 码农 | 可以 | 可以 | 可以 | 实现、自检、交付 |
| 探针 | 可以 | 可以（限实验目录） | 可以 | 只回答「这条路行不行」 |
| 校验者 | 可以 | 不能 | 可以 | 只读复核，输出三态结论 |

管家读文件是为了把任务写准，不是替码农做设计：读入口、读配置、读目录，不追实现细节、不做实现分析，也不把代码粘进任务文件。这样它的上下文里不会塞满实现细节，主人批准的仍然是任务本身。

管家没有 shell：收尾删除走窄工具 `meow_cleanup`，只删 `.meow-team/<task-id>/` 与显式列出的未跟踪临时路径。`extraPaths` 会拒绝 `.git` 与被版本控制跟踪的文件，所以「删掉任务相关文件」这条路是堵死的。

## 团队流程

1. 管家先澄清任务，再用 `read` / `grep` / `glob` 确认路径、入口、命名与既有约定。
2. 需要验证「这条路能不能走」时，管家派 `subagent_probe`：一次一件事，回结论与证据。
3. 管家写 `.meow-team/<task-id>/01-task.md`，用 `present` + `ask_user_question` 请主人确认。
4. 管家调用 `subagent_coder` 派发码农。
5. 码农实现、自检、写 `20-handoff-<n>.md`；需要主人决定的问题通过 `send_message` 问管家。
6. 管家按设置清单，在同一轮里调用 `subagent_verifier` 开启全部校验者。
7. 全部 `PASS` 才进入收尾；`FAILED` 回传码农，`AMBIGUOUS` 回传主人。
8. 管家用 `meow_cleanup` 清理本次任务记录（先 `dryRun` 看清单，可用 `keep` 保留几份证据），再向主人汇报。

## 喵树（/ToT）

`/ToT <需求>` 让当前主 agent 当探索层：先检查环境、配置与可行方向，然后调用
`score_directions` 提交带分数的方向与本轮交接摘要（`handoff_summary`）。插件里的喵树规划层
是唯一调度器，按配置顺序逐个打开执行层子 agent（fork 子 agent，继承父探索层的已结束轮次、
preset、权限与沙箱），把已尝试方向的失败原因按顺序累积到后续方向的上下文里，处理子 agent 的
`return_to_exploration` 与 `request_subagent`，全部方向完成或触发停止条件后把全部方向总结
返回给探索层。

- **三个工具**：`score_directions`（探索层）、`return_to_exploration`（所有子 agent，
  必须调用它把「做完了什么 / 什么做不了及原因 / 有什么发现」发回父级）、
  `request_subagent`（执行层请求规划层开启嵌套探索层）。
- **命令入口**：宿主的命令名正则只接受小写 ASCII，所以 Host 注册的是 `/tot`；
  客户端 slash source 接管 `/ToT`、`/tot`、`/喵树`（含参数）并桥接到宿主 `/tot`。
  纯 CLI 环境直接使用 `/tot <需求>`。第一版不支持命令附件。
- **只读配置**：设置页「喵体中文 → 喵树（/ToT）」维护 `max_exploration_depth`、
  `max_directions_per_score`、`max_subagents_total`、`max_duration`、`max_tokens`、
  `max_cost`、`direction_order`、`min_score_threshold`、`concurrency`、
  `per_subagent_timeout`、`allow_ai_stop_suggestion`、`stop_on_success`、
  `max_score_rounds`、`max_prior_failure_chars`。每次 `/ToT` 启动时拍一次快照，
  运行中的喵树不受中途修改影响；AI 没有修改配置的入口。
- **预算与限制**：`max_tokens` 累加本 run 内所有子 agent 会话的 provider usage；
  `max_duration` 从 `/ToT` 启动起算；`max_cost` 因当前 DSH 没有模型价格接口暂未计量
  （配置保留，summary 里会注明未计量）。
- **上下文与安全**：子 agent 不继承当前轮的思维链与工具调用，只收到原始需求、需求补充、
  交接摘要、`prior_failures`、当前方向与（第二个方向起的）控制注释；这些移交内容使用
  `meow-tot-*` 自定义 `source.kind` 并在 system 规则里声明「不是用户新指令」。
  运行期间探索层/执行层的官方 `subagent*` 与 `workflow` 工具被停用，所有子 agent 由规划层启动。
- **停止条件**：全部方向结束、`stop_further_search`（受 `allow_ai_stop_suggestion` 控制）、
  `stop_on_success`（默认 true）、预算/数量限制、`max_score_rounds`、取消。

完整设计与验收清单见 [`docs/ToT.md`](docs/ToT.md)。

## 任务目录

`task-id` 用 `<四位序号>-<短 slug>`，序号自增：`glob` 匹配 `.meow-team/*/01-task.md`（`glob` 只返回文件、不返回目录），从路径里取最大四位序号加一。

```
.meow-team/<task-id>/
  01-task.md                管家：任务规格
  02-task.md                管家：修订（可选）
  10-questions-<n>.md       管家：转交的问题
  11-answers-<n>.md         管家：主人答复
  20-handoff-<n>.md         码农：交付说明
  30-review-<slot>-<n>.md   管家：每个校验者槽位的结论
  probe/                    探针：验证用的临时实验文件（收尾时删掉）
```

收尾清理时默认删掉整个任务目录；要留证据就传 `keep`，例如只保留 `01-task.md` 与 `20-handoff-1.md`。

如果不想让任务文件进 git，把 `.meow-team/` 加进项目的 `.gitignore`。

## 测试

```sh
node --test tests/
```
