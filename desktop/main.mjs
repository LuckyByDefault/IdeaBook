import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  Notification,
  powerMonitor,
  shell,
  Tray,
} from 'electron'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createUpdates } from './updates.mjs'
import { prepareWorkspace } from './snapshots.mjs'

const icon = fileURLToPath(new URL('./ideabook.ico', import.meta.url))
const title = 'IdeaBook'
const appId = 'io.ideabook.notes'
const home =
  process.env.IDEABOOK_DESKTOP_HOME || join(process.env.LOCALAPPDATA || app.getPath('appData'), title)
let win,
  tray,
  service,
  quitting = false,
  ready = false,
  notice

{
  mkdirSync(join(home, 'client'), { recursive: true })
  app.setPath('userData', join(home, 'client'))
  app.setAppUserModelId(appId)
  if (!app.requestSingleInstanceLock()) app.quit()
  else {
    app.on('second-instance', () => present())
    app.on('before-quit', () => {
      quitting = true
    })
    app.on('will-quit', () => {
      tray?.destroy()
      service?.server.close()
      service?.server.closeAllConnections()
    })
    app
      .whenReady()
      .then(start)
      .catch((e) => {
        dialog.showErrorBox(
          '无法启动 IdeaBook',
          e.code === 'EADDRINUSE'
            ? '本地端口已被其他程序或旧版笔记服务占用。请先停止旧服务，再打开客户端。'
            : e.userMessage || '请检查本机数据目录和安装文件。错误类型 ' + (e.code || e.name),
        )
        app.quit()
      })
  }
}

function present(daily = false) {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (daily && ready) win.webContents.send('show-daily')
}

function announce() {
  if (!Notification.isSupported()) return
  notice = new Notification({
    title: 'IdeaBook · 每日灵感',
    body: '今天的新思路已准备好，点击查看依据和小实验。',
    icon,
  })
  notice.on('click', () => present(true))
  notice.show()
}

function problem(userMessage) {
  throw Object.assign(Error(), { userMessage })
}

