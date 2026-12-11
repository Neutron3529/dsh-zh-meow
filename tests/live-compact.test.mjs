/**
 * 喵切核心逻辑的单元测试。
 *
 * `plugin/live-compact-core.js` 零依赖：这里用假的 Session 对象喂进去，
 * 不需要 DSH 运行时。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_LIVE_COMPACT,
  buildCard,
  buildItems,
  findToolRounds,
  isHostInjectedSource,
  isMeowCheckpointSource,
  isToolFailure,
  normalizeLiveCompactConfig,
  resolveLineThreshold,
  selectCut,
  spanBalanced,
} from '../plugin/live-compact-core.js'

// ── 假 Session 工具 ────────────────────────────────────────────────────────

/** 把事件数组包成最小 Session：surface.nodes 就是全部事件，seq 从 1 开始。 */
function makeSession(events) {
  const bySeq = new Map()
  events.forEach((event, index) => {
    const seq = index + 1
    bySeq.set(seq, { seq, type: event.type, data: event.data })
  })
  return {
    surface: { nodes: events.map((_event, index) => index + 1) },
    eventAt: (seq) => bySeq.get(seq),
  }
}

const text = (value) => [{ type: 'text', text: value }]

function userMsg(body, source) {
  return { type: 'user/message', data: { role: 'user', content: text(body), ...(source ? { source } : {}) } }
}

function assistantCalls(calls) {
  return {
    type: 'assistant/message',
    data: {
      message: {
        role: 'assistant',
        content: calls.map(call => ({
          type: 'tool-call',
          id: call.id,
          name: call.name,
          arguments: call.args ?? '{}',
        })),
      },
    },
  }
}

function assistantText(body) {
  return { type: 'assistant/message', data: { message: { role: 'assistant', content: text(body) } } }
}

function toolResult(callId, body, { isError = false, tokens } = {}) {
  return {
    type: 'tool/result',
    data: {
      message: {
        role: 'tool',
        toolCallId: callId,
        isError,
        content: text(body),
        ...(tokens === undefined ? {} : { __tokens: tokens }),
      },
    },
  }
}

/** 注入的估算函数：读消息上的 __tokens，没有就给 10。 */
const estimate = (message) => (Number.isSafeInteger(message?.__tokens) ? message.__tokens : 10)

/** 造一个「调用 + 结果」配对的完整轮（两个事件）。 */
function round(id, resultBody, options = {}) {
  return [
    assistantCalls([{ id, name: 'read', args: JSON.stringify({ file_path: `/tmp/${id}.txt` }) }]),
    toolResult(id, resultBody, options),
  ]
}

// selectCut 拿到的是引擎折算后的扁平有效阈值；线对象到数字的合成分工由
// resolveLineThreshold 的测试覆盖。
const BASE_CONFIG = {
  totalTokens: 25000,
  minTokens: 20000,
  keepRounds: 3,
  chunkMin: 1000,
  chunkMax: 32000,
  pointerTokens: 32000,
  stopLineTokens: 650000,
}

// ── 配置归一化 ─────────────────────────────────────────────────────────────

test('normalizeLiveCompactConfig 缺省即默认值', () => {
  assert.deepEqual(normalizeLiveCompactConfig(undefined), { ...DEFAULT_LIVE_COMPACT })
  assert.deepEqual(normalizeLiveCompactConfig({}), { ...DEFAULT_LIVE_COMPACT })
})

test('normalizeLiveCompactConfig 拒绝非法数值并回落', () => {
  const config = normalizeLiveCompactConfig({
    keepRounds: 0,
    chunkMin: -1,
    min: { ratio: 5, limit: 'x', isCap: 'yes' },
    stop: { ratio: Number.NaN, limit: -3 },
  })
  // 0 不是正整数：回落默认值，而不是夹到 1。
  assert.equal(config.keepRounds, DEFAULT_LIVE_COMPACT.keepRounds)
  assert.equal(config.chunkMin, DEFAULT_LIVE_COMPACT.chunkMin)
  assert.deepEqual(config.min, { ...DEFAULT_LIVE_COMPACT.min })
  // ratio=NaN 非法回落默认；limit=-3 是「负数 = 停用」，归一成 -1 哨兵。
  assert.deepEqual(config.stop, {
    ratio: DEFAULT_LIVE_COMPACT.stop.ratio,
    limit: -1,
    isCap: DEFAULT_LIVE_COMPACT.stop.isCap,
  })
})

