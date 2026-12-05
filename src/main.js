const $ = (id) => document.getElementById(id)
const jsonInput = $('json-input')
const fileInput = $('file-input')
const filterInput = $('filter-input')
const exampleSelect = $('example-select')
const exampleButton = $('example-button')
const formatButton = $('format-button')
const minifyButton = $('minify-button')
const copyButton = $('copy-button')
const runButton = $('run-button')
const saveButton = $('save-button')
const savedName = $('saved-name')
const savedList = $('saved-list')
const result = $('result')
const errorBox = $('error')
const status = $('status')
const defaultFilterInput = $('default-filter')
const maxLinesInput = $('max-lines')
const saveSettingsButton = $('save-settings-button')

// 完整结果单独保存：界面按设置截断渲染，复制仍拿到全部内容。
let fullResult = ''
let resultLimit = 200
const MAX_RESULT_CHARS = 200000

function showError(message) {
  fullResult = ''
  result.textContent = ''
  errorBox.textContent = message
  errorBox.hidden = false
  status.textContent = '操作失败'
}

// 请求序号：快速输入时只让最后一次请求更新界面，避免旧结果覆盖新结果。
let latestQuery = 0

// 按设置截断界面渲染，避免超大结果一次性塞进页面造成卡顿。
function displayResult(text) {
  const lines = text.length ? text.replace(/\n$/, '').split('\n') : []
  let shown = lines.slice(0, resultLimit).join('\n')
  let truncated = lines.length > resultLimit
  if (shown.length > MAX_RESULT_CHARS) {
    shown = shown.slice(0, MAX_RESULT_CHARS)
    truncated = true
  }
  const shownLines = shown ? shown.split('\n').length : 0
  return { shown, truncated, totalLines: lines.length, shownLines }
}

function show(data) {
  errorBox.hidden = true
  if (data.ok) {
    fullResult = data.output || ''
    const view = displayResult(fullResult)
    result.textContent = view.shown
    status.textContent = view.truncated
      ? `查询成功（共 ${view.totalLines} 行，界面显示前 ${view.shownLines} 行；复制按钮可获取完整结果）`
      : '查询成功'
  } else {
    fullResult = ''
    result.textContent = ''
    errorBox.textContent = data.error || '查询失败'
    errorBox.hidden = false
    status.textContent = '表达式有错误'
  }
  return data
}

async function runQuery(jsonText, filter) {
  const seq = ++latestQuery
  let data
  try {
    const response = await fetch('/api/jq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: jsonText, filter: filter || '.' }),
    })
    data = await response.json()
  } catch (e) {
    data = { ok: false, error: `请求失败：${String(e)}` }
  }
  if (seq !== latestQuery) return data
  return show(data)
}

async function run() {
  status.textContent = '正在运行…'
  try {
    await runQuery(jsonInput.value, filterInput.value)
  } catch (e) {
    showError(String(e))
    status.textContent = '请求失败'
  }
}

async function loadSaved() {
  savedList.replaceChildren()
  try {
    const response = await fetch('/api/expressions')
    const data = await response.json()
    for (const item of data.items || []) {
      const li = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = `${item.name}：${item.filter}`
      button.addEventListener('click', () => {
        filterInput.value = item.filter
        void run()
      })
      li.append(button)
      savedList.append(li)
    }
    status.textContent = data.items?.length ? `已加载 ${data.items.length} 条常用表达式` : '暂无常用表达式'
  } catch (e) {
    status.textContent = `读取常用表达式失败：${String(e)}`
  }
}

async function save() {
  const name = savedName.value.trim()
  const filter = filterInput.value.trim()
  if (!name || !filter) {
    status.textContent = '请填写名称，并输入要保存的表达式'
    return
  }
  const response = await fetch('/api/expressions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, filter }),
  })
  const data = await response.json()
  await loadSaved()
  status.textContent = data.ok ? `已保存「${name}」` : `保存失败：${data.error}`
}

// 设置持久化：默认表达式和界面显示行数写进应用数据目录，完全退出重开仍保留。
async function loadSettings() {
  try {
    const response = await fetch('/api/settings')
    const data = await response.json()
    const s = data.settings || {}
    if (typeof s.defaultFilter === 'string' && s.defaultFilter) {
      filterInput.value = s.defaultFilter
      defaultFilterInput.value = s.defaultFilter
    }
    if (Number.isInteger(s.maxLines)) {
      resultLimit = s.maxLines
      maxLinesInput.value = String(s.maxLines)
    }
  } catch {
    // 读取失败时用页面上的默认值，核心功能不受影响。
  }
}

