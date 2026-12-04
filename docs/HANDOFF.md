# SPICE Rewind 交接指南(HANDOFF)

本文面向在**新电脑**上接手本项目、对项目一无所知的 AI 编码代理。正文用中文,代码标识符、命令、路径保持英文。
所有陈述基于对仓库文件的实际阅读(`package.json`、`electron-builder.yml`、`vite*.config.ts`、`vitest.config.ts`、`tsconfig*.json`、`.gitignore`、`.kiro/**`、`README.md`、`docs/*.md`、`src/**`、`scripts/**`、`git log`)和实际运行(`npm.cmd test`、CLI 对样例的输出)。无法从文件或运行结果确认的内容标注【推测/需验证】。

文中"用户"指项目所有者(不会编程,所有代码由代理编写)。

> **最新状态(2026-12-04,覆盖下文中更早的描述)**
> - 审计只基于 Canonical SPICE 视图(`parseSpice(generateSpice(model))`),`missing-i2c-pullup` 规则已删除。CLI 管道、直接审计、网页版和桌面端结果一致。下文 4.7、第 5 节、第 8 节已同步更正。
> - 桌面端:可同时监视多个文件夹,所有快照写入同一个中央库 `%APPDATA%\spice-rewind\snapshots`;版本按主芯片分组为"项目",可加备注;设置为可折叠分组(常规、外观、快照库、KiCad、嘉立创 EDA、AI 审查连接);主题配色有对比度下限;AI 审阅可发送到用户配置的 OpenAI 兼容服务(密钥用系统加密保存)。
> - KiCad 适配器:`src/node/kicadCli.ts`、`src/node/kicadProject.ts`,规格 `.kiro/specs/kicad-adapter/`。
> - 嘉立创 EDA 适配器:`src/node/jlcCli.ts`、`src/node/jlcProject.ts`,规格 `.kiro/specs/jlceda-adapter/`。两者共用注册表安装目录查找 `src/node/installLocations.ts`。
> - 打包产物:`release/SPICE-Rewind-0.1.0-portable.exe` 与 `release/SPICE-Rewind-0.1.0-win-x64.zip`。
> - 依赖安全:`package.json` 的 `overrides` 把 `tar` 固定到 `^8.1.2`、`minimatch` 到 `^11.0.8`,`npm audit` 为 0。
> - 构建前用 `scripts/cleanDirs.mjs` 逐个文件清空 `dist/web`、`dist/main`:本机 Node 24.12 的 `fs.rmSync(dir, {recursive: true})` 在含中文的路径下静默不删除(Vite 的 `emptyOutDir` 也受影响)。
> - 后台运行:可选开机自启(带 `--hidden` 参数隐藏启动)、托盘图标、关闭窗口收到托盘、单实例(再次启动会显示已有窗口)。嘉立创工程每天 23:59 固定备份一次(编辑器开着也备份,取最后保存的内容,无设置项)。多原理图工程每张原理图各存一条历史。规格 `.kiro/specs/background-backup/`。
> - 快照库清理:设置 → 快照库 → 选日期 → 一键清理,删除该日期之前的版本,每个项目最新的一个版本始终保留,删除前弹窗确认。版本号不会因清理而重排。
> - Windows CI:`.github/workflows/windows.yml` 在全新 Windows 虚拟机上跑测试、打包冒烟测试、全新安装 KiCad 后的查找与导出。
> - 测试:59 个文件、419 个用例(本机)。
> - **0.1.1(2026-12-04)**:修复 KiCad 导出死循环。kicad-cli 10 导出时会在工程目录创建并删除 `~<工程>.kicad_pro.lck`,旧逻辑把删除当成"用户关闭 KiCad"而无限重复导出。现在导出期间及其后 2 秒内忽略锁文件事件,之后重新读取目录中真实存在的锁文件。Release `v0.1.1` 为最新版。
> - **已发布(2026-12-04)**:仓库 `jmvbj/spice-rewind` 已公开(MIT);网页版 https://jmvbj.github.io/spice-rewind/ 已由 Pages 工作流部署并实测可用;Release `v0.1.0`(标签指向 `02653cd`)含便携版 exe、zip(内含 `sample-netlists/`)和 `sample-netlists.zip`。规格 `.kiro/specs/submission-release/`。
> - **提交前仍需用户完成**:录制 3 分钟内的演示视频并公开上传;在 Devpost 填写表单(文字取自 `docs/devpost.md`)。截止:太平洋时间 2026-12-04 14:00(北京时间 12-05 06:00)。

---

## 1. 项目概述

- **名称**:SPICE Rewind(`package.json` 中 `name: spice-rewind`,`version: 0.1.0`,`private: true`,`"type": "module"`)。
- **一句话**:把 EDA 导出的网表(嘉立创 EDA 的 `PROTEL NETLIST 2.0`、KiCad `.net` S-expression)转成规范、确定性的 SPICE 风格文本,对被监视文件夹的每个版本做快照,在连接关系层面做 diff,用本地硬件规则做审计,并打包成 AI 评审材料。
- **参赛信息**:Kiroween 2026,**Resurrection** 赛道。**截止时间 2026-12-04 14:00 PT(北京时间 2026-12-05 06:00)**。
- **理念**:复活 1973 年的两个想法:(1) 文本优先的 SPICE "卡片组(card deck)"网表作为阅读电路的主界面;(2) UNIX 管道哲学,小工具通过文本流组合,例如 `eda2spice | spicediff | spiceaudit`(注意 `spicediff` 实际接受两个文件参数,不读 stdin,见第 4.9 节)。**不做电路仿真**:没有 MNA 求解器、没有芯片耐压数据库、没有严格图同构。
- **四个交付渠道,共用 `src/core/` 一个纯引擎**:
  1. Windows 桌面应用(Electron,琥珀色 CRT 三栏界面,文件夹监视,快照,便携 exe)。
  2. 网页版(纯浏览器,不上传文件,部署到 GitHub Pages)。
  3. CLI 三件套:`eda2spice`、`spicediff`、`spiceaudit`。
  4. MCP stdio 服务器:`get_latest_spice`、`get_diff`、`run_audit`。
- **目标用户**:使用嘉立创 EDA(导出 `PROTEL NETLIST 2.0`)或 KiCad(导出 `.net`)的硬件工程师。
- **范围外**(`.kiro/steering/product.md`):磁带音频快照、真实 SPICE 仿真、macOS 构建、代码签名。
- **GitHub**:账号 `jmvbj`;计划仓库 `jmvbj/spice-rewind`(`README.md`、`scripts/publish.ps1`、`scripts/release.ps1`、`src/renderer/App.tsx` 里的链接都以它为准)。**该仓库尚未创建、本地代码尚未推送**:`git remote -v` 输出为空,本地分支为 `main`。网页版 URL 预期为 `https://jmvbj.github.io/spice-rewind/`,发布后才会生效。

---

## 2. 当前进度

### 2.1 `.kiro/specs/spice-rewind/tasks.md` 顶层任务状态

规格类型:`.config.kiro` 为 `workflowType: requirements-first`、`specType: feature`。

| # | 任务 | 状态 |
|---|---|---|
| 1 | 脚手架、仓库卫生、steering 文件(1.1–1.4) | 已完成 |
| 2 | 核心类型、格式检测、Protel 解析器(2.1–2.4 完成) | 已完成;**2.5 可选单测 `*` 未做(见下)** |
| 3 | KiCad 解析器与解析入口(3.1、3.2) | 已完成;3.3 `*` 未做 |
| 4 | 规范 SPICE 生成(4.1、4.2、4.7 完成) | 已完成;4.3–4.6 四个属性测试 `*` 未做 |
| 5 | Diff 引擎(5.1、5.2) | 已完成;5.3–5.5 属性测试 `*` 未做 |
| 6 | 审计引擎(6.1–6.3) | 已完成;6.4–6.6 `*` 未做 |
| 7 | AI 评审包(7.1) | 已完成 |
| 8 | CLI 工具(8.1–8.3) | 已完成;8.4 `*` 未做 |
| 9 | 检查点:核心与 CLI | 已完成 |
| 10 | 性能测试(10.1) | 已完成 |
| 11 | 网页版(11.1–11.4) | 已完成;11.5 `*` 未做 |
| 12 | 检查点:网页版 | 已完成 |
| 13 | Electron 桌面应用:快照存储、监视、时间线(13.1–13.6) | 已完成;13.7 `*` 未做 |
| 14 | MCP 服务器与 Kiro hook(14.1–14.3) | 已完成;14.4 `*` 未做 |
| 15 | 检查点:桌面、MCP、hook | 已完成 |
| 16 | ASCII 视图与编码附加项(16.1、16.3) | 已完成;16.2、16.4 `*` 未做 |
| 17 | 双语界面(17.1、17.2 均 `[x]`) | **父任务复选框在 tasks.md 里仍是 `[ ]`,子任务均已完成**。大概率只是父级状态未同步【推测/需验证】;状态变更由编排器负责,代理不要自行改 |
| 18 | 通知与蜂鸣(18.1) | 已完成 |
| 19 | 打包(19.1、19.2) | 已完成 |
| 20 | 文档与提交材料(20.1–20.3) | 已完成(与 tasks.md 文字的差异见 2.3) |
| 21 | 窗口外观:琥珀 CRT 标题栏、图标(21.1、21.2) | 已完成(与 21.1 文字的差异见 2.3) |
| 22 | 交接文档与传输包 | 22.1(本文)进行中;22.2(生成 `d:\kiro黑客松-transfer.zip` 并验证)未做 |

