'use strict'

/**
 * Desktop update service (W4 maintenance protocol, main-process half).
 *
 * The renderer only calls operations and reads a revisioned snapshot: it never
 * supplies URLs, command lines or executables. Verification is delegated to the
 * stable maintenance binary (`verify-update`), which checks the signed
 * desktop-update-v2 manifest and the Setup bytes with the same Rust code used
 * by offline updates. Downloads go to one private transaction directory and
 * only become usable after that verification; cancelling never lets a late
 * chunk or progress event resurrect the transaction.
 */

const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')

const MANIFEST_NAME = 'desktop-update-v2.json'
const SIGNATURE_NAME = 'desktop-update-v2.json.sig'
const MAX_MANIFEST_BYTES = 64 * 1024
const MAX_SIGNATURE_CHARS = 512
const DEFAULT_TIMEOUT_MS = 30_000

function nowUnix() {
  return Math.floor(Date.now() / 1000)
}

function freshState() {
  return {
    product: 'localreel',
    targetInstance: 'desktop',
    revision: 0,
    transactionId: null,
    phase: 'idle',
    fromVersion: null,
    toVersion: null,
    asset: null,
    received: 0,
    total: 0,
    cancelable: false,
    requiresRestart: false,
    retryable: false,
    errorCode: null,
    errorMessage: null,
    checkedAt: null,
    finishedAt: null,
    notes: '',
    offline: false,
    readySetupPath: null,
    resumeAvailable: false,
  }
}

function errorCodeFor(error, fallback) {
  const text = String(error?.message ?? error ?? '')
  if (/not newer|same version|regression/i.test(text)) return 'update.not_newer'
  if (/signature/i.test(text)) return 'update.signature_invalid'
  if (/setup file|sha256|bytes/i.test(text)) return 'update.payload_mismatch'
  if (/not trusted|key/i.test(text)) return 'update.key_untrusted'
  if (/platform/i.test(text)) return 'update.wrong_platform'
  if (/network|fetch|timeout|timed out|ENOTFOUND|ECONN/i.test(text)) return 'update.network'
  return fallback
}

