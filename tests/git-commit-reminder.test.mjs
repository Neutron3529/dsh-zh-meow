/**
 * 延后提交提醒的判定逻辑测试。
 *
 * `maybeRemind` 的 git 探测（`options.detect`）与消息构造（`createNotice`）都注入
 * mock，所以在纯 Node 环境就能驱动全部分支：工具名单、开关、仓库状态、脏周期、
 * 竞态双重检查与注入失败回滚。不依赖真实 git 或 DSH 运行时。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { MUTATING_TOOLS, REMINDER_TEXT, maybeRemind } from '../plugin/git-commit-reminder.js'

/** 一个什么都不做的 git 执行器（detect 被注入时用不到它）。 */
const unusedRunGit = async () => ({ stdout: '', stderr: '', code: 0 })

/**
 * 构造 mock 宿主 context。
 * @param {object} [options] 开关与服务可用性。
 * @returns {object} mock ctx。
 */
function mockCtx({ reminderEnabled = true, cwd = '/work/proj', hasTeam = true, hasWorkspace = true } = {}) {
  return {
    logger: { warn() {} },
    get(name) {
      if (name === 'meowTeam') return hasTeam ? { autoCommitReminder: () => reminderEnabled } : undefined
      if (name === 'workingDirectory') return hasWorkspace ? { get: () => cwd } : undefined
      return undefined
    },
  }
}

/**
 * 构造 mock 工具执行对象。
 * @param {object} [options] 工具名、会话 id 与 inject 行为。
 * @returns {{ exec: object, injected: object[] }} 执行对象与已注入消息。
 */
function mockExec({ name = 'write', sessionId = 's1', injectImpl } = {}) {
  const injected = []
  const agent = {
    session: { id: sessionId },
    inject: injectImpl ?? ((message) => { injected.push(message) }),
  }
  return { exec: { name, agent }, injected }
}

/** 把提醒文案包成可断言的 mock 消息。 */
const mockCreateNotice = (text) => ({ role: 'user', text })

/** 一个直接返回给定状态的 detect。 */
const detectWith = (state) => async () => state

test('MUTATING_TOOLS 覆盖文件写入与命令执行，不含只读工具', () => {
  for (const name of ['write', 'edit', 'str_replace_editor', 'apply_patch', 'bash']) {
    assert.ok(MUTATING_TOOLS.has(name), `应包含 ${name}`)
  }
  assert.ok(!MUTATING_TOOLS.has('read'), 'read 是只读，不应触发')
  assert.ok(!MUTATING_TOOLS.has('read_image'), 'read_image 是只读，不应触发')
})

test('REMINDER_TEXT 是非空字符串', () => {
  assert.equal(typeof REMINDER_TEXT, 'string')
  assert.ok(REMINDER_TEXT.length > 0)
})

test('非 mutating 工具：不提醒', async () => {
  const { exec, injected } = mockExec({ name: 'read' })
  await maybeRemind(mockCtx(), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  assert.equal(injected.length, 0)
})

test('checkbox 未勾选：即使命中工具与脏工作区也不提醒', async () => {
  const { exec, injected } = mockExec()
  await maybeRemind(mockCtx({ reminderEnabled: false }), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  assert.equal(injected.length, 0)
})

test('无仓库：不提醒也不记标记', async () => {
  const reminded = new Map()
  const { exec, injected } = mockExec()
  await maybeRemind(mockCtx(), exec, reminded, unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'no-repo', branch: '', dirty: false }) })
  assert.equal(injected.length, 0)
  assert.equal(reminded.size, 0)
})

test('有仓库 + 脏 + 未提醒：注入一次并记标记', async () => {
  const reminded = new Map()
  const { exec, injected } = mockExec({ sessionId: 'sess-42' })
  await maybeRemind(mockCtx(), exec, reminded, unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'main', dirty: true }) })
  assert.equal(injected.length, 1)
  assert.equal(injected[0].text, REMINDER_TEXT)
  assert.equal(reminded.get('sess-42'), true)
})

