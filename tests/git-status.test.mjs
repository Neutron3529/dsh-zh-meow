/**
 * git 工作区状态检测的测试：仓库根发现、分支名、脏判定与状态映射。
 *
 * 不依赖真实 git 可执行文件：`runGit` 与 `.git` 存在性探测都用最小 mock 驱动，
 * 纯函数部分直接断言（同 `git-identity.test.mjs` 的约定）。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_GIT_TIMEOUT_MS,
  GIT_BRANCH_PLACEHOLDER,
  detectGitState,
  findRepoRoot,
  hasGitCheckbox,
  isGitCheckboxEnabled,
  normalizeGitState,
} from '../plugin/git-status.js'

/**
 * 构造一个 mock git 执行器。
 *
 * `responses` 是「git 参数子串 → 结果」的映射；按顺序匹配第一条命中的规则。
 * 未命中或抛错模拟 git 不可用。
 * @param {Record<string, { stdout?: string, stderr?: string, code?: number } | Error>} responses
 * @returns {(args: readonly string[]) => Promise<{ stdout: string, stderr: string, code: number }>}
 */
function mockGit(responses) {
  return async (args) => {
    const joined = args.join(' ')
    for (const [key, value] of Object.entries(responses)) {
      if (!joined.includes(key)) continue
      if (value instanceof Error) throw value
      return { stdout: value.stdout ?? '', stderr: value.stderr ?? '', code: value.code ?? 0 }
    }
    throw new Error(`unexpected git args: ${joined}`)
  }
}

/**
 * 构造一个 `.git` 存在性探测：只有给定目录集合里的目录返回 true。
 * @param {Iterable<string>} dirs
 * @returns {(path: string) => boolean}
 */
function mockExists(dirs) {
  const set = new Set(dirs)
  return (path) => set.has(path)
}

test('findRepoRoot：cwd 本身就含 .git', () => {
  const root = findRepoRoot('/work/proj', mockExists(['/work/proj/.git']))
  assert.equal(root, '/work/proj')
})

test('findRepoRoot：工作区在子目录，向上爬到仓库根', () => {
  const root = findRepoRoot('/work/proj/src/deep', mockExists(['/work/proj/.git']))
  assert.equal(root, '/work/proj')
})

test('findRepoRoot：爬到文件系统根仍无 .git → null', () => {
  const root = findRepoRoot('/work/proj', mockExists([]))
  assert.equal(root, null)
})

test('findRepoRoot：空 cwd 不崩溃', () => {
  assert.equal(findRepoRoot('', mockExists([])), null)
})

test('detectGitState：无仓库 → no-repo', async () => {
  const state = await detectGitState('/work/proj', mockGit({}), { exists: mockExists([]) })
  assert.deepEqual(state, { kind: 'no-repo', branch: '', dirty: false })
})

test('detectGitState：有仓库 + 干净 → repo, dirty=false', async () => {
  const runGit = mockGit({
    'rev-parse --abbrev-ref HEAD': { stdout: 'master\n' },
    'status --porcelain': { stdout: '' },
  })
  const state = await detectGitState('/work/proj', runGit, { exists: mockExists(['/work/proj/.git']) })
  assert.deepEqual(state, { kind: 'repo', branch: 'master', dirty: false })
})

test('detectGitState：有仓库 + 脏 → repo, dirty=true', async () => {
  const runGit = mockGit({
    'rev-parse --abbrev-ref HEAD': { stdout: 'main\n' },
    'status --porcelain': { stdout: ' M plugin/index.js\n?? new-file.txt\n' },
  })
  const state = await detectGitState('/work/proj', runGit, { exists: mockExists(['/work/proj/.git']) })
  assert.deepEqual(state, { kind: 'repo', branch: 'main', dirty: true })
})

test('detectGitState：空仓库（rev-parse 失败）退回 symbolic-ref，仍拿不到则空分支', async () => {
  const runGit = mockGit({
    'rev-parse --abbrev-ref HEAD': { code: 128, stderr: 'fatal: ambiguous argument' },
    'symbolic-ref --short HEAD': { code: 128, stderr: 'fatal: ref HEAD is not a symbolic ref' },
    'status --porcelain': { stdout: '' },
  })
  const state = await detectGitState('/work/proj', runGit, { exists: mockExists(['/work/proj/.git']) })
  assert.equal(state.kind, 'repo')
  assert.equal(state.branch, '')
  assert.equal(state.dirty, false)
})

test('detectGitState：rev-parse 返回 HEAD（detached）时退回 symbolic-ref', async () => {
  const runGit = mockGit({
    'rev-parse --abbrev-ref HEAD': { stdout: 'HEAD\n' },
    'symbolic-ref --short HEAD': { stdout: 'feature/x\n' },
    'status --porcelain': { stdout: '' },
  })
  const state = await detectGitState('/work/proj', runGit, { exists: mockExists(['/work/proj/.git']) })
  assert.equal(state.branch, 'feature/x')
})

test('detectGitState：git status 抛错 → 按干净降级，不崩溃', async () => {
  const runGit = mockGit({
    'rev-parse --abbrev-ref HEAD': { stdout: 'master\n' },
    'status --porcelain': new Error('git not found'),
  })
  const state = await detectGitState('/work/proj', runGit, { exists: mockExists(['/work/proj/.git']) })
  assert.deepEqual(state, { kind: 'repo', branch: 'master', dirty: false })
})

test('detectGitState：子目录工作区以仓库根跑 git', async () => {
  const seen = []
  const runGit = async (args) => {
    seen.push(args.join(' '))
    if (args.includes('rev-parse')) return { stdout: 'master\n', code: 0 }
    return { stdout: '', code: 0 }
  }
  await detectGitState('/work/proj/src', runGit, { exists: mockExists(['/work/proj/.git']) })
  assert.ok(seen.every(line => line.startsWith('-C /work/proj ')), `git 应在仓库根执行：${seen.join(' | ')}`)
})

test('normalizeGitState：补齐残缺输入', () => {
  assert.deepEqual(normalizeGitState(undefined), { kind: 'no-repo', branch: '', dirty: false })
  assert.deepEqual(normalizeGitState({ kind: 'repo', branch: '  main \n' }), { kind: 'repo', branch: 'main', dirty: false })
  assert.deepEqual(normalizeGitState({ kind: 'weird', dirty: 'yes' }), { kind: 'no-repo', branch: '', dirty: false })
  assert.deepEqual(normalizeGitState({ kind: 'repo', dirty: true }), { kind: 'repo', branch: '', dirty: true })
})

test('hasGitCheckbox：只有 repo 才有 checkbox', () => {
  assert.equal(hasGitCheckbox({ kind: 'repo', dirty: false }), true)
  assert.equal(hasGitCheckbox({ kind: 'repo', dirty: true }), true)
  assert.equal(hasGitCheckbox({ kind: 'no-repo' }), false)
  assert.equal(hasGitCheckbox(undefined), false)
})

test('isGitCheckboxEnabled：脏置灰、干净可交互、无仓库不可交互', () => {
  assert.equal(isGitCheckboxEnabled({ kind: 'repo', dirty: false }), true)
  assert.equal(isGitCheckboxEnabled({ kind: 'repo', dirty: true }), false)
  assert.equal(isGitCheckboxEnabled({ kind: 'no-repo', dirty: false }), false)
})

test('默认常量存在且合理', () => {
  assert.equal(DEFAULT_GIT_TIMEOUT_MS, 3000)
  assert.equal(GIT_BRANCH_PLACEHOLDER, '(no branch)')
})
