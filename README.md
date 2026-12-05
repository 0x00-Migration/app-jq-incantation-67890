# jq for Dopame OS

把 jq 1.8.2 命令行工具迁进 Dopame OS：前端页面负责输入 JSON 和过滤表达式，后端调用随包的 jq 二进制执行查询，界面完全自己写。

## 原项目

- 地址：https://github.com/jqlang/jq
- 版本：jq-1.8.2
- 许可证：MIT（原文见 `LICENSE`，来自上游 `COPYING`，版权与署名原样保留）

## 改了什么

- 新增根目录 `server.ts`：按 acdev 1.2.3 官方后端规范，用 `node:child_process` / `node:fs/promises` / `node:path` 实现，导出 `default { fetch(request) }`，提供 `POST /api/jq`、`GET /api/expressions`、`POST /api/expressions`。
- 新增 `src/jq-core.js`：调用随包 jq、收集 stdout/stderr、读写常用表达式；依赖通过参数注入，便于本机自测。
- 新增页面 `index.html` + `src/main.js`：JSON 输入、表达式输入、实时结果、jq 报错展示、常用表达式保存；页面只用同源 `fetch('/api/...')`。
- 新增 `acde.config.jsonc`：声明 `backend.files = ["workers"]` 和 3 个 `actions`。
- **未改动 jq 源码**；只随包带官方 Linux x86_64 可执行文件（`workers/jq-linux-amd64`，需可执行权限）。`workers/jq-win64.exe` 仅供 Windows 本机调试，不参与验收。

## 安装

在 Dopame OS 中直接安装本应用即可。不需要另外安装 jq，不需要配置环境变量，不需要手动建目录或敲命令。

## 服务

- **随包带的**：jq 1.8.2 Linux x86_64 可执行文件，位于 `workers/`，构建时由 `backend.files` 拷到 `backend/workers/`。后端用 `node:child_process` 的 `spawn` 以子进程调用，用 stdin 传 JSON、stdout/stderr 收结果；相对后端自身文件定位，不写绝对路径。**后端不对外开 TCP 端口**：`listen()` 由 acdev 运行时接管成应用私有 Unix 套接字，因此不涉及端口冲突。
- **现场安装的**：无。
- **数据**：常用表达式写入应用数据目录（`ACDE_APP_DATA`，也是后端工作目录）下的 `saved-expressions.json`，不写安装目录；完全退出应用再打开，数据仍在。

## 核心功能怎么验

1. **粘贴或打开一份 JSON**：在「JSON 内容」输入框粘贴 `{"a":1,"tags":["x","y"]}`。
2. **输入过滤表达式，结果实时显示**：输入 `.a`，结果区出现 `1`；输入 `.tags[0]`，结果区出现 `"x"`。
3. **表达式写错时显示错误信息**：输入 `.[`（缺闭合括号），结果区以红色显示 jq 的解析错误原文，状态栏显示「表达式有错误」，页面不白屏。
4. **保存常用表达式，重开后还在**：填名称如「取首项」、表达式 `.tags[0]`，点「保存当前表达式」；完全关闭应用再打开，列表中仍有该项，点它自动填入并执行。

## 新功能

无（先把四条核心功能和四项质量标准守住；后续再加会按「用途 → 验证步骤」补写）。

## 总管

- **总管能操作**：所有输入框有 `<label for>` 关联；按钮为原生 `<button>` 且有文字；结果区 `aria-live="polite"`；状态用 `role="status"`，报错用 `role="alert"`。
- **总管能调用**：声明 `run_jq_filter`（执行查询）、`validate_jq_filter`（检查表达式）、`save_jq_expression`（保存常用表达式）三个功能，分别覆盖核心功能第 2、3、4 条；处理函数在 `src/main.js` 用 `acde:actions` 登记，平台暂未提供该模块时页面照常工作。
  > 说明：选手指南写明整套「总管能调用」能力随 acdev 下一个发布版提供、发布后发公告才开始验收。当前版本已把声明与处理函数写好，待官方公告后升级 acdev 即可。

## 已知问题

- 只随包 Linux x86_64 版 jq；其他 CPU 架构未适配。
- 一次处理一份 JSON 文本，不支持超大文件流式处理；表达式最长按页面输入框限制。
- 「总管能调用」依赖官方下一版 acdev，当前版本无法在本机调试该加分项。
- Windows 本机可用 acdev 1.2.3 直接 `acdev build` + `acde app jq` 预览；正式构建由 CI（Linux）完成。

## 开发自测

```powershell
bun install
bun test-backend.mjs      # 6 项后端逻辑测试
acdev check
acdev check --platform linux
```

每次 `git push` 会自动跑 `acdev check` + `acdev build`，结果见仓库 Actions 页面。

## AI 工具

WorkBuddy（阅读赛事文档与开发者文档、生成适配层代码、编写并复核本 README、执行自动化测试）。迁移后的代码归选手所有，遵守 jq 的 MIT 许可证。
