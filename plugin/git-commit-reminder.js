/**
 * 提交提醒：工作区出现未提交修改时，提醒模型用 git 提交。两个独立时机，各由一个
 * checkbox 控制（输入框 git 指示器），默认都开启：
 *
 *   - **轮次开始时**（`commitReminderTurnStart`）：监听 session 事件流的 `turn/start`
 *     （agent-loop 每轮开始时 append）。用户开始新对话轮次时检测工作区，有未提交
 *     修改就告知模型先提交再开始新任务。
 *   - **首次写入后**（`commitReminderFirstWrite`）：监听 `tools/post-execute`，工具名
 *     命中 {@link MUTATING_TOOLS}（文件写入 + 命令执行）时检测工作区，有未提交修改
 *     就提醒模型在轮次结束前提交（不打断当前工作）。
 *
 * 两个时机共享同一份会话级「已提醒」标记：同一批未提交修改只提醒一次，不论先被
 * 哪个时机触发；工作区变干净（提交完成）时清除标记，下一个未提交周期可再提醒。
 * 注入的文案不同：轮次开始时用 {@link REMINDER_TEXT}（先提交再开始新任务），首次
 * 写入后用 {@link FIRST_WRITE_REMINDER_TEXT}（继续工作、轮次结束前提交）。
 *
 * 设计要点：
 *   - `tools/post-execute` 同步等检测+注入完成再 `next()`：`agent.inject` 是
 *     wakeup=false，异步放行会让提醒错过 driver 的 inbox 检查点、拖到后续工具调用
 *     才被模型看到；同步等待保证第一次写入后的下一轮必达。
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
 * cordis 依赖声明：subprocess 服务（跑 git 命令用）。声明后本插件等 subprocess
 * 就绪才激活，apply 时 ctx.get('subprocess') 必能拿到服务、走原生 subprocess 跑法。
 */
export const inject = ['subprocess']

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

/**
 * 「轮次开始时」提醒文案：用户开始新对话轮次时工作区还有未提交修改，告知模型
 * 先把它们提交掉再开始新任务（新任务会叠加在未提交修改上）。
 */
export const REMINDER_TEXT = [
  '工作区还有没提交的修改喵✨',
  '要先用 git 把它们提交掉再继续喵🐾',
  '提交身份遵循系统提示里「提交时的 git 身份」段落的约定喵🎀',
].join('\n')

/**
 * 「首次写入后」提醒文案：模型刚改动工作区，提醒它在这个轮次结束前提交，而不是
 * 打断当前工作立刻提交——模型可以继续手头的任务，收尾时记得提交即可。
 */
export const FIRST_WRITE_REMINDER_TEXT = [
  '你刚刚修改了工作区喵📋',
  '要记得在轮次结束前用 git 写一个详细说明，把你的修改通通提交掉喵🐾',
  '提交身份遵循系统提示里「提交时的 git 身份」段落的约定喵🎀',
].join('\n')

/** git 输出上限（字节）；与 workspace-changes 的 `outputMaxBytes` 默认一致。 */
const GIT_OUTPUT_MAX_BYTES = 8 * 1024 * 1024

/** 终止 git 子进程后的等待宽限（毫秒）；与官方 workspace-changes 的 GitRunner 一致。 */
const GIT_TERMINATE_GRACE_MS = 2000

/**
 * 跑 git 的安全环境清洗（借鉴官方 workspace-changes 的 GitRunner，等价于 forge
 * inspectCheckout 的 GIT_PREFIX 安全参数）：禁交互式凭据提示、禁可选锁
 * （GIT_OPTIONAL_LOCKS=0 等价 --no-optional-locks）、固定 locale 让输出可预测；
 * GIT_CONFIG_COUNT=0 屏蔽 ambient GIT_CONFIG_KEY_n 配置注入。
 */
const GIT_SAFE_ENV = {
  GIT_CONFIG_COUNT: '0',
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C',
}

/**
 * 从插件 context 解析 subprocess 服务；不可用返回 null。
 *
 * 只用 ctx.get 动态查询服务：cordis 的 ctx.<service> 属性访问要求插件声明 inject，
 * 未声明会抛「cannot get property without inject」；ctx.get 从 store 读服务、不要求
 * inject，未注册返回 undefined。服务缺失或形态不全（缺 resolveExecutable / spawn）
 * 都返回 null，由调用方回落 execFile。
 * @param {object} [ctx] - 插件 context。
 * @returns {object | null} subprocess 服务。
 */