### 2.2 未做的可选测试(`*`)

2.5、3.3、4.3、4.4、4.5、4.6、5.3、5.4、5.5、6.4、6.5、6.6、8.4、11.5、13.7、14.4、16.2、16.4。

**重要事实**:
- `test/unit/` 下已经有一批单测文件覆盖了其中不少内容的一部分(如 `parseProtel.test.ts`、`parseKicad.test.ts`、`detect.test.ts`、`audit.connectivity.test.ts`、`audit.power.test.ts`、`audit.finalize.test.ts`、`cli.*.test.ts`、`snapshotStore.test.ts`、`watcher.test.ts`、`mcp.test.ts`、`workbench.test.ts`),但对应的 `*` 复选框没有勾。是否算"已覆盖"【推测/需验证】。
- **设计文档里的 10 条正确性属性(Property 1–10)目前没有任何一条被实现为 fast-check 属性测试**。已验证:`grep` `test/**` 中的 `fc.assert`,只出现在 `test/property/arbitraries.test.ts`(标记为 "Property 0",仅检查共享生成器自身一致)。`test/property/arbitraries.ts` 提供了共享生成器(`netlistModelArb`、`shuffleSeedArb`、`pinKey` 等)。
- 但 `docs/devpost.md` 和 `docs/demo-video-script.md` 写了"property tests for the 10 design properties"。**提交前必须二选一:实现这些属性测试(4.3–4.6、5.3–5.5、6.4、6.5、16.2),或修改文案**,否则文案与仓库事实不符。

### 2.3 文档与任务文字不一致处

- 任务 20.3 写的是 `docs/demo-script.md`,实际文件是 `docs/demo-video-script.md`。
- 任务 20.2 提到 `docs/release.md`,**该文件不存在**(`docs/` 下只有 `demo-video-script.md`、`devpost.md` 和本文)。发布流程以 `scripts/release.ps1` 与本文 3.1 为准。
- 任务 21.1 要求保留复制/粘贴、Ctrl+R(仅开发)、Ctrl+Shift+I(仅未打包)和"最小角色化右键菜单"。**在 `src/**` 里 grep `contextmenu|context-menu|devtools|openDevTools|before-input` 无任何匹配**,`main.ts` 只做了 `Menu.setApplicationMenu(null)`。也就是说右键菜单和开发者工具快捷键没有实现;去掉应用菜单后 Ctrl+C/V 在输入框里是否仍可用、右键是否有菜单,需要在真机验证【推测/需验证】。
- `.kiro/steering/tech.md` 里写"Electron、electron-builder、chokidar、`@modelcontextprotocol/sdk`、zod 尚未列入 `package.json`",这句已过时;`package.json` 现已包含它们(版本见 6.1)。

### 2.4 真实测试数量

运行 `cmd /c "npm.cmd test > %TEMP%\h_t.log 2>&1"` 后读取日志:

```
RUN  v5.1.2
Test Files  33 passed (33)
     Tests  201 passed (201)
  Duration  3.56s
```

即 **33 个测试文件、201 个测试全部通过**。测试分布在 `test/unit/`(绝大多数)、`test/property/`(仅 `arbitraries.test.ts`)、`test/perf/perf.test.ts`。`vitest.config.ts` 的 `globalSetup` 是 `test/globalSetup.ts`,它在测试前用 `node node_modules/vite/bin/vite.js build -c vite.cli.config.ts` 构建 `dist/cli/*.js`,所以**跑测试会重新生成 `dist/cli/`**,CLI 测试依赖它。

本次还手工运行了 `dist/cli` 对样例的输出,见第 5 节。

### 2.5 最近提交(`git log --oneline`,共 17 个,最新在前)

```
edb83fc feat: amber CRT app icon and favicon
18787da feat(desktop): integrated amber CRT title bar, no default menu
59c8e38 docs: README, demo script, Devpost text; Pages workflow and release scripts
7b3dc9e build: portable Windows exe and GitHub Pages static build
3d8585f feat(desktop): new-version notification and CRT beep
b97121c feat(ui): EN/中文 toggle with persisted language
23e556d feat: ASCII view in UI, AI pack and report; desktop mode counts
7bf6cc4 feat(core): ASCII connection view
2a56471 fix: topology rename invariance, visible mode effect, folder-level dedupe, sticky AI pack bar
6a94e1e feat(mcp): MCP stdio server and Kiro netlist save hook
332bbac feat: review report export and desktop clipboard
7f31946 feat(desktop): Electron app with folder watcher, snapshot timeline and worker
d7f40c1 feat(web): amber CRT three-pane web demo with samples, AI pack and diff controls
26b4f5f feat(cli): spicediff, spiceaudit and perf test; checkpoint core
ff73a99 feat(core): parsers, canonical SPICE, diff, audit, AI pack and eda2spice CLI
8f2d7b8 feat(core): add core types, natural sort and rule table
13d06d9 chore: scaffold SPICE Rewind with Kiro specs and steering
```

写本文前 `git status --porcelain`:`M .kiro/specs/spice-rewind/tasks.md`、`M .kiro/specs/spice-rewind/tasks.meta.json`(任务状态由编排器更新)、`?? App.tsx`(见第 8 节)。

---

## 3. 剩余工作与下一步

### 3.1 发布(必须先征得用户同意,尤其是"公开仓库")

`jmvbj/spice-rewind` **尚不存在**。下列两个脚本都是**手动运行**的 PowerShell 脚本,会产生对外可见的副作用。**在创建公开仓库、推送代码、创建 Release 之前,必须得到用户明确同意。**

1. **`scripts/publish.ps1`**(先运行):
   - 解析 `gh`(先 `Get-Command gh`,否则回退 `C:\Program Files\GitHub CLI\gh.exe`),运行 `gh auth status`,未登录则报错并提示 `gh auth login`。
   - 仓库名固定 `jmvbj/spice-rewind`。若仓库不存在且没有 `origin` 远端:`gh repo create jmvbj/spice-rewind --public --source . --remote origin --push`。否则补上 `origin` 并 `git push -u origin main`。
   - 启用 Pages:`gh api -X POST repos/jmvbj/spice-rewind/pages -f build_type=workflow`;返回 409/已存在则改用 `PUT` 设置 `build_type=workflow`。
   - 完成后提示站点 `https://jmvbj.github.io/spice-rewind/`。
2. **`.github/workflows/pages.yml`**:`push` 到 `main` 或手动触发时,在 `ubuntu-latest` 上 `npm ci` → `npm test` → `npm run build:pages` → 上传 `dist/web` → 部署 Pages。设置了 `ELECTRON_SKIP_BINARY_DOWNLOAD=1`,Node 24。推送后确认 Actions 跑绿。
3. **`scripts/release.ps1 [-Version 0.1.0]`**(最后运行):
   - 版本默认读 `package.json`;要求已存在 `release\SPICE-Rewind-<version>-portable.exe`,否则报错并提示先 `npm.cmd run build:desktop`。
   - 若本地没有 `v<version>` 标签则创建并 `git push origin v<version>`。
   - 生成说明(提示 SmartScreen:More info → Run anyway),`gh release create`;已存在则 `gh release upload --clobber`。

顺序:`npm.cmd test` 与 `typecheck` 通过 → (用户同意后)`publish.ps1` → 等 Pages 部署成功并打开网页验证 → `build:desktop`(若 `release/` 里的 exe 不是最新)→ `release.ps1`。`release/` 与 `dist/` 被 `.gitignore` 忽略。

### 3.2 其他待办

- **`docs/screenshot.png` 待补**:`README.md` 引用了 `![SPICE Rewind screenshot](docs/screenshot.png)` 并带有 "Screenshot placeholder" 说明;文件不存在。补图后删除占位说明。
- **录视频**:按 `docs/demo-video-script.md`(≤3:00,分镜、旁白、录制清单齐全,旁白为英文,附中文对照)。上传 YouTube(Public 或 Unlisted)。脚本里写的 201 个测试、33 个文件与当前一致。
- **Devpost**:文案在 `docs/devpost.md`(项目名、简介、灵感、功能、构建方式、挑战、成就、下一步、"How did you use Kiro"、测试说明)。提交前修正第 2.2 节提到的"属性测试"措辞问题,并在发布后确认链接可用。
- **可选属性测试**:见 2.2。优先级建议:实现 Property 1–10(设计文档 `design.md` 第"Correctness Properties"章有原文,测试标签格式 `Feature: spice-rewind, Property {n}: {property text}` 加 `**Validates: Requirements X.Y**`,`numRuns >= 100`,见 `.kiro/steering/tech.md`)。
- 清理:根目录 `App.tsx`(见第 8 节)。

---

## 4. 架构与具体逻辑

### 4.1 目录结构与依赖规则

