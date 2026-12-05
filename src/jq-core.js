// 后端核心逻辑：只用 node: 内置模块（acdev 1.2.3 官方后端规范）。
// 依赖通过参数注入，既能被 server.ts 加载，也能在本机用 test-backend.mjs 注入模拟实现来测。
const decoder = new TextDecoder()
const encoder = new TextEncoder()
const savedFile = 'saved-expressions.json'
const MAX_INPUT_BYTES = 512 * 1024
const JQ_TIMEOUT_MS = 8000

export function createApi({ spawn, fs, jqPath, dataDir, timeoutMs = JQ_TIMEOUT_MS }) {
  // 保存是「读-改-写」，串行化避免两个窗口同时保存时后写覆盖先写。
  let saveChain = Promise.resolve()
  function serializeSave(task) {
    const next = saveChain.then(task, task)
    saveChain = next.then(() => {}, () => {})
    return next
  }

  function runJq(input, filter) {
    return new Promise((resolve) => {
      let out = ''
      let err = ''
      let settled = false
      let child
      let timer
      const done = (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
      try {
        // '--' 终止选项解析，防止以 '-' 开头的表达式被当成 jq 命令行选项。
        child = spawn(jqPath, ['--', filter || '.'], { stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        return done({ ok: false, error: String(error) })
      }
      timer = setTimeout(() => {
        try { child.kill() } catch {}
        done({ ok: false, error: `查询超时（超过 ${Math.round(timeoutMs / 1000)} 秒），已停止执行` })
      }, timeoutMs)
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
      return value && typeof value === 'object' ? { value } : { error: '请求体必须是 JSON 对象' }
    } catch {
      return { error: '请求体不是合法的 JSON' }
    }
  }

  return {
    async fetch(request) {
      const path = new URL(request.url).pathname

      if (path === '/api/jq' && request.method === 'POST') {
        const parsed = await bodyOf(request)
        if (parsed.error) {
          return Response.json({ ok: false, error: parsed.error }, { status: 400 })
        }
        const body = parsed.value
        const input = typeof body.json === 'string' ? body.json : ''
        const filter = typeof body.filter === 'string' && body.filter.trim()
          ? body.filter.trim()
          : '.'
        if (encoder.encode(input).length > MAX_INPUT_BYTES) {
          return Response.json({ ok: false, error: 'JSON 内容超过 512 KB，请分批查询' }, { status: 413 })
        }
        return Response.json(await runJq(input, filter))
      }

      if (path === '/api/expressions' && request.method === 'GET') {
        return Response.json({ items: await readSaved() })
      }

      if (path === '/api/expressions' && request.method === 'POST') {
        return serializeSave(async () => {
          const parsed = await bodyOf(request)
          if (parsed.error) {
            return Response.json({ ok: false, error: parsed.error }, { status: 400 })
          }
          const body = parsed.value
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          const filter = typeof body.filter === 'string' ? body.filter.trim() : ''
          if (!name || !filter) {
            return Response.json({ ok: false, error: '名称和表达式都不能为空' }, { status: 400 })
          }
          const items = (await readSaved()).filter((item) => item.name !== name)
          items.push({ name, filter })
          const ok = await writeSaved(items)
          return Response.json({ ok, items })
        })
      }

      return new Response('not found', { status: 404 })
    },
  }
}