function resolveSubprocess(ctx) {
  if (ctx === null || typeof ctx !== 'object') return null
  const subprocess = typeof ctx.get === 'function' ? ctx.get('subprocess') : undefined
  return subprocess !== null && typeof subprocess === 'object'
    && typeof subprocess.resolveExecutable === 'function'
    && typeof subprocess.spawn === 'function'
    ? subprocess
    : null
}

/**
 * 构造一个带超时的 git 命令执行器。
 *
 * 优先走 DSH 的 subprocess 服务（借鉴官方 workspace-changes 的 GitRunner 与 forge
 * inspectCheckout）：resolveExecutable 找 git、spawn 跑命令、AbortSignal.timeout
 * 超时、GIT_SAFE_ENV 清洗环境、graceMs 终止宽限。context 没有 subprocess 服务时
 * （纯 Node 单测 / 宿主未挂载）回落 node:child_process 的 execFile，保证任何环境
 * 都能降级工作。
 *
 * git 不存在、超时或命令失败都归一成 `{ stdout, stderr, code }`，不抛错；
 * 上层 {@link detectGitState} 据此降级。
 * @param {object} [ctx] - 插件 context；有 subprocess 服务时走原生跑法。
 * @returns {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>}
 */
export function createGitRunner(ctx) {
  const subprocess = resolveSubprocess(ctx)
  if (subprocess !== null) return createSubprocessGitRunner(subprocess)
  return createExecFileGitRunner()
}

/**
 * subprocess 跑法：懒解析 git 路径并缓存（失败缓存 null 直接降级），spawn 跑命令，
 * 超时 / spawn 失败 / 读取失败一律归一成失败结果，不抛错。
 * @param {object} subprocess - DSH subprocess 服务。
 * @returns {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>}
 */
function createSubprocessGitRunner(subprocess) {
  let executablePromise = null
  const resolveGit = () => {
    executablePromise ??= subprocess.resolveExecutable('git').catch(() => null)
    return executablePromise
  }
  return async (args) => {
    const executable = await resolveGit()
    if (executable === null) return { stdout: '', stderr: 'git: not found', code: 1 }
    const timeout = AbortSignal.timeout(DEFAULT_GIT_TIMEOUT_MS)
    try {
      const handle = subprocess.spawn({
        argv: [executable, ...args],
        cwd: process.cwd(),
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: GIT_OUTPUT_MAX_BYTES },
          stderr: { maxBytes: GIT_OUTPUT_MAX_BYTES },
        },
        graceMs: GIT_TERMINATE_GRACE_MS,
        signal: timeout,
        env: { ...GIT_SAFE_ENV },
      })
      const outcome = await handle.done
      if (timeout.aborted) {
        return { stdout: '', stderr: `git timed out after ${DEFAULT_GIT_TIMEOUT_MS}ms`, code: 1 }
      }
      const stdout = handle.collected.stdout?.readFrom(0) ?? { text: '', lossy: false }
      const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
      return {
        stdout: typeof stdout.text === 'string' ? stdout.text : '',
        stderr: typeof stderr === 'string' ? stderr : '',
        code: typeof outcome.exitCode === 'number' ? outcome.exitCode : 1,
      }
    } catch (error) {
      // spawn 失败 / 超时被杀 / 读取失败：归一成失败结果，不抛错。
      return { stdout: '', stderr: String(error?.message ?? error), code: 1 }
    }
  }
}

/**
 * execFile 回落跑法：subprocess 服务不可用（纯 Node 单测 / 宿主未挂载）时用，
 * 行为与 subprocess 跑法一致（同样的超时、输出上限与环境清洗），归一结果不抛错。
 * @returns {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>}
 */
