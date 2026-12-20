'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { backgroundMode } = require('../src/background')

function profile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'localreel-tray-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('background mode persists, hides only the last window and never blocks quit', t => {
  const dir = profile(t)
  const tray = () => ({ destroy: t.mock.fn(), isDestroyed: () => false })
  const mode = backgroundMode(dir, tray)
  const window = { hide: t.mock.fn() }
  const event = { preventDefault: t.mock.fn() }
  const windows = new Set([window])
  mode.close(event, window, windows, false)
  assert.equal(mode.enabled(), false)
  assert.equal(mode.set(true), true)
  mode.close(event, window, new Set([window, {}]), false)
  mode.close(event, window, windows, true)
  assert.equal(event.preventDefault.mock.callCount(), 0)
  mode.close(event, window, windows, false)
  assert.equal(event.preventDefault.mock.callCount(), 1)
  assert.equal(window.hide.mock.callCount(), 1)
  mode.dispose()
  const restored = backgroundMode(dir, tray)
  assert.equal(restored.enabled(), true)
  assert.throws(() => restored.set('false'))
  restored.set(false)
  assert.equal(backgroundMode(dir, tray).enabled(), false)
})

test('tray or persistence failures leave a working close button', t => {
  const dir = profile(t)
  const failed = backgroundMode(dir, () => { throw Error('no tray') })
  assert.throws(() => failed.set(true))
  assert.equal(failed.enabled(), false)
  const destroy = t.mock.fn()
  const mode = backgroundMode(path.join(dir, 'missing'), () => ({ destroy, isDestroyed: () => false }))
  assert.throws(() => mode.set(true))
  assert.equal(mode.enabled(), false)
  assert.equal(destroy.mock.callCount(), 1)
})
