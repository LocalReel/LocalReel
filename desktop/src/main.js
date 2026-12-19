'use strict'

/**
 * The desktop shell.
 *
 * It is a window onto the server that already exists on this machine — not a
 * second implementation of the app. Three rules follow from that:
 *
 * 1. Load http://127.0.0.1:<port>, never file://. The UI's relative API paths,
 *    its cookie session and its CSP all assume it was served by the server.
 * 2. Never stop a server this shell did not start; someone's NAS or another
 *    window may be using it.
 * 3. Before an install replaces files on disk, the window has to be gone. The
 *    server shuts itself down for that (see the update runtime in core); the
 *    shell simply follows it out instead of lingering on a dead page.
 *
 * The fourth rule is about the first second: a window that shows nothing while
 * the server is probed and started looks broken. A boot window is put on screen
 * first, reports what it is doing, and is replaced by the app when the server
 * answers.
 */

const { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { interfaceStore } = require('./interface-store')
const { resolveAppTarget } = require('./window-target')
const { writeFile } = require('node:fs/promises')

const { ensureServer, stopServer } = require('./server')
const { isSameOrigin, startUrl, logsDirectory } = require('./navigation')
const design = require('./design/tokens.cjs')
const { createUpdateService, resolveDataRoot, resolveInstallRoot } = require('./update-runtime')

let serverChild = null
const shutdown = new AbortController()
let stopping = false
let bootWindow = null
let appWindow = null
const appWindows = new Set()
let booting = false
let appOrigin = null
let updateService = null
let updateCheckTimer = null
let runtimeLease = null
let updatePromptOpen = false

const smokeArg = process.argv.find(arg => arg.startsWith('--smoke='))
const smokeFile = smokeArg ? smokeArg.slice('--smoke='.length) : null

function log(message) {
  process.stdout.write(`[shell] ${message}\n`)
}

/** The palette the window frame should use right now. */
function palette() {
  const theme = nativeTheme.shouldUseDarkColors ? 'cinema' : 'daylight'
  return design.themes[theme] ?? design.themes[design.defaultTheme]
}

function send(channel, payload) {
  if (bootWindow && !bootWindow.isDestroyed()) bootWindow.webContents.send(channel, payload)
}

function createBootWindow() {
  const window = new BrowserWindow({
    width: 520,
    height: 300,
    // Not resizable: it exists for a second, and a resizable frame would let
    // someone drag a window that is about to be replaced.
    resizable: false,
    maximizable: false,
    minimizable: true,
    show: false,
    frame: true,
    backgroundColor: palette().background,
    title: 'LocalReel',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  })

  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    bootWindow = null
  })

  // The boot page is local and self-contained: it may not navigate anywhere.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())

  void window.loadFile(path.join(__dirname, 'boot', 'boot.html'))
  return window
}

function createWindow(url) {
  const colors = palette()
  appOrigin = new URL(url).origin
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: colors.background,
    show: false,
    autoHideMenuBar: true,
    title: 'LocalReel',
    // The OS title bar is replaced by the app's own; the window buttons stay,
    // drawn over the page at the height of the top bar the UI already has.
    titleBarStyle: 'hidden',
    ...(process.platform === 'linux' ? {} : { titleBarOverlay: overlayFor(colors) }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [`--localreel-app-origin=${appOrigin}`],
    },
  })

  window.once('ready-to-show', () => window.show())

  // A link in the UI must not turn the shell into a browser: no navigation
  // away from the library, no new Electron windows.
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) void shell.openExternal(target)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, target) => {
    if (!isSameOrigin(target, url)) {
      event.preventDefault()
      if (/^https?:/i.test(target)) void shell.openExternal(target)
    }
  })

  void window.loadURL(url)
  appWindows.add(window)
  window.on('closed', () => {
    appWindows.delete(window)
    if (appWindow === window) {
      appWindow = [...appWindows].find(candidate => !candidate.isDestroyed()) ?? null
    }
  })
  return window
}

