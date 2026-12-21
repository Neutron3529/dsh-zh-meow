/**
 * git 工作区状态检测的纯逻辑：仓库根发现、分支名读取与脏判定。
 *
 * 这个文件不 import 任何 DSH 包，文件系统探测与 git 命令执行都通过参数注入，
 * 方便单测与复用（同 `./git-identity.js` 的约定）。宿主侧插件负责把真实的
 * `node:fs` 探测与 `subprocess` / `child_process` 执行器注入进来。
 *
 * 状态语义（与输入框 git 指示器的三态一一对应）：
 *   - `kind: 'no-repo'`：工作区（向上爬）找不到 `.git`，指示器显示「无仓库」；
 *   - `kind: 'repo'` + `dirty: true`：有未提交修改，checkbox 置灰；
 *   - `kind: 'repo'` + `dirty: false`：工作区干净，checkbox 可交互（提醒模型提交）。
 *
 * `branch` 是当前分支名；空仓库（尚无 commit）或 detached HEAD 时可能为空串，
 * 由展示层决定占位文案。
 *
 * @module zh-meow/git-status
 */

import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** 单条 git 命令的默认超时（毫秒）；与 workspace-changes 的 `timeoutMs` 默认一致。 */
export const DEFAULT_GIT_TIMEOUT_MS = 3000

/** 分支名读不到时的占位（空仓库 / detached HEAD）。 */
export const GIT_BRANCH_PLACEHOLDER = '(no branch)'

/**
 * git 命令的一次执行结果。
 * @typedef {object} GitRunResult
 * @property {string} stdout - 标准输出（已捕获）。
 * @property {string} [stderr] - 标准错误。
 * @property {number} code - 退出码；非 0 表示 git 报错。
 */

/**
 * 向上爬找包含 `.git` 的仓库根。
 *
 * 工作区可能位于仓库的子目录，所以从 cwd 逐级向上，第一个含 `.git` 的目录就是
 * 仓库根；爬到文件系统根仍未找到则视为无仓库。
 * @param {string} cwd - 起始工作目录（绝对路径）。
 * @param {(path: string) => boolean} [exists] - `.git` 存在性探测；默认 `node:fs` 的 `existsSync`。
 * @returns {string | null} 仓库根绝对路径；找不到返回 `null`。
 */
export function findRepoRoot(cwd, exists = existsSync) {
  let current = resolve(String(cwd ?? ''))
  if (current.length === 0) return null
  for (;;) {
    if (exists(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/**
 * 在仓库根上跑一条 git 命令。
 * @param {string} root - 仓库根绝对路径。
 * @param {readonly string[]} args - git 参数（不含 `git` 本身）。
 * @param {(args: readonly string[]) => Promise<GitRunResult>} runGit - 注入的 git 执行器。
 * @returns {Promise<GitRunResult>} 命令结果。
 */
async function runGitAt(root, args, runGit) {
  return runGit(['-C', root, ...args])
}

/**
 * 读取当前分支名。
 *
 * 先 `rev-parse --abbrev-ref HEAD`；它在空仓库（尚无 commit）或 detached HEAD 时
 * 可能失败或返回 `HEAD`，此时退回 `symbolic-ref --short HEAD`。两步都拿不到则
 * 返回空串，由展示层决定占位。
 * @param {string} root - 仓库根绝对路径。
 * @param {(args: readonly string[]) => Promise<GitRunResult>} runGit - 注入的 git 执行器。
 * @returns {Promise<string>} 分支名；拿不到为空串。
 */
async function readBranch(root, runGit) {
  try {
    const head = await runGitAt(root, ['rev-parse', '--abbrev-ref', 'HEAD'], runGit)
    const branch = head.code === 0 ? head.stdout.trim() : ''
    if (branch.length > 0 && branch !== 'HEAD') return branch
  } catch {
    // git 不可用或命令失败：继续尝试 symbolic-ref。
  }
  try {
    const sym = await runGitAt(root, ['symbolic-ref', '--short', 'HEAD'], runGit)
    if (sym.code === 0) {
      const branch = sym.stdout.trim()
      if (branch.length > 0 && branch !== 'HEAD') return branch
    }
  } catch {
    // 同样失败：返回空串。
  }
  return ''
}

/**
 * 检测工作区的 git 状态。
 *
 * 流程：向上爬找仓库根 → 读分支名 → `git status --porcelain` 判脏。任何一步
 * 失败都按「该步无结果」降级（无仓库 / 空分支名 / 干净），绝不抛错阻塞调用方。
 * @param {string} cwd - 工作目录（绝对路径）。
 * @param {(args: readonly string[]) => Promise<GitRunResult>} runGit - 注入的 git 执行器。
 * @param {object} [options] - 可选项。
 * @param {(path: string) => boolean} [options.exists] - `.git` 存在性探测；默认 `existsSync`。
 * @returns {Promise<{ kind: 'no-repo' | 'repo', branch: string, dirty: boolean }>} 状态快照。
 */
export async function detectGitState(cwd, runGit, options = {}) {
  const exists = typeof options.exists === 'function' ? options.exists : existsSync
  const root = findRepoRoot(cwd, exists)
  if (root === null) return { kind: 'no-repo', branch: '', dirty: false }

  const branch = await readBranch(root, runGit)

  let dirty = false
  try {
    const status = await runGitAt(root, ['status', '--porcelain'], runGit)
    dirty = status.code === 0 && String(status.stdout ?? '').trim().length > 0
  } catch {
    // git status 失败：按干净处理，避免把「git 不可用」误报成「有修改」。
    dirty = false
  }

  return { kind: 'repo', branch, dirty }
}

/**
 * 清洗一份 git 状态快照，防御非法 / 残缺输入。
 *
 * 宿主侧把状态推给浏览器、或从缓存读取前都会过一遍这里，保证展示层拿到的
 * 永远是 `{ kind, branch, dirty }` 三键齐全的干净对象。
 * @param {unknown} raw - 原始状态。
 * @returns {{ kind: 'no-repo' | 'repo', branch: string, dirty: boolean }} 清洗后的状态。
 */
export function normalizeGitState(raw) {
  const value = raw !== null && typeof raw === 'object' ? raw : {}
  const kind = value.kind === 'repo' ? 'repo' : 'no-repo'
  const branch = typeof value.branch === 'string' ? value.branch.replace(/[\r\n\t]+/g, ' ').trim() : ''
  const dirty = value.dirty === true
  return { kind, branch, dirty }
}

/**
 * 指示器要不要渲染 checkbox。
 *
 * 只有「有仓库」才有 checkbox；无仓库时整个开关不出现。
 * @param {{ kind?: unknown }} state - git 状态快照。
 * @returns {boolean} true 表示渲染 checkbox。
 */
export function hasGitCheckbox(state) {
  return normalizeGitState(state).kind === 'repo'
}

/**
 * checkbox 当前是否可交互。
 *
 * 主人确认的映射：工作区脏（有未提交修改）时置灰，干净时可交互。无仓库没有
 * checkbox，一律视为不可交互。
 * @param {{ kind?: unknown, dirty?: unknown }} state - git 状态快照。
 * @returns {boolean} true 表示 checkbox 可点击。
 */
export function isGitCheckboxEnabled(state) {
  const normalized = normalizeGitState(state)
  return normalized.kind === 'repo' && normalized.dirty === false
}