function createExecFileGitRunner() {
  return (args) => new Promise((resolve) => {
    execFile('git', [...args], {
      timeout: DEFAULT_GIT_TIMEOUT_MS,
      maxBuffer: GIT_OUTPUT_MAX_BYTES,
      env: { ...process.env, ...GIT_SAFE_ENV },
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
 * 读取提交提醒开关（总开关 commitReminderEnabled + 两个时机开关）。
 *
 * 总开关关闭时两个时机都返回 false（REMINDER_TEXT 一律不注入）。
 * @param {object} ctx - 插件 context。
 * @returns {{ turnStart: boolean, firstWrite: boolean } | null} 开关快照；meowTeam 服务缺失时 null。
 */
function readCommitReminderFlags(ctx) {
  const get = typeof ctx.get === 'function' ? ctx.get : () => undefined
  const service = get('meowTeam')
  if (service === undefined) return null
  // 总开关关闭时两个时机都视为关闭：REMINDER_TEXT 一律不注入。
  const enabled = typeof service.commitReminderEnabled === 'function' && service.commitReminderEnabled() === true
  return {
    turnStart: enabled && typeof service.commitReminderTurnStart === 'function' && service.commitReminderTurnStart() === true,
    firstWrite: enabled && typeof service.commitReminderFirstWrite === 'function' && service.commitReminderFirstWrite() === true,
  }
}

/**
 * 判断会话当前是否处于「仅可查看」（read-only）文件策略。
 *
 * read-only 模式下模型改不了文件、也提交不了，git 相关提醒没有意义，两个时机都
 * 直接跳过。sandboxPolicy 服务不可用（纯 Node 单测 / 老宿主）或没有会话时返回
 * false：策略未知不拦截，保持原有提醒行为。
 * @param {object} ctx - 插件 context。
 * @param {object} [session] - 当前会话。
 * @returns {boolean} true 表示会话处于 read-only 模式。
 */
function isReadOnlySession(ctx, session) {
  if (session === undefined || session === null) return false
  const get = typeof ctx.get === 'function' ? ctx.get : () => undefined
  const service = get('sandboxPolicy')
  if (service === undefined || typeof service.resolve !== 'function') return false
  try {
    return service.resolve({ session }).mode === 'read-only'
  } catch {
    return false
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
 * @param {string} [reminderText] - 注入的提醒文案；默认 {@link REMINDER_TEXT}，
 *   「首次写入后」时机传 {@link FIRST_WRITE_REMINDER_TEXT}。
 * @returns {Promise<void>}
 */
async function remindIfDirty(ctx, agent, session, reminded, runGit, createNotice, detect, reminderText = REMINDER_TEXT) {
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
      agent.inject(createNotice(reminderText))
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
  // 「仅可查看」策略下模型改不了文件、也提交不了，不注入提交提醒。
  if (isReadOnlySession(ctx, session)) return

  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
  const agent = typeof agents?.get === 'function' ? agents.get(session.id) : undefined
  const detect = typeof options.detect === 'function' ? options.detect : detectGitState
  await remindIfDirty(ctx, agent, session, reminded, runGit, createNotice, detect, REMINDER_TEXT)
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
  // 「仅可查看」策略下模型改不了文件、也提交不了，不注入提交提醒。
  if (isReadOnlySession(ctx, exec?.agent?.session)) return

  const agent = exec.agent
  const session = agent?.session
  const detect = typeof options.detect === 'function' ? options.detect : detectGitState
  await remindIfDirty(ctx, agent, session, reminded, runGit, createNotice, detect, FIRST_WRITE_REMINDER_TEXT)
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
  const runGit = createGitRunner(ctx)

  // 轮次开始时提醒：异步检测 fire-and-forget，不阻塞 session 事件分发。
  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object' || event.type !== 'turn/start') return
    void maybeRemindAtTurnStart(ctx, session, reminded, runGit, createNotice).catch((error) => {
      ctx.logger?.warn?.('zh-meow: git commit reminder (turn start) check failed', error)
    })
  })

  // 首次写入后提醒：同步等检测+inject 完成再放行。inject 是 wakeup=false（不唤醒
  // driver），异步放行会让提醒消息错过 driver 在工具调用结束时的 inbox 检查点、
  // 拖到后续工具调用才被模型看到；同步等待保证消息赶上检查点，第一次写入后的
  // 下一轮模型必达。检测有超时兜底，失败只记日志、绝不阻塞 next()。
  ctx.on('tools/post-execute', async (exec, result, next) => {
    await maybeRemindAfterWrite(ctx, exec, reminded, runGit, createNotice).catch((error) => {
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