function atomicWriteJson(file, value) {
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

class UpdateService {
  constructor(options = {}) {
    this.currentVersion = options.currentVersion ?? '0.0.0'
    this.currentChannel = options.currentChannel ?? 'stable'
    this.platform = options.platform ?? 'windows-x64'
    this.maintenanceProtocol = options.maintenanceProtocol ?? 1
    this.rollbackCapability = options.rollbackCapability ?? 1
    this.signingKeyId = options.signingKeyId ?? 'release'
    this.publicKeyHex = options.publicKeyHex ?? ''
    this.manifestUrl = options.manifestUrl ?? null
    this.stateDir = options.stateDir ?? null
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.verifyUpdate = options.verifyUpdate
    this.install = options.install ?? null
    this.now = options.now ?? nowUnix
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_TIMEOUT_MS
    if (!this.stateDir) throw new Error('update stateDir is required')
    this.stateDir = path.resolve(this.stateDir)
    this.settingsFile = path.join(this.stateDir, 'settings.json')
    this.checkFrequency = 'manual'
    this.state = freshState()
    this.listeners = new Set()
    this.cancelRequested = false
    this.abortController = null
    this.persistChain = Promise.resolve()
    this.loadSettings()
    this.restore()
  }

  onChange(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit() {
    const snapshot = this.getState()
    for (const listener of this.listeners) listener(snapshot)
  }

  getState() {
    return {
      ...this.state,
      checkFrequency: this.checkFrequency,
      fromVersion: this.state.fromVersion ?? this.currentVersion,
      asset: this.state.asset ? { ...this.state.asset } : null,
    }
  }

  loadSettings() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'))
      if (raw && ['manual', 'daily', 'weekly'].includes(raw.checkFrequency)) {
        this.checkFrequency = raw.checkFrequency
      }
    } catch {
      // No settings file yet: manual checking is the default.
    }
  }

  setCheckFrequency(frequency) {
    if (!['manual', 'daily', 'weekly'].includes(frequency)) {
      throw new Error('check frequency must be manual, daily or weekly')
    }
    this.checkFrequency = frequency
    try {
      fs.mkdirSync(this.stateDir, { recursive: true })
      atomicWriteJson(this.settingsFile, { checkFrequency: frequency })
    } catch {
      throw new Error('could not persist update check frequency')
    }
    this.setState({})
    return this.getState()
  }

  isCheckDue(now = this.now()) {
    if (this.checkFrequency === 'manual') return false
    const interval = this.checkFrequency === 'daily' ? 86_400 : 7 * 86_400
    const checked = this.state.checkedAt
    return !checked || now - checked >= interval
  }

  stateFile() {
    return path.join(this.stateDir, 'update-state.json')
  }

  transactionDir(transactionId) {
    return path.join(this.stateDir, 'updates', transactionId)
  }

  persist() {
    const snapshot = this.getState()
    this.persistChain = this.persistChain
      .catch(() => {})
      .then(async () => {
        await fsp.mkdir(this.stateDir, { recursive: true })
        atomicWriteJson(this.stateFile(), snapshot)
      })
    return this.persistChain
  }

  setState(patch, { emit = true } = {}) {
    this.state = { ...this.state, ...patch, revision: this.state.revision + 1 }
    if (emit) this.emit()
    return this.state
  }

  restore() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile(), 'utf8'))
      if (!raw || raw.product !== 'localreel' || typeof raw.revision !== 'number') return
      this.state = { ...freshState(), ...raw }
      if (this.state.phase === 'installing' && this.state.toVersion === this.currentVersion) {
        this.state = { ...freshState(), revision: raw.revision + 1, checkedAt: this.now() }
        atomicWriteJson(this.stateFile(), this.getState())
        return
      }
      if (this.state.phase === 'checking' || this.state.phase === 'downloading' || this.state.phase === 'installing') {
        this.setState(
          {
            phase: 'failed',
            cancelable: false,
            retryable: true,
            errorCode: 'update.interrupted',
            errorMessage: 'The previous update transaction was interrupted.',
          },
          { emit: false },
        )
      }
      if (this.state.phase === 'ready') {
        if (!this.state.readySetupPath || !fs.existsSync(this.state.readySetupPath)) {
          this.setState(
            {
              phase: 'failed',
              retryable: true,
              errorCode: 'update.payload_missing',
              errorMessage: 'The verified package is no longer in its transaction directory.',
              readySetupPath: null,
            },
            { emit: false },
          )
        }
      }
      if (this.state.phase === 'downloading' || this.state.phase === 'checking') {
        this.setState({ cancelable: false }, { emit: false })
      }
    } catch {
      // No previous state: start idle.
    }
  }

  async fetchBytes(url, limit, controller) {
    if (typeof url !== 'string' || !url.startsWith('https://')) {
      throw new Error('update source must be https')
    }
    const { signal } = controller
    const timeout = setTimeout(() => controller.abort(new Error('update request timed out')), this.fetchTimeoutMs)
    try {
      const response = await this.fetchImpl(url, { signal, redirect: 'follow' })
      if (!response || !response.ok) throw new Error(`HTTP ${response?.status ?? 'error'}`)
      const reader = response.body?.getReader?.()
      if (!reader) {
        const buffer = Buffer.from(await response.arrayBuffer())
        if (buffer.length > limit) throw new Error('response is too large')
        return buffer
      }
      const chunks = []
      let total = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > limit) {
          await reader.cancel?.()
          throw new Error('response is too large')
        }
        chunks.push(Buffer.from(value))
      }
      return Buffer.concat(chunks, total)
    } finally {
      clearTimeout(timeout)
    }
  }

  async check() {
    if (['checking', 'downloading', 'ready', 'installing'].includes(this.state.phase)) return this.getState()
    if (!this.manifestUrl) {
      this.setState({
        phase: 'no_update',
        retryable: false,
        requiresRestart: false,
        errorCode: null,
        errorMessage: null,
        checkedAt: this.now(),
        toVersion: null,
        asset: null,
        notes: '',
        resumeAvailable: false,
        received: 0,
        finishedAt: this.now(),
      })
      await this.persist()
      return this.getState()
    }
    const transactionId = `check-${Date.now()}-${Math.random().toString(16).slice(2)}`
    this.setState({
      phase: 'checking',
      transactionId,
      cancelable: false,
      requiresRestart: false,
      retryable: false,
      errorCode: null,
      errorMessage: null,
      received: 0,
      total: 0,
      resumeAvailable: false,
      checkedAt: this.now(),
      finishedAt: null,
    })
    await this.persist()
    const controller = new AbortController()
    this.abortController = controller
    try {
      const dir = this.transactionDir(transactionId)
      await fsp.mkdir(dir, { recursive: true })
      const manifestBytes = await this.fetchBytes(this.manifestUrl, MAX_MANIFEST_BYTES, controller)
      const signatureBytes = await this.fetchBytes(`${this.manifestUrl}.sig`, MAX_SIGNATURE_CHARS, controller)
      const manifestPath = path.join(dir, MANIFEST_NAME)
      const signaturePath = path.join(dir, SIGNATURE_NAME)
      await fsp.writeFile(manifestPath, manifestBytes)
      await fsp.writeFile(signaturePath, signatureBytes.toString('utf8').trim())
      await this.verifyUpdate({ manifestPath, signaturePath, setupPath: null })
      const manifest = JSON.parse(manifestBytes.toString('utf8'))
      const asset = manifest.assets?.[0]
      if (!asset) throw new Error('manifest has no asset')
      this.setState({
        phase: 'update_available',
        fromVersion: this.currentVersion,
        toVersion: manifest.version,
        asset: { name: asset.name, url: asset.url, bytes: asset.bytes, sha256: asset.sha256 },
        total: asset.bytes,
        received: 0,
        resumeAvailable: false,
        notes: typeof manifest.notes === 'string' ? manifest.notes : '',
        cancelable: false,
        retryable: false,
        errorCode: null,
        errorMessage: null,
        checkedAt: this.now(),
        offline: false,
        readySetupPath: null,
      })
      await this.persist()
      return this.getState()
    } catch (error) {
      const code = errorCodeFor(error, 'update.check_failed')
      const current = code === 'update.not_newer'
      this.setState({
        ...freshState(),
        phase: current ? 'no_update' : 'failed',
        retryable: !current,
        errorCode: current ? null : code,
        errorMessage: current ? null : String(error?.message ?? error),
        checkedAt: this.now(),
        finishedAt: this.now(),
      })
      await this.persist()
      return this.getState()
    } finally {
      if (this.abortController === controller) this.abortController = null
    }
  }

  async download() {
    if (this.state.phase === 'downloading') return this.getState()
    if (this.state.phase !== 'update_available' && this.state.phase !== 'failed' && this.state.phase !== 'download_cancelled') {
      throw new Error('no update is available to download')
    }
    if (!this.state.transactionId || !this.state.asset) throw new Error('update transaction is missing')
    if (this.state.phase === 'failed' && !this.state.asset) throw new Error('update manifest is not cached')
    const transactionId = this.state.transactionId
    const dir = this.transactionDir(transactionId)
    const asset = this.state.asset
    const partPath = path.join(dir, `${asset.name}.part`)
    const metaPath = `${partPath}.json`
    const finalPath = path.join(dir, asset.name)
    this.cancelRequested = false
    const controller = new AbortController()
    this.abortController = controller
    this.setState({
      phase: 'downloading',
      received: 0,
      total: asset.bytes,
      cancelable: true,
      retryable: false,
      requiresRestart: false,
      resumeAvailable: false,
      errorCode: null,
      errorMessage: null,
      finishedAt: null,
      readySetupPath: null,
    })
    let writer = null
    let received = 0
    let etag = null
    // Only count network inactivity. A large Setup may take many minutes.
    const timeout = setTimeout(() => controller.abort(new Error('download timed out')), this.fetchTimeoutMs)
    try {
      await this.persist()
      await fsp.mkdir(dir, { recursive: true })
      if (typeof asset.url !== 'string' || !asset.url.startsWith('https://')) {
        throw new Error('update asset must be https')
      }
      const resume = await this.readResume(transactionId, asset, partPath, metaPath)
      if (resume) {
        received = resume.received
        etag = resume.etag
        this.setState({ received, resumeAvailable: true })
      } else {
        await fsp.rm(partPath, { force: true })
        await fsp.rm(metaPath, { force: true })
      }

      let response = null
      let appending = false
      if (resume) {
        response = await this.fetchImpl(asset.url, {
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            Range: `bytes=${resume.received}-`,
            'If-Range': resume.etag,
          },
        })
        if (!response) throw new Error('download response is missing')
        if (!response.ok && response.status !== 416) throw new Error(`HTTP ${response.status}`)
        const responseEtag = response.headers?.get?.('etag') || ''
        const contentRange = response.headers?.get?.('content-range') || ''
        if (response.status === 416) {
          await response.body?.cancel?.()
          await fsp.rm(partPath, { force: true })
          await fsp.rm(metaPath, { force: true })
          received = 0
          etag = null
          response = null
        } else if (response.status === 206) {
          if (
            responseEtag &&
            responseEtag === resume.etag &&
            contentRange.startsWith(`bytes ${resume.received}-`)
          ) {
            appending = true
            etag = responseEtag
          } else {
            await response.body?.cancel?.()
            await fsp.rm(partPath, { force: true })
            await fsp.rm(metaPath, { force: true })
            received = 0
            etag = null
            response = null
          }
        } else if (response.status === 200) {
          // The server ignored Range: start over from this full response.
          await fsp.rm(partPath, { force: true })
          await fsp.rm(metaPath, { force: true })
          received = 0
          etag = responseEtag || null
        } else {
          await response.body?.cancel?.()
          response = null
        }
      }
      if (!response) {
        response = await this.fetchImpl(asset.url, { signal: controller.signal, redirect: 'follow' })
        if (!response || !response.ok) throw new Error(`HTTP ${response?.status ?? 'error'}`)
        received = 0
        etag = response.headers?.get?.('etag') || null
        await fsp.rm(metaPath, { force: true })
      } else if (!appending) {
        // A 200 from the resume request still needs a fresh part file.
        etag = response.headers?.get?.('etag') || etag
      }
      const reader = response.body?.getReader?.()
      if (!reader) throw new Error('download response has no body')
      writer = await fsp.open(partPath, appending ? 'a' : 'w')
      let lastReport = received
      for (;;) {
        timeout.refresh()
        const { done, value } = await reader.read()
        controller.signal.throwIfAborted()
        if (done) break
        if (this.cancelRequested || this.state.phase !== 'downloading' || controller.signal.aborted) {
          await reader.cancel?.()
          throw new Error('cancelled')
        }
        received += value.byteLength
        if (received > (asset.bytes || 0)) throw new Error('download is larger than the signed size')
        await writer.writeFile(value)
        if (received - lastReport >= 256 * 1024 || received === asset.bytes) {
          lastReport = received
          if (!this.cancelRequested && this.state.phase === 'downloading') {
            this.setState({ received })
            this.persist().catch(() => {})
          }
        }
      }
      clearTimeout(timeout)
      await writer.close()
      writer = null
      if (this.cancelRequested) throw new Error('cancelled')
      if (received !== asset.bytes) {
        throw new Error(`download size mismatch: expected ${asset.bytes}, got ${received}`)
      }
      this.setState({ received })
      await this.verifyUpdate({ manifestPath: path.join(dir, MANIFEST_NAME), signaturePath: path.join(dir, SIGNATURE_NAME), setupPath: partPath })
      if (this.cancelRequested) throw new Error('cancelled')
      this.setState({ cancelable: false })
      await fsp.rm(metaPath, { force: true })
      await fsp.rename(partPath, finalPath)
      this.setState({
        phase: 'ready',
        received: asset.bytes,
        total: asset.bytes,
        resumeAvailable: false,
        cancelable: false,
        retryable: false,
        requiresRestart: true,
        readySetupPath: finalPath,
        finishedAt: this.now(),
        errorCode: null,
        errorMessage: null,
      })
      await this.persist()
      return this.getState()
    } catch (error) {
      clearTimeout(timeout)
      if (writer) await writer.close().catch(() => {})
      if (!controller.signal.aborted) controller.abort()
      let canResume = false
      if (etag && received > 0 && received < (asset.bytes || 0)) {
        try {
          const size = (await fsp.stat(partPath)).size
          if (size === received) {
            await fsp.writeFile(metaPath, JSON.stringify({
              version: this.state.toVersion,
              name: asset.name,
              sha256: asset.sha256,
              bytes: asset.bytes,
              url: asset.url,
              received,
              etag,
              transactionId,
            }))
            canResume = true
          }
        } catch {}
      }
      if (!canResume) {
        try { await fsp.rm(partPath, { force: true }) } catch {}
        try { await fsp.rm(metaPath, { force: true }) } catch {}
      }
      if (this.cancelRequested || /cancelled/.test(String(error?.message ?? error))) {
        this.setState({
          phase: 'download_cancelled',
          cancelable: false,
          retryable: true,
          resumeAvailable: canResume,
          received: canResume ? received : 0,
          errorCode: 'update.cancelled',
          errorMessage: 'The download was cancelled.',
          finishedAt: this.now(),
        })
      } else {
        this.setState({
          phase: 'failed',
          cancelable: false,
          retryable: true,
          resumeAvailable: canResume,
          received: canResume ? received : 0,
          readySetupPath: null,
          errorCode: errorCodeFor(error, 'update.download_failed'),
          errorMessage: error instanceof Error ? error.message : String(error),
          finishedAt: this.now(),
        })
      }
      await this.persist()
      return this.getState()
    } finally {
      clearTimeout(timeout)
      this.cancelRequested = false
      if (this.abortController === controller) this.abortController = null
    }
  }

  async readResume(transactionId, asset, partPath, metaPath) {
    try {
      if (!fs.existsSync(partPath) || !fs.existsSync(metaPath)) return null
      const meta = JSON.parse(await fsp.readFile(metaPath, 'utf8'))
      if (
        meta.transactionId !== transactionId ||
        meta.version !== this.state.toVersion ||
        meta.name !== asset.name ||
        meta.sha256 !== asset.sha256 ||
        meta.bytes !== asset.bytes ||
        meta.url !== asset.url ||
        typeof meta.etag !== 'string' ||
        !meta.etag
      ) {
        return null
      }
      const size = (await fsp.stat(partPath)).size
      if (size <= 0 || size >= asset.bytes || size !== meta.received) return null
      return { received: size, etag: meta.etag }
    } catch {
      return null
    }
  }
  cancelDownload() {
    if (this.state.phase !== 'downloading' || !this.state.cancelable) return this.getState()
    this.cancelRequested = true
    try { this.abortController?.abort?.() } catch {}
    const snapshot = this.setState({ cancelable: false })
    this.persist().catch(() => {})
    return snapshot
  }

  async verifyOffline(packageDirectory) {
    if (['checking', 'downloading', 'installing'].includes(this.state.phase)) return this.getState()
    this.setState({ ...freshState(), phase: 'checking', fromVersion: this.currentVersion })
    const directory = path.resolve(packageDirectory)
    const manifestPath = path.join(directory, MANIFEST_NAME)
    const signaturePath = path.join(directory, SIGNATURE_NAME)
    try {
      const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8'))
      const asset = manifest.assets?.[0]
      if (!asset || typeof asset.name !== 'string' || /[\\/:]|\.\./.test(asset.name)) {
        throw new Error('offline package has no safe setup asset name')
      }
      const setupPath = path.join(directory, path.basename(asset.name))
      if (!fs.existsSync(setupPath)) throw new Error('offline Setup is missing')
      await this.verifyUpdate({ manifestPath, signaturePath, setupPath })
      const transactionId = `offline-${Date.now()}-${Math.random().toString(16).slice(2)}`
      this.setState({
        phase: 'ready',
        transactionId,
        fromVersion: this.currentVersion,
        toVersion: manifest.version,
        asset: { name: path.basename(asset.name), url: null, bytes: asset.bytes, sha256: asset.sha256 },
        received: asset.bytes,
        total: asset.bytes,
        cancelable: false,
        requiresRestart: true,
        retryable: false,
        errorCode: null,
        errorMessage: null,
        checkedAt: this.now(),
        finishedAt: this.now(),
        notes: typeof manifest.notes === 'string' ? manifest.notes : '',
        offline: true,
        readySetupPath: setupPath,
      })
      await this.persist()
      return this.getState()
    } catch (error) {
      this.setState({
        phase: 'failed',
        offline: true,
        cancelable: false,
        retryable: true,
        requiresRestart: false,
        readySetupPath: null,
        resumeAvailable: false,
        errorCode: errorCodeFor(error, 'update.offline_invalid'),
        errorMessage: error instanceof Error ? error.message : String(error),
        finishedAt: this.now(),
      })
      await this.persist()
      return this.getState()
    }
  }

  async installNow() {
    if (this.state.phase !== 'ready' || !this.state.readySetupPath) {
      throw new Error('no verified update is ready to install')
    }
    if (!this.install) throw new Error('installer hand-off is not available')
    const { readySetupPath, asset, toVersion } = this.state
    this.setState({ phase: 'installing', cancelable: false, requiresRestart: true, errorCode: null, errorMessage: null })
    let verified = false
    try {
      await this.persist()
      // A removable drive or a cached transaction may have changed since download.
      const dir = path.dirname(readySetupPath)
      if (path.basename(readySetupPath) !== asset?.name) throw new Error('update asset name changed')
      const result = await this.verifyUpdate({
        manifestPath: path.join(dir, MANIFEST_NAME),
        signaturePath: path.join(dir, SIGNATURE_NAME),
        setupPath: readySetupPath,
      })
      if (result?.version && result.version !== toVersion) throw new Error('update version changed')
      verified = true
      await this.install(readySetupPath)
      return this.getState()
    } catch (error) {
      this.setState({
        phase: verified ? 'ready' : 'failed',
        readySetupPath: verified ? readySetupPath : null,
        requiresRestart: verified,
        retryable: true,
        errorCode: errorCodeFor(error, 'update.install_failed'),
        errorMessage: error instanceof Error ? error.message : String(error),
      })
      await this.persist()
      throw error
    }
  }

  dispose() {
    this.cancelRequested = true
    try { this.abortController?.abort?.() } catch {}
  }
}

module.exports = {
  UpdateService,
  MANIFEST_NAME,
  SIGNATURE_NAME,
  MAX_MANIFEST_BYTES,
  DEFAULT_TIMEOUT_MS,
}