test('normalizeLiveCompactConfig 的线字段部分非法时逐字段处理', () => {
  const config = normalizeLiveCompactConfig({
    pointer: { ratio: 0.5, limit: -1, isCap: false },
  })
  // limit=-1 不是非法值，是停用哨兵：原样保留；isCap 的值也保留（停用期间不用）。
  assert.deepEqual(config.pointer, { ratio: 0.5, limit: -1, isCap: false })
})

test('normalizeLiveCompactConfig 把 null 与负数归一成 -1 停用哨兵', () => {
  const config = normalizeLiveCompactConfig({
    min: { ratio: null, limit: null, isCap: true },
    stop: { ratio: -0.5, limit: -100 },
  })
  assert.deepEqual(config.min, { ratio: -1, limit: -1, isCap: true })
  assert.deepEqual(config.stop, { ratio: -1, limit: -1, isCap: DEFAULT_LIVE_COMPACT.stop.isCap })
})

test('normalizeLiveCompactConfig 停用线整体停用：双 -1 的线解析为 null', () => {
  const config = normalizeLiveCompactConfig({
    pointer: { ratio: -1, limit: -1, isCap: false },
  })
  assert.equal(resolveLineThreshold(config.pointer, 131072), null)
  assert.equal(resolveLineThreshold(config.pointer, null), null)
})

test('normalizeLiveCompactConfig 的 chunkMax 数量不会小于 chunkMin', () => {
  const config = normalizeLiveCompactConfig({ chunkMin: 5000, chunkMax: { ratio: 0.1, limit: 100 } })
  assert.equal(config.chunkMax.limit, 5000)
  assert.equal(config.chunkMax.ratio, 0.1)
  // 数量停用时不做钳制：-1 保持停用，不会被 chunkMin 顶起来。
  const off = normalizeLiveCompactConfig({ chunkMin: 5000, chunkMax: { ratio: 0.1, limit: -1 } })
  assert.equal(off.chunkMax.limit, -1)
})

test('normalizeLiveCompactConfig 默认关闭，只有显式 true 才开启', () => {
  assert.equal(normalizeLiveCompactConfig({}).enabled, false)
  assert.equal(normalizeLiveCompactConfig({ enabled: true }).enabled, true)
  assert.equal(normalizeLiveCompactConfig({ enabled: 'yes' }).enabled, false)
  assert.equal(normalizeLiveCompactConfig({ enabled: false }).enabled, false)
})

// ── 阈值线合成 ─────────────────────────────────────────────────────────────

test('resolveLineThreshold 上限取小、下限取大', () => {
  const cap = { ratio: 0.25, limit: 32000, isCap: true }
  const floor = { ratio: 0.15, limit: 20000, isCap: false }
  // 128K 窗口：25% = 32768，与 32000 取小 → 32000。
  assert.equal(resolveLineThreshold(cap, 131072), 32000)
  // 1M 窗口：15% = 150000，与 20000 取大 → 150000。
  assert.equal(resolveLineThreshold(floor, 1000000), 150000)
})

test('resolveLineThreshold 窗口不可知时退回纯数量', () => {
  const line = { ratio: 0.25, limit: 32000, isCap: true }
  assert.equal(resolveLineThreshold(line, null), 32000)
  assert.equal(resolveLineThreshold(line, undefined), 32000)
  assert.equal(resolveLineThreshold(line, 0), 32000)
})

test('resolveLineThreshold 单项为 0 时只用另一项，双零停用', () => {
  assert.equal(resolveLineThreshold({ ratio: 0.2, limit: 0 }, 100000), 20000)
  assert.equal(resolveLineThreshold({ ratio: 0, limit: 5000 }, 100000), 5000)
  assert.equal(resolveLineThreshold({ ratio: 0, limit: 0 }, 100000), null)
  assert.equal(resolveLineThreshold(undefined, 100000), null)
})

