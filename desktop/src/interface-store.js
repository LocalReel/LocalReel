'use strict'

const fs = require('node:fs')
const path = require('node:path')

// The owned server can bind a different loopback port on every launch.
// Keep package choices in this desktop profile, outside the browser origin.
function interfaceStore(profile) {
  const file = path.join(profile, 'interface.json')
  const workspaceFile = path.join(profile, 'workspace.json')
  function read() {
    try {
      return fs.readFileSync(file, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  function save(expected, value) {
    if (typeof value !== 'string' || value.length > 256) return false
    const next = JSON.parse(value)
    const valid = digest => digest === null || (typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest))
    if (next?.version !== 1 || !valid(next.main) || !valid(next.extensions)) return false
    if (read() !== expected) return false
    const data = JSON.stringify({ version: 1, main: next.main, extensions: next.extensions })
    fs.writeFileSync(file + '.tmp', data, { mode: 0o600, flush: true })
    fs.renameSync(file + '.tmp', file)
    return true
  }

  function workspaceRead() {
    try {
      return fs.readFileSync(workspaceFile, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  function workspaceSave(value) {
    if (typeof value !== 'string' || Buffer.byteLength(value) > 256 * 1024) return false
    fs.writeFileSync(workspaceFile + '.tmp', value, { mode: 0o600, flush: true })
    fs.renameSync(workspaceFile + '.tmp', workspaceFile)
    return true
  }

  return { read, save, workspaceRead, workspaceSave }
}

module.exports = { interfaceStore }
