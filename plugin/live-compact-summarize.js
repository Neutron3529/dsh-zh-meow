/**
 * 喵切模型摘要：调 LLM 决定切区间内保留哪些内容。
 *
 * 与 `./live-compact-core.js` 的纯规则摘录（buildCard）相对：这里把切区间
 * 的原文交给模型，让它区分用户消息是「增加需求」还是「思维反馈」，输出结构化
 * 结果。模型失败时调用方回退到 buildCard。
 *
 * 本模块依赖宿主 LLM 服务（ctx.llm），只在宿主环境运行，不进纯逻辑单测。
 *
 * @module zh-meow/live-compact-summarize
 */

/**
 * 模型摘要指令。要求模型输出严格 JSON：preserve（要保留的「增加需求」用户
 * 消息）+ summary（思维反馈与模型思考的压缩摘要）。
 */
export const MEOW_COMPACT_INSTRUCTION = [
  '你是一个对话压缩助手。下面是一段需要压缩的对话，从一条用户消息开始，',
  '包含 agent 的工作（工具调用、结果、思考）。',
  '',
  '你的任务：',
  '',
  '1. 逐条分析片段里的用户消息，判断每条属于哪一类：',
  '   - 「增加需求」：用户提出新任务、新要求、新约束、修改意见——这些会被提取出来，',
  '     合并到用户的第一条消息后面（作为「[新增需求]」段落），让后续模型能看到完整需求。',
  '   - 「思维反馈」：用户对模型工作的评价、确认、鼓励、简单回应（如「好的」「继续」',
  '     「不错」「没问题」）——这些压缩进摘要即可。',
  '2. 压缩 agent 的工作内容，保留关键决策、重要结果、下一步计划。',
  '3. 附件保护：如果用户消息提到上传了附件（图片/文件/视频），在摘要里保留附件的',
  '   存在和大致内容描述，绝不能让「我传了附件」这类语义丢失。',
  '4. 不要编造片段里没有的内容。',
  '',
  '输出严格的 JSON，不要任何其他文字、不要用 markdown 代码块包裹：',
  '{',
  '  "preserve": [',
  '    { "seq": 用户消息的seq数字, "text": "该用户消息的完整原文" }',
  '  ],',
  '  "summary": "压缩摘要：包含思维反馈的要点、agent 工作的关键信息、附件描述"',
  '}',
  '',
  '如果没有需要保留的「增加需求」，preserve 为空数组。',
  '',
  '需要压缩的对话片段：',
].join('\n')

/**
 * 把切区间的 items 转成模型可读的纯文本。每条消息标 seq 和类型，工具结果
 * 截断到合理长度（模型摘要不需要全文）。
 * @param items - buildItems 的产物。
 * @param start - 起点下标（含）。
 * @param end - 终点下标（含）。
 * @returns 拼接后的文本。
 */
export function buildContentText(items, start, end) {
  if (!Array.isArray(items) || start < 0 || end < start || end >= items.length) return ''
  const lines = []
  for (let index = start; index <= end; index += 1) {
    const item = items[index]
    if (item.type === 'user') {
      const who = item.isGenuineUserBoundary ? '用户' : '宿主注入'
      lines.push(`[${who} seq=${item.seq}] ${item.text}`)
    } else if (item.type === 'assistant' || item.type === 'tool-call') {
      if (item.text.trim().length > 0) {
        lines.push(`[助手 seq=${item.seq}] ${item.text}`)
      }
    } else if (item.type === 'tool-result') {
      const body = item.text.length > 3000 ? `${item.text.slice(0, 3000)}…（截断）` : item.text
      lines.push(`[工具结果 seq=${item.seq}${item.isError ? ' error' : ''}] ${body}`)
    }
  }
  return lines.join('\n')
}

/**
 * 解析模型输出的 JSON。容忍模型偶尔包裹的代码块或前后多余文字，提取第一个
 * 完整 JSON 对象。
 * @param text - 模型输出的原始文本。
 * @returns { preserve: Array<{seq, text}>, summary: string } 或 null（解析失败）。
 */
export function parseModelOutput(text) {
  const raw = String(text ?? '').trim()
  if (raw.length === 0) return null
  // 先直接试解析。
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    // 尝试提取第一个 { ... } 块（容忍 markdown 代码块或前后文字）。
    const match = /\{[\s\S]*\}/.exec(raw)
    if (!match) return null
    try {
      parsed = JSON.parse(match[0])
    } catch {
      return null
    }
  }
  if (!parsed || typeof parsed !== 'object') return null
  const preserve = Array.isArray(parsed.preserve)
    ? parsed.preserve
      .filter((entry) => entry && typeof entry === 'object'
        && Number.isSafeInteger(entry.seq)
        && typeof entry.text === 'string')
      .map((entry) => ({ seq: entry.seq, text: entry.text }))
    : []
  const summary = typeof parsed.summary === 'string' ? parsed.summary : ''
  if (summary.trim().length === 0 && preserve.length === 0) return null
  return { preserve, summary }
}

/**
 * 调 LLM 做模型摘要。用当前会话的路由（agent.options），发送切区间内容 +
 * 指令，解析模型输出的 JSON。
 * @param ctx - 宿主 context（提供 ctx.llm）。
 * @param items - buildItems 的产物。
 * @param start - 切区间起点下标（含）。
 * @param end - 切区间终点下标（含）。
 * @param agent - 目标 agent（提供路由与 session id）。
 * @param signal - 取消信号。
 * @returns { ok: true, preserve, summary } 或 { ok: false, reason }。
 */
export async function summarizeWithModel(ctx, items, start, end, agent, signal) {
  const contentText = buildContentText(items, start, end)
  if (contentText.trim().length === 0) return { ok: false, reason: 'empty-content' }

  const provider = agent?.options?.provider
  const model = agent?.options?.model
  if (!provider || !model) return { ok: false, reason: 'no-route' }

  const messages = [
    {
      role: 'user',
      content: [{ type: 'text', text: `${MEOW_COMPACT_INSTRUCTION}\n\n${contentText}` }],
    },
  ]

  let rawText = ''
  try {
    const stream = ctx.llm.stream({
      provider,
      model,
      messages,
      sessionId: agent.session?.id,
      purpose: 'compaction',
      ...(signal === undefined ? {} : { signal }),
    })
    for await (const chunk of stream) {
      // DSH 流式 chunk：text-delta 携带增量文本（chunk.text）。模型摘要只要
      // 文本输出（JSON），reasoning / tool-call delta 直接忽略。
      if (chunk && chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        rawText += chunk.text
      }
    }
  } catch (error) {
    return { ok: false, reason: `llm-error: ${error instanceof Error ? error.message : String(error)}` }
  }

  const parsed = parseModelOutput(rawText)
  if (!parsed) return { ok: false, reason: 'parse-failed' }
  return { ok: true, ...parsed }
}