test('resolveLineThreshold 停用哨兵 -1 与 0 等价，双停用整行不出阈值', () => {
  // 只剩比例：-1 的数量不影响。
  assert.equal(resolveLineThreshold({ ratio: 0.2, limit: -1 }, 100000), 20000)
  // 只剩数量：-1 的比例不影响，窗口不可知也一样。
  assert.equal(resolveLineThreshold({ ratio: -1, limit: 5000 }, 100000), 5000)
  assert.equal(resolveLineThreshold({ ratio: -1, limit: 5000 }, null), 5000)
  // 两项都停用：这条线不参与计算。
  assert.equal(resolveLineThreshold({ ratio: -1, limit: -1 }, 100000), null)
  assert.equal(resolveLineThreshold({ ratio: -1, limit: -1, isCap: false }, null), null)
})

test('resolveLineThreshold 默认停切线随窗口缩放', () => {
  // 65 万的上限在大窗口上不再架空：1M 窗口时 70% = 700000，与 650000 取小。
  assert.equal(resolveLineThreshold(DEFAULT_LIVE_COMPACT.stop, 1000000), 650000)
  // 200K 窗口：70% = 140000，比 65 万小，取小生效。
  assert.equal(resolveLineThreshold(DEFAULT_LIVE_COMPACT.stop, 200000), 140000)
})

// ── 边界判定 ───────────────────────────────────────────────────────────────

test('isHostInjectedSource 认得宿主簿记的 kind 与 form', () => {
  assert.equal(isHostInjectedSource({ kind: 'time-context' }), true)
  assert.equal(isHostInjectedSource({ kind: 'anything', form: 'notice' }), true)
  assert.equal(isHostInjectedSource({ kind: 'anything', form: 'snapshot' }), true)
  assert.equal(isHostInjectedSource({ kind: 'user' }), false)
  assert.equal(isHostInjectedSource(undefined), false)
})

test('isMeowCheckpointSource 只认喵切卡片', () => {
  assert.equal(isMeowCheckpointSource({ kind: 'meow-checkpoint' }), true)
  assert.equal(isMeowCheckpointSource({ kind: 'compact-checkpoint' }), false)
  assert.equal(isMeowCheckpointSource(null), false)
})

test('isToolFailure 只认结构信号', () => {
  assert.equal(isToolFailure('done [exit code: 0]', {}), false)
  assert.equal(isToolFailure('boom [exit code: 1]', {}), true)
  assert.equal(isToolFailure('plain text', { isError: true }), true)
  assert.equal(isToolFailure('看起来像失败但其实没有标记', {}), false)
})

// ── buildItems ─────────────────────────────────────────────────────────────

test('buildItems 分类用户边界、宿主注入与喵切卡片', () => {
  const session = makeSession([
    userMsg('你好喵'),
    userMsg('时间上下文', { kind: 'time-context' }),
    userMsg('旧卡片', { kind: 'meow-checkpoint' }),
    assistantText('收到'),
  ])
  const items = buildItems(session, estimate)
  assert.equal(items[0].isGenuineUserBoundary, true)
  assert.equal(items[1].isGenuineUserBoundary, false)
  assert.equal(items[1].pluginNotice, true)
  assert.equal(items[2].checkpoint, true)
  assert.equal(items[2].isGenuineUserBoundary, false)
  assert.equal(items[3].type, 'assistant')
  assert.equal(items[3].isGenuineUserBoundary, false)
})

// ── 工具轮与配对 ───────────────────────────────────────────────────────────

test('findToolRounds 找出完整轮，损坏日志提前收尾', () => {
  const items = buildItems(makeSession([
    ...round('a', 'ok'),
    ...round('b', 'ok'),
  ]), estimate)
  const rounds = findToolRounds(items)
  assert.equal(rounds.length, 2)
  assert.deepEqual(rounds[0], { start: 0, end: 1 })
  assert.deepEqual(rounds[1], { start: 2, end: 3 })

  // 无 call 可答的结果：到此为止。
  const broken = buildItems(makeSession([toolResult('ghost', 'ok'), ...round('a', 'ok')]), estimate)
  assert.deepEqual(findToolRounds(broken), [])
})

