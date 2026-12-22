/**
 * 提交提醒（轮次开始时 / 首次写入后）的判定逻辑测试。
 *
 * 两个时机入口（maybeRemindAtTurnStart / maybeRemindAfterWrite）共享核心逻辑与
 * reminded 标记；git 探测（options.detect）与消息构造（createNotice）都注入 mock，
 * agents 服务也 mock 成按 SessionId 返回 agent，所以在纯 Node 环境就能驱动全部分支：
 * 子代理排除、两个开关、仓库状态、未提交周期、竞态双重检查、注入失败回滚，以及
 * 「同一批未提交修改只提醒一次（不论先被哪个时机触发）」。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  FIRST_WRITE_REMINDER_TEXT,
  MUTATING_TOOLS,
  REMINDER_TEXT,
  createGitRunner,
  maybeRemindAfterWrite,
  maybeRemindAtTurnStart,
} from '../plugin/git-commit-reminder.js'

/** 一个什么都不做的 git 执行器（detect 被注入时用不到它）。 */
const unusedRunGit = async () => ({ stdout: '', stderr: '', code: 0 })

/**
 * 构造 mock 宿主 context：两个提交提醒开关、workingDirectory 目录、agents 按 id 返回 agent。
 * @param {object} [options] 开关与服务可用性，以及 agents.get 返回的 agent。
 *   `sandboxMode` 给定时返回一个按该模式 resolve 的 sandboxPolicy 服务。
 * @returns {object} mock ctx。
 */
function mockCtx({ turnStart = true, firstWrite = true, reminderEnabled = true, cwd = '/work/proj', hasTeam = true, hasWorkspace = true, agent = null, sandboxMode = undefined } = {}) {
  return {
    logger: { warn() {} },
    get(name) {
      if (name === 'meowTeam') {
        return hasTeam ? {
          commitReminderEnabled: () => reminderEnabled,
          commitReminderTurnStart: () => turnStart,
          commitReminderFirstWrite: () => firstWrite,
        } : undefined
      }
      if (name === 'workingDirectory') return hasWorkspace ? { get: () => cwd } : undefined
      if (name === 'agents') return { get: () => agent }
      if (name === 'sandboxPolicy') {
        return sandboxMode === undefined ? undefined : { resolve: () => ({ mode: sandboxMode }) }
      }
      return undefined
    },
  }
}

/**
 * 构造 mock 会话。
 * @param {object} [options] 会话 id 与 header。
 * @returns {object} mock session。
 */
function mockSession({ id = 's1', header = { origin: 'user', delegationDepth: 0 } } = {}) {
  return { id, header }
}

/**
 * 构造 mock agent（带 inject 收集）。
 * @returns {{ agent: object, injected: object[] }} agent 与已注入消息。
 */
function mockAgent() {
  const injected = []
  return { agent: { inject: (message) => { injected.push(message) } }, injected }
}

/**
 * 构造 mock 工具执行对象（首次写入后时机用）。
 * @param {object} [options] 工具名、会话与 inject 行为。
 * @returns {{ exec: object, injected: object[] }} 执行对象与已注入消息。
 */
function mockExec({ name = 'write', session = mockSession(), agentInject } = {}) {
  const injected = []
  const agent = { session, inject: agentInject ?? ((message) => { injected.push(message) }) }
  return { exec: { name, agent }, injected }
}

/** 把提醒文案包成可断言的 mock 消息。 */
const mockCreateNotice = (text) => ({ role: 'user', text })

/** 一个直接返回给定状态的 detect。 */
const detectWith = (state) => async () => state

const dirty = detectWith({ kind: 'repo', branch: 'main', dirty: true })
const clean = detectWith({ kind: 'repo', branch: 'main', dirty: false })
const noRepo = detectWith({ kind: 'no-repo', branch: '', dirty: false })

