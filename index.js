/**
 * 喵体中文的 Host 半侧入口。
 *
 * `@local/dsh-zh-meow` 的裸包名 Loader 行需要这个入口；浏览器半侧
 * （`client/index.js`）只会挂在裸包名行上，所以这一行同时是设置页的载体。
 *
 * 这里还注册交互声音提醒的本机音频服务：设置页「播放文件路径」填的是本机路径
 * （相对插件文件夹或绝对路径），浏览器侧 fetch `/meow-audio/<encodeURIComponent(path)>`，
 * 本行把请求解析成插件文件夹内的文件返回音频（安全边界见 `plugin/audio-server.js`）。
 * 用 `ctx.inject(['webServer'], ...)` 延迟注入：CLI 宿主没有 webServer，回调不触发，
 * 入口照常加载；web 宿主下服务就绪后自动注册路由。注册放在裸包名行（顶层条目、
 * 只挂载一次）而不是 preset 作用域：五个 preset 都挂 `zh-meow-localizer`，若放
 * preset 里会重复注册同一路由，webserver 对 duplicate 路径直接抛错。
 *
 * @module zh-meow/client-entry
 */

import { fileURLToPath } from 'node:url'

import { MEOW_AUDIO_ROUTE_PREFIX, serveAudioRequest } from './plugin/audio-server.js'

/** Cordis 插件名。 */
export const name = 'zh-meow-client-entry'

/**
 * 注册本机音频文件路由。
 * @param {import('@deepseek-ai/cordis').Context} ctx - 顶层条目上下文。
 */
export function apply(ctx) {
  // 插件文件夹根（本文件所在目录）：相对路径的解析基准。
  const pluginRoot = fileURLToPath(new URL('./', import.meta.url))
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'prefix',
      path: MEOW_AUDIO_ROUTE_PREFIX,
      auth: 'anonymous',
      resource: (request) => serveAudioRequest(new URL(request.url), pluginRoot),
    }), 'zh-meow: meow-audio route')
  })
}