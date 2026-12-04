# SPICE Rewind — Demo Video Script (≤ 3:00)

脚本说明：每个镜头包含 **Screen / 画面操作**、**Narration (EN) / 旁白**、**中文参考**。录制时念英文旁白，中文仅供你对照理解。

## Before recording / 录制前准备

- Build and launch the desktop app (portable `.exe`). Keep `demo/` **empty of loose copies**: only `demo/versionA.net` and `demo/versionB.net` exist as sources. Create an empty folder `demo-watch/` (e.g. `D:\demo-watch`) as the watched folder. / 新建空文件夹作为监视目录。
- Start from an empty snapshot store so the timeline starts fresh: close the app and rename `%APPDATA%\spice-rewind\snapshots`. / 关闭应用，把 `%APPDATA%\spice-rewind\snapshots` 改名，清空旧快照。
- Have ready: File Explorer (two windows: source `demo/` and `demo-watch/`), the desktop app, Kiro IDE with the repo open, a terminal in the repo root, browser tab on the GitHub Pages demo.
- Turn **Sound** on in the app and system volume up so the beep is captured. / 打开应用的 Sound，系统音量调高。
- Language: start in EN.  Use `EN | 中文` toggle only if you want to show it briefly (optional, ~2 s).
- Do a dry run once. Total spoken narration ≈ 400 words; keep pace brisk.

## Recording tips / 录制建议

- Resolution 1080p (1920×1080), 30 or 60 fps. Windows scale 100% if possible so text is crisp.
- Tool: OBS Studio (Display Capture) or Xbox Game Bar: `Win+Alt+R` start/stop (it records one window at a time; switch windows by re-starting, or use OBS for multi-window). Capture system audio + mic. Check that the notification beep is audible.
- Enable a cursor highlight (Windows: Settings → Accessibility → Mouse pointer; or PowerToys "Mouse Highlighter" `Win+Shift+H`).
- Zoom the app/terminal font so the diff text is readable at 1080p (Ctrl + `+` in the terminal).
- Hide the taskbar clutter and notifications from other apps (Focus Assist / Do Not Disturb), except the SPICE Rewind one.
- Keep it **under 3:00**. Record each segment separately and cut together; a 2:50 final is safer than 3:00 exactly.
- Upload to YouTube as **Public** (or Unlisted, which Devpost accepts); paste the link in Devpost. Add captions if time allows.

---

## Shot list

### 0:00–0:20 — Hook / problem  （问题）

**Screen:** Terminal or editor showing `git diff --no-index demo/versionA.net demo/versionB.net` (a wall of shifted lines, line numbers moving by ~60). Then cut to a file listing showing a re-annotated version where many designators changed. Slow scroll, no typing needed.

**Narration (EN):**
"This is a git diff of a PCB netlist. Hundreds of lines moved, and I can't tell what really changed. Re-annotate the board and every designator changes too. So most of us order boards without ever checking what changed in the circuit."

**中文：** 这是网表的 git diff，几百行在动，看不出真正改了什么；重新标号后位号全变，所以大多数人下单前根本没检查电路改了什么。

### 0:20–0:45 — The 1973 idea  （1973 年的想法）

**Screen:** Title card or the app's header (`SPICE REWIND — 1973 card-deck netlists, revived`). Optionally show a sample of the canonical SPICE text (e.g., in the SPICE pane) while narrating. Then a simple pipe graphic or terminal text: `eda2spice | spicediff | spiceaudit`.

**Narration (EN):**
"In 1973, SPICE described circuits as a plain-text card deck, and UNIX gave us pipes: small tools that compose through text. SPICE Rewind revives both. It turns JLC EDA and KiCad netlists into one canonical SPICE-style text, snapshots every revision, diffs at the connectivity level, and audits with local hardware rules. It does not simulate the circuit. It makes the circuit readable and reviewable."

**中文：** 1973 年 SPICE 用纯文本“卡片组”描述电路，UNIX 用管道组合小工具。SPICE Rewind 复活这两点：把嘉立创 EDA / KiCad 网表转成规范 SPICE 文本，快照每个版本，按连接关系做 diff，用本地硬件规则审计。它不做电路仿真。

### 0:45–1:45 — Live desktop demo  （桌面端实机演示，RP2354A + AXP173 板）

All steps in the **desktop app** (amber CRT UI). Use File Explorer for the file copies.