/** Open another window on the same trusted loopback app, optionally at a route. */
function createAppWindow(target = '/') {
  if (!appOrigin) return null
  const url = resolveAppTarget(appOrigin, target)
  if (!url) return null
  return createWindow(url)
}

/**
 * The window-button strip: transparent so the page's own top bar shows through,
 * with the symbols the palette needs to stay legible.
 */
function overlayFor(colors) {
  const dark = nativeTheme.shouldUseDarkColors
  return {
    color: '#00000000',
    symbolColor: dark ? colors.foreground : colors.foreground,
    height: 56,
  }
}

/** Ask the server to stop, then replace the boot window with the app. */
async function start() {
  if (booting || shutdown.signal.aborted) return
  booting = true
  send('localreel:boot-status', { phase: 'probing' })

  let result
  try {
    if (serverChild) {
      if (!await stopServer(serverChild)) throw new Error('Previous Core is still stopping. Retry shortly.')
      serverChild = null
    }
    result = await ensureServer({
      signal: shutdown.signal,
      onSpawn: child => { serverChild = child },
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
      log,
      onPhase: phase => send('localreel:boot-status', { phase }),
    })
  } catch (error) {
    booting = false
    send('localreel:boot-failure', {
      message: String(error?.message ?? error),
      detail: null,
    })
    return
  }
  if (shutdown.signal.aborted) return
  serverChild = result.spawned ? result.child : null
  booting = false

  if (!result.health) {
    send('localreel:boot-failure', {
      message:
        `No server answered at ${result.url}. Start LocalReel once from the Start menu, ` +
        'or set LOCALREEL_SERVER to a server binary.',
      detail: `data: ${result.dataDir ?? '(unknown)'}\nlogs: ${logsDirectory()}`,
    })
    return
  }

  log(`server ${result.health.version} is ${result.health.status} at ${result.url}`)
  // The recovery entry bypasses the selected interface on this launch only.
  appWindow = createWindow(startUrl(result.url, process.argv))

  if (bootWindow && !bootWindow.isDestroyed()) {
    bootWindow.close()
    bootWindow = null
  }

  // The server going away is either a crash or an install taking the files. In
  // both cases a window pointing at nothing is worse than no window, and during
  // an install staying open would hold up the replacement.
  if (serverChild) {
    serverChild.once('exit', code => {
      log(`server exited (${code}); closing the window`)
      if (!stopping) app.quit()
    })
  }

  if (smokeFile) {
    // Smoke captures the app window, after the boot window has gone.
    appWindow.webContents.once('did-finish-load', async () => {
      await new Promise(resolve => setTimeout(resolve, 2500))
      try {
        const image = await appWindow.webContents.capturePage()
        await writeFile(smokeFile, image.toPNG())
        log(`smoke screenshot written to ${smokeFile}`)
      } catch (error) {
        log(`smoke capture failed: ${error}`)
        process.exitCode = 1
      } finally {
        app.quit()
      }
    })
  }

  return appWindow
}