```
d:\kiro黑客松 (仓库根,git 分支 main)
  package.json  package-lock.json  tsconfig.json  tsconfig.core.json
  vite.config.ts            # 网页 + 渲染器
  vite.cli.config.ts        # CLI → dist/cli/*.js
  vite.mcp.config.ts        # MCP → dist/mcp/server.js
  vite.electron.config.ts   # main/worker(ESM) 与 preload(CJS) → dist/main
  vitest.config.ts  electron-builder.yml  LICENSE(MIT)  README.md
  .github/workflows/pages.yml
  .kiro/{specs/spice-rewind, steering, hooks/netlist-audit.json, settings/mcp.json}
  build/icon.png icon.ico   # 由 scripts/makeIcon.mjs 生成,已提交
  samples/versionA.net versionB.net versionC.net   # 测试与演示样例
  demo/                     # 用户本地试验文件夹,被 .gitignore 忽略
  docs/  scripts/  test/{unit,property,perf,fixtures,globalSetup.ts}
  src/
    core/      # 纯 TypeScript 引擎
    node/      # snapshotStore.ts watcher.ts worker.ts workerClient.ts
    cli/       # eda2spice.ts spicediff.ts spiceaudit.ts io.ts
    mcp/       # server.ts
    main/      # main.ts preload.ts bridge.ts channels.ts settings.ts notify.ts notifyText.ts
    renderer/  # App.tsx panes/ state/ i18n/ beep.ts styles/crt.css
    web/       # index.html main.tsx samples/ public/favicon.png raw.d.ts
```

依赖规则(`.kiro/steering/structure.md`、`tech.md`):

- `src/core/` **不得**导入 Node(`fs`、`path` 等)、Electron、`src/node/`、DOM。`tsconfig.core.json` 继承 `tsconfig.json`,但 `lib: ["ES2022"]`、`types: []`、`include: ["src/core"]`,所以在 core 里用到 DOM/Node 类型会在 `typecheck` 报错。
- 依赖箭头只指向 core:`cli`、`mcp`、`main`、`renderer`、`web`、`node` 可以导入 core,反之不行。
- `renderer` 与 `web` 不碰 `fs`/`require`,只能通过 preload `contextBridge` + IPC 访问 Node 能力。
- 解析/生成/diff/审计在 `worker_thread`(`src/node/worker.ts`)里跑,由 Electron main 启动。
- core 的所有入口返回 `Result<T>`,不抛异常(含 null/undefined/空输入);警告是数据(`warnings`),不是异常;输出必须确定性,顺序来自内容(自然排序、数字引脚序、引脚集合身份),不来自输入顺序。
- 错误处理:禁止空 `catch`;监视器/句柄/定时器在 `finally`/退出路径释放;快照写入走"临时文件 + `rename`"。

`tsconfig.json`:`target ES2022`,`module ESNext`,`moduleResolution Bundler`,`jsx react-jsx`,`strict`,`noUncheckedIndexedAccess`,`isolatedModules`,`noEmit`,`types: ["node"]`,`include: [src, test, vite.config.ts, vitest.config.ts]`。注意 `include` 没有包含 `vite.cli.config.ts`、`vite.mcp.config.ts`、`vite.electron.config.ts`,它们不参与类型检查。

### 4.2 数据流

```
网表文本 ─ detectFormat ─┬ parseProtel ─┐
                          └ parseKicad ──┴→ NetlistModel ─┬→ generateSpice → Canonical SPICE
                                                           ├→ diffModels(a,b,mode) → DiffReport
                                                           ├→ audit(model, rules, changedNets?) → AuditFinding[]
                                                           └→ buildAsciiView(model, selection) → string
DiffReport + findings + spice + asciiView → buildAiPack(...) / buildReviewReport(...)
Canonical SPICE 文本 ─ parseSpice → NetlistModel(有损)    # 供 spicediff / spiceaudit / 管道使用
```

`parseNetlist(input, sourceName)`(`src/core/parse.ts`)是四个渠道共用的唯一入口:先 `detectFormat`,再按结果分发,并把检测阶段的 warnings 合并到解析结果。内部 `try/catch` 把意外异常转成 `{ ok: false, error: { code: 'PARSE', ... } }`。

桌面端:watcher 触发 → `SnapshotStore.addVersion`(解析 + 生成 SPICE + 写快照)→ main 向渲染器发 `version` 事件;渲染器选择两个版本 → `processPair` IPC → main 读两个快照的 `model` → `WorkerClient.process` 交给 worker(生成 SPICE、双模式 diff、审计、可选 AI 包)→ 结果回渲染器。网页端:渲染器直接在浏览器里调用 core(`computeView`),无网络请求。

### 4.3 core 模块职责与关键导出签名(均从源码读取)

`src/core/index.ts` 重导出:`types`、`detectFormat`、`parseNetlist`、`audit.ts`、`diff.ts`、`generateSpice.ts`、`aiPack.ts`、`report.ts`、`asciiView.ts`。**`parseSpice`、`rules`(`DEFAULT_RULES`、`formatRulesText`、`isAutoNet` 等)、`naturalSort` 不在 index 里**,需要从各自文件直接导入(CLI、worker、workbench 都是这样做的)。`CORE_VERSION = "0.1.0"`。

| 文件 | 职责与导出 |
|---|---|
| `types.ts` | `Warning {code,message}`;`EngineError {code: 'EMPTY'\|'UNKNOWN_FORMAT'\|'UNCLOSED_BLOCK'\|'UNBALANCED_PARENS'\|'PARSE'\|'NOT_FOUND', message, line?}`;`Result<T> = {ok:true,value,warnings} \| {ok:false,error,warnings}`;`ElectricalType`;`Pin {designator,pinId,partPinName?,electricalType?}`;`Component {designator,partType,footprint,value?,properties}`;`Net {name,pins}`;`NetlistModel {sourceName, format:'protel'\|'kicad', components, nets}` |
| `detect.ts` | `detectFormat(input): Result<'protel'\|'kicad'>`。去 BOM;空/null → `EMPTY "Netlist is empty"`;第一个非空行以 `PROTEL NETLIST 2.0` 开头 → protel;文本含 `(export` 且含 `(components` → kicad;否则 `UNKNOWN_FORMAT`(列出支持格式)。**只看内容,不看扩展名**。注意 `parseNetlist` 不识别 Canonical SPICE |
| `parseProtel.ts` | `parseProtel(input, sourceName)`:行状态机,元件块(DESIGNATOR/FOOTPRINT/PARTTYPE/DESCRIPTION 与键值对,以 `*` 结束,`]` 收尾)与网络块(网络名 + `U2-26 RP2354A-RUN Passive` 形式的引脚行)。引脚行用最后一个 `-` 分割位号与引脚号;`partPinName` 取中间 token,`electricalType` 取最后 token。`value` 优先取 `Value` 属性,其次 `Name`。未闭合块返回 `UNCLOSED_BLOCK`(含块类型与起始行);引脚指向不存在的元件返回 warning |
| `parseKicad.ts` | `parseKicad(input, sourceName)`:S-expression 分词与读取;映射 `comp`(reference/value/footprint/libsource)与 `net`(nodes)到同一个 `NetlistModel`;括号不平衡返回 `UNBALANCED_PARENS`(含行号) |
| `parse.ts` | `parseNetlist(input, sourceName): Result<NetlistModel>`,见 4.2 |
| `parseSpice.ts` | `parseSpice(text): Result<NetlistModel>`:Canonical SPICE 的逆过程,**有损**(见 4.5 与第 8 节) |
| `generateSpice.ts` | `generateSpice(model): string`(见 4.4) |
| `diff.ts` | `diffModels(a, b, mode='designator'): Result<DiffReport>`;`DiffMode = 'designator'\|'topology'`;`DiffReport {added, removed, rewired, changed, touchedNets}`;`diffSize(r)`;`isDiffEmpty(r)`;`formatDiffReport(r)`(见 4.6) |
| `audit.ts` | `audit(model, rules, changedNets?: Set<string>): AuditFinding[]`;`AuditFinding {ruleId, severity:'error'\|'warn'\|'info', message, designators, nets}`;`parseValue`、`parseResistance`、`nominalVoltage`、`compareFindings`、`formatAuditFindings`、`isResistor`、`isTwoPinPassive`(见 4.7) |
| `rules.ts` | `RuleTable`、`DEFAULT_RULES`、`formatRulesText(rules)`、`isGroundNet`、`isPowerNet(name, patterns)`、`isAutoNet` |
| `naturalSort.ts` | `naturalCompare(a,b)`、`naturalSort(items)`:先按字母前缀(码元比较,不依赖 locale),再按整数后缀数值比较,再递归比较剩余部分,最后用字符串比较兜底全序(区分 `R01` 与 `R1`) |
| `asciiView.ts` | `buildAsciiView(model, selection): Result<string>`;`AsciiSelection = {kind:'component'\|'net', id} \| string`(字符串先按元件匹配,再按网络);深度 2 的文本树;电源/地网络若引脚数 > 10,只列自然排序后的前 10 个并加"省略数量"行(常量 `MAX_PINS=10`);非 ASCII 字符替换成 `?`;选择不存在返回 `NOT_FOUND` |
| `aiPack.ts` | `buildAiPack(input): string`:依次拼接 `REVIEW INSTRUCTIONS`、`HARDWARE REVIEW RULES`、`DIFF REPORT`、`AUDIT FINDINGS`、`CANONICAL SPICE`、`ASCII VIEW` 六节(`=== TITLE ===` 分隔)。无 diff 时写 `No earlier version exists; no diff available.`;无 ASCII 视图写 `(no ASCII view selected)`。导出常量 `NO_EARLIER_VERSION_TEXT`、`NO_FINDINGS_TEXT`、`NO_ASCII_VIEW_TEXT`、`REVIEW_INSTRUCTIONS` |
| `report.ts` | `buildReviewReport(input): string`:Markdown 报告(`# SPICE Rewind Review Report`,元信息、Diff Report、按严重度分组的 Audit Findings、Canonical SPICE、ASCII View;代码围栏长度会根据正文中反引号最长连续数自动加长)。时间戳由调用方传入,函数不读时钟 |

