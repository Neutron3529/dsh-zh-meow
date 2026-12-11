/**
 * 「播放文件地址」的本机音频文件服务（纯逻辑，无宿主依赖）。
 *
 * 设置页填的是本机路径：相对路径相对插件文件夹（如 `双小提琴协奏曲：第二乐章 - 马思聪.flac`），
 * 绝对路径直接指向任意文件。本模块把 `/meow-audio` route 请求里的路径解析成安全的本机
 * 文件并给出对应音频 MIME；宿主侧（plugin/index.js）注册 route 时复用这里的解析。
 *
 * 安全边界：
 *   - 相对路径 resolve 到插件文件夹内，并用 realpath 复核最终文件（防 `../` 与符号链接逃逸）；
 *   - 绝对路径允许任意路径：这是本机个人工具，路径由主人自己在设置页填写，route 是
 *     anonymous 但 webserver 通常只绑本机回环地址，风险由主人自担（注释见 resolveAudioFile）。
 */

import { existsSync, realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, resolve, sep } from 'node:path'

/** route 前缀：客户端把配置路径 encodeURIComponent 后拼在 `/meow-audio/` 后面。 */
export const MEOW_AUDIO_ROUTE_PREFIX = '/meow-audio'

/** 音频扩展名 → MIME；未知扩展名回落到 application/octet-stream。 */
const AUDIO_MIME = new Map([
  ['.flac', 'audio/flac'],
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
  ['.ogg', 'audio/ogg'],
  ['.oga', 'audio/ogg'],
  ['.opus', 'audio/ogg'],
  ['.m4a', 'audio/mp4'],
  ['.mp4', 'audio/mp4'],
  ['.aac', 'audio/mp4'],
  ['.webm', 'audio/webm'],
  ['.aiff', 'audio/aiff'],
  ['.aif', 'audio/aiff'],
])

/** 按扩展名给出音频 MIME。 */
export function audioMime(filePath) {
  return AUDIO_MIME.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream'
}

/**
 * 把「播放文件地址」解析成安全的本机文件。
 *
 * 相对路径相对插件文件夹解析并确认最终文件在插件文件夹内（realpath 复核，防符号链接
 * 逃逸）；绝对路径允许任意路径——这是本机个人工具，路径由主人自己填写，webserver 通常
 * 只绑本机回环地址，暴露面可控。
 *
 * @param {string} raw - 设置页填的路径（相对插件文件夹或绝对路径）。
 * @param {string} pluginRoot - 插件文件夹绝对路径。
 * @returns {{ file: string } | null} 越界/不存在/不是文件时返回 null。
 */
export function resolveAudioFile(raw, pluginRoot) {
  const path = typeof raw === 'string' ? raw.trim() : ''
  if (path === '') return null
  // 相对路径：resolve 到插件文件夹内，再做前缀确认；绝对路径直接当最终路径。
  const resolved = isAbsolute(path) ? path : resolve(pluginRoot, path)
  const root = resolve(pluginRoot)
  if (!isAbsolute(resolved)) return null
  // 相对路径限定在插件文件夹内：解析后的路径必须等于根或以根 + 分隔符开头。
  if (!isAbsolute(path) && !(resolved === root || resolved.startsWith(root + sep))) return null
  try {
    if (!existsSync(resolved) || !statSync(resolved).isFile()) return null
    // realpath 复核：符号链接最终指向插件外时同样拒绝（仅相对路径需要限制范围）。
    if (!isAbsolute(path)) {
      const real = realpathSync(resolved)
      if (!(real === root || real.startsWith(root + sep))) return null
    }
  } catch {
    return null
  }
  return { file: resolved }
}

/**
 * 处理一个 `/meow-audio` 请求：解析路径 → 读文件 → 返回音频 Response。
 *
 * 路径来自请求 pathname（`/meow-audio/<encodeURIComponent(path)>`）：先 decodeURIComponent
 * 还原主人填写的原始路径；decode 失败（非法 %-escape）按 400 处理。越界 403、不存在 404。
 *
 * @param {URL} url - 请求 URL（origin 由宿主拼的占位符，pathname 有效）。
 * @param {string} pluginRoot - 插件文件夹绝对路径。
 * @returns {Promise<Response>} 200 音频 / 400 非法路径 / 403 越界 / 404 不存在。
 */
export async function serveAudioRequest(url, pluginRoot) {
  let raw
  try {
    // pathname 形如 `/meow-audio/<encoded path>`：去掉前缀和残留的前导 `/` 再解码。
    const encoded = url.pathname.slice(MEOW_AUDIO_ROUTE_PREFIX.length).replace(/^\//, '')
    raw = decodeURIComponent(encoded)
  } catch {
    return new Response('bad path encoding', { status: 400 })
  }
  const target = resolveAudioFile(raw, pluginRoot)
  if (target === null) {
    // 越界与不存在都归为 null，无法区分；按 404 处理（越界细节不暴露给客户端）。
    return new Response('not found', { status: 404 })
  }
  const buffer = await readFile(target.file)
  return new Response(buffer, {
    status: 200,
    headers: {
      'content-type': audioMime(target.file),
      'content-length': String(buffer.length),
      'cache-control': 'no-store',
    },
  })
}