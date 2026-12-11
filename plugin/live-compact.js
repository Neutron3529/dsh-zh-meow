/**
 * 喵切（zh-meow live compact）插件本体。
 *
 * 继承宿主的 `BasicCompactionEngine`：官方大压缩（pressure / overflow /
 * 手动 /compact）全部原样保留，本插件只加一件事——每轮结束后在本机
 * 做一次「小切」：把老区间里能安全收短的长工具输出换成一张摘录卡，
 * 不调模型、不落盘备份。切法与阈值见 `./live-compact-core.js`。
 *
 * 接线方式：preset 的 compaction 隔离组里，本条目替换 `compaction-basic`
 * 的位置（`@local/dsh-zh-meow/live-compact`）。配置从 `meowTeam` 服务的
 * `liveCompact` 快照读取（设置 → 喵体中文 → 上下文压缩），读不到就用
 * 默认值。
 *
 * 失败哲学：小切是尽力而为的优化。任何一步异常都只警告一次并跳过本轮，
 * 绝不影响官方压缩与正常对话；大压缩路径完全交给继承来的基类。
 *
 * @module zh-meow/live-compact
 */

import { randomUUID } from 'node:crypto'

import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import { toolPairingBalancedBefore, toolPairingBalancedAfter } from '@deepseek-ai/dsh-compaction'

import {
  MEOW_CHECKPOINT_KIND,
  buildCard,
  buildItems,
  messageOfEvent,
  normalizeLiveCompactConfig,
  resolveLineThreshold,
  selectCut,
} from './live-compact-core.js'
import { summarizeWithModel } from './live-compact-summarize.js'

/** 等待轮末维护的上限（毫秒）：超时不阻塞下一步，维护继续在后台跑。 */
const MAINTENANCE_WAIT_MS = 10000

/**
 * turn/end 事件是否代表「一轮正常收尾」。
 *
 * 只认 completed 与 max-tokens 两类；取消、报错收尾的轮不触发小切。
 * @param event - turn/end 事件。
 * @returns true 表示这一轮结束状态适合做维护。
 */
function isCuttableTurnEnd(event) {
  const reason = event?.data?.reason
  return reason?.kind === 'completed'
    || reason?.kind === 'max-tokens'
    || (reason?.kind === 'other' && reason.label === 'max-tokens')
}

/**
 * 找出日志里最后一个「可切」的 turn/end 事件。
 * @param events - snapshotEvents() 的全量日志事件。
 * @returns 最后一个可切 turn/end 事件，或 null。
 */
function latestCompletedTurnEnd(events) {
  let found = null
  for (const event of events || []) {
    if (event?.type === 'turn/end' && isCuttableTurnEnd(event)) found = event
  }
  return found
}

/**
 * 带喵切能力的压缩引擎。
 *
 * 构造参数与 `BasicCompactionEngine` 兼容（preset 配置块可以直接调官方
 * 大压缩参数）；小切参数不走构造配置，而是每次维护时从 `meowTeam` 服务
 * 现取，设置页保存后下一轮生效。
 */
export default class MeowLiveCompact extends BasicCompactionEngine {
  constructor(ctx, config = {}) {
    super(ctx, config)
    /** @type {WeakMap<object, { lastDoneSeq: number, running: boolean, promise: Promise<void> | null }>} */
    this.maintenanceStates = new WeakMap()
    this.warned = false
    this._registerTurnMaintenance()
  }

  /**
   * 从 `meowTeam` 服务读小切配置快照；服务缺失或异常时回落默认值。
   * @returns normalizeLiveCompactConfig 的产物。
   */
  _readSettings() {
    let raw
    try {
      const team = typeof this.ctx.get === 'function' ? this.ctx.get('meowTeam') : this.ctx.meowTeam
      raw = team?.liveCompact?.()
    } catch {
      raw = undefined
    }
    return normalizeLiveCompactConfig(raw)
  }