test('spanBalanced 检查区间内的调用配对', () => {
  const items = buildItems(makeSession([
    ...round('a', 'ok'),
    assistantText('收尾'),
  ]), estimate)
  assert.equal(spanBalanced(items, 0, 1), true)
  assert.equal(spanBalanced(items, 0, 2), true)
  // 区间内只看得到结果、看不到调用：区间内不平衡（宿主的整面判定才认这种切法）。
  assert.equal(spanBalanced(items, 1, 1), false)
  assert.equal(spanBalanced(items, 0, 0), false) // 调用没有结果
})

// ── selectCut ──────────────────────────────────────────────────────────────

test('selectCut 低于启动线不切', () => {
  const items = buildItems(makeSession([userMsg('任务'), ...round('a', 'ok')]), estimate)
  assert.equal(selectCut(items, { ...BASE_CONFIG, totalTokens: 100 }), null)
})

test('selectCut 超过停切线不切，交给官方大压缩', () => {
  const items = buildItems(makeSession([userMsg('任务'), ...round('a', 'ok')]), estimate)
  assert.equal(selectCut(items, { ...BASE_CONFIG, totalTokens: 700000 }), null)
})

test('selectCut 主切从用户消息之后开始，且保留最近 keepRounds 轮', () => {
  const session = makeSession([
    userMsg('任务开始'),
    ...round('old-1', 'x'.repeat(100), { tokens: 1000 }),
    ...round('old-2', 'y'.repeat(100), { tokens: 1000 }),
    ...round('recent-1', 'r1'),
    ...round('recent-2', 'r2'),
    ...round('recent-3', 'r3'),
  ])
  const items = buildItems(session, estimate)
  const cut = selectCut(items, BASE_CONFIG)
  assert.ok(cut)
  assert.equal(cut.pointerOnly, false)
  // 下标：0=用户；1..4=两个老轮；5..10=最近三轮。
  // 新设计：用户卡片保留（下标 0 在切区间外），切点从用户消息之后开始
  // （下标 1），终点在最近 3 轮之前（下标 4）。
  assert.equal(cut.start, 1)
  assert.equal(cut.end, 4)
  assert.equal(items[0].isGenuineUserBoundary, true)
  assert.ok(cut.start > 0, '切点必须在用户卡片之后')
})

test('selectCut 老区间不足 chunkMin 时不切', () => {
  const session = makeSession([
    userMsg('任务'),
    ...round('old-1', 'tiny'),
    ...round('recent-1', 'r1'),
    ...round('recent-2', 'r2'),
    ...round('recent-3', 'r3'),
  ])
  const items = buildItems(session, estimate)
  assert.equal(selectCut(items, BASE_CONFIG), null)
})

test('selectCut 不穿过更新的喵切卡片', () => {
  const session = makeSession([
    userMsg('任务'),
    ...round('old-1', 'x'.repeat(100)),
    ...round('old-2', 'y'.repeat(100)),
    userMsg('旧卡片', { kind: 'meow-checkpoint' }),
    ...round('recent-1', 'r1'),
    ...round('recent-2', 'r2'),
    ...round('recent-3', 'r3'),
  ])
  const items = buildItems(session, estimate)
  // 卡片之后的老区间只有一轮 old 级别的内容也不够 chunkMin 之外的量，
  // 关键断言：即使量够，切点也不能落在卡片左边。
  const cut = selectCut(items, { ...BASE_CONFIG, chunkMin: 10 })
  if (cut) assert.ok(cut.start >= 5, '切点不能穿过卡片')
})

test('selectCut 指针兜底：最近轮里的超大成功结果整轮成刀', () => {
  const big = 'z'.repeat(100)
  const session = makeSession([
    userMsg('任务'),
    ...round('tiny', 'small'),
    ...round('recent-1', 'r1'),
    ...round('recent-2', 'r2'),
    ...round('recent-3', big, { tokens: 40000 }),
  ])
  const items = buildItems(session, estimate)
  const cut = selectCut(items, BASE_CONFIG)
  assert.ok(cut)
  assert.equal(cut.pointerOnly, true)
  // 整轮覆盖：最近一轮的调用与结果两个节点。
  assert.equal(cut.end, items.length - 1)
})

