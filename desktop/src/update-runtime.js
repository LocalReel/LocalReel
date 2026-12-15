'use strict'

/**
 * Production wiring for the desktop update service.
 *
 * Manifest and Setup verification both run in the stable maintenance binary
 * (`verify-update`), against the release public key compiled into Core and the
 * installed version reported by Electron. Test code injects fakes instead.
 */

const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const { UpdateService } = require('./update')

// Public half of the release update key (localreel-update/pubkey.txt). The
// private key exists only in the release workflow secret.
const UPDATE_PUBLIC_KEY_HEX = '1aeb276672089aee811c13bce5120c15791fcadb3b7b67b7d92bb3563adda132'
const UPDATE_KEY_ID = 'release'
const DEFAULT_MANIFEST_URL =
  'https://github.com/LocalReel/LocalReel/releases/latest/download/desktop-update-v2.json'
const MAINTENANCE_TIMEOUT_MS = 60_000

function resolveDataRoot(env, app) {
  if (env.LOCALREEL_DATA_DIR) return path.resolve(env.LOCALREEL_DATA_DIR)
  if (env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'LocalReel')
  return path.join(app.getPath('appData'), 'LocalReel')
}

/** The stable root that owns state/ and maintenance/, never the payload dir. */
function resolveInstallRoot(env, app) {
  if (env.LOCALREEL_INSTALL_ROOT) return path.resolve(env.LOCALREEL_INSTALL_ROOT)
  let current = path.dirname(app.getPath('exe'))
  for (let depth = 0; depth < 6; depth += 1) {
    if (fs.existsSync(path.join(current, 'maintenance', 'localreel-maintenance.exe'))) {
      return current
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return path.dirname(app.getPath('exe'))
}

function createUpdateService(app, overrides = {}) {
  const env = overrides.env ?? process.env
  const currentVersion = overrides.currentVersion ?? app.getVersion()
  const currentChannel = overrides.currentChannel ?? (env.LOCALREEL_UPDATE_CHANNEL || 'stable')
  const platform = overrides.platform ?? 'windows-x64'
  const installRoot = overrides.installRoot ?? resolveInstallRoot(env, app)
  const maintenancePath =
    overrides.maintenancePath ??
    path.join(installRoot, 'maintenance', 'localreel-maintenance.exe')
  const publicKeyHex = overrides.publicKeyHex ?? UPDATE_PUBLIC_KEY_HEX
  const keyId = overrides.signingKeyId ?? UPDATE_KEY_ID
  const stateDir =
    overrides.stateDir ??
    path.join(resolveDataRoot(env, app), 'desktop-update')
  const manifestUrl =
    overrides.manifestUrl ??
    (env.LOCALREEL_DESKTOP_UPDATE_MANIFEST === ''
      ? null
      : env.LOCALREEL_DESKTOP_UPDATE_MANIFEST || DEFAULT_MANIFEST_URL)
  const execFileImpl = overrides.execFileImpl ?? execFile
  const spawnImpl = overrides.spawnImpl ?? spawn

  const verifyUpdate = ({ manifestPath, signaturePath, setupPath }) =>
    new Promise((resolve, reject) => {
      if (!fs.existsSync(maintenancePath)) {
        reject(new Error('the maintenance component is not installed'))
        return
      }
      const args = [
        'verify-update',
        '--manifest',
        manifestPath,
        '--signature',
        signaturePath,
        '--trusted-key',
        `${keyId}=${publicKeyHex}`,
        '--current-version',
        currentVersion,
        '--channel',
        currentChannel,
        '--platform',
        platform,
        '--maintenance-protocol',
        '1',
        '--rollback-capability',
        '1',
        '--now',
        String(Math.floor(Date.now() / 1000)),
      ]
      if (setupPath) args.push('--setup', setupPath)
      execFileImpl(
        maintenancePath,
        args,
        { windowsHide: true, timeout: MAINTENANCE_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            const detail = String(stderr || stdout || error.message || '').trim()
            reject(new Error(detail.slice(0, 2000) || 'update verification failed'))
            return
          }
          try {
            const parsed = JSON.parse(String(stdout))
            if (!parsed || parsed.ok !== true) {
              reject(new Error(parsed?.message || 'update verification failed'))
              return
            }
            resolve(parsed)
          } catch (cause) {
            reject(new Error(`unexpected verifier output: ${String(cause)}`))
          }
        },
      )
    })

  const install = setupPath => new Promise((resolve, reject) => {
    const child = spawnImpl(
      setupPath,
      ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/LRUPDATE=1', `/DIR=${installRoot}`],
      { detached: true, stdio: 'ignore', windowsHide: true, env, cwd: installRoot },
    )
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve({ spawned: true })
    })
  })

  return new UpdateService({
    currentVersion,
    currentChannel,
    platform,
    stateDir,
    manifestUrl,
    signingKeyId: keyId,
    publicKeyHex,
    verifyUpdate,
    install,
    ...overrides.service,
  })
}

module.exports = {
  createUpdateService,
  resolveDataRoot,
  resolveInstallRoot,
  UPDATE_PUBLIC_KEY_HEX,
  UPDATE_KEY_ID,
  DEFAULT_MANIFEST_URL,
}
