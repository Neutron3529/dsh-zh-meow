/**
 * 提交提醒（轮次开始时 / 首次写入后）+ 输入框开关面板的契约静态断言。
 *
 * 依赖 DSH 运行时的 Host 插件与手写客户端 bundle 无法在纯 Node 里真正加载，
 * 这里锁定包导出、顶层挂载、配置字段、两个提醒时机、工具名单、客户端槽位与文案键，
 * 防止后续重构悄悄破坏约定（同 `tot-plugin.test.mjs` 的策略）。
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
const host = read('plugin', 'git-commit-reminder.js')
const config = read('plugin', 'team-config.js')
const client = read('client', 'index.js')
const gitStatus = read('plugin', 'git-status.js')

test('package.json 暴露 git-commit-reminder 插件', () => {
  assert.equal(pkg.exports['./git-commit-reminder'], './plugin/git-commit-reminder.js')
})

test('cordis.patch.yml 顶层挂载 git-commit-reminder 行', () => {
  assert.match(patch, /id: zh-meow-git-commit-reminder\n\s+name: '@local\/dsh-zh-meow\/git-commit-reminder'/)
  // 必须挂在五个 preset 之前（顶层条目），与喵树宿主行同一批。
  const reminderAt = patch.indexOf('id: zh-meow-git-commit-reminder')
  const firstPresetAt = patch.indexOf('preset-zh-meow\n')
  assert.ok(reminderAt > 0 && firstPresetAt > 0)
  assert.ok(reminderAt < firstPresetAt, 'git-commit-reminder 顶层行必须放在 preset 之前')
})

test('team-config 声明两个提交提醒开关（volatile，默认开启）并提供读取方法', () => {
  assert.match(config, /commitReminderTurnStart: z\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(config, /commitReminderFirstWrite: z\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(config, /commitReminderTurnStart\(\) \{\n\s+return this\.config\.commitReminderTurnStart\.get\(\) === true\n\s+\}/)
  assert.match(config, /commitReminderFirstWrite\(\) \{\n\s+return this\.config\.commitReminderFirstWrite\.get\(\) === true\n\s+\}/)
})

test('Host 插件监听轮次开始与首次写入后两个时机，注入一次性提醒', () => {
  // 轮次开始时：session/event 的 turn/start。
  assert.match(host, /ctx\.on\('session\/event'/)
  assert.match(host, /event\.type !== 'turn\/start'/)
  assert.match(host, /maybeRemindAtTurnStart/)
  // 首次写入后：tools/post-execute + 写入类工具名单。
  assert.match(host, /ctx\.on\('tools\/post-execute'/)
  assert.match(host, /maybeRemindAfterWrite/)
  // 同步等检测+inject 完成再放行：inject 是 wakeup=false，异步放行会错过 driver
  // 的 inbox 检查点、提醒拖到后续工具调用；await 保证第一次写入后下一轮必达。
  assert.match(host, /await maybeRemindAfterWrite/)
  assert.match(host, /ctx\.on\('session\/disposed'/)
  // 提醒文案走 agent.inject 的一次性用户消息；文案由 remindIfDirty 的 reminderText
  // 参数决定（轮次开始时 REMINDER_TEXT，首次写入后 FIRST_WRITE_REMINDER_TEXT）。
  assert.match(host, /agent\.inject\(createNotice\(reminderText\)\)/)
  assert.match(host, /FIRST_WRITE_REMINDER_TEXT/)
  // meow-git-status 命令保留：指示器挂载 / 会话切换时拉取分支 / 仓库状态显示。
  assert.match(host, /name: 'meow-git-status'/)
  assert.match(host, /ctx\.inject\(\['commands'\]/)
})

test('MUTATING_TOOLS 覆盖文件写入与命令执行工具（首次写入后时机用）', () => {
  for (const name of ['write', 'edit', 'str_replace_editor', 'apply_patch', 'bash']) {
    assert.ok(host.includes(`'${name}'`), `host 应包含工具 ${name}`)
  }
})

test('client bundle 注册 conversation.input.left 提交提醒开关 + git 状态（两个 checkbox）', () => {
  assert.match(client, /ctx\.slots\.inject\('conversation\.input\.left'/)
  assert.match(client, /id: 'meow-commit-reminder'/)
  assert.match(client, /function GitStatusSeat/)
  // 两个开关读写配置。
  assert.match(client, /checkbox\('commitReminderTurnStart'/)
  assert.match(client, /checkbox\('commitReminderFirstWrite'/)
  assert.match(client, /value\.commitReminderTurnStart !== false/)
  assert.match(client, /value\.commitReminderFirstWrite !== false/)
  // git 状态显示 + 查询：指示器经 meow-git-status 拉取分支 / 仓库状态。
  assert.match(client, /remote\.commands\.execute\(sessionId, '\/meow-git-status'/)
  assert.match(client, /git: \$\{branchText\}/)
  // 查询频率压低：只依赖 sessionId，不做定时刷新。
  assert.ok(!client.includes('setInterval'), '指示器不应定时刷新 meow-git-status')
})

test('client 提交提醒文案键齐全（zh + en 两套词典都声明）', () => {
  for (const key of ['gitNoRepo', 'commitReminderLabel', 'reminderTurnStart', 'reminderFirstWrite', 'gitSeatHint']) {
    const occurrences = client.split(`${key}:`).length - 1
    assert.ok(occurrences >= 2, `文案键 ${key} 应在 zh 与 en 两套词典里各出现一次`)
  }
  // 单 checkbox 文案已随「两个提交提醒开关」重构删除。
  assert.ok(!client.includes('gitRemindBeforeTurn'), 'gitRemindBeforeTurn 应已删除')
})

test('git-status 纯逻辑导出状态检测辅助', () => {
  assert.match(gitStatus, /export async function detectGitState/)
  assert.match(gitStatus, /export function findRepoRoot/)
  assert.match(gitStatus, /export function normalizeGitState/)
})

test('Host git runner 借鉴 workspace-changes：subprocess 跑法 + 安全 env + execFile 回落', () => {
  // 安全环境清洗常量存在（禁可选锁 / 禁交互 / 固定 locale / 屏蔽 ambient 配置）。
  assert.match(host, /GIT_SAFE_ENV/)
  assert.match(host, /GIT_OPTIONAL_LOCKS/)
  // subprocess 跑法：resolveExecutable 找 git、spawn 跑命令。
  assert.match(host, /resolveExecutable/)
  assert.match(host, /subprocess\.spawn/)
  // execFile 回落保留（纯 Node 单测 / 宿主未挂载 subprocess 时降级）。
  assert.match(host, /execFile\('git'/)
})

test('client 指示器查询压到会话内一次：gitStateCache 缓存', () => {
  assert.match(client, /const gitStateCache = new Map\(\)/)
  assert.match(client, /gitStateCache\.get\(sessionId\)/)
  assert.match(client, /gitStateCache\.set\(sessionId, state\)/)
})

test('Host 插件声明 subprocess 依赖，resolveSubprocess 走 ctx.get 而非属性访问', () => {
  // 声明 inject：确保 apply 时 subprocess 已就绪，插件不在服务未就绪时激活。
  assert.match(host, /export const inject = \['subprocess'\]/)
  // cordis 的 ctx.<service> 属性访问对未 inject 声明会抛「cannot get property
  // without inject」；resolveSubprocess 只用 ctx.get 动态查询，不碰属性访问。
  assert.match(host, /ctx\.get\('subprocess'\)/)
})

test('git 分支显示与提交提醒总开关：配置字段、设置页开关与指示器分支隐藏', () => {
  // team-config：两个 volatile 字段（默认开启）+ 读取方法。
  assert.match(config, /gitBranchDisplay: z\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(config, /commitReminderEnabled: z\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(config, /gitBranchDisplay\(\)/)
  assert.match(config, /commitReminderEnabled\(\)/)
  // client 设置页「提交身份（git）」栏：两个开关。
  assert.match(client, /save\('gitBranchDisplay', event\.target\.checked\)/)
  assert.match(client, /save\('commitReminderEnabled', event\.target\.checked\)/)
  // GitStatusSeat：分支显示受 gitBranchDisplay 控制，关闭时只渲染提交提醒部分。
  assert.match(client, /const gitBranchDisplay = value\.gitBranchDisplay !== false/)
  assert.match(client, /if \(!gitBranchDisplay\)/)
  // 文案键在 zh + en 两套词典都声明。
  for (const key of ['gitBranchDisplay', 'gitBranchDisplayHint', 'commitReminderEnabled', 'commitReminderEnabledHint']) {
    assert.ok(client.split(`${key}:`).length - 1 >= 2, `文案键 ${key} 应在两套词典各出现一次`)
  }
})
