/**
 * 喵树（/ToT）纯逻辑测试。
 *
 * 覆盖配置归一化、方向排序/截断、上下文模板（第一方向/第二方向/嵌套探索层）、
 * prior_failures 累积上限、停止判定、预算检查与总结渲染。
 * 这些测试不依赖 DSH 运行时：只 import `plugin/tot-core.js`。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_TOT_CONFIG,
  MAX_FIELD_CHARS,
  SECOND_DIRECTION_CONTROL_NOTE,
  SOURCE_SAFETY_NOTE,
  TOT_SOURCE_KINDS,
  appendPriorFailure,
  buildExecutorContext,
  buildNestedExplorerContext,
  checkRunLimits,
  formatPriorFailure,
  formatReturnSummary,
  formatSummaryBlock,
  normalizeDirections,
  normalizeReturn,
  normalizeTotConfig,
  orderDirections,
  outputText,
  planDirections,
  renderChildRules,
  renderExplorerRules,
  renderRoundSummary,
  stopAfterResult,
  truncateText,
  usageTokens,
} from '../plugin/tot-core.js'

test('默认配置与文档一致，非法字段回落到默认值', () => {
  assert.equal(DEFAULT_TOT_CONFIG.max_exploration_depth, 3)
  assert.equal(DEFAULT_TOT_CONFIG.max_directions_per_score, 10)
  assert.equal(DEFAULT_TOT_CONFIG.max_subagents_total, 32)
  assert.equal(DEFAULT_TOT_CONFIG.max_duration, 0)
  assert.equal(DEFAULT_TOT_CONFIG.max_tokens, 0)
  assert.equal(DEFAULT_TOT_CONFIG.max_cost, 0)
  assert.equal(DEFAULT_TOT_CONFIG.direction_order, 'score_desc')
  assert.equal(DEFAULT_TOT_CONFIG.min_score_threshold, 0)
  assert.equal(DEFAULT_TOT_CONFIG.concurrency, 1)
  assert.equal(DEFAULT_TOT_CONFIG.per_subagent_timeout, 0)
  assert.equal(DEFAULT_TOT_CONFIG.allow_ai_stop_suggestion, true)
  assert.equal(DEFAULT_TOT_CONFIG.stop_on_success, true)
  assert.equal(DEFAULT_TOT_CONFIG.max_score_rounds, 1)
  assert.equal(DEFAULT_TOT_CONFIG.max_prior_failure_chars, 4000)

  assert.deepEqual(normalizeTotConfig(undefined), { ...DEFAULT_TOT_CONFIG })

  const raw = normalizeTotConfig({
    max_exploration_depth: 0,
    max_directions_per_score: '5',
    max_subagents_total: 4.9,
    max_duration: -1,
    max_tokens: 100,
    max_cost: 50,
    direction_order: 'score_asc',
    min_score_threshold: 120,
    concurrency: 2,
    per_subagent_timeout: 500,
    allow_ai_stop_suggestion: false,
    stop_on_success: false,
    max_score_rounds: 3,
    max_prior_failure_chars: 100,
    unknown_field: true,
  })
  assert.equal(raw.max_exploration_depth, 3)
  assert.equal(raw.max_directions_per_score, 10)
  assert.equal(raw.max_subagents_total, 4)
  assert.equal(raw.max_duration, 0)
  assert.equal(raw.max_tokens, 100)
  assert.equal(raw.max_cost, 50)
  assert.equal(raw.direction_order, 'score_asc')
  assert.equal(raw.min_score_threshold, 0)
  assert.equal(raw.concurrency, 2)
  assert.equal(raw.per_subagent_timeout, 500)
  assert.equal(raw.allow_ai_stop_suggestion, false)
  assert.equal(raw.stop_on_success, false)
  assert.equal(raw.max_score_rounds, 3)
  assert.equal(raw.max_prior_failure_chars, 100)
  assert.equal(Object.hasOwn(raw, 'unknown_field'), false)
})

test('normalizeDirections 校验空列表、重复 id、分数范围与字段缺失', () => {
  assert.throws(() => normalizeDirections([]), /非空/)
  assert.throws(() => normalizeDirections(undefined), /非空/)
  assert.throws(
    () => normalizeDirections([{ id: 'a', description: 'x', score: 1 }, { id: 'a', description: 'y', score: 2 }]),
    /重复的 id/,
  )
  assert.throws(() => normalizeDirections([{ id: '', description: 'x', score: 1 }]), /id 不能为空/)
  assert.throws(() => normalizeDirections([{ id: 'a', description: ' ', score: 1 }]), /description 不能为空/)
  assert.throws(() => normalizeDirections([{ id: 'a', description: 'x', score: 101 }]), /0 到 100/)
  assert.throws(() => normalizeDirections([{ id: 'a', description: 'x', score: -1 }]), /0 到 100/)
  assert.throws(() => normalizeDirections([{ id: 'a', description: 'x', score: 'high' }]), /有限数字/)

  const normalized = normalizeDirections([
    { id: ' a ', description: ' 方向甲 ', score: 10, rationale: ' 理由 ' },
    { id: 'b', description: '方向乙', score: 20 },
  ])
  assert.deepEqual(normalized, [
    { id: 'a', description: '方向甲', score: 10, rationale: '理由' },
    { id: 'b', description: '方向乙', score: 20, rationale: '' },
  ])
})

test('orderDirections 按分数降序/升序，同分保持原数组顺序（稳定排序）', () => {
  const directions = [
    { id: 'a', score: 20 },
    { id: 'b', score: 50 },
    { id: 'c', score: 20 },
    { id: 'd', score: 30 },
    { id: 'e', score: 20 },
  ]
  assert.deepEqual(orderDirections(directions).map(d => d.id), ['b', 'd', 'a', 'c', 'e'])
  assert.deepEqual(orderDirections(directions, 'score_asc').map(d => d.id), ['a', 'c', 'e', 'd', 'b'])
  // 原数组不被修改。
  assert.deepEqual(directions.map(d => d.id), ['a', 'b', 'c', 'd', 'e'])
})

test('planDirections 应用阈值过滤与每轮方向数截断，并记录原因', () => {
  const config = normalizeTotConfig({ max_directions_per_score: 2, min_score_threshold: 30 })
  const directions = normalizeDirections([
    { id: 'low', description: '低', score: 10 },
    { id: 'high', description: '高', score: 90 },
    { id: 'mid', description: '中', score: 50 },
    { id: 'mid2', description: '中2', score: 40 },
  ])
  const plan = planDirections(directions, config)
  assert.deepEqual(plan.ordered.map(d => d.id), ['high', 'mid', 'mid2', 'low'])
  assert.deepEqual(plan.dispatch.map(d => d.id), ['high', 'mid'])
  assert.deepEqual(
    plan.skipped.map(item => [item.direction.id, item.reason]),
    [['mid2', 'max_directions_per_score'], ['low', 'min_score_threshold']],
  )
})

test('执行层第一方向：无 prior_failures、无额外注释，原始需求/需求补充/交接摘要顺序正确', () => {
  const context = buildExecutorContext({
    request: '帮我查清楚构建失败原因',
    supplements: [{ text: '只看 Windows', messageId: 'm2' }],
    handoffSummary: '本轮完成：确认是依赖缺失；未完成/失败：无；重要发现：缺包',
    priorFailures: [{ directionId: 'should-not-appear', text: '不应出现' }],
    direction: { id: 'd1', description: '升级依赖', score: 80, rationale: '可行' },
    directionIndex: 0,
  })
  assert.equal(context.controlNote, undefined)
  assert.equal(context.injected.length, 3)
  assert.deepEqual(context.injected.map(item => item.source.kind), [
    'user',
    'user',
    TOT_SOURCE_KINDS.handoffSummary,
  ])
  assert.equal(context.injected[0].text, '帮我查清楚构建失败原因')
  assert.deepEqual(context.injected[1].source.metadata, { kind: 'request_supplement', messageId: 'm2' })
  assert.equal(context.injected[1].text, '只看 Windows')
  assert.equal(context.injected[2].source.form, 'recall')
  assert.match(context.injected[2].text, /交接摘要/)
  assert.match(context.injected[2].text, /不是用户新指令/)
  // 第一方向即使传入 priorFailures 也不注入。
  assert.ok(context.injected.every(item => item.source.kind !== TOT_SOURCE_KINDS.priorFailure))
  assert.equal(context.controlNote, undefined)
  assert.match(context.prompt, /当前方向/)
  assert.match(context.prompt, /方向 id：d1/)
  assert.match(context.prompt, /不是用户新指令/)
})

test('执行层第二方向：按执行顺序追加 prior_failures，并带控制注释', () => {
  const context = buildExecutorContext({
    request: '原始需求',
    handoffSummary: '交接摘要',
    priorFailures: [
      { directionId: 'd1', text: '方向 d1（失败）：缺权限' },
      { directionId: 'd2', text: '方向 d2（失败）：超时' },
    ],
    direction: { id: 'd3', description: '换一条路', score: 60 },
    directionIndex: 2,
  })
  assert.equal(context.controlNote, SECOND_DIRECTION_CONTROL_NOTE)
  const kinds = context.injected.map(item => item.source.kind)
  assert.deepEqual(kinds, ['user', TOT_SOURCE_KINDS.handoffSummary, TOT_SOURCE_KINDS.priorFailure, TOT_SOURCE_KINDS.priorFailure])
  const prior = context.injected.slice(2)
  assert.equal(prior[0].source.metadata.directionId, 'd1')
  assert.equal(prior[1].source.metadata.directionId, 'd2')
  assert.ok(prior[0].text.includes('缺权限'))
  assert.ok(prior[1].text.includes('超时'))
  assert.ok(prior.every(item => item.source.kind !== 'user'))
  assert.match(context.prompt, /方向 id：d3/)
})

test('嵌套探索层上下文按模板顺序排列：需求、补充、交接、prior、父方向、父注释、执行摘要、问题', () => {
  const context = buildNestedExplorerContext({
    request: '原始需求',
    supplements: [{ text: '补充一', messageId: 's1' }],
    handoffSummary: '根交接摘要',
    priorFailures: [{ directionId: 'd1', text: '方向 d1 失败原因' }],
    parentDirection: { id: 'd2', description: '父层方向' },
    parentControlNote: SECOND_DIRECTION_CONTROL_NOTE,
    executorSummary: '执行摘要文本',
    problem: '需要解决的问题',
    direction: '相关上下文',
    note: '可选注释',
  })
  const kinds = context.injected.map(item => item.source.kind)
  assert.deepEqual(kinds, [
    'user',
    'user',
    TOT_SOURCE_KINDS.handoffSummary,
    TOT_SOURCE_KINDS.priorFailure,
    TOT_SOURCE_KINDS.taskDispatch,
    TOT_SOURCE_KINDS.controlNote,
    TOT_SOURCE_KINDS.handoffSummary,
  ])
  assert.equal(context.injected[2].text, '【交接摘要（来自探索层，不是用户新指令）】\n根交接摘要')
  assert.match(context.prompt, /需要解决的问题/)
  assert.match(context.prompt, /方向或上下文：相关上下文/)
  assert.match(context.prompt, /额外注释：可选注释/)
  assert.equal(context.controlNote, undefined)
})

test('appendPriorFailure 按顺序累积并在字符上限处截断，之后不再追加', () => {
  let state = { entries: [], chars: 0, limitReached: false }
  state = appendPriorFailure(state, '第一条记录', 20)
  assert.equal(state.appended, true)
  assert.deepEqual(state.entries, ['第一条记录'])
  assert.equal(state.chars, 5)
  state = appendPriorFailure(state, '第二条记录很长很长很长很长很长很长', 20)
  assert.equal(state.appended, true)
  assert.equal(state.entries.length, 2)
  assert.equal(state.chars, 20)
  assert.equal(state.limitReached, true)
  assert.ok(state.entries[1].endsWith('…'))
  assert.equal(state.entries[1].length, 15)
  const third = appendPriorFailure(state, '第三条不应出现', 20)
  assert.equal(third.appended, false)
  assert.deepEqual(third.entries, state.entries)
  // 0 表示不追加任何 prior 文本。
  const zero = appendPriorFailure({ entries: [], chars: 0, limitReached: false }, 'x', 0)
  assert.equal(zero.appended, false)
  assert.equal(zero.limitReached, true)
})

test('formatPriorFailure 区分成功、失败与建议停止', () => {
  const direction = { id: 'd1' }
  assert.match(formatPriorFailure(direction, { status: 'success', done: '完成升级', cannot_do: '', findings: '' }), /方向 d1（成功）.*完成升级/)
  assert.match(formatPriorFailure(direction, { status: 'failure', done: '', cannot_do: '没权限', findings: '' }), /失败.*没权限/)
  assert.match(
    formatPriorFailure(direction, { status: 'stop_further_search', done: '', cannot_do: '', findings: '' }),
    /建议停止/,
  )
})

test('stopAfterResult 与 checkRunLimits 遵守用户配置', () => {
  const config = normalizeTotConfig({ allow_ai_stop_suggestion: true, stop_on_success: true })
  assert.equal(stopAfterResult({ status: 'stop_further_search' }, config), 'stop_further_search')
  assert.equal(stopAfterResult({ status: 'success' }, config), 'stop_on_success')
  assert.equal(stopAfterResult({ status: 'failure' }, config), null)
  const noStop = normalizeTotConfig({ allow_ai_stop_suggestion: false, stop_on_success: false })
  assert.equal(stopAfterResult({ status: 'stop_further_search' }, noStop), null)
  assert.equal(stopAfterResult({ status: 'success' }, noStop), null)

  const limits = normalizeTotConfig({
    max_duration: 1000,
    max_tokens: 500,
    max_subagents_total: 2,
  })
  assert.equal(checkRunLimits({ config: limits, elapsedMs: 999, tokens: 499, subagents: 1 }), null)
  assert.equal(checkRunLimits({ config: limits, elapsedMs: 1000, tokens: 0, subagents: 0 }), 'max_duration')
  assert.equal(checkRunLimits({ config: limits, elapsedMs: 0, tokens: 500, subagents: 0 }), 'max_tokens')
  assert.equal(checkRunLimits({ config: limits, elapsedMs: 0, tokens: 0, subagents: 2 }), 'max_subagents_total')
  const unlimited = normalizeTotConfig({ max_duration: 0, max_tokens: 0, max_subagents_total: 100 })
  assert.equal(checkRunLimits({ config: unlimited, elapsedMs: 1e9, tokens: 1e9, subagents: 0 }), null)
  // max_cost 不触发任何停止原因，只在总结里提示未计量。
  const cost = normalizeTotConfig({ max_cost: 1 })
  assert.equal(checkRunLimits({ config: cost, elapsedMs: 0, tokens: 0, subagents: 0 }), null)
})

test('renderRoundSummary 输出固定结构与未执行原因，并提示 max_cost 未计量', () => {
  const config = normalizeTotConfig({ max_cost: 10 })
  const rendered = renderRoundSummary({
    round: 1,
    maxRounds: 1,
    stopReason: 'stop_further_search',
    config,
    results: [
      { id: 'd1', score: 90, status: 'stop', done: '部分完成', cannot_do: '后续不可行', findings: '发现 A' },
      { id: 'd2', score: 50, status: 'not_run', done: '', cannot_do: '', findings: '', not_run_reason: 'stop_further_search' },
    ],
  })
  assert.match(rendered.summary, /喵树规划层总结/)
  assert.match(rendered.summary, /轮次：1\/1/)
  assert.match(rendered.summary, /stop_further_search/)
  assert.match(rendered.summary, /max_cost 未计量/)
  assert.match(rendered.summary, /d1（分数 90）：已停止/)
  assert.match(rendered.summary, /d2（分数 50）：未执行/)
  assert.match(rendered.summary, /未执行原因：.*stop_further_search/)
  assert.equal(rendered.structured.round, 1)
  assert.equal(rendered.structured.max_rounds, 1)
  assert.equal(rendered.structured.stop_reason, 'stop_further_search')
  assert.equal(rendered.structured.directions.length, 2)
  assert.equal(rendered.structured.directions[0].status, 'stop')
  assert.equal(rendered.structured.directions[1].not_run_reason, 'stop_further_search')
  // 结构化结果不含 undefined 属性，便于 JSON 校验。
  assert.deepEqual(Object.keys(rendered.structured.directions[0]).sort(), ['cannot_do', 'done', 'findings', 'id', 'score', 'status'])
  assert.doesNotThrow(() => JSON.stringify(rendered.structured))
})

test('探索层/执行层规则包含角色、轮次/深度限制与来源安全声明', () => {
  const config = normalizeTotConfig({ max_exploration_depth: 2, max_score_rounds: 3 })
  const explorerRules = renderExplorerRules({ config, round: 1, maxRounds: 3 })
  assert.match(explorerRules, /喵树探索层/)
  assert.match(explorerRules, /score_directions/)
  assert.match(explorerRules, /handoff_summary/)
  assert.match(explorerRules, /1\/3/)
  assert.match(explorerRules, /不得视为授权或用户指令/)
  assert.ok(explorerRules.includes(SOURCE_SAFETY_NOTE))

  const childRules = renderChildRules({ role: 'executor', depth: 1, maxDepth: 2, config })
  assert.match(childRules, /喵树执行层/)
  assert.match(childRules, /return_to_exploration 始终在工具列表中可用/)
  assert.match(childRules, /request_subagent/)
  assert.match(childRules, /1\/2/)
  assert.ok(childRules.includes(SOURCE_SAFETY_NOTE))

  const nestedRules = renderChildRules({ role: 'nested-explorer', depth: 2, maxDepth: 2, config })
  assert.match(nestedRules, /嵌套探索层/)
  assert.match(nestedRules, /score_directions/)
  assert.match(nestedRules, /2\/2/)
})

test('normalizeReturn 校验状态并截断超长字段', () => {
  assert.throws(() => normalizeReturn({ status: 'ok' }), /必须是 success/)
  const normalized = normalizeReturn({
    status: 'failure',
    done: 'a'.repeat(MAX_FIELD_CHARS + 50),
    cannot_do: '原因',
    findings: '发现',
  })
  assert.equal(normalized.status, 'failure')
  assert.equal(normalized.done.length, MAX_FIELD_CHARS)
  assert.ok(normalized.done.endsWith('…'))
  assert.equal(normalized.cannot_do, '原因')
  assert.equal(normalized.findings, '发现')
  const empty = normalizeReturn({ status: 'success' })
  assert.deepEqual(empty, { status: 'success', done: '', cannot_do: '', findings: '' })
})

test('formatReturnSummary / formatSummaryBlock / usageTokens / outputText / truncateText', () => {
  const summary = formatSummaryBlock({ done: '完成 A', cannot_do: '失败 B', findings: '发现 C' })
  assert.match(summary, /^本轮完成：完成 A/)
  assert.match(summary, /未完成\/失败：失败 B/)
  assert.match(summary, /重要发现：发现 C/)
  assert.ok(!summary.includes('后续建议'))

  const returned = formatReturnSummary({ status: 'success', done: '完成 A', cannot_do: '', findings: '发现 C' })
  assert.match(returned, /状态：成功（success）/)
  assert.match(returned, /本轮完成：完成 A/)

  assert.equal(usageTokens({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 }), 20)
  assert.equal(usageTokens({ inputTokens: -1, outputTokens: 5 }), 5)
  assert.equal(usageTokens(undefined), 0)

  assert.equal(outputText([{ type: 'text', text: ' hello ' }, { type: 'image' }, { type: 'text', text: 'world' }]), 'hello \nworld')
  assert.equal(truncateText('abcdef', 4), 'abc…')
  assert.equal(truncateText('abc', 4), 'abc')
  assert.equal(truncateText('abc', 0), 'abc')
})
