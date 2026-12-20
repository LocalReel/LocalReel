'use strict'

const fs = require('node:fs')
const path = require('node:path')

// Keep the preference in the desktop profile. Browser storage is tied to a
// port, and the server might also be accessed from a phone or another PC.
function backgroundMode(profile, createTray) {
  const file = path.join(profile, 'background.json')
  let tray = null

  function dispose() {
    tray?.destroy()
    tray = null
  }

  try {
    if (JSON.parse(fs.readFileSync(file, 'utf8'))?.enabled === true) tray = createTray()
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Background mode unavailable:', error.message)
  }

  function enabled() {
    return Boolean(tray && !tray.isDestroyed())
  }

  function set(next) {
    if (typeof next !== 'boolean') throw new TypeError('Expected a boolean')
    if (next === enabled()) return next
    if (next) tray = createTray()
    try {
      fs.writeFileSync(file + '.tmp', JSON.stringify({ enabled: next }), { mode: 0o600, flush: true })
      fs.renameSync(file + '.tmp', file)
    } catch (error) {
      if (next) dispose()
      throw error
    }
    if (!next) dispose()
    return next
  }

  function close(event, window, windows, quitting) {
    if (quitting || !enabled() || windows.size !== 1 || !windows.has(window)) return
    event.preventDefault()
    window.hide()
  }

  return { enabled, set, close, dispose }
}

module.exports = { backgroundMode }
