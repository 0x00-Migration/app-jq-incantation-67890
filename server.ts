// acdev 1.2.3 官方后端规范：根目录 server.ts 导出 default { fetch }。
// 用 node: 内置模块；listen() 由运行时接管成应用私有套接字，不对外开端口。
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApi } from './src/jq-core.js'

// backend.files 把 workers/ 原样拷到 backend/workers/，用自身文件位置定位，不写绝对路径。
const here = dirname(fileURLToPath(import.meta.url))
const name = process.platform === 'win32' ? 'jq-win64.exe' : 'jq-linux-amd64'
const jqPath = join(here, 'workers', name)

// 应用数据目录：backend 的工作目录就是它；写这里，不写安装目录。
const dataDir = process.env.ACDE_APP_DATA || process.cwd()

const fs = {
  join,
  readFile: (p) => readFile(p),
  writeFile: async (p, bytes) => {
    await mkdir(dirname(p), { recursive: true })
    await writeFile(p, bytes)
  },
}

export default createApi({ spawn, fs, jqPath, dataDir })
