import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reject } from './storage.mjs'
import { upstream } from './deepseek.mjs'
const run = promisify(execFile)
export async function temporary(fn) {
  const path = await mkdtemp(join(tmpdir(), 'ideabook-'))
  try {
    return await fn(path)
  } finally {
    await rm(path, { recursive: true, force: true, maxRetries: 3 })
  }
}
export async function media(req, ctx, transcribe) {
  if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['x-ideabook'] !== 'media')
    reject(415, '需要上传媒体文件。')
  return temporary(async (cwd) => {
    const raw = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 250 * 1024 * 1024) reject(413, '媒体文件请控制在 250 MB 内。')
      raw.push(chunk)
    }
    await writeFile(join(cwd, 'media'), Buffer.concat(raw))
    raw.length = 0
    const opts = { cwd, signal: ctx.signal, windowsHide: true, timeout: 180000 }
    const input = [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      'mov,matroska,webm,wav,mp3,ogg,flac,aac,avi,mpeg,asf',
      '-i',
      'media',
    ]
    const convert = (...args) => run('ffmpeg', ['-nostdin', ...input, ...args], opts)
    try {
      const probe = await run(
        'ffprobe',
        [...input, '-print_format', 'json', '-show_format', '-show_streams'],
        opts,
      )
      const details = JSON.parse(probe.stdout)
      const duration = Number(details.format.duration)
      const audio = details.streams.some((x) => x.codec_type === 'audio')
      const video = details.streams.some((x) => x.codec_type === 'video' && !x.disposition?.attached_pic)
      if (!duration || duration > 7200 || (!audio && !video)) reject(400, '无法读取媒体，或时长超过 2 小时。')
      const frames = []
      const step = Math.max(3, duration / 8)
      if (video) {
        await convert(
          '-map',
          '0:v:0',
          '-vf',
          `fps=1/${step}:round=up,scale=min(1120\\,iw):-2`,
          '-frames:v',
          '8',
          '-q:v',
          '3',
          'pic%02d.jpg',
        )
        const pics = (await readdir(cwd)).filter((x) => x.endsWith('.jpg')).sort()
        for (const name of pics) {
          const data = await readFile(join(cwd, name))
          frames.push({
            time: Math.round(step * frames.length),
            data: 'data:image/jpeg;base64,' + data.toString('base64'),
          })
        }
      }
      const transcript = []
      if (audio && transcribe) {
        await convert(
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'pcm_s16le',
          '-f',
          'segment',
          '-segment_time',
          '110',
          'audio%04d.wav',
        )
        const clips = (await readdir(cwd)).filter((x) => x.endsWith('.wav')).sort()
        for (const [i, name] of clips.entries()) {
          const form = new FormData()
          form.append('file', new Blob([await readFile(join(cwd, name))], { type: 'audio/wav' }), 'clip.wav')
          const result = await upstream(ctx, 'v1/tools/asr', form)
          transcript.push({ time: i * 110, text: result.text || '' })
        }
      }
      return { duration: Math.ceil(duration), frames, transcript, audio }
    } catch (e) {
      if (e.status) throw e
      reject(
        422,
        e.code === 'ENOENT'
          ? '请安装 FFmpeg 和 FFprobe，并重启服务。'
          : '媒体解析失败，请检查文件格式、时长或换用 MP4 / WAV。',
      )
    }
  })
}
