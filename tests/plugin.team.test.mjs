/**
 * 团队协议、teamRole 配置与报告路径测试。
 *
 * 这些测试不依赖 DSH 运行时：`apply` 的 systemPrompt / tools 服务用最小 mock
 * 驱动，协议文本直接从 `data/team/` 读取。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  Config,
  apply,
  loadTeamProtocol,
  renderVerifierList,
  reportPath,
} from '../plugin/index.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const protocol = name => readFileSync(join(root, 'data', 'team', name), 'utf8')

/**
 * 用最小 mock 驱动 apply。
 * @param {object} config 插件配置。
 * @param {object} [service] `meowTeam` 服务；省略表示服务不可用。
 * @returns 注册的段落与瀑布监听器。
 */
async function runApply(config, service) {
  const sections = []
  const listeners = []
  const ctx = {
    on: (name, handler) => { listeners.push({ name, handler }) },
    logger: { warn() {} },
    systemPrompt: {
      section: (section) => { sections.push(section); return () => {} },
      getSectionOrder: (name) => {
        assert.equal(name, 'TEAM_POLICY')
        return 600
      },
    },
    get: (name) => name === 'meowTeam' ? service : undefined,
    // webServer 延迟注入：测试环境没有 webServer，回调不触发，返回 noop。
    inject: () => undefined,
  }
  await apply(ctx, config)
  return { sections, listeners }
}

test('四份角色协议存在且包含关键约束', () => {
  const steward = protocol('steward.md')
  assert.match(steward, /读文件的纪律/)
  assert.match(steward, /subagent_coder/)
  assert.match(steward, /subagent_verifier/)
  assert.match(steward, /subagent_probe/)
  assert.match(steward, /meow_cleanup/)
  assert.match(steward, /PASS/)
  assert.match(steward, /未启用独立校验者/)
  // 管家可以读，但不许跑命令、不许改项目文件。
  assert.match(steward, /没有 `bash`、`pwsh`/)
  assert.match(steward, /只写 `\.meow-team\/` 下的任务文件/)

  const coder = protocol('coder.md')
  assert.match(coder, /自检/)
  assert.match(coder, /send_message/)
  assert.match(coder, /需要主人澄清/)

  const probe = protocol('probe.md')
  assert.match(probe, /可行性探针/)
  assert.match(probe, /不实现/)
  assert.match(probe, /git status --porcelain/)
  assert.match(probe, /不可行/)
  assert.match(probe, /不再开子 agent/)

  const verifier = protocol('verifier.md')
  assert.match(verifier, /PASS/)
  assert.match(verifier, /FAILED/)
  assert.match(verifier, /AMBIGUOUS/)
  assert.match(verifier, /两轮/)
})

test('loadTeamProtocol 读取角色文件，未知角色返回空串', () => {
  assert.match(loadTeamProtocol('steward'), /管家协议/)
  assert.match(loadTeamProtocol('probe'), /可行性探针协议/)
  assert.equal(loadTeamProtocol('bogus'), '')
  assert.equal(loadTeamProtocol(''), '')
})

test('teamRole 只接受空串或四个角色', () => {
  const validate = Config['~standard'].validate
  assert.equal(validate({}).value.teamRole, '')
  assert.equal(validate({ teamRole: 'steward' }).value.teamRole, 'steward')
  assert.equal(validate({ teamRole: 'probe' }).value.teamRole, 'probe')
  assert.ok(validate({ teamRole: 'bogus' }).issues)
  assert.ok(validate({ teamRole: 42 }).issues)
})

