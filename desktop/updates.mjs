import { app, dialog, net, Notification } from 'electron'
import updater from 'electron-updater'
import { releases, verifyManifest, verifyInstaller } from './manifest.mjs'
import { snapshot } from './snapshots.mjs'

class ReleaseProvider extends updater.Provider {
  constructor(options, client, runtimeOptions) {
    super(runtimeOptions)
  }
  async getLatestVersion() {
    const response = await net.fetch(releases + '/latest/download/latest.yml', {
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    })
    if (!response.ok || !response.body) throw Error('Release unavailable')
    const chunks = []
    let bytes = 0
    for await (const part of response.body) {
      if ((bytes += part.length) > 65536) throw Error('Manifest too large')
      chunks.push(part)
    }
    return verifyManifest(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  }
  resolveFiles(info) {
    const file = info.files[0]
    return [{ url: new URL(`${releases}/download/v${info.version}/${file.url}`), info: file }]
  }
}

export function createUpdates(win, directory, present, canInstall, autoCheck, online = () => true) {
  const client = new updater.NsisUpdater({ provider: 'custom', updateProvider: ReleaseProvider })
  client.autoDownload = false
  client.autoInstallOnAppQuit = false
  client.disableDifferentialDownload = true
  client.disableWebInstaller = true
  client.allowDowngrade = false
  client.logger = null
  let busy = false,
    notice,
    installing = false
  const message = (message, detail = '', accept) =>
    dialog
      .showMessageBox(win, {
        type: accept ? 'question' : 'info',
        title: 'IdeaBook · 软件更新',
        message,
        detail,
        buttons: accept ? ['稍后', accept] : ['知道了'],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => response === 1)
  client.on('error', () => {
    if (installing) void message('无法启动安装程序，请从 GitHub Releases 手动安装。')
  })
  async function check(manual = true) {
    if (!online()) {
      if (manual) await message('当前仅使用本机资料。请先允许联网，再检查更新。')
      return
    }
    if (manual) present()
    if (busy) {
      if (manual) await message('正在检查或下载更新，请稍候。')
      return
    }
    busy = true
    let failure = '无法检查更新，请确认能访问 GitHub，或稍后再试。'
    try {
      if (!app.isPackaged) return await message('请在已安装的 Windows 客户端中检查更新。')
      const result = await client.checkForUpdates()
      if (!result?.isUpdateAvailable) {
        if (manual) await message(`IdeaBook ${app.getVersion()} 已是最新版本。`)
        return
      }
      const {
        version,
        releaseNotes,
        files: [file],
      } = result.updateInfo
      if (!manual) {
        if (Notification.isSupported()) {
          notice = new Notification({
            title: `IdeaBook ${version} 可用`,
            body: '点击查看更新说明并选择是否下载。',
          })
          notice.on('click', () => void check())
          notice.show()
        }
        return
      }
      if (!(await message(`发现新版本 ${version}`, releaseNotes, `下载 ${Math.ceil(file.size / 1048576)} MB`)))
        return
      if (!online()) return
      failure = '下载失败或安装包校验不通过，已取消本次更新。'
      win.setProgressBar(2)
      const [path] = await client.downloadUpdate()
      win.setProgressBar(-1)
      if (path !== client.installerPath) throw Error('Unexpected installer')
      if (!canInstall()) return await message('请先保存草稿并关闭独立运行的网页服务，再重新检查更新。')
      if (
        !(await message(
          `准备安装 IdeaBook ${version}`,
          '请先保存其他窗口的草稿。将把完整数据库备份到笔记目录的 backups 文件夹，验证成功后退出并启动安装程序。',
          '备份并安装',
        ))
      )
        return
      win.setEnabled(false)
      try {
        if (!canInstall()) return
        failure = '数据库备份或完整性检查失败，已停止安装。请检查数据目录和可用空间。'
        await snapshot(directory, version)
        failure = '安装包校验失败，已停止安装。'
        await verifyInstaller(path, file)
        if (!canInstall()) return
        installing = true
        client.quitAndInstall(false, true)
      } finally {
        win.setEnabled(true)
      }
    } catch {
      if (manual && !win.isDestroyed()) await message(failure)
    } finally {
      if (!win.isDestroyed()) win.setProgressBar(-1)
      busy = false
    }
  }
  if (app.isPackaged && autoCheck) {
    setTimeout(() => void check(false), 20000).unref()
    setInterval(() => void check(false), 86400000).unref()
  }
  return () => check()
}
