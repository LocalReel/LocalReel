'use strict'

// A desktop choice belongs to this profile, never to a browser session. Only
// the main process receives the selected directory from the native dialog.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const folders = { data: 'LocalReel-Data', thumbnails: 'LocalReel-Thumbnails', transcodes: 'LocalReel-Transcodes' }
const keys = Object.keys(folders)
const dbName = 'localreel.db'
const same = (a, b) => path.relative(a, b) === ''
function contains(root, child) {
  const rel = path.relative(root, child)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

function layout(base, overrides) {
  const data = overrides.data || base
  return {
    data,
    thumbnails: overrides.thumbnails || path.join(data, 'thumbnails'),
    transcodes: overrides.transcodes || path.join(data, 'transcodes'),
  }
}

function matches(actual, expected) {
  return actual && same(actual.database, path.join(expected.data, dbName)) &&
    keys.every(key => same(actual[key], expected[key]))
}

async function copyDirectory(key, source, target, overrides) {
  // Reserve a new, dedicated child. No existing folder ever becomes a cache
  // served over HTTP or a target for cache cleanup.
  await fs.promises.mkdir(target, { mode: 0o700 })
  const exclude = new Set()
  if (key === 'data') {
    // The updater and logs stay at their stable platform locations.
    for (const name of ['desktop-update', 'logs', dbName, dbName + '-shm', dbName + '-wal', dbName + '-journal']) {
      exclude.add(name)
    }
    for (const cache of ['thumbnails', 'transcodes']) {
      if (overrides[cache]) exclude.add(cache)
    }
    // A clean SQLite snapshot includes committed WAL content even if Windows
    // terminated the previous Core without a checkpoint.
    const { DatabaseSync, backup } = require('node:sqlite')
    const database = path.join(source, dbName)
    if (!fs.lstatSync(database).isFile()) throw new Error('Invalid database: ' + database)
    const db = new DatabaseSync(database, { readOnly: true })
    try {
      await backup(db, path.join(target, dbName))
    } finally {
      db.close()
    }
  }
  // Node 24 also applies errorOnExist to the reserved root directory.
  for (const name of await fs.promises.readdir(source)) {
    if (exclude.has(name.toLowerCase())) continue
    await fs.promises.cp(path.join(source, name), path.join(target, name), {
      recursive: true, force: false, errorOnExist: true,
      filter: async file => {
        const stat = await fs.promises.lstat(file)
        if (!stat.isFile() && !stat.isDirectory()) throw new Error('Unsupported link or special file: ' + file)
        return true
      },
    })
  }
}

function desktopStorage({ profile, base, install, env }) {
  const file = path.join(profile, 'storage-v1.json')
  let active = {}
  let pending = {}
  let enabled = false
  let initial = false
  const managed = !['DATA_DIR', 'CONFIG', 'DB', 'THUMBNAILS_DIR', 'TRANSCODES_DIR'].some(
    name => env['LOCALREEL_' + name],
  )

  function save(next, changes) {
    fs.mkdirSync(profile, { recursive: true })
    const tmp = file + '.' + randomUUID()
    fs.writeFileSync(tmp, JSON.stringify({ active: next, pending: changes }), { flag: 'wx', mode: 0o600, flush: true })
    fs.renameSync(tmp, file)
    active = next
    pending = changes
    initial = false
  }

  function validate(key, target) {
    const parent = path.dirname(target)
    if (!keys.includes(key) || !path.isAbsolute(target) || path.basename(target) !== folders[key] ||
        !same(fs.realpathSync.native(parent), parent) || fs.existsSync(target)) {
      throw new Error('Choose another folder')
    }
    const current = layout(base, active)
    for (const root of [profile, install, base, ...Object.values(current), ...Object.values(pending)]) {
      if (same(root, target) && pending[key] === root) continue
      if (contains(root, target) || contains(target, root)) throw new Error('Overlapping folders')
    }
    fs.accessSync(parent, fs.constants.W_OK)
  }

  async function prepare() {
    enabled = false
    if (!managed) return env
    if (fs.existsSync(file)) {
      const state = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      for (const obj of [state.active, state.pending]) {
        for (const [key, dir] of Object.entries(obj)) {
          if (!keys.includes(key) || !path.isAbsolute(dir) || path.basename(dir) !== folders[key]) {
            throw new Error('Invalid LocalReel storage settings')
          }
        }
      }
      active = state.active
      pending = state.pending
      initial = state.initial === true
    }
    const source = layout(base, active)
    for (const dir of Object.values(active)) {
      if (!same(fs.realpathSync.native(dir), dir)) throw new Error('Storage path changed: ' + dir)
    }
    if (active.data && !fs.statSync(path.join(source.data, dbName)).isFile()) throw new Error('Missing LocalReel database')
    if (initial && fs.existsSync(path.join(base, dbName))) throw new Error('Existing library detected')
    const next = { ...active, ...pending }
    for (const [key, target] of Object.entries(pending)) validate(key, target)
    for (const [key, target] of Object.entries(pending)) {
      if (initial) {
        await fs.promises.mkdir(target, { mode: 0o700 })
        continue
      }
      if (!same(fs.realpathSync.native(source[key]), source[key])) throw new Error('Storage path changed')
      if (key === 'data' && contains(source.data, install)) throw new Error('Installation inside data directory')
      await copyDirectory(key, source[key], target, next)
    }
    return {
      ...env,
      ...(next.data && { LOCALREEL_DATA_DIR: next.data }),
      ...(next.thumbnails && { LOCALREEL_THUMBNAILS_DIR: next.thumbnails }),
      ...(next.transcodes && { LOCALREEL_TRANSCODES_DIR: next.transcodes }),
    }
  }

  function confirm(actual) {
    if (!managed) return
    const next = { ...active, ...pending }
    const verified = matches(actual, layout(base, next))
    if (!verified && Object.keys(next).length) throw new Error('Core did not confirm the selected storage paths')
    enabled = Boolean(verified && !actual.config)
    if (Object.keys(pending).length) save(next, {})
  }

  return {
    prepare, confirm,
    hasPending: () => Object.keys(pending).length > 0,
    rollback() {
      if (Object.keys(pending).length) save(active, {})
    },
    choices: () => enabled ? { ...pending } : null,
    async choose(key, cancel, picker, confirmChoice) {
      if (!enabled || !keys.includes(key)) throw new Error('Storage settings unavailable')
      const changes = { ...pending }
      if (cancel) {
        delete changes[key]
      } else {
        const folder = await picker()
        if (!folder) return
        const target = path.join(fs.realpathSync.native(folder), folders[key])
        validate(key, target)
        if (!await confirmChoice(target)) return
        changes[key] = target
      }
      save(active, changes)
    },
  }
}

module.exports = { desktopStorage }
