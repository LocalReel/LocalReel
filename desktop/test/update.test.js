'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const { UpdateService } = require('../src/update')

const MANIFEST_URL = 'https://updates.invalid/desktop-update-v2.json'
const SIGNATURE = 'ab'.repeat(64)
const SETUP_BYTES = Buffer.alloc(4096, 7)
const SETUP_NAME = 'LocalReel-Setup-0.6.0-windows-x64.exe'

test('a check from a second window preserves the verified installer', async () => {
  const { service } = makeService()
  await service.check()
  const ready = await service.download()
  assert.equal(ready.phase, 'ready')
  assert.deepEqual(await service.check(), ready)
})

test('cancelling during final verification prevents the ready transition', async () => {
  const { service } = makeService({ verifyUpdate: async ({ setupPath }) => {
    if (setupPath) service.cancelDownload()
  } })
  await service.check()
  const state = await service.download()
  assert.equal(state.phase, 'download_cancelled')
  assert.equal(state.readySetupPath, null)
})

test('a stalled Setup request times out and a later retry succeeds', async () => {
  const { service } = makeService()
  await service.check()
  const fetch = service.fetchImpl
  service.fetchTimeoutMs = 60
  service.fetchImpl = (_, { signal }) => new Promise((_, reject) => {
    signal.throwIfAborted()
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  assert.equal((await service.download()).errorCode, 'update.network')
  service.fetchImpl = fetch
  service.fetchTimeoutMs = 30000
  assert.equal((await service.download()).phase, 'ready')
})

test('a signed same-version result clears stale assets and shows no update', async () => {
  const { service } = makeService({ verifyUpdate: async () => { throw new Error('version is not newer') } })
  const result = await service.check()
  assert.equal(result.phase, 'no_update')
  assert.equal(result.asset, null)
  assert.equal(result.errorCode, null)
})

test('metadata timeout actually aborts a stalled request', async () => {
  const { service } = makeService({
    options: { fetchTimeoutMs: 20 },
    fetchImpl: (_, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }),
  })
  assert.equal((await service.check()).errorCode, 'update.network')
})

test('a changed offline installer is refused on the last check, without spawning', async () => {
  const { service, stateDir, installs } = makeService({
    verifyUpdate: async ({ setupPath }) => {
      if (!fs.readFileSync(setupPath).equals(SETUP_BYTES)) throw new Error('sha256 changed')
    },
  })
  fs.writeFileSync(path.join(stateDir, 'desktop-update-v2.json'), JSON.stringify(manifest()))
  const exe = path.join(stateDir, SETUP_NAME)
  fs.writeFileSync(exe, SETUP_BYTES)
  assert.equal((await service.verifyOffline(stateDir)).phase, 'ready')
  fs.writeFileSync(exe, 'replaced')
  await assert.rejects(service.installNow(), /sha256 changed/)
  assert.equal(service.getState().readySetupPath, null)
  assert.deepEqual(installs, [])
})

test('successful restart consumes the transaction, failed handoff stays retryable', async () => {
  let fail = true
  const { service, stateDir } = makeService({ install: async () => {
    if (fail) throw new Error('launch failed')
  } })
  await service.check()
  await service.download()
  await assert.rejects(service.installNow(), /launch failed/)
  assert.equal(service.getState().phase, 'ready')
  fail = false
  await service.installNow()
  assert.equal(makeService({ stateDir }).service.getState().errorCode, 'update.interrupted')
  const upgraded = makeService({ stateDir, options: { currentVersion: '0.6.0' } })
  assert.equal(upgraded.service.getState().phase, 'idle')
  assert.equal(upgraded.service.getState().readySetupPath, null)
})

function manifest(overrides = {}) {
  return {
    schema: 'desktop-update-v2',
    product: 'localreel',
    channel: 'stable',
    version: '0.6.0',
    min_from_version: '0.5.0',
    min_maintenance_protocol: 1,
    platforms: ['windows-x64'],
    target_install: 'desktop-windows-user',
    assets: [
      {
        name: SETUP_NAME,
        url: 'https://updates.invalid/LocalReel-Setup-0.6.0-windows-x64.exe',
        bytes: SETUP_BYTES.length,
        sha256: 'aa'.repeat(32),
        kind: 'setup',
      },
    ],
    signing_key_id: 'test-a',
    rollback_compat_level: 1,
    notes: 'synthetic update',
    ...overrides,
  }
}

function interruptedResponse(etag = '"release-1"', split = Math.floor(SETUP_BYTES.length / 2)) {
  let delivered = false
  const stream = new ReadableStream({
    pull(controller) {
      if (delivered) return controller.error(new Error('network dropped'))
      delivered = true
      controller.enqueue(new Uint8Array(SETUP_BYTES.subarray(0, split)))
    },
  }, { highWaterMark: 0 })
  return new Response(stream, {
    status: 200,
    headers: etag ? { etag } : {},
  })
}

function makeService(overrides = {}) {
  const stateDir = overrides.stateDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-update-test-'))
  const calls = []
  const installs = []
  const fetchImpl = overrides.fetchImpl ?? (async url => {
    if (url === MANIFEST_URL) {
      return new Response(JSON.stringify(manifest(overrides.manifestOverrides)), { status: 200 })
    }
    if (url === `${MANIFEST_URL}.sig`) return new Response(SIGNATURE, { status: 200 })
    if (url === manifest().assets[0].url) return new Response(SETUP_BYTES, { status: 200 })
    return new Response('missing', { status: 404 })
  })
  const service = new UpdateService({
    currentVersion: '0.5.29',
    stateDir,
    manifestUrl: overrides.manifestUrl ?? MANIFEST_URL,
    signingKeyId: 'test-a',
    publicKeyHex: '00'.repeat(32),
    fetchImpl,
    now: () => 1000,
    verifyUpdate: async args => {
      calls.push(args)
      if (overrides.verifyUpdate) return overrides.verifyUpdate(args)
      return { ok: true, version: '0.6.0' }
    },
    install: async setupPath => {
      installs.push(setupPath)
      if (overrides.install) return overrides.install(setupPath)
    },
    ...overrides.options,
  })
  return { service, stateDir, calls, installs }
}

test('check verifies the manifest through maintenance and reports the update', async () => {
  const { service, stateDir, calls } = makeService()
  const phases = []
  service.onChange(state => phases.push(state.phase))
  const state = await service.check()
  assert.equal(state.phase, 'update_available')
  assert.equal(state.version, undefined)
  assert.equal(state.toVersion, '0.6.0')
  assert.equal(state.fromVersion, '0.5.29')
  assert.equal(state.asset.name, SETUP_NAME)
  assert.equal(state.asset.bytes, SETUP_BYTES.length)
  assert.equal(state.notes, 'synthetic update')
  assert.equal(state.cancelable, false)
  assert.ok(state.revision >= 2)
  assert.deepEqual(calls[0].setupPath, null)
  assert.equal(fs.readFileSync(calls[0].signaturePath, 'utf8'), SIGNATURE)
  assert.ok(phases.includes('checking'))
  assert.ok(phases.includes('update_available'))
  const saved = JSON.parse(fs.readFileSync(path.join(stateDir, 'update-state.json'), 'utf8'))
  assert.equal(saved.phase, 'update_available')
  assert.equal(saved.toVersion, '0.6.0')
})

test('download verifies the Setup, persists ready state and install hands it off', async () => {
  const { service, calls, installs } = makeService()
  await service.check()
  const state = await service.download()
  assert.equal(state.phase, 'ready')
  assert.equal(state.received, SETUP_BYTES.length)
  assert.equal(state.total, SETUP_BYTES.length)
  assert.equal(state.requiresRestart, true)
  assert.equal(state.cancelable, false)
  assert.equal(calls.length, 2)
  assert.ok(calls[1].setupPath.endsWith('.part'))
  assert.equal(fs.readFileSync(state.readySetupPath).length, SETUP_BYTES.length)
  assert.equal(path.basename(state.readySetupPath), SETUP_NAME)
  assert.equal(fs.existsSync(`${state.readySetupPath}.part`), false)

  const installing = await service.installNow()
  assert.equal(installing.phase, 'installing')
  assert.deepEqual(installs, [state.readySetupPath])
})

test('download failing verification never becomes ready and removes the part file', async () => {
  let verifiedSetup = 0
  const { service } = makeService({
    verifyUpdate: async args => {
      if (args.setupPath) {
        verifiedSetup += 1
        throw new Error('setup file has sha256 mismatch')
      }
      return { ok: true }
    },
  })
  await service.check()
  const state = await service.download()
  assert.equal(state.phase, 'failed')
  assert.equal(state.errorCode, 'update.payload_mismatch')
  assert.equal(state.retryable, true)
  assert.equal(state.readySetupPath, null)
  assert.equal(verifiedSetup, 1)
  const dir = path.join(service.stateDir, 'updates', state.transactionId)
  assert.equal(fs.existsSync(path.join(dir, SETUP_NAME)), false)
  assert.equal(fs.existsSync(path.join(dir, `${SETUP_NAME}.part`)), false)
})

test('cancelling a download rejects late progress and leaves a retryable state', async () => {
  let streamController = null
  const fetchImpl = async (url, options) => {
    if (url === MANIFEST_URL) return new Response(JSON.stringify(manifest()), { status: 200 })
    if (url === `${MANIFEST_URL}.sig`) return new Response(SIGNATURE, { status: 200 })
    const stream = new ReadableStream({
      start(controller) {
        streamController = controller
        options.signal.addEventListener('abort', () => {
          try { controller.error(new Error('aborted')) } catch {}
        })
      },
    })
    return { ok: true, status: 200, body: stream }
  }
  const { service } = makeService({ fetchImpl })
  await service.check()
  const downloading = service.download()
  const deadline = Date.now() + 2000
  while (!streamController && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.ok(streamController, 'mock stream must start')
  streamController.enqueue(new Uint8Array([1, 2, 3, 4]))
  await new Promise(resolve => setTimeout(resolve, 20))
  const cancelled = service.cancelDownload()
  assert.equal(cancelled.cancelable, false)
  const finalState = await downloading
  assert.equal(finalState.phase, 'download_cancelled')
  assert.equal(finalState.errorCode, 'update.cancelled')
  assert.equal(finalState.retryable, true)
  const dir = path.join(service.stateDir, 'updates', finalState.transactionId)
  assert.equal(fs.existsSync(path.join(dir, `${SETUP_NAME}.part`)), false)
})

test('a failed check is reported without claiming the library is up to date', async () => {
  const { service } = makeService({
    verifyUpdate: async () => {
      throw new Error('signature does not match manifest')
    },
  })
  const state = await service.check()
  assert.equal(state.phase, 'failed')
  assert.equal(state.errorCode, 'update.signature_invalid')
  assert.equal(state.retryable, true)
  assert.equal(state.toVersion, null)
})

test('offline folder uses the same verification and never trusts a missing Setup', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-update-test-'))
  const packageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-offline-test-'))
  fs.writeFileSync(path.join(packageDir, 'desktop-update-v2.json'), JSON.stringify(manifest()))
  fs.writeFileSync(path.join(packageDir, 'desktop-update-v2.json.sig'), SIGNATURE)
  fs.writeFileSync(path.join(packageDir, SETUP_NAME), SETUP_BYTES)
  const { service, calls } = makeService({ stateDir })
  const state = await service.verifyOffline(packageDir)
  assert.equal(state.phase, 'ready')
  assert.equal(state.offline, true)
  assert.equal(state.requiresRestart, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].setupPath, path.join(packageDir, SETUP_NAME))

  fs.rmSync(path.join(packageDir, SETUP_NAME))
  const missing = await service.verifyOffline(packageDir)
  assert.equal(missing.phase, 'failed')
  assert.equal(missing.errorCode, 'update.offline_invalid')
  assert.equal(missing.readySetupPath, null)
})

