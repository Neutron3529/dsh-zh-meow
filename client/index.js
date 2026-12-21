/**
 * 喵体中文的设置页（浏览器半侧）。
 *
 * 这是一个手写的 lazy-CJS 客户端 bundle：DSH 的客户端模块系统加载
 * `./client` 导出后，只执行 factory 注册，模块副作用在物化时运行。这里不依赖
 * 任何构建工具，也不引用第三方全家桶，只使用基座的 `react` 与官方
 * `settings.section` / `configForms` 能力。
 *
 * 页面读写 profile 顶层条目 `meow-team-config` 的 volatile 字段：
 *   - `ptc`（编码模式：PTC / 原生）
 *   - `liveCompact`（喵切：轮末小切的总开关与阈值）
 *   - `coder.model` / `coder.effort`
 *   - `verifiers[]`（id、enabled、model、effort、mode）
 *
 * 模型与强度留空表示继承父 agent；保存即时生效。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-zh-meow',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const NS = 'settings.meowTeam'
    const ENTRY_ID = 'meow-team-config'
    const EFFORTS = ['', 'off', 'low', 'high', 'max']
    const DEFAULT_PREFIX_RULES = [
      { role: 'user', reasoning_content: '让我想想喵~' },
      { role: 'tool', reasoning_content: '让我看看喵~' },
    ]
    const DEFAULT_GIT_IDENTITY = {
      userName: '${model}.${effort}',
      emailLocal: '${provider}',
      emailDomain: 'dsh.meow',
    }
    // 与 plugin/live-compact-core.js 的 DEFAULT_LIVE_COMPACT 保持一致。
    // 四条线都是「比例 + 数量 + 上限/下限」；比例按当前模型上下文窗口折算。
    // 存储层面 -1 是停用哨兵（设置页留空/填负数）；默认值全部处于启用状态。
    const DEFAULT_LIVE_COMPACT = {
      enabled: false,
      keepRounds: 3,
      summarizeMode: 'model',
      min: { ratio: 0.15, limit: 20000, isCap: false },
      chunkMax: { ratio: 0.25, limit: 32000, isCap: true },
      pointer: { ratio: 0.3, limit: 32000, isCap: true },
      stop: { ratio: 0.7, limit: 650000, isCap: true },
    }
    // 与 plugin/tot-core.js 的 DEFAULT_TOT_CONFIG 保持一致。
    const DEFAULT_TOT_CONFIG = {
      max_exploration_depth: 3,
      max_directions_per_score: 10,
      max_subagents_total: 32,
      max_duration: 0,
      max_tokens: 0,
      max_cost: 0,
      direction_order: 'score_desc',
      min_score_threshold: 0,
      concurrency: 1,
      per_subagent_timeout: 0,
      allow_ai_stop_suggestion: true,
      stop_on_success: true,
      max_score_rounds: 1,
      max_prior_failure_chars: 4000,
    }

    // 喵切设置入口暂时隐藏：压缩力度仍在打磨（当前实现每轮只切一刀、
    // 单刀上限偏小，压制不住上下文增长）。先把设置页的「上下文压缩」分区
    // 收起来，引擎侧 enabled 默认 false 不会切。日后打磨好，把下面这行改回
    // true 即可恢复入口，其余代码原样保留。
    const SHOW_LIVE_COMPACT_SECTION = false

    const DICTS = {
      zh: {
        title: '喵体中文',
        note: '这里的配置对团队流程生效；保存后下一轮对话就会使用新配置。模型与强度留空表示继承 DSH 当前设置。',
        executor: '编码模式',
        ptc: 'PTC 模式（模型写 run_code 程序来调工具）',
        ptcHint: '默认开启：模型把多次工具调用写进一段程序，中间结果不占对话上下文。关掉则逐次直接调用工具。管家固定用原生模式（它没有命令工具，PTC 的 Node 能力会绕开它的边界）。宿主没有挂 PTC runtime 时自动退回原生模式。切换在下一轮生效。',
        mergeReadWrite: '合并读写（先读后写放进同一个 run_code 程序）',
        mergeReadWriteHint: '默认开启且只在 PTC 模式下生效：写文件撞上「file changed since it was read」这条 stale read 报错时，提示词会让模型就在同一个 run_code 程序里重新读、再写一次，而不是拆成「这一轮先读一条、下一轮再写一条」两次调用——拆开会让读到的全文进入对话，白白多一次全量缓存重传。写文件类工具的 SDK 描述也会多一句同样的提醒。关掉后这段指引与那句提醒都不再出现，其余行为不变。',
        deepseekPrefix: 'DeepSeek 前缀续写（Beta）',
        deepseekPrefixEnable: '启用前缀续写供应商',
        deepseekPrefixHint: '开启后，模型选择器会出现「DeepSeek Beta（前缀续写）」供应商；需要在会话模型选择器里选中它。使用 DEEPSEEK_API_KEY。关闭后该供应商会被移除，已选它的会话需要切回其它模型。',
        deepseekPrefixRules: '前缀规则',
        deepseekPrefixRulesHint: '每次请求先匹配原版最后一条消息的 role；命中后在该请求末尾追加一条 assistant 前缀消息。规则按顺序匹配，重复 role 时第一条生效；内容留空表示该 role 不插入。',
        deepseekPrefixToolsHint: 'DeepSeek 目前不允许工具定义与前缀续写同时出现（会返回 400 Function call should not be used with prefix）。带工具的 agent 请求会自动跳过前缀且不报错；无工具请求仍按规则插入。',
        deepseekPrefixRole: 'role',
        deepseekPrefixReasoning: 'reasoning_content',
        deepseekPrefixRolePlaceholder: 'user / tool / system / assistant / developer',
        deepseekPrefixReasoningPlaceholder: '例如：让我想想喵~',
        deepseekPrefixAddRule: '添加规则',
        deepseekPrefixRemoveRule: '删除',
        deepseekPrefixEmptyRules: '未配置规则：不会插入前缀。',
        deepseekPrefixBaseURL: '端点',
        deepseekPrefixBaseURLPlaceholder: 'https://api.deepseek.com/beta',
        deepseekPrefixBaseURLHint: '前缀续写必须使用 /beta 端点；留空回退默认值。',
        steward: '管家',
        stewardHint: '模型与强度继承 DSH 当前设置（在会话模型选择器里修改）。',
        coder: '码农',
        verifiers: '独立校验者',
        add: '添加校验者',
        remove: '删除',
        enabled: '启用',
        model: '模型',
        effort: '强度',
        mode: '模式',
        inherit: '（继承）',
        modelPlaceholder: '留空 = 继承（或写 provider/model）',
        emptyVerifiers: '未启用校验者：管家会直接采用码农交付。',
        unavailable: '设置服务不可用，无法读取配置。',
        loading: '正在读取配置…',
        saveFailed: '保存失败，请重试。',
        modeTwoRound: '两轮（先任务后问答）',
        modeOneShot: '一次拿全',
        liveCompact: '上下文压缩（喵切）',
        liveCompactEnabled: '启用轮末小切（默认关闭）',
        liveCompactHint: '开启后，每轮结束后在本机检查上下文：超过启动线时，把老区间里能安全收短的长工具输出换成一张摘录卡，不调模型、不改已缓存的前缀。最近几轮工具结果和真实用户消息永远不会被切；超过停切线时交给官方大压缩。原版、码农、管家三个 preset 生效；探针与校验者仍用官方压缩。',
        liveCompactNoBackup: '注意：本实现不落盘备份被切掉的原文，省略的正文找不回来。',
        liveCompactSummarizeMode: '摘要方式',
        liveCompactSummarizeModel: '模型摘要（调 LLM 区分需求/反馈）',
        liveCompactSummarizeRules: '纯规则摘录（零成本）',
        liveCompactSummarizeModeHint: '模型摘要：切的时候调 LLM 判断用户消息是「增加需求」还是「思维反馈」，需求保留成独立消息，反馈与思考压缩进卡片；模型失败时自动回退纯规则摘录。纯规则摘录：不调模型，按固定规则压缩，零成本。',
        liveCompactThresholds: '阈值参数',
        liveColLine: '阈值',
        liveColRatio: '比例（% 窗口）',
        liveColLimit: '数量（token）',
        liveColBound: '合成方式',
        liveBoundCap: '上限（取小）',
        liveBoundFloor: '下限（取大）',
        liveBoundRatioOnly: '使用比例',
        liveBoundLimitOnly: '使用数量',
        liveBoundOff: '禁用',
        liveCompactMin: '启动线',
        liveCompactKeepRounds: '保留工具轮数',
        liveCompactChunkMax: '单刀上限',
        liveCompactPointer: '指针门槛',
        liveCompactStop: '停切线',
        liveCompactKeepRoundsHint: '最近 N 个已结束工具轮永远留在原处。',
        liveCompactThresholdsHint: '每条线 = 比例 × 当前模型上下文窗口，再和数量合成有效阈值：比例与数量都启用时，勾选「上限」取较小值，不勾取较大值。留空或填负数（存为 -1）= 这一项停用：只剩比例就只用比例，只剩数量就只用数量；两项都停用则整行禁用、不参与计算（行置灰，勾选框显示「禁用」，但上限/下限的勾选值会保留，重新启用即恢复）。窗口不可知时退回纯数量。启动线：上下文达到它就开始检查。单刀上限：一刀最多包含的 token 数。指针门槛：单个成功工具结果超过它就只留一行指针。停切线：超过它就停止小切，交给官方大压缩。',
        gitIdentity: '提交身份（git）',
        gitUserName: 'user.name',
        gitEmail: 'user.email',
        gitEmailLocal: '前半',
        gitEmailDomain: '后半',
        gitIdentityHint: '模型执行 git commit 时用这个身份；主人当场指定了 git 用户就按主人说的。三段都可以写占位符 ${提供商} / ${模型名} / ${思考强度}（也认 ${provider} / ${model} / ${effort}），每次组装按当前模型与思考强度填充。三段全留空 = 不给模型任何 git 提交身份提示。',
        gitNoRepo: '无仓库',
        commitReminderLabel: '提交提醒：',
        reminderTurnStart: '轮次开始时',
        reminderFirstWrite: '首次写入后',
        gitSeatHint: '显示当前工作区的 git 分支或仓库状态。勾选后，对应时机检测到工作区有未提交修改时，会提醒模型先提交再继续（同一批修改只提醒一次）。轮次开始时：每轮对话开始；首次写入后：模型 write/bash 改动工作区后。',
        gitBranchDisplay: '显示 git 分支',
        gitBranchDisplayHint: '关闭后输入框 git 指示器不再显示当前分支（提交提醒开关保留）。',
        commitReminderEnabled: '注入提交提醒',
        commitReminderEnabledHint: '提交提醒总开关：关闭后「轮次开始时」「首次写入后」两个时机都不再向模型注入提交提醒。',
        sound: '交互声音提醒',
        blockingSound: '阻塞音提醒（需要用户交互时）',
        completionSound: '完成音提醒（主会话结束时）',
        soundEnabled: '开启',
        soundFile: '播放文件路径',
        soundFileHint: '可选。填本机音频文件路径：相对插件文件夹（如 双小提琴协奏曲：第二乐章 - 马思聪.flac）或绝对路径（如 /path/to/x.mp3）；提醒时播放该文件，文件不存在、越界或解码失败时回落内置合成音（完成音为卡门序曲）。留空播放内置默认合成音。',
        soundVolume: '音量倍数',
        soundVolumeHint: '提醒音的音量倍数（0.1～4），默认 2。1.0 恰好是浏览器满幅度（不裁剪）；嫌小时可超过 1.0 触发裁剪增益加音量，小于 1.0 降低。',
        soundHint: '阻塞音在 AI 调用需要主人交互的工具（ask_user_question、exit_plan_mode、权限审批）时播放；完成音在主会话结束时播放。子代理结束不提示，只有主会话（lead）结束才提示。对模型完全透明：工具的流程、参数与结果都不变。',
        soundReloadHint: '开关即时生效，不需要刷新或重启宿主；插件代码改动后刷新页面即可生效。',
        tot: '喵树（/ToT）',
        totHint: '喵树状态机参数由主人维护，AI 只读执行；每次 /ToT 启动时拍一次快照，运行中的喵树不受中途修改影响。时长单位为毫秒，0 = 不限制；max_tokens / max_cost / min_score_threshold 为 0 时按不启用处理（score 范围 0..100）。',
        totMaxCostHint: '当前 DSH 未提供模型价格接口，max_cost 暂不生效，只在总结里注明未计量。',
        totMaxExplorationDepth: '探索层层数上限（root 为第 1 层）',
        totMaxDirectionsPerScore: '每轮最多方向数',
        totMaxSubagentsTotal: '子 agent 总数上限',
        totMaxDuration: '总时长预算（毫秒，0=不限）',
        totMaxTokens: 'token 预算（0=不限）',
        totMaxCost: '费用预算（0=不限，当前未计量）',
        totDirectionOrder: '方向排序',
        totOrderDesc: '分数从高到低（同分稳定）',
        totOrderAsc: '分数从低到高（同分稳定）',
        totMinScoreThreshold: '最低派发分数（0=不过滤）',
        totConcurrency: '并发数（1=串行）',
        totPerSubagentTimeout: '单个子 agent 超时（毫秒，0=不限）',
        totAllowAiStopSuggestion: '采纳 stop_further_search 建议',
        totStopOnSuccess: '某方向成功后停止后续方向',
        totMaxScoreRounds: '探索层最多轮数',
        totMaxPriorFailureChars: 'prior_failures 字符上限',
      },
      en: {
        title: 'Meow Chinese',
        note: 'Applies to the team workflow. Leave model or effort empty to inherit the DSH setting; the next turn picks up saved changes.',
        executor: 'Coding mode',
        ptc: 'PTC mode (the model writes run_code programs to call tools)',
        ptcHint: 'On by default: the model folds several tool calls into one program, so intermediate results stay out of the conversation. Turn it off to call tools one by one. The steward always uses native mode (it has no shell, and PTC Node access would bypass its boundaries). Without a PTC runtime the plugin falls back to native mode. Changes apply on the next turn.',
        mergeReadWrite: 'Merge read and write into one run_code program',
        mergeReadWriteHint: 'On by default, PTC mode only: when a write hits the "file changed since it was read" stale-read error, the prompt tells the model to re-read and write again inside the same run_code program, instead of splitting it into one read call this turn and one write call the next — a split pushes the whole file text into the conversation and costs a full context re-upload. Write tools also gain one extra sentence in their SDK description. Turning it off removes both the section and that sentence; nothing else changes.',
        deepseekPrefix: 'DeepSeek prefix completion (Beta)',
        deepseekPrefixEnable: 'Enable the prefix-completion provider',
        deepseekPrefixHint: 'When enabled, a "DeepSeek Beta (prefix completion)" provider appears in the model picker; select it in the session model picker. Uses DEEPSEEK_API_KEY. Turning it off removes the provider; sessions still using it must switch back.',
        deepseekPrefixRules: 'Prefix rules',
        deepseekPrefixRulesHint: 'Each request matches the role of the original last message; a matching rule appends an assistant prefix message at the end of that request. Rules match in order; the first duplicate role wins. An empty reasoning_content disables that role.',
        deepseekPrefixToolsHint: 'DeepSeek currently rejects prefix completion together with tool definitions (HTTP 400 "Function call should not be used with prefix"). Requests that declare tools skip the prefix automatically and do not error; tool-free requests still insert it.',
        deepseekPrefixRole: 'role',
        deepseekPrefixReasoning: 'reasoning_content',
        deepseekPrefixRolePlaceholder: 'user / tool / system / assistant / developer',
        deepseekPrefixReasoningPlaceholder: 'e.g. 让我想想喵~',
        deepseekPrefixAddRule: 'Add rule',
        deepseekPrefixRemoveRule: 'Remove',
        deepseekPrefixEmptyRules: 'No rules: no prefix will be inserted.',
        deepseekPrefixBaseURL: 'Endpoint',
        deepseekPrefixBaseURLPlaceholder: 'https://api.deepseek.com/beta',
        deepseekPrefixBaseURLHint: 'Prefix completion requires the /beta endpoint; leave empty to use the default.',
        steward: 'Steward',
        stewardHint: 'Model and effort inherit the current DSH session setting (change it in the session model picker).',
        coder: 'Coder',
        verifiers: 'Independent verifiers',
        add: 'Add verifier',
        remove: 'Remove',
        enabled: 'Enabled',
        model: 'Model',
        effort: 'Effort',
        mode: 'Mode',
        inherit: '(inherit)',
        modelPlaceholder: 'Empty = inherit (or provider/model)',
        emptyVerifiers: 'No verifier enabled: the steward will accept the coder\'s delivery directly.',
        unavailable: 'Settings service unavailable.',
        loading: 'Loading settings…',
        saveFailed: 'Save failed. Try again.',
        modeTwoRound: 'Two rounds (task first, answers later)',
        modeOneShot: 'One shot (everything at once)',
        liveCompact: 'Context compaction (meow cut)',
        liveCompactEnabled: 'Enable end-of-turn mini cuts (off by default)',
        liveCompactHint: 'When enabled, after each turn the plugin checks the context locally: past the start line it swaps long tool outputs in older spans for an excerpt card — no model call, and the cached prefix is never rewritten. The newest tool rounds and genuine user messages are never cut; past the stop line the official big compaction takes over. Applies to the vanilla, coder, and steward presets; probe and verifier keep the stock compaction.',
        liveCompactNoBackup: 'Note: this implementation keeps no backup of cut text; omitted content cannot be recovered.',
        liveCompactSummarizeMode: 'Summarization mode',
        liveCompactSummarizeModel: 'Model summary (LLM tells needs/feedback apart)',
        liveCompactSummarizeRules: 'Rule-based excerpt (zero cost)',
        liveCompactSummarizeModeHint: 'Model summary: the cut calls the LLM to tell whether a user message adds a requirement or is feedback; needs are kept as standalone messages, feedback and thinking go into the card. Falls back to rule-based excerpt on failure. Rule-based: no model call, compresses by fixed rules, zero cost.',
        liveCompactThresholds: 'Thresholds',
        liveColLine: 'Line',
        liveColRatio: 'Ratio (% of window)',
        liveColLimit: 'Limit (tokens)',
        liveColBound: 'Combines as',
        liveBoundCap: 'Cap (smaller wins)',
        liveBoundFloor: 'Floor (larger wins)',
        liveBoundRatioOnly: 'Uses ratio',
        liveBoundLimitOnly: 'Uses limit',
        liveBoundOff: 'Disabled',
        liveCompactMin: 'Start line',
        liveCompactKeepRounds: 'Kept tool rounds',
        liveCompactChunkMax: 'Max cut size',
        liveCompactPointer: 'Pointer threshold',
        liveCompactStop: 'Stop line',
        liveCompactKeepRoundsHint: 'The newest N finished tool rounds always stay in place.',
        liveCompactThresholdsHint: 'Each line = ratio x the current model context window, combined with the limit: when both are active, "cap" checked takes the smaller value, unchecked the larger. Empty or negative (stored as -1) disables that side: ratio left = ratio only, limit left = limit only; both disabled = the whole line is out of the calculation (row dims, checkbox reads "Disabled", but the cap/floor value is kept and returns when re-enabled). Unknown window falls back to the plain limit. Start line: checking begins once the context reaches it. Max cut size: the most tokens one cut may cover. Pointer threshold: a single successful tool result above it is reduced to one pointer line. Stop line: above it mini cuts stop and the official big compaction takes over.',
        gitIdentity: 'Commit identity (git)',
        gitUserName: 'user.name',
        gitEmail: 'user.email',
        gitEmailLocal: 'local part',
        gitEmailDomain: 'domain',
        gitIdentityHint: 'The identity the model uses for git commit; an explicit git user from the user wins. All three fields accept ${提供商} / ${模型名} / ${思考强度} (also ${provider} / ${model} / ${effort}), filled with the current model and reasoning effort at assembly time. Leave all three empty = no git commit identity guidance at all.',
        gitNoRepo: 'No repository',
        commitReminderLabel: 'Commit reminder: ',
        reminderTurnStart: 'At turn start',
        reminderFirstWrite: 'After first write',
        gitSeatHint: 'Shows the current workspace git branch or repository status. When checked, at the corresponding moment the model is reminded to commit uncommitted changes before continuing (once per batch). At turn start: the beginning of each turn; after first write: after the model uses write/bash.',
        gitBranchDisplay: 'Show git branch',
        gitBranchDisplayHint: 'When off, the input git indicator hides the current branch (the commit reminder toggles stay).',
        commitReminderEnabled: 'Inject commit reminder',
        commitReminderEnabledHint: 'Master switch for commit reminders: when off, neither "at turn start" nor "after first write" injects a reminder into the model.',
        sound: 'Interaction sound alerts',
        blockingSound: 'Blocking alert (when the user is needed)',
        completionSound: 'Completion alert (when the main session ends)',
        soundEnabled: 'Enable',
        soundFile: 'Playback file path',
        soundFileHint: 'Optional. A local audio file path, relative to the plugin folder (e.g. 双小提琴协奏曲：第二乐章 - 马思聪.flac) or absolute (e.g. /path/to/x.mp3); when set, the alert plays this file, and falls back to the built-in synth (Carmen Prelude) if the file is missing, out of bounds, or undecodable. Leave empty to play the built-in default synth.',
        soundVolume: 'Volume multiplier',
        soundVolumeHint: 'Alert volume multiplier (0.1–4), default 2. 1.0 is exactly browser full-scale (no clipping); go above 1.0 to clip for extra loudness, below 1.0 to lower.',
        soundHint: 'The blocking alert plays when the AI calls a tool that needs the user (ask_user_question, exit_plan_mode, permission approvals); the completion alert plays when the main session ends. Subagent completion never alerts; only the main (lead) session ending does. Fully transparent to the model: tool flow, parameters and results are unchanged.',
        soundReloadHint: 'The toggle takes effect immediately; plugin code changes need only a page refresh.',
        tot: 'Meow tree (/ToT)',
        totHint: 'The /ToT state-machine settings are maintained by the user; the AI only reads them. A snapshot is taken when each /ToT starts, so mid-run edits do not affect a running tree. Duration is in milliseconds; 0 = unlimited. max_tokens / max_cost / min_score_threshold use 0 as disabled (scores are 0..100).',
        totMaxCostHint: 'DSH currently provides no model pricing API, so max_cost is not enforced and is reported as unmetered in summaries.',
        totMaxExplorationDepth: 'Max exploration depth (root is layer 1)',
        totMaxDirectionsPerScore: 'Max directions per round',
        totMaxSubagentsTotal: 'Max subagents total',
        totMaxDuration: 'Total duration budget (ms, 0=unlimited)',
        totMaxTokens: 'Token budget (0=unlimited)',
        totMaxCost: 'Cost budget (0=unlimited, currently unmetered)',
        totDirectionOrder: 'Direction order',
        totOrderDesc: 'Score high to low (stable ties)',
        totOrderAsc: 'Score low to high (stable ties)',
        totMinScoreThreshold: 'Minimum score to dispatch (0=off)',
        totConcurrency: 'Concurrency (1=serial)',
        totPerSubagentTimeout: 'Per-subagent timeout (ms, 0=unlimited)',
        totAllowAiStopSuggestion: 'Accept stop_further_search suggestions',
        totStopOnSuccess: 'Stop later directions after a success',
        totMaxScoreRounds: 'Max exploration rounds',
        totMaxPriorFailureChars: 'prior_failures char limit',
      },
    }

    const inputStyle = {
      minWidth: '220px',
      padding: '4px 8px',
      border: '1px solid rgba(127,127,127,0.45)',
      borderRadius: '6px',
      background: 'transparent',
      color: 'inherit',
      fontSize: '13px',
    }
    const selectStyle = { ...inputStyle, minWidth: '110px' }
    const rowStyle = { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }
    const labelStyle = { fontSize: '12px', opacity: 0.75 }
    const hintStyle = { fontSize: '12px', opacity: 0.65, lineHeight: 1.5 }
    const sectionStyle = {
      display: 'grid',
      gap: '10px',
      padding: '12px 14px',
      border: '1px solid rgba(127,127,127,0.22)',
      borderRadius: '10px',
    }
    const titleStyle = { fontSize: '13px', fontWeight: 600 }
    const buttonStyle = {
      padding: '4px 10px',
      border: '1px solid rgba(127,127,127,0.45)',
      borderRadius: '6px',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
      fontSize: '12px',
    }
    // 输入框 git 指示器：贴在权限排旁的小标签，文案不换行、整体半透明弱化。
    const gitSeatStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      fontSize: '12px',
      lineHeight: '20px',
      color: 'inherit',
      opacity: 0.82,
      whiteSpace: 'nowrap',
      padding: '0 2px',
    }
    const gitCheckboxStyle = {
      margin: 0,
      cursor: 'inherit',
      accentColor: 'currentColor',
    }
    // 单个「标签 + checkbox」项：横向紧贴，整体可点击。
    const gitSeatItemStyle = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      cursor: 'pointer',
    }

    /**
     * 订阅共享设置表单。
     *
     * `configForms.get()` 返回的是带 `this` 的控制器实例，直接把
     * `form.subscribe` / `form.getSnapshot` 当函数传进 React 会丢 `this`；
     * 所以由 apply 闭包提供已经绑定好的两个函数。
     * @param props - 槽位 props，含 `subscribe` 与 `getSnapshot`。
     * @returns 当前快照。
     */
    function useForm(props) {
      return React.useSyncExternalStore(props.subscribe, props.getSnapshot, props.getSnapshot)
    }

    /**
     * 渲染设置卡片。
     * @param props - 槽位 props，含 `form`、绑定好的订阅函数与本地化 `t`。
     * @returns 设置页元素树。
     */
    function MeowTeamSettings(props) {
      const form = props.form
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const snapshot = useForm(props)
      const [failure, setFailure] = React.useState('')

      const save = (field, next) => {
        setFailure('')
        form.set(field, next).then((accepted) => {
          if (!accepted) setFailure(t('saveFailed'))
        }).catch(() => { setFailure(t('saveFailed')) })
      }

      if (snapshot.status === 'loading') return h('div', { style: hintStyle }, t('loading'))
      if (snapshot.status === 'unavailable' || snapshot.value === undefined) {
        return h('div', { style: hintStyle }, t('unavailable'))
      }

      const writable = snapshot.writable === true
      const coder = snapshot.value.coder ?? { model: '', effort: 'low' }
      const verifiers = Array.isArray(snapshot.value.verifiers) ? snapshot.value.verifiers : []
      // 缺省即开启：老配置里没有这个字段时，PTC 模式照旧生效。
      const ptc = snapshot.value.ptc !== false
      // 同样缺省即开启：老配置里没有这个字段时，「合并读写」指引照旧写进提示词。
      const mergeReadWrite = snapshot.value.mergeReadWrite !== false
      // 声音提醒默认关闭：阻塞音/完成音各自独立开关，老配置没有字段时保持安静。
      const blockingEnabled = snapshot.value.blockingEnabled === true
      const completionEnabled = snapshot.value.completionEnabled === true
      // 播放文件路径：可选（本机路径），留空播放内置默认合成音。
      const blockingFile = typeof snapshot.value.blockingFile === 'string' ? snapshot.value.blockingFile : ''
      const completionFile = typeof snapshot.value.completionFile === 'string' ? snapshot.value.completionFile : ''
      // 音量倍数：老配置没有字段时用默认 2，与宿主侧回落值一致。
      const blockingVolume = typeof snapshot.value.blockingVolume === 'number' ? snapshot.value.blockingVolume : 2
      const completionVolume = typeof snapshot.value.completionVolume === 'number' ? snapshot.value.completionVolume : 2
      // git 身份模板：老配置里没有这些字段时显示默认模板，与宿主侧回落值一致。
      // 设置字段名（gitUserName…）与默认值对象的键（userName…）不同，这里显式对上。
      const gitTemplate = (field, fallbackKey) => typeof snapshot.value[field] === 'string'
        ? snapshot.value[field]
        : DEFAULT_GIT_IDENTITY[fallbackKey]
      const gitUserName = gitTemplate('gitUserName', 'userName')
      const gitEmailLocal = gitTemplate('gitEmailLocal', 'emailLocal')
      const gitEmailDomain = gitTemplate('gitEmailDomain', 'emailDomain')
      // git 分支显示与提交提醒总开关：老配置缺字段时按开启渲染。
      const gitBranchDisplay = snapshot.value.gitBranchDisplay !== false
      const commitReminderEnabled = snapshot.value.commitReminderEnabled !== false
      // 喵切配置：老配置里没有字段时显示默认值，与宿主侧回落值一致。
      // 总开关默认关闭：只有显式 true 才算开启。
      // 停用哨兵：ratio / limit 为 -1 表示这一项不参与计算（设置页里留空
      // 或填负数都存成 -1）；isCap 的值原样保留，停用期间只是不使用它。
      const liveCompactRaw = snapshot.value.liveCompact && typeof snapshot.value.liveCompact === 'object'
        ? snapshot.value.liveCompact
        : {}
      const normalizeLine = (key) => {
        const raw = liveCompactRaw[key] && typeof liveCompactRaw[key] === 'object' ? liveCompactRaw[key] : {}
        const fallback = DEFAULT_LIVE_COMPACT[key]
        // null / 负数 → -1（停用）；缺失或其他非法值 → 默认。
        const side = (value, fallbackValue, integer) => {
          if (value === null) return -1
          if (value === undefined) return fallbackValue
          const legal = integer ? Number.isSafeInteger(value) : Number.isFinite(value)
          if (!legal) return fallbackValue
          return value < 0 ? -1 : value
        }
        const ratio = side(raw.ratio, fallback.ratio, false)
        return {
          ratio: ratio > 1 ? fallback.ratio : ratio,
          limit: side(raw.limit, fallback.limit, true),
          isCap: raw.isCap === true,
        }
      }
      const liveCompact = {
        enabled: liveCompactRaw.enabled === true,
        keepRounds: Number.isSafeInteger(liveCompactRaw.keepRounds) && liveCompactRaw.keepRounds > 0
          ? liveCompactRaw.keepRounds
          : DEFAULT_LIVE_COMPACT.keepRounds,
        summarizeMode: liveCompactRaw.summarizeMode === 'rules' ? 'rules' : 'model',
        min: normalizeLine('min'),
        chunkMax: normalizeLine('chunkMax'),
        pointer: normalizeLine('pointer'),
        stop: normalizeLine('stop'),
      }
      const updateLiveCompact = (patch) => { save('liveCompact', { ...liveCompact, ...patch }) }
      const updateLine = (key, patch) => { updateLiveCompact({ [key]: { ...liveCompact[key], ...patch } }) }
      // 比例输入框：0～100 的百分数，失焦时解析；留空或负数 = 停用（存 -1），
      // 其余非法输入丢弃这次编辑。
      const onRatioBlur = (key) => (event) => {
        const text = String(event.target.value ?? '').trim()
        if (text.length === 0) { updateLine(key, { ratio: -1 }); return }
        const parsed = Number.parseFloat(text)
        if (!Number.isFinite(parsed)) return
        if (parsed < 0) { updateLine(key, { ratio: -1 }); return }
        if (parsed > 100) return
        updateLine(key, { ratio: parsed / 100 })
      }
      // 数量输入框：非负整数；留空或负数 = 停用（存 -1）。其余非法输入丢弃。
      const onLimitBlur = (key) => (event) => {
        const text = String(event.target.value ?? '').trim()
        if (text.length === 0) { updateLine(key, { limit: -1 }); return }
        const parsed = Number.parseInt(text, 10)
        if (!Number.isSafeInteger(parsed)) return
        if (parsed < 0) { updateLine(key, { limit: -1 }); return }
        updateLine(key, { limit: parsed })
      }
      // 阈值表布局：标签定宽 + 三列输入；关闭状态下行也置灰。
      const liveGridStyle = {
        display: 'grid',
        gridTemplateColumns: '132px 108px 120px 148px',
        gap: '8px',
        alignItems: 'center',
      }
      const liveHeadStyle = { ...labelStyle, fontSize: '11px' }
      const lineRow = (key, labelKey) => {
        const line = liveCompact[key]
        const ratioOff = line.ratio < 0
        const limitOff = line.limit < 0
        // 两项都停用 = 这一行禁用：整行置灰，提示这条线不参与计算。
        // 输入框保持可编辑——否则没有任何途径把行恢复回来；重新填一个
        // 有效值即解除置灰。
        const rowOff = ratioOff && limitOff
        const rowLocked = !writable || !liveCompact.enabled
        // 勾选框文案随启用状态走：只剩一项就说用哪一项，都停用就说禁用。
        // checked 值始终是 line.isCap——停用期间不用它，但值保留。
        const boundLabel = ratioOff
          ? (limitOff ? t('liveBoundOff') : t('liveBoundLimitOnly'))
          : (limitOff ? t('liveBoundRatioOnly') : (line.isCap ? t('liveBoundCap') : t('liveBoundFloor')))
        return h('div', {
          key: `live-line-${key}`,
          style: rowOff ? { ...liveGridStyle, opacity: 0.45 } : liveGridStyle,
        },
          h('span', { style: labelStyle }, t(labelKey)),
          h('input', {
            key: `live-ratio-${key}-${snapshot.revision}`,
            defaultValue: ratioOff ? '' : Math.round(line.ratio * 100),
            disabled: rowLocked,
            style: inputStyle,
            onBlur: onRatioBlur(key),
          }),
          h('input', {
            key: `live-limit-${key}-${snapshot.revision}`,
            defaultValue: limitOff ? '' : line.limit,
            disabled: rowLocked,
            style: inputStyle,
            onBlur: onLimitBlur(key),
          }),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: line.isCap,
              disabled: rowLocked || ratioOff || limitOff,
              onChange: (event) => { updateLine(key, { isCap: event.target.checked }) },
            }),
            h('span', { style: labelStyle }, boundLabel),
          ),
        )
      }
      // 前缀规则是动态数组：老配置里没有字段时显示默认两条。
      const prefixEnabled = snapshot.value.deepseekPrefix === true
      const prefixRules = Array.isArray(snapshot.value.deepseekPrefixRules)
        ? snapshot.value.deepseekPrefixRules
        : DEFAULT_PREFIX_RULES
      const prefixBaseURL = typeof snapshot.value.deepseekPrefixBaseURL === 'string'
        ? snapshot.value.deepseekPrefixBaseURL
        : 'https://api.deepseek.com/beta'

      const updateCoder = (patch) => { save('coder', { ...coder, ...patch }) }
      // 喵树配置：老配置里没有 tot 字段时按默认值渲染，与宿主侧回落一致。
      const totRaw = snapshot.value.tot && typeof snapshot.value.tot === 'object' ? snapshot.value.tot : {}
      const totInt = (key, min, max) => {
        const raw = totRaw[key]
        if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_TOT_CONFIG[key]
        const value = Math.trunc(raw)
        if (value < min) return DEFAULT_TOT_CONFIG[key]
        if (max !== undefined && value > max) return DEFAULT_TOT_CONFIG[key]
        return value
      }
      const totBool = (key) => (typeof totRaw[key] === 'boolean' ? totRaw[key] : DEFAULT_TOT_CONFIG[key])
      const tot = {
        max_exploration_depth: totInt('max_exploration_depth', 1),
        max_directions_per_score: totInt('max_directions_per_score', 1),
        max_subagents_total: totInt('max_subagents_total', 1),
        max_duration: totInt('max_duration', 0),
        max_tokens: totInt('max_tokens', 0),
        max_cost: totInt('max_cost', 0),
        direction_order: totRaw.direction_order === 'score_asc' ? 'score_asc' : 'score_desc',
        min_score_threshold: totInt('min_score_threshold', 0, 100),
        concurrency: totInt('concurrency', 1),
        per_subagent_timeout: totInt('per_subagent_timeout', 0),
        allow_ai_stop_suggestion: totBool('allow_ai_stop_suggestion'),
        stop_on_success: totBool('stop_on_success'),
        max_score_rounds: totInt('max_score_rounds', 1),
        max_prior_failure_chars: totInt('max_prior_failure_chars', 0),
      }
      const updateTot = (patch) => { save('tot', { ...tot, ...patch }) }
      const totNumberRow = (key, labelKey, min, max) => h('div', {
        key: `tot-row-${key}-${snapshot.revision}`,
        style: rowStyle,
      },
        h('span', { style: { ...labelStyle, minWidth: '240px' } }, t(labelKey)),
        h('input', {
          type: 'number',
          min,
          ...(max === undefined ? {} : { max }),
          step: 1,
          defaultValue: tot[key],
          disabled: !writable,
          style: { ...inputStyle, minWidth: '120px', maxWidth: '160px' },
          onBlur: (event) => {
            const parsed = Number.parseInt(event.target.value, 10)
            if (!Number.isSafeInteger(parsed) || parsed < min) return
            if (max !== undefined && parsed > max) return
            updateTot({ [key]: parsed })
          },
          onKeyDown: (event) => { if (event.key === 'Enter') event.target.blur() },
        }),
      )
      const totBoolRow = (key, labelKey) => h('div', {
        key: `tot-bool-${key}-${snapshot.revision}`,
        style: rowStyle,
      },
        h('input', {
          type: 'checkbox',
          checked: tot[key],
          disabled: !writable,
          onChange: (event) => { updateTot({ [key]: event.target.checked }) },
        }),
        h('span', { style: labelStyle }, t(labelKey)),
      )
      const setVerifiers = (next) => { save('verifiers', next) }
      const updateVerifier = (index, patch) => {
        setVerifiers(verifiers.map((item, at) => at === index ? { ...item, ...patch } : item))
      }
      const removeVerifier = (index) => {
        setVerifiers(verifiers.filter((_item, at) => at !== index))
      }
      const addVerifier = () => {
        const used = new Set(verifiers.map(item => item.id))
        let number = 1
        while (used.has(`v${number}`)) number += 1
        setVerifiers([...verifiers, { id: `v${number}`, enabled: true, model: '', effort: 'high', mode: 'one-shot' }])
      }

      const setPrefixRules = (next) => { save('deepseekPrefixRules', next) }
      const updatePrefixRule = (index, patch) => {
        setPrefixRules(prefixRules.map((item, at) => at === index ? { ...item, ...patch } : item))
      }
      const removePrefixRule = (index) => {
        setPrefixRules(prefixRules.filter((_item, at) => at !== index))
      }
      const addPrefixRule = () => {
        setPrefixRules([...prefixRules, { role: 'user', reasoning_content: '' }])
      }

      const effortOptions = (current) => {
        const options = EFFORTS.slice()
        if (typeof current === 'string' && current.length > 0 && !options.includes(current)) options.push(current)
        return options
      }

      return h('div', { style: { display: 'grid', gap: '16px', padding: '4px 2px' } },
        h('div', { style: hintStyle }, t('note')),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('executor')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: ptc,
              disabled: !writable,
              onChange: (event) => { save('ptc', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('ptc')),
          ),
          h('div', { style: hintStyle }, t('ptcHint')),
          h('div', { style: { ...rowStyle, marginTop: '6px' } },
            h('input', {
              type: 'checkbox',
              checked: mergeReadWrite,
              disabled: !writable,
              onChange: (event) => { save('mergeReadWrite', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('mergeReadWrite')),
          ),
          h('div', { style: hintStyle }, t('mergeReadWriteHint')),
        ),

        SHOW_LIVE_COMPACT_SECTION ? h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('liveCompact')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: liveCompact.enabled,
              disabled: !writable,
              onChange: (event) => { updateLiveCompact({ enabled: event.target.checked }) },
            }),
            h('span', { style: labelStyle }, t('liveCompactEnabled')),
          ),
          h('div', { style: hintStyle }, t('liveCompactHint')),
          h('div', { style: rowStyle },
            h('span', { style: { ...labelStyle, minWidth: '132px', flexShrink: 0 } }, t('liveCompactSummarizeMode')),
            h('select', {
              key: `live-summarize-mode-${snapshot.revision}`,
              value: liveCompact.summarizeMode,
              disabled: !writable || !liveCompact.enabled,
              style: { ...inputStyle, minWidth: '220px' },
              onChange: (event) => { updateLiveCompact({ summarizeMode: event.target.value }) },
            },
              h('option', { value: 'model' }, t('liveCompactSummarizeModel')),
              h('option', { value: 'rules' }, t('liveCompactSummarizeRules')),
            ),
          ),
          h('div', { style: hintStyle }, t('liveCompactSummarizeModeHint')),
          h('div', { style: { ...hintStyle, marginTop: '4px' } }, t('liveCompactNoBackup')),
          h('div', { style: { ...titleStyle, fontSize: '12px', marginTop: '6px' } }, t('liveCompactThresholds')),
          h('div', { style: liveGridStyle },
            h('span', { style: liveHeadStyle }, t('liveColLine')),
            h('span', { style: liveHeadStyle }, t('liveColRatio')),
            h('span', { style: liveHeadStyle }, t('liveColLimit')),
            h('span', { style: liveHeadStyle }, t('liveColBound')),
          ),
          h('div', { style: { display: 'grid', gap: '8px' } },
            lineRow('min', 'liveCompactMin'),
            lineRow('chunkMax', 'liveCompactChunkMax'),
            lineRow('pointer', 'liveCompactPointer'),
            lineRow('stop', 'liveCompactStop'),
            h('div', { key: 'live-row-keepRounds', style: { ...rowStyle, marginTop: '2px' } },
              h('span', { style: { ...labelStyle, minWidth: '132px', flexShrink: 0 } }, t('liveCompactKeepRounds')),
              h('input', {
                key: `live-keepRounds-${snapshot.revision}`,
                defaultValue: liveCompact.keepRounds,
                disabled: !writable || !liveCompact.enabled,
                style: { ...inputStyle, minWidth: '70px', maxWidth: '110px' },
                onBlur: (event) => {
                  const parsed = Number.parseInt(event.target.value, 10)
                  if (Number.isSafeInteger(parsed) && parsed > 0) updateLiveCompact({ keepRounds: parsed })
                },
              }),
              h('span', { style: hintStyle }, t('liveCompactKeepRoundsHint')),
            ),
          ),
          h('div', { style: hintStyle }, t('liveCompactThresholdsHint')),
        ) : null,

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('tot')),
          h('div', { style: hintStyle }, t('totHint')),
          totNumberRow('max_exploration_depth', 'totMaxExplorationDepth', 1),
          totNumberRow('max_directions_per_score', 'totMaxDirectionsPerScore', 1),
          totNumberRow('max_subagents_total', 'totMaxSubagentsTotal', 1),
          totNumberRow('max_duration', 'totMaxDuration', 0),
          totNumberRow('max_tokens', 'totMaxTokens', 0),
          totNumberRow('max_cost', 'totMaxCost', 0),
          h('div', { style: hintStyle }, t('totMaxCostHint')),
          h('div', { key: `tot-order-${snapshot.revision}`, style: rowStyle },
            h('span', { style: { ...labelStyle, minWidth: '240px' } }, t('totDirectionOrder')),
            h('select', {
              value: tot.direction_order,
              disabled: !writable,
              style: { ...selectStyle, minWidth: '260px' },
              onChange: (event) => { updateTot({ direction_order: event.target.value === 'score_asc' ? 'score_asc' : 'score_desc' }) },
            },
              h('option', { value: 'score_desc' }, t('totOrderDesc')),
              h('option', { value: 'score_asc' }, t('totOrderAsc')),
            ),
          ),
          totNumberRow('min_score_threshold', 'totMinScoreThreshold', 0, 100),
          totNumberRow('concurrency', 'totConcurrency', 1),
          totNumberRow('per_subagent_timeout', 'totPerSubagentTimeout', 0),
          totBoolRow('allow_ai_stop_suggestion', 'totAllowAiStopSuggestion'),
          totBoolRow('stop_on_success', 'totStopOnSuccess'),
          totNumberRow('max_score_rounds', 'totMaxScoreRounds', 1),
          totNumberRow('max_prior_failure_chars', 'totMaxPriorFailureChars', 0),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('gitIdentity')),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('gitUserName')),
            h('input', {
              key: `git-user-name-${snapshot.revision}`,
              defaultValue: gitUserName,
              disabled: !writable,
              style: { ...inputStyle, minWidth: '220px' },
              onBlur: (event) => { save('gitUserName', event.target.value) },
            }),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('gitEmail')),
            h('input', {
              key: `git-email-local-${snapshot.revision}`,
              defaultValue: gitEmailLocal,
              disabled: !writable,
              style: { ...inputStyle, minWidth: '140px' },
              onBlur: (event) => { save('gitEmailLocal', event.target.value) },
            }),
            h('span', { style: labelStyle }, '@'),
            h('input', {
              key: `git-email-domain-${snapshot.revision}`,
              defaultValue: gitEmailDomain,
              disabled: !writable,
              style: { ...inputStyle, minWidth: '140px' },
              onBlur: (event) => { save('gitEmailDomain', event.target.value) },
            }),
          ),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: gitBranchDisplay,
              disabled: !writable,
              onChange: (event) => { save('gitBranchDisplay', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('gitBranchDisplay')),
          ),
          h('div', { style: hintStyle }, t('gitBranchDisplayHint')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: commitReminderEnabled,
              disabled: !writable,
              onChange: (event) => { save('commitReminderEnabled', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('commitReminderEnabled')),
          ),
          h('div', { style: hintStyle }, t('commitReminderEnabledHint')),
          h('div', { style: hintStyle }, t('gitIdentityHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('sound')),
          // 阻塞音子组（需要用户交互时播放）
          h('div', { style: { ...labelStyle, marginTop: '4px' } }, t('blockingSound')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: blockingEnabled,
              disabled: !writable,
              onChange: (event) => { save('blockingEnabled', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('soundEnabled')),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('soundFile')),
            h('input', {
              type: 'text',
              defaultValue: blockingFile,
              disabled: !writable,
              placeholder: '相对插件文件夹或绝对路径',
              onBlur: (event) => { save('blockingFile', event.target.value) },
              onKeyDown: (event) => { if (event.key === 'Enter') event.target.blur() },
              style: { ...inputStyle, minWidth: '220px', flex: 1 },
            }),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('soundVolume')),
            h('input', {
              type: 'number',
              min: 0.1,
              max: 4,
              step: 0.1,
              defaultValue: blockingVolume,
              disabled: !writable,
              onBlur: (event) => { save('blockingVolume', Number.parseFloat(event.target.value)) },
              onKeyDown: (event) => { if (event.key === 'Enter') event.target.blur() },
              style: { ...inputStyle, minWidth: '84px' },
            }),
            h('span', { style: labelStyle }, '×'),
          ),
          // 完成音子组（主会话结束时播放）
          h('div', { style: { ...labelStyle, marginTop: '8px' } }, t('completionSound')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: completionEnabled,
              disabled: !writable,
              onChange: (event) => { save('completionEnabled', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('soundEnabled')),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('soundFile')),
            h('input', {
              type: 'text',
              defaultValue: completionFile,
              disabled: !writable,
              placeholder: '相对插件文件夹或绝对路径',
              onBlur: (event) => { save('completionFile', event.target.value) },
              onKeyDown: (event) => { if (event.key === 'Enter') event.target.blur() },
              style: { ...inputStyle, minWidth: '220px', flex: 1 },
            }),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('soundVolume')),
            h('input', {
              type: 'number',
              min: 0.1,
              max: 4,
              step: 0.1,
              defaultValue: completionVolume,
              disabled: !writable,
              onBlur: (event) => { save('completionVolume', Number.parseFloat(event.target.value)) },
              onKeyDown: (event) => { if (event.key === 'Enter') event.target.blur() },
              style: { ...inputStyle, minWidth: '84px' },
            }),
            h('span', { style: labelStyle }, '×'),
          ),
          h('div', { style: hintStyle }, t('soundFileHint')),
          h('div', { style: hintStyle }, t('soundVolumeHint')),
          h('div', { style: hintStyle }, t('soundHint')),
          h('div', { style: { ...hintStyle, marginTop: '4px' } }, t('soundReloadHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('deepseekPrefix')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: prefixEnabled,
              disabled: !writable,
              onChange: (event) => { save('deepseekPrefix', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('deepseekPrefixEnable')),
          ),
          h('div', { style: hintStyle }, t('deepseekPrefixHint')),
          h('div', { style: { ...hintStyle, marginTop: '4px' } }, t('deepseekPrefixRulesHint')),
          h('div', { style: { ...hintStyle, marginTop: '4px' } }, t('deepseekPrefixToolsHint')),
          prefixRules.length === 0
            ? h('div', { style: hintStyle }, t('deepseekPrefixEmptyRules'))
            : null,
          prefixRules.map((rule, index) => h('div', {
            key: `prefix-rule-${index}-${snapshot.revision}`,
            style: rowStyle,
          },
            h('input', {
              defaultValue: rule?.role ?? '',
              placeholder: t('deepseekPrefixRolePlaceholder'),
              disabled: !writable,
              style: { ...inputStyle, minWidth: '140px' },
              onBlur: (event) => { updatePrefixRule(index, { role: event.target.value }) },
            }),
            h('input', {
              defaultValue: rule?.reasoning_content ?? '',
              placeholder: t('deepseekPrefixReasoningPlaceholder'),
              disabled: !writable,
              style: inputStyle,
              onBlur: (event) => { updatePrefixRule(index, { reasoning_content: event.target.value }) },
            }),
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: () => { removePrefixRule(index) },
            }, t('deepseekPrefixRemoveRule')),
          )),
          h('div', {},
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: addPrefixRule,
            }, t('deepseekPrefixAddRule')),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('deepseekPrefixBaseURL')),
            h('input', {
              key: `prefix-base-url-${snapshot.revision}`,
              defaultValue: prefixBaseURL,
              placeholder: t('deepseekPrefixBaseURLPlaceholder'),
              disabled: !writable,
              style: { ...inputStyle, minWidth: '320px' },
              onBlur: (event) => { save('deepseekPrefixBaseURL', event.target.value) },
            }),
          ),
          h('div', { style: hintStyle }, t('deepseekPrefixBaseURLHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('steward')),
          h('div', { style: hintStyle }, t('stewardHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('coder')),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('model')),
            h('input', {
              key: `coder-model-${snapshot.revision}`,
              defaultValue: coder.model ?? '',
              placeholder: t('modelPlaceholder'),
              disabled: !writable,
              style: inputStyle,
              onBlur: (event) => { updateCoder({ model: event.target.value }) },
            }),
            h('span', { style: labelStyle }, t('effort')),
            h('select', {
              value: coder.effort ?? '',
              disabled: !writable,
              style: selectStyle,
              onChange: (event) => { updateCoder({ effort: event.target.value }) },
            }, effortOptions(coder.effort).map(value => h('option', { key: `coder-${value}`, value },
              value === '' ? t('inherit') : value))),
          ),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('verifiers')),
          verifiers.length === 0
            ? h('div', { style: hintStyle }, t('emptyVerifiers'))
            : null,
          verifiers.map((verifier, index) => h('div', { key: verifier.id ?? index, style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: verifier.enabled !== false,
              disabled: !writable,
              onChange: (event) => { updateVerifier(index, { enabled: event.target.checked }) },
              title: t('enabled'),
            }),
            h('span', { style: { ...labelStyle, minWidth: '28px' } }, verifier.id),
            h('input', {
              key: `verifier-${verifier.id}-${snapshot.revision}`,
              defaultValue: verifier.model ?? '',
              placeholder: t('modelPlaceholder'),
              disabled: !writable,
              style: inputStyle,
              onBlur: (event) => { updateVerifier(index, { model: event.target.value }) },
            }),
            h('select', {
              value: verifier.effort ?? '',
              disabled: !writable,
              style: selectStyle,
              onChange: (event) => { updateVerifier(index, { effort: event.target.value }) },
            }, effortOptions(verifier.effort).map(value => h('option', { key: `verifier-${value}`, value },
              value === '' ? t('inherit') : value))),
            h('select', {
              value: verifier.mode ?? 'one-shot',
              disabled: !writable,
              style: { ...selectStyle, minWidth: '180px' },
              onChange: (event) => { updateVerifier(index, { mode: event.target.value }) },
            },
            h('option', { value: 'two-round' }, t('modeTwoRound')),
            h('option', { value: 'one-shot' }, t('modeOneShot'))),
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: () => { removeVerifier(index) },
            }, t('remove')),
          )),
          h('div', {},
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: addVerifier,
            }, t('add')),
          ),
        ),

        failure.length > 0 ? h('div', { style: { ...hintStyle, color: '#e06c75' } }, failure) : null,
      )
    }

    /**
     * 播放交互提醒音：一段「小星星变奏曲」旋律（C 大调，14 个音符，约 4 秒）。
     *
     * 用 Web Audio API 合成，不需要音频文件、不需要服务端传数据；浏览器
     * 音频策略阻止或 AudioContext 不可用时静默降级，绝不影响交互本身。
     *
     * 播放策略：
     *   - 复用同一个 AudioContext（浏览器对数量有上限），但 currentTime 超过
     *     30 秒就重建，让调度时间回到小数值，规避大 currentTime 的潜在问题；
     *   - 调度时间加 30ms 缓冲，确保 osc.start 的时刻明确在未来；
     *   - 支持中途停止：问答卡片关闭（答案返回）时调用 stopAlertMelody()。
     */
    // 两种提醒音乐（[频率Hz, 时长秒]，偏移自动累加）：
    // 阻塞（需要用户参与）用「疑惑」感、短促；完成（模型结束对话）用「庆祝」感。
    // 阻塞音与完成音统一播放比才《卡门序曲》（主人要求）：两者都用下面的
    // COMPLETION_MELODY（完整卡门序曲旋律 + 和声 accompaniment），不再区分曲目。
    // 完成：比才《卡门序曲》开头主题，取自 MIDI（长笛轨），A 大调、♩=115。
    // 前四个乐句（各约 8 拍）；前三句句尾长音做颤音（MIDI 只记基音，按演奏惯例
    // 补上 A 大调音阶内上方邻音的快速交替），第 4 句句尾 B5/A5 双长音照 MIDI 原样。
    // 音符为 [频率Hz, 时长秒] 或 [频率Hz, 时长秒, 颤音上方邻音Hz]（有第三元素则颤音）。
    const COMPLETION_MELODY = [
      // 乐句 1（A5 跑动 -> B5 颤音）
      [880.0, 0.261],
      [880.0, 0.13],
      [880.0, 0.13],
      [880.0, 0.13],
      [659.26, 0.13],
      [587.33, 0.13],
      [659.26, 0.13],
      [880.0, 0.261],
      [880.0, 0.13],
      [880.0, 0.13],
      [880.0, 0.13],
      [987.77, 0.13],
      [1108.73, 0.13],
      [987.77, 0.13],
      [880.0, 0.261],
      [880.0, 0.13],
      [880.0, 0.13],
      [987.77, 0.13],
      [880.0, 0.13],
      [830.61, 0.13],
      [880.0, 0.13],
      [987.77, 0.783, 1108.73],
      [932.33, 0.13],
      [987.77, 0.13],
      // 乐句 2（D6 跑动 -> G#5 颤音）
      [1174.66, 0.261],
      [1174.66, 0.13],
      [1174.66, 0.13],
      [1174.66, 0.13],
      [880.0, 0.13],
      [783.99, 0.13],
      [880.0, 0.13],
      [1174.66, 0.261],
      [1174.66, 0.13],
      [1174.66, 0.13],
      [1174.66, 0.13],
      [1318.51, 0.13],
      [1479.98, 0.13],
      [1318.51, 0.13],
      [1174.66, 0.261],
      [1174.66, 0.13],
      [1108.73, 0.13],
      [987.77, 0.261],
      [987.77, 0.13],
      [880.0, 0.13],
      [830.61, 0.783, 880.0],
      [739.99, 0.13],
      [830.61, 0.13],
      // 乐句 3（A5 跑动 -> B5 颤音）
      [880.0, 0.261],
      [880.0, 0.13],
      [880.0, 0.13],
      [880.0, 0.13],
      [659.26, 0.13],
      [587.33, 0.13],
      [659.26, 0.13],
      [880.0, 0.261],
      [880.0, 0.13],
      [880.0, 0.13],
      [880.0, 0.13],
      [987.77, 0.13],
      [1108.73, 0.13],
      [987.77, 0.13],
      [880.0, 0.261],
      [880.0, 0.13],
      [880.0, 0.13],
      [987.77, 0.13],
      [880.0, 0.13],
      [830.61, 0.13],
      [880.0, 0.13],
      [987.77, 0.783, 1108.73],
      [932.33, 0.13],
      [987.77, 0.13],
      // 乐句 4（E6 跑动 -> B5/A5 双长音）
      [1318.51, 0.261],
      [1318.51, 0.13],
      [1318.51, 0.13],
      [1318.51, 0.13],
      [1174.66, 0.13],
      [1046.5, 0.13],
      [1174.66, 0.13],
      [1318.51, 0.261],
      [1318.51, 0.13],
      [1318.51, 0.13],
      [1318.51, 0.13],
      [1174.66, 0.13],
      [1046.5, 0.13],
      [1174.66, 0.13],
      [1318.51, 0.261],
      [659.26, 0.13],
      [739.99, 0.13],
      [830.61, 0.261],
      [659.26, 0.13],
      [1108.73, 0.13],
      [987.77, 0.522],
      [880.0, 0.522],
    ]