async function start() {
  const { createNotebookServer, workspaceId } = await import('../server/index.mjs')
  const profile = join(home, 'workspace.json')
  const cfg = existsSync(profile) ? JSON.parse(readFileSync(profile, 'utf8').replace(/^\uFEFF/, '')) : {}
  const directory = cfg.directory || join(home, 'data')
  if (!isAbsolute(directory) || (cfg.directory && !existsSync(join(directory, 'ideabook.sqlite'))))
    problem('找不到已关联的原笔记库。请确认磁盘和目录可用后再打开，未创建替代数据库。')
  const port = cfg.port ?? 3210
  if (!Number.isInteger(port) || port < 1024 || port > 65535) problem('工作区端口无效。')
  const origin = 'http://127.0.0.1:' + port
  let existing
  try {
    const r = await fetch(origin + '/api/desktop', { signal: AbortSignal.timeout(2500), redirect: 'error' })
    existing = await r.json()
  } catch {}
  if (
    existing?.application !== 'IdeaBook' ||
    existing.protocol !== 1 ||
    existing.workspace !== workspaceId(directory)
  ) {
    if (existing?.application === 'IdeaBook') problem('端口已被另一个笔记库占用。请关闭旧服务后再试。')
    const args = [
      app.isPackaged ? join(process.resourcesPath, 'mcp.mjs') : join(app.getAppPath(), 'server', 'mcp.mjs'),
      String(port),
    ]
    const markReady = app.isPackaged
      ? await prepareWorkspace(directory, app.getVersion()).catch(() =>
          problem('升级前备份失败。请检查笔记目录和可用空间，数据库尚未迁移。'),
        )
      : null
    service = await createNotebookServer(
      {
        HOST: '127.0.0.1',
        PORT: port,
        DATA_DIR: directory,
        APP_PASSWORD: process.env.APP_PASSWORD,
        DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
        CODEX_BIN: process.env.CODEX_BIN,
        KIMI_CODE_BIN: process.env.KIMI_CODE_BIN,
        MOONSHOT_API_KEY: process.env.MOONSHOT_API_KEY,
        KIMI_MODEL: process.env.KIMI_MODEL,
        NUTSTORE_EMAIL: process.env.NUTSTORE_EMAIL,
        NUTSTORE_PASSWORD: process.env.NUTSTORE_PASSWORD,
      },
      false,
      fetch,
      {
        enableDaily: cfg.enableDaily === true,
        wechat: (url, options) => net.fetch(url, options),
        profileDir: home,
        onIdea: announce,
        mcp: { command: process.execPath, args, env: { ELECTRON_RUN_AS_NODE: '1' } },
      },
    )
    service.server.listen(port, '127.0.0.1')
    await once(service.server, 'listening')
    await markReady?.()
    powerMonitor.on('resume', service.checkDaily)
  }
  Menu.setApplicationMenu(null)
  win = new BrowserWindow({
    title,
    icon,
    width: 1240,
    height: 860,
    minWidth: 820,
    minHeight: 600,
    show: false,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      additionalArguments: ['--ideabook-version=' + app.getVersion()],
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: true,
    },
  })
  const wc = win.webContents
  let unsaved = true
  const trusted = (event) => event.senderFrame === wc.mainFrame && wc.getURL() === origin + '/'
  const checkUpdates = createUpdates(
    win,
    directory,
    present,
    () => !!service && !unsaved,
    cfg.autoCheck !== false,
    () => service?.online() === true,
  )
  ipcMain.on('draft-state', (event, dirty) => {
    if (trusted(event) && typeof dirty === 'boolean') unsaved = dirty
  })
  ipcMain.handle('check-updates', async (event) => {
    if (trusted(event)) await checkUpdates()
  })
  wc.session.setPermissionRequestHandler((contents, permission, callback) => {
    callback(contents === wc && contents.getURL() === origin + '/' && permission === 'notifications')
  })
  wc.session.setPermissionCheckHandler((c, permission) => c === wc && permission === 'notifications')
  wc.on('will-navigate', (event, url) => {
    if (url !== origin + '/') event.preventDefault()
  })
  wc.on('will-attach-webview', (event) => event.preventDefault())
  wc.setWindowOpenHandler(({ url }) => {
    if (URL.canParse(url)) {
      const dest = new URL(url)
      if (['http:', 'https:'].includes(dest.protocol) && !dest.username && !dest.password) {
        if (service && !service.online()) return { action: 'deny' }
        void dialog
          .showMessageBox(win, {
            type: 'question',
            buttons: ['取消', '在浏览器打开'],
            defaultId: 0,
            cancelId: 0,
            message: '打开外部链接？',
            detail: dest.href.slice(0, 350),
          })
          .then(({ response }) => {
            if (response === 1) return shell.openExternal(dest.href)
          })
          .catch(() => {})
      }
    }
    return { action: 'deny' }
  })
  ipcMain.handle('auth-browser', async (event, url) => {
    if (event.senderFrame !== wc.mainFrame || wc.getURL() !== origin + '/' || typeof url !== 'string')
      return false
    const target = new URL(url)
    if (service && !service.online()) return false
    if (
      target.origin !== 'https://auth.openai.com' ||
      target.pathname !== '/api/accounts/authorize' ||
      target.username ||
      target.password ||
      target.searchParams.get('redirect_uri') !== origin + '/auth/callback'
    )
      return false
    await shell.openExternal(target.href)
    return true
  })
  wc.on('will-prevent-unload', (event) => {
    const leave = dialog.showMessageBoxSync(win, {
      buttons: ['继续编辑', '放弃草稿并退出'],
      cancelId: 0,
      defaultId: 0,
      type: 'warning',
      message: '还有未保存的草稿，确认离开？',
    })
    if (leave === 1) event.preventDefault()
    else {
      quitting = false
      present()
    }
  })
  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      win.hide()
    }
  })
  tray = new Tray(icon)
  tray.setToolTip('IdeaBook · 双击打开笔记')
  tray.on('double-click', () => present())
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 IdeaBook', click: () => present() },
      { label: '每日灵感', click: () => present(true) },
      { label: '检查更新', click: () => void checkUpdates() },
      { label: '打开笔记所在文件夹', click: () => void shell.openPath(directory) },
      { type: 'separator' },
      {
        label: '登录 Windows 后启动',
        type: 'checkbox',
        enabled: app.isPackaged,
        checked: app.isPackaged && app.getLoginItemSettings({ args: ['--tray'] }).openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--tray'] }),
      },
      { label: '退出 IdeaBook', click: () => app.quit() },
    ]),
  )
  await win.loadURL(origin + '/')
  ready = true
  if (!process.argv.includes('--tray')) present()
}
