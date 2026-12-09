// Push a ref, surviving a flaky proxy.
//
//   node scripts/push.mjs <repo-path> <ref> [--tag <tag-name>] [--dry-run]
//
// Why this exists: a release was blocked for twenty minutes because `git push`
// went through a local proxy that was accepting connections but failing TLS, and
// the same network carried `gh` fine. Nothing was wrong with the repository;
// there was simply no code path that noticed "the proxy is broken, the direct
// route works" and tried the other one.
//
// What it does, in order:
//   1. Probes the proxy and the direct route with a real HTTPS request.
//   2. Pushes over whichever route answered, retrying a few times.
//   3. If the ref is a tag and git cannot get through at all, creates the tag
//      through the GitHub API, which uses a different TLS stack (Go, in `gh`)
//      and therefore a different failure mode.
//
// Exit code 0 means the ref is on the remote, however it got there.

import { spawnSync } from 'node:child_process'

const PROXY = process.env.LOCALREEL_PROXY ?? 'http://127.0.0.1:7890'
const PROBE_URL = 'https://github.com'
const ATTEMPTS = 8

const [repo, ref] = process.argv.slice(2)
const tagIndex = process.argv.indexOf('--tag')
const tag = tagIndex > 0 ? process.argv[tagIndex + 1] : null
const dryRun = process.argv.includes('--dry-run')

if (!repo || !ref) {
  console.error('usage: node scripts/push.mjs <repo-path> <ref> [--tag <tag>] [--dry-run]')
  process.exit(2)
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options })
}

/** True when `curl` reaches GitHub through the given proxy (or directly). */
function reachable(proxy) {
  const args = ['-sS', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{http_code}', '--max-time', '10']
  if (proxy) args.push('-x', proxy)
  args.push(PROBE_URL)
  const result = run('curl', args)
  return result.status === 0 && result.stdout.trim() === '200'
}

const routes = []
if (reachable(PROXY)) routes.push({ name: 'proxy', config: [`http.proxy=${PROXY}`] })
if (reachable(null)) routes.push({ name: 'direct', config: ['http.proxy='] })

if (routes.length === 0) {
  console.error('neither the proxy nor a direct connection reaches GitHub; nothing to push through')
  process.exit(1)
}
console.log(`routes: ${routes.map(route => route.name).join(', ')}`)

function push(route) {
  const args = ['-C', repo]
  for (const setting of route.config) args.push('-c', setting)
  args.push('push', 'origin', ref)
  if (dryRun) args.push('--dry-run')
  const result = run('git', args)
  if (result.status !== 0) {
    const line = (result.stderr || result.stdout).trim().split('\n').pop()
    console.log(`  ${route.name}: ${line}`)
    return false
  }
  return true
}

for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
  for (const route of routes) {
    if (push(route)) {
      console.log(`pushed ${ref} via ${route.name} (attempt ${attempt})`)
      process.exit(0)
    }
  }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
}

if (!tag) {
  console.error(`could not push ${ref} through any route`)
  process.exit(1)
}

// Last resort: create the tag ref through the API. This makes a lightweight tag
// rather than the annotated one git would have pushed, which is worth knowing
// when the tag is meant to carry a message.
const remote = run('git', ['-C', repo, 'remote', 'get-url', 'origin']).stdout.trim()
const slug = remote.replace(/\.git$/, '').split(/[:/]/).slice(-2).join('/')
// `rev-parse` echoes the argument back when it cannot resolve it, with a non-zero
// status, so the status is the thing to trust and the result must be a commit.
const resolved = run('git', ['-C', repo, 'rev-parse', '--verify', `${ref}^{commit}`])
const sha = resolved.status === 0 ? resolved.stdout.trim() : ''
if (!/^[0-9a-f]{40}$/.test(sha)) {
  console.error(`cannot resolve ${ref} to a commit`)
  process.exit(1)
}
if (dryRun) {
  console.log(`would create ${slug} tag ${tag} at ${sha} through the API`)
  process.exit(0)
}
const created = run('gh', [
  'api',
  '-X', 'POST',
  `repos/${slug}/git/refs`,
  '-f', `ref=refs/tags/${tag}`,
  '-f', `sha=${sha}`,
])
if (created.status !== 0) {
  console.error(`api fallback failed: ${(created.stderr || created.stdout).trim()}`)
  process.exit(1)
}
console.log(`created tag ${tag} at ${sha} through the API (lightweight, no message)`)