test('selectCut 指针兜底不碰失败结果', () => {
  const big = 'boom [exit code: 1]'
  const session = makeSession([
    userMsg('任务'),
    ...round('tiny', 'small'),
    ...round('recent-1', 'r1'),
    ...round('recent-2', 'r2'),
    ...round('recent-3', big, { tokens: 40000, isError: true }),
  ])
  const items = buildItems(session, estimate)
  assert.equal(selectCut(items, BASE_CONFIG), null)
})

// ── buildCard ──────────────────────────────────────────────────────────────

test('buildCard 短结果整段保留', () => {
  const items = buildItems(makeSession([
    userMsg('任务'),
    ...round('a', '第一行\n第二行'),
  ]), estimate)
  const card = buildCard(items, 1, 2, { pointerTokens: 32000 })
  assert.equal(card.ok, true)
  assert.ok(card.text.includes('第一行'))
  assert.ok(card.text.includes('第二行'))
  assert.ok(!card.text.includes('已省略'))
  assert.ok(card.text.includes('read "/tmp/a.txt"'))
})

test('buildCard 长成功结果留尾部摘录', () => {
  const body = Array.from({ length: 30 }, (_v, index) => `行${index}`).join('\n')
  const items = buildItems(makeSession([
    userMsg('任务'),
    ...round('a', body),
  ]), estimate)
  const card = buildCard(items, 1, 2, { pointerTokens: 32000 })
  assert.equal(card.ok, true)
  assert.ok(card.text.includes('…（正文已省略）'))
  assert.ok(card.text.includes('行29'))
  assert.ok(!card.text.includes('行0\n'))
})

test('buildCard 失败结果保留诊断', () => {
  const body = 'Traceback...\n[exit code: 1]'
  const items = buildItems(makeSession([
    userMsg('任务'),
    ...round('a', body, { isError: true }),
  ]), estimate)
  const card = buildCard(items, 1, 2, { pointerTokens: 32000 })
  assert.equal(card.ok, true)
  assert.ok(card.text.includes('[error]'))
  assert.ok(card.text.includes('Traceback...'))
})

test('buildCard 失败诊断过大时否决这一刀', () => {
  const body = 'x'.repeat(5000)
  const items = buildItems(makeSession([
    userMsg('任务'),
    ...round('a', body, { isError: true }),
  ]), estimate)
  const card = buildCard(items, 1, 2, { pointerTokens: 32000 })
  assert.equal(card.ok, false)
  assert.equal(card.reason, 'failure-diagnostics-too-large')
})

test('buildCard 指针刀里超大结果只留一行指针', () => {
  const body = 'z'.repeat(200)
  const items = buildItems(makeSession([
    userMsg('任务'),
    ...round('a', body, { tokens: 40000 }),
  ]), estimate)
  const card = buildCard(items, 1, 2, { pointerTokens: 32000, pointerOnly: true })
  assert.equal(card.ok, true)
  assert.ok(card.text.includes('只留指针'))
  assert.ok(!card.text.includes('zzzz'))
})

test('buildCard 空区间否决', () => {
  const items = buildItems(makeSession([
    userMsg('任务'),
    assistantText(''),
  ]), estimate)
  const card = buildCard(items, 1, 1, { pointerTokens: 32000 })
  assert.equal(card.ok, false)
  assert.equal(card.reason, 'nothing-to-summarize')
})

test('buildCard 保住宿主注入通知的原文', () => {
  const items = buildItems(makeSession([
    userMsg('任务'),
    userMsg('过程纪律通知', { kind: 'plugin', plugin: 'progress-rules', form: 'notice', summary: 's' }),
    ...round('a', 'ok'),
  ]), estimate)
  const card = buildCard(items, 1, 3, { pointerTokens: 32000 })
  assert.equal(card.ok, true)
  assert.ok(card.text.includes('宿主注入'))
  assert.ok(card.text.includes('过程纪律通知'))
})
