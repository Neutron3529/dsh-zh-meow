/**
 * 喵体中文团队配置服务。
 *
 * 这个文件是 profile 顶层的一个普通插件条目（`meow-team-config`），它的
 * Config 会被 DSH 设置页当成可编辑命名空间。设置页的「喵体中文」分区通过
 * `ctx.configForms.get('meow-team-config')` 读写这里声明的 volatile 字段。
 *
 * 字段语义：
 *   - `ptc` 决定喵体中文用哪种工具执行器：`true`（默认）走 PTC 模式，模型写
 *     `run_code` 程序来调工具；`false` 走原生模式，模型直接逐个调工具。
 *     宿主没有挂 PTC runtime 时自动退回原生模式。
 *   - `mergeReadWrite` 决定 PTC 提示词里要不要那段「合并读写」指引：`true`（默认）
 *     会说明写文件撞上 `file changed since it was read` 时，就在同一个 `run_code`
 *     程序里重新读再写，别把读写拆成两次程序调用；`false` 则不出现这段文字。
 *     它只改提示词，不动执行器与 SDK 结构；原生模式本来就没有这个指引。
 *   - `model` 留空（空字符串）= 继承父 agent 的模型；否则写成 `provider/model`。
 *   - `effort` 留空 = 继承父 agent 的思考强度；否则是 `off` / `low` / `high` /
 *     `max`（或模型自己声明的值）。
 *   - `mode` 决定管家如何给校验者发任务：`two-round` 先只给原版任务、第二轮
 *     再给问答；`one-shot` 一次给全。
 *   - `liveCompact` 是喵切（轮末小切）的配置：`enabled` 总开关（默认关）、
 *     `keepRounds` 保留轮数，以及 `min` / `chunkMax` / `pointer` / `stop`
 *     四条阈值线；每条线都是「比例 + 数量 + 上限/下限勾选」，比例按当前
 *     模型的上下文窗口折算。比例或数量的 -1 是停用哨兵（设置页留空/填负数）：
 *     单项停用就只用另一项，两项都停用这条线整体不参与计算。见 `./live-compact.js`。
 *   - `gitUserName` / `gitEmailLocal` / `gitEmailDomain` 是 git 提交身份的三个模板：
 *     `user.name` 默认 `${model}.${effort}`，email 前半默认 `${provider}`、后半默认
 *     `dsh.meow`。组装提示词时用当前会话的 route 与思考强度填充，拼成
 *     `user.name` 与 `user.email` 并写成 `meow:git-identity` 段落；三个模板全空表示
 *     不给模型任何 git 提交身份提示。见 `./git-identity.js`。
 *   - `gitBranchDisplay` 控制输入框 git 指示器是否显示 `git: <branch>` 分支，默认开启；
 *     关闭则隐藏分支显示（提交提醒 checkbox 保留）。
 *   - `commitReminderEnabled` 是提交提醒的总开关，默认开启；关闭后 REMINDER_TEXT
 *     一律不注入（无论两个时机开关）。
 *   - `commitReminderTurnStart` / `commitReminderFirstWrite` 控制输入框 git 指示器的
 *     两个「提交提醒」开关，默认都开启：前者在每轮对话开始时、后者在模型首次
 *     write/bash 改动工作区后，若工作区还有未提交修改，向模型注入一次性提交提醒
 *     （同一未提交周期只提醒一次，提交后重置）。见 `./git-status.js` 与 `./git-commit-reminder.js`。
 *   - `blockingEnabled` / `completionEnabled` 分别控制「阻塞音」（AI 调用需要用户
 *     交互的工具：ask_user_question、exit_plan_mode、审批）与「完成音」（主会话
 *     结束时）的浏览器播放开关，默认都关闭。子代理结束不提示，只有主会话（lead）
 *     结束才提示完成音。
 *   - `blockingFile` / `completionFile` 是可选的播放文件路径（本机路径：相对插件
 *     文件夹或绝对路径）：填写后对应提醒播放该音频文件；留空则播放内置默认合成音
 *     （完成音为卡门序曲）。宿主侧 /meow-audio 路由负责把路径解析成插件文件夹内的
 *     文件返回音频，文件不存在或解码失败时浏览器侧回落合成音。
 *   - `blockingVolume` / `completionVolume` 是各自提醒音的音量倍数（0.1～4，默认 2）：
 *     播放时峰值音量乘上它，设置页保存后即时生效。
 *   - `tot` 是喵树（/ToT）状态机配置：所有字段由用户在设置页维护，AI 只读执行。
 *     字段名与默认值见 `tot-core.js` 的 `DEFAULT_TOT_CONFIG` 与 `docs/ToT.md`；
 *     每次 `/ToT` 启动时拍一次只读快照，运行中的 run 不再读取新值。
 *
 * 管家自己没有可写字段：它的模型与思考强度由 DSH 的会话模型选择器决定，
 * 子 agent 的「继承」就是继承管家当前的 route 与 effort。
 *
 * @module zh-meow/team-config
 */

import { Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

import {
  DEFAULT_BASE_URL,
  DEFAULT_PREFIX_RULES,
  normalizeBaseURL,
  normalizePrefixRules,
} from './deepseek-prefix-core.js'
import { DEFAULT_GIT_IDENTITY } from './git-identity.js'
import { DEFAULT_LIVE_COMPACT, normalizeLiveCompactConfig } from './live-compact-core.js'
import { DEFAULT_TOT_CONFIG, normalizeTotConfig } from './tot-core.js'

/** 默认校验者槽位：两个都继承模型，一个 high 两轮、一个 max 一次拿全。 */
const DEFAULT_VERIFIERS = [
  { id: 'v1', enabled: true, model: '', effort: 'high', mode: 'two-round' },
  { id: 'v2', enabled: true, model: '', effort: 'max', mode: 'one-shot' },
]

/** 单个校验者槽位。 */
const Verifier = z.object({
  id: z.string().required(),
  enabled: z.boolean().default(true),
  model: z.string().default(''),
  effort: z.string().default(''),
  mode: z.union(['two-round', 'one-shot']).default('one-shot'),
})

/** 单条 DeepSeek 前缀规则：role 是匹配条件，reasoning_content 是插入内容。 */
const PrefixRule = z.object({
  role: z.string().required(),
  reasoning_content: z.string().default(''),
})

/**
 * 一条阈值线：比例 + 数量 + 上限/下限。
 *
 * `ratio` 是当前模型上下文窗口的占比（0～1]；`limit` 是 token 数量。
 * 两者的 -1 都是停用哨兵（设置页里留空或填负数），表示这一项不参与
 * 计算；`isCap` 为 true 时数量当上限（有效值取较小），false 当下限
 * （取较大），只在两项都启用时起作用。窗口不可知时退回纯数量。
 */
const LiveLine = z.object({
  ratio: z.number().min(-1).max(1).default(0),
  limit: z.number().step(1).min(-1).default(0),
  isCap: z.boolean().default(true),
})

/** 单条喵切（轮末小切）的配置：总开关、保留轮数、摘要模式与四条阈值线。 */
const LiveCompact = z.object({
  enabled: z.boolean().default(false),
  keepRounds: z.number().step(1).min(1).default(DEFAULT_LIVE_COMPACT.keepRounds),
  /** 摘要模式：'model' 调 LLM（失败回退规则摘录），'rules' 纯规则摘录。 */
  summarizeMode: z.string().default(DEFAULT_LIVE_COMPACT.summarizeMode),
  min: LiveLine.default({ ...DEFAULT_LIVE_COMPACT.min }),
  chunkMax: LiveLine.default({ ...DEFAULT_LIVE_COMPACT.chunkMax }),
  pointer: LiveLine.default({ ...DEFAULT_LIVE_COMPACT.pointer }),
  stop: LiveLine.default({ ...DEFAULT_LIVE_COMPACT.stop }),
})

/** 喵树状态机配置：字段名与 docs/ToT.md 一致，全部只读执行（由用户维护）。 */
const TotConfig = z.object({
  max_exploration_depth: z.number().step(1).min(1).default(DEFAULT_TOT_CONFIG.max_exploration_depth),
  max_directions_per_score: z.number().step(1).min(1).default(DEFAULT_TOT_CONFIG.max_directions_per_score),
  max_subagents_total: z.number().step(1).min(1).default(DEFAULT_TOT_CONFIG.max_subagents_total),
  max_duration: z.number().step(1).min(0).default(DEFAULT_TOT_CONFIG.max_duration),
  max_tokens: z.number().step(1).min(0).default(DEFAULT_TOT_CONFIG.max_tokens),
  max_cost: z.number().step(1).min(0).default(DEFAULT_TOT_CONFIG.max_cost),
  direction_order: z.union(['score_desc', 'score_asc']).default(DEFAULT_TOT_CONFIG.direction_order),
  min_score_threshold: z.number().min(0).max(100).default(DEFAULT_TOT_CONFIG.min_score_threshold),
  concurrency: z.number().step(1).min(1).default(DEFAULT_TOT_CONFIG.concurrency),
  per_subagent_timeout: z.number().step(1).min(0).default(DEFAULT_TOT_CONFIG.per_subagent_timeout),
  allow_ai_stop_suggestion: z.boolean().default(DEFAULT_TOT_CONFIG.allow_ai_stop_suggestion),
  stop_on_success: z.boolean().default(DEFAULT_TOT_CONFIG.stop_on_success),
  max_score_rounds: z.number().step(1).min(1).default(DEFAULT_TOT_CONFIG.max_score_rounds),
  max_prior_failure_chars: z.number().step(1).min(0).default(DEFAULT_TOT_CONFIG.max_prior_failure_chars),
})

/** 插件配置 schema：volatile 字段才能在设置页即时编辑并立即生效。 */
export const Config = z.object({
  ptc: z.boolean().default(true).volatile(),
  liveCompact: LiveCompact.default({ ...DEFAULT_LIVE_COMPACT }).volatile(),
  mergeReadWrite: z.boolean().default(true).volatile(),
  deepseekPrefix: z.boolean().default(false).volatile(),
  deepseekPrefixRules: z.array(PrefixRule).default(DEFAULT_PREFIX_RULES).volatile(),
  deepseekPrefixBaseURL: z.string().default(DEFAULT_BASE_URL).volatile(),
  coder: z.object({
    model: z.string().default(''),
    effort: z.string().default('low'),
  }).default({ model: '', effort: 'low' }).volatile(),
  verifiers: z.array(Verifier).default(DEFAULT_VERIFIERS).volatile(),
  gitUserName: z.string().default(DEFAULT_GIT_IDENTITY.userName).volatile(),
  gitEmailLocal: z.string().default(DEFAULT_GIT_IDENTITY.emailLocal).volatile(),
  gitEmailDomain: z.string().default(DEFAULT_GIT_IDENTITY.emailDomain).volatile(),
  gitBranchDisplay: z.boolean().default(true).volatile(),
  commitReminderEnabled: z.boolean().default(true).volatile(),
  commitReminderTurnStart: z.boolean().default(true).volatile(),
  commitReminderFirstWrite: z.boolean().default(true).volatile(),
  blockingEnabled: z.boolean().default(false).volatile(),
  blockingFile: z.string().default('').volatile(),
  blockingVolume: z.number().min(0.1).max(4).default(2).volatile(),
  completionEnabled: z.boolean().default(false).volatile(),
  completionFile: z.string().default('').volatile(),
  completionVolume: z.number().min(0.1).max(4).default(2).volatile(),
  tot: TotConfig.default({ ...DEFAULT_TOT_CONFIG }).volatile(),
})

/**
 * 团队配置服务：给管家协议的动态段落与委派工具提供同一份配置快照。
 *
 * 每次读取都从 volatile 引用取值，因此设置页保存后下一轮组装就能看到新值，
 * 不需要重启宿主。
 */
export default class MeowTeamConfig extends Service {
  static Config = Config

  /**
   * @param ctx - 插件的 context。
   * @param config - 已解析的配置；字段是 volatile 引用。
   */
  constructor(ctx, config) {
    super(ctx, 'meowTeam')
    this.config = config
  }

  /**
   * 是否使用 PTC 模式（模型写 `run_code` 程序调工具）。
   *
   * 每次读取都取 volatile 引用，所以设置页保存后下一轮生效；宿主没有挂
   * PTC runtime 时由本地化插件自行降级，这里只表达「主人的意愿」。
   * @returns true 表示优先 PTC；false 表示明确要原生模式。
   */
  ptcMode() {
    return this.config.ptc.get() !== false
  }

  /**
   * 是否把「合并读写」指引写进 PTC 提示词。
   *
   * 开启时提示词会说明：写文件撞上 `file changed since it was read` 时，在同一个
   * `run_code` 程序里重新 `read` 再 `write`，不要把读写拆成两次程序调用——拆开会让
   * 读到的全文进入对话，白白多一次全量缓存重传。开关只影响提示词文字，不动执行器。
   * 每次读取都取 volatile 引用，所以设置页保存后下一轮生效。
   * @returns true 表示写进提示词；false 表示明确不要。
   */
  mergeReadWriteMode() {
    return this.config.mergeReadWrite.get() !== false
  }

  /**
   * DeepSeek 前缀续写配置。
   *
   * 规则数组是动态的：设置页可以按 role 增删，adapter 每次请求都重新读取。
   * 端点在这里尽量归一化；非法值保留原文，由 adapter 在请求时给出明确错误。
   * @returns {{ enabled: boolean, rules: object[], baseURL: string }} 当前配置。
   */
  deepseekPrefix() {
    const rawBaseURL = this.config.deepseekPrefixBaseURL.get()
    let baseURL
    try {
      baseURL = normalizeBaseURL(rawBaseURL)
    } catch {
      baseURL = typeof rawBaseURL === 'string' && rawBaseURL.trim().length > 0
        ? rawBaseURL.trim()
        : DEFAULT_BASE_URL
    }
    return {
      enabled: this.config.deepseekPrefix.get() === true,
      rules: normalizePrefixRules(this.config.deepseekPrefixRules.get()),
      baseURL,
    }
  }

  /**
   * 喵切（轮末小切）的当前配置快照。
   *
   * 每次读取都取 volatile 引用并归一化，所以设置页保存后下一次轮末维护
   * 就能看到新值。`./live-compact.js` 的引擎每次维护时调用这里。
   * @returns normalizeLiveCompactConfig 的产物。
   */
  liveCompact() {
    return normalizeLiveCompactConfig(this.config.liveCompact.get())
  }

  /**
   * 码农的模型与强度配置。
   * @returns `{ model, effort }`，空字符串表示继承。
   */
  coder() {
    const coder = this.config.coder.get()
    return { model: coder.model, effort: coder.effort }
  }

  /**
   * 当前启用的校验者槽位（保持设置页里的顺序）。
   * @returns 槽位数组；没有启用项时为空数组。
   */
  verifiers() {
    return this.config.verifiers.get().filter(verifier => verifier.enabled)
  }

  /**
   * git 提交身份的三个模板。
   *
   * 返回的是未经占位符替换的原始模板：填充 route 与思考强度需要每次组装时的
   * `AssembleContext`，由本地化插件读取。三个都为空字符串表示「不要给模型任何
   * git 提交身份提示」，与默认模板是两种明确不同的意图。
   * @returns {{ userName: string, emailLocal: string, emailDomain: string }} 模板快照。
   */
  gitIdentity() {
    const read = (value, fallback) => typeof value === 'string' ? value : fallback
    return {
      userName: read(this.config.gitUserName.get(), DEFAULT_GIT_IDENTITY.userName),
      emailLocal: read(this.config.gitEmailLocal.get(), DEFAULT_GIT_IDENTITY.emailLocal),
      emailDomain: read(this.config.gitEmailDomain.get(), DEFAULT_GIT_IDENTITY.emailDomain),
    }
  }

  /**
   * 「显示 git 分支」开关（输入框 git 指示器的分支显示）。
   *
   * 默认开启：输入框指示器显示 `git: <branch>`；关闭则隐藏分支显示
   * （提交提醒 checkbox 保留）。缺字段或非 false 视为启用。
   * @returns {boolean} true 表示显示分支。
   */
  gitBranchDisplay() {
    return this.config.gitBranchDisplay.get() !== false
  }

  /**
   * 「注入提交提醒」总开关。
   *
   * 默认开启：REMINDER_TEXT 提交提醒按两个时机开关（commitReminderTurnStart /
   * commitReminderFirstWrite）注入；关闭则一律不注入（无论时机开关）。
   * 缺字段或非 false 视为启用。
   * @returns {boolean} true 表示允许注入提交提醒。
   */
  commitReminderEnabled() {
    return this.config.commitReminderEnabled.get() !== false
  }

  /**
   * 「轮次开始时提交提醒」开关（输入框 git 指示器的 checkbox 之一）。
   *
   * 默认开启：勾选后 `./git-commit-reminder.js` 在每轮对话开始时检测工作区，
   * 有未提交修改就提醒模型先提交。每次读取都取 volatile 引用，设置页保存后即时生效。
   * @returns {boolean} true 表示已启用该时机提醒。
   */
  commitReminderTurnStart() {
    return this.config.commitReminderTurnStart.get() === true
  }

  /**
   * 「首次写入后提交提醒」开关（输入框 git 指示器的 checkbox 之一）。
   *
   * 默认开启：勾选后 `./git-commit-reminder.js` 在模型 write/bash 改动工作区后
   * 检测，有未提交修改就提醒模型提交。每次读取都取 volatile 引用，设置页保存后即时生效。
   * @returns {boolean} true 表示已启用该时机提醒。
   */
  commitReminderFirstWrite() {
    return this.config.commitReminderFirstWrite.get() === true
  }

  /** 音量倍数归一化：非法/越界回落到默认 2。 */
  clampVolume(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0.1 && value <= 4 ? value : 2
  }

  /**
   * 阻塞音提醒配置（问答/审批交互时播放）。
   * @returns {{ enabled: boolean, file: string, volume: number }}
   */
  blockingSound() {
    const file = this.config.blockingFile.get()
    return {
      enabled: this.config.blockingEnabled.get() === true,
      file: typeof file === 'string' ? file.trim() : '',
      volume: this.clampVolume(this.config.blockingVolume.get()),
    }
  }

  /**
   * 完成音提醒配置（主会话结束时播放）。
   * @returns {{ enabled: boolean, file: string, volume: number }}
   */
  completionSound() {
    const file = this.config.completionFile.get()
    return {
      enabled: this.config.completionEnabled.get() === true,
      file: typeof file === 'string' ? file.trim() : '',
      volume: this.clampVolume(this.config.completionVolume.get()),
    }
  }

  /**
   * 喵树（/ToT）的当前配置快照。
   *
   * 每次 `/ToT` 启动时读取一次并归一化；运行中的 run 使用同一份快照，
   * 设置页修改后从下一次 `/ToT` 生效。AI 侧没有任何修改入口。
   * @returns normalizeTotConfig 的产物。
   */
  tot() {
    return normalizeTotConfig(this.config.tot.get())
  }
}