async function saveSettings() {
  const defaultFilter = defaultFilterInput.value.trim() || '.'
  const maxLines = Number(maxLinesInput.value)
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > 2000) {
    status.textContent = '显示行数需填 1 到 2000 的整数'
    return
  }
  try {
    const response = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultFilter, maxLines }),
    })
    const data = await response.json()
    if (!data.ok) {
      status.textContent = `保存设置失败：${data.error || '未知错误'}`
      return
    }
    resultLimit = data.settings.maxLines
    const view = displayResult(fullResult)
    result.textContent = view.shown
    status.textContent = '设置已保存，重开应用后仍会保留'
  } catch (e) {
    status.textContent = `保存设置失败：${String(e)}`
  }
}

// 新功能 1：打开本地 JSON 文件（用户可粘贴，也可直接从本机选择文件）。
fileInput.addEventListener('change', async () => {
  const file = fileInput.files && fileInput.files[0]
  if (!file) return
  try {
    jsonInput.value = await file.text()
    status.textContent = `已打开 ${file.name}`
    await run()
  } catch (e) {
    showError(`打开文件失败：${String(e)}`)
  }
})

// 新功能 2：一键美化 JSON（缩进 2 空格）；新功能 3：一键压缩 JSON。
function reformat(spaces) {
  try {
    jsonInput.value = JSON.stringify(JSON.parse(jsonInput.value), null, spaces)
    void run().then(() => {
      status.textContent = spaces === 2 ? '已美化 JSON' : '已压缩 JSON'
    })
  } catch (e) {
    showError(`JSON 解析失败：${String(e)}`)
  }
}
formatButton.addEventListener('click', () => reformat(2))
minifyButton.addEventListener('click', () => reformat(0))

// 新功能 4：常用表达式示例，一键填入并执行。
exampleButton.addEventListener('click', () => {
  filterInput.value = exampleSelect.value
  void run().then(() => {
    status.textContent = `已填入示例：${exampleSelect.value}`
  })
})

// 新功能 5：复制结果，优先用剪贴板接口，失败时回退到选中复制。
async function copyResult() {
  const text = fullResult || result.textContent || ''
  if (!text) {
    status.textContent = '结果为空，没有可复制的内容'
    return
  }
  try {
    await navigator.clipboard.writeText(text)
    status.textContent = '已复制结果'
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.append(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    status.textContent = ok ? '已复制结果' : '复制失败，请手动选择结果文本'
  }
}
copyButton.addEventListener('click', () => void copyResult())

// 「总管能调用」加分项：把核心功能声明给总管 AI。
// acdev 1.2.3 提供 acde:actions 与 acdev action 调试命令，已实测四个功能可用。
async function registerActions() {
  try {
    const { actions } = await import('acde:actions')
    actions.handle('run_jq_filter', async (args) => {
      const data = await runQuery(String(args.json ?? ''), String(args.filter ?? '.'))
      return data.ok
        ? { ok: true, output: { output: data.output } }
        : { error: { code: 'jq_error', message: data.error } }
    })
    actions.handle('validate_jq_filter', async (args) => {
      const data = await runQuery('{}', String(args.filter ?? '.'))
      return { ok: true, output: { valid: data.ok, error: data.ok ? '' : data.error } }
    })
    actions.handle('save_jq_expression', async (args) => {
      const response = await fetch('/api/expressions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: String(args.name ?? ''), filter: String(args.filter ?? '') }),
      })
      const data = await response.json()
      await loadSaved()
      return data.ok
        ? { ok: true, output: { saved: data.items.length } }
        : { error: { code: 'save_failed', message: data.error } }
    })
    // 覆盖核心功能第 1 条：把 JSON 文本放进输入框。填入成功即成功；
    // 顺带执行一次当前表达式，查询结果作为附加信息返回，不让残留表达式导致"粘贴"这一步失败。
    actions.handle('set_json_input', async (args) => {
      const text = String(args.json ?? '')
      jsonInput.value = text
      const data = await runQuery(text, filterInput.value)
      return {
        ok: true,
        output: {
          loaded: true,
          chars: text.length,
          queryOk: data.ok,
          queryError: data.ok ? '' : data.error,
        },
      }
    })
  } catch {
    // 旧平台不提供 acde:actions 时，页面核心功能不受影响
  }
}

let timer
function scheduleRun() {
  clearTimeout(timer)
  timer = setTimeout(() => void run(), 250)
}

jsonInput.addEventListener('input', scheduleRun)
filterInput.addEventListener('input', scheduleRun)
runButton.addEventListener('click', () => void run())
saveButton.addEventListener('click', () => void save())
saveSettingsButton.addEventListener('click', () => void saveSettings())

// 先恢复设置再首次查询，保证「默认表达式」这一设置重开后确实生效。
void loadSettings().finally(() => {
  void run()
  void loadSaved()
  void registerActions()
})
