import { once } from 'node:events'
import { rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { createNotebookServer } from '../server/index.mjs'

export const proposal = {
  title: '周五读书会筹备',
  folder: '社群活动',
  content: '## 准备\n- [ ] 周五举办读书会',
  questions: ['有多少位参加者？'],
}

export async function mockProvider(url, options) {
  if (url === 'https://api.moonshot.cn/v1/tools/search')
    return Response.json({
      search_results: [{ title: '图书馆', url: 'https://example.org/', snippet: '周五开放' }],
    })
  if (url.endsWith('/asr')) return Response.json({ text: '音频转写内容' })
  if (url.endsWith('/fetch')) return Response.json({ title: '读书会动态', content: '这次活动地点在图书馆。' })
  if (url.endsWith('/search'))
    return Response.json({ results: [{ title: '图书馆', url: 'https://example.org/', content: '周五开放' }] })
  const msg = JSON.parse(options.body).messages[1].content
  const material = JSON.parse(typeof msg === 'string' ? msg : msg[0].text)
  const result = material.问题
    ? { answer: '周五举行 [1]' }
    : material.问答及补充?.includes('五位')
      ? { ...proposal, content: '## 规模\n五位读者\n\n' + proposal.content, questions: [] }
      : proposal
  return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] })
}

export async function serve(port, options = {}, provider = mockProvider, adapters = {}) {
  const data = resolve('test-results', randomUUID())
  const { server, host } = await createNotebookServer(
    { PORT: port, DATA_DIR: data, ...options },
    false,
    provider,
    { vault: false, codex: false, kimiCode: false, profileDir: data, ...adapters },
  )
  server.listen(port, host)
  await once(server, 'listening')
  const base = `http://${host}:${port}`
  let cookie = ''
  const call = async (path, body, headers = {}) => {
    const res = await fetch(base + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', cookie, ...headers },
    })
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    return { status: res.status, value: await res.json() }
  }
  async function close() {
    await new Promise((resolve) => server.close(resolve))
    await rm(data, { recursive: true, force: true, maxRetries: 3 })
  }
  return { base, call, data, close }
}