// 和声 accompaniment 全声部数据：[freq Hz, startBeat, durBeat, velocity]
// startBeat 为相对旋律起点（MIDI 2.0 beat）的时间；velocity 与 MIDI 一致，
// 播放时按 velocity/127 缩放该声音量。每个声部一段注释，内容不好的声部可整段注释关闭。
const COMPLETION_ACCOMP = [
  // === Petit flauta 短笛（track 5，vel 100）===
  [880.0, 0.000, 0.417, 100],
  [880.0, 0.500, 0.208, 100],
  [880.0, 0.750, 0.208, 100],
  [880.0, 1.000, 0.208, 100],
  [659.26, 1.250, 0.208, 100],
  [587.33, 1.500, 0.208, 100],
  [659.26, 1.750, 0.208, 100],
  [880.0, 2.000, 0.417, 100],
  [880.0, 2.500, 0.208, 100],
  [880.0, 2.750, 0.208, 100],
  [880.0, 3.000, 0.208, 100],
  [987.77, 3.250, 0.208, 100],
  [1108.73, 3.500, 0.208, 100],
  [987.77, 3.750, 0.208, 100],
  [880.0, 4.000, 0.417, 100],
  [880.0, 4.500, 0.208, 100],
  [880.0, 4.750, 0.208, 100],
  [987.77, 5.000, 0.208, 100],
  [880.0, 5.250, 0.208, 100],
  [830.61, 5.500, 0.208, 100],
  [880.0, 5.750, 0.208, 100],
  [987.77, 6.000, 1.500, 100],
  [932.33, 7.500, 0.250, 100],
  [987.77, 7.750, 0.250, 100],
  [1174.66, 8.000, 0.500, 100],
  [1174.66, 8.500, 0.208, 100],
  [1174.66, 8.750, 0.208, 100],
  [1174.66, 9.000, 0.208, 100],
  [880.0, 9.250, 0.208, 100],
  [783.99, 9.500, 0.208, 100],
  [880.0, 9.750, 0.208, 100],
  [1174.66, 10.000, 0.417, 100],
  [1174.66, 10.500, 0.208, 100],
  [1174.66, 10.750, 0.208, 100],
  [1174.66, 11.000, 0.208, 100],
  [1318.51, 11.250, 0.208, 100],
  [1479.98, 11.500, 0.208, 100],
  [1318.51, 11.750, 0.208, 100],
  [1174.66, 12.000, 0.417, 100],
  [1174.66, 12.500, 0.208, 100],
  [1108.73, 12.750, 0.208, 100],
  [987.77, 13.000, 0.417, 100],
  [987.77, 13.500, 0.208, 100],
  [880.0, 13.750, 0.208, 100],
  [830.61, 14.000, 1.500, 100],
  [739.99, 15.500, 0.250, 100],
  [830.61, 15.750, 0.250, 100],
  [880.0, 16.000, 0.417, 100],
  [880.0, 16.500, 0.208, 100],
  [880.0, 16.750, 0.208, 100],
  [880.0, 17.000, 0.208, 100],
  [659.26, 17.250, 0.208, 100],
  [587.33, 17.500, 0.208, 100],
  [659.26, 17.750, 0.208, 100],
  [880.0, 18.000, 0.417, 100],
  [880.0, 18.500, 0.208, 100],
  [880.0, 18.750, 0.208, 100],
  [880.0, 19.000, 0.208, 100],
  [987.77, 19.250, 0.208, 100],
  [1108.73, 19.500, 0.208, 100],
  [987.77, 19.750, 0.208, 100],
  [880.0, 20.000, 0.417, 100],
  [880.0, 20.500, 0.208, 100],
  [880.0, 20.750, 0.208, 100],
  [987.77, 21.000, 0.208, 100],
  [880.0, 21.250, 0.208, 100],
  [830.61, 21.500, 0.208, 100],
  [880.0, 21.750, 0.208, 100],
  [987.77, 22.000, 1.500, 100],
  [932.33, 23.500, 0.250, 100],
  [987.77, 23.750, 0.250, 100],
  [1318.51, 24.000, 0.417, 100],
  [1318.51, 24.500, 0.208, 100],
  [1318.51, 24.750, 0.208, 100],
  [1318.51, 25.000, 0.250, 100],
  [1174.66, 25.250, 0.208, 100],
  [1046.5, 25.500, 0.208, 100],
  [1174.66, 25.750, 0.208, 100],
  [1318.51, 26.000, 0.500, 100],
  [1318.51, 26.500, 0.208, 100],
  [1318.51, 26.750, 0.208, 100],
  [1318.51, 27.000, 0.250, 100],
  [1174.66, 27.250, 0.208, 100],
  [1046.5, 27.500, 0.208, 100],
  [1174.66, 27.750, 0.208, 100],
  [1318.51, 28.000, 0.417, 100],
  [659.26, 28.500, 0.208, 100],
  [739.99, 28.750, 0.208, 100],
  [830.61, 29.000, 0.417, 100],
  [659.26, 29.500, 0.208, 100],
  [1108.73, 29.750, 0.208, 100],
  [987.77, 30.000, 1.000, 100],
  [880.0, 31.000, 0.500, 100],
  // === Oboes 双簧管（track 6，vel 100）===
  [880.0, 0.000, 0.417, 100],
  [880.0, 0.500, 0.208, 100],
  [880.0, 0.750, 0.208, 100],
  [880.0, 1.000, 0.208, 100],
  [659.26, 1.250, 0.208, 100],
  [587.33, 1.500, 0.208, 100],
  [659.26, 1.750, 0.208, 100],
  [880.0, 2.000, 0.417, 100],
  [880.0, 2.500, 0.208, 100],
  [880.0, 2.750, 0.208, 100],
  [880.0, 3.000, 0.208, 100],
  [987.77, 3.250, 0.208, 100],
  [1108.73, 3.500, 0.208, 100],
  [987.77, 3.750, 0.208, 100],
  [880.0, 4.000, 0.417, 100],
  [880.0, 4.500, 0.208, 100],
  [880.0, 4.750, 0.208, 100],
  [987.77, 5.000, 0.208, 100],
  [880.0, 5.250, 0.208, 100],
  [830.61, 5.500, 0.208, 100],
  [880.0, 5.750, 0.208, 100],
  [987.77, 6.000, 1.500, 100],
  [932.33, 7.500, 0.250, 100],
  [987.77, 7.750, 0.250, 100],
  [1174.66, 8.000, 0.500, 100],
  [587.33, 8.500, 0.208, 100],
  [587.33, 8.750, 0.208, 100],
  [587.33, 9.000, 0.208, 100],
  [440.0, 9.250, 0.208, 100],
  [392.0, 9.500, 0.208, 100],
  [440.0, 9.750, 0.208, 100],
  [587.33, 10.000, 0.417, 100],
  [587.33, 10.500, 0.208, 100],
  [587.33, 10.750, 0.208, 100],
  [587.33, 11.000, 0.208, 100],
  [659.26, 11.250, 0.208, 100],
  [739.99, 11.500, 0.208, 100],
  [659.26, 11.750, 0.208, 100],
  [587.33, 12.000, 0.417, 100],
  [587.33, 12.500, 0.208, 100],
  [554.37, 12.750, 0.208, 100],
  [493.88, 13.000, 0.417, 100],
  [987.77, 13.500, 0.208, 100],
  [880.0, 13.750, 0.208, 100],
  [830.61, 14.000, 1.500, 100],
  [739.99, 15.500, 0.250, 100],
  [830.61, 15.750, 0.250, 100],
  [880.0, 16.000, 0.417, 100],
  [880.0, 16.500, 0.208, 100],
  [880.0, 16.750, 0.208, 100],
  [880.0, 17.000, 0.208, 100],
  [659.26, 17.250, 0.208, 100],
  [587.33, 17.500, 0.208, 100],
  [659.26, 17.750, 0.208, 100],
  [880.0, 18.000, 0.417, 100],
  [880.0, 18.500, 0.208, 100],
  [880.0, 18.750, 0.208, 100],
  [880.0, 19.000, 0.208, 100],
  [987.77, 19.250, 0.208, 100],
  [1108.73, 19.500, 0.208, 100],
  [987.77, 19.750, 0.208, 100],
  [880.0, 20.000, 0.417, 100],
  [880.0, 20.500, 0.208, 100],
  [880.0, 20.750, 0.208, 100],
  [987.77, 21.000, 0.208, 100],
  [880.0, 21.250, 0.208, 100],
  [830.61, 21.500, 0.208, 100],
  [880.0, 21.750, 0.208, 100],
  [987.77, 22.000, 1.500, 100],
  [932.33, 23.500, 0.250, 100],
  [987.77, 23.750, 0.250, 100],
  [1046.5, 24.000, 0.417, 100],
  [1046.5, 24.500, 0.208, 100],
  [1046.5, 24.750, 0.208, 100],
  [1046.5, 25.000, 0.250, 100],
  [783.99, 25.250, 0.208, 100],
  [659.26, 25.500, 0.208, 100],
  [783.99, 25.750, 0.208, 100],
  [1046.5, 26.000, 0.500, 100],
  [1046.5, 26.500, 0.208, 100],
  [1046.5, 26.750, 0.208, 100],
  [1046.5, 27.000, 0.250, 100],
  [783.99, 27.250, 0.208, 100],
  [659.26, 27.500, 0.208, 100],
  [783.99, 27.750, 0.208, 100],
  [659.26, 28.000, 0.417, 100],
  [659.26, 28.500, 0.208, 100],
  [739.99, 28.750, 0.208, 100],
  [830.61, 29.000, 0.417, 100],
  [659.26, 29.500, 0.208, 100],
  [1108.73, 29.750, 0.208, 100],
  [987.77, 30.000, 1.000, 100],
  [880.0, 31.000, 0.500, 100],
  // === Clarinete 单簧管（track 7，vel 100）===
  [440.0, 0.000, 0.417, 100],
  [440.0, 0.500, 0.208, 100],
  [440.0, 0.750, 0.208, 100],
  [440.0, 1.000, 0.208, 100],
  [329.63, 1.250, 0.208, 100],
  [293.66, 1.500, 0.208, 100],
  [329.63, 1.750, 0.208, 100],
  [440.0, 2.000, 0.417, 100],
  [440.0, 2.500, 0.208, 100],
  [440.0, 2.750, 0.208, 100],
  [440.0, 3.000, 0.208, 100],
  [493.88, 3.250, 0.208, 100],
  [554.37, 3.500, 0.208, 100],
  [493.88, 3.750, 0.208, 100],
  [440.0, 4.000, 0.417, 100],
  [440.0, 4.500, 0.208, 100],
  [440.0, 4.750, 0.208, 100],
  [493.88, 5.000, 0.208, 100],
  [440.0, 5.250, 0.208, 100],
  [415.3, 5.500, 0.208, 100],
  [440.0, 5.750, 0.208, 100],
  [493.88, 6.000, 1.500, 100],
  [466.16, 7.500, 0.250, 100],
  [493.88, 7.750, 0.250, 100],
  [587.33, 8.000, 0.500, 100],
  [587.33, 8.500, 0.208, 100],
  [587.33, 8.750, 0.208, 100],
  [587.33, 9.000, 0.208, 100],
  [440.0, 9.250, 0.208, 100],
  [392.0, 9.500, 0.208, 100],
  [440.0, 9.750, 0.208, 100],
  [587.33, 10.000, 0.417, 100],
  [587.33, 10.500, 0.208, 100],
  [587.33, 10.750, 0.208, 100],
  [587.33, 11.000, 0.208, 100],
  [659.26, 11.250, 0.208, 100],
  [739.99, 11.500, 0.208, 100],
  [659.26, 11.750, 0.208, 100],
  [587.33, 12.000, 0.417, 100],
  [587.33, 12.500, 0.208, 100],
  [554.37, 12.750, 0.208, 100],
  [493.88, 13.000, 0.417, 100],
  [493.88, 13.500, 0.208, 100],
  [440.0, 13.750, 0.208, 100],
  [415.3, 14.000, 1.500, 100],
  [369.99, 15.500, 0.250, 100],
  [415.3, 15.750, 0.250, 100],
  [440.0, 16.000, 0.417, 100],
  [440.0, 16.500, 0.208, 100],
  [440.0, 16.750, 0.208, 100],
  [440.0, 17.000, 0.208, 100],
  [329.63, 17.250, 0.208, 100],
  [293.66, 17.500, 0.208, 100],
  [329.63, 17.750, 0.208, 100],
  [440.0, 18.000, 0.417, 100],
  [440.0, 18.500, 0.208, 100],
  [440.0, 18.750, 0.208, 100],
  [440.0, 19.000, 0.208, 100],
  [493.88, 19.250, 0.208, 100],
  [554.37, 19.500, 0.208, 100],
  [493.88, 19.750, 0.208, 100],
  [440.0, 20.000, 0.417, 100],
  [440.0, 20.500, 0.208, 100],
  [440.0, 20.750, 0.208, 100],
  [493.88, 21.000, 0.208, 100],
  [440.0, 21.250, 0.208, 100],
  [415.3, 21.500, 0.208, 100],
  [440.0, 21.750, 0.208, 100],
  [493.88, 22.000, 1.500, 100],
  [466.16, 23.500, 0.250, 100],
  [493.88, 23.750, 0.250, 100],
  [523.25, 24.000, 0.417, 100],
  [659.26, 24.000, 0.417, 100],
  [523.25, 24.500, 0.208, 100],
  [659.26, 24.500, 0.208, 100],
  [523.25, 24.750, 0.208, 100],
  [659.26, 24.750, 0.208, 100],
  [523.25, 25.000, 0.250, 100],
  [659.26, 25.000, 0.250, 100],
  [392.0, 25.250, 0.208, 100],
  [587.33, 25.250, 0.208, 100],
  [329.63, 25.500, 0.208, 100],
  [523.25, 25.500, 0.208, 100],
  [392.0, 25.750, 0.208, 100],
  [587.33, 25.750, 0.208, 100],
  [523.25, 26.000, 0.417, 100],
  [659.26, 26.000, 0.417, 100],
  [523.25, 26.500, 0.208, 100],
  [659.26, 26.500, 0.208, 100],
  [523.25, 26.750, 0.208, 100],
  [659.26, 26.750, 0.208, 100],
  [523.25, 27.000, 0.250, 100],
  [659.26, 27.000, 0.250, 100],
  [392.0, 27.250, 0.208, 100],
  [587.33, 27.250, 0.208, 100],
  [329.63, 27.500, 0.208, 100],
  [523.25, 27.500, 0.208, 100],
  [392.0, 27.750, 0.208, 100],
  [587.33, 27.750, 0.208, 100],
  [329.63, 28.000, 0.417, 100],
  [659.26, 28.000, 0.417, 100],
  [329.63, 28.500, 0.208, 100],
  [369.99, 28.750, 0.208, 100],
  [415.3, 29.000, 0.417, 100],
  [329.63, 29.500, 0.208, 100],
  [554.37, 29.750, 0.208, 100],
  [493.88, 30.000, 1.000, 100],
  [440.0, 31.000, 0.500, 100],
  // === Basson 大管（track 8，vel 100）===
  [110.0, 0.000, 0.500, 100],
  [82.41, 1.000, 0.500, 100],
  [110.0, 2.000, 0.500, 100],
  [82.41, 3.000, 0.500, 100],
  [110.0, 4.000, 0.500, 100],
  [103.83, 5.000, 0.500, 100],
  [92.5, 6.000, 0.500, 100],
  [82.41, 7.000, 0.500, 100],
  [73.42, 8.000, 0.500, 100],
  [110.0, 9.000, 0.500, 100],
  [73.42, 10.000, 0.500, 100],
  [110.0, 11.000, 0.500, 100],
  [73.42, 12.000, 0.500, 100],
  [103.83, 13.000, 0.500, 100],
  [69.3, 14.000, 0.500, 100],
  [82.41, 15.000, 0.500, 100],
  [110.0, 16.000, 0.500, 100],
  [82.41, 17.000, 0.500, 100],
  [110.0, 18.000, 0.500, 100],
  [82.41, 19.000, 0.500, 100],
  [110.0, 20.000, 0.500, 100],
  [103.83, 21.000, 0.500, 100],
  [92.5, 22.000, 0.500, 100],
  [82.41, 23.000, 0.500, 100],
  [65.41, 24.000, 0.500, 100],
  [98.0, 25.000, 0.500, 100],
  [65.41, 26.000, 0.500, 100],
  [98.0, 27.000, 0.500, 100],
  [82.41, 28.000, 0.500, 100],
  [207.65, 28.500, 0.208, 100],
  [293.66, 28.500, 0.208, 100],
  [207.65, 28.750, 0.208, 100],
  [293.66, 28.750, 0.208, 100],
  [207.65, 29.000, 0.417, 100],
  [293.66, 29.000, 0.417, 100],
  [207.65, 29.500, 0.208, 100],
  [293.66, 29.500, 0.208, 100],
  [207.65, 29.750, 0.208, 100],
  [293.66, 29.750, 0.208, 100],
  [207.65, 30.000, 1.000, 100],
  [293.66, 30.000, 1.000, 100],
  [220.0, 31.000, 0.500, 100],
  [277.18, 31.000, 0.500, 100],
  // === Corno A 圆号（track 9，vel 80）===
  [220.0, 0.500, 0.417, 80],
  [440.0, 0.500, 0.417, 80],
  [220.0, 1.500, 0.417, 80],
  [440.0, 1.500, 0.417, 80],
  [220.0, 2.500, 0.417, 80],
  [440.0, 2.500, 0.417, 80],
  [220.0, 3.500, 0.417, 80],
  [440.0, 3.500, 0.417, 80],
  [220.0, 4.500, 0.417, 80],
  [440.0, 4.500, 0.417, 80],
  [220.0, 5.500, 0.417, 80],
  [440.0, 5.500, 0.417, 80],
  [220.0, 6.500, 0.417, 80],
  [440.0, 6.500, 0.417, 80],
  [164.81, 7.500, 0.417, 80],
  [329.63, 7.500, 0.417, 80],
  [220.0, 8.500, 0.417, 80],
  [440.0, 8.500, 0.417, 80],
  [220.0, 9.500, 0.417, 80],
  [440.0, 9.500, 0.417, 80],
  [220.0, 10.500, 0.417, 80],
  [440.0, 10.500, 0.417, 80],
  [220.0, 11.500, 0.417, 80],
  [440.0, 11.500, 0.417, 80],
  [220.0, 12.500, 0.417, 80],
  [440.0, 12.500, 0.417, 80],
  [493.88, 13.500, 0.417, 80],
  [277.18, 14.500, 0.417, 80],
  [164.81, 15.500, 0.417, 80],
  [329.63, 15.500, 0.417, 80],
  [220.0, 16.500, 0.417, 80],
  [440.0, 16.500, 0.417, 80],
  [220.0, 17.500, 0.417, 80],
  [440.0, 17.500, 0.417, 80],
  [220.0, 18.500, 0.417, 80],
  [440.0, 18.500, 0.417, 80],
  [220.0, 19.500, 0.417, 80],
  [440.0, 19.500, 0.417, 80],
  [220.0, 20.500, 0.417, 80],
  [440.0, 20.500, 0.417, 80],
  [220.0, 21.500, 0.417, 80],
  [440.0, 21.500, 0.417, 80],
  [220.0, 22.500, 0.417, 80],
  [440.0, 22.500, 0.417, 80],
  [164.81, 23.500, 0.417, 80],
  [329.63, 23.500, 0.417, 80],
  [392.0, 24.500, 0.417, 80],
  [392.0, 25.500, 0.417, 80],
  [392.0, 26.500, 0.417, 80],
  [392.0, 27.500, 0.417, 80],
  [329.63, 28.000, 0.500, 80],
  [659.26, 28.000, 0.500, 80],
  [164.81, 28.500, 0.250, 80],
  [329.63, 28.500, 0.250, 80],
  [164.81, 28.750, 0.250, 80],
  [329.63, 28.750, 0.250, 80],
  [164.81, 29.000, 0.500, 80],
  [329.63, 29.000, 0.500, 80],
  [164.81, 29.500, 0.250, 80],
  [329.63, 29.500, 0.250, 80],
  [164.81, 29.750, 0.250, 80],
  [329.63, 29.750, 0.250, 80],
  [164.81, 30.000, 1.000, 80],
  [329.63, 30.000, 1.000, 80],
  [220.0, 31.000, 0.500, 80],
  // === Corno E 圆号（track 10，vel 80）===
  [329.63, 0.500, 0.417, 80],
  [246.94, 1.500, 0.417, 80],
  [293.66, 1.500, 0.417, 80],
  [329.63, 2.500, 0.417, 80],
  [246.94, 3.500, 0.417, 80],
  [293.66, 3.500, 0.417, 80],
  [329.63, 4.500, 0.417, 80],
  [329.63, 5.500, 0.417, 80],
  [246.94, 6.500, 0.417, 80],
  [311.13, 6.500, 0.417, 80],
  [207.65, 7.500, 0.417, 80],
  [415.3, 7.500, 0.417, 80],
  [293.66, 8.500, 0.417, 80],
  [369.99, 8.500, 0.417, 80],
  [329.63, 9.500, 0.417, 80],
  [293.66, 10.500, 0.417, 80],
  [369.99, 10.500, 0.417, 80],
  [329.63, 11.500, 0.417, 80],
  [293.66, 12.500, 0.417, 80],
  [369.99, 12.500, 0.417, 80],
  [293.66, 13.500, 0.417, 80],
  [369.99, 13.500, 0.417, 80],
  [207.65, 14.500, 0.417, 80],
  [415.3, 14.500, 0.417, 80],
  [207.65, 15.500, 0.417, 80],
  [329.63, 16.500, 0.417, 80],
  [246.94, 17.500, 0.417, 80],
  [293.66, 17.500, 0.417, 80],
  [329.63, 18.500, 0.417, 80],
  [246.94, 19.500, 0.417, 80],
  [293.66, 19.500, 0.417, 80],
  [329.63, 20.500, 0.417, 80],
  [329.63, 21.500, 0.417, 80],
  [246.94, 22.500, 0.417, 80],
  [311.13, 22.500, 0.417, 80],
  [246.94, 23.500, 0.417, 80],
  [415.3, 23.500, 0.417, 80],
  [196.0, 24.500, 0.417, 80],
  [196.0, 25.500, 0.417, 80],
  [196.0, 26.500, 0.417, 80],
  [196.0, 27.500, 0.417, 80],
  [164.81, 28.000, 0.500, 80],
  [329.63, 28.000, 0.500, 80],
  [164.81, 28.500, 0.250, 80],
  [329.63, 28.500, 0.250, 80],
  [164.81, 28.750, 0.250, 80],
  [329.63, 28.750, 0.250, 80],
  [164.81, 29.000, 0.500, 80],
  [329.63, 29.000, 0.500, 80],
  [164.81, 29.500, 0.250, 80],
  [329.63, 29.500, 0.250, 80],
  [164.81, 29.750, 0.250, 80],
  [329.63, 29.750, 0.250, 80],
  [164.81, 30.000, 1.000, 80],
  [329.63, 30.000, 1.000, 80],
  [164.81, 31.000, 0.500, 80],
  [329.63, 31.000, 0.500, 80],
  // === Trompetas 小号（track 12，vel 90）===
  [293.66, 0.500, 0.417, 90],
  [440.0, 0.500, 0.417, 90],
  [329.63, 1.500, 0.417, 90],
  [440.0, 1.500, 0.417, 90],
  [293.66, 2.500, 0.417, 90],
  [440.0, 2.500, 0.417, 90],
  [329.63, 3.500, 0.417, 90],
  [440.0, 3.500, 0.417, 90],
  [293.66, 4.500, 0.417, 90],
  [440.0, 4.500, 0.417, 90],
  [329.63, 5.500, 0.417, 90],
  [440.0, 5.500, 0.417, 90],
  [311.13, 6.500, 0.417, 90],
  [440.0, 6.500, 0.417, 90],
  [329.63, 7.500, 0.417, 90],
  [415.3, 7.500, 0.417, 90],
  [369.99, 8.500, 0.417, 90],
  [440.0, 8.500, 0.417, 90],
  [392.0, 9.500, 0.417, 90],
  [440.0, 9.500, 0.417, 90],
  [369.99, 10.500, 0.417, 90],
  [440.0, 10.500, 0.417, 90],
  [392.0, 11.500, 0.417, 90],
  [440.0, 11.500, 0.417, 90],
  [369.99, 12.500, 0.417, 90],
  [440.0, 12.500, 0.417, 90],
  [369.99, 13.500, 0.417, 90],
  [493.88, 13.500, 0.417, 90],
  [349.23, 14.500, 0.417, 90],
  [415.3, 14.500, 0.417, 90],
  [329.63, 15.500, 0.417, 90],
  [415.3, 15.500, 0.417, 90],
  [329.63, 16.500, 0.417, 90],
  [440.0, 16.500, 0.417, 90],
  [329.63, 17.500, 0.417, 90],
  [440.0, 17.500, 0.417, 90],
  [329.63, 18.500, 0.417, 90],
  [440.0, 18.500, 0.417, 90],
  [329.63, 19.500, 0.417, 90],
  [440.0, 19.500, 0.417, 90],
  [329.63, 20.500, 0.417, 90],
  [440.0, 20.500, 0.417, 90],
  [329.63, 21.500, 0.417, 90],
  [440.0, 21.500, 0.417, 90],
  [311.13, 22.500, 0.417, 90],
  [440.0, 22.500, 0.417, 90],
  [329.63, 23.500, 0.417, 90],
  [415.3, 23.500, 0.417, 90],
  [523.25, 24.000, 0.417, 90],
  [659.26, 24.000, 0.417, 90],
  [523.25, 24.500, 0.208, 90],
  [659.26, 24.500, 0.208, 90],
  [523.25, 24.750, 0.208, 90],
  [659.26, 24.750, 0.208, 90],
  [523.25, 25.000, 0.250, 90],
  [659.26, 25.000, 0.250, 90],
  [392.0, 25.250, 0.208, 90],
  [587.33, 25.250, 0.208, 90],
  [329.63, 25.500, 0.208, 90],
  [523.25, 25.500, 0.208, 90],
  [392.0, 25.750, 0.208, 90],
  [587.33, 25.750, 0.208, 90],
  [523.25, 26.000, 0.417, 90],
  [659.26, 26.000, 0.417, 90],
  [523.25, 26.500, 0.208, 90],
  [659.26, 26.500, 0.208, 90],
  [523.25, 26.750, 0.208, 90],
  [659.26, 26.750, 0.208, 90],
  [523.25, 27.000, 0.250, 90],
  [659.26, 27.000, 0.250, 90],
  [392.0, 27.250, 0.208, 90],
  [587.33, 27.250, 0.208, 90],
  [329.63, 27.500, 0.208, 90],
  [523.25, 27.500, 0.208, 90],
  [392.0, 27.750, 0.208, 90],
  [587.33, 27.750, 0.208, 90],
  [329.63, 28.000, 0.417, 90],
  [659.26, 28.000, 0.417, 90],
  [329.63, 28.500, 0.208, 90],
  [369.99, 28.750, 0.208, 90],
  [415.3, 29.000, 0.417, 90],
  [329.63, 29.500, 0.208, 90],
  [554.37, 29.750, 0.208, 90],
  [493.88, 30.000, 1.000, 90],
  [440.0, 31.000, 0.500, 90],
  // === Trombones 长号（track 13，vel 90）===
  [220.0, 0.000, 0.500, 90],
  [220.0, 0.500, 0.500, 90],
  [277.18, 0.500, 0.500, 90],
  [164.81, 1.000, 0.500, 90],
  [246.94, 1.500, 0.500, 90],
  [293.66, 1.500, 0.500, 90],
  [220.0, 2.000, 0.500, 90],
  [220.0, 2.500, 0.500, 90],
  [277.18, 2.500, 0.500, 90],
  [164.81, 3.000, 0.500, 90],
  [246.94, 3.500, 0.500, 90],
  [293.66, 3.500, 0.500, 90],
  [220.0, 4.000, 0.500, 90],
  [220.0, 4.500, 0.500, 90],
  [277.18, 4.500, 0.500, 90],
  [207.65, 5.000, 0.500, 90],
  [220.0, 5.500, 0.500, 90],
  [277.18, 5.500, 0.500, 90],
  [185.0, 6.000, 0.500, 90],
  [220.0, 6.500, 0.500, 90],
  [246.94, 6.500, 0.500, 90],
  [164.81, 7.000, 0.500, 90],
  [207.65, 7.500, 0.500, 90],
  [246.94, 7.500, 0.500, 90],
  [146.83, 8.000, 0.500, 90],
  [220.0, 8.500, 0.500, 90],
  [293.66, 8.500, 0.500, 90],
  [220.0, 9.000, 0.500, 90],
  [220.0, 9.500, 0.500, 90],
  [329.63, 9.500, 0.500, 90],
  [146.83, 10.000, 0.500, 90],
  [220.0, 10.500, 0.500, 90],
  [293.66, 10.500, 0.500, 90],
  [110.0, 11.000, 0.500, 90],
  [220.0, 11.500, 0.500, 90],
  [329.63, 11.500, 0.500, 90],
  [146.83, 12.000, 0.500, 90],
  [220.0, 12.500, 0.500, 90],
  [293.66, 12.500, 0.500, 90],
  [207.65, 13.000, 0.500, 90],
  [246.94, 13.500, 0.500, 90],
  [293.66, 13.500, 0.500, 90],
  [138.59, 14.000, 0.500, 90],
  [207.65, 14.500, 0.500, 90],
  [277.18, 14.500, 0.500, 90],
  [164.81, 15.000, 0.500, 90],
  [246.94, 15.500, 0.500, 90],
  [293.66, 15.500, 0.500, 90],
  [220.0, 16.000, 0.500, 90],
  [220.0, 16.500, 0.500, 90],
  [277.18, 16.500, 0.500, 90],
  [164.81, 17.000, 0.500, 90],
  [246.94, 17.500, 0.500, 90],
  [293.66, 17.500, 0.500, 90],
  [220.0, 18.000, 0.500, 90],
  [220.0, 18.500, 0.500, 90],
  [277.18, 18.500, 0.500, 90],
  [164.81, 19.000, 0.500, 90],
  [246.94, 19.500, 0.500, 90],
  [293.66, 19.500, 0.500, 90],
  [220.0, 20.000, 0.500, 90],
  [220.0, 20.500, 0.500, 90],
  [277.18, 20.500, 0.500, 90],
  [207.65, 21.000, 0.500, 90],
  [220.0, 21.500, 0.500, 90],
  [277.18, 21.500, 0.500, 90],
  [220.0, 22.000, 0.500, 90],
  [220.0, 22.500, 0.500, 90],
  [246.94, 22.500, 0.500, 90],
  [164.81, 23.000, 0.500, 90],
  [207.65, 23.500, 0.500, 90],
  [246.94, 23.500, 0.500, 90],
  [130.81, 24.000, 0.500, 90],
  [196.0, 24.500, 0.500, 90],
  [392.0, 24.500, 0.500, 90],
  [98.0, 25.000, 0.500, 90],
  [196.0, 25.500, 0.500, 90],
  [392.0, 25.500, 0.500, 90],
  [130.81, 26.000, 0.500, 90],
  [196.0, 26.500, 0.500, 90],
  [392.0, 26.500, 0.500, 90],
  [98.0, 27.000, 0.500, 90],
  [196.0, 27.500, 0.500, 90],
  [392.0, 27.500, 0.500, 90],
  [164.81, 28.000, 0.500, 90],
  [329.63, 28.000, 0.500, 90],
  [164.81, 28.500, 0.250, 90],
  [207.65, 28.500, 0.250, 90],
  [293.66, 28.500, 0.250, 90],
  [164.81, 28.750, 0.250, 90],
  [207.65, 28.750, 0.250, 90],
  [293.66, 28.750, 0.250, 90],
  [164.81, 29.000, 0.500, 90],
  [207.65, 29.000, 0.500, 90],
  [293.66, 29.000, 0.500, 90],
  [164.81, 29.500, 0.250, 90],
  [207.65, 29.500, 0.250, 90],
  [293.66, 29.500, 0.250, 90],
  [164.81, 29.750, 0.250, 90],
  [207.65, 29.750, 0.250, 90],
  [293.66, 29.750, 0.250, 90],
  [164.81, 30.000, 1.000, 90],
  [207.65, 30.000, 1.000, 90],
  [293.66, 30.000, 1.000, 90],
  [220.0, 31.000, 0.500, 90],
  [277.18, 31.000, 0.500, 90],
  // === Timbales 定音鼓（track 14，vel 100）===
  [110.0, 0.000, 0.500, 100],
  [164.81, 1.000, 0.500, 100],
  [110.0, 2.000, 0.500, 100],
  [164.81, 3.000, 0.500, 100],
  [110.0, 4.000, 0.500, 100],
  [164.81, 5.000, 0.500, 100],
  [110.0, 6.000, 0.500, 100],
  [164.81, 7.000, 0.500, 100],
  [110.0, 8.000, 0.500, 100],
  [110.0, 9.000, 0.500, 100],
  [110.0, 10.000, 0.500, 100],
  [110.0, 11.000, 0.500, 100],
  [110.0, 12.000, 0.500, 100],
  [110.0, 13.000, 0.500, 100],
  [164.81, 14.000, 0.500, 100],
  [164.81, 15.000, 0.500, 100],
  [110.0, 16.000, 0.500, 100],
  [164.81, 17.000, 0.500, 100],
  [110.0, 18.000, 0.500, 100],
  [164.81, 19.000, 0.500, 100],
  [110.0, 20.000, 0.500, 100],
  [164.81, 21.000, 0.500, 100],
  [110.0, 22.000, 0.500, 100],
  [164.81, 23.000, 0.500, 100],
  [164.81, 24.000, 0.500, 100],
  [164.81, 25.000, 0.500, 100],
  [164.81, 26.000, 0.500, 100],
  [164.81, 27.000, 0.500, 100],
  [164.81, 28.000, 0.500, 100],
  [164.81, 30.500, 0.250, 100],
  [164.81, 30.750, 0.250, 100],
  [110.0, 31.000, 0.500, 100],
  // === Triangulo 三角铁（track 15，vel 100）===
  [880.0, 0.500, 0.500, 100],
  [880.0, 1.500, 0.500, 100],
  [880.0, 2.500, 0.500, 100],
  [880.0, 3.500, 0.500, 100],
  [880.0, 4.500, 0.500, 100],
  [880.0, 5.500, 0.500, 100],
  [880.0, 6.500, 0.500, 100],
  [880.0, 7.500, 0.500, 100],
  [880.0, 8.500, 0.500, 100],
  [880.0, 9.500, 0.500, 100],
  [880.0, 10.500, 0.500, 100],
  [880.0, 11.500, 0.500, 100],
  [880.0, 12.500, 0.500, 100],
  [880.0, 13.500, 0.500, 100],
  [880.0, 14.500, 0.500, 100],
  [880.0, 15.500, 0.500, 100],
  [880.0, 16.500, 0.500, 100],
  [880.0, 17.500, 0.500, 100],
  [880.0, 18.500, 0.500, 100],
  [880.0, 19.500, 0.500, 100],
  [880.0, 20.500, 0.500, 100],
  [880.0, 21.500, 0.500, 100],
  [880.0, 22.500, 0.500, 100],
  [880.0, 23.500, 0.500, 100],
  [880.0, 24.500, 0.500, 100],
  [880.0, 25.500, 0.500, 100],
  [880.0, 26.500, 0.500, 100],
  [880.0, 27.500, 0.500, 100],
  [880.0, 28.000, 0.500, 100],
  [880.0, 30.500, 0.250, 100],
  [880.0, 30.750, 0.250, 100],
  [880.0, 31.000, 0.500, 100],
  // === Gran Caja 鼓钹（track 16，vel 127）===
  [61.74, 0.000, 1.000, 127],
  [61.74, 7.000, 1.000, 127],
  [61.74, 8.000, 1.000, 127],
  [61.74, 15.000, 1.000, 127],
  [61.74, 16.000, 1.000, 127],
  [61.74, 23.000, 1.000, 127],
  [61.74, 24.000, 1.000, 127],
  [61.74, 26.000, 1.000, 127],
  [61.74, 28.000, 1.000, 127],
  // === Violines I 第一小提琴（track 18，vel 120）===
  [880.0, 0.000, 0.417, 120],
  [880.0, 0.500, 0.208, 120],
  [880.0, 0.750, 0.208, 120],
  [880.0, 1.000, 0.208, 120],
  [659.26, 1.250, 0.208, 120],
  [587.33, 1.500, 0.208, 120],
  [659.26, 1.750, 0.208, 120],
  [880.0, 2.000, 0.417, 120],
  [880.0, 2.500, 0.208, 120],
  [880.0, 2.750, 0.208, 120],
  [880.0, 3.000, 0.208, 120],
  [987.77, 3.250, 0.208, 120],
  [1108.73, 3.500, 0.208, 120],
  [987.77, 3.750, 0.208, 120],
  [880.0, 4.000, 0.417, 120],
  [880.0, 4.500, 0.208, 120],
  [880.0, 4.750, 0.208, 120],
  [987.77, 5.000, 0.208, 120],
  [880.0, 5.250, 0.208, 120],
  [830.61, 5.500, 0.208, 120],
  [880.0, 5.750, 0.208, 120],
  [987.77, 6.000, 1.500, 120],
  [932.33, 7.500, 0.250, 120],
  [987.77, 7.750, 0.250, 120],
  [1174.66, 8.000, 0.500, 120],
  [1174.66, 8.500, 0.208, 120],
  [1174.66, 8.750, 0.208, 120],
  [1174.66, 9.000, 0.208, 120],
  [880.0, 9.250, 0.208, 120],
  [783.99, 9.500, 0.208, 120],
  [880.0, 9.750, 0.208, 120],
  [1174.66, 10.000, 0.417, 120],
  [1174.66, 10.500, 0.208, 120],
  [1174.66, 10.750, 0.208, 120],
  [1174.66, 11.000, 0.208, 120],
  [1318.51, 11.250, 0.208, 120],
  [1479.98, 11.500, 0.208, 120],
  [1318.51, 11.750, 0.208, 120],
  [1174.66, 12.000, 0.417, 120],
  [1174.66, 12.500, 0.208, 120],
  [1108.73, 12.750, 0.208, 120],
  [987.77, 13.000, 0.417, 120],
  [987.77, 13.500, 0.208, 120],
  [880.0, 13.750, 0.208, 120],
  [830.61, 14.000, 1.500, 120],
  [739.99, 15.500, 0.250, 120],
  [830.61, 15.750, 0.250, 120],
  [880.0, 16.000, 0.417, 120],
  [880.0, 16.500, 0.208, 120],
  [880.0, 16.750, 0.208, 120],
  [880.0, 17.000, 0.208, 120],
  [659.26, 17.250, 0.208, 120],
  [587.33, 17.500, 0.208, 120],
  [659.26, 17.750, 0.208, 120],
  [880.0, 18.000, 0.417, 120],
  [880.0, 18.500, 0.208, 120],
  [880.0, 18.750, 0.208, 120],
  [880.0, 19.000, 0.208, 120],
  [987.77, 19.250, 0.208, 120],
  [1108.73, 19.500, 0.208, 120],
  [987.77, 19.750, 0.208, 120],
  [880.0, 20.000, 0.417, 120],
  [880.0, 20.500, 0.208, 120],
  [880.0, 20.750, 0.208, 120],
  [987.77, 21.000, 0.208, 120],
  [880.0, 21.250, 0.208, 120],
  [830.61, 21.500, 0.208, 120],
  [880.0, 21.750, 0.208, 120],
  [987.77, 22.000, 1.500, 120],
  [932.33, 23.500, 0.250, 120],
  [987.77, 23.750, 0.250, 120],
  [1318.51, 24.000, 0.417, 120],
  [1318.51, 24.500, 0.208, 120],
  [1318.51, 24.750, 0.208, 120],
  [1318.51, 25.000, 0.250, 120],
  [1174.66, 25.250, 0.208, 120],
  [1046.5, 25.500, 0.208, 120],
  [1174.66, 25.750, 0.208, 120],
  [1318.51, 26.000, 0.500, 120],
  [1318.51, 26.500, 0.208, 120],
  [1318.51, 26.750, 0.208, 120],
  [1318.51, 27.000, 0.250, 120],
  [1174.66, 27.250, 0.208, 120],
  [1046.5, 27.500, 0.208, 120],
  [1174.66, 27.750, 0.208, 120],
  [1318.51, 28.000, 0.417, 120],
  [329.63, 30.500, 0.250, 120],
  [329.63, 30.750, 0.250, 120],
  [220.0, 31.000, 0.500, 120],
  // === Violines II 第二小提琴（track 19，vel 120）===
  [440.0, 0.000, 0.417, 120],
  [440.0, 0.500, 0.208, 120],
  [440.0, 0.750, 0.208, 120],
  [440.0, 1.000, 0.208, 120],
  [329.63, 1.250, 0.208, 120],
  [293.66, 1.500, 0.208, 120],
  [329.63, 1.750, 0.208, 120],
  [440.0, 2.000, 0.417, 120],
  [440.0, 2.500, 0.208, 120],
  [440.0, 2.750, 0.208, 120],
  [440.0, 3.000, 0.208, 120],
  [493.88, 3.250, 0.208, 120],
  [554.37, 3.500, 0.208, 120],
  [493.88, 3.750, 0.208, 120],
  [440.0, 4.000, 0.417, 120],
  [440.0, 4.500, 0.208, 120],
  [440.0, 4.750, 0.208, 120],
  [493.88, 5.000, 0.208, 120],
  [440.0, 5.250, 0.208, 120],
  [415.3, 5.500, 0.208, 120],
  [440.0, 5.750, 0.208, 120],
  [493.88, 6.000, 1.500, 120],
  [466.16, 7.500, 0.250, 120],
  [493.88, 7.750, 0.250, 120],
  [587.33, 8.000, 0.500, 120],
  [587.33, 8.500, 0.208, 120],
  [587.33, 8.750, 0.208, 120],
  [587.33, 9.000, 0.208, 120],
  [440.0, 9.250, 0.208, 120],
  [392.0, 9.500, 0.208, 120],
  [440.0, 9.750, 0.208, 120],
  [587.33, 10.000, 0.417, 120],
  [587.33, 10.500, 0.208, 120],
  [587.33, 10.750, 0.208, 120],
  [587.33, 11.000, 0.208, 120],
  [659.26, 11.250, 0.208, 120],
  [739.99, 11.500, 0.208, 120],
  [659.26, 11.750, 0.208, 120],
  [587.33, 12.000, 0.417, 120],
  [587.33, 12.500, 0.208, 120],
  [554.37, 12.750, 0.208, 120],
  [493.88, 13.000, 0.417, 120],
  [493.88, 13.500, 0.208, 120],
  [440.0, 13.750, 0.208, 120],
  [415.3, 14.000, 1.500, 120],
  [369.99, 15.500, 0.250, 120],
  [415.3, 15.750, 0.250, 120],
  [440.0, 16.000, 0.417, 120],
  [440.0, 16.500, 0.208, 120],
  [440.0, 16.750, 0.208, 120],
  [440.0, 17.000, 0.208, 120],
  [329.63, 17.250, 0.208, 120],
  [293.66, 17.500, 0.208, 120],
  [329.63, 17.750, 0.208, 120],
  [440.0, 18.000, 0.417, 120],
  [440.0, 18.500, 0.208, 120],
  [440.0, 18.750, 0.208, 120],
  [440.0, 19.000, 0.208, 120],
  [493.88, 19.250, 0.208, 120],
  [554.37, 19.500, 0.208, 120],
  [493.88, 19.750, 0.208, 120],
  [440.0, 20.000, 0.417, 120],
  [440.0, 20.500, 0.208, 120],
  [440.0, 20.750, 0.208, 120],
  [493.88, 21.000, 0.208, 120],
  [440.0, 21.250, 0.208, 120],
  [415.3, 21.500, 0.208, 120],
  [440.0, 21.750, 0.208, 120],
  [493.88, 22.000, 1.500, 120],
  [466.16, 23.500, 0.250, 120],
  [493.88, 23.750, 0.250, 120],
  [523.25, 24.000, 0.417, 120],
  [1046.5, 24.500, 0.208, 120],
  [1046.5, 24.750, 0.208, 120],
  [1046.5, 25.000, 0.250, 120],
  [783.99, 25.250, 0.208, 120],
  [659.26, 25.500, 0.208, 120],
  [783.99, 25.750, 0.208, 120],
  [1046.5, 26.000, 0.500, 120],
  [1046.5, 26.500, 0.208, 120],
  [1046.5, 26.750, 0.208, 120],
  [1046.5, 27.000, 0.250, 120],
  [783.99, 27.250, 0.208, 120],
  [659.26, 27.500, 0.208, 120],
  [783.99, 27.750, 0.208, 120],
  [659.26, 28.000, 0.417, 120],
  [329.63, 30.500, 0.208, 120],
  [329.63, 30.750, 0.208, 120],
  [220.0, 31.000, 0.500, 120],
  // === Violas 中提琴（track 21，vel 100）===
  [220.0, 0.000, 0.500, 100],
  [164.81, 1.000, 0.500, 100],
  [220.0, 2.000, 0.500, 100],
  [164.81, 3.000, 0.500, 100],
  [220.0, 4.000, 0.500, 100],
  [207.65, 5.000, 0.500, 100],
  [185.0, 6.000, 0.500, 100],
  [164.81, 7.000, 0.500, 100],
  [146.83, 8.000, 0.500, 100],
  [220.0, 9.000, 0.500, 100],
  [146.83, 10.000, 0.500, 100],
  [220.0, 11.000, 0.500, 100],
  [146.83, 12.000, 0.500, 100],
  [207.65, 13.000, 0.500, 100],
  [138.59, 14.000, 0.500, 100],
  [164.81, 15.000, 0.500, 100],
  [220.0, 16.000, 0.500, 100],
  [164.81, 17.000, 0.500, 100],
  [220.0, 18.000, 0.500, 100],
  [164.81, 19.000, 0.500, 100],
  [220.0, 20.000, 0.500, 100],
  [207.65, 21.000, 0.500, 100],
  [185.0, 22.000, 0.500, 100],
  [164.81, 23.000, 0.500, 100],
  [523.25, 24.000, 0.417, 100],
  [659.26, 24.000, 0.417, 100],
  [523.25, 24.500, 0.208, 100],
  [659.26, 24.500, 0.208, 100],
  [523.25, 24.750, 0.208, 100],
  [659.26, 24.750, 0.208, 100],
  [523.25, 25.000, 0.250, 100],
  [659.26, 25.000, 0.250, 100],
  [415.3, 25.250, 0.250, 100],
  [587.33, 25.250, 0.250, 100],
  [329.63, 25.500, 0.208, 100],
  [554.37, 25.500, 0.208, 100],
  [415.3, 25.750, 0.208, 100],
  [587.33, 25.750, 0.208, 100],
  [523.25, 26.000, 0.417, 100],
  [659.26, 26.000, 0.417, 100],
  [523.25, 26.500, 0.208, 100],
  [659.26, 26.500, 0.208, 100],
  [523.25, 26.750, 0.208, 100],
  [659.26, 26.750, 0.208, 100],
  [523.25, 27.000, 0.250, 100],
  [659.26, 27.000, 0.250, 100],
  [415.3, 27.250, 0.250, 100],
  [587.33, 27.250, 0.250, 100],
  [329.63, 27.500, 0.208, 100],
  [554.37, 27.500, 0.208, 100],
  [415.3, 27.750, 0.208, 100],
  [587.33, 27.750, 0.208, 100],
  [329.63, 28.000, 0.500, 100],
  [659.26, 28.000, 0.500, 100],
  [164.81, 30.500, 0.250, 100],
  [164.81, 30.750, 0.250, 100],
  [220.0, 31.000, 0.500, 100],
  // === Violoncellos 大提琴（track 22，vel 100）===
  [138.59, 0.000, 2.000, 100],
  [164.81, 0.000, 2.000, 100],
  [138.59, 2.000, 2.000, 100],
  [164.81, 2.000, 2.000, 100],
  [138.59, 4.000, 2.000, 100],
  [164.81, 4.000, 2.000, 100],
  [138.59, 6.000, 2.000, 100],
  [164.81, 6.000, 2.000, 100],
  [138.59, 8.000, 2.000, 100],
  [164.81, 8.000, 2.000, 100],
  [138.59, 10.000, 2.000, 100],
  [164.81, 10.000, 2.000, 100],
  [138.59, 12.000, 2.000, 100],
  [164.81, 12.000, 2.000, 100],
  [138.59, 14.000, 2.000, 100],
  [164.81, 14.000, 2.000, 100],
  [138.59, 16.000, 2.000, 100],
  [164.81, 16.000, 2.000, 100],
  [138.59, 18.000, 2.000, 100],
  [164.81, 18.000, 2.000, 100],
  [138.59, 20.000, 2.000, 100],
  [164.81, 20.000, 2.000, 100],
  [138.59, 22.000, 2.000, 100],
  [164.81, 22.000, 2.000, 100],
  [138.59, 24.000, 2.000, 100],
  [164.81, 24.000, 2.000, 100],
  [138.59, 26.000, 2.000, 100],
  [164.81, 26.000, 2.000, 100],
  [138.59, 28.000, 2.000, 100],
  [164.81, 28.000, 2.000, 100],
  [138.59, 30.000, 2.000, 100],
  [164.81, 30.000, 2.000, 100],
  // === Contrabajo 低音提琴（track 23，vel 90）===
  [220.0, 0.000, 0.500, 90],
  [164.81, 1.000, 0.500, 90],
  [220.0, 2.000, 0.500, 90],
  [164.81, 3.000, 0.500, 90],
  [220.0, 4.000, 0.500, 90],
  [207.65, 5.000, 0.500, 90],
  [185.0, 6.000, 0.500, 90],
  [164.81, 7.000, 0.500, 90],
  [146.83, 8.000, 0.500, 90],
  [220.0, 9.000, 0.500, 90],
  [146.83, 10.000, 0.500, 90],
  [220.0, 11.000, 0.500, 90],
  [146.83, 12.000, 0.500, 90],
  [103.83, 13.000, 0.500, 90],
  [138.59, 14.000, 0.500, 90],
  [164.81, 15.000, 0.500, 90],
  [110.0, 16.000, 0.500, 90],
  [164.81, 17.000, 0.500, 90],
  [220.0, 18.000, 0.500, 90],
  [164.81, 19.000, 0.500, 90],
  [220.0, 20.000, 0.500, 90],
  [207.65, 21.000, 0.500, 90],
  [185.0, 22.000, 0.500, 90],
  [164.81, 23.000, 0.500, 90],
  [130.81, 24.000, 0.500, 90],
  [98.0, 25.000, 0.500, 90],
  [130.81, 26.000, 0.500, 90],
  [98.0, 27.000, 0.500, 90],
  [82.41, 28.000, 0.500, 90],
  [82.41, 30.500, 0.250, 90],
  [82.41, 30.750, 0.250, 90],
  [110.0, 31.000, 0.500, 90],
]
// 共 32 个低音音符，相对时间 0 ~ 32.0 beat
    const melodyTail = (melody) => melody.reduce((sum, note) => sum + note[1], 0)
    // 音量校准：原始音符包络峰值 0.9 乘校准系数（浏览器最大 gain / 原始峰值 = 1/0.9），
    // 提升到浏览器支持的最大 gain 1.0（恰好不触发裁剪）。config 的音量倍数直接作为
    // 总增益：1.0x 恰好输出满幅度，嫌小时可用 >1.0 触发裁剪增益来加音量。
    const BASE_PEAK = 0.9
    const BROWSER_MAX_GAIN = 1.0
    const VOLUME_CALIBRATION = BROWSER_MAX_GAIN / BASE_PEAK
    const MELODY_PEAK = BASE_PEAK * VOLUME_CALIBRATION
    // 声能能量模型：声能 ∝ peak²（E = ∫包络²dt）。长音/颤音峰值按「能量密度对齐短音」压低，
    // 避免长时值音能量过大触发 clip / 刺耳；短音峰值不动（作响度基准）。
    // 短音基准 T_S=0.13s，归一化声能 E_S_NORM=0.0125（attack线性+指数衰减的∫g²dt）。
    // 长音 linear 包络（attack0.05+sustain+release0.10）归一化声能 K_l(T)=T-0.10。
    // peak 系数 = sqrt(E_S_NORM·T_l/(T_S·K_l))；声能∝peak²，故对能量系数开方得 peak 系数。
    const TRILL_SHORT_REF_DUR = 0.13
    const TRILL_SHORT_ENERGY = 0.0125
    function energyBalancedPeak(duration) {
      const kl = duration - 0.10  // 长音归一化声能 K_l(T)：attack/2+release/2 与 sustain 合成 = T-0.10
      return MELODY_PEAK * Math.sqrt(TRILL_SHORT_ENERGY * duration / (TRILL_SHORT_REF_DUR * kl))
    }
    let alertAudioContext = null
    let activeAlert = null
    let activeFileSource = null
    function stopAlertMelody() {
      // 停合成音：清理定时器 + 停止所有振荡器。
      if (activeAlert !== null) {
        const { oscs, cleanupTimer } = activeAlert
        if (cleanupTimer !== undefined) clearTimeout(cleanupTimer)
        for (const osc of oscs) { try { osc.stop() } catch { /* 已停止 */ } }
        activeAlert = null
      }
      // 停文件播放：关闭问答卡片时文件音（BufferSource）也要一起停，
      // 否则阻塞音配置成播放文件时，UI 关了音乐还在响。
      if (activeFileSource !== null) {
        try { activeFileSource.stop() } catch { /* 已停止 */ }
        activeFileSource = null
      }
    }
    // 播放音频文件：配置的是本机路径（相对插件文件夹或绝对路径），宿主注册了
    // /meow-audio 路由把路径解析成插件文件夹内的文件返回音频。fetch → 检查 resp.ok
    // → decodeAudioData → BufferSource 接 gain 播放。文件不存在/越界/解析失败/解码
    // 失败（含 decode 出空 buffer 的浏览器行为）一律回落 playAlertMelody(volume, type)，
    // 避免提醒静默失败。
    function playAudioFile(path, volume, type) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext
        if (AudioCtx === undefined) { playAlertMelody(volume, type); return }
        if (alertAudioContext === null || alertAudioContext.state === 'closed') {
          alertAudioContext = new AudioCtx()
        }
        const audio = alertAudioContext
        void audio.resume()
        // 路径编码进 route URL：encodeURIComponent 把 /、空格、中文（全角冒号等）
        // 都转成安全的 percent-encoding，宿主 decodeURIComponent 后解析本机文件。
        const url = `/meow-audio/${encodeURIComponent(path)}`
        fetch(url)
          .then((resp) => {
            // 非 2xx（404 不存在 / 403 越界 / 400 非法路径）直接当失败回落，
            // 不再拿错误页内容去解码。
            if (!resp.ok) throw new Error(`meow-audio: ${String(resp.status)}`)
            return resp.arrayBuffer()
          })
          .then((buf) => audio.decodeAudioData(buf))
          .then((audioBuffer) => {
            // 某些浏览器对非音频数据不 reject 而是 resolve 一个 0 时长的空 buffer，
            // 这种「解码成功但没声音」同样当失败回落，避免提醒静默失败。
            if (audioBuffer === undefined || audioBuffer.duration <= 0) throw new Error('meow-audio: empty buffer')
            if (activeFileSource !== null) { try { activeFileSource.stop() } catch { /* 已停止 */ } }
            const source = audio.createBufferSource()
            source.buffer = audioBuffer
            const gain = audio.createGain()
            gain.gain.value = volume
            source.connect(gain)
            gain.connect(audio.destination)
            activeFileSource = source
            source.onended = () => { if (activeFileSource === source) activeFileSource = null }
            source.start()
          })
          .catch(() => { playAlertMelody(volume, type) })
      } catch {
        playAlertMelody(volume, type)
      }
    }
    // 颤音：两个持续音（基音 freq + 上方邻音 trillUpper）同时播放，通过 gain 音量交叉决定
    // 当前主导音（改变音量，不改变音高），避免每个交替音独立 start/stop 的咔哒声。
    // 9 个步骤：前 8 步快速交替（平分总长 3/4，低-高-低-高…），第 9 步回主音占 1/4 渐弱收尾。
    // 峰值按声能能量模型压低。返回新的调度游标。
    function scheduleTrill(audio, dest, oscs, start, freq, trillUpper, duration) {
      const oscLow = audio.createOscillator()
      const oscHigh = audio.createOscillator()
      const gLow = audio.createGain()
      const gHigh = audio.createGain()
      oscLow.type = 'sine'
      oscLow.frequency.value = freq
      oscHigh.type = 'sine'
      oscHigh.frequency.value = trillUpper
      oscLow.connect(gLow)
      gLow.connect(dest)
      oscHigh.connect(gHigh)
      gHigh.connect(dest)
      const peak = energyBalancedPeak(duration)
      const step = (duration * 0.75) / 8  // 前 8 步每步时长（平分 3/4）
      const end = duration * 0.25         // 第 9 步时长
      // 步骤 1：低音淡入建立主导
      gLow.gain.setValueAtTime(0, start)
      gHigh.gain.setValueAtTime(0, start)
      gLow.gain.linearRampToValueAtTime(peak, start + step)
      gHigh.gain.linearRampToValueAtTime(0, start + step)
      // 步骤 2-8：交替 crossfade（奇数步低主导、偶数步高主导）
      for (let s = 2; s <= 8; s++) {
        const t = start + (s - 1) * step
        const low = (s % 2 === 1)
        gLow.gain.linearRampToValueAtTime(low ? peak : 0, t + step)
        gHigh.gain.linearRampToValueAtTime(low ? 0 : peak, t + step)
      }
      // 步骤 9：回主音（低音）淡入 + 整体渐弱，占 1/4 时长
      const t9 = start + 8 * step
      gLow.gain.linearRampToValueAtTime(peak, t9 + end * 0.4)
      gHigh.gain.linearRampToValueAtTime(0, t9 + end * 0.4)
      gLow.gain.linearRampToValueAtTime(0, t9 + end)
      oscLow.start(start)
      oscHigh.start(start)
      oscLow.stop(start + duration + 0.02)
      oscHigh.stop(start + duration + 0.02)
      oscs.push(oscLow, oscHigh)
      return start + duration
    }
    function playAlertMelody(volume = 2, type = 'completion') {
      // 阻塞音与完成音统一播放卡门序曲（主人要求），melody 不再按 type 区分。
      const melody = COMPLETION_MELODY
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext
        if (AudioCtx === undefined) return
        stopAlertMelody()
        if (alertAudioContext === null || alertAudioContext.state === 'closed' || alertAudioContext.currentTime > 30) {
          if (alertAudioContext !== null) { try { alertAudioContext.close() } catch { /* ignore */ } }
          alertAudioContext = new AudioCtx()
        }
        const audio = alertAudioContext
        void audio.resume()
        // TODO: 标签页不活跃（切到后台）时浏览器可能 suspend AudioContext 或降低音频优先级，
        // 导致提示音不触发。待研究后台唤醒方案（可见性监听 / 后台 resume），暂不修。
        const now = audio.currentTime + 0.03
        const oscs = []
        let cursor = now
        let accomEndSec = 0
        // masterGain 节点：config 音量倍数直接作为总增益。音符峰值已校准到浏览器最大
        // （MELODY_PEAK = 1.0），1.0x 恰好不裁剪，>1.0 触发裁剪增益加音量，<1.0 降低。
        const master = audio.createGain()
        master.gain.value = volume
        master.connect(audio.destination)
        for (const note of melody) {
          const [freq, duration, trillUpper] = note
          if (trillUpper !== undefined) {
            cursor = scheduleTrill(audio, master, oscs, cursor, freq, trillUpper, duration)
            continue
          }
          const osc = audio.createOscillator()
          const gain = audio.createGain()
          osc.type = 'sine'
          osc.frequency.value = freq
          osc.connect(gain)
          gain.connect(master)
          if (duration >= 0.35) {
            // 长音：linear attack 柔和起音，sustain 保持峰值，linear release 平滑收尾。
            // 峰值按声能能量模型压低（能量密度对齐短音），避免高频长音能量过大触发 clip / 刺耳。
            const attack = 0.05
            const release = 0.10
            const peak = energyBalancedPeak(duration)
            gain.gain.setValueAtTime(0, cursor)
            gain.gain.linearRampToValueAtTime(peak, cursor + attack)
            gain.gain.setValueAtTime(peak, cursor + duration - release)
            gain.gain.linearRampToValueAtTime(0, cursor + duration)
          } else {
            // 短音：detached，attack 后自然衰减到静音
            const attack = duration * 0.15
            gain.gain.setValueAtTime(0.0001, cursor)
            gain.gain.exponentialRampToValueAtTime(MELODY_PEAK, cursor + attack)
            gain.gain.exponentialRampToValueAtTime(0.0001, cursor + duration)
          }
          osc.start(cursor)
          osc.stop(cursor + duration + 0.05)
          oscs.push(osc)
          cursor += duration
        }
        // 和声 accompaniment：全声部（16 个 MIDI 声部），与旋律按时间轴并行播放。
        // 阻塞音与完成音统一卡门序曲，两者都带和声（主人要求）。
        // beat 换算成秒（旋律 115 BPM）；各声部音量按 MIDI velocity/127 缩放（与原作力度一致），
        // 多声部叠加再由 ACCOMP_LEVEL 整体压低避免裁剪。内容不好的声部可在数据里整段注释关闭。
        {
          const secPerBeat = 60 / 115
          const ACCOMP_LEVEL = 0.2  // 多声部叠加的整体伴奏音量，可调
          const accom = audio.createGain()
          accom.gain.value = ACCOMP_LEVEL
          accom.connect(master)
          for (const [freq, startBeat, durBeat, velocity] of COMPLETION_ACCOMP) {
            const t = now + startBeat * secPerBeat
            const dur = durBeat * secPerBeat
            const osc = audio.createOscillator()
            const g = audio.createGain()
            osc.type = 'triangle'
            osc.frequency.value = freq
            osc.connect(g)
            g.connect(accom)
            // velocity 缩放：该声部峰值 = 基准峰值 × velocity/127，与 MIDI 各声部力度一致
            const peak = MELODY_PEAK * (velocity / 127)
            const attack = Math.min(0.02, dur * 0.2)
            const release = Math.min(0.05, dur * 0.3)
            g.gain.setValueAtTime(0.0001, t)
            g.gain.exponentialRampToValueAtTime(peak, t + attack)
            g.gain.setValueAtTime(peak, t + dur - release)
            g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
            osc.start(t)
            osc.stop(t + dur + 0.05)
            oscs.push(osc)
            accomEndSec = Math.max(accomEndSec, startBeat * secPerBeat + dur)
          }
        }
        const cleanupTimer = setTimeout(() => { stopAlertMelody() }, (Math.max(melodyTail(melody), accomEndSec) + 0.5) * 1000)
        activeAlert = { oscs, cleanupTimer }
      } catch {
        // 音频不可用或播放失败时静默降级，绝不影响交互。
      }
    }

    /**
     * 把 `/ToT`、`/tot`、`/喵树` 桥接到宿主命令 `/tot`。
     *
     * 宿主命令名只能是小写 ASCII（`^[a-z][a-z0-9_-]*$`），所以自定义插件
     * 无法直接注册 `/ToT`；这里注册一个 slash source 接管带参数的中文/大写
     * 拼写，claim 的 submit 调 `remote.commands.execute(sessionId, '/tot ...')`。
     * 输入触发服务不可用时只是不提供 `/ToT` 别名，不影响设置页。
     * @param ctx - 客户端根 context。
     */
    function registerTotSlashSource(ctx) {
      if (typeof ctx.inject !== 'function') return
      ctx.inject(['inputTriggers'], (scope) => {
        const inputTriggers = scope.inputTriggers
        if (inputTriggers === undefined || typeof inputTriggers.registerSource !== 'function') return
        const TOKEN_RE = /^\/(?:ToT|tot|喵树)$/u
        const LINE_RE = /^\/(?:ToT|tot|喵树)(?=\s|$)/u
        const makeClaim = (sessionId, token) => ({
          name: 'tot',
          token: `${token} `,
          hint: '<需求>',
          submit: async (args, _actx, attachments) => {
            if (Array.isArray(attachments) && attachments.length > 0) {
              return { kind: 'error', text: '/ToT 不支持附件，请把需求写在命令文本里。' }
            }
            const text = typeof args === 'string' ? args.trim() : ''
            const line = text.length === 0 ? '/tot' : `/tot ${text}`
            try {
              const result = await ctx.remote.commands.execute(sessionId, line, [])
              if (!result.ok) return { kind: 'error', text: `${result.error.message} (${result.error.code})` }
              if (result.value === undefined) return { kind: 'error', text: 'unknown or malformed command: /tot' }
              return result.value.result.kind === 'error'
                ? { kind: 'error', text: result.value.result.text }
                : { kind: 'success' }
            } catch (error) {
              return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
            }
          },
        })
        const source = {
          trigger: '/',
          name: 'meow-tot',
          order: -1,
          showGroupTitle: false,
          async candidates(_session, req) {
            if (req?.position !== undefined && req.position !== 'leading') return []
            const query = typeof req?.query === 'string' ? req.query : ''
            if (query.length > 0) {
              const lower = query.toLowerCase()
              const matches = 'tot'.startsWith(lower) || '喵树'.startsWith(query)
              if (!matches) return []
            }
            return [{
              name: 'ToT',
              label: '喵树',
              description: '三层喵树探索与调度（/ToT <需求>）',
              hint: '<需求>',
            }]
          },
          onPick(pick) {
            return { claim: makeClaim(pick.session.sessionId, '/ToT') }
          },
          matchSpace(session, token) {
            if (!TOKEN_RE.test(token)) return undefined
            return { claim: makeClaim(session.sessionId, token) }
          },
          async matchEnter(session, line, _signal, envelope) {
            if (!LINE_RE.test(line)) return undefined
            if ((envelope?.attachments ?? 0) > 0) {
              throw new Error('/ToT 不支持附件，请把需求写在命令文本里。')
            }
            const ws = line.search(/\s/u)
            const token = ws === -1 ? line : line.slice(0, ws)
            return { claim: makeClaim(session.sessionId, token) }
          },
          async matchClaim(session, token) {
            if (!TOKEN_RE.test(token)) return undefined
            return makeClaim(session.sessionId, token)
          },
        }
        scope.effect(() => inputTriggers.registerSource(source), 'zh-meow: /ToT slash source')
      })
    }

    // git 状态缓存：sessionId → 状态快照。指示器查询压到「会话生命周期内只查一次」：
    // 组件卸载重挂载时命中缓存不再调 meow-git-status 命令，把命令调用记录进一步压低。
    // 页面刷新会丢缓存（内存态），刷新后再查一次——这是前端状态丢失的固有问题。
    const gitStateCache = new Map()

    /**
     * 输入框提交提醒开关 + git 状态（挂在 conversation.input.left，权限排旁）。
     *
     * 显示当前工作区的 git 分支或仓库状态，加一个「提交提醒：」标签 + 两个独立
     * checkbox（默认都启用）：
     *   - 「轮次开始时」：每轮对话开始时检测工作区，有未提交修改就提醒模型先提交；
     *   - 「首次写入后」：模型 write/bash 改动工作区后检测，有未提交修改就提醒提交。
     * 分支显示受设置页「显示 git 分支」（gitBranchDisplay）控制：关闭时不显示分支
     * （含占位），只保留提交提醒 checkbox。提醒注入另受设置页「注入提交提醒」总开关
     * （commitReminderEnabled）控制，那部分在宿主侧生效。
     * git 状态经宿主 meow-git-status 命令拉取，但压到会话生命周期内只查一次：
     * 命中 gitStateCache 不再调命令，组件卸载重挂载也不重查（不做定时 / 聚焦刷新）；
     * 页面刷新会丢缓存再查一次。分支名在会话期间一般不变。
     * @param props - 槽位 props：`sessionId`、注入的 `queryGitStatus` / `form` 等与 `t`。
     * @returns 指示器元素；查询未就绪时渲染一个占位。
     */
    function GitStatusSeat(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const snapshot = useForm(props)
      const [gitState, setGitState] = React.useState(null)

      // queryGitStatus 由 inject 按会话新建，引用每次渲染都变；用 ref 保存最新引用，
      // 让查询副作用只依赖稳定的 sessionId。
      const queryRef = React.useRef(null)
      queryRef.current = typeof props.queryGitStatus === 'function' ? props.queryGitStatus : null

      // 两个时机开关与分支显示默认开启：缺字段或值非 false 都视为启用。
      const value = snapshot.value !== undefined && snapshot.value !== null ? snapshot.value : {}
      const turnStart = value.commitReminderTurnStart !== false
      const firstWrite = value.commitReminderFirstWrite !== false
      const gitBranchDisplay = value.gitBranchDisplay !== false

      // 查询频率压到最低：会话生命周期内只查一次——命中 gitStateCache 直接用，
      // 组件卸载重挂载不重查；sessionId 变化时查新会话。不做定时 / 聚焦刷新。
      React.useEffect(() => {
        const sessionId = props.sessionId
        if (sessionId === undefined) return
        // 会话内只查一次：缓存命中直接用，不再调 meow-git-status 命令。
        const cached = gitStateCache.get(sessionId)
        if (cached !== undefined) {
          setGitState(cached)
          return
        }
        const query = queryRef.current
        if (typeof query !== 'function') return
        let cancelled = false
        void (async () => {
          try {
            const state = await query()
            if (!cancelled && state !== null && typeof state === 'object') {
              gitStateCache.set(sessionId, state)
              setGitState(state)
            }
          } catch {
            // 查询失败：保持占位，下次会话切换再试。
          }
        })()
        return () => { cancelled = true }
      }, [props.sessionId])

      const save = (field, next) => {
        if (props.form === undefined || typeof props.form.set !== 'function') return
        props.form.set(field, next).catch(() => {})
      }

      const checkbox = (field, checked, labelKey) => h('label', { style: gitSeatItemStyle, title: t('gitSeatHint') },
        h('input', {
          type: 'checkbox',
          style: gitCheckboxStyle,
          checked,
          'aria-label': t(labelKey),
          onChange: (event) => { save(field, event.target.checked) },
        }),
        h('span', null, t(labelKey)),
      )

      // gitBranchDisplay 关闭：不显示分支（含查询未就绪的占位），只渲染提交提醒部分。
      if (!gitBranchDisplay) {
        return h('span', { style: gitSeatStyle, title: t('gitSeatHint') },
          h('span', null, t('commitReminderLabel')),
          checkbox('commitReminderTurnStart', turnStart, 'reminderTurnStart'),
          checkbox('commitReminderFirstWrite', firstWrite, 'reminderFirstWrite'),
        )
      }

      // gitBranchDisplay 开启：查询未就绪 / 无会话显示占位。
      if (gitState === null) {
        return h('span', { style: gitSeatStyle, title: t('gitSeatHint') }, 'git: …')
      }

      const branchText = gitState.kind === 'no-repo'
        ? t('gitNoRepo')
        : (typeof gitState.branch === 'string' && gitState.branch.length > 0 ? gitState.branch : '(no branch)')

      return h('span', { style: gitSeatStyle, title: t('gitSeatHint') },
        h('span', null, `git: ${branchText}`),
        h('span', null, t('commitReminderLabel')),
        checkbox('commitReminderTurnStart', turnStart, 'reminderTurnStart'),
        checkbox('commitReminderFirstWrite', firstWrite, 'reminderFirstWrite'),
      )
    }

    /**
     * 浏览器半侧插件入口。
     * @param ctx - 客户端插件 context。
     */
    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, DICTS), 'zh-meow: settings locale')
      registerTotSlashSource(ctx)
      const form = ctx.configForms.get(ENTRY_ID)
      const subscribe = (listener) => form.subscribe(listener)
      const getSnapshot = () => form.getSnapshot()
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'meow-team',
        order: 30,
        label: () => t('title'),
        locale: NS,
        inject: () => ({ form, subscribe, getSnapshot }),
      }, MeowTeamSettings)), 'zh-meow: settings section')

      // 输入框提交提醒开关 + git 状态：注册到 conversation.input.left（权限排旁的 list 槽）。
      // git 状态经宿主 meow-git-status 命令拉取，指示器压到会话生命周期内只查一次
      // （命中 gitStateCache 不重查，不做定时 / 聚焦刷新），把命令调用记录压到最低。
      ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: 'meow-commit-reminder',
        locale: NS,
        inject: (sessionId) => ({
          form,
          subscribe,
          getSnapshot,
          queryGitStatus: async () => {
            try {
              const result = await ctx.remote.commands.execute(sessionId, '/meow-git-status', [])
              if (result !== null && typeof result === 'object' && result.ok === true
                && result.value !== null && typeof result.value === 'object'
                && result.value.result !== null && typeof result.value.result === 'object'
                && result.value.result.kind === 'success' && typeof result.value.result.text === 'string') {
                return JSON.parse(result.value.result.text)
              }
            } catch {
              // 命令不可用 / JSON 解析失败：返回 null，指示器保持占位。
            }
            return null
          },
        }),
      }, GitStatusSeat)), 'zh-meow: commit reminder seat')

      // ── 交互声音提醒 ─────────────────────────────────────────────
      // 读 volatile 配置；配置服务不可用时按关闭处理，监听器永远不应该因为配置问题抛错。
      // 阻塞音/完成音各自独立：开关、播放文件路径、音量倍数。
      const readSoundConfig = (prefix) => {
        try {
          const value = getSnapshot().value || {}
          const volume = value[`${prefix}Volume`]
          return {
            enabled: value[`${prefix}Enabled`] === true,
            file: typeof value[`${prefix}File`] === 'string' ? value[`${prefix}File`].trim() : '',
            // 音量归一化：非法/越界回落到默认 2（这里比的是 volume 本身，不是 value 对象）。
            volume: typeof volume === 'number' && Number.isFinite(volume) && volume >= 0.1 && volume <= 4 ? volume : 2,
          }
        } catch {
          return { enabled: false, file: '', volume: 2 }
        }
      }
      // 去抖：500ms 内不重复播放。一次交互可能同时触发问答与审批事件，
      // 不去抖就会叠音。
      let lastPlayedAt = 0
      const playIfEnabled = (type = 'completion') => {
        const prefix = type === 'blocking' ? 'blocking' : 'completion'
        const config = readSoundConfig(prefix)
        const now = Date.now()
        const sinceLast = now - lastPlayedAt
        if (!config.enabled) return
        if (sinceLast < 500) return
        lastPlayedAt = now
        if (config.file !== '') {
          playAudioFile(config.file, config.volume, type)
        } else {
          playAlertMelody(config.volume, type)
        }
      }

      // 主会话集合：api-session/added 只发布 lead 会话（子代理不发布），
      // 用它把「对话结束」提示过滤到主会话；子代理结束保持安静。
      const mainSessions = new Set()
      // 每个会话的上一次 running 状态，用来检测 true→false 的转变。
      const lastRunning = new Map()

      // 问答交互（ask_user_question、exit_plan_mode）：播放提醒音，等答案
      // 返回（问答卡片关闭）时停止音乐，再委托官方 UI。async 监听器返回
      // Promise<答案>，Cordis waterfall 兼容。
      ctx.remote.$on('user-questions/request', async function (request, next) {
        playIfEnabled('blocking')
        try {
          return await next()
        } finally {
          stopAlertMelody()
        }
      })
      // 审批交互（sandbox 提权、工具权限、CUA）：播完委托官方 UI。
      ctx.remote.$on('approval/request', function (request, next) {
        playIfEnabled('blocking')
        return next()
      })
      // 学习哪些会话是主会话（lead）。
      ctx.remote.$on('api-session/added', (summary) => {
        if (summary !== null && typeof summary === 'object' && summary.sessionId !== undefined) {
          mainSessions.add(summary.sessionId)
        }
      })
      // 对话结束：只在主会话且 running true→false 时提示。
      ctx.remote.$on('api-session/status', (sessionId, running) => {
        const was = lastRunning.get(sessionId)
        lastRunning.set(sessionId, running === true)
        if (was !== true || running !== false) return
        // 插件刚加载、还没收到任何 added 时 mainSessions 为空，宁可多播
        // 不漏播主会话；一旦学到主会话集合，就严格按集合过滤子代理。
        if (mainSessions.size > 0 && !mainSessions.has(sessionId)) return
        playIfEnabled('completion')
      })
    }

    return { inject: ['slots', 'locale', 'configForms', 'remote', 'remote.commands'], apply }
  },
})
