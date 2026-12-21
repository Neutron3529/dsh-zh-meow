/**
 * git 提交身份：占位符渲染、姓名 / 邮箱拼接、设置字段与段落注入的测试。
 *
 * 这些测试同样不依赖 DSH 运行时：`apply` 的 systemPrompt / meowTeam / llm 服务
 * 都用最小 mock 驱动，纯函数部分直接断言。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply } from '../plugin/index.js'
import {
  DEFAULT_GIT_EMAIL_DOMAIN,
  DEFAULT_GIT_EMAIL_LOCAL,
  DEFAULT_GIT_IDENTITY,
  DEFAULT_GIT_USER_NAME,
  gitIdentitySection,
  hasGitIdentityTemplate,
  normalizeGitIdentityValue,
  renderGitIdentity,
  renderGitIdentityParts,
} from '../plugin/git-identity.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 用最小 mock 驱动 apply。
 * @param {object} config 插件配置。
 * @param {{ service?: object, llm?: object, sandboxPolicy?: object }} [options] `meowTeam`、`llm` 与 `sandboxPolicy` 服务。
 * @returns 注册的段落与瀑布监听器。
 */
async function runApply(config, options = {}) {
  const sections = []
  const listeners = []
  const ctx = {
    on: (name, handler) => { listeners.push({ name, handler }) },
    logger: { warn() {}, debug() {} },
    systemPrompt: {
      section: (section) => { sections.push(section); return () => {} },
      getSectionOrder: () => 600,
    },
    get: (name) => {
      if (name === 'meowTeam') return options.service
      if (name === 'llm') return options.llm
      if (name === 'sandboxPolicy') return options.sandboxPolicy
      return undefined
    },
    // webServer 延迟注入：测试环境没有 webServer，回调不触发，返回 noop。
    inject: () => undefined,
  }
  await apply(ctx, config)
  return { sections, listeners }
}

/**
 * 跑一次 assemble 瀑布。
 * @param {{ listeners: object[] }} run - runApply 的返回值。
 * @param {object} context - 装配上下文（`modelSelection` / `agent` 等）。
 * @param {object[]} [sections] - 装配前的段落列表。
 * @returns 瀑布返回的 presentation。
 */
async function assembleOnce(run, context, sections) {
  const entry = run.listeners.find(listener => listener.name === 'system-prompt/assemble')
  assert.ok(entry, '应当订阅 system-prompt/assemble 瀑布')
  const assembly = {
    sections: sections ?? [{ name: 'meow:git-identity', order: 601, text: '' }],
    contexts: [],
    variables: {},
  }
  return entry.handler(assembly, context, async () => assembly)
}

/** 从段落正文里取 `user.name` / `user.email` 两行。 */
function identityLines(text) {
  return text.split('\n').filter(line => line.startsWith('  - `user.'))
}

test('默认模板：user.name 是模型.强度，email 是 提供商@dsh.meow', () => {
  assert.equal(DEFAULT_GIT_USER_NAME, '${model}.${effort}')
  assert.equal(DEFAULT_GIT_EMAIL_LOCAL, '${provider}')
  assert.equal(DEFAULT_GIT_EMAIL_DOMAIN, 'dsh.meow')
  assert.deepEqual(DEFAULT_GIT_IDENTITY, {
    userName: '${model}.${effort}',
    emailLocal: '${provider}',
    emailDomain: 'dsh.meow',
  })

  const parts = renderGitIdentityParts(DEFAULT_GIT_IDENTITY, {
    provider: 'deepseek-official',
    model: 'deepseek-v4-pro',
    effort: 'high',
  })
  assert.deepEqual(parts, {
    name: 'deepseek-v4-pro.high',
    email: 'deepseek-official@dsh.meow',
  })
})

test('中文占位符与英文别名等价，未知占位符原样保留', () => {
  const values = { provider: 'p', model: 'm', effort: 'max' }
  assert.equal(renderGitIdentity('${提供商}/${模型名}/${思考强度}', values), 'p/m/max')
  assert.equal(renderGitIdentity('${provider}-${model}-${effort}', values), 'p-m-max')
  assert.equal(renderGitIdentity('${提供商}-${未知}', values), 'p-${未知}')
})

test('模板留空返回空串，缺失的取值替换成空串', () => {
  assert.equal(renderGitIdentity('', { provider: 'p' }), '')
  assert.equal(renderGitIdentity('   ', { provider: 'p' }), '')
  assert.equal(renderGitIdentity('${提供商}-${模型名}', { provider: 'p' }), 'p-')
})

