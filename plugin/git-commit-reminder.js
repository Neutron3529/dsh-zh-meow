/**
 * 提交提醒：工作区出现未提交修改时，提醒模型用 git 提交。两个独立时机，各由一个
 * checkbox 控制（输入框 git 指示器），默认都开启：
 *
 *   - **轮次开始时**（`commitReminderTurnStart`）：监听 session 事件流的 `turn/start`
 *     （agent-loop 每轮开始时 append）。用户开始新对话轮次时检测工作区，有未提交
 *     修改就告知模型先提交再开始新任务。
 *   - **首次写入后**（`commitReminderFirstWrite`）：监听 `tools/post-execute`，工具名
 *     命中 {@link MUTATING_TOOLS}（文件写入 + 命令执行）时检测工作区，有未提交修改
 *     就提醒模型提交。
 *
 * 两个时机共享同一份会话级「已提醒」标记：同一批未提交修改只提醒一次，不论先被
 * 哪个时机触发；工作区变干净（提交完成）时清除标记，下一个未提交周期可再提醒。
 *
 * 设计要点：
 *   - `tools/post-execute` 是旁路：异步检测 fire-and-forget，监听器立即 `next()`，
 *     git 检测（可能慢）绝不阻塞工具 pipeline。
 *   - 无仓库 / git 不可用 / 检测失败一律静默降级，绝不向模型注入提交提示，也不抛错
 *     （见 `./git-status.js` 的降级约定）。
 *   - 子代理（spawn/fork 派生）不提醒：它们是临时工作单元，产物交付给 caller
 *     （对齐官方 workspace-changes 的 eligible 排除）。
 *   - 「已提醒」标记按会话存活于内存；会话销毁时由 `session/disposed` 清理。
 *
 * 挂载：顶层条目（与 `meow-team-config` 并列），全局接收 `session/event` 与
 * `tools/post-execute`；是否真正提醒由两个 checkbox 决定。
 *
 * @module zh-meow/git-commit-reminder
 */

import { execFile } from 'node:child_process'
import { DEFAULT_GIT_TIMEOUT_MS, detectGitState, normalizeGitState } from './git-status.js'

/**
 * 会改工作区的工具集合：文件写入类 + 命令执行类。
 *
 * 「首次写入后」时机只在这些工具落定后才检测工作区；只读工具（read / 搜索）不改
 * 工作区，跳过以省掉一次 git 调用。
 */
export const MUTATING_TOOLS = new Set([
  'write',
  'edit',
  'str_replace_editor',
  'apply_patch',
  'bash',
])

/** 注入给模型的提醒文案：两个时机共用，告知模型先提交未完成的修改。 */
export const REMINDER_TEXT = [
  '工作区还有没提交的修改喵✨',
  '要先用 git 把它们提交掉再继续喵🐾',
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
 * 读取两个提交提醒开关。
 * @param {object} ctx - 插件 context。
 * @returns {{ turnStart: boolean, firstWrite: boolean } | null} 开关快照；meowTeam 服务缺失时 null。
 */
function readCommitReminderFlags(ctx) {
  const get = typeof ctx.get === 'function' ? ctx.get : () => undefined
  const service = get('meowTeam')
  if (service === undefined) return null
  return {
    turnStart: typeof service.commitReminderTurnStart === 'function' && service.commitReminderTurnStart() === true,
    firstWrite: typeof service.commitReminderFirstWrite === 'function' && service.commitReminderFirstWrite() === true,
  }
}

/**
 * 读取会话的工作区目录。
 * @param {object} ctx - 插件 context。
 * @param {object} session - 当前会话。
 * @returns {string | null} 工作区绝对路径；workingDirectory 缺失或目录为空时 null。
 */
function readWorkspaceCwd(ctx, session) {
  const get = typeof ctx.get === 'function' ? ctx.get : () => undefined
  const workingDirectory = get('workingDirectory')
  const cwd = typeof workingDirectory?.get === 'function' ? workingDirectory.get(session) : undefined
  return typeof cwd === 'string' && cwd.length > 0 ? cwd : null
}

/**
 * 核心提醒逻辑：工作区脏且本会话未提醒过就注入一次性提醒，干净则清除标记。
 *
 * 两个时机共用，因此共享同一份 `reminded` 标记——同一批未提交修改只提醒一次。
 * 竞态防护：注入前对 `reminded` 做双重检查，异步检测期间并发触发已置位则本次退出。
 * @param {object} ctx - 插件 context。
 * @param {object} [agent] - 承载注入的 agent；缺失或无 inject 时跳过。
 * @param {object} session - 当前会话（取 id 与 header 做子代理排除）。
 * @param {Map<string, true>} reminded - 会话级「已提醒」标记。
 * @param {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>} runGit
 * @param {(text: string) => object} createNotice - 把提醒文案包成用户消息（apply 注入，单测 mock）。
 * @param {(cwd: string, runGit: Function) => Promise<object>} detect - git 状态探测器（单测 mock）。
 * @returns {Promise<void>}
 */
async function remindIfDirty(ctx, agent, session, reminded, runGit, createNotice, detect) {
  if (agent === undefined || typeof agent.inject !== 'function') return
  if (session === undefined || session.id === undefined) return
  // 只提醒顶层会话：子代理是临时工作单元，产物交付给 caller，不该被提醒提交。
  const header = session.header
  if (header !== null && typeof header === 'object'
    && (header.origin === 'subagent'
      || (typeof header.delegationDepth === 'number' && header.delegationDepth > 0))) {
    return
  }

  const cwd = readWorkspaceCwd(ctx, session)
  if (cwd === null) return

  const state = normalizeGitState(await detect(cwd, runGit))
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
      // 注入失败（agent 已销毁等）：撤回标记，让下一次触发还能再试。
      reminded.delete(sessionId)
      ctx.logger?.warn?.('zh-meow: git commit reminder could not be injected', error)
    }
  } else {
    // 工作区干净（修改已提交）：清除标记，下个未提交周期可再提醒。
    reminded.delete(sessionId)
  }
}

