// Backend self-test (run with bun): real node: spawn against the bundled jq binary,
// with an in-memory fs. Covers the 4 core features plus robustness fixes.
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApi } from './src/jq-core.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const store = new Map()

const fs = {
  join,
  readFile: async (p) => {
    if (!store.has(p)) throw new Error('ENOENT')
    return encoder.encode(store.get(p))
  },
  writeFile: async (p, bytes) => { store.set(p, decoder.decode(bytes)) },
}

const here = dirname(fileURLToPath(import.meta.url))
const jqPath = join(here, 'workers', process.platform === 'win32' ? 'jq-win64.exe' : 'jq-linux-amd64')
const app = createApi({ spawn, fs, jqPath, dataDir: '/test-data' })

async function post(path, body) {
  const response = await app.fetch(new Request(`http://acde.local${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
  return { status: response.status, data: await response.json() }
}

async function get(path) {
  const response = await app.fetch(new Request(`http://acde.local${path}`))
  return { status: response.status, data: await response.json() }
}

let passed = 0
let failed = 0
function check(name, condition, detail) {
  if (condition) { passed++; console.log(`PASS  ${name}`) }
  else { failed++; console.log(`FAIL  ${name} -> ${JSON.stringify(detail)}`) }
}

const sample = '{"name":"Star Hunter","stars":1000,"tags":["jq","dopame"]}'

// --- 4 core features ---
const ok = await post('/api/jq', { json: sample, filter: '.name' })
check('correct filter returns result', ok.data.ok === true && ok.data.output.trim() === '"Star Hunter"', ok.data)

const complex = await post('/api/jq', { json: sample, filter: '.tags[0]' })
check('complex filter works', complex.data.ok === true && complex.data.output.trim() === '"jq"', complex.data)

const bad = await post('/api/jq', { json: sample, filter: '.[' })
check('invalid filter returns jq error', bad.data.ok === false && typeof bad.data.error === 'string' && bad.data.error.length > 0, bad.data)

const saved = await post('/api/expressions', { name: 'name-first', filter: '.name' })
check('save expression', saved.data.ok === true, saved.data)
const loaded = await get('/api/expressions')
check('expression persists', loaded.data.items?.some((x) => x.name === 'name-first' && x.filter === '.name'), loaded.data)

const missing = await app.fetch(new Request('http://acde.local/nope'))
check('unknown path returns 404', missing.status === 404, missing.status)

// --- robustness ---
// A filter starting with '-' must be treated as a filter, never as a jq option.
const injected = await post('/api/jq', { json: sample, filter: '--help' })
check('leading-dash filter is not an option', injected.data.ok === false && !String(injected.data.error).includes('Usage:'), injected.data)

const badBody = await app.fetch(new Request('http://acde.local/api/jq', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'not json',
}))
check('malformed body returns 400', badBody.status === 400, badBody.status)

const tooBig = await post('/api/jq', { json: 'x'.repeat(513 * 1024), filter: '.' })
check('oversized input returns 413', tooBig.status === 413, tooBig.status)

const emptySave = await post('/api/expressions', { name: '', filter: '.' })
check('empty name returns 400', emptySave.status === 400, emptySave.status)

// Two saves in flight must not overwrite each other.
await Promise.all([
  post('/api/expressions', { name: 'concurrent-a', filter: '.a' }),
  post('/api/expressions', { name: 'concurrent-b', filter: '.b' }),
])
const afterConcurrent = await get('/api/expressions')
const names = afterConcurrent.data.items.map((x) => x.name)
check('concurrent saves keep both', names.includes('concurrent-a') && names.includes('concurrent-b'), names)

// A hung jq process must be killed and the request answered with an error.
function hangingSpawn() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdin = { end() {} }
  child.kill = () => {}
  return child
}
const timeoutApp = createApi({ spawn: hangingSpawn, fs, jqPath, dataDir: '/timeout', timeoutMs: 60 })
const started = Date.now()
const timedOut = await timeoutApp.fetch(new Request('http://acde.local/api/jq', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ json: sample, filter: '.' }),
}))
const timedOutData = await timedOut.json()
check('hung query times out', timedOutData.ok === false && String(timedOutData.error).includes('超时') && Date.now() - started < 2000, timedOutData)

// --- persistent settings ---
const defaults = await get('/api/settings')
check('settings default when missing', defaults.data.settings?.defaultFilter === '.name' && defaults.data.settings?.maxLines === 200, defaults.data)

const setOk = await post('/api/settings', { defaultFilter: '.tags[0]', maxLines: 25 })
check('save settings', setOk.data.ok === true && setOk.data.settings.defaultFilter === '.tags[0]' && setOk.data.settings.maxLines === 25, setOk.data)

const reread = await get('/api/settings')
check('settings persist', reread.data.settings.defaultFilter === '.tags[0]' && reread.data.settings.maxLines === 25, reread.data)

const badLines = await post('/api/settings', { maxLines: 9999 })
check('invalid maxLines returns 400', badLines.status === 400, badLines.status)

store.set(join('/test-data', 'settings.json'), 'not json')
const recovered = await get('/api/settings')
check('corrupt settings fall back to defaults', recovered.data.settings.defaultFilter === '.name' && recovered.data.settings.maxLines === 200, recovered.data)

// Settings and expressions share the same serialized write chain.
await Promise.all([
  post('/api/settings', { defaultFilter: '.stars', maxLines: 40 }),
  post('/api/expressions', { name: 'alongside-settings', filter: '.stars' }),
])
const both = await get('/api/settings')
const bothSaved = await get('/api/expressions')
check('settings and expressions coexist', both.data.settings.defaultFilter === '.stars' && bothSaved.data.items.some((x) => x.name === 'alongside-settings'), { settings: both.data, items: bothSaved.data.items.length })

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
