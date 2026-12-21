/**
 * 轮次开始前提交提醒的判定逻辑测试。
 *
 * `maybeRemindAtTurnStart` 的 git 探测（`options.detect`）与消息构造（`createNotice`）
 * 都注入 mock，agents 服务也 mock 成按 SessionId 返回 agent，所以在纯 Node 环境就能
 * 驱动全部分支：子代理排除、开关、仓库状态、未提交周期、竞态双重检查与注入失败回滚。
 * 不依赖真实 git、DSH 运行时或 session 事件流。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { REMINDER_TEXT, maybeRemindAtTurnStart } from '../plugin/git-commit-reminder.js'

/** 一个什么都不做的 git 执行器（detect 被注入时用不到它）。 */
const unusedRunGit = async () => ({ stdout: '', stderr: '', code: 0 })

/**
 * 构造 mock 宿主 context：meowTeam 开关、workingDirectory 目录、agents 按 id 返回 agent。
 * @param {object} [options] 开关与服务可用性，以及 agents.get 返回的 agent。
 * @returns {object} mock ctx。
 */
function mockCtx({ reminderEnabled = true, cwd = '/work/proj', hasTeam = true, hasWorkspace = true, agent = null } = {}) {
  return {
    logger: { warn() {} },
    get(name) {
      if (name === 'meowTeam') return hasTeam ? { autoCommitReminder: () => reminderEnabled } : undefined
      if (name === 'workingDirectory') return hasWorkspace ? { get: () => cwd } : undefined
      if (name === 'agents') return { get: () => agent }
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

/** 把提醒文案包成可断言的 mock 消息。 */
const mockCreateNotice = (text) => ({ role: 'user', text })

/** 一个直接返回给定状态的 detect。 */
const detectWith = (state) => async () => state

const dirty = detectWith({ kind: 'repo', branch: 'main', dirty: true })
const clean = detectWith({ kind: 'repo', branch: 'main', dirty: false })
const noRepo = detectWith({ kind: 'no-repo', branch: '', dirty: false })

test('REMINDER_TEXT 是非空字符串且表达「轮次开始前提交」语义', () => {
  assert.equal(typeof REMINDER_TEXT, 'string')
  assert.ok(REMINDER_TEXT.length > 0)
  assert.ok(REMINDER_TEXT.includes('提交'), '文案应提到提交')
})

test('子代理会话（origin=subagent）：不提醒', async () => {
  const { agent, injected } = mockAgent()
  const session = mockSession({ header: { origin: 'subagent' } })
  await maybeRemindAtTurnStart(mockCtx({ agent }), session, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('delegationDepth > 0 的会话：不提醒', async () => {
  const { agent, injected } = mockAgent()
  const session = mockSession({ header: { delegationDepth: 2 } })
  await maybeRemindAtTurnStart(mockCtx({ agent }), session, new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('checkbox 未勾选：即使命中脏工作区也不提醒', async () => {
  const { agent, injected } = mockAgent()
  await maybeRemindAtTurnStart(mockCtx({ agent, reminderEnabled: false }), mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('无仓库：不提醒也不记标记', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map()
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: noRepo })
  assert.equal(injected.length, 0)
  assert.equal(reminded.size, 0)
})

test('有仓库 + 脏 + 未提醒：注入一次并记标记', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map()
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession({ id: 'sess-42' }), reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 1)
  assert.equal(injected[0].text, REMINDER_TEXT)
  assert.equal(reminded.get('sess-42'), true)
})

test('有仓库 + 脏 + 已提醒：不重复注入（同一未提交周期只提醒一次）', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map([['s1', true]])
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
  assert.equal(reminded.get('s1'), true)
})

test('有仓库 + 干净：清除已提醒标记（下个未提交周期可再提醒）', async () => {
  const { agent, injected } = mockAgent()
  const reminded = new Map([['s1', true]])
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: clean })
  assert.equal(injected.length, 0)
  assert.equal(reminded.has('s1'), false)
})

test('agent.inject 抛错：撤回标记，下个轮次开始还能再试', async () => {
  const injected = []
  const agent = { inject: () => { throw new Error('agent disposed') } }
  const reminded = new Map()
  await maybeRemindAtTurnStart(mockCtx({ agent }), mockSession(), reminded, unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(reminded.has('s1'), false, '注入失败应撤回标记')
  assert.equal(injected.length, 0)
})

test('agents 服务缺失：静默跳过', async () => {
  const { injected } = mockAgent()
  const ctx = { logger: { warn() {} }, get: (name) => (name === 'meowTeam' ? { autoCommitReminder: () => true } : name === 'workingDirectory' ? { get: () => '/work/proj' } : undefined) }
  await maybeRemindAtTurnStart(ctx, mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('meowTeam 服务缺失：静默跳过', async () => {
  const { agent, injected } = mockAgent()
  await maybeRemindAtTurnStart(mockCtx({ agent, hasTeam: false }), mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('workingDirectory 服务缺失：静默跳过', async () => {
  const { agent, injected } = mockAgent()
  await maybeRemindAtTurnStart(mockCtx({ agent, hasWorkspace: false }), mockSession(), new Map(), unusedRunGit, mockCreateNotice, { detect: dirty })
  assert.equal(injected.length, 0)
})

test('完整未提交周期：变脏提醒 → 再脏不重复 → 提交变干净重置 → 再脏又提醒', async () => {
  const { agent, injected } = mockAgent()
  const ctx = mockCtx({ agent })
  const notice = mockCreateNotice
  const reminded = new Map()

  // 第一轮开始：脏 → 提醒。
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(injected.length, 1)

  // 第二轮开始：仍脏 → 不重复。
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(injected.length, 1)

  // 第三轮开始：已提交（干净）→ 重置标记。
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: clean })
  assert.equal(reminded.has('s1'), false)

  // 第四轮开始：又脏 → 又提醒。
  await maybeRemindAtTurnStart(ctx, mockSession(), reminded, unusedRunGit, notice, { detect: dirty })
  assert.equal(injected.length, 2)
})