test('reopening reads the persisted state and marks interrupted or missing transactions', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-update-test-'))
  fs.writeFileSync(path.join(stateDir, 'update-state.json'), JSON.stringify({
    product: 'localreel',
    revision: 4,
    phase: 'downloading',
    transactionId: 'tx-1',
    cancelable: true,
  }))
  const { service } = makeService({ stateDir })
  const state = service.getState()
  assert.equal(state.phase, 'failed')
  assert.equal(state.errorCode, 'update.interrupted')
  assert.equal(state.retryable, true)
  assert.equal(state.cancelable, false)

  fs.writeFileSync(path.join(stateDir, 'update-state.json'), JSON.stringify({
    product: 'localreel',
    revision: 5,
    phase: 'ready',
    readySetupPath: path.join(stateDir, 'missing.exe'),
  }))
  const second = makeService({ stateDir }).service
  const missing = second.getState()
  assert.equal(missing.phase, 'failed')
  assert.equal(missing.errorCode, 'update.payload_missing')
})

test('an interrupted download keeps a matching part and resumes with Range/If-Range', async () => {
  const assetUrl = manifest().assets[0].url
  const assetCalls = []
  const fetchImpl = async (url, options = {}) => {
    if (url === MANIFEST_URL) return new Response(JSON.stringify(manifest()), { status: 200 })
    if (url === `${MANIFEST_URL}.sig`) return new Response(SIGNATURE, { status: 200 })
    if (url === assetUrl) {
      assetCalls.push({ headers: options.headers ?? {} })
      if (assetCalls.length === 1) return interruptedResponse('"release-1"', 2048)
      return new Response(SETUP_BYTES.subarray(2048), {
        status: 206,
        headers: { 'content-range': 'bytes 2048-4095/4096', etag: '"release-1"' },
      })
    }
    return new Response('missing', { status: 404 })
  }
  const { service, calls } = makeService({ fetchImpl })
  await service.check()
  const failed = await service.download()
  assert.equal(failed.phase, 'failed')
  assert.equal(failed.resumeAvailable, true)
  assert.equal(failed.received, 2048)
  const ready = await service.download()
  assert.equal(ready.phase, 'ready')
  assert.equal(assetCalls.length, 2)
  assert.equal(assetCalls[1].headers.Range, 'bytes=2048-')
  assert.equal(assetCalls[1].headers['If-Range'], '"release-1"')
  assert.deepEqual(Array.from(fs.readFileSync(ready.readySetupPath)), Array.from(SETUP_BYTES))
  assert.equal(calls.filter(call => call.setupPath).length, 1)
})

