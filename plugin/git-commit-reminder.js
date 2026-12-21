/**
 * 轮次开始前提交提醒：用户开始新对话轮次时，若工作区还有未提交修改，提醒模型先提交。
 *
 * 触发链路（主人确认的「轮次开始级别」）：
 *   1. 监听 session 事件流的 `turn/start`（agent-loop 每轮开始时 append）；
 *   2. 用 `ctx.agents.get(session.id)` 换回该会话的 agent；
 *   3. 「提醒模型提交」开关（`meowTeam.autoCommitReminder()`）勾选才继续；
 *   4. 用 `git status --porcelain` 检测工作区：脏且本会话未提醒过 →
 *      `agent.inject(createUserMessage(...))` 注入一次性提醒，并记「已提醒」；
 *   5. 工作区干净时清除「已提醒」标记，使下一个未提交周期可以再次提醒。
 *
 * 设计要点：
 *   - 触发频率低：只在轮次开始时检测一次，不再监听每次工具调用，git status
 *     的调用频率因此大幅下降（也避免了指示器侧的查询风暴）。
 *   - 时序：`turn/start` 在 agent 准备第一个 step（pre-step claim batch）之前触发，
 *     `agent.inject` 为下一个 pre-step 排队 context，提醒有机会进入模型当前轮次的
 *     请求；git 检测耗时可能让它落到本轮稍后的 step，对「先提交再干活」无妨。
 *   - 无仓库 / git 不可用 / 检测失败一律静默降级，绝不向模型注入提交提示，
 *     也不抛错（见 `./git-status.js` 的降级约定）。
 *   - 「已提醒」标记按会话存活于内存；会话销毁时由 `session/disposed` 清理。
 *   - 子代理（spawn/fork 派生）不提醒：它们是临时工作单元，产物交付给 caller
 *     （对齐官方 workspace-changes 的 eligible 排除）。
 *
 * 挂载：顶层条目（与 `meow-team-config` 并列），全局接收 `session/event`，
 * 用 `ctx.agents.get` 定位具体会话的 agent；是否真正提醒由 checkbox 决定。
 *
 * @module zh-meow/git-commit-reminder
 */

import { execFile } from 'node:child_process'
import { DEFAULT_GIT_TIMEOUT_MS, detectGitState, normalizeGitState } from './git-status.js'

/** 注入给模型的提醒文案：轮次开始前提醒先提交未完成的修改。 */
export const REMINDER_TEXT = [
  '工作区还有没提交的修改喵✨',
  '在开始新的一轮之前，要先用 git 把它们提交掉喵🐾',
  '提交身份遵循系统提示里「提交时的 git 身份」段落的约定喵🎀',
].join('')

/** git 输出上限（字节）；与 workspace-changes 的 `outputMaxBytes` 默认一致。 */
const GIT_OUTPUT_MAX_BYTES = 8 * 1024 * 1024

/**
 * 构造一个带超时的 git 命令执行器。
 *
 * git 不存在、超时或命令失败都归一成 `{ stdout, stderr, code }`，不抛错；
 * 上层 {@link detectGitState} 据此降级。
 * @param {object} [logger] - 宿主日志器（保留接口，当前不额外记录）。
 * @returns {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>}
 */
export function createGitRunner(logger) {
  return (args) => new Promise((resolve) => {
    execFile('git', [...args], {
      timeout: DEFAULT_GIT_TIMEOUT_MS,
      maxBuffer: GIT_OUTPUT_MAX_BYTES,
    }, (error, stdout, stderr) => {
      // error.code 为 undefined 表示进程没能启动（git 不存在 / 超时被杀）。
      if (error !== null && error.code === undefined) {
        resolve({ stdout: '', stderr: String(error.message ?? error), code: 1 })
        return
      }
      resolve({
        stdout: typeof stdout === 'string' ? stdout : '',
        stderr: typeof stderr === 'string' ? stderr : '',
        code: typeof error?.code === 'number' ? error.code : 0,
      })
    })
  })
}

/**
 * 读取「提醒模型提交」开关与工作区目录。
 *
 * 任一服务缺失都返回 null，调用方据此静默跳过（宿主没挂这些服务时不提醒）。
 * @param {object} ctx - 插件 context。
 * @param {object} session - 当前会话。
 * @returns {{ enabled: boolean, cwd: string } | null} 开关与目录；不可用时 null。
 */
function readReminderContext(ctx, session) {
  const get = typeof ctx.get === 'function' ? ctx.get : () => undefined
  const service = get('meowTeam')
  if (service === undefined || typeof service.autoCommitReminder !== 'function') return null
  if (service.autoCommitReminder() !== true) return null

  const workingDirectory = get('workingDirectory')
  const cwd = typeof workingDirectory?.get === 'function' ? workingDirectory.get(session) : undefined
  if (typeof cwd !== 'string' || cwd.length === 0) return null
  return { enabled: true, cwd }
}

/**
 * 一次「轮次开始时是否提醒」的完整判定与执行。
 *
 * 竞态防护：注入前对 `reminded` 做双重检查——异步检测期间可能有同会话的另一次
 * 轮次开始已经把标记置上，此时本次直接退出，避免同一未提交周期提醒两次。
 * @param {object} ctx - 插件 context（读 `agents` / `meowTeam` / `workingDirectory`）。
 * @param {object} session - `turn/start` 事件携带的会话。
 * @param {Map<string, true>} reminded - 会话级「已提醒」标记。
 * @param {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>} runGit
 * @param {(text: string) => object} createNotice - 把提醒文案包成用户消息。由 apply 注入
 *   `@deepseek-ai/dsh-llm` 的 `createUserMessage` 产物；单测注入 mock，避免在纯 Node
 *   环境加载 DSH 包。
 * @param {object} [options] - 可选项。
 * @param {(cwd: string, runGit: Function) => Promise<object>} [options.detect] - git 状态
 *   探测器；默认 `detectGitState`。单测注入 mock 直接给定状态，免去真实文件系统与 git。
 * @returns {Promise<void>}
 */
