# ARC Raiders Overlay · 工程约定

ARC Raiders Overlay 是给中文 ARC Raiders 玩家用的 Windows 桌面置顶悬浮窗（Electron 便携单文件 exe）：6 个服区事件倒计时、7 张地图点位与区域层、物品库与按物品反查、国服点位讲解视频。

- 负责人：ARC·负责人（直接向用户汇报，全权负责）
- 开发：ARC·开发 · 独立验收：ARC·质检（有拦截权，不写产品功能）
- 发版：走团队共用「发版」岗，不自行上传

## 先读什么

- 产品说明：`docs/product.md`
- 计划与在途：`docs/plan.md`
- 缺陷台账：`docs/缺陷.md`
- 发版检查单：`docs/发版/<版本>.md` · 验收卡片与清单：`docs/验收/`
- 界面规范：`H:\AAAAAAAAAAAAAAAAA\DS工作区\UI规范\README.md`（全团队统一，现 v1.12）
- 团队手册：`H:\AAAAAAAAAAAAAAAAA\DS工作区\TEAM.md` · 推进规范：`E:\项目\_项目推进规范.md`

## 目录

| 位置 | 内容 |
|---|---|
| `src/` | 活代码：`main.js`（主进程）、`preload.js`、`index.html`（界面+逻辑）、`fullscreen.js`、数据文件（`markers*.json`、`map-*.json`、`item-library.json`、`projects.json` 等） |
| `build/` | 图标等打包资源 |
| `docs/` | 产品/计划/缺陷/发版/验收/规格（01–07 为历史调研） |
| `q-gen-*.js` | 数据生成器（projects 等） |
| `H:\AAAAAAAAAAAAAAAAA\.build\arc\<日期>\` | 构建、截图、日志、探针（临时，不放源码根） |
| `_v7test/` | 历史自动化测试套件（`q-*.js`，CDP 驱动） |

## 硬规则

1. **文件只落在 `H:\AAAAAAAAAAAAAAAAA` 下**；临时文件进 `.build\arc\<日期>\`，不再往源码根目录堆文件。不改其他项目、不碰 DS Bot / DSH 状态与凭证。
2. **干活与把关分开**：发到用户手上的包必须经 ARC·质检 独立验收签字（`docs\发版\<版本>.md`），负责人不给自己签字；对外发版要用户点头后交通用「发版」岗。
3. **三条红线**（发版前必过）：测试/调试开关不进正式包；调试信息/符号不进正式包；测试数据不混正式数据。调试 IPC（`__debug-*` 等 8 条）只在开发态注册（`DEV_HOOKS = !app.isPackaged`）；`window.__arc*` 页面钩子（61 个）打包版仍在，已记账不阻断，新增需谨慎。
4. **版本号**：`package.json` version；提交信息中文说人话；不 push 不打 tag（推送与 tag 由发版岗做）。
5. **界面按团队 UI 规范 v1.12**：浅色/深色两套主题、整窗圆角纸、右上三键 Ø24/间距 16/图标默认隐藏、字号 ≤5 档且 ≥12px、黄上字永远黑、不堆小字（§8.5）、唯一入口（§8.6）、最多 2 层容器（§5.3）、滚动条一律不显示（§5.2）、自适应排版（§6.1）、截图用渲染层透明底原图（§11.5）。
6. **副屏规则**：Bot 的测试/验收/截图实例一律在副屏（开发态 `electron .` 默认非主屏；打包版默认主屏，验收须带 `--screen=secondary`），起后先断言窗口 x<0。正式版玩家默认主屏。
7. **窗口选屏**：`main.js` 的 `pickOverlayDisplay()`（`--screen=primary|secondary|<id>`；开发态默认副屏；打包版主屏；单屏回退主屏）。不要事后 `window.moveTo` 补救。
8. **一次提交只做一件事**，带自检；文档与代码不一致立刻改到一致。
9. **汇报用大白话**：用户是设计师、不懂代码；只说「现在能做什么、下一步、要你拍板什么」。

## 常用命令

```powershell
# 开发态跑（默认副屏）
cd H:\AAAAAAAAAAAAAAAAA\DS工作区\projects\arc
node_modules\electron\dist\electron.exe . --no-sandbox --remote-debugging-port=9506 --user-data-dir=<临时目录>

# 语法检查
node --check src\main.js; node --check src\preload.js; node --check src\fullscreen.js

# 打便携包（输出到 .build\arc\<日期>\dist-<版本>\，用干净 electron 副本）
node node_modules\electron-builder\cli.js --win portable --x64 `
  --config.directories.output=H:\AAAAAAAAAAAAAAAAA\.build\arc\<日期>\dist-<版本> `
  --config.electronDist=H:\AAAAAAAAAAAAAAAAA\.build\arc\20261225\dev-a01\electron-dist

# 历史自检套件（在 _v7test\，CDP 驱动，需要先起开发态实例）
node _v7test\q-cnvid-1218.js ; node _v7test\q-itempane-1218.js
```

质检工具：`H:\AAAAAAAAAAAAAAAAA\.build\arc\20261227\qa-b02\ui-spec-check.cjs`（v1.6 界面自检）、`...\20261229\qa-c04\v112-check.cjs`（v1.12 扩展：滚动条/2 层/断点矩阵）。

## 已知状态（2026-12-29）

- 已发版：**1.8.0**（2026-12-28，含 UI v1.6 改版），源码 HEAD `b1b49db` + 在途 C-3（v1.12 对齐，1.8.1 候选）。
- 未跟踪历史残留：仓库根约 1,080 个散落探针/截图（`.ab-*`、`.at-*`、`q-*.js` 等）、`_old/`、`_v7test/`、`_bak/`、`_ev/`、`UD/`；待用户点头清理（见缺陷 012–015）。
