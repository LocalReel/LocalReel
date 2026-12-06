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
 * The desktop edition is the administrator's client, so it opens the console.
 * The console's rail still reaches the consumer pages (library and reels), which
 * is why this is a route and not a separate build.
 */
function startUrl(baseUrl) {
  const trimmed = String(baseUrl).replace(/\/+$/, '')
  return `${trimmed}/admin`
}

module.exports = { isSameOrigin, startUrl }