test('有仓库 + 脏 + 已提醒：不重复注入（同一脏周期只提醒一次）', async () => {
  const reminded = new Map([['s1', true]])
  const { exec, injected } = mockExec()
  await maybeRemind(mockCtx(), exec, reminded, unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'main', dirty: true }) })
  assert.equal(injected.length, 0)
  assert.equal(reminded.get('s1'), true)
})

test('有仓库 + 干净：清除已提醒标记（下个脏周期可再提醒）', async () => {
  const reminded = new Map([['s1', true]])
  const { exec, injected } = mockExec()
  await maybeRemind(mockCtx(), exec, reminded, unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'main', dirty: false }) })
  assert.equal(injected.length, 0)
  assert.equal(reminded.has('s1'), false)
})

test('agent.inject 抛错：撤回标记，下个工具调用还能再试', async () => {
  const reminded = new Map()
  const { exec } = mockExec({ injectImpl: () => { throw new Error('agent disposed') } })
  await maybeRemind(mockCtx(), exec, reminded, unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'main', dirty: true }) })
  assert.equal(reminded.has('s1'), false, '注入失败应撤回标记')
})

test('exec.agent 缺失：静默跳过', async () => {
  const { exec } = mockExec()
  delete exec.agent
  await maybeRemind(mockCtx(), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  // 不抛错即通过。
})

test('meowTeam 服务缺失：静默跳过', async () => {
  const { exec, injected } = mockExec()
  await maybeRemind(mockCtx({ hasTeam: false }), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  assert.equal(injected.length, 0)
})

test('workingDirectory 服务缺失：静默跳过', async () => {
  const { exec, injected } = mockExec()
  await maybeRemind(mockCtx({ hasWorkspace: false }), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  assert.equal(injected.length, 0)
})

test('子代理会话（origin=subagent）：不提醒', async () => {
  const injected = []
  const exec = {
    name: 'write',
    agent: {
      session: { id: 'sub-1', header: { origin: 'subagent' } },
      inject: (message) => { injected.push(message) },
    },
  }
  await maybeRemind(mockCtx(), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  assert.equal(injected.length, 0)
})

test('delegationDepth > 0 的会话：不提醒', async () => {
  const injected = []
  const exec = {
    name: 'write',
    agent: {
      session: { id: 'deep-1', header: { delegationDepth: 2 } },
      inject: (message) => { injected.push(message) },
    },
  }
  await maybeRemind(mockCtx(), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  assert.equal(injected.length, 0)
})

test('顶层会话（无 subagent 标记）：正常提醒', async () => {
  const injected = []
  const exec = {
    name: 'write',
    agent: {
      session: { id: 'top-1', header: { origin: 'user', delegationDepth: 0 } },
      inject: (message) => { injected.push(message) },
    },
  }
  await maybeRemind(mockCtx(), exec, new Map(), unusedRunGit, mockCreateNotice, { detect: detectWith({ kind: 'repo', branch: 'm', dirty: true }) })
  assert.equal(injected.length, 1)
})

test('完整脏周期：变脏提醒 → 再脏不重复 → 提交变干净重置 → 再脏又提醒', async () => {
  const reminded = new Map()
  const ctx = mockCtx()
  const notice = mockCreateNotice
  const dirty = detectWith({ kind: 'repo', branch: 'main', dirty: true })
  const clean = detectWith({ kind: 'repo', branch: 'main', dirty: false })

  // 第一次 write 变脏 → 提醒。
  const first = mockExec({ sessionId: 's1' })
  await maybeRemind(ctx, first.exec, reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(first.injected.length, 1)

  // 继续 write（仍脏）→ 不重复。
  const second = mockExec({ sessionId: 's1' })
  await maybeRemind(ctx, second.exec, reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(second.injected.length, 0)

  // 用 bash 提交（变干净）→ 重置标记。
  const commit = mockExec({ sessionId: 's1', name: 'bash' })
  await maybeRemind(ctx, commit.exec, reminded, unusedRunGit, notice, { detect: clean })
  assert.equal(reminded.has('s1'), false)

  // 再次 write 变脏 → 又提醒。
  const third = mockExec({ sessionId: 's1' })
  await maybeRemind(ctx, third.exec, reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(third.injected.length, 1)
})