test('团队配置声明 DeepSeek 前缀续写字段', () => {
  const source = readFileSync(join(root, 'plugin', 'team-config.js'), 'utf8')
  assert.match(source, /deepseekPrefix: z\.boolean\(\)\.default\(false\)\.volatile\(\)/)
  assert.match(source, /deepseekPrefixRules: z\.array\(PrefixRule\)\.default\(DEFAULT_PREFIX_RULES\)\.volatile\(\)/)
  assert.match(source, /deepseekPrefixBaseURL: z\.string\(\)\.default\(DEFAULT_BASE_URL\)\.volatile\(\)/)
  assert.match(source, /deepseekPrefix\(\) \{/)
})

test('团队配置声明交互声音提醒字段：默认关闭、volatile、getter 严格判 true', () => {
  const source = readFileSync(join(root, 'plugin', 'team-config.js'), 'utf8')
  // 阻塞音/完成音分开：开关默认关闭、volatile。
  assert.match(source, /blockingEnabled: z\.boolean\(\)\.default\(false\)\.volatile\(\)/)
  assert.match(source, /completionEnabled: z\.boolean\(\)\.default\(false\)\.volatile\(\)/)
  // 播放文件地址：可选字符串、volatile。
  assert.match(source, /blockingFile: z\.string\(\)\.default\(''\)\.volatile\(\)/)
  assert.match(source, /completionFile: z\.string\(\)\.default\(''\)\.volatile\(\)/)
  // 音量倍数：volatile、默认 2、范围 0.1～4。
  assert.match(source, /blockingVolume: z\.number\(\)\.min\(0\.1\)\.max\(4\)\.default\(2\)\.volatile\(\)/)
  assert.match(source, /completionVolume: z\.number\(\)\.min\(0\.1\)\.max\(4\)\.default\(2\)\.volatile\(\)/)
  // getter 严格判 true。
  assert.match(source, /blockingEnabled\.get\(\) === true/)
  assert.match(source, /completionEnabled\.get\(\) === true/)
  // 分开读取的服务方法。
  assert.match(source, /blockingSound\(\) \{/)
  assert.match(source, /completionSound\(\) \{/)
})

test('客户端声明交互声音监听器：三个交互事件 + 合成音 + 主会话过滤 + 音量', () => {
  const source = readFileSync(join(root, 'client', 'index.js'), 'utf8')
  // 问答与审批是 waterfall：播完必须 next() 委托官方 UI，对模型透明。
  // 问答监听器是 async：播放 → await 答案 → finally 停止音乐。
  assert.match(source, /ctx\.remote\.\$on\('user-questions\/request', async function \(request, next\)/)
  assert.match(source, /ctx\.remote\.\$on\('approval\/request', function \(request, next\)/)
  // 对话结束是 emit：running true→false 且只提示主会话。
  assert.match(source, /ctx\.remote\.\$on\('api-session\/status'/)
  assert.match(source, /ctx\.remote\.\$on\('api-session\/added'/)
  assert.match(source, /mainSessions\.has\(sessionId\)/)
  // 声音用 Web Audio 合成双音乐（阻塞 / 完成两首），不依赖音频文件与服务端。
  assert.match(source, /function playAlertMelody\(volume = 2, type = 'completion'\)/)
  // 阻塞音与完成音统一播放卡门序曲（主人要求），melody 不再按类型区分。
  assert.match(source, /const melody = COMPLETION_MELODY/)
  assert.match(source, /window\.AudioContext/)
  // 停止机制：问答卡片关闭时停止音乐。
  assert.match(source, /function stopAlertMelody\(\)/)
  // 开关/文件/音量读 volatile 配置（阻塞/完成分开，readSoundConfig 按 prefix 取）。
  assert.match(source, /readSoundConfig/)
  // 播放文件路径：有文件播文件、无文件回落合成音。
  assert.match(source, /function playAudioFile\(path, volume, type\)/)
  assert.match(source, /config\.file !== ''/)
  // 文件路径编码进 /meow-audio 路由 URL（宿主解析本机文件），非 2xx 直接回落。
  assert.match(source, /\/meow-audio\/\$\{encodeURIComponent\(path\)\}/)
  assert.match(source, /if \(!resp\.ok\) throw/)
  assert.match(source, /playAlertMelody\(volume, type\)/)
  // 音量通过 masterGain 节点放大。
  assert.match(source, /master\.gain\.value = volume/)
  // remote 与 remote.commands 在 inject 里声明（/ToT 桥接要调 commands.execute）。
  assert.match(source, /inject: \['slots', 'locale', 'configForms', 'remote', 'remote\.commands'\]/)
})

test('renderVerifierList 描述槽位、继承与空清单', () => {
  const rows = renderVerifierList([
    { id: 'v1', model: '', effort: 'high', mode: 'two-round' },
    { id: 'v2', model: 'deepseek-official/deepseek-flash', effort: 'max', mode: 'one-shot' },
  ], true)
  assert.match(rows, /v1/)
  assert.match(rows, /继承父 agent/)
  assert.match(rows, /两轮/)
  assert.match(rows, /一次拿全/)
  assert.match(rows, /deepseek-official\/deepseek-flash/)

  assert.match(renderVerifierList([], true), /没有启用的校验者/)
  assert.match(renderVerifierList([], false), /内置默认/)
})

test('apply 在 teamRole 非空时注册 meow:team 段落，并带启用清单', async () => {
  const service = {
    coder: () => ({ model: '', effort: 'low' }),
    verifiers: () => [{ id: 'v9', model: '', effort: 'high', mode: 'two-round' }],
  }
  const { sections } = await runApply({ teamRole: 'steward' }, service)
  const team = sections.find(section => section.name === 'meow:team')
  assert.ok(team, '应当注册 meow:team 段落')
  assert.equal(team.order, 600)
  const text = team.text()
  assert.match(text, /管家协议/)
  assert.match(text, /v9/)
  assert.match(text, /high/)
})

test('apply 在 0 个启用校验者时提示直接采用码农交付', async () => {
  const service = { coder: () => ({ model: '', effort: 'low' }), verifiers: () => [] }
  const { sections } = await runApply({ teamRole: 'steward' }, service)
  const team = sections.find(section => section.name === 'meow:team')
  assert.match(team.text(), /没有启用的校验者/)
})

test('apply 在配置服务不可用时仍注册协议并使用内置默认', async () => {
  const { sections } = await runApply({ teamRole: 'steward' })
  const text = sections.find(section => section.name === 'meow:team').text()
  assert.match(text, /管家协议/)
  assert.match(text, /设置服务不可用/)
  assert.match(text, /v2/)
})

test('校验者清单只出现在管家的段落里', async () => {
  const service = {
    coder: () => ({ model: '', effort: 'low' }),
    verifiers: () => [{ id: 'v9', model: '', effort: 'high', mode: 'two-round' }],
  }
  for (const teamRole of ['coder', 'verifier', 'probe']) {
    const { sections } = await runApply({ teamRole }, service)
    const text = sections.find(section => section.name === 'meow:team').text()
    assert.ok(!text.includes('调用一次 `subagent_verifier`'), `${teamRole} 不该拿到校验者清单`)
    assert.ok(!text.includes('本次启用的校验者'), `${teamRole} 不该拿到校验者清单`)
  }
})

test('teamRole 为空时不注册 meow:team 段落', async () => {
  const { sections } = await runApply({})
  assert.equal(sections.some(section => section.name === 'meow:team'), false)
})

test('漏翻报告按角色分文件', () => {
  assert.match(reportPath(''), /\.untranslated-report\.json$/)
  assert.match(reportPath('steward'), /\.untranslated-report\.steward\.json$/)
  assert.match(reportPath('coder'), /\.untranslated-report\.coder\.json$/)
  assert.match(reportPath('probe'), /\.untranslated-report\.probe\.json$/)
})
