'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { resolveAppTarget } = require('../src/window-target')

const origin = 'http://127.0.0.1:34789'

test('new-window targets must stay on the app origin', () => {
  assert.equal(resolveAppTarget(origin, '/watch/3?t=4'), `${origin}/watch/3?t=4`)
  assert.equal(resolveAppTarget(origin, '/'), `${origin}/`)
  assert.equal(resolveAppTarget(origin, '//evil.example/watch'), null)
  assert.equal(resolveAppTarget(origin, 'https://evil.example/'), null)
  assert.equal(resolveAppTarget(origin, '/\\evil.example/watch'), null)
  assert.equal(resolveAppTarget(origin, 'javascript:alert(1)'), null)
  assert.equal(resolveAppTarget(origin, 42), null)
  assert.equal(resolveAppTarget('', '/'), null)
})
