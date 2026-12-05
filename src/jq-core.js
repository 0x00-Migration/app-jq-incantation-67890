// 后端核心逻辑：只用 node: 内置模块（acdev 1.2.3 官方后端规范）。
// 依赖通过参数注入，既能被 server.ts 加载，也能在本机用 test-backend.mjs 注入模拟实现来测。
const decoder = new TextDecoder()
const encoder = new TextEncoder()
const savedFile = 'saved-expressions.json'

export function createApi({ spawn, fs, jqPath, dataDir }) {
  function runJq(input, filter) {
    return new Promise((resolve) => {
      let out = ''
      let err = ''
      let settled = false
      const done = (value) => {
        if (settled) return
        settled = true
        resolve(value)
      }
      let child
      try {
        child = spawn(jqPath, [filter || '.'], { stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        return done({ ok: false, error: String(error) })
      }
      child.stdout.on('data', (bytes) => { out += decoder.decode(bytes, { stream: true }) })
      child.stderr.on('data', (bytes) => { err += decoder.decode(bytes, { stream: true }) })
      child.on('error', (error) => done({ ok: false, error: String(error) }))
      child.on('close', (code) => {
        if (code === 0) done({ ok: true, output: out })
        else done({ ok: false, error: err.trim() || 'jq 执行失败' })
      })
      try {
        child.stdin.end(encoder.encode(input))
      } catch (error) {
        done({ ok: false, error: String(error) })
      }
    })
  }

  function pathOfSaved() {
    return dataDir ? fs.join(dataDir, savedFile) : savedFile
  }

  async function readSaved() {
    try {
      const value = JSON.parse(decoder.decode(await fs.readFile(pathOfSaved())))
      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  }

  async function writeSaved(items) {
    try {
      await fs.writeFile(pathOfSaved(), encoder.encode(JSON.stringify(items, null, 2)))
      return true
    } catch {
      return false
    }
  }

  async function bodyOf(request) {
    try {
      const value = await request.json()
      return value && typeof value === 'object' ? value : {}
    } catch {
      return {}
    }
  }

  return {
    async fetch(request) {
      const path = new URL(request.url).pathname

      if (path === '/api/jq' && request.method === 'POST') {
        const body = await bodyOf(request)
        const input = typeof body.json === 'string' ? body.json : ''
        const filter = typeof body.filter === 'string' && body.filter.trim()
          ? body.filter.trim()
          : '.'
        return Response.json(await runJq(input, filter))
      }

      if (path === '/api/expressions' && request.method === 'GET') {
        return Response.json({ items: await readSaved() })
      }

      if (path === '/api/expressions' && request.method === 'POST') {
        const body = await bodyOf(request)
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        const filter = typeof body.filter === 'string' ? body.filter.trim() : ''
        if (!name || !filter) {
          return Response.json({ ok: false, error: '名称和表达式都不能为空' }, { status: 400 })
        }
        const items = (await readSaved()).filter((item) => item.name !== name)
        items.push({ name, filter })
        const ok = await writeSaved(items)
        return Response.json({ ok, items })
      }

      return new Response('not found', { status: 404 })
    },
  }
}