export async function maybeRemindAtTurnStart(ctx, session, reminded, runGit, createNotice, options = {}) {
  if (session === undefined || session.id === undefined) return
  // 只提醒顶层会话：子代理是临时工作单元，产物交付给 caller，不该被提醒提交。
  const header = session.header
  if (header !== null && typeof header === 'object'
    && (header.origin === 'subagent'
      || (typeof header.delegationDepth === 'number' && header.delegationDepth > 0))) {
    return
  }

  // turn/start 是 session 级事件，注入提醒需要 agent：agents 服务以 SessionId 为键。
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
  const agent = typeof agents?.get === 'function' ? agents.get(session.id) : undefined
  if (agent === undefined || typeof agent.inject !== 'function') return

  const reminder = readReminderContext(ctx, session)
  if (reminder === null) return

  const detect = typeof options.detect === 'function' ? options.detect : detectGitState
  const state = normalizeGitState(await detect(reminder.cwd, runGit))
  // 无仓库：绝不提醒，也不记标记。
  if (state.kind !== 'repo') return

  const sessionId = session.id
  if (state.dirty) {
    if (reminded.has(sessionId)) return
    // 双重检查后再置标记：缩小并发窗口。
    reminded.set(sessionId, true)
    try {
      agent.inject(createNotice(REMINDER_TEXT))
    } catch (error) {
      // 注入失败（agent 已销毁等）：撤回标记，让下一个轮次开始还能再试。
      reminded.delete(sessionId)
      ctx.logger?.warn?.('zh-meow: git commit reminder could not be injected', error)
    }
  } else {
    // 工作区干净（上一轮的修改已提交）：清除标记，下个未提交周期可再提醒。
    reminded.delete(sessionId)
  }
}

/**
 * 应用插件。
 * @param {import('@deepseek-ai/cordis').Context} ctx - 顶层条目上下文。
 */
export async function apply(ctx) {
  // 延迟加载 DSH 消息工具：单测环境没有这个包，顶层静态 import 会让纯 Node 加载
  // 失败；放进 apply 后只在宿主真正挂载插件时才解析（宿主必然带有 dsh-llm）。
  const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
  const createNotice = (text) => createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'meow-git-commit-reminder' },
  })

  /** 会话级「已提醒」标记：sessionId → true。 */
  const reminded = new Map()
  const runGit = createGitRunner(ctx.logger)

  // 轮次开始触发：异步检测 fire-and-forget，不阻塞 session 事件分发。
  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object' || event.type !== 'turn/start') return
    void maybeRemindAtTurnStart(ctx, session, reminded, runGit, createNotice).catch((error) => {
      ctx.logger?.warn?.('zh-meow: git commit reminder check failed', error)
    })
  })

  // 会话销毁时清理标记，避免内存泄漏与跨会话串味。
  ctx.on('session/disposed', (session) => {
    if (session !== null && typeof session === 'object' && session.id !== undefined) {
      reminded.delete(session.id)
    }
  })

  // git 状态查询命令：输入框 git 指示器（浏览器半侧）用它拉取分支 / 有无仓库。
  //
  // 为什么走命令而不是 Remote 事件 / session 事件：DSH 的 client↔host 动态数据
  // 通道是受限的——Remote 事件只能转发 `API_REMOTE_FORWARDED_EVENTS` 白名单里的
  // 事件名，session 事件类型也要在内核注册，二者插件都改不了。命令注册是唯一确定
  // 可用、且不碰内核的查询通道（`/ToT` 已经这么桥接）。代价有二：命令会出现在
  // `/` 菜单里；`CommandResult` 只能携带 `text`，故状态以 JSON 文本传递、client
  // 侧 `JSON.parse`。后续若有更优雅的推送通道可替换这里。
  ctx.inject(['commands'], (commandCtx) => {
    try {
      commandCtx.commands.register({
        name: 'meow-git-status',
        description: '查询当前会话工作区的 git 状态（输入框 git 指示器内部使用）',
        handler: ({ agent }) => gitStatusHandler(ctx, agent, runGit),
      })
    } catch (error) {
      ctx.logger?.warn?.('zh-meow: meow-git-status command registration failed', error)
    }
  })
}

/**
 * `meow-git-status` 命令的 handler：检测当前会话工作区的 git 状态。
 *
 * `CommandResult` 的 success 变体只能携带 `text`，所以状态序列化成 JSON 文本返回，
 * 由浏览器半侧 `JSON.parse` 还原。无会话 / 无工作区目录 / git 不可用时一律回落
 * `no-repo`，保证指示器总能拿到一个合法状态。
 * @param {object} ctx - 插件 context（读 `workingDirectory` 服务）。
 * @param {object} [agent] - 命令调用所属的 agent（取其 session）。
 * @param {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>} runGit
 * @returns {Promise<{ kind: 'success', text: string }>} JSON 文本包裹的状态快照。
 */
export async function gitStatusHandler(ctx, agent, runGit) {
  const empty = { kind: 'no-repo', branch: '', dirty: false }
  const session = agent?.session
  if (session === undefined) return { kind: 'success', text: JSON.stringify(empty) }
  const workingDirectory = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
  const cwd = typeof workingDirectory?.get === 'function' ? workingDirectory.get(session) : undefined
  if (typeof cwd !== 'string' || cwd.length === 0) return { kind: 'success', text: JSON.stringify(empty) }
  const state = normalizeGitState(await detectGitState(cwd, runGit))
  return { kind: 'success', text: JSON.stringify(state) }
}