### 4.4 Canonical SPICE 格式(`generateSpice`)

- 头部 4 行注释:`* source: <名>`、`* format: <protel|kicad>`、`* components: <n>`、`* nets: <n>`。
- 每个元件一行:`<位号> <各引脚所在节点,按引脚号自然排序> <值> <封装>`。值缺失时用 `partType`。字段内空白一律替换为 `_`(空串变 `_`)。
- 元件行按位号自然排序,同位号再按文本排序。
- 地网络(`GND`、`AGND`、`PGND`、`DGND`、`0`,大小写不敏感)→ 节点 `0`。
- 自动网络(`$1N<数字>` 或以 `Net-(` 开头):少于 2 个引脚视为未连接;否则名字为 `AUTO_<FNV-1a 32 位十六进制>`,哈希对象是排序后的 `位号\0引脚号` 集合,所以与原始自动网络名无关。
- 未连接引脚:`NC_<位号>_<引脚号>`。
- 同名网络先合并;引脚在多个网络时选字典序最小的节点(空节点最差)。

### 4.5 `parseSpice` 的有损点(源码头部注释)

引脚号不保存,按行内顺序重新编号为 `1..n`;`AUTO_<hash>` 网络变成普通命名网络;地变成 `GND`;NC 引脚进入名为 `""` 的网络;`partType` 与 `value` 都取打印出的值字段(`_` 代表空);元件 `properties` 为空;为让头部 `nets:` 数与解析结果一致,会补充无引脚占位网络 `__PAD_<n>`;缺少 `format:` 行时假定 `protel` 并告警。

### 4.6 Diff:两种模式与拓扑签名(`diff.ts`)

两种模式:

- **`designator`(位号模式)**:按位号配对。两侧都有的位号配成一对,只在 A 的为"删除",只在 B 的为"新增"。
- **`topology`(拓扑模式)**:按"元件签名"配对,使纯重编号不算变更。

**元件签名**(拓扑模式)= `partType` + `footprint` + `value` + 该元件每个引脚的 `引脚号=网络身份`(按字符串排序),以 `\u0001` 连接。在 B 侧按签名分组;A 侧元件依次取同签名组里的下一个配对。未配上的 A、B 元件再做**第二轮**:剩余项里**位号相同**的视为同一个元件被修改,配成一对(之后会被报告为 `rewired`/`changed`),其余才是删除/新增。

**网络身份**(`netIdentity`):
- 命名网络:`net:<trim 后的名字>`。
- 自动网络(`isAutoNet`)**永远不按名字**,而按引脚集合:位号模式下是"位号-引脚号"集合,且只计入**两侧共有的位号**(这样新增/删除一个元件不会让它邻居的自动网络被误判成变化);拓扑模式下是 `partType|footprint|value|引脚号` 集合(对重命名不敏感)。

配对后的比较:`value` 不同 → `changed {field:'value'}`;`footprint` 不同 → `changed {field:'footprint'}`;对该元件的每个引脚号比较两侧网络身份,不同则生成 `rewired` 条目,文本形如 `R13 pin 1: IO1 -> NET`,不存在的一侧记为 `(none)`。

`touchedNets`:新增/删除元件所连的网络;重连引脚两侧的网络;值/封装变化元件在 B 侧所连的网络。自然排序、去重。所有条目按位号(再按引脚号/字段)自然排序,保证确定性。

`formatDiffReport`:无差异返回 `No differences.`;`+ ` 新增(位号 partType footprint value)、`- ` 删除、`~ ` 重连/变更,末尾 `# nets touched: ...`。

对称性与自比较:两侧同一模型 diff 必为空。`diffModels` 在 a 或 b 为空时返回 `EMPTY`。

### 4.7 审计规则(`DEFAULT_RULES` 与每条规则)

`DEFAULT_RULES`(`src/core/rules.ts`):

```
powerNetPatterns: ['+3.3V', '+5V', 'VBUS', 'BAT', 'VCC', 'VDD', 'LDO*', 'DVDD']   # * 为通配,大小写不敏感
pullupMinOhms: 1000    pullupMaxOhms: 10000    minDecoupling: 1
```

网络分类:地网络 = `GND`/`AGND`/`PGND`/`DGND`/`0`;自动网络 = `$1N<数字>` 或 `Net-(` 开头。`audit()` 会按 `RULES` 数组顺序执行下列规则,最后 `finalize`:若给了 `changedNets` 则只保留 `nets` 与之相交的发现;然后按严重度(error < warn < info)、`ruleId`、`designators`、`nets`、`message` 排序。

| ruleId | 严重度 | 触发条件(来自 `audit.ts`) |
|---|---|---|
| `floating-pin` | warn | 某网络只含一个引脚(报"该引脚悬空");或元件的所有引脚都不在任何网络上 |
| `single-ended-passive` | warn | 双端 R/C/L(位号匹配 `^[RCL]\d`)有引脚落在"只有它自己"的网络上 |
| `unparseable-value` | info | 电阻(`^R\d`)的值解析不出(`parseValue` 返回 null);该电阻跳过依赖数值的规则 |
| `bom-mismatch` | info | 同一位号字母类别内,相同值(不区分大小写)出现不同封装,列出 `位号=封装` |
| `decoupling-count` | info | 对每个电源网络(非地),统计"一端接该电源、另一端接地"的电容 |
| `decoupling-minimum` | warn | 上述电容数 < `minDecoupling` |
| `power-ground-short` | **error** | 同一网络既是电源又是地;或 0 Ω 电阻一端为电源、另一端为地 |
| `resistor-divider` | info | 某非电源非地网络上恰好有两个不同电阻,一个另一端接电源、另一个另一端接地,且两个阻值都可解析、电源网络名能解析出标称电压 → 输出 `Vout = Vnom * Rbot/(Rtop+Rbot)` |

(原 `missing-i2c-pullup` 规则已删除:Canonical SPICE 不保存引脚名,该规则在 SPICE 视图下无法成立。)
数值解析 `parseValue`:支持 `4.7k`、`10R`、`4k7`/`2R2`/`1M5`(后缀字母当小数点)、`0.1UF`、`100 ohm`、`1Ω`,后缀 `k K M m R r u U µ μ n N p P`(**注意 `M` 是 1e6,`m` 是 1e-3**),可带 `ohm`/`Ω`/`F`/`H` 单位。`nominalVoltage` 从网络名解析电压:`3V3`/`5V0`(中缀)或 `+3.3V`/`+5V`。

### 4.8 快照存储(`src/node/snapshotStore.ts`)

布局(被监视文件夹内):

```
<watched>/.spicerewind/
  index.json                 # SnapshotMeta[],按 seq 升序,JSON 缩进 2 空格
  0001-<sourceName>.json     # 每版一个自包含文件:SnapshotMeta + spice + model
  0002-<sourceName>.json
```

- `SnapshotMeta {seq, timestamp(ISO), sourceName, hash(sha256 十六进制), componentCount, netCount}`;`Snapshot = SnapshotMeta + {spice, model}`。文件名里 `<>:"/\|?*` 与控制字符替换为 `_`,序号补零到 4 位。
- **整个文件夹是一条历史**:`addVersion(sourcePath, text)` 把新文本的哈希与**索引中最新一条**的 `hash` 比较(不管文件名);相同则返回 `duplicate`,不写入。不同则解析:失败返回 `parse-error`(已有快照不动);成功则 `seq = max(索引, 文件名序号) + 1`,先写版本文件、再写 `index.json`,二者都用"`<target>.tmp` 写入再 `rename`"。写失败抛 `SnapshotWriteError`(消息含目录与系统错误)。这就是 `2a56471` 提交说的"folder-level dedupe":日期命名的嘉立创导出文件(如 `Netlist_Schematic1_2026-12-03.net`)会按先后成为连续版本。
- `SnapshotStore.open(folder)` 不创建目录。读取时:`index.json` 缺失/损坏/结构非法 → 记录 warning 并从版本文件重建索引;个别版本文件无效 → warning 并跳过。`store.warnings` 保存这些告警(桌面端经 `WatchStarted.warnings` 展示)。
- 其他方法:`listVersions()`、`getVersion(seq)`、`latestMeta()`、`latest()`、`dir`(`<folder>/.spicerewind`)。常量 `STORE_DIR_NAME = '.spicerewind'`,`hashText`、`openSnapshotStore`。
- 观察:`demo/.spicerewind/` 里有 `0001`…`0012`,文件名在 `versionA.net`/`versionB.net` 间交替,说明用户反复复制两个样例做过测试。重新开始监视一个已含多个 `.net` 文件的文件夹时,初始扫描(`ignoreInitial: false`)会逐个处理文件,而去重只比较"最新一版"的哈希,因此文件交替时可能产生新的重复版本;是否为预期行为【推测/需验证】。

