import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, delimiter, isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { temporary } from './media.mjs'
import { reject } from './storage.mjs'
import { codexProxy } from './chatgpt-network.mjs'

export async function findCodex() {
  const win = process.platform === 'win32'
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(folder)) continue
    const file = join(folder, win ? 'codex.exe' : 'codex')
    if (existsSync(file)) return file
  }
  if (win)
    try {
      const { stdout } = await promisify(execFile)(
        join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation',
        ],
        { windowsHide: true, timeout: 8000 },
      )
      const folder = stdout.trim()
      if (folder && existsSync(join(folder, 'app', 'resources', 'codex.exe')))
        return join(folder, 'app', 'resources', 'codex.exe')
    } catch {}
  return ''
}

// Refresh the signed-in CLI's catalog. Prefer its highest ranked visible GPT.
export async function codexModel(bin, signal) {
  if (!bin) reject(400, '未找到本机 Codex，请安装并登录。')
  try {
    const { stdout } = await promisify(execFile)(bin, ['debug', 'models'], {
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024,
      signal,
      env: await environment(),
    })
    const model = JSON.parse(stdout)
      .models.filter((m) => m.visibility === 'list' && /^gpt-[\w.-]+$/i.test(m.slug))
      .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))[0]
    if (model) return model.slug
  } catch {}
  reject(502, '无法获取 Codex 可用模型，请检查版本和登录状态。')
}

async function environment(system = true) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles|COMSPEC|SYSTEMROOT|WINDIR|TEMP|TMP|LANG|CODEX_HOME|USER|USERNAME|HOMEDRIVE|HOMEPATH|SYSTEMDRIVE)$/i.test(
        k,
      ),
    ),
  )
  return system ? { ...env, ...(await codexProxy()) } : env
}

export async function codexChat(bin, system, info, images, signal, execute = execFile, model, live = false) {
  if (!bin) reject(400, '未找到本机 Codex，请检查安装和登录状态。')
  return temporary(async (cwd) => {
    const args = [
      'exec',
      ...(model ? ['--model', model] : []),
      '--ephemeral',
      '--ignore-user-config',
      '--no-read-memories',
      '--no-subagents',
      '--skip-git-repo-check',
      '--sandbox',
      'read-only',
      '--web-search',
      live ? 'live' : 'disabled',
      ...(live ? ['--json', '--effort', 'low'] : []),
      '--color',
      'never',
      '--disable',
      'shell_tool',
      '--disable',
      'unified_exec',
      '--disable',
      'plugins',
      '--disable',
      'hooks',
    ]
    for (const [i, img] of images.entries()) {
      const ext = img.data.slice(11, img.data.indexOf(';'))
      const path = join(cwd, `frame-${i}.${ext}`)
      await writeFile(path, Buffer.from(img.data.split(',')[1], 'base64'))
      args.push('--image', path)
    }
    // Never pass note text in a command line or expose provider credentials.
    const env = await environment(execute === execFile)
    const text = await new Promise((resolve, fail) => {
      const child = execute(
        bin,
        [...args, '-'],
        { cwd, env, signal, windowsHide: true, timeout: live ? 240000 : 180000, maxBuffer: 4 * 1024 * 1024 },
        (err, out) => {
          if (err)
            return fail(
              Object.assign(Error('Codex 调用失败，请检查本机登录、版本和可用额度。'), { status: 502 }),
            )
          resolve(out)
        },
      )
      // Some Windows CLI builds finish the turn but keep the process open.
      // Accept only a complete JSONL turn, never an interrupted search.
      if (live && child.stdout) {
        let buffer = '',
          partial = ''
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk) => {
          if (signal.aborted || buffer.length > 4 * 1024 * 1024) return
          buffer += chunk
          const lines = (partial + chunk).split('\n')
          partial = lines.pop()
          for (const line of lines) {
            if (!line.includes('turn.completed')) continue
            try {
              if (JSON.parse(line).type === 'turn.completed') {
                resolve(buffer)
                child.kill()
                return
              }
            } catch {}
          }
        })
      }
      child.stdin.on('error', () => {})
      child.stdin.end(
        system +
          '\n仅处理下列资料，不运行命令，不访问文件。只输出 JSON。\n' +
          JSON.stringify({
            ...info,
            图片顺序: images.map(({ key, name }) => ({ key, name })),
          }),
      )
    })
    return text
  })
}
