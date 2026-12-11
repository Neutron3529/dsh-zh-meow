/**
 * 喵切模型摘要模块（live-compact-summarize.js）的单元测试。
 *
 * 只测纯逻辑部分：parseModelOutput 与 buildContentText。summarizeWithModel
 * 依赖宿主 ctx.llm，不在这里测。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MEOW_COMPACT_INSTRUCTION,
  buildContentText,
  parseModelOutput,
} from '../plugin/live-compact-summarize.js'

// ── parseModelOutput ────────────────────────────────────────────────────────

test('parseModelOutput 解析正常 JSON', () => {
  const result = parseModelOutput('{"preserve": [{"seq": 8, "text": "任务"}], "summary": "摘要"}')
  assert.ok(result)
  assert.deepEqual(result.preserve, [{ seq: 8, text: '任务' }])
  assert.equal(result.summary, '摘要')
})

test('parseModelOutput 容忍 markdown 代码块包裹', () => {
  const result = parseModelOutput('```json\n{"preserve": [], "summary": "摘要"}\n```')
  assert.ok(result)
  assert.equal(result.summary, '摘要')
  assert.deepEqual(result.preserve, [])
})

test('parseModelOutput 容忍前后多余文字', () => {
  const result = parseModelOutput('好的，这是结果：{"preserve": [], "summary": "摘要"} 希望有帮助')
  assert.ok(result)
  assert.equal(result.summary, '摘要')
})

test('parseModelOutput 无效输出返回 null', () => {
  assert.equal(parseModelOutput(''), null)
  assert.equal(parseModelOutput('不是 JSON'), null)
  assert.equal(parseModelOutput(null), null)
  assert.equal(parseModelOutput(undefined), null)
})

test('parseModelOutput preserve 与 summary 全空时返回 null', () => {
  assert.equal(parseModelOutput('{"preserve": [], "summary": ""}'), null)
  assert.equal(parseModelOutput('{"preserve": [], "summary": "   "}'), null)
})

test('parseModelOutput 过滤无效的 preserve 条目', () => {
  const result = parseModelOutput(
    '{"preserve": [{"seq": 8, "text": "有效"}, {"seq": "x", "text": "seq非法"}, {"text": "缺seq"}, null], "summary": "摘要"}',
  )
  assert.ok(result)
  assert.deepEqual(result.preserve, [{ seq: 8, text: '有效' }])
})

test('parseModelOutput preserve 缺失时按空数组处理', () => {
  const result = parseModelOutput('{"summary": "只有摘要"}')
  assert.ok(result)
  assert.deepEqual(result.preserve, [])
  assert.equal(result.summary, '只有摘要')
})

// ── buildContentText ────────────────────────────────────────────────────────

test('buildContentText 拼接用户/助手/工具结果并标注 seq', () => {
  const items = [
    { type: 'user', seq: 8, text: '用户消息', isGenuineUserBoundary: true },
    { type: 'assistant', seq: 9, text: '助手正文' },
    { type: 'tool-result', seq: 10, text: '工具结果', isError: false },
  ]
  const text = buildContentText(items, 0, 2)
  assert.ok(text.includes('[用户 seq=8] 用户消息'))
  assert.ok(text.includes('[助手 seq=9] 助手正文'))
  assert.ok(text.includes('[工具结果 seq=10] 工具结果'))
})

test('buildContentText 宿主注入用户消息标注为宿主注入', () => {
  const items = [{ type: 'user', seq: 9, text: '时间上下文', isGenuineUserBoundary: false }]
  const text = buildContentText(items, 0, 0)
  assert.ok(text.includes('[宿主注入 seq=9]'))
})

test('buildContentText 失败工具结果标注 error', () => {
  const items = [{ type: 'tool-result', seq: 10, text: 'boom', isError: true }]
  const text = buildContentText(items, 0, 0)
  assert.ok(text.includes('error'))
})

test('buildContentText 截断超长工具结果', () => {
  const longText = 'x'.repeat(5000)
  const items = [{ type: 'tool-result', seq: 10, text: longText, isError: false }]
  const text = buildContentText(items, 0, 0)
  assert.ok(text.includes('…（截断）'))
  assert.ok(text.length < longText.length)
})

test('buildContentText 空助手正文跳过', () => {
  const items = [
    { type: 'assistant', seq: 9, text: '   ' },
    { type: 'user', seq: 10, text: '用户', isGenuineUserBoundary: true },
  ]
  const text = buildContentText(items, 0, 1)
  assert.ok(!text.includes('[助手'))
  assert.ok(text.includes('[用户 seq=10]'))
})

test('buildContentText 越界返回空串', () => {
  const items = [{ type: 'user', seq: 8, text: 'x', isGenuineUserBoundary: true }]
  assert.equal(buildContentText(items, -1, 0), '')
  assert.equal(buildContentText(items, 0, 5), '')
  assert.equal(buildContentText(null, 0, 0), '')
})

// ── MEOW_COMPACT_INSTRUCTION ────────────────────────────────────────────────

test('MEOW_COMPACT_INSTRUCTION 包含关键指令要素', () => {
  assert.ok(MEOW_COMPACT_INSTRUCTION.includes('增加需求'))
  assert.ok(MEOW_COMPACT_INSTRUCTION.includes('思维反馈'))
  assert.ok(MEOW_COMPACT_INSTRUCTION.includes('附件'))
  assert.ok(MEOW_COMPACT_INSTRUCTION.includes('preserve'))
  assert.ok(MEOW_COMPACT_INSTRUCTION.includes('summary'))
  assert.ok(MEOW_COMPACT_INSTRUCTION.includes('JSON'))
})