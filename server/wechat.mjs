import { parse } from 'parse5'
import { field, reject } from './storage.mjs'

const host = 'https://mp.weixin.qq.com'
const limit = 5 * 1024 * 1024
const fallback = '请在微信打开原文，粘贴正文后点「导入正文」，或添加截图。'

// Only request WeChat's article endpoint. Drop tracking and session parameters.
export function wechatUrl(input) {
  if (typeof input !== 'string' || input.length > 8192 || !URL.canParse(input)) return
  const u = new URL(input)
  if (u.origin !== host || u.password || u.username) return
  if (/^\/s\/[\w-]{6,128}\/?$/.test(u.pathname)) return host + u.pathname
  if (!/^\/s\/?$/.test(u.pathname)) return
  const safe = new URL('/s', host)
  for (const key of ['__biz', 'mid', 'idx', 'sn']) {
    const value = u.searchParams.get(key)
    if (!value || !/^[a-zA-Z0-9=+/_-]{1,128}$/.test(value)) return
    safe.searchParams.set(key, value)
  }
  return safe.href
}

const skip = new Set(['script', 'style', 'noscript', 'iframe', 'form', 'template', 'svg', 'object'])
const block = /^(?:p|div|section|li|h[1-6]|article|blockquote|tr|pre|br|hr)$/
const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value

// Walk the parsed tree without rendering embedded content, requesting images or executing scripts.
export function parseWeChat(html, url) {
  const result = { title: [], body: [] }
  let meta
  const pending = [[parse(html)]]
  while (pending.length) {
    const [node, part] = pending.pop()
    if (!node) {
      result[part].push('\n')
      continue
    }
    if (skip.has(node.tagName)) continue
    if (node.tagName === 'meta' && attr(node, 'property') === 'og:title') meta = attr(node, 'content')
    const id = attr(node, 'id')
    const into = id === 'js_content' ? 'body' : id === 'activity-name' ? 'title' : part
    if (into && node.nodeName === '#text') result[into].push(node.value.replace(/[\t\r\n ]+/g, ' '))
    if (into && block.test(node.tagName)) {
      result[into].push('\n')
      pending.push([null, into])
    }
    const children = node.childNodes || []
    for (let i = children.length - 1; i >= 0; i--) pending.push([children[i], into])
  }
  const content = result.body
    .join('')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/[ \t\u00a0]*\n[\s\u00a0]*/g, '\n')
    .trim()
  if (!content) {
    if (/环境异常|请完成验证|访问过于频繁|操作频繁|captcha|请在微信客户端打开/.test(html))
      reject(422, '微信要求验证或登录。' + fallback)
    if (/内容已被发布者删除|该内容已被删除|此内容因违规无法查看/.test(html))
      reject(422, '这篇微信文章已被删除或限制访问。')
    reject(422, '未找到可提取的微信正文。' + fallback)
  }
  return {
    url,
    title: (result.title.join('').trim() || meta || '微信公众号文章').slice(0, 500),
    content: field(content, 140000, '文章内容'),
  }
}

export async function readWeChat(input, ctx) {
  const url = wechatUrl(input)
  if (!url) reject(400, '请粘贴微信文章的完整 HTTPS 分享链接。')
  try {
    const response = await (ctx.wechat || ctx.request || fetch)(url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      headers: { Accept: 'text/html' },
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20000)]),
    })
    if (!response.ok || !response.body || !/^text\/html\b/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel()
      reject(422, '微信返回了跳转、验证页或不可访问的内容。' + fallback)
    }
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      if ((size += chunk.length) > limit) reject(413, '微信页面过大。' + fallback)
      chunks.push(chunk)
    }
    return parseWeChat(Buffer.concat(chunks).toString('utf8'), url)
  } catch (e) {
    if (e.status) throw e
    reject(502, '未能连接微信文章页面。' + fallback)
  }
}
