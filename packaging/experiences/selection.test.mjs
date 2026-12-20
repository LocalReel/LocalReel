import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choose, deviceCatalog, deviceSelection, selected } from './selection.ts'

const catalog = ['main', 'extensions', 'main'].map((slot, index) => ({
  slot, digest: String(index).repeat(64), preinstall: index < 2,
}))
const [standard, center, alternate] = catalog
const first = () => deviceSelection(null, catalog)
const reboot = state => deviceSelection(JSON.stringify(state), catalog)

test('two devices select independently and a replacement survives restart', () => {
  const second = first()
  const firstDevice = reboot(choose(first(), 'main', alternate.digest))
  assert.equal(selected(catalog, firstDevice, 'main'), alternate)
  assert.equal(selected(catalog, second, 'main'), standard)
  assert.equal(selected(catalog, firstDevice, 'extensions'), center)
})

test('removals survive a cold start, upgrades and explicit partial recovery', () => {
  const removed = reboot(choose(choose(first(), 'main', null), 'extensions', null))
  assert.equal(selected(catalog, removed, 'main'), undefined)
  assert.equal(selected(catalog, removed, 'extensions'), undefined)
  const upgraded = [{ ...standard, digest: 'f'.repeat(64) }, center]
  assert.equal(selected(upgraded, removed, 'main'), undefined)
  assert.equal(selected(upgraded, first(), 'main'), undefined)
  const repaired = reboot(choose(removed, 'main', alternate.digest))
  assert.equal(selected(catalog, repaired, 'main'), alternate)
  assert.equal(selected(catalog, repaired, 'extensions'), undefined)
})

test('corruption, missing fields, mismatched slots and unknown versions do not install defaults', () => {
  for (const raw of ['{', 'null', '{}', '[]', '{"version":1}', '{"version":2}',
    JSON.stringify({ ...first(), main: [] }), JSON.stringify({ ...first(), extensions: 'bad' })]) {
    const state = deviceSelection(raw, catalog)
    assert.equal(state, null)
    assert.equal(selected(catalog, choose(state, 'extensions', center.digest), 'main'), undefined)
  }
  assert.equal(selected(catalog, choose(first(), 'main', center.digest), 'main'), undefined)
})

test('a fresh server, an upgrade and a withdrawn provider have distinct device choices', () => {
  const local = [{ ...standard, id: 'standard' }, { ...center, id: 'extensions' }]
  const old = [{ ...local[0], digest: 'a'.repeat(64) }]
  const extra = { ...alternate, id: 'extra', preinstall: true }
  const fresh = deviceCatalog(local, old, [])
  assert.equal(selected(fresh, deviceSelection(null, fresh), 'main'), local[0])
  const saved = choose(first(), 'main', old[0].digest)
  const upgraded = deviceCatalog(local, old, [extra, { ...local[0], digest: 'b'.repeat(64) }], saved)
  assert.equal(selected(upgraded, saved, 'main'), old[0])
  assert.equal(upgraded.length, 3)
  assert.equal(upgraded[2].preinstall, false)
  const removed = choose(saved, 'main', null)
  assert.equal(selected(deviceCatalog(local, old, [], removed), removed, 'main'), undefined)
  const withdrawn = choose(saved, 'main', extra.digest)
  assert.equal(selected(upgraded, withdrawn, 'main')?.id, 'extra')
  assert.equal(selected(deviceCatalog(local, old, [], withdrawn), withdrawn, 'main'), undefined)
})