function wireIpc() {
  ipcMain.on('localreel:boot-retry', () => {
    log('retry requested from the boot window')
    void start()
  })
  ipcMain.on('localreel:open-logs', () => {
    void shell.openPath(logsDirectory())
  })
  ipcMain.on('localreel:quit', () => app.quit())

  // The app reports the colours it is actually painting with, so the frame and
  // the window buttons match the page instead of the desktop's theme guess.
  ipcMain.on('localreel:set-theme', (_event, colors) => {
    if (!colors || typeof colors !== 'object') return
    const background = typeof colors.background === 'string' ? colors.background : null
    const senderWindow = BrowserWindow.fromWebContents(_event.sender)
    const target = senderWindow && !senderWindow.isDestroyed() ? senderWindow : appWindow
    if (background && target && !target.isDestroyed()) {
      target.setBackgroundColor(background)
    }
    if (target && !target.isDestroyed() && process.platform !== 'linux') {
      const foreground = typeof colors.foreground === 'string' ? colors.foreground : palette().foreground
      target.setTitleBarOverlay({ color: '#00000000', symbolColor: foreground, height: 56 })
    }
  })

  const trustedSender = event => {
    if (!appOrigin) return false
    try {
        return event.senderFrame === event.sender.mainFrame &&
          appWindows.has(BrowserWindow.fromWebContents(event.sender)) &&
          new URL(event.senderFrame.url).origin === appOrigin
    } catch {
      return false
    }
  }

  const interfaces = interfaceStore(app.getPath('userData'))
  ipcMain.handle('localreel:interface-read', event => {
    if (!trustedSender(event)) throw new Error('Unavailable')
    return interfaces.read()
  })
  ipcMain.handle('localreel:interface-save', (event, expected, value) => {
    if (!trustedSender(event) || !interfaces.save(expected, value)) return false
    for (const other of appWindows) {
      if (!other.isDestroyed() && other.webContents !== event.sender) {
        other.webContents.send('localreel:interface-change')
      }
    }
    return true
  })
  ipcMain.handle('localreel:workspace-read', event => {
    if (!trustedSender(event)) throw new Error('Unavailable')
    return interfaces.workspaceRead()
  })
  ipcMain.handle('localreel:workspace-save', (event, value) => {
    if (!trustedSender(event)) return false
    return interfaces.workspaceSave(value)
  })

  ipcMain.handle('localreel:pick-folder', async event => {
    if (!trustedSender(event)) return null
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(owner, {
      title: 'Select a folder for LocalReel',
      properties: ['openDirectory'],
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  ipcMain.handle('localreel:pick-files', async event => {
    if (!trustedSender(event)) return []
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(owner, {
      title: 'Select media files for LocalReel',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Video',
          extensions: ['mp4', 'mkv', 'webm', 'mov', 'm4v', 'avi', 'ts', 'm2ts'],
        },
        { name: 'All files', extensions: ['*'] },
      ],
    })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle('localreel:app-paths', event => {
    if (!trustedSender(event)) return null
    return {
      installRoot: resolveInstallRoot(process.env, app),
      dataRoot: resolveDataRoot(process.env, app),
      programDir: path.dirname(app.getPath('exe')),
    }
  })

  ipcMain.handle('localreel:toggle-fullscreen', event => {
    if (!trustedSender(event)) return null
    const owner = BrowserWindow.fromWebContents(event.sender)
    const target = owner && !owner.isDestroyed() ? owner : appWindow
    if (!target || target.isDestroyed()) return null
    const next = !target.isFullScreen()
    target.setFullScreen(next)
    return next
  })

  ipcMain.handle('localreel:open-window', (event, target = '/') => {
    if (!trustedSender(event)) return false
    const window = createAppWindow(typeof target === 'string' ? target : '/')
    return Boolean(window && !window.isDestroyed())
  })

  const updateEvent = event => {
    if (!trustedSender(event) || !updateService) return false
    return true
  }
  ipcMain.handle('localreel:update-status', event => {
    if (!updateEvent(event)) return null
    return updateService.getState()
  })
  ipcMain.handle('localreel:update-check', async event => {
    if (!updateEvent(event)) return null
    return updateService.check()
  })
  ipcMain.handle('localreel:update-download', async event => {
    if (!updateEvent(event)) return null
    return updateService.download()
  })
  ipcMain.handle('localreel:update-cancel', event => {
    if (!updateEvent(event)) return null
    return updateService.cancelDownload()
  })
  ipcMain.handle('localreel:update-choose-offline', async event => {
    if (!updateEvent(event)) return null
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(owner, {
      title: 'Select an offline LocalReel update package folder',
      properties: ['openDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) return updateService.getState()
    return updateService.verifyOffline(result.filePaths[0])
  })
  ipcMain.handle('localreel:update-install', async event => {
    if (!updateEvent(event) || updatePromptOpen || stopping) return null
    const pending = updateService.getState()
    if (pending.phase !== 'ready') return pending
    updatePromptOpen = true
    try {
      const zh = app.getLocale().startsWith('zh')
      const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
        type: 'question', title: 'LocalReel', defaultId: 0, cancelId: 0,
        buttons: zh ? ['稍后', '退出并更新'] : ['Later', 'Quit and update'],
        message: zh ? `安装 LocalReel ${pending.toVersion}？` : `Install LocalReel ${pending.toVersion}?`,
        detail: zh ? `将停止播放并关闭全部 ${appWindows.size} 个窗口和本机服务。` :
          `Playback will stop. All ${appWindows.size} windows and the local service will close.`,
      })
      if (response !== 1 || stopping || updateService.getState().revision !== pending.revision) {
        return updateService.getState()
      }
      const state = await updateService.installNow()
      setImmediate(() => app.quit())
      return state
    } finally {
      updatePromptOpen = false
    }
  })
  ipcMain.handle('localreel:update-set-frequency', (event, frequency) => {
    if (!updateEvent(event) || !updateService) return null
    return updateService.setCheckFrequency(frequency)
  })
}

function scheduleUpdateChecks() {
  const tick = () => {
    if (!updateService) return
    const state = updateService.getState()
    if (state.phase !== 'idle' && state.phase !== 'no_update') return
    if (!updateService.isCheckDue()) return
    void updateService.check()
  }
  setTimeout(tick, 30_000).unref?.()
  if (updateCheckTimer) clearInterval(updateCheckTimer)
  updateCheckTimer = setInterval(tick, 60 * 60 * 1000)
  updateCheckTimer.unref?.()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const window =
      appWindow && !appWindow.isDestroyed()
        ? appWindow
        : BrowserWindow.getAllWindows().find(candidate => !candidate.isDestroyed())
    if (window) {
      if (window.isMinimized()) window.restore()
      window.focus()
    }
  })

  app.whenReady().then(() => {
    // Setup holds an exclusive Windows handle during maintenance. Keep this
    // shared handle until process exit, including the owned Core's shutdown.
    const root = process.env.LOCALREEL_INSTALL_ROOT
    if (root && fs.existsSync(path.join(root, 'state', 'identity.json'))) {
      try {
        runtimeLease = fs.openSync(path.join(root, 'state', 'desktop.lock'), 'a+')
      } catch {
        dialog.showErrorBox('LocalReel', app.getLocale().startsWith('zh')
          ? '正在维护或无法访问安装目录，请稍后重试。'
          : 'Maintenance in progress or installation directory unavailable. Try again later.')
        app.quit()
        return
      }
    }
    // Follow the desktop's theme until the page tells us otherwise.
    nativeTheme.themeSource = 'system'
    if (process.platform === 'win32' && process.arch === 'x64') updateService = createUpdateService(app)
    updateService?.onChange(state => {
      for (const window of appWindows) {
        if (!window.isDestroyed()) window.webContents.send('localreel:update-state', state)
      }
    })
    if (updateService) scheduleUpdateChecks()
    wireIpc()
    bootWindow = createBootWindow()
    void start()
  })

  app.on('window-all-closed', () => app.quit())

  // Quit is not instant when this shell owns the server: the process has to be
  // gone before the installer can replace the binary, so the first quit is
  // postponed until the child exits.
  app.on('before-quit', event => {
    shutdown.abort()
    updateService?.dispose()
    if (!serverChild) return
    event.preventDefault()
    if (stopping) return
    stopping = true
    log('stopping the server before quitting')
    void stopServer(serverChild).then(stopped => {
      log(stopped ? 'server stopped' : 'server did not stop in time')
      serverChild = null
      app.quit()
    })
  })
}
