/**
 * 延后提交提醒 + 输入框 git 指示器的契约静态断言。
 *
 * 依赖 DSH 运行时的 Host 插件与手写客户端 bundle 无法在纯 Node 里真正加载，
 * 这里锁定包导出、顶层挂载、配置字段、命令名、工具名单、客户端槽位与文案键，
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

test('team-config 声明 autoCommitReminder（volatile，默认开启）并提供读取方法', () => {
  assert.match(config, /autoCommitReminder: z\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(config, /autoCommitReminder\(\) \{\n\s+return this\.config\.autoCommitReminder\.get\(\) === true\n\s+\}/)
})

test('Host 插件注册 meow-git-status 命令、监听 session/event 轮次开始与 session/disposed', () => {
  assert.match(host, /name: 'meow-git-status'/)
  assert.match(host, /ctx\.on\('session\/event'/)
  assert.match(host, /event\.type !== 'turn\/start'/)
  assert.match(host, /ctx\.on\('session\/disposed'/)
  assert.match(host, /ctx\.inject\(\['commands'\]/)
  // 轮次开始触发判定；提醒文案走 agent.inject 的一次性用户消息。
  assert.match(host, /maybeRemindAtTurnStart/)
  assert.match(host, /agent\.inject\(createNotice\(REMINDER_TEXT\)\)/)
})

test('client bundle 注册 conversation.input.left 并经命令拉取 git 状态', () => {
  assert.match(client, /ctx\.slots\.inject\('conversation\.input\.left'/)
  assert.match(client, /id: 'meow-git-status'/)
  assert.match(client, /function GitStatusSeat/)
  assert.match(client, /remote\.commands\.execute\(sessionId, '\/meow-git-status'/)
  // checkbox 读写全局 autoCommitReminder。
  assert.match(client, /save\('autoCommitReminder', event\.target\.checked\)/)
})

test('client git 指示器文案键齐全（zh + en 两套词典都声明）', () => {
  for (const key of ['gitNoRepo', 'gitRemindBeforeTurn', 'gitSeatHint']) {
    const occurrences = client.split(`${key}:`).length - 1
    assert.ok(occurrences >= 2, `文案键 ${key} 应在 zh 与 en 两套词典里各出现一次`)
  }
  // 脏状态相关文案与置灰逻辑已随「轮次开始前提交」重构删除。
  assert.ok(!client.includes('gitUncommitted'), 'gitUncommitted 应已删除')
  assert.ok(!client.includes('gitRemindCommit'), 'gitRemindCommit 应已删除')
  assert.ok(!client.includes('disabled: dirty'), 'checkbox 不应再随脏状态置灰')
})

test('git-status 纯逻辑导出状态检测辅助', () => {
  assert.match(gitStatus, /export async function detectGitState/)
  assert.match(gitStatus, /export function findRepoRoot/)
  assert.match(gitStatus, /export function normalizeGitState/)
})