| Time | On-screen action | Narration (EN) | 中文 |
|---|---|---|---|
| 0:45–0:55 | Click **ADD FOLDER…**, pick the empty `demo-watch\` folder. Status shows **WATCHING**; timeline shows "No versions yet". | "This is the desktop app. I point it at the folder where my EDA tool exports netlists." | 选择监视目录，状态变为 WATCHING。 |
| 0:55–1:05 | In Explorer, copy `demo\versionA.net` into `demo-watch\`. Timeline shows revision **#1**; SPICE pane fills with the canonical text. | "Export number one lands. It's snapshotted and converted to SPICE text automatically." | 复制 versionA.net，生成 #1 并自动转换。 |
| 1:05–1:15 | Copy `demo\versionB.net` into `demo-watch\` **as `versionA.net` (overwrite)** — i.e., paste `versionB.net`, rename/overwrite so the same filename is replaced. (Alternatively drop it under its own name; either creates a new revision.) A desktop notification appears and the **beep** plays. Timeline shows **#2**. | "I save a new export. A notification and a beep tell me a new revision arrived." | 覆盖保存新版本，出现通知并响一声，时间线出现 #2。 |
| 1:15–1:25 | Point at the DIFF pane: line **`- R13`** (removed part) and `# nets touched: +3.3V, IO1`. | "The diff is connectivity-level: part R13, a 4.7k resistor between 3.3 V and IO1, was removed." | diff 显示 `- R13`（3.3V 与 IO1 之间的 4.7k 电阻被删除）。 |
| 1:25–1:35 | Point at **AUDIT FINDINGS** (local rules: decoupling per power net, floating pins, shorts, dividers). | "The audit runs local hardware rules on the SPICE text: decoupling per power net, floating pins, shorts, dividers. It only uses what the text contains, so every tool gives the same answer." | 审计面板：本地规则（每个电源网络的去耦、悬空引脚、短路、分压）只基于 SPICE 文本，各工具结果一致。 |
| 1:35–1:40 | In the SPICE pane, show the ASCII view block **[NET IO1]** listing U2 GPIO1 and U4 SCL only. Tick **Changed nets only** to filter. | "The ASCII view shows net IO1: just the MCU pin and the sensor pin." | ASCII 视图里 [NET IO1]；可勾选 Changed nets only。 |
| 1:40–1:45 | In DIFF pane click mode **DESIGNATOR → TOPOLOGY** (one toggle), then click **LOAD RE-ANNOTATED DEMO**. Show designator mode with many changes, switch to **TOPOLOGY**: **0** real changes. | "Now a board that was only re-annotated. Designator mode shows 12 parts changed. Topology mode matches by part, value, footprint and nets, and reports zero." | 仅重新标号的版本：DESIGNATOR 模式显示噪声，TOPOLOGY 模式为 0。 |

Timing note: if short on time, skip the **Changed nets only** tick and the first ASCII scroll; keep `- R13`, the [error], and the topology 0 result.

**Fallback:** if the watcher notification does not appear in the recording, click **LOAD DEMO SAMPLES** (loads versionA/B) and carry on from the diff.

### 1:45–2:20 — AI review  （AI 评审）

| Time | On-screen action | Narration (EN) | 中文 |
|---|---|---|---|
| 1:45–1:55 | In the app click **COPY AI PACK** (button shows "Copied ✓"; **DOWNLOAD AI PACK (.md)** and **EXPORT REPORT (.md)** visible beside it). | "One click packages the diff, audit findings and canonical SPICE into an AI review pack." | 一键生成 AI 评审包。 |
| 1:55–2:05 | Switch to **Kiro** chat; paste (Ctrl+V). Show Kiro reasoning over the pack: R13 was a pull-up on IO1, which is the SCL line of the QMC5883L. | "Paste it into Kiro and it reviews the change as text, not as a screenshot. It spots that R13 was the pull-up on the compass clock line." | 粘贴进 Kiro，它能基于文本评审。 |
| 2:05–2:15 | In Kiro chat ask: "Use spice-rewind to diff the last two snapshots and run the audit." Show tool calls **`get_diff`** and **`run_audit`** from the `spice-rewind` MCP server and the result. | "Or skip the paste. The MCP server exposes get_latest_spice, get_diff and run_audit, so Kiro calls them itself." | 或不用粘贴，Kiro 通过 MCP 调用 get_diff / run_audit。 |
| 2:15–2:20 | In Kiro, edit and **save a `.net` file**; the **"Netlist audit on save"** hook fires and Kiro posts a summary of diff + findings. | "A Kiro hook does this on every save of a netlist." | 保存 .net 文件时 Kiro hook 自动触发审计。 |

### 2:20–2:45 — How it was built with Kiro  （如何用 Kiro 构建）

**Screen:** Kiro file explorer: `.kiro/specs/spice-rewind/` (requirements.md → design.md → tasks.md), then `.kiro/steering/` (product.md, tech.md, structure.md), `.kiro/hooks/netlist-audit.json`, `.kiro/settings/mcp.json`. Then a terminal showing `npm.cmd test` output (402 tests, 56 files passing). ~4 s per item.

**Narration (EN):**
"I built it spec-first in Kiro. Requirements in EARS form, then a design with ten correctness properties, then tasks. Steering files fixed the pure-core architecture. A hook audits on save, an MCP server exposes the engine, and fast-check property tests verify the properties. 402 automated tests pass."

**中文：** 先写 EARS 需求，再写含 10 条正确性属性的设计，再拆任务；steering 固定“纯核心”架构；hook 保存即审计；MCP 暴露引擎；fast-check 属性测试验证；共 402 个自动化测试。

### 2:45–3:00 — CLI one-liner, links, close  （命令行、链接、收尾）

**Screen:** Terminal in repo root. Type and run:

```powershell
node dist/cli/eda2spice.js demo/versionB.net | node dist/cli/spiceaudit.js
```

(`spicediff` takes two files: `node dist/cli/spicediff.js --mode topology demo/versionA.net demo/versionB.net`.) Then end card with:
- Web demo: https://jmvbj.github.io/spice-rewind/
- Code and downloads: https://github.com/jmvbj/spice-rewind  (Releases → latest)

**Narration (EN):**
"The same engine runs as CLI tools that pipe like it's 1973, as a web demo, and as a Windows app. SPICE Rewind: read your circuit as text, before you order the board."

**中文：** 同一引擎提供命令行、网页版和 Windows 应用。SPICE Rewind：下单前，把电路当文本读一遍。

---

## Checklist before upload / 上传前检查

- [ ] Length ≤ 3:00 (check the exported file, not the timeline).
- [ ] Beep and notification audible; text readable at 1080p.
- [ ] Shows `- R13`, audit findings, topology 0, COPY AI PACK, Kiro MCP calls, hook.
- [ ] No private paths, tokens or other windows visible.
- [ ] YouTube visibility Public or Unlisted; link pasted into Devpost.
