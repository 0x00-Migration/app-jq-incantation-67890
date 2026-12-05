// 后端核心逻辑：只用 node: 内置模块（acdev 1.2.3 官方后端规范）。
// 依赖通过参数注入，既能被 server.ts 加载，也能在本机用 test-backend.mjs 注入模拟实现来测。
const decoder = new TextDecoder()
const encoder = new TextEncoder()
const savedFile = 'saved-expressions.json'
const settingsFile = 'settings.json'
const defaultSettings = { defaultFilter: '.name', maxLines: 200 }
const MAX_LINES_MIN = 1
const MAX_LINES_MAX = 2000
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

  function pathOf(file) {
    return dataDir ? fs.join(dataDir, file) : file
  }

  async function readSaved() {
    try {
      const value = JSON.parse(decoder.decode(await fs.readFile(pathOf(savedFile))))
      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  }

  async function writeSaved(items) {
    try {
      await fs.writeFile(pathOf(savedFile), encoder.encode(JSON.stringify(items, null, 2)))
      return true
    } catch {
      return false
    }
  }

  // 设置同样落在应用数据目录；文件不存在或内容不合法时回退到默认值，不影响核心功能。
  async function readSettings() {
    try {
      const value = JSON.parse(decoder.decode(await fs.readFile(pathOf(settingsFile))))
      const out = { ...defaultSettings }
      if (typeof value.defaultFilter === 'string' && value.defaultFilter.length <= 500) {
        out.defaultFilter = value.defaultFilter
      }
      if (Number.isInteger(value.maxLines) && value.maxLines >= MAX_LINES_MIN && value.maxLines <= MAX_LINES_MAX) {
        out.maxLines = value.maxLines
      }
      return out
    } catch {
      return { ...defaultSettings }
    }
  }

  async function writeSettings(settings) {
    try {
      await fs.writeFile(pathOf(settingsFile), encoder.encode(JSON.stringify(settings, null, 2)))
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

      if (path === '/api/settings' && request.method === 'GET') {
        return Response.json({ settings: await readSettings() })
      }

      if (path === '/api/settings' && request.method === 'POST') {
        return serializeSave(async () => {
          const parsed = await bodyOf(request)
          if (parsed.error) {
            return Response.json({ ok: false, error: parsed.error }, { status: 400 })
          }
          const body = parsed.value
          const next = await readSettings()
          if (typeof body.defaultFilter === 'string') {
            if (body.defaultFilter.length > 500) {
              return Response.json({ ok: false, error: '默认表达式过长' }, { status: 400 })
            }
            next.defaultFilter = body.defaultFilter
          }
          if (body.maxLines !== undefined) {
            const value = Number(body.maxLines)
            if (!Number.isInteger(value) || value < MAX_LINES_MIN || value > MAX_LINES_MAX) {
              return Response.json({ ok: false, error: `显示行数需为 ${MAX_LINES_MIN}–${MAX_LINES_MAX} 的整数` }, { status: 400 })
            }
            next.maxLines = value
          }
          const ok = await writeSettings(next)
          return Response.json({ ok, settings: next })
        })
      }

      return new Response('not found', { status: 404 })
    },
  }
}
