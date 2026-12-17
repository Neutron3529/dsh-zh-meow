/**
 * 喵树（/ToT）插件契约与文档同步的静态断言。
 *
 * 手写客户端 bundle 与依赖 DSH 运行时的 Host 插件无法在纯 Node 里真正加载，
 * 这里锁定命令/工具名、配置字段、客户端桥接、顶层挂载与文档关键约定。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8')

const pkg = JSON.parse(read('package.json'))
const patch = read('cordis.patch.yml')
const host = read('plugin', 'tot.js')
const core = read('plugin', 'tot-core.js')
const config = read('plugin', 'team-config.js')
const client = read('client', 'index.js')
const localizer = read('plugin', 'index.js')
const docs = read('docs', 'ToT.md')

test('package.json 暴露喵树插件并声明客户端依赖', () => {
  assert.equal(pkg.exports['./tot'], './plugin/tot.js')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-api-remotes'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-input-trigger'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'))
})

test('cordis.patch.yml 顶层挂载喵树宿主行，且位于五个 preset 之前', () => {
  assert.match(patch, /id: zh-meow-tot\n\s+name: '@local\/dsh-zh-meow\/tot'/)
  const totAt = patch.indexOf('id: zh-meow-tot')
  const firstPresetAt = patch.indexOf('preset-zh-meow\n')
  assert.ok(totAt > 0 && firstPresetAt > 0)
  assert.ok(totAt < firstPresetAt, '顶层喵树行必须放在 preset 之前，避免影响 preset 文本切片测试')
})

test('team-config 声明全部 tot 字段（volatile）并提供只读 getter', () => {
  const fields = [
    'max_exploration_depth',
    'max_directions_per_score',
    'max_subagents_total',
    'max_duration',
    'max_tokens',
    'max_cost',
    'direction_order',
    'min_score_threshold',
    'concurrency',
    'per_subagent_timeout',
    'allow_ai_stop_suggestion',
    'stop_on_success',
    'max_score_rounds',
    'max_prior_failure_chars',
  ]
  for (const field of fields) {
    assert.ok(config.includes(`${field}:`), `team-config 缺少 ${field}`)
  }
  assert.match(config, /tot: TotConfig\.default\(\{ \.\.\.DEFAULT_TOT_CONFIG \}\)\.volatile\(\)/)
  assert.match(config, /import \{ DEFAULT_TOT_CONFIG, normalizeTotConfig \} from '\.\/tot-core\.js'/)
  assert.match(config, /tot\(\) \{\n\s+return normalizeTotConfig\(this\.config\.tot\.get\(\)\)\n\s+\}/)
  assert.match(config, /direction_order: z\.union\(\['score_desc', 'score_asc'\]\)\.default\(DEFAULT_TOT_CONFIG\.direction_order\)/)
})

test('Host 插件注册 /tot 命令与三个喵树工具', () => {
  assert.match(host, /export const name = 'zh-meow-tot'/)
  assert.match(host, /export const inject = \['tools', 'systemPrompt', 'subagents', 'agents'\]/)
  assert.match(host, /ctx\.inject\(\['commands'\],/)
  assert.match(host, /name: 'tot',\n\s+description: '喵树/)
  for (const tool of ['score_directions', 'return_to_exploration', 'request_subagent']) {
    assert.ok(host.includes(`name: '${tool}'`), `缺少工具 ${tool}`)
    assert.ok(localizer.includes(`'${tool}'`), `漏翻白名单缺少 ${tool}`)
  }
  // 命令与工具描述里要有中文说明；工具在独立 host 上执行，PTC 也可调用。
  assert.match(host, /host: 'independent'/)
  // 按 agent 作用域供给工具，而不是给所有 agent 全局暴露。
  assert.match(host, /new AgentToolRegistry\(\)/)
  assert.match(host, /ctx\.tools\.include\(toolRegistry\)/)
  // 探索层/执行层停用官方 subagent 工具，所有子 agent 由规划层启动。
  assert.match(host, /const TOT_DENIED_TOOLS = \['subagent', 'subagent_fork', 'subagent_codex', 'subagent_claude_code', 'workflow'\]/)
  assert.match(host, /tools\.restrict\(\{ deny: TOT_DENIED_TOOLS \}\)/)
})

test('子 agent 用 fork 继承父上下文/权限，delivery 为 caller，工具按角色配置', () => {
  assert.match(host, /provider: 'fork'/)
  assert.match(host, /delivery: 'caller'/)
  assert.match(host, /isMissingProvider\(error\)[\s\S]*?provider: 'spawn'/)
  assert.match(host, /toolRegistry\.set\(agent, isNestedExplorer\s+\?\s*\['score_directions', 'return_to_exploration'\]\s+:\s*\['return_to_exploration', 'request_subagent'\]\)/)
  // 第一方向与后续方向都含 return_to_exploration；工具列表不依赖控制注释。
  assert.match(host, /installControlNote\(agent, child\.controlNote\)/)
  // 子 agent 创建时挂上下文，早于初始 prompt 投递。
  assert.match(host, /ctx\.on\('agent\/created', \(\{ agent \}\) => \{/)
  assert.match(host, /agent\.inject\(createUserMessage\(/)
  assert.match(host, /agent\.ctx\.systemPrompt\.section\(\{/)
  assert.match(host, /agent\.ctx\.on\('agent\/pre-step', handler\)/)
})

test('return_to_exploration 终止当前子 agent；request_subagent 返回结构化限制错误', () => {
  assert.match(host, /child\.returned = result/)
  assert.match(host, /exec\.concludeTurn\(\)/)
  assert.match(host, /MAX_EXPLORATION_DEPTH/)
  assert.match(host, /MAX_SUBAGENTS/)
  assert.match(host, /reject\('BUDGET'/)
  assert.match(host, /MAX_EXPLORATION_DEPTH.*max_exploration_depth/)
  // 未调用 return_to_exploration 自然结束：记为 failure 并说明未按协议返回。
  assert.match(host, /未调用 return_to_exploration 即结束/)
  // 深度检查基于父探索层 depth + 1。
  assert.match(host, /const nextDepth = parentExplorer\.depth \+ 1/)
  assert.match(host, /if \(nextDepth > run\.config\.max_exploration_depth\)/)
})

test('score_directions 挂起派发：排序、停止判定、轮次工具移除与总结渲染', () => {
  assert.match(host, /handoff_summary: \{[\s\S]*?required: true/)
  assert.match(host, /normalizeDirections\(args\.directions\)/)
  assert.match(host, /planDirections\(directions, run\.config\)/)
  assert.match(host, /buildExecutorContext\(\{/)
  assert.match(host, /stopAfterResult\(/)
  assert.match(host, /renderRoundSummary\(/)
  assert.match(host, /toolRegistry\.set\(agent, node\.isRoot \? \[\] : \['return_to_exploration'\]\)/)
  assert.match(host, /appendPriorFailure\(activeRound\.priorState, priorText, run\.config\.max_prior_failure_chars\)/)
  assert.match(host, /checkRunLimits\(/)
  // 并行分支按波次派发。
  assert.match(host, /run\.config\.concurrency <= 1/)
  assert.match(host, /const waveSize = Math\.min\(run\.config\.concurrency, queue\.length - nextIndex\)/)
  // max_cost 不参与停止，只提示未计量。
  assert.match(core, /max_cost 未计量/)
  assert.ok(!core.includes("return 'max_cost'"))
})

test('配置快照只读：工具不接受配置入参，run 启动时读取一次', () => {
  assert.match(host, /const config = readConfig\(\)\n\s+const requestMessage/)
  assert.match(host, /config,/g)
  const scoreStart = host.indexOf('name: \'score_directions\'')
  const scoreParams = host.slice(scoreStart, host.indexOf('output: {', scoreStart))
  assert.ok(!scoreParams.includes('max_exploration_depth'))
  assert.ok(!scoreParams.includes('max_score_rounds'))
  assert.ok(!host.includes('configForms.set'))
  assert.ok(!host.includes('meowTeam.tot(') || host.includes('service.tot()'))
})

test('客户端 bundle 提供 /ToT slash 桥接与喵树设置分区', () => {
  assert.match(client, /function registerTotSlashSource\(ctx\)/)
  assert.match(client, /ctx\.inject\(\['inputTriggers'\]/)
  assert.match(client, /name: 'meow-tot'/)
  assert.match(client, /trigger: '\/'/)
  assert.match(client, /const TOKEN_RE = \/\^\\\/\(\?:ToT\|tot\|喵树\)\$\/u/)
  assert.match(client, /const line = text\.length === 0 \? '\/tot' : `\/tot \$\{text\}`/)
  assert.match(client, /ctx\.remote\.commands\.execute\(sessionId, line, \[\]\)/)
  assert.match(client, /inject: \['slots', 'locale', 'configForms', 'remote', 'remote\.commands'\]/)
  assert.match(client, /registerTotSlashSource\(ctx\)/)
  // 设置分区的字段与保存路径。
  assert.match(client, /const DEFAULT_TOT_CONFIG = \{/)
  for (const field of [
    'max_exploration_depth',
    'max_directions_per_score',
    'max_subagents_total',
    'max_duration',
    'max_tokens',
    'max_cost',
    'min_score_threshold',
    'concurrency',
    'per_subagent_timeout',
    'allow_ai_stop_suggestion',
    'stop_on_success',
    'max_score_rounds',
    'max_prior_failure_chars',
  ]) {
    assert.ok(client.includes(`${field}:`), `client 缺少喵树字段 ${field}`)
  }
  assert.match(client, /save\('tot', \{ \.\.\.tot, \.\.\.patch \}\)/)
  assert.match(client, /tot: '喵树（\/ToT）'/)
  assert.match(client, /max_cost 暂不生效/)
})

test('docs/ToT.md 已同步实现约定（/ToT、handoff_summary、默认值、max_cost、桥接）', () => {
  assert.match(docs, /\/ToT/)
  assert.match(docs, /handoff_summary/)
  assert.match(docs, /max_exploration_depth/)
  assert.match(docs, /max_directions_per_score/)
  assert.match(docs, /max_subagents_total/)
  assert.match(docs, /max_duration/)
  assert.match(docs, /max_tokens/)
  assert.match(docs, /max_cost/)
  assert.match(docs, /direction_order/)
  assert.match(docs, /min_score_threshold/)
  assert.match(docs, /concurrency/)
  assert.match(docs, /per_subagent_timeout/)
  assert.match(docs, /allow_ai_stop_suggestion/)
  assert.match(docs, /stop_on_success/)
  assert.match(docs, /max_score_rounds/)
  assert.match(docs, /max_prior_failure_chars/)
  assert.match(docs, /stop_on_success[^\n]*默认[^\n]*true|stop_on_success`：某方向成功后是否停止后续方向，默认 `true`/)
  assert.match(docs, /宿主注册名[^\n]*`tot`|注册为 `tot`|宿主命令 `tot`/)
  assert.match(docs, /meow-tot-handoff/)
  assert.match(docs, /max_cost[^\n]*未计量|max_cost[^\n]*不生效/)
})

test('README 与 MAINTENANCE 记录喵树入口、配置与升级注意', () => {
  const readme = read('README.md')
  assert.match(readme, /\/ToT/)
  assert.match(readme, /喵树/)
  const maintenance = read('docs', 'MAINTENANCE.md')
  assert.match(maintenance, /plugin\/tot\.js/)
  assert.match(maintenance, /plugin\/tot-core\.js/)
  assert.match(maintenance, /zh-meow-tot/)
})
