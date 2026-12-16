'use strict'

/**
 * The parts of the shell that can be checked without a display.
 *
 * Electron is a window library; the decisions that actually break a desktop app
 * are not in it. These tests cover which server the window points at, whether
 * the shell may stop it, and the ordering that lets an installer replace files.
 */

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const {
  DEFAULT_PORT,
  baseUrl,
  bundledFfmpegEnv,
  candidatePorts,
  portInUse,
  portFromConfig,
  resolvePort,
  serverCandidates,
  probe,
  waitForHealth,
  ensureServer,
  stopServer,
} = require('../src/server')

test('shutdown during boot owns the child before its first probe and prevents fallback', async () => {
  const controller = new AbortController()
  const spawned = []
  const child = fakeChild()
  await assert.rejects(ensureServer({
    env: { LOCALREEL_SERVER: 'fixture' },
    appPath: '/fixture/app',
    freePort: async () => 43001,
    portBusy: async () => false,
    signal: controller.signal,
    spawnImpl: () => child,
    onSpawn: process => {
      spawned.push(process)
      controller.abort()
    },
    fetchImpl: () => assert.fail('probe after quit'),
  }), { name: 'AbortError' })
  assert.deepEqual(spawned, [child])
  assert.equal(await stopServer(child), true)
})

function fakeFetch(responses) {
  let index = 0
  return async () => {
    const response = responses[Math.min(index, responses.length - 1)]
    index += 1
    if (response instanceof Error) throw response
    if (response === 'nope') return { ok: false, json: async () => ({}) }
    return { ok: true, json: async () => response }
  }
}

function fakeChild() {
  const child = new EventEmitter()
  child.pid = 4242
  child.exitCode = null
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.killed = false
  child.kill = () => {
    child.killed = true
    child.exitCode = 0
    setImmediate(() => child.emit('exit', 0))
    return true
  }
  return child
}

test('the window points at loopback, not at a file', () => {
  assert.equal(baseUrl(3101), 'http://127.0.0.1:3101')
  assert.match(baseUrl(1), /^http:\/\/127\.0\.0\.1:/)
})

test('the port falls back to the default instead of trusting the environment', () => {
  assert.equal(resolvePort({}), DEFAULT_PORT)
  assert.equal(resolvePort({ LOCALREEL_PORT: '4100' }), 4100)
  assert.equal(resolvePort({ LOCALREEL_PORT: 'nonsense' }), DEFAULT_PORT)
  assert.equal(resolvePort({ LOCALREEL_PORT: '0' }), DEFAULT_PORT)
  assert.equal(resolvePort({ LOCALREEL_PORT: '70000' }), DEFAULT_PORT)
})

test('the default port matches the server\'s own configured default', () => {
  // The core config ships `[server] port = 3001`. A window that disagrees
  // probes a dead port, starts a second server, and both share one database.
  assert.equal(DEFAULT_PORT, 3001)
})

