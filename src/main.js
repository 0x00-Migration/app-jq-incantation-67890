const $ = (id) => document.getElementById(id)
const jsonInput = $('json-input')
const filterInput = $('filter-input')
const runButton = $('run-button')
const saveButton = $('save-button')
const savedName = $('saved-name')
const savedList = $('saved-list')
const result = $('result')
const errorBox = $('error')
const status = $('status')

function show(data) {
  errorBox.hidden = true
  if (data.ok) {
    result.textContent = data.output
    status.textContent = '查询成功'
  } else {
    result.textContent = ''
    errorBox.textContent = data.error || '查询失败'
    errorBox.hidden = false
    status.textContent = '表达式有错误'
  }
  return data
}

async function runQuery(jsonText, filter) {
  const response = await fetch('/api/jq', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: jsonText, filter: filter || '.' }),
  })
  return show(await response.json())
}

async function run() {
  status.textContent = '正在运行…'
  try {
    await runQuery(jsonInput.value, filterInput.value)
  } catch (e) {
    result.textContent = ''
    errorBox.textContent = String(e)
    errorBox.hidden = false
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
  status.textContent = data.ok ? `已保存「${name}」` : `保存失败：${data.error}`
  await loadSaved()
}

// 「总管能调用」加分项：把核心功能声明给总管 AI。
// 选手指南说明整套功能随 acdev 下一个发布版提供，当前 2.0.7 的 acdev action
// 调试命令还不可用；这里用动态 import + try/catch 保证旧平台上页面照常工作。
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
  } catch {
    // 平台还没提供 acde:actions 时，页面功能不受影响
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

void run()
void loadSaved()
void registerActions()