/**
 * 「轮次开始时」时机：turn/start 触发，检查 commitReminderTurnStart 开关。
 *
 * turn/start 是 session 级事件，注入提醒需要 agent：agents 服务以 SessionId 为键。
 * @param {object} ctx - 插件 context。
 * @param {object} session - turn/start 事件携带的会话。
 * @param {Map<string, true>} reminded - 会话级「已提醒」标记。
 * @param {Function} runGit - git 执行器。
 * @param {(text: string) => object} createNotice - 消息构造器。
 * @param {object} [options] - 可选项；`options.detect` 注入 mock 探测器。
 * @returns {Promise<void>}
 */
export async function maybeRemindAtTurnStart(ctx, session, reminded, runGit, createNotice, options = {}) {
  if (session === undefined || session.id === undefined) return
  const flags = readCommitReminderFlags(ctx)
  if (flags === null || flags.turnStart !== true) return

  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
  const agent = typeof agents?.get === 'function' ? agents.get(session.id) : undefined
  const detect = typeof options.detect === 'function' ? options.detect : detectGitState
  await remindIfDirty(ctx, agent, session, reminded, runGit, createNotice, detect)
}

/**
 * 「首次写入后」时机：tools/post-execute 触发，工具命中 MUTATING_TOOLS 且
 * commitReminderFirstWrite 开启时检测工作区。
 * @param {object} ctx - 插件 context。
 * @param {object} exec - tools/post-execute 的执行对象（带 name 与 agent）。
 * @param {Map<string, true>} reminded - 会话级「已提醒」标记。
 * @param {Function} runGit - git 执行器。
 * @param {(text: string) => object} createNotice - 消息构造器。
 * @param {object} [options] - 可选项；`options.detect` 注入 mock 探测器。
 * @returns {Promise<void>}
 */
export async function maybeRemindAfterWrite(ctx, exec, reminded, runGit, createNotice, options = {}) {
  const toolName = exec?.name
  if (typeof toolName !== 'string' || !MUTATING_TOOLS.has(toolName)) return
  const flags = readCommitReminderFlags(ctx)
  if (flags === null || flags.firstWrite !== true) return

  const agent = exec.agent
  const session = agent?.session
  const detect = typeof options.detect === 'function' ? options.detect : detectGitState
  await remindIfDirty(ctx, agent, session, reminded, runGit, createNotice, detect)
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

  /** 会话级「已提醒」标记：sessionId → true。两个时机共享。 */
  const reminded = new Map()
  const runGit = createGitRunner(ctx.logger)

  // 轮次开始时提醒：异步检测 fire-and-forget，不阻塞 session 事件分发。
  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object' || event.type !== 'turn/start') return
    void maybeRemindAtTurnStart(ctx, session, reminded, runGit, createNotice).catch((error) => {
      ctx.logger?.warn?.('zh-meow: git commit reminder (turn start) check failed', error)
    })
  })

  // 首次写入后提醒：旁路监听，异步检测不阻塞 waterfall；监听器立即透传 decision。
  ctx.on('tools/post-execute', (exec, result, next) => {
    void maybeRemindAfterWrite(ctx, exec, reminded, runGit, createNotice).catch((error) => {
      ctx.logger?.warn?.('zh-meow: git commit reminder (first write) check failed', error)
    })
    return next()
  })

  // 会话销毁时清理标记，避免内存泄漏与跨会话串味。
  ctx.on('session/disposed', (session) => {
    if (session !== null && typeof session === 'object' && session.id !== undefined) {
      reminded.delete(session.id)
    }
  })

  // git 状态查询命令：输入框 git 指示器用它拉取分支 / 仓库状态显示。
  // 指示器只在挂载 / 会话切换时查一次（不做定时 / 聚焦刷新），命令调用频率因此很低。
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
 * 检测思路与 forge 的 inspectCheckout 一致：向上爬找仓库根、读当前分支、
 * `git status --porcelain` 判脏（见 `./git-status.js`）。`CommandResult` 的 success
 * 变体只能携带 `text`，所以状态序列化成 JSON 文本返回，由浏览器半侧 `JSON.parse`
 * 还原。无会话 / 无工作区目录 / git 不可用时一律回落 `no-repo`。
 * @param {object} ctx - 插件 context（读 `workingDirectory` 服务）。
 * @param {object} [agent] - 命令调用所属的 agent（取其 session）。
 * @param {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>} runGit
 * @returns {Promise<{ kind: 'success', text: string }>} JSON 文本包裹的状态快照。
 */
export async function gitStatusHandler(ctx, agent, runGit) {
  const empty = { kind: 'no-repo', branch: '', dirty: false }
  const session = agent?.session
  if (session === undefined) return { kind: 'success', text: JSON.stringify(empty) }
  const cwd = readWorkspaceCwd(ctx, session)
  if (cwd === null) return { kind: 'success', text: JSON.stringify(empty) }
  const state = normalizeGitState(await detectGitState(cwd, runGit))
  return { kind: 'success', text: JSON.stringify(state) }
}
