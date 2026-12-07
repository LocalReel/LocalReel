'use strict'

/**
 * Finding, starting and stopping the LocalReel server.
 *
 * The shell deliberately does not own the library: the server is a separate
 * process with its own data directory, so the same installation can be reached
 * from the window, from a browser, and from a phone on the network. This module
 * only decides which server the window should talk to and whether the shell is
 * responsible for stopping it.
 */

const { spawn } = require('node:child_process')
const path = require('node:path')
const { readFileSync } = require('node:fs')

/**
 * The server's own default. It must match `[server] port` in the core config,
 * otherwise the window looks at a port nothing is listening on, starts a second
 * server of its own, and two processes end up sharing one database.
 */
const DEFAULT_PORT = 3001

/**
 * The development port. `localreel-core/scripts/dev.ps1` listens here, so a
 * window opened from a checkout finds the dev server instead of starting one.
 */
const DEV_PORT = 3101

const HEALTH_PATH = '/api/v1/health'

/** Where the server keeps its configuration, when it is a packaged install. */
function configCandidates(env = process.env) {
  const candidates = []
  if (env.LOCALREEL_CONFIG) candidates.push(env.LOCALREEL_CONFIG)
  if (env.LOCALREEL_DATA_DIR) candidates.push(path.join(env.LOCALREEL_DATA_DIR, 'localreel.toml'))
  if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, 'LocalReel', 'localreel.toml'))
  if (env.XDG_CONFIG_HOME) candidates.push(path.join(env.XDG_CONFIG_HOME, 'localreel', 'localreel.toml'))
  return candidates
}

/**
 * The `[server] port` in a config file, without a TOML parser.
 *
 * Only the one key is needed, and the file is optional: an unreadable or
 * mangled file must not stop the window from opening.
 */
function portFromConfig(file) {
  if (!file) return null
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  let section = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const header = line.match(/^\[([^\]]+)\]$/)
    if (header) {
      section = header[1].trim()
      continue
    }
    if (section !== 'server') continue
    const pair = line.match(/^port\s*=\s*(\d+)\s*(?:#.*)?$/)
    if (pair) {
      const port = Number.parseInt(pair[1], 10)
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port
    }
  }
  return null
}

/**
 * Ports worth probing before starting anything of our own, in order.
 *
 * Only ports this installation could plausibly be using: the one in its own
 * config file, then the server's default. The development port is deliberately
 * absent — a window opened over a checkout must not attach itself to a dev
 * server with a different library.
 */
function candidatePorts(env = process.env) {
  if (env.LOCALREEL_PORT) return [resolvePort(env)]
  const ports = []
  for (const file of configCandidates(env)) {
    const configured = portFromConfig(file)
    if (configured) ports.push(configured)
  }
  ports.push(DEFAULT_PORT)
  return [...new Set(ports)]
}

/** Where the window should point. Relative API calls in the UI resolve here. */
function baseUrl(port) {
  return `http://127.0.0.1:${port}`
}

/** The port to try, from the environment or the product default. */
function resolvePort(env = process.env) {
  const raw = env.LOCALREEL_PORT
  if (!raw) return DEFAULT_PORT
  const port = Number.parseInt(raw, 10)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return DEFAULT_PORT
  return port
}

/**
 * Candidate server binaries, in order of preference.
 *
 * A packaged app keeps the server next to itself; a development checkout has it
 * in the Rust target directory. An explicit LOCALREEL_SERVER wins so an
 * operator can point the window at a build of their own.
 */
function serverCandidates({ env = process.env, appPath, resourcesPath } = {}) {
  const exe = process.platform === 'win32' ? 'localreel.exe' : 'localreel'
  const candidates = []
  if (env.LOCALREEL_SERVER) candidates.push(env.LOCALREEL_SERVER)
  if (resourcesPath) candidates.push(path.join(resourcesPath, 'server', exe))
  if (appPath) {
    candidates.push(path.join(path.dirname(appPath), 'server', exe))
    candidates.push(path.join(path.dirname(appPath), exe))
    // A packaged app has appPath = <install>\desktop\resources\app.asar, so the
    // server one level above `desktop\` is three levels up from the file.
    candidates.push(path.join(path.dirname(appPath), '..', '..', exe))
    // A development checkout keeps the shell in `desktop\` and the server in
    // the repository root.
    candidates.push(path.join(path.dirname(appPath), '..', exe))
  }
  candidates.push(exe)
  return candidates
}