test('an occupied loopback port is detected by a real connection before binding', async () => {
  const net = require('node:net')
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '0.0.0.0', resolve)
  })
  const port = server.address().port
  try {
    assert.equal(await portInUse(port), true)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('a configured port is read from the install\'s own config file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-port-'))
  try {
    const file = path.join(dir, 'localreel.toml')
    fs.writeFileSync(
      file,
      ['# comment', '[server]', 'host = "127.0.0.1"', 'port = 4123', '', '[data]', 'dir = "data"'].join('\n'),
    )
    assert.equal(portFromConfig(file), 4123)
    // A port outside the section is not the server's.
    fs.writeFileSync(file, ['[data]', 'port = 9999'].join('\n'))
    assert.equal(portFromConfig(file), null)
    // A missing file is "no opinion", not an exception.
    assert.equal(portFromConfig(path.join(dir, 'absent.toml')), null)
    assert.equal(portFromConfig(null), null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the configured port is probed before the default one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-ports-'))
  try {
    fs.writeFileSync(path.join(dir, 'localreel.toml'), '[server]\nport = 4123\n')
    assert.deepEqual(candidatePorts({ LOCALREEL_CONFIG: path.join(dir, 'localreel.toml') }), [4123, 3001])
    // An explicit override is the only port worth trying.
    assert.deepEqual(candidatePorts({ LOCALREEL_CONFIG: path.join(dir, 'localreel.toml'), LOCALREEL_PORT: '5000' }), [5000])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a health server on the configured port is not adopted; a fresh owned Core is started', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-adopt-'))
  try {
    const file = path.join(dir, 'localreel.toml')
    fs.writeFileSync(file, '[server]\nport = 4123\n')
    const spawns = []
    const result = await ensureServer({
      env: { LOCALREEL_CONFIG: file },
      portBusy: async () => true,
      freePort: async preferred => {
        // The configured port is held by an unrelated server; move elsewhere.
        assert.equal(preferred, 0)
        return 43123
      },
      token: 'test-token',
      instanceId: 'test-instance',
      fetchImpl: async (url, options = {}) => {
        if (url.endsWith('/api/v1/desktop/identity')) {
          assert.equal(options.headers['x-localreel-desktop-token'], 'test-token')
          return {
            ok: true,
            json: async () => ({ product: 'localreel', instance_id: 'test-instance', pid: 4242 }),
          }
        }
        assert.equal(url, 'http://127.0.0.1:43123/api/v1/health')
        return { ok: true, json: async () => ({ status: 'ok', version: '0.5.9' }) }
      },
      spawnImpl: (binary, args, options) => {
        spawns.push({ binary, args, options })
        return fakeChild()
      },
      attempts: 2,
      intervalMs: 1,
    })
    assert.equal(spawns.length, 1)
    assert.equal(result.url, 'http://127.0.0.1:43123')
    assert.equal(result.spawned, true)
    assert.equal(spawns[0].options.env.LOCALREEL_PORT, '43123')
    assert.equal(spawns[0].options.env.LOCALREEL_DESKTOP_TOKEN, 'test-token')
    assert.equal(spawns[0].options.env.LOCALREEL_DESKTOP_INSTANCE_ID, 'test-instance')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('an explicit server path wins over the bundled ones', () => {
  const candidates = serverCandidates({
    env: { LOCALREEL_SERVER: 'D:/build/localreel.exe' },
    appPath: 'C:/Program Files/LocalReel/desktop/main.js',
    resourcesPath: 'C:/Program Files/LocalReel/desktop/resources',
  })
  assert.equal(candidates[0], 'D:/build/localreel.exe')
  assert.ok(candidates.some(candidate => candidate.includes('server')))
})

test('the installer layout is searched, where the server sits above the shell', () => {
  const path = require('node:path')
  const install = 'C:/Users/x/AppData/Local/Programs/LocalReel'
  const candidates = serverCandidates({ env: {}, appPath: path.join(install, 'desktop', 'main.js') })
  assert.ok(
    candidates.includes(path.join(install, 'localreel.exe')),
    'the server next to the install directory must be a candidate',
  )
})

test('the packaged layout finds the server above desktop\\', () => {
  const path = require('node:path')
  const install = 'C:/Users/x/AppData/Local/Programs/LocalReel'
  const candidates = serverCandidates({
    env: {},
    appPath: path.join(install, 'desktop', 'resources', 'app.asar'),
    resourcesPath: path.join(install, 'desktop', 'resources'),
  })
  assert.ok(
    candidates.includes(path.join(install, 'localreel.exe')),
    `the server three levels above app.asar must be a candidate, got ${candidates.join(', ')}`,
  )
})

test('a probe that times out is a miss, not an exception', async () => {
  const fetchImpl = fakeFetch([new Error('ECONNREFUSED')])
  assert.equal(await probe(fetchImpl, 'http://127.0.0.1:1'), null)
})

test('waiting tolerates "not yet" and returns the first real answer', async () => {
  const fetchImpl = fakeFetch([new Error('not yet'), 'nope', { status: 'ok' }])
  const health = await waitForHealth(fetchImpl, 'http://127.0.0.1:3101', {
    attempts: 5,
    intervalMs: 1,
  })
  assert.equal(health.status, 'ok')
})

test('waiting gives up when the server never answers', async () => {
  const fetchImpl = fakeFetch([new Error('no')])
  const health = await waitForHealth(fetchImpl, 'http://127.0.0.1:3101', {
    attempts: 3,
    intervalMs: 1,
  })
  assert.equal(health, null)
})

test('a server whose identity or pid does not match this launch is never treated as owned', async () => {
  const child = fakeChild()
  const result = await ensureServer({
    freePort: async () => 43124,
    token: 'test-token',
    instanceId: 'test-instance',
    fetchImpl: async url => {
      if (url.endsWith('/api/v1/desktop/identity')) {
        return {
          ok: true,
          json: async () => ({ product: 'localreel', instance_id: 'someone-else', pid: 9999 }),
        }
      }
      return { ok: true, json: async () => ({ status: 'ok', version: '0.5.6' }) }
    },
    spawnImpl: () => child,
    attempts: 2,
    intervalMs: 1,
  })
  assert.equal(result.spawned, true)
  assert.equal(result.child, child)
  assert.equal(result.health, null, 'a foreign health response must not make it attach')
})

test('a server the shell started is tracked so it can be stopped', async () => {
  const child = fakeChild()
  const result = await ensureServer({
    freePort: async () => 43125,
    token: 'test-token',
    instanceId: 'test-instance',
    fetchImpl: async url => {
      if (url.endsWith('/api/v1/desktop/identity')) {
        return {
          ok: true,
          json: async () => ({ product: 'localreel', instance_id: 'test-instance', pid: 4242 }),
        }
      }
      return { ok: true, json: async () => ({ status: 'ok', version: '0.5.9' }) }
    },
    spawnImpl: () => child,
    attempts: 5,
    intervalMs: 1,
  })
  assert.equal(result.spawned, true)
  assert.equal(result.child, child)
})

test('stopping resolves only after the process is gone', async () => {
  const child = fakeChild()
  const stopped = await stopServer(child)
  assert.equal(stopped, true)
  assert.equal(child.killed, true)
})

test('a server that ignores the request is killed, and that is reported', async () => {
  const child = new EventEmitter()
  child.exitCode = null
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.kill = signal => {
    child.signals = (child.signals || []).concat(signal || 'SIGTERM')
    return true
  }
  const stopped = await stopServer(child, { graceMs: 10 })
  assert.equal(stopped, false)
  // Asked politely first, then forced: the installer cannot wait forever.
  assert.deepEqual(child.signals, ['SIGTERM', 'SIGKILL'])
})

test('spawn errors fall back to the next candidate without an uncaught error', async () => {
  const tried = []
  let started = false
  const result = await ensureServer({
    env: { LOCALREEL_SERVER: 'missing-server' },
    resourcesPath: '/resources',
    freePort: async () => 43126,
    token: 'test-token',
    instanceId: 'spawn-test',
    fetchImpl: async url => {
      if (url.endsWith('/api/v1/desktop/identity')) {
        if (!started) return { ok: false, json: async () => ({}) }
        return {
          ok: true,
          json: async () => ({ product: 'localreel', instance_id: 'spawn-test', pid: 4242 }),
        }
      }
      return { ok: started, json: async () => ({ status: 'ok' }) }
    },
    spawnImpl: binary => {
      tried.push(binary)
      const child = fakeChild()
      if (tried.length === 1) queueMicrotask(() => child.emit('error', new Error('ENOENT')))
      else started = true
      return child
    },
    attempts: 2,
    intervalMs: 1,
  })
  assert.equal(tried.length, 2)
  assert.equal(result.health.status, 'ok')
})

test('all failed candidates produce a friendly unavailable result', async () => {
  const result = await ensureServer({
    env: {},
    fetchImpl: fakeFetch(['nope']),
    spawnImpl: () => { throw new Error('EACCES') },
  })
  assert.equal(result.child, null)
  assert.equal(result.health, null)
  assert.equal(result.spawned, false)
})

test('early process exit falls back to the next candidate', async () => {
  let count = 0
  const result = await ensureServer({
    env: { LOCALREEL_SERVER: 'exits-early' },
    freePort: async () => 43127,
    token: 'test-token',
    instanceId: 'exit-test',
    fetchImpl: async url => {
      if (url.endsWith('/api/v1/desktop/identity')) {
        if (count <= 1) return { ok: false, json: async () => ({}) }
        return {
          ok: true,
          json: async () => ({ product: 'localreel', instance_id: 'exit-test', pid: 4242 }),
        }
      }
      return { ok: count > 1, json: async () => ({ status: 'ok' }) }
    },
    spawnImpl: () => {
      count++
      const child = fakeChild()
      if (count === 1) queueMicrotask(() => child.emit('exit', 1))
      return child
    },
    attempts: 2,
    intervalMs: 1,
  })
  assert.equal(count, 2)
  assert.equal(result.health.status, 'ok')
})

test('navigation compares exact origins rather than URL prefixes', () => {
  const { isSameOrigin } = require('../src/navigation')
  const base = 'http://127.0.0.1:3101'
  assert.equal(isSameOrigin(base + '/watch/1', base), true)
  for (const target of ['http://127.0.0.1:31010', 'http://127.0.0.1:3101@evil.example', 'https://127.0.0.1:3101', 'javascript:alert(1)', 'invalid']) {
    assert.equal(isSameOrigin(target, base), false, target)
  }
})

test('the desktop window opens the consumer home, not the admin console', () => {
  const { startUrl } = require('../src/navigation')
  // A normal user should land on their own library without ever seeing the
  // administration console. Management stays reachable from settings.
  assert.equal(startUrl('http://127.0.0.1:3101'), 'http://127.0.0.1:3101/')
  assert.equal(startUrl('http://127.0.0.1:3101/'), 'http://127.0.0.1:3101/')
  assert.equal(startUrl('https://nas.local:3001'), 'https://nas.local:3001/')
})

test('a packaged desktop points Core at the FFmpeg shipped in the same release', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-ffmpeg-'))
  const release = path.join(root, 'release')
  const resources = path.join(release, 'desktop', 'resources')
  const bin = path.join(release, 'ffmpeg', 'bin')
  fs.mkdirSync(bin, { recursive: true })
  const ffmpeg = path.join(bin, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  const ffprobe = path.join(bin, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
  fs.writeFileSync(ffmpeg, 'fake')
  fs.writeFileSync(ffprobe, 'fake')
  try {
    const extra = bundledFfmpegEnv({ resourcesPath: resources, env: {} })
    assert.equal(extra.LOCALREEL_FFMPEG, ffmpeg)
    assert.equal(extra.LOCALREEL_FFPROBE, ffprobe)
    // An explicit operator setting still wins and is never overwritten.
    assert.deepEqual(
      bundledFfmpegEnv({ resourcesPath: resources, env: { LOCALREEL_FFMPEG: 'D:\\tools\\ffmpeg.exe' } }),
      {},
    )
    // A dev checkout without the shipped folder adds nothing.
    assert.deepEqual(bundledFfmpegEnv({ resourcesPath: path.join(root, 'nothing'), env: {} }), {})
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('stopping nothing is a success, not an error', async () => {
  assert.equal(await stopServer(null), true)
  const already = fakeChild()
  already.exitCode = 0
  assert.equal(await stopServer(already), true)
})
