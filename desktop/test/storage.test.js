'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { test } = require('node:test')
const { desktopStorage } = require('../src/storage')

function fixture(t) {
  const parent = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lr-storage-')))
  let db
  t.after(() => {
    db?.close()
    fs.rmSync(parent, { recursive: true, force: true })
  })
  const base = path.join(parent, 'data')
  const profile = path.join(parent, 'profile')
  const install = path.join(parent, 'app')
  const dir = path.join(parent, '磁盘 2')
  for (const folder of [profile, install, dir]) fs.mkdirSync(folder)
  const open = (env = {}) => desktopStorage({ profile, base, install, env })
  const paths = (env = {}) => {
    const data = env.LOCALREEL_DATA_DIR || base
    return {
      data, database: path.join(data, 'localreel.db'),
      thumbnails: env.LOCALREEL_THUMBNAILS_DIR || path.join(data, 'thumbnails'),
      transcodes: env.LOCALREEL_TRANSCODES_DIR || path.join(data, 'transcodes'),
    }
  }
  function seed() {
    const current = paths()
    for (const key of ['thumbnails', 'transcodes']) {
      fs.mkdirSync(current[key], { recursive: true })
      fs.writeFileSync(path.join(current[key], 'example'), key)
    }
    db = new DatabaseSync(current.database)
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE progress(seconds); INSERT INTO progress VALUES(42)')
    const store = open()
    store.confirm(current)
    return store
  }
  return { base, profile, dir, install, open, seed, paths }
}

test('the setup choice initializes an empty library once and never silently replaces a missing database', async t => {
  const { dir, profile, open, paths } = fixture(t)
  const target = path.join(dir, 'LocalReel-Data')
  fs.writeFileSync(path.join(profile, 'storage-v1.json'), JSON.stringify({
    initial: true, active: {}, pending: { data: target },
  }))
  const store = open()
  const env = await store.prepare()
  assert.equal(env.LOCALREEL_DATA_DIR, target)
  assert.equal(env.LOCALREEL_THUMBNAILS_DIR, undefined)
  const current = paths(env)
  new DatabaseSync(current.database).close()
  store.confirm(current)
  assert.deepEqual(await open().prepare(), env)
  fs.renameSync(current.database, current.database + '.offline')
  await assert.rejects(open().prepare())
})

test('relocation snapshots WAL and keeps independent caches and originals across restarts', async t => {
  const { dir, seed, open, paths } = fixture(t)
  const store = seed()
  for (const key of ['data', 'thumbnails']) await store.choose(key, false, () => dir, () => true)
  const restart = open()
  const env = await restart.prepare()
  const next = paths(env)
  assert.equal(next.data, path.join(dir, 'LocalReel-Data'))
  assert.equal(next.thumbnails, path.join(dir, 'LocalReel-Thumbnails'))
  assert.equal(next.transcodes, path.join(next.data, 'transcodes'))
  assert.ok(!fs.existsSync(path.join(next.data, 'thumbnails')))
  const snapshot = new DatabaseSync(next.database, { readOnly: true })
  try {
    assert.equal(snapshot.prepare('SELECT seconds FROM progress').get().seconds, 42)
  } finally {
    snapshot.close()
  }
  for (const key of ['thumbnails', 'transcodes']) {
    for (const root of [paths()[key], next[key]]) assert.equal(fs.readFileSync(path.join(root, 'example'), 'utf8'), key)
  }
  restart.confirm(next)
  assert.deepEqual(restart.choices(), {})
  assert.deepEqual(await open().prepare(), env)
})

test('cancel, stale Core, manual settings and unsafe destinations never select another library', async t => {
  const { dir, seed, open, base, install, paths } = fixture(t)
  const store = seed()
  for (const parent of [base, install]) await assert.rejects(store.choose('data', false, () => parent, () => true))
  await store.choose('data', false, () => dir, () => false)
  assert.deepEqual(store.choices(), {})
  await store.choose('data', false, () => dir, () => true)
  await store.choose('data', true)
  assert.deepEqual(store.choices(), {})
  await store.choose('thumbnails', false, () => dir, () => true)
  const restarted = open()
  await restarted.prepare()
  assert.throws(() => restarted.confirm(paths()))
  restarted.rollback()
  assert.deepEqual(await open().prepare(), {})
  await assert.rejects(store.choose('thumbnails', false, () => dir, () => true))
  const explicit = open({ LOCALREEL_DB: 'manual.db' })
  assert.deepEqual(await explicit.prepare(), { LOCALREEL_DB: 'manual.db' })
  explicit.confirm(paths())
  assert.equal(explicit.choices(), null)
})

test('a destination populated after selection is never merged or served as cache', async t => {
  const { dir, seed, open } = fixture(t)
  const store = seed()
  await store.choose('transcodes', false, () => dir, () => true)
  const target = store.choices().transcodes
  fs.mkdirSync(target)
  fs.writeFileSync(path.join(target, 'private.txt'), 'private')
  const restart = open()
  await assert.rejects(restart.prepare())
  restart.rollback()
  assert.deepEqual(await open().prepare(), {})
  assert.deepEqual(fs.readdirSync(target), ['private.txt'])
})