### 4.9 监视器(`src/node/watcher.ts`)

- `FolderWatcher.start(folder, callbacks, options)` 打开 store 并用 `chokidar.watch(folder, ...)`:`ignoreInitial: false`;`ignored` 排除 `.spicerewind` 目录;`awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 100 }`。
- 只处理扩展名 `.net`、`.enet`(不区分大小写)的文件。每个文件有 50 ms 去抖定时器;处理任务串行化(`queue` Promise 链)。
- 读取用 `readWithRetry(filePath, retries=5, delayMs=200)`:遇到 `EBUSY`/`EPERM`/`EACCES` 重试,其他错误直接抛出。
- 回调:`onVersion(meta, warnings)`(新快照)、`onSkipped({filePath, reason:'duplicate'|'parse-error', meta?, error?})`、`onError(err, filePath?)`、`onReady()`。
- `stop()`:幂等;置 `stopped`,清除所有定时器,`await watcher.close()`,`finally` 里等待在途队列完成。

### 4.10 Electron:main / preload / IPC / worker / asarUnpack

**窗口**(`src/main/main.ts`):1400×900;`titleBarStyle: 'hidden'`;`titleBarOverlay {color '#0b0702', symbolColor '#ffb000', height 36}`(`TITLE_BAR_HEIGHT = 36`,必须与 `crt.css` 里 `.crt.desktop .app-header` 高度一致);`backgroundColor '#0b0702'`;`icon = dist/main/../../build/icon.png`;`webPreferences: { preload: preload.cjs, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }`;`setWindowOpenHandler` 拒绝新窗口,`will-navigate` 阻止跳转;`Menu.setApplicationMenu(null)`;`app.setAppUserModelId('dev.spicerewind.app')`。页面加载 `dist/web/index.html`(与网页版同一份构建)。

**设置**:`<userData>/settings.json`(`app.getPath('userData')`),由 `settings.ts` 负责:`DesktopSettings {folder: string|null, reducedEffects: boolean, language: 'en'|'zh', sound: boolean}`,默认 `{null, false, 'en', true}`。`sanitizeSettings` 只保留类型正确的已知字段;文件缺失得默认值,损坏则记录日志并回退默认;`saveSettings` 用临时文件 + `rename`。`startWatching` 成功后把 `folder` 写入设置(写失败只产生 `SETTINGS_WRITE_FAILED` 警告)。注意:`reducedEffects` 字段存在于设置类型里,但 `App.tsx` 的 `Shell` 里"Reduced effects"是组件内 `useState`,**未见调用 `setSettings({reducedEffects})`**,所以这个选项实际**不持久化**【推测/需验证】。

**IPC 通道表**(`src/main/channels.ts`,所有 `invoke` 返回 `IpcResult<T> = {ok:true,value} | {ok:false,error}`,不会 reject;每个处理器先校验 `event.sender === win.webContents`):

| 常量 | 通道名 | 功能 |
|---|---|---|
| `IPC.chooseFolder` | `spice-rewind:choose-folder` | 原生文件夹选择框;取消返回 `null` |
| `IPC.getSettings` | `spice-rewind:get-settings` | 读设置 |
| `IPC.setSettings` | `spice-rewind:set-settings` | 合并补丁、清洗并保存 |
| `IPC.startWatching` | `spice-rewind:start-watching` | 校验目录 → 停旧监视 → 启动新监视 → 存设置 → 返回 `{folder, versions, warnings}` |
| `IPC.stopWatching` | `spice-rewind:stop-watching` | 停止监视 |
| `IPC.listVersions` | `spice-rewind:list-versions` | 版本元数据列表 |
| `IPC.getVersion` | `spice-rewind:get-version` | 单个完整快照或 `null` |
| `IPC.processPair` | `spice-rewind:process-pair` | `{oldSeq|null, newSeq, diffMode, changedNetsOnly, buildAiPack?}` → 交给 worker,返回 SPICE、diff、双模式计数、审计、可选 AI 包及 `oldMeta/newMeta` |
| `IPC.exportReport` | `spice-rewind:export-report` | 另存为对话框 + 写 Markdown(临时文件 + `rename`),文件名经 `safeReportName` 清洗为 `.md` |
| `IPC.copyText` | `spice-rewind:copy-text` | 经 Electron `clipboard` 复制 |
| `IPC.event` | `spice-rewind:event` | main → renderer 的事件流:`ready`、`version`、`skipped`、`error`、`notice` |

文本类参数上限 `MAX_IPC_TEXT = 5 * 1024 * 1024` 字符。`preload.ts` 经 `contextBridge.exposeInMainWorld('spiceRewind', api)` 只暴露 `SpiceRewindApi`(类型在 `bridge.ts`,**只有类型,运行时不存在**),原始 `ipcRenderer` 不暴露给页面。渲染器靠 `window.spiceRewind` 是否存在判断是桌面还是网页。

**worker 线程**:`src/node/worker.ts` 的 `handleJob(job)` 是纯函数(便于直接测试),只处理 `kind: 'process'`:取 `newModel` 或解析 `newText`;`generateSpice`;若有旧模型则同时计算 `designator` 与 `topology` 两种 diff 以得到 `diffCounts`,按 `diffMode` 选其一作为 `diff`;`changedNetsOnly` 且有 diff 时用 `touchedNets` 过滤审计;可选 `buildAsciiView` 与 `buildAiPack`。永不抛异常,失败变成 `{ok:false, error:{code,message}}`。`workerClient.ts` 的 `WorkerClient` 按自增 `id` 关联应答,每个任务超时(main 里设 15000 ms,默认 10000),`dispose()` 终止线程并拒绝所有挂起任务。