  /**
   * 注册轮末维护钩子：
   *   - `agent/status` 进入 idle 时安排一次后台维护（按 turn/end 去重）；
   *   - `agent/pre-step` 前置等待进行中的维护，避免切片与下一次请求交错。
   */
  _registerTurnMaintenance() {
    const { ctx } = this
    ctx.on('agent/status', ({ agent, status }) => {
      if (status !== 'idle') return
      this._scheduleTurnMaintenance(agent)
    })
    ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      await this._waitForMaintenance(agent, signal)
      return typeof next === 'function' ? next() : undefined
    }, { prepend: true })
  }

  /**
   * 取（或建）一个会话的维护状态。
   * @param session - 目标会话。
   * @returns 状态对象。
   */
  _stateFor(session) {
    let state = this.maintenanceStates.get(session)
    if (!state) {
      state = { lastDoneSeq: -1, running: false, promise: null }
      this.maintenanceStates.set(session, state)
    }
    return state
  }

  /**
   * idle 时安排一次后台小切。同一轮收尾只处理一次；维护在宏任务里跑，
   * 不阻塞状态通知本身。
   * @param agent - 进入 idle 的 agent。
   */
  _scheduleTurnMaintenance(agent) {
    const session = agent?.session
    if (!session) return
    const state = this._stateFor(session)
    if (state.running) return
    let completed = null
    try {
      completed = latestCompletedTurnEnd(session.snapshotEvents())
    } catch {
      return
    }
    if (!completed) return
    const seq = Number.isSafeInteger(completed.seq) ? completed.seq : -1
    if (seq >= 0 && seq <= state.lastDoneSeq) return
    state.running = true
    if (seq >= 0) state.lastDoneSeq = seq
    state.promise = new Promise((resolve) => {
      setImmediate(async () => {
        try {
          await this._runTurnMaintenance(agent)
        } catch (error) {
          this._warn(`轮末小切失败：${error instanceof Error ? error.message : String(error)}`)
        } finally {
          state.running = false
          state.promise = null
          resolve()
        }
      })
    })
  }

  /**
   * 等待进行中的维护结束，供 `agent/pre-step` 使用。
   *
   * 有信号或超过上限时不再等：小切是优化，不值得让请求无限期排队。
   * @param agent - 即将发起请求的 agent。
   * @param signal - 请求的取消信号。
   */
  async _waitForMaintenance(agent, signal) {
    const state = this._stateFor(agent?.session)
    const pending = state.promise
    if (!pending) return
    const timeout = new Promise((resolve) => {
      const timer = setTimeout(resolve, MAINTENANCE_WAIT_MS)
      timer.unref?.()
    })
    const waiters = [pending, timeout]
    if (signal) {
      waiters.push(new Promise((resolve) => {
        if (signal.aborted) resolve()
        else signal.addEventListener('abort', () => resolve(), { once: true })
      }))
    }
    await Promise.race(waiters)
  }

  /**
   * 解析当前会话所路由模型的上下文窗口。
   *
   * 先看最后一次请求头里的 provider/model，再退回 agent 的选项；两者都
   * 拿不到或解析失败时返回 null——四条线会退回纯数量模式。
   * @param agent - 目标 agent。
   * @returns 上下文窗口 token 数，或 null。
   */
  async _resolveContextWindow(agent) {
    try {
      const headerConfig = agent?.session?.requestHeader?.()?.config
      const fromHeader = headerConfig?.provider && headerConfig?.model
        ? { provider: headerConfig.provider, model: headerConfig.model }
        : null
      const fromOptions = agent?.options?.provider && agent?.options?.model
        ? { provider: agent.options.provider, model: agent.options.model }
        : null
      const target = fromHeader ?? fromOptions
      if (!target) return null
      const info = await this.ctx.llm.resolveModelInfo(target.provider, target.model)
      const window = info?.context?.contextWindow
      return Number.isSafeInteger(window) && window > 0 ? window : null
    } catch {
      return null
    }
  }

  /** 只警告一次的诊断出口。 */
  _warn(message) {
    if (this.warned) return
    this.warned = true
    try {
      this.ctx.logger?.warn?.(`zh-meow-live-compact: ${message}`)
    } catch {
      // logger 不可用就沉默；小切本来就该无声失败。
    }
  }

  /**
   * 一次完整的轮末小切：测量 → 选刀 → 复核 → 建卡 → 落地 → flush。
   *
   * 任何前置条件不满足都安静返回；只有真正切了一刀才写日志。
   * @param agent - idle 的 agent。
   */
  async _runTurnMaintenance(agent) {
    const session = agent?.session
    if (!session) return
    const settings = this._readSettings()
    if (!settings.enabled) return

    const measurement = this.ctx.tokenMeter.measure(session)
    const total = measurement?.totalTokens
    if (!Number.isFinite(total)) return

    // 四条线都是「比例 + 数量 + 上限/下限」；先解析当前模型的上下文窗口，
    // 再把每条线折成有效 token 阈值。窗口不可知时退回纯数量。
    const contextWindow = await this._resolveContextWindow(agent)
    const minTokens = resolveLineThreshold(settings.min, contextWindow) ?? 0
    const stopLine = resolveLineThreshold(settings.stop, contextWindow)
    const chunkMax = resolveLineThreshold(settings.chunkMax, contextWindow) ?? Number.MAX_SAFE_INTEGER
    const pointerTokens = resolveLineThreshold(settings.pointer, contextWindow) ?? Number.MAX_SAFE_INTEGER
    if (total < minTokens) return
    // 超过停切线就交给官方大压缩，小切不掺和。停切线停用（null）时不设上限。
    if (stopLine !== null && total > stopLine) return

    const started = Date.now()
    const items = buildItems(session, (message) => this.ctx.tokenMeter.estimateMessage(message))
    const cut = selectCut(items, {
      totalTokens: total,
      keepRounds: settings.keepRounds,
      chunkMin: settings.chunkMin,
      chunkMax,
      pointerTokens,
    })
    if (!cut) return

    // ── 复核：选中的区间必须还原样躺在 surface 上 ─────────────────────────
    const nodes = session.surface?.nodes
    if (!Array.isArray(nodes)) return
    const first = items[cut.start]?.seq
    const last = items[cut.end]?.seq
    const posStart = nodes.indexOf(first)
    const posEnd = nodes.indexOf(last)
    if (posStart < 0 || posEnd < posStart) return
    const selected = nodes.slice(posStart, posEnd + 1)
    if (selected.length !== cut.end - cut.start + 1) return
    for (let offset = 0; offset < selected.length; offset += 1) {
      if (selected[offset] !== items[cut.start + offset]?.seq) return
    }

    // ── 复核：边界与工具配对（用宿主的配对平衡判定）──────────────────────
    try {
      if (!toolPairingBalancedBefore(session, selected[0])) return
      if (!toolPairingBalancedAfter(session, selected[selected.length - 1])) return
    } catch {
      return
    }

    // ── 建卡：按 summarizeMode 选模型摘要或规则摘录 ────────────────────────
    // 模型模式：调 LLM 区分「增加需求」与「思维反馈」，失败回退规则摘录。
    // 规则模式：纯本机 buildCard，零成本。
    let cardText = ''
    let preservedNeeds = []
    if (settings.summarizeMode === 'model') {
      const modelResult = await summarizeWithModel(
        this.ctx, items, cut.start, cut.end, agent,
      )
      if (modelResult.ok) {
        cardText = modelResult.summary
        preservedNeeds = modelResult.preserve
      }
    }
    if (cardText.trim().length === 0) {
      // 规则模式，或模型失败/无产出：回退纯规则摘录保底。
      const card = buildCard(items, cut.start, cut.end, {
        pointerTokens,
        pointerOnly: cut.pointerOnly === true,
      })
      if (!card.ok) return
      cardText = card.text
    }
    // 宿主在读取会话时校验 user/message 必须携带非空 id（见 dsh-session 的
    // assertMessageEventShape）：缺 id 的卡片会让整个会话校验失败、无法读取，
    // 对话直接「死掉」。官方 createUserMessage 也是发一个 UUID 当消息身份；
    // 这里直接用 node:crypto 生成，不必为它引入 dsh-llm 依赖。
    const checkpointMessage = Object.freeze({
      id: randomUUID(),
      role: 'user',
      content: Object.freeze([{ type: 'text', text: cardText }]),
      source: Object.freeze({ kind: MEOW_CHECKPOINT_KIND }),
    })
    const cardTokens = this.ctx.tokenMeter.estimateMessage(checkpointMessage)
    // 卡片必须比原文小，否则这一刀没有意义。
    if (!(cardTokens < cut.tokens)) return

    // ── 落地：shadow-price 协议，计量事件与替换同步相邻 ───────────────────
    let shadowedTokens = 0
    for (const seq of selected) {
      const message = messageOfEvent(session.eventAt(seq))
      if (message) shadowedTokens += this.ctx.tokenMeter.estimateMessage(message)
    }
    session.append('compaction/prune', {
      shadowedRange: { start: selected[0], end: selected[selected.length - 1] },
      shadowedSeqs: [...selected],
      shadowedTokenCount: shadowedTokens,
    })
    // 第一次 replace：用户卡片 → 「原文 + 新增需求」。主人确认允许直接编辑
    // 用户第一条内容——新增需求跟正常需求合在一起是安全的。没有需求时跳过，
    // 用户卡片保持原样。source.kind 保持 'user'，它仍是真实用户边界。
    const needsText = preservedNeeds
      .filter((n) => n && typeof n.text === 'string' && n.text.trim().length > 0)
      .map((n) => n.text.trim())
      .join('\n')
    if (needsText.length > 0 && cut.cutUserIndex >= 0 && cut.cutUserIndex < items.length) {
      const userItem = items[cut.cutUserIndex]
      const userSeq = userItem.seq
      const mergedText = `${userItem.text}\n\n[新增需求]\n${needsText}`
      session.append('user/message', Object.freeze({
        id: randomUUID(),
        role: 'user',
        content: Object.freeze([{ type: 'text', text: mergedText }]),
        source: Object.freeze({ kind: 'user' }),
      }), {
        surfaceOp: { op: 'replace', startSeq: userSeq, endSeq: userSeq },
        sourceEventSeqs: [userSeq],
      })
    }

    // 第二次 replace：切区间 → 压缩卡片。用户卡片已在第一次 replace 里处理，
    // 不在切区间内，两次 replace 的 seq 互不重叠。
    session.append('user/message', checkpointMessage, {
      surfaceOp: { op: 'replace', startSeq: selected[0], endSeq: selected[selected.length - 1] },
      sourceEventSeqs: [...selected],
    })

    const elapsed = Date.now() - started
    try {
      this.ctx.logger?.info?.(
        `zh-meow spine cut: shadowed ${selected.length} surface nodes `
        + `(seqs ${selected[0]}-${selected[selected.length - 1]}, ~${cut.tokens} tokens) `
        + `-> card ~${cardTokens} tokens in ${elapsed}ms`,
      )
    } catch {
      // 日志失败不影响已落地的切片。
    }
    try {
      await this.ctx.sessions.flush(session)
    } catch (error) {
      this._warn(`切片落地后 flush 失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
}