test('REMINDER_TEXT 是非空字符串且表达「先提交」语义', () => {
  assert.equal(typeof REMINDER_TEXT, 'string')
  assert.ok(REMINDER_TEXT.length > 0)
  assert.ok(REMINDER_TEXT.includes('提交'), '文案应提到提交')
})

test('FIRST_WRITE_REMINDER_TEXT 是非空字符串且表达「轮次结束前提交」语义', () => {
  assert.equal(typeof FIRST_WRITE_REMINDER_TEXT, 'string')
  assert.ok(FIRST_WRITE_REMINDER_TEXT.length > 0)
  assert.ok(FIRST_WRITE_REMINDER_TEXT.includes('提交'), '文案应提到提交')
  assert.ok(FIRST_WRITE_REMINDER_TEXT.includes('轮次结束前'), '文案应提到轮次结束前')
  assert.notEqual(FIRST_WRITE_REMINDER_TEXT, REMINDER_TEXT, '两个时机的文案应不同')
})

test('MUTATING_TOOLS 覆盖文件写入与命令执行工具，不含只读工具', () => {
  for (const name of ['write', 'edit', 'str_replace_editor', 'apply_patch', 'bash']) {
    assert.ok(MUTATING_TOOLS.has(name), `应包含 ${name}`)
  }
  assert.ok(!MUTATING_TOOLS.has('read'), 'read 是只读，不应触发')
})

// ── 轮次开始时 ─────────────────────────────────────────────

