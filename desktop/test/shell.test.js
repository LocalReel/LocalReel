'use strict'

/**
 * The boot window and the files it depends on.
 *
 * These are the parts of the shell that are pure data and cannot be proven by
 * opening a window: where the logs live, that the boot page is actually locked
 * down, and that the colour the frame is painted with is the colour the page
 * will paint.
 */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const { logsDirectory, startUrl } = require('../src/navigation')

test('recovery is explicit and stays on the server origin', () => {
  const base = 'http://127.0.0.1:33771'
  assert.equal(startUrl(base, ['--recover-ui']), base + '/?recover-ui=1')
  assert.equal(startUrl(base + '/', ['--recover-ui']), base + '/?recover-ui=1')
  assert.equal(startUrl(base, ['--recover-ui=https://example.com']), base + '/')
  assert.equal(startUrl(base), base + '/')
})
const design = require('../src/design/tokens.cjs')
const { interfaceStore } = require('../src/interface-store')

test('desktop choices survive port changes and stale windows cannot undo a removal', t => {
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'localreel-ui-'))
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }))
  const first = interfaceStore(profile)
  const removed = JSON.stringify({ version: 1, main: null, extensions: null })
  assert.equal(first.read(), null)
  assert.equal(first.save(null, removed), true)
  const second = interfaceStore(profile)
  assert.equal(second.read(), removed)
  const other = JSON.stringify({ version: 1, main: 'a'.repeat(64), extensions: null })
  assert.equal(second.save(null, other), false)
  assert.equal(second.save(removed, JSON.stringify({ version: 1, main: 'bad', extensions: null })), false)
  assert.equal(first.read(), removed)
  assert.equal(second.save(removed, other), true)
  assert.equal(first.read(), other)
})

test('layout workspace snapshots survive port changes in the desktop profile store', t => {
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'localreel-ws-'))
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }))
  const first = interfaceStore(profile)
  assert.equal(first.workspaceRead(), null)
  const snapshot = JSON.stringify({ schema: 'localreel.workspace/v1', experiences: [] })
  assert.equal(first.workspaceSave(snapshot), true)
  assert.equal(interfaceStore(profile).workspaceRead(), snapshot)
  assert.equal(first.workspaceSave('x'.repeat(256 * 1024 + 1)), false)
  assert.equal(first.workspaceSave(42), false)
  assert.equal(interfaceStore(profile).workspaceRead(), snapshot)
})

const root = path.join(__dirname, '..')

test('logs live in the platform data directory', () => {
  assert.match(logsDirectory({}), /[/\\]LocalReel[/\\]logs$/)
  assert.match(
    logsDirectory({ LOCALREEL_LOG_DIR: '/tmp/somewhere' }),
    /^[/\\]tmp[/\\]somewhere$/,
  )
})

test('LOCALREEL_LOG_DIR wins over the platform default', () => {
  const override = logsDirectory({ LOCALREEL_LOG_DIR: 'D:\\logs' })
  assert.equal(override, 'D:\\logs')
})

test('the boot page allows no inline and no remote content', () => {
  const html = fs.readFileSync(path.join(root, 'src', 'boot', 'boot.html'), 'utf8')

  const policy = html.match(/Content-Security-Policy"\s+content="([^"]+)"/)
  assert.ok(policy, 'the boot page must carry its own CSP')
  assert.match(policy[1], /default-src 'none'/)
  assert.match(policy[1], /script-src 'self'/)
  assert.doesNotMatch(policy[1], /unsafe-inline|unsafe-eval/)
  assert.doesNotMatch(policy[1], /https?:/)

  // No inline script, and no inline event handler attributes.
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline <script>')
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'no inline event handlers')
})

test('every stylesheet and script the boot page loads resolves', () => {
  const html = fs.readFileSync(path.join(root, 'src', 'boot', 'boot.html'), 'utf8')

  const referenced = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(match => match[1])
  assert.ok(referenced.length >= 3, 'the boot page must load its stylesheets and script')

  // Resolve each reference the way the browser will, relative to the page. A
  // path that merely *looks* right is the defect this test exists for: the
  // first version matched the string `./design/tokens.css` while the file was
  // one directory up, so the boot window rendered with no tokens at all.
  for (const reference of referenced) {
    assert.ok(!/^https?:|^data:/.test(reference), `${reference} must be a local file`)
    const target = path.resolve(path.join(root, 'src', 'boot'), reference)
    assert.ok(fs.existsSync(target), `${reference} does not exist (looked in ${target})`)
  }
})

test('the window colour is the same colour the page paints', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'design', 'css', 'tokens.css'), 'utf8')
  const declared = css.match(/--bg:\s*([^;]+);/)
  assert.ok(declared, 'tokens.css must declare --bg')

  // The frame is painted before any stylesheet loads, so these two must agree
  // or the window flashes a different colour for a moment on every launch.
  assert.equal(design.themes.cinema.background.toLowerCase(), declared[1].trim().toLowerCase())
})

test('every palette a window can open in has a background', () => {
  for (const [name, theme] of Object.entries(design.themes)) {
    assert.match(theme.background, /^#[0-9a-f]{6}$/i, `${name} background must be a hex colour`)
    assert.match(theme.foreground, /^#[0-9a-f]{6}$/i, `${name} foreground must be a hex colour`)
  }
  assert.ok(design.themes[design.defaultTheme], 'the default theme must exist')
})

test('the preload exposes only the boot contract', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8')
  const exposed = source.match(/exposeInMainWorld\('localreel',\s*\{([\s\S]*?)\n\}\)/)
  assert.ok(exposed, 'the preload must expose one namespaced API')

  const names = [...exposed[1].matchAll(/^\s{2}([a-zA-Z]+):/gm)].map(match => match[1])
  assert.deepEqual(names.sort(), [
    'onFailure',
    'onStatus',
    'onTheme',
    'openLogs',
    'platform',
    'quit',
    'retry',
    'setTheme',
    'titleBarInset',
  ])
})

test('the preload says how much room the window buttons take', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'preload.js'), 'utf8')
  // The page cannot measure the system's own buttons, so this number is the
  // only thing keeping the app's top-bar controls from sliding underneath them.
  assert.match(source, /'win32'\s*\?\s*\{ left: 0, right: 138 \}/)
  assert.match(source, /'darwin'\s*\?\s*\{ left: 78, right: 0 \}/)
})