test('动态值清洗成单行，并去掉会破坏示例的反引号', () => {
  assert.equal(normalizeGitIdentityValue('a\nb\tc'), 'a b c')
  assert.equal(normalizeGitIdentityValue('a`b'), "a'b")
  assert.equal(normalizeGitIdentityValue(undefined), '')
  assert.equal(normalizeGitIdentityValue(42), '42')
})

test('email 拼接保证只有一个 @，任一半为空时不产出 email', () => {
  assert.deepEqual(
    renderGitIdentityParts({ emailLocal: 'a@b', emailDomain: 'c@d' }, {}),
    { name: '', email: 'a-b@cd' },
  )
  assert.deepEqual(
    renderGitIdentityParts({ emailLocal: 'meow', emailDomain: '' }, {}),
    { name: '', email: '' },
  )
  assert.deepEqual(
    renderGitIdentityParts({ emailLocal: '', emailDomain: 'dsh.meow' }, {}),
    { name: '', email: '' },
  )
})

test('hasGitIdentityTemplate 只在三个模板全空时返回 false', () => {
  assert.equal(hasGitIdentityTemplate({ userName: '', emailLocal: '', emailDomain: '' }), false)
  assert.equal(hasGitIdentityTemplate({ userName: '   ', emailLocal: '', emailDomain: '' }), false)
  assert.equal(hasGitIdentityTemplate({ userName: '', emailLocal: 'p', emailDomain: '' }), true)
  assert.equal(hasGitIdentityTemplate({ userName: '', emailLocal: '', emailDomain: 'dsh.meow' }), true)
  assert.equal(hasGitIdentityTemplate(DEFAULT_GIT_IDENTITY), true)
})

