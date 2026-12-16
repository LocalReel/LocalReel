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
const crypto = require('node:crypto')
const net = require('node:net')
const path = require('node:path')
const { existsSync, readFileSync } = require('node:fs')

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
const IDENTITY_PATH = '/api/v1/desktop/identity'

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

/**
 * Extra environment for the Core child so a packaged desktop uses the FFmpeg
 * shipped with the same verified release, not whatever happens to be on PATH.
 *
 * Layout: <release>\desktop\resources\server\localreel.exe and
 * <release>\ffmpeg\bin\{ffmpeg,ffprobe}.exe. `resourcesPath` is
 * <release>\desktop\resources, so the release root is two levels up. Explicit
 * LOCALREEL_FFMPEG/LOCALREEL_FFMPEG_DIR settings still win.
 */
function bundledFfmpegEnv({ resourcesPath, env = process.env } = {}) {
  const extra = {}
  if (!resourcesPath) return extra
  if (env.LOCALREEL_FFMPEG || env.LOCALREEL_FFMPEG_DIR) return extra
  const releaseRoot = path.resolve(resourcesPath, '..', '..')
  const bin = path.join(releaseRoot, 'ffmpeg', 'bin')
  const suffix = process.platform === 'win32' ? '.exe' : ''
  const ffmpeg = path.join(bin, `ffmpeg${suffix}`)
  const ffprobe = path.join(bin, `ffprobe${suffix}`)
  if (existsSync(ffmpeg)) extra.LOCALREEL_FFMPEG = ffmpeg
  if (existsSync(ffprobe)) extra.LOCALREEL_FFPROBE = ffprobe
  return extra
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

/** One non-blocking identity probe carrying the per-launch desktop token. */
async function probeIdentity(fetchImpl, url, token, timeoutMs = 1500) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(`${url}${IDENTITY_PATH}`, {
      signal: controller.signal,
      headers: { 'x-localreel-desktop-token': token },
    })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = error => {
      server.removeListener('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.removeListener('error', onError)
      const address = server.address()
      resolve(typeof address === 'object' && address ? address.port : port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen({ port, host, exclusive: true })
  })
}

/**
 * Pick a loopback port this process can actually bind.
 *
 * The configured/default port is preferred so a browser bookmark keeps
 * working; if an unrelated server (for example an independent LocalReel
 * instance) already owns it, we move to an ephemeral port instead of attaching
 * to that server or sharing its data directory.
 */
async function findFreePort(preferredPort, { host = '127.0.0.1' } = {}) {
  if (Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort <= 65535) {
    const server = net.createServer()
    try {
      const port = await listen(server, preferredPort, host)
      server.close()
      return port
    } catch (error) {
      server.close()
      if (error?.code !== 'EADDRINUSE' && error?.code !== 'EACCES') throw error
    }
  }
  const server = net.createServer()
  try {
    const port = await listen(server, 0, host)
    server.close()
    return port
  } catch (error) {
    server.close()
    throw error
  }
}

/**
 * Is anything already listening on this loopback port?
 *
 * The OS port probe is not sufficient on Windows: a wildcard listener and a
 * 127.0.0.1 listener can both bind the same number, and then requests may land
 * on the unrelated process. Check with a real connection before choosing the
 * preferred port; when it is occupied we deliberately move to an ephemeral one.
 */
function portInUse(port, { host = '127.0.0.1', timeoutMs = 300 } = {}) {
  return new Promise(resolve => {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      resolve(false)
      return
    }
    const socket = net.connect({ port, host })
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(true))
    socket.once('error', error => {
      finish(error?.code !== 'ECONNREFUSED' && error?.code !== 'ECONNRESET')
    })
  })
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
  onSpawn = () => {},
  signal,
  freePort = findFreePort,
  portBusy = portInUse,
  token = crypto.randomBytes(24).toString('hex'),
  instanceId = crypto.randomUUID(),
} = {}) {
  // A response on the configured port is not proof of ownership: it could be
  // an independent server or an older process with a different data root. Pick
  // a port this launch can bind and start our own Core with a per-launch
  // handshake token; only that token (and the child pid/instance id) makes the
  // child our own server.
  onPhase('choosing-port')
  const ports = candidatePorts(env)
  let preferred = ports[0]
  if (await portBusy(preferred, { host: '127.0.0.1' })) {
    log(`port ${preferred} is already in use; choosing a private loopback port`)
    preferred = 0
  }
  const port = await freePort(preferred, { host: '127.0.0.1' })
  const url = baseUrl(port)

  const candidates = serverCandidates({ env, appPath, resourcesPath })
  const bundled = bundledFfmpegEnv({ resourcesPath, env })
  for (const binary of [...new Set(candidates)]) {
    signal?.throwIfAborted()
    onPhase('starting')
    log(`starting ${binary}`)
    let child
    try {
      child = spawnImpl(binary, ['serve'], {
        env: {
          ...env,
          LOCALREEL_PORT: String(port),
          LOCALREEL_DESKTOP_TOKEN: token,
          LOCALREEL_DESKTOP_INSTANCE_ID: instanceId,
          ...bundled,
        },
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
    onSpawn(child)
    child.stdout?.on('data', chunk => log(String(chunk).trimEnd()))
    child.stderr?.on('data', chunk => log(String(chunk).trimEnd()))
    onPhase('connecting')
    for (let attempt = 0; attempt < attempts && !failed; attempt += 1) {
      signal?.throwIfAborted()
      const identity = await probeIdentity(fetchImpl, url, token)
      if (
        identity &&
        identity.product === 'localreel' &&
        identity.instance_id === instanceId &&
        String(identity.pid) === String(child.pid)
      ) {
        const health = await probe(fetchImpl, url)
        if (health?.status && !failed) {
          return { child, spawned: true, url, health, identity }
        }
      }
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
  findFreePort,
  portInUse,
  probeIdentity,
  bundledFfmpegEnv,
  configCandidates,
  portFromConfig,
  resolvePort,
  serverCandidates,
  probe,
  waitForHealth,
  ensureServer,
  stopServer,
}