/** One non-blocking probe. Resolves to the parsed health body, or null. */
async function probe(fetchImpl, url, timeoutMs = 1500) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(`${url}${HEALTH_PATH}`, { signal: controller.signal })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Poll until the server answers or the deadline passes.
 *
 * A freshly started server spends a moment on migrations, so "not yet" is the
 * normal answer for the first second and must not be treated as a failure.
 */
async function waitForHealth(fetchImpl, url, { attempts = 60, intervalMs = 250 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const health = await probe(fetchImpl, url)
    if (health && health.status) return health
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
  return null
}

/**
 * Start the server and wait for it.
 *
 * Resolves `{ child, spawned: true, health }` when this shell started it, and
 * `{ child: null, spawned: false, health }` when one was already running — the
 * difference matters at quit time, because the shell must not stop a server it
 * did not start.
 */
async function ensureServer({
  fetchImpl = fetch,
  env = process.env,
  appPath,
  resourcesPath,
  spawnImpl = spawn,
  attempts = 60,
  intervalMs = 250,
  log = () => {},
  onPhase = () => {},
} = {}) {
  // Attach to a server that is already running before starting one. Probing the
  // configured and development ports is what stops the window from opening a
  // second server against the database the first one is using.
  onPhase('probing')
  const ports = candidatePorts(env)
  for (const candidate of ports) {
    const candidateUrl = baseUrl(candidate)
    const existing = await probe(fetchImpl, candidateUrl)
    if (existing?.status) {
      log(`attached to an existing server on ${candidateUrl}`)
      return { child: null, spawned: false, url: candidateUrl, health: existing }
    }
  }

  const port = ports[0]
  const url = baseUrl(port)

  const candidates = serverCandidates({ env, appPath, resourcesPath })
  for (const binary of [...new Set(candidates)]) {
    onPhase('starting')
    log(`starting ${binary}`)
    let child
    try {
      child = spawnImpl(binary, ['serve'], {
        env: { ...env, LOCALREEL_PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      log(`could not start ${binary}: ${error.message}`)
      continue
    }
    let failed = false
    // Keep the error listener for the child's full lifetime: errors are not
    // necessarily accompanied by exit (ENOENT, EACCES in particular).
    child.on('error', error => {
      failed = true
      log(`could not start ${binary}: ${error.message}`)
    })
    child.once('exit', () => { failed = true })
    child.stdout?.on('data', chunk => log(String(chunk).trimEnd()))
    child.stderr?.on('data', chunk => log(String(chunk).trimEnd()))
    onPhase('connecting')
    for (let attempt = 0; attempt < attempts && !failed; attempt += 1) {
      const health = await probe(fetchImpl, url)
      if (health?.status && !failed) return { child, spawned: true, url, health }
      await new Promise(resolve => setTimeout(resolve, intervalMs))
    }
    // Do not start another candidate while this one is still running. Let the
    // caller report the timeout and stop the owned process normally.
    if (!failed) return { child, spawned: true, url, health: null }
  }
  return { child: null, spawned: false, url, health: null }
}

/**
 * Stop a server this shell started, and resolve only once it is gone.
 *
 * ->quit is not enough: the installer replaces files on disk, so "we asked" is
 * not "it finished". The promise settles when the process exits or the grace
 * period runs out.
 */
function stopServer(child, { graceMs = 8000, kill = true } = {}) {
  if (!child || child.exitCode !== null) return Promise.resolve(true)
  return new Promise(resolve => {
    let settled = false
    const finish = stopped => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(stopped)
    }
    const timer = setTimeout(() => {
      if (kill && child.exitCode === null) child.kill('SIGKILL')
      finish(false)
    }, graceMs)
    child.once('exit', () => finish(true))
    try {
      child.kill()
    } catch {
      finish(true)
    }
  })
}

module.exports = {
  DEFAULT_PORT,
  DEV_PORT,
  baseUrl,
  candidatePorts,
  configCandidates,
  portFromConfig,
  resolvePort,
  serverCandidates,
  probe,
  waitForHealth,
  ensureServer,
  stopServer,
}