test('身份段落分列 user.name 与 user.email，示例带两个 -c', () => {
  const text = gitIdentitySection({ name: 'deepseek-v4-pro.high', email: 'deepseek-official@dsh.meow' })
  assert.match(text, /## 提交时的 git 身份/)
  assert.match(text, /「主人」没指定时/)
  assert.deepEqual(identityLines(text), [
    '  - `user.name` = `deepseek-v4-pro.high`',
    '  - `user.email` = `deepseek-official@dsh.meow`',
  ])
  assert.match(text, /git -c user\.name=deepseek-v4-pro\.high -c user\.email=deepseek-official@dsh\.meow commit/)
  assert.match(text, /别去改仓库或全局的 git 配置/)
})

test('只配置姓名或只配置邮箱时段落相应收窄', () => {
  const nameOnly = gitIdentitySection({ name: 'meow', email: '' })
  assert.deepEqual(identityLines(nameOnly), ['  - `user.name` = `meow`'])
  assert.match(nameOnly, /`git -c user\.name=meow commit/)
  assert.ok(!nameOnly.includes('user.email` ='), '字段清单里不该出现 user.email 行')

  const emailOnly = gitIdentitySection({ name: '', email: 'meow@dsh.meow' })
  assert.deepEqual(identityLines(emailOnly), ['  - `user.email` = `meow@dsh.meow`'])
  assert.match(emailOnly, /`git -c user\.email=meow@dsh\.meow commit/)
  assert.ok(!emailOnly.includes('user.name` ='), '字段清单里不该出现 user.name 行')

  assert.equal(gitIdentitySection({ name: '', email: '' }), '')
  assert.equal(gitIdentitySection({}), '')
})

test('设置服务声明三个 volatile 模板字段', () => {
  const config = readFileSync(join(root, 'plugin', 'team-config.js'), 'utf8')
  assert.match(config, /gitUserName: z\.string\(\)\.default\(DEFAULT_GIT_IDENTITY\.userName\)\.volatile\(\)/)
  assert.match(config, /gitEmailLocal: z\.string\(\)\.default\(DEFAULT_GIT_IDENTITY\.emailLocal\)\.volatile\(\)/)
  assert.match(config, /gitEmailDomain: z\.string\(\)\.default\(DEFAULT_GIT_IDENTITY\.emailDomain\)\.volatile\(\)/)
  assert.match(config, /gitIdentity\(\) \{/)
})

test('原版与团队角色都注册 meow:git-identity 段落，管家除外', async () => {
  for (const teamRole of ['', 'coder', 'probe', 'verifier']) {
    const { sections } = await runApply({ teamRole })
    const git = sections.find(section => section.name === 'meow:git-identity')
    assert.ok(git, `${teamRole || '原版'} 应当注册 git 身份段落`)
    assert.equal(git.order, 601, '紧跟团队协议（600）之后')
    assert.equal(git.text(), '')
  }

  const steward = await runApply({ teamRole: 'steward' })
  assert.equal(steward.sections.some(section => section.name === 'meow:git-identity'), false)
})

test('瀑布用本步显式思考强度渲染姓名与邮箱', async () => {
  const run = await runApply({}, {
    service: { gitIdentity: () => DEFAULT_GIT_IDENTITY },
  })
  const result = await assembleOnce(run, {
    modelSelection: {
      provider: 'deepseek-official',
      model: 'deepseek-v4-pro',
      reasoningEffort: 'max',
    },
  })
  const text = result.sections.find(section => section.name === 'meow:git-identity').text
  assert.match(text, /user\.name` = `deepseek-v4-pro\.max/)
  assert.match(text, /user\.email` = `deepseek-official@dsh\.meow/)
})

test('没显式选强度时用 adapter 的默认强度，并按 route 缓存', async () => {
  let calls = 0
  const llm = {
    resolveModelInfo: async () => {
      calls += 1
      return { reasoning: { defaultEffort: 'high' } }
    },
  }
  const run = await runApply({}, {
    service: { gitIdentity: () => DEFAULT_GIT_IDENTITY },
    llm,
  })
  const context = {
    modelSelection: { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
  }
  const first = await assembleOnce(run, context)
  assert.match(
    first.sections.find(section => section.name === 'meow:git-identity').text,
    /deepseek-v4-pro\.high/,
  )
  const second = await assembleOnce(run, context)
  assert.match(
    second.sections.find(section => section.name === 'meow:git-identity').text,
    /deepseek-v4-pro\.high/,
  )
  assert.equal(calls, 1, '同一 route 只解析一次')
})

test('三个模板全空时不注入段落正文，模型收不到 git 提示', async () => {
  const run = await runApply({}, {
    service: { gitIdentity: () => ({ userName: '', emailLocal: '', emailDomain: '' }) },
    llm: { resolveModelInfo: async () => ({ reasoning: { defaultEffort: 'high' } }) },
  })
  const result = await assembleOnce(run, {
    modelSelection: { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
  })
  const git = result.sections.find(section => section.name === 'meow:git-identity')
  assert.equal(git.text, '')
})

test('仅可查看策略下不注入 git 提交身份段落正文', async () => {
  const run = await runApply({}, {
    service: { gitIdentity: () => DEFAULT_GIT_IDENTITY },
    sandboxPolicy: { resolve: () => ({ mode: 'read-only' }) },
  })
  const result = await assembleOnce(run, {
    modelSelection: { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
    session: { id: 's1' },
  })
  const git = result.sections.find(section => section.name === 'meow:git-identity')
  assert.equal(git.text, '')
})

test('workspace-write 策略照常注入 git 提交身份段落', async () => {
  const run = await runApply({}, {
    service: { gitIdentity: () => DEFAULT_GIT_IDENTITY },
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
  })
  const result = await assembleOnce(run, {
    modelSelection: { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
    session: { id: 's1' },
  })
  const git = result.sections.find(section => section.name === 'meow:git-identity')
  assert.match(git.text, /## 提交时的 git 身份/)
})

test('服务返回旧格式或不可用时回落默认模板', async () => {
  const legacy = await runApply({}, {
    service: { gitIdentity: () => 'old-string-template' },
    llm: { resolveModelInfo: async () => ({ reasoning: { defaultEffort: 'high' } }) },
  })
  const legacyText = (await assembleOnce(legacy, {
    modelSelection: { provider: 'deepseek-official', model: 'deepseek-flash' },
  })).sections.find(section => section.name === 'meow:git-identity').text
  assert.match(legacyText, /user\.name` = `deepseek-flash\.high/)
  assert.match(legacyText, /user\.email` = `deepseek-official@dsh\.meow/)

  const missing = await runApply({}, {})
  const missingText = (await assembleOnce(missing, {
    modelSelection: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'off' },
  })).sections.find(section => section.name === 'meow:git-identity').text
  assert.match(missingText, /user\.name` = `deepseek-flash\.off/)
  assert.match(missingText, /user\.email` = `deepseek-official@dsh\.meow/)
})