test('a resume response with a different ETag is discarded and downloaded fresh', async () => {
  const assetUrl = manifest().assets[0].url
  const assetCalls = []
  const fetchImpl = async (url, options = {}) => {
    if (url === MANIFEST_URL) return new Response(JSON.stringify(manifest()), { status: 200 })
    if (url === `${MANIFEST_URL}.sig`) return new Response(SIGNATURE, { status: 200 })
    if (url === assetUrl) {
      assetCalls.push({ headers: options.headers ?? {} })
      if (assetCalls.length === 1) return interruptedResponse('"release-1"', 2048)
      if (assetCalls.length === 2) {
        return new Response(SETUP_BYTES.subarray(2048), {
          status: 206,
          headers: { 'content-range': 'bytes 2048-4095/4096', etag: '"release-2"' },
        })
      }
      return new Response(SETUP_BYTES, { status: 200, headers: { etag: '"release-2"' } })
    }
    return new Response('missing', { status: 404 })
  }
  const { service } = makeService({ fetchImpl })
  await service.check()
  await service.download()
  const ready = await service.download()
  assert.equal(ready.phase, 'ready')
  assert.equal(assetCalls.length, 3)
  assert.equal(assetCalls[1].headers.Range, 'bytes=2048-')
  assert.equal(assetCalls[2].headers.Range, undefined)
  assert.equal(fs.readFileSync(ready.readySetupPath).length, SETUP_BYTES.length)
})

