// Backend self-test (run with bun): real node: spawn against the bundled jq binary,
// with an in-memory fs. Covers the backend part of jq's 4 core features.
import { spawn } from 'node:child_process'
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

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