test('轮次开始时：子代理会话不提醒', async () => {
  const { agent, injected } = mockAgent()
  const session = mockSession({ header: { origin: 'subagent' } })
  await maybeRemindAtTurnStart(mockCtx({ agent }), session, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('轮次开始时：开关关闭不提醒', async () => {
  const { agent, injected } = mockAgent()
  await maybeRemindAtTurnStart(mockCtx({ agent, turnStart: false }), mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('轮次开始时：总开关关闭不提醒', async () => {
  const { agent, injected } = mockAgent()
  await maybeRemindAtTurnStart(mockCtx({ agent, reminderEnabled: false }), mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('轮次开始时：无仓库不提醒也不记标记', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map()
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: noRepo })
  assert.equal(injected.length, 0)
  assert.equal(reminded.size, 0)
})

test('轮次开始时：脏且未提醒注入一次并记标记', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map()
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession({ id: 'sess-42' }), reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 1)
  assert.equal(injected[0].text, REMINDER_TEXT)
  assert.equal(reminded.get('sess-42'), true)
})

test('轮次开始时：脏且已提醒不重复', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map([['s1', true]])
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('轮次开始时：干净清除已提醒标记', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map([['s1', true]])
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: clean })
  assert.equal(injected.length, 0)
  assert.equal(reminded.has('s1'), false)
})

test('轮次开始时：inject 抛错撤回标记', async () => {
  const agent = { inject: () => { throw new Error('agent disposed') } }
  const reminded = new Map()
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(reminded.has('s1'), false)
})

test('轮次开始时：agents 服务缺失静默跳过', async () => {
  const ctx = {
    logger: { warn() {} },
    get: (name) => (name === 'meowTeam'
      ? { commitReminderEnabled: () => true, commitReminderTurnStart: () => true, commitReminderFirstWrite: () => true }
      : name === 'workingDirectory' ? { get: () => '/work/proj' } : undefined),
  }
  await maybeRemindAtTurnStart(ctx, mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  // 不抛错即通过。
})

test('轮次开始时：仅可查看策略不提醒', async () => {
  const { agent, injected } = mockAgent()
  await maybeRemindAtTurnStart(mockCtx({ agent, sandboxMode: 'read-only' }), mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('轮次开始时：非仅可查看策略照常提醒', async () => {
  const { agent, injected } = mockAgent()
  await maybeRemindAtTurnStart(mockCtx({ agent, sandboxMode: 'workspace-write' }), mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 1)
})

// ── 首次写入后 ─────────────────────────────────────────────

test('首次写入后：非 mutating 工具不提醒', async () => {
  const { exec, injected } = mockExec({ name: 'read' })
  await maybeRemindAfterWrite(mockCtx(), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('首次写入后：mutating 工具但开关关闭不提醒', async () => {
  const { exec, injected } = mockExec()
  await maybeRemindAfterWrite(mockCtx({ firstWrite: false }), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('首次写入后：总开关关闭不提醒', async () => {
  const { exec, injected } = mockExec()
  await maybeRemindAfterWrite(mockCtx({ reminderEnabled: false }), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('首次写入后：仅可查看策略不提醒', async () => {
  const { exec, injected } = mockExec()
  await maybeRemindAfterWrite(mockCtx({ sandboxMode: 'read-only' }), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('首次写入后：脏且未提醒注入一次', async () => {
  const { exec, injected } = mockExec()
  const reminded = new Map()
  await maybeRemindAfterWrite(mockCtx(), exec, reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 1)
  assert.equal(injected[0].text, FIRST_WRITE_REMINDER_TEXT, '首次写入后应注入 FIRST_WRITE_REMINDER_TEXT')
  assert.equal(reminded.get('s1'), true)
})

test('首次写入后：子代理会话不提醒', async () => {
  const session = mockSession({ header: { origin: 'subagent' } })
  const { exec, injected } = mockExec({ session })
  await maybeRemindAfterWrite(mockCtx(), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

// ── 两个时机共享 reminded 标记 ─────────────────────────────

test('同一未提交周期：轮次开始提醒过后，首次写入不再重复', async () => {
  const { agent, injected } = mockAgent()
  const ctx = mockCtx({ agent })
  const reminded = new Map()
  // 轮次开始触发 → 提醒。
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 1)
  // 首次写入后触发（仍脏）→ 不重复。
  const { exec } = mockExec({ session: mockSession() })
  await maybeRemindAfterWrite(ctx, exec, reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 1)
})

test('完整未提交周期：脏提醒 → 再脏不重复 → 提交变干净重置 → 再脏又提醒', async () => {
  const { agent, injected } = mockAgent()
  const ctx = mockCtx({ agent })
  const notice = mockCreateNotice
  const reminded = new Map()

  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(injected.length, 1)
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(injected.length, 1)
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: clean })
  assert.equal(reminded.has('s1'), false)
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(injected.length, 2)
})

// ── createGitRunner ─────────────────────────────────────────

test('createGitRunner：有 subprocess 服务时走原生跑法并归一结果', async () => {
  const spawned = []
  const subprocess = {
    resolveExecutable: async () => '/usr/bin/git',
    spawn: (spec) => {
      spawned.push(spec)
      return {
        done: Promise.resolve({ exitCode: 0 }),
        collected: {
          stdout: { readFrom: () => ({ text: 'main\n', lossy: false }) },
          stderr: { readFrom: () => ({ text: '', lossy: false }) },
        },
      }
    },
  }
  const ctx = { get: (name) => (name === 'subprocess' ? subprocess : undefined) }
  const runGit = createGitRunner(ctx)
  const result = await runGit(['-C', '/repo', 'rev-parse', '--abbrev-ref', 'HEAD'])
  assert.deepEqual(result, { stdout: 'main\n', stderr: '', code: 0 })
  assert.equal(spawned.length, 1)
  assert.deepEqual(spawned[0].argv, ['/usr/bin/git', '-C', '/repo', 'rev-parse', '--abbrev-ref', 'HEAD'])
})

test('createGitRunner：subprocess 服务缺失时回落 execFile，归一结果不抛错', async () => {
  const runGit = createGitRunner(null)
  const result = await runGit(['--version'])
  assert.equal(typeof result.stdout, 'string')
  assert.equal(typeof result.stderr, 'string')
  assert.equal(typeof result.code, 'number')
})
