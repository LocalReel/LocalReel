'use strict'

/**
 * The boot window's page.
 *
 * It is a `file://` document, not a route on the server, because it exists for
 * the time before the server can answer — the moment the old shell showed an
 * empty rectangle. It therefore carries its own CSP in a meta tag, allows no
 * inline script and no remote anything, and talks to the shell through the four
 * functions the preload exposes.
 */

const { contextBridge, ipcRenderer } = require('electron')

const listeners = {
  status: new Set(),
  failure: new Set(),
  theme: new Set(),
}

ipcRenderer.on('localreel:boot-status', (_event, payload) => {
  for (const listener of listeners.status) listener(payload)
})
ipcRenderer.on('localreel:boot-failure', (_event, payload) => {
  for (const listener of listeners.failure) listener(payload)
})
ipcRenderer.on('localreel:theme', (_event, payload) => {
  for (const listener of listeners.theme) listener(payload)
})

const subscribe = set => callback => {
  set.add(callback)
  return () => set.delete(callback)
}

contextBridge.exposeInMainWorld('localreel', {
  /**
   * The page tells the shell how far along boot is: `probing` (looking for a
   * server that is already running), `starting` (waiting for the one we
   * launched), `ready`.
   */
  onStatus: subscribe(listeners.status),
  onFailure: subscribe(listeners.failure),
  onTheme: subscribe(listeners.theme),

  /** Try again after a failure — the shell re-runs the whole boot sequence. */
  retry: () => ipcRenderer.send('localreel:boot-retry'),

  /** Show the log directory in the system file manager. */
  openLogs: () => ipcRenderer.send('localreel:open-logs'),

  /** Quit from the failure screen. */
  quit: () => ipcRenderer.send('localreel:quit'),

  /**
   * Called by the app once it knows which theme is active, so the window frame
   * and the overlay's window buttons match the page instead of flashing a
   * different colour behind it.
   */
  setTheme: colors => ipcRenderer.send('localreel:set-theme', colors),

  platform: process.platform,

  /**
   * How much room the system draws its own window buttons into, so the page can
   * keep its top bar clear of them.
   *
   * `titleBarStyle: 'hidden'` leaves the buttons floating over the page. On
   * Windows they occupy three 46px caption buttons on the right; on macOS the
   * traffic lights sit on the left. The page cannot measure them, and neither
   * can the main process through an API, so this is the one place that knows.
   */
  titleBarInset:
    process.platform === 'win32'
      ? { left: 0, right: 138 }
      : process.platform === 'darwin'
        ? { left: 78, right: 0 }
        : { left: 0, right: 0 },
})

/**
 * Narrow desktop capabilities for the trusted local app page.
 *
 * Only the window that is showing this installation's own loopback server gets
 * the bridge. A remote page loaded into the same window receives nothing, and
 * the main process re-checks the sender before opening any native dialog.
 */
const originArg = process.argv.find(arg => arg.startsWith('--localreel-app-origin='))
const trustedOrigin = originArg ? originArg.slice('--localreel-app-origin='.length) : null

function isTrustedAppPage() {
  if (!trustedOrigin) return false
  try {
    return window.location.origin === trustedOrigin
  } catch {
    return false
  }
}

if (isTrustedAppPage()) {
  const updateListeners = new Set()
  ipcRenderer.on('localreel:update-state', (_event, payload) => {
    for (const listener of updateListeners) listener(payload)
  })

  contextBridge.exposeInMainWorld('localreelDesktop', {
    interfaceStore: {
      read: () => ipcRenderer.invoke('localreel:interface-read'),
      save: (expected, value) => ipcRenderer.invoke('localreel:interface-save', expected, value),
      workspaceRead: () => ipcRenderer.invoke('localreel:workspace-read'),
      workspaceSave: value => ipcRenderer.invoke('localreel:workspace-save', value),
      onChange: callback => {
        const listener = () => callback()
        ipcRenderer.on('localreel:interface-change', listener)
        return () => ipcRenderer.removeListener('localreel:interface-change', listener)
      },
    },
    /** Ask the OS for one folder; resolves to an absolute path or null. */
    pickFolder: () => ipcRenderer.invoke('localreel:pick-folder'),
    /** Ask the OS for local video files; resolves to absolute paths. */
    pickFiles: () => ipcRenderer.invoke('localreel:pick-files'),
    background: value => ipcRenderer.invoke('localreel:background', value),
    appPaths: () => ipcRenderer.invoke('localreel:app-paths'),
    changeStorage: (key, cancel) => ipcRenderer.invoke('localreel:change-storage', key, cancel),
    toggleFullscreen: () => ipcRenderer.invoke('localreel:toggle-fullscreen'),
    openWindow: target => ipcRenderer.invoke('localreel:open-window', target),
    platform: process.platform,
    update: process.platform === 'win32' && process.arch === 'x64' ? {
      status: () => ipcRenderer.invoke('localreel:update-status'),
      check: () => ipcRenderer.invoke('localreel:update-check'),
      download: () => ipcRenderer.invoke('localreel:update-download'),
      cancelDownload: () => ipcRenderer.invoke('localreel:update-cancel'),
      chooseOffline: () => ipcRenderer.invoke('localreel:update-choose-offline'),
      installNow: () => ipcRenderer.invoke('localreel:update-install'),
      setCheckFrequency: frequency =>
        ipcRenderer.invoke('localreel:update-set-frequency', frequency),
      onState: callback => {
        updateListeners.add(callback)
        return () => updateListeners.delete(callback)
      },
    } : undefined,
  })
}