test('a response without ETag discards the partial file instead of promising resume', async () => {
  const assetUrl = manifest().assets[0].url
  const assetCalls = []
  const fetchImpl = async (url, options = {}) => {
    if (url === MANIFEST_URL) return new Response(JSON.stringify(manifest()), { status: 200 })
    if (url === `${MANIFEST_URL}.sig`) return new Response(SIGNATURE, { status: 200 })
    if (url === assetUrl) {
      assetCalls.push({ headers: options.headers ?? {} })
      if (assetCalls.length === 1) return interruptedResponse(null, 1024)
      return new Response(SETUP_BYTES, { status: 200 })
    }
    return new Response('missing', { status: 404 })
  }
  const { service } = makeService({ fetchImpl })
  await service.check()
  const failed = await service.download()
  assert.equal(failed.phase, 'failed')
  assert.equal(failed.resumeAvailable, false)
  const dir = path.join(service.stateDir, 'updates', failed.transactionId)
  assert.equal(fs.existsSync(path.join(dir, `${SETUP_NAME}.part`)), false)
  const ready = await service.download()
  assert.equal(ready.phase, 'ready')
  assert.equal(assetCalls.length, 2)
  assert.equal(assetCalls[1].headers.Range, undefined)
  assert.equal(fs.readFileSync(ready.readySetupPath).length, SETUP_BYTES.length)
})

test('check frequency defaults to manual, persists, and schedules daily or weekly checks', async () => {
  let now = 1000
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-update-test-'))
  const { service } = makeService({ stateDir, options: { now: () => now } })
  assert.equal(service.getState().checkFrequency, 'manual')
  assert.equal(service.isCheckDue(), false)
  assert.throws(() => service.setCheckFrequency('hourly'))
  assert.equal(service.setCheckFrequency('daily').checkFrequency, 'daily')
  assert.equal(service.isCheckDue(), true, 'a never-checked service is due')
  await service.check()
  assert.equal(service.getState().phase, 'update_available')
  assert.equal(service.isCheckDue(), false)
  now = 1000 + 86_399
  assert.equal(service.isCheckDue(), false)
  now = 1000 + 86_400
  assert.equal(service.isCheckDue(), true)

  const reopened = makeService({ stateDir, options: { now: () => now } }).service
  assert.equal(reopened.getState().checkFrequency, 'daily')
  assert.equal(reopened.setCheckFrequency('weekly').checkFrequency, 'weekly')
  assert.equal(reopened.isCheckDue(1000 + 7 * 86_400), true)
  assert.equal(reopened.setCheckFrequency('manual').checkFrequency, 'manual')
  assert.equal(reopened.isCheckDue(1000 + 99 * 86_400), false)
})
