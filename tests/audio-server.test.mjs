/**
 * 本机音频文件服务测试（plugin/audio-server.js）。
 *
 * 覆盖：相对/绝对路径解析、越界与符号链接拒绝、MIME 映射、route 请求的状态码。
 * 文件系统用临时目录里的真实文件；测试结束清理。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { MEOW_AUDIO_ROUTE_PREFIX, audioMime, resolveAudioFile, serveAudioRequest } from '../plugin/audio-server.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(join(tmpdir(), 'meow-audio-'))
const sub = join(dir, 'assets')
mkdirSync(sub)
writeFileSync(join(dir, '歌.flac'), 'fake-flac')
writeFileSync(join(sub, 'x.mp3'), 'fake-mp3')
const outside = join(dirname(dir), 'outside.mp3')
writeFileSync(outside, 'fake-mp3')
const link = join(sub, 'link.mp3')
symlinkSync(outside, link)

test.after(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(outside, { force: true })
})

test('audioMime 按扩展名映射，未知回落 octet-stream', () => {
  assert.equal(audioMime('/a/双小提琴协奏曲：第二乐章 - 马思聪.flac'), 'audio/flac')
  assert.equal(audioMime('x.MP3'), 'audio/mpeg')
  assert.equal(audioMime('x.wav'), 'audio/wav')
  assert.equal(audioMime('x.ogg'), 'audio/ogg')
  assert.equal(audioMime('x.m4a'), 'audio/mp4')
  assert.equal(audioMime('x.unknown'), 'application/octet-stream')
})

test('相对路径解析到插件文件夹内', () => {
  assert.deepEqual(resolveAudioFile('歌.flac', dir), { file: join(dir, '歌.flac') })
  assert.deepEqual(resolveAudioFile('assets/x.mp3', dir), { file: join(sub, 'x.mp3') })
  assert.deepEqual(resolveAudioFile('./assets/x.mp3', dir), { file: join(sub, 'x.mp3') })
})

test('越界路径与符号链接逃逸被拒绝', () => {
  assert.equal(resolveAudioFile('../outside.mp3', dir), null)
  assert.equal(resolveAudioFile('../../etc/passwd', dir), null)
  // 符号链接指向插件外：realpath 复核拒绝。
  assert.equal(resolveAudioFile('assets/link.mp3', dir), null)
  // 目录不是文件。
  assert.equal(resolveAudioFile('assets', dir), null)
  assert.equal(resolveAudioFile('', dir), null)
  assert.equal(resolveAudioFile('   ', dir), null)
})

test('绝对路径允许任意路径（本机个人工具，路径由主人填写）', () => {
  assert.deepEqual(resolveAudioFile(outside, dir), { file: outside })
  assert.equal(resolveAudioFile('/definitely/not/exists/here.mp3', dir), null) // 不存在 → null
})

test('serveAudioRequest 返回 200 音频、404 不存在、400 非法编码', async () => {
  const ok = await serveAudioRequest(new URL(`http://x${MEOW_AUDIO_ROUTE_PREFIX}/${encodeURIComponent('歌.flac')}`), dir)
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('content-type'), 'audio/flac')
  assert.equal(await ok.text(), 'fake-flac')

  const missing = await serveAudioRequest(new URL(`http://x${MEOW_AUDIO_ROUTE_PREFIX}/${encodeURIComponent('nope.flac')}`), dir)
  assert.equal(missing.status, 404)

  const bad = await serveAudioRequest(new URL(`http://x${MEOW_AUDIO_ROUTE_PREFIX}/%E0%A4%A`), dir)
  assert.equal(bad.status, 400)
})