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
const { writeFile } = require('node:fs/promises')

const { ensureServer, stopServer } = require('./server')
const { isSameOrigin, startUrl, logsDirectory } = require('./navigation')
const design = require('./design/tokens.cjs')

let serverChild = null
let stopping = false
let bootWindow = null
let appWindow = null
let booting = false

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
  return window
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
  if (booting) return
  booting = true
  send('localreel:boot-status', { phase: 'probing' })

  let result
  try {
    result = await ensureServer({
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
  // The desktop edition is the administrator's window: it opens the console,
  // where sources, accounts, plugins, jobs and settings live. The console's
  // rail still reaches the consumer surfaces (Library and Reels), so an
  // administrator can watch from the same window without a second app.
  appWindow = createWindow(startUrl(result.url))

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
    if (background && appWindow && !appWindow.isDestroyed()) {
      appWindow.setBackgroundColor(background)
    }
    if (appWindow && !appWindow.isDestroyed() && process.platform !== 'linux') {
      const foreground = typeof colors.foreground === 'string' ? colors.foreground : palette().foreground
      appWindow.setTitleBarOverlay({ color: '#00000000', symbolColor: foreground, height: 56 })
    }
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (window) {
      if (window.isMinimized()) window.restore()
      window.focus()
    }
  })

  app.whenReady().then(() => {
    // Follow the desktop's theme until the page tells us otherwise.
    nativeTheme.themeSource = 'system'
    wireIpc()
    bootWindow = createBootWindow()
    void start()
  })

  app.on('window-all-closed', () => app.quit())

  // Quit is not instant when this shell owns the server: the process has to be
  // gone before the installer can replace the binary, so the first quit is
  // postponed until the child exits.
  app.on('before-quit', event => {
    if (stopping || !serverChild) return
    event.preventDefault()
    stopping = true
    log('stopping the server before quitting')
    void stopServer(serverChild).then(stopped => {
      log(stopped ? 'server stopped' : 'server did not stop in time')
      app.quit()
    })
  })
}