**打包后 worker 路径**:`worker_threads` 不能可靠地从 `app.asar` 内加载脚本。`electron-builder.yml` 的 `asarUnpack` 包含 `dist/main/worker.js`、`dist/main/chunks/**`、`package.json`(后者让解包出来的 `.js` 被 Node 当 ES module,因为 `package.json` 有 `"type":"module"`)。`main.ts` 在 `app.isPackaged` 时把 `join(HERE,'worker.js')` 里的 `app.asar\` 替换成 `app.asar.unpacked\`。`files` 只打包 `dist/main/**`、`dist/web/**`、`build/icon.png`、`package.json`,排除 `*.map` 和 `node_modules`(`vite.electron.config.ts` 用 `ssr.noExternal: true` 把纯 JS 依赖如 chokidar 打进包,所以运行时不需要 `node_modules`)。`extraMetadata.main = dist/main/main.js`。Windows 目标 `portable`,`x64`,`artifactName: SPICE-Rewind-${version}-portable.exe`,`win.icon: build/icon.ico`,`forceCodeSigning: false`,输出目录 `release/`。

**构建产物**:`vite.electron.config.ts` 默认模式输出 `dist/main/main.js` 与 `dist/main/worker.js`(ES module,共享块放 `dist/main/chunks/`,`target: node22`,含 sourcemap);`--mode preload` 输出 `dist/main/preload.cjs`(沙箱 preload 需要 CommonJS,且 `emptyOutDir: false` 以免清掉前一步输出)。

**退出**:`before-quit`(未清理时先 `preventDefault`,调用 `cleanup()` 后再 `app.quit()`)与 `window-all-closed` 都走 `cleanup()`:停监视器(取消去抖定时器、等在途快照写入完成)→ `WorkerClient.dispose()`,每步异常都记录日志。

**通知与蜂鸣**:快照创建时 main 调用 `notifyVersion`:`buildVersionNotice` 取上一版与新版,用 `designator` 模式 diff 计数,组装文字(`notifyText.ts`:标题 `SPICE Rewind — version #N`,正文为 `<文件>: first snapshot` / `<文件>: N changed components vs #M` / `changes vs #M unavailable`);`showSystemNotification` 用 Electron `Notification`,点击聚焦窗口;不支持、`show()` 抛错或 `failed` 事件时只触发一次回退,向渲染器发 `notice` 事件,渲染器在 `.notice-line` 显示文字。蜂鸣在**渲染器**里:`beep.ts` 用 Web Audio(方波,880 Hz 滑到 440 Hz,约 120 ms,音量 0.05),`AudioContext` 懒创建,必须先有一次 `pointerdown`/`keydown` 才能 `resume`(自动播放策略),否则静默跳过;`App.tsx` 在收到 `version` 事件且 `sound` 为真时播放;`sound` 经 `setSettings({sound})` 持久化。

### 4.11 渲染器(`src/renderer/`)

- **入口选择**:`App.tsx` 的 `App` 检查 `window.spiceRewind`:有 → `DesktopRoot`(先 `getSettings` 取语言,再渲染 `DesktopApp`),无 → `WebApp`。`Shell` 组件提供头部(品牌、tagline、Reduced effects、可选 Sound、网页版的下载/源码链接、`LanguageToggle`)、通知行和 `<main className="panes">`。桌面模式给根节点加 `desktop` class。
- **三栏**:左 `TimelinePane`(网页:两个拖放槽 + 两个演示按钮)或 `VersionTimelinePane`(桌面:监视/停止按钮、状态点、版本列表);中 `DiffPane`;右 `SpicePane`(AI 包控件、ASCII 视图、Canonical SPICE、审计)。
- **workbench reducer**(`state/workbench.ts`,纯函数,无 DOM/Node):`WorkbenchState {old, new, diffMode, changedNetsOnly, asciiSelection}`;动作 `setDiffMode`、`setChangedNetsOnly`、`selectAscii`、`setFile`、`clear`、`dropFiles`。`dropFiles`:两个文件 → 第一个为 old、第二个为 new;单个文件 → 优先填空的 new,其次空的 old,否则替换 new。`computeView(state)`(永不抛)解析两侧,同时算 `designator` 与 `topology` 两种 diff(`diffCounts`),按模式取一个作为 `diff`,只有存在 diff 时 `changedNetsOnly` 才生效。另导出 `buildReviewPack(view)`(在 AI 包的节标题上补 `(mode: ...)` 与 `(changed nets only)`)、`buildReport(view, ids, timestamp)`、`summarizeFindings`、`defaultAsciiSelection`、`computeAscii`。`useWorkbench.ts` 把它接到 React(`File.text()`、读取错误列表、`loadTexts`)。
- **ASCII 视图选择**:显式选择优先;否则默认取 diff 的 `touchedNets` 中第一个"信号网络"(非地、非电源、非自动网络),没有则取第一个 touched 网络,再没有则取第一个 error 发现的第一个网络,再没有则无。右栏有输入框 + `datalist`(选项为新版本的所有位号与网络名),点击 diff 行选中该位号,点击 `# nets touched:` 里的网络名选中该网络。桌面端显式选择绑定在选择它时的 `newSeq` 上,换版本后自动失效。
- **desktop timeline**(`state/timeline.ts` + `useDesktopWorkbench.ts`):`TimelineState {versions(新→旧), newSeq, oldSeq, changes, notices, flashSeq, nextNoticeId}`。`loaded` 默认选最新为 new、其前一版为 old;`versionAdded` 追加并闪烁该行(1.2 s 后 `clearFlash`);`selectNew` 若用户选的 old 仍比新选的 new 旧则保留,否则取其前一版;`selectOld` 若所选版本比当前 new 新则交换二者;通知最多保留 5 条。UI 里点击版本 = 设为 new,Shift/Ctrl+点击或"设为旧版"按钮 = 设为 old。选择变化或选项变化时调用 `processPair`,并通过 `api.getVersion` 取两侧快照。启动时 `getSettings` 有 `folder` 则**自动恢复监视**。
- **i18n**(`i18n/`):`strings.ts` 是英文字典与键形状的唯一来源,`zh.ts` 是中文;`resolveStrings`/`translate` 对缺失键回退英文,再回退到键本身;默认 `en`;`I18nProvider` 同步设置 `document.documentElement.lang`(`zh-CN`/`en`)。持久化:桌面端存 `settings.language`;网页端存 `localStorage` 键 `spiceRewind.lang`(`loadWebLang`/`saveWebLang`,存储不可用时只告警)。
- **复制/导出**(`panes/PackControls.tsx`):"Copy AI review pack"在桌面走 `window.spiceRewind.copyText`,网页走 `navigator.clipboard.writeText`,成功显示字符数(3 秒后消失);失败弹出模态框,含可选中的只读文本区和错误。另有"下载 AI 包 .md"(Blob 下载,文件名 `spice-rewind-review.md`)与"导出报告"(桌面走 `exportReport` IPC,网页走 Blob 下载,默认文件名 `spice-rewind-report-<seq>.md` 或 `spice-rewind-report.md`)。
- **标题栏**:桌面头部 `.crt.desktop .app-header` 设为 `-webkit-app-region: drag`,其内的 `.toggle`/`label`/`button`/`a`/`input`/`select` 设为 `no-drag`;右侧用 `padding-right: calc(100vw - env(titlebar-area-width, 100vw) + 12px)` 给原生最小化/最大化/关闭按钮留位置。网页版不受影响。
- **样式**:`styles/crt.css`(琥珀色等宽、扫描线、辉光;`.crt-reduced` 关闭特效;`diff-added/removed/rewired` 与 `badge-error/warn/info` 分别着色)。
- **右键菜单与开发者工具**:源码里没有(见 2.3),不要假设存在。

### 4.12 网页版(`src/web/`)

- `vite.config.ts`:`root: "src/web"`,`base: "./"`(相对路径,便于 Pages 子路径与 Electron `loadFile`),`outDir: "../../dist/web"`,`emptyOutDir: true`,插件 `@vitejs/plugin-react`。
- `index.html` 的 CSP:`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'`;favicon 为 `./favicon.png`(来自 `src/web/public/favicon.png`,约 100 KB)。
- `main.tsx` 用 `?raw` 导入三份内置样例(`src/web/samples/versionA.net`、`versionB.net`、`versionC.net`)。**两个演示按钮**:
  1. `LOAD DEMO SAMPLES`:old=`versionA.net`,new=`versionB.net`,说明"rev B removed R13 (4.7k pull-up on IO1/SCL)"。
  2. `LOAD RE-ANNOTATED DEMO`:old=`versionB.net`,new=`versionC.net`,用于对比两种 diff 模式。
- `npm.cmd run build:pages` = `vite build && node scripts/postbuildPages.mjs`,后者在 `dist/web` 里写 `.nojekyll` 并把 `index.html` 复制为 `404.html`。
- 网页版不发起网络请求、不上传文件(CSP `connect-src 'self'`)。

### 4.13 CLI 三件套与退出码(`src/cli/`)

构建:`npm.cmd run build:cli` → `dist/cli/{eda2spice,spicediff,spiceaudit}.js`(Node ESM,带 `#!/usr/bin/env node`)。`package.json` 的 `bin` 也声明了三者。公共辅助 `io.ts`:`readInput(fileArg)`(无参数或 `-` 读 stdin,剥离 BOM)、`readTextFile`、`runCli`(任何未捕获失败写 stderr 并置退出码 1)。stdout 只放结果文本,警告/错误走 stderr。

| 工具 | 用法 | 退出码 |
|---|---|---|
| `eda2spice` | `eda2spice [file]`(无文件读 stdin),输出 Canonical SPICE;多于一个参数报错 | 0 成功;1 输入/解析错误 |
| `spicediff` | `spicediff [--mode designator\|topology] <fileA> <fileB>`(**必须两个文件,不读 stdin**);文件首个非空白字符为 `*` 时按 Canonical SPICE 读(`parseSpice`),否则按网表读 | 0 成功;1 参数错误或输入/解析错误 |
| `spiceaudit` | `spiceaudit [file]`(无文件读 stdin);Canonical SPICE 或原始网表均可(以去掉前导空白后是否以 `*` 开头判断) | 0 无 error 级发现;**2 至少一条 error 级发现**;1 输入/解析错误 |

### 4.14 MCP 服务器(`src/mcp/server.ts`)

构建:`npm.cmd run build:mcp` → `dist/mcp/server.js`(把 SDK 与 zod 打进包,`ssr.noExternal: true`)。用 `McpServer` + `StdioServerTransport`。**stdout 只承载 MCP 协议帧,日志一律走 stderr**。仅当作为入口运行时(`realpathSync(process.argv[1])` 等于自身路径)才启动。

存储文件夹解析顺序:每次调用的 `folder` 参数 → 命令行第一个不以 `-` 开头的参数 → 环境变量 `SPICE_REWIND_FOLDER` → `process.cwd()`。

| 工具 | 参数(均可选) | 行为 |
|---|---|---|
| `get_latest_spice` | `folder`、`file` | 给 `file` 则直接转换该网表(忽略快照库);否则返回最新快照的 `spice` |
| `get_diff` | `folder`、`from`、`to`(整数序号)、`mode`(`designator`\|`topology`) | 默认"前一版 vs 最新版";输出首行 `# diff <from> (<name>) -> <to> (<name>), mode: <mode>` 后接 diff 报告 |
| `run_audit` | `folder`、`seq`、`changedNetsOnly`、`file` | 审计最新(或指定 `seq`,或 `file`)快照;`changedNetsOnly` 用与前一版的 `designator` 模式 diff 的 `touchedNets` 过滤 |

错误以 `isError: true` 的文本结果返回:库不存在或为空时说明期望的 `.spicerewind` 目录路径;序号未知时列出可用序号;只有一个快照时 `get_diff` 说明至少需要两个。

### 4.15 Kiro hook 与 MCP 注册

- `.kiro/hooks/netlist-audit.json`:`version: "v1"`,一个 hook "Netlist audit on save",`trigger: "PostFileSave"`,`matcher: "\\.(net|enet)$"`,`action.type: "agent"`,提示词要求:从 hook 事件取保存的文件路径;若 `dist/cli/eda2spice.js` 或 `dist/cli/spiceaudit.js` 缺失先 `npm.cmd run build:cli`;运行 `node dist/cli/eda2spice.js <file>` 与 `node dist/cli/spiceaudit.js <file>`;若 `spice-rewind` MCP 可用则再调 `get_diff` 与 `run_audit`;汇报相对上一快照的新增/删除/重连与按严重度分组的发现;出错则显示错误并停止;**不修改任何文件**。
- `.kiro/settings/mcp.json`:服务器名 `spice-rewind`,`command: "node"`,`args: ["d:\\kiro黑客松\\dist\\mcp\\server.js", "d:\\kiro黑客松\\demo"]`,`autoApprove: ["get_latest_spice","get_diff","run_audit"]`。**含作者机器的绝对路径,新电脑必须改**,见第 7 节。

---

## 5. 样例数据与预期结果

`samples/versionA.net`、`versionB.net`、`versionC.net`(与 `src/web/samples/` 同名文件内容相同;测试用 `samples/`,网页用 `src/web/samples/`)。根目录另有两个原始导出文件 `Netlist_Schematic1_2026-12-03.net` 和 `Netlist_Schematic1_2026-12-03（1）.net`(被 `.gitignore` 忽略,内容与 A/B 相同,**勿修改字节**,A/B 是它们的逐字节拷贝)。样例是 RP2354A + AXP173 板的嘉立创 EDA 导出,CRLF 换行,含 UTF-8 中文文本。

| 样例 | 含义 | 已验证的预期输出(本次实际运行 `dist/cli`) |
|---|---|---|
| `versionA.net` | 原始版本。72 个元件、43 个网络(`test/unit/samples.test.ts`) | `spiceaudit versionA.net` 退出码 **0**(无 error) |
| `versionB.net` | 相对 A **删除了 R13(4.7k 上拉电阻,`Res_0603`/`R0603`)**。71 个元件 | `spicediff versionA.net versionB.net` 输出 `- R13 Res_0603 R0603 4.7k` 与 `# nets touched: +3.3V, IO1`。`spiceaudit versionB.net` **退出码 0**(无 error),输出 `decoupling-minimum`(VBUS 0 个去耦电容,warn)、`floating-pin`(U2 pin 4,网络 IO2,warn)和若干 `decoupling-count` info。需求 6.12:IO1 失去引脚 `R13-1`,剩下 `U2-3` 与 `U4-1` |
| `versionC.net` | 由 `scripts/makeVersionC.mjs` 从 B 生成:**纯重编号 12 个位号**(R1→R101、R2→R102、R3→R103、R5→R105、R6→R106、R7→R107、C1→C101 … C6→C106),其余不变。脚本用 latin1 往返保证未替换部分的字节(含 UTF-8 中文、CRLF)不变,并写出 `samples/versionC.net` 与 `src/web/samples/versionC.net` | `spicediff versionB.net versionC.net`(位号模式):12 个新增 + 12 个删除(共 24 行)与一长串 touched nets;`spicediff --mode topology versionB.net versionC.net` 输出 `No differences.`(**拓扑模式 0 差异**)。`spiceaudit versionC.net` 同 B,退出码 0 |

管道检查:`node dist/cli/eda2spice.js samples/versionB.net | node dist/cli/spiceaudit.js` 与直接审计结果相同(审计只读 SPICE 视图)。

网页版 `Load Demo Samples` 对应 A→B;`Load Re-annotated Demo` 对应 B→C,UI 会在 `DiffPane` 里显示"位号模式比拓扑模式多出 N 项"的说明。

---

## 6. 新电脑开发环境

### 6.1 需要安装

- **Node 24.x**(本机为 `v24.20.0`;`pages.yml` 用 Node 24)。`package.json` 没有 `engines` 字段。
- **Git**。
- **GitHub CLI(`gh`)**(`publish.ps1`、`release.ps1` 依赖;找不到时回退 `C:\Program Files\GitHub CLI\gh.exe`)。
- **Kiro IDE**(使用 `.kiro/` 下的 spec、steering、hooks、MCP);`context-mode` 可选(它是 Kiro 侧的 MCP/技能,与本项目代码无关)。
- 版本以 `package.json` 为准(不要猜):依赖 `@modelcontextprotocol/sdk ^1.32.2`、`chokidar ^6.0.0`、`react/react-dom ^19.3.1`、`zod ^4.6.7`;开发依赖 `electron ^45.6.0`、`electron-builder ^26.18.0`、`vite ^8.4.1`、`vitest ^5.1.2`、`typescript ^7.0.2`、`fast-check ^4.11.0`、`@vitejs/plugin-react ^6.3.1`、`@types/node ^26.6.11`、`@types/react ^19.3.3`、`@types/react-dom ^19.3.0`。

### 6.2 解压后的步骤(PowerShell)

压缩包 `d:\kiro黑客松-transfer.zip` 里的项目文件夹含 `.git`,解压后 `git log` 应能看到 17 个提交。路径含中文在本机能工作,但换机后若遇到奇怪的路径/乱码问题,可解压到纯 ASCII 路径(如 `D:\spice-rewind`)【推测/需验证】。若 Git 提示 "dubious ownership",需要把目录加入 `safe.directory`,这会修改用户 git 配置,**先征得用户同意**。

```powershell
# 如果 Electron / electron-builder 二进制下载慢或被屏蔽,先设置镜像
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"

npm.cmd install          # 依据 package-lock.json 安装,并下载 electron.exe
npm.cmd test             # vitest --run,期望 33 个文件 / 201 个测试全部通过
npm.cmd run typecheck    # tsc -p tsconfig.json --noEmit && tsc -p tsconfig.core.json --noEmit
```

| 脚本 | 作用 |
|---|---|
| `npm.cmd test` | `vitest --run`(绝不要单独运行 `vitest`,它会进入 watch 模式不退出) |
| `npm.cmd run typecheck` | 类型检查整个工程 + 校验 core 纯度 |
| `npm.cmd run make:icon` | `node scripts/makeIcon.mjs`,无新依赖,生成 `build/icon.png`(512×512)与多尺寸 `build/icon.ico` |
| `npm.cmd run build:web` | `vite build` → `dist/web` |
| `npm.cmd run build:pages` | `vite build` + `scripts/postbuildPages.mjs` |
| `npm.cmd run build:cli` | `dist/cli/*.js` |
| `npm.cmd run build:mcp` | `dist/mcp/server.js` |
| `npm.cmd run build:electron` | `vite build`(渲染器 → `dist/web`)+ main/worker + preload → `dist/main` |
| `npm.cmd run start:desktop` | `build:electron` 后 `electron .`(会打开 GUI 窗口并常驻;代理应以后台进程方式启动或限定时间,不要阻塞主线程) |
| `npm.cmd run build:desktop` | `build:electron` + `electron-builder --win portable`;产物在 `release/`:`SPICE-Rewind-0.1.0-portable.exe` 以及 `release/win-unpacked/`(含 `SPICE Rewind.exe`、`resources/app.asar`、`resources/app.asar.unpacked/`)、`builder-debug.yml` |

### 6.3 为什么压缩包不含 `node_modules/` 与 `dist/`

- `node_modules/` 体积大、文件数量多,并含平台相关二进制(如 `electron.exe`),可以由 `package.json` + `package-lock.json` 通过 `npm.cmd install` 重新生成。
- `dist/` 是构建产物,可以由上表的构建脚本重新生成(`npm.cmd test` 也会重建 `dist/cli`)。
- 其余(包括被 `.gitignore` 忽略的 `release/`、`demo/`、样例原件、PDF/TXT 聊天导出)按任务 22.2 的约定放进压缩包,理由见第 10 节。

### 6.4 本机积累的经验(请沿用)

- **`npm.ps1` 被执行策略拦截** → 在 PowerShell 里一律用 `npm.cmd`(`npm.cmd install`、`npm.cmd test`、`npm.cmd run <script>`)。
- **中文路径与终端乱码**:本机终端回显经常把中文路径、长命令输出搅乱。可靠做法:把命令输出**重定向到 `%TEMP%` 日志文件**再读取,例如 `cmd /c "npm.cmd test > %TEMP%\h_t.log 2>&1"`,然后用读文件工具查看(用 PowerShell 的 `Out-File -Append` 混合编码会产生 UTF-16/UTF-8 混杂的乱码,推荐用 `cmd /c "... > file"` 单命令重定向,或 `Set-Content`/`Add-Content` 指定同一编码)。
- **`git commit` 用 `-F <UTF-8 文件>`** 提交含中文或特殊字符的消息(把消息写进 `%TEMP%` 下的 UTF-8 文件再 `git commit -F`),避免命令行编码问题。
- **网表样例是 CRLF + UTF-8(含中文)**,读写时不要转换换行或编码。
- **`gh auth login`**:新电脑首次发布前需登录 GitHub CLI(账号 `jmvbj`),用 `gh auth status` 检查。浏览器登录流程需要用户配合。
- 长时间运行的命令(`start:desktop`、dev server)用后台进程方式,不要卡住主交互线程。

---

## 7. 必须手动调整的配置

1. **`.kiro/settings/mcp.json` 的绝对路径**:当前为 `d:\kiro黑客松\dist\mcp\server.js` 与 `d:\kiro黑客松\demo`(作者机器路径)。新电脑上需要改成新位置,并先执行 `npm.cmd run build:mcp` 生成 `dist/mcp/server.js`;第二个参数是**要监视的文件夹**(其下的 `.spicerewind/` 是快照库),可改成任意含快照的目录。**代理没有权限写 `.kiro/settings/`,需要用户手动修改**(或由用户在 Kiro 里授权)。修改后在 Kiro 中重连/重启 MCP 服务器。`README.md` 里有可复制的示例 JSON。
2. **用户级 `agent-rules.md`**:原位置 `C:\Users\admin\.kiro\steering\agent-rules.md`(用户级全局规则,不在仓库内)。压缩包内有副本 `_transfer/agent-rules.md`(由任务 22.2 放入),需要复制到新电脑的 `%USERPROFILE%\.kiro\steering\`(即 `C:\Users\<新用户名>\.kiro\steering\agent-rules.md`),否则新电脑上的 Kiro 不会带上这些协作规则。要点见第 9 节。
3. **`gh auth login`**(见 6.4)与可选的镜像环境变量(见 6.2)。
4. **工作区 steering**:`.kiro/steering/{product,tech,structure,hardware-rules}.md` 在仓库里,随 `.kiro/` 一起迁移,无需另行处理(`.gitignore` 不得忽略 `.kiro/`,需求 13.7)。

---

## 8. 已知问题与限制

1. **审计只看 SPICE 文本**:需要引脚名的检查(如 I2C 上拉)不提供;换来的是管道、直接审计、桌面端结果一致。
2. **`parseSpice` 有损**:引脚序号改为 1..n、地网络变 `GND`、自动网络变命名网络、NC 引脚进 `""` 网络、`__PAD_n` 占位网络(见 4.5)。
3. **拓扑匹配不是严格图同构**:仅基于 `partType + footprint + value + 每引脚网络身份` 的签名配对,再按相同位号做第二轮;在高度对称的电路中配对可能不唯一【推测/需验证】。
4. **仅 Windows**(便携 exe,`x64`);macOS 构建在范围外。
5. **exe 未签名**:Windows SmartScreen 会警告,按 "More info → Run anyway"(README 与 release 说明已写)。
6. **未亲自验证项**(代理在会话中无法确认,需要用户在真机上看):
   - 双击自定义标题栏(头部拖拽区)是否能最大化/还原;
   - 打包后的 exe 窗口图标是否正确(开发态用 `build/icon.png`,打包后依赖 `files` 里包含的 `build/icon.png` 与 `win.icon`);
   - 网页版 favicon 是否在 Pages 上显示;
   - 窗口右侧滚动条的外观(与标题栏叠加区是否冲突)。
   这四项都标记为【推测/需验证】。
7. **根目录来历不明的 `App.tsx` 未提交**:`d:\kiro黑客松\App.tsx`(3504 字节,修改时间 2026-12-03 15:41),前几行是英文 UI 字符串字典(`export const STRINGS = { product: "SPICE REWIND", ... }`,与 `src/renderer/i18n/strings.ts` 同类内容,但文件名/位置不同)。来历【推测/需验证】(可能是误放的副本)。**不要提交,不要删除,先问用户**。
8. **右键菜单与开发者工具快捷键未实现**(见 2.3);去掉应用菜单后输入框的复制/粘贴是否可用需真机验证。
9. **10 条设计属性测试未实现**,而 Devpost/视频脚本文案已声称(见 2.2)。
10. **`reducedEffects` 设置字段疑似未被渲染器持久化**(见 4.10)。
11. **重复版本风险**:见 4.8 末尾的观察。
12. 文档里的小不一致:任务文字里的文件名(`docs/demo-script.md`、`docs/release.md`)与实际不符;`tech.md` 的"尚未列入 package.json"已过时;任务 17 父复选框未勾(见 2.1、2.3)。

---

## 9. 协作约定

### 9.1 总体

- **用户不会编程,所有代码由代理编写。** 与用户对话用中文;直接给结论和行动,不要客套;不确定处标注【推测/需验证】。
- **不要擅自操作**:只有用户明确给出操作命令才执行;方向不明时先和用户对话澄清(用户级规则原文)。涉及公开仓库、推送、发布、删除、改全局配置的动作,一律先问。

### 9.2 `agent-rules.md`(用户级,`C:\Users\admin\.kiro\steering\agent-rules.md`)要点

1. **核心铁律**:证据优先(推断必须基于实际读到的文件/终端输出/文档,禁止凭记忆猜 API、类型、配置路径);零意外改动(不做范围外的"顺手优化",如无关格式化、未授权升级库、重命名无关变量);上下文保护(不输出冗长全量代码,变更精确到文件路径、行号、最小差量);中文回答;不擅自操作。
2. **五阶段流程**:(1) 探索定位:改文件前先读相关实现,检查技术栈/规范/打包配置/目录结构,跨模块调用要追到接口定义;(2) 方案与边界:多文件或复杂改动先给 ≤3 步计划,标明改哪些、绝不碰哪些;(3) 微量原子改动:一次只改一个逻辑单元,不删未涉及的功能,不用"其余保持不变"之类占位符,新增依赖前先查 `package.json` 是否已有类似库;(4) 本地闭环验证:改完运行类型检查/lint/定向测试,出错先找根因,**同一错误连续重试上限 2 次,第 3 次必须停下向用户说明阻塞**;(5) 精确汇报:只列修改的文件及核心点、验证结果、残留风险/需人工配置项。
3. **终端准则**:禁止自主执行 `rm -rf`、`git reset --hard`、`git clean -f`、`drop database` 等不可逆操作,需用户确认;不要在主线程启动常驻服务(`npm run dev`、`tail -f`),用后台模式或限定超时;生成命令时考虑宿主环境(Windows 区分 PowerShell 与 CMD)。
4. **代码质量**:公共接口显式类型;对 `null`/`undefined`/空数组/超时/文件不存在做兜底;禁止空 `try-catch`,捕获必须记录或向上传递;文件句柄/连接/流/监听必须在 `finally` 或析构里释放。
5. **表达**:去掉无意义客套;结论开篇;技术事实与数据说话。

### 9.3 工作区规则(`.kiro/steering/`)

`product.md`(产品定位与范围外)、`tech.md`(技术栈、纯 core 规则、`Result<T>`、错误处理、Windows 注意事项:用 `npm.cmd`、`vitest --run`、镜像变量、样例 CRLF+UTF-8;测试约定:单测在 `test/unit/`、属性测试在 `test/property/` 且 `numRuns >= 100` 并带 `Feature: spice-rewind, Property {n}: ...` 与 `**Validates: Requirements X.Y**` 标签、性能测试在 `test/perf/` 要求约 4500 行 Protel 网表的解析+生成+diff+审计 < 1000 ms、core 测试不用 mock)、`structure.md`(目录与依赖规则)、`hardware-rules.md`(审计规则表)。

### 9.4 Kiro spec 工作流与 `spec-task-execution`

- 规格在 `.kiro/specs/spice-rewind/`:`requirements.md`(19 条需求,EARS 验收标准)、`design.md`(分层架构、组件接口、10 条正确性属性、错误处理、测试策略)、`tasks.md`(实施计划与任务依赖图 JSON)、`tasks.meta.json`(任务元数据,由编排器维护)、`.config.kiro`。
- 任务由编排器分派给 **spec-task-execution 子代理**逐个执行,约束:每次只做一个任务,完成即停;开工前先读 requirements/design/tasks;子代理**不得调用 `task_update`**,任务状态由编排器改;写代码后再跑测试,命令必须可终止(`vitest --run`);验证尝试有限,超限向用户说明并给出选项;属性测试跑完必须用 `update_pbt_status` 回报,失败时**不要当场修**,记录反例并交回;发现需求本身奇怪时用 `user_input` 询问,**不得擅自改验收标准**;不要用 mock 或假数据让测试通过。
- 工作流建议:新增改动尽量落到 spec(需求 → 设计 → 任务)再执行;提交粒度按任务或逻辑单元;提交信息风格见 `git log`(`feat:`/`fix:`/`docs:`/`build:`/`chore:`)。
- 不要暂存的东西:根目录 `App.tsx`、`release/`、`demo/`、PDF/TXT 聊天导出。提交时按**显式路径**暂存,不用 `git add -A`/`git add .`。

---

## 10. 压缩包内容说明

压缩包路径 `d:\kiro黑客松-transfer.zip`,**由任务 22.2 生成**(写作本文时尚未生成,实际内容以 22.2 的验证结果为准【需验证】)。设计内容:

- **包含**:整个项目文件夹,包括隐藏的 `.git`(完整提交历史)、`.kiro`(spec、steering、hooks、settings)、`.github`(Pages 工作流);被 `.gitignore` 忽略但对继续工作有用的文件:`release/`(含 `SPICE-Rewind-0.1.0-portable.exe` 与 `win-unpacked/`)、`demo/`(用户的试验文件夹与 `.spicerewind` 快照)、根目录的两份原始网表 `Netlist_Schematic1_2026-12-03*.net`、`分支 • Kiro 黑客松.pdf/.txt`(聊天导出,仅供参考,不可发布);以及 `_transfer/agent-rules.md`(用户级规则副本)。根目录的 `App.tsx` 也会在里面(未提交的未知文件,保留原样)。
- **不包含**:`node_modules/` 与 `dist/`,原因见 6.3(可重新生成、体积大、含平台相关二进制)。
- **打包方式**:要求保留 UTF-8 文件名与隐藏文件(不使用 PowerShell 5.1 的 `Compress-Archive`),并在临时目录测试解压:核对文件数与字节数、关键文件名(含中文)、解压出的仓库里 `git status` 与 `git log` 可用。
- **使用顺序**:解压 → 复制 `_transfer/agent-rules.md` 到 `%USERPROFILE%\.kiro\steering\` → 按第 6 节装环境、`npm.cmd install`、`npm.cmd test` → 按第 7 节改 `.kiro/settings/mcp.json` → 与用户确认后再做第 3 节的发布与提交工作。
