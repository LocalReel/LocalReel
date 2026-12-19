'use strict'

/**
 * Navigation rules for the desktop shell.
 *
 * The shell has one window and one origin. A link that would leave the origin
 * is handed to the system browser instead of replacing the app; everything else
 * stays inside the window so the cookie session and CSP keep working.
 */

function isSameOrigin(target, base) {
  try {
    const parsed = new URL(target)
    return /^https?:$/.test(parsed.protocol) && parsed.origin === new URL(base).origin
  } catch {
    return false
  }
}

/**
 * Where the window opens.
 *
 * The desktop application is a local-first player, not the administrator
 * console. The first open shows the local onboarding on the consumer home;
 * management remains a secondary destination inside settings.
 */
function startUrl(baseUrl, args = []) {
  const trimmed = String(baseUrl).replace(/\/+$/, '')
  return args.includes('--recover-ui') ? `${trimmed}/?recover-ui=1` : `${trimmed}/`
}

/**
 * Where the boot window points someone when it fails.
 *
 * The server writes its rolling logs to a per-platform data directory; the
 * shell only has to know where that is, not how it is laid out inside.
 */
function logsDirectory(env = process.env) {
  if (env.LOCALREEL_LOG_DIR) return env.LOCALREEL_LOG_DIR

  const os = require('node:os')
  const path = require('node:path')
  const home = os.homedir()

  if (process.platform === 'win32') {
    const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
    return path.join(roaming, 'LocalReel', 'logs')
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Logs', 'LocalReel')
  }
  const state = env.XDG_STATE_HOME || path.join(home, '.local', 'state')
  return path.join(state, 'localreel', 'logs')
}

module.exports = { isSameOrigin, startUrl, logsDirectory }
