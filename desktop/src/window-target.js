'use strict'

/** Resolve a route target only when it stays on the trusted app origin. */
function resolveAppTarget(origin, target = '/') {
  if (!origin || typeof origin !== 'string' || typeof target !== 'string') return null
  try {
    const parsed = new URL(target, origin)
    if (parsed.origin !== origin) return null
    return parsed.toString()
  } catch {
    return null
  }
}

module.exports = { resolveAppTarget }
