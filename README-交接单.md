# ARC Raiders 地图事件浮窗 · 交接单

写于 2026-12-03。项目目录 `H:\Apps\Deepseek\Work\dsh-plugins\arc-overlay`。
本文件只记这个项目的实测值，**与同目录的 `交接单.md`（号池插件）无关**。

---

## 一、这是什么

一个常驻桌面的小浮窗。按快捷键呼出，直接看见 ARC Raiders 全部五个服区此刻正在进行的地图事件、对应地图，以及本轮剩余时间。打完包是**单个 EXE**，双击即用，不用装。

技术栈：Electron 33.4.11 + electron-builder 25.1.8，目标是 `portable`（单文件自解压）。

---

## 二、数据源（实测结论）

| 项 | 值 |
|---|---|
| 接口 | `https://metaforge.app/api/arc-raiders/events` |
| 返回 | `{data:[{name,map,icon,startTime,endTime}]}`，`startTime`/`endTime` 是 epoch **毫秒** |
| 条数 | 159–160 条，覆盖 7 张地图 |
| 轮询 | 60 秒一次（`REFRESH_MS`） |
| 接口稳定性 | 连续 3 次请求 SHA256 前缀均为 `AB3ABCFC391B4471`，完全一致 |

**`region` 参数无效（实测）。** `?region=eu` / `?region=na` / `?region=asia` / `?region=oc` / `?server=eu` / `?platform=pc` 返回内容**全部相同**（count=159、names=15）。所以服区区分不能靠接口，必须用小时偏移自己换算。

**服区偏移（1.42.0 起分区域排期，接口给的是欧洲基准）**

| key | 中文 | 偏移 |
|---|---|---|
| asia | 东亚 | −5h |
| na | 北美 | +7h |
| eu | 欧洲 | 0 |
| br | 巴西 | +6h |
| oc | 大洋洲 | −9h |

**「全局同一个倒计时」的实测依据**：160 条事件全部整点开始、时长都是整 **60 分钟**，非整点对齐数 = **0**。同一时刻活跃的 4 条共享同一个 `startTime=1796270400000` / `endTime=1796274000000`。因此倒计时全局统一，顶部只显示一次，事件行不再各带倒计时。

---

## 三、中文译名（官方口径）

事件名 `EVENT_CN`（写在 `src/index.html`）：

ARC Frigate=ARC护卫舰 / Bird City=鸟城 / Close Scrutiny=仔细搜查 / Cold Snap=寒潮 / Electromagnetic Storm=电磁风暴 / Harvester=收割者 / Hidden Bunker=隐藏地堡 / Hurricane=飓风 / Husk Graveyard=机壳墓地 / Launch Tower Loot=发射塔上的战利品 / Locked Gate=上锁的大门 / Matriarch=族母 / Night Raid=夜间奇袭 / Redirection=诱导行动 / Uncovered Caches=暴露的藏匿点 / Lush Blooms=繁茂花丛 / Scattered Probes=四处窥探的探测器 / Beach Scavenging=海滩拾荒点

地图 `I18N.zh.maps`：Blue Gate=蓝门 / Buried City=掩埋废城 / Dam=大坝战场 / Pendola Pass=彭多拉山口 / Riven Tides=裂潮镇 / Spaceport=太空港 / Stella Montis=斯特拉·蒙蒂斯

服区 `I18N.zh.srv`：asia=东亚 / na=北美 / eu=欧洲 / br=巴西 / oc=大洋洲

译名来源：官方国服活动公告（弧光猎人）与 raider-tools 简中站。**不要用自拟译名**（曾用过「埋没之城 / 水坝 / 彭多拉隘口 / 破碎潮汐」，已废弃）。

---

## 四、界面（用户定的口径）

- 底色白 + 亮黄按钮 `#ffd400` + 黑字，大圆角（24/20/15）、胶囊（999）。
- **卡片横向 6 列排开**：ASIA / NA / EU / BR / OC 五个国际服区域 + **CN 国服**（1.2.0 起国服并入，不再单独切换）。
- 卡片内以「事件图标 + 事件中文名」为主，地图是辅助信息（小灰字）。
- **无进行中事件的服区整块不渲染。**
- **不滚动**，一屏直接看全部。
- 顶部两个胶囊：左「本轮剩余」显示倒计时；右「下一轮」**只显示时段**（如 `15:00–16:00`），不再重复一个相同数字。两个胶囊都可点击，点谁下方卡片就切到那一轮。
- 中英文自动切换（跟系统语言，也可手动锁）。
- 窗口可拖动改大小，**最小 620 × 380**。

---

## 五、布局与缩放（改了 20 多次才对，别再走回头路）

这一块踩得最久，全部是实测出来的，**先看这段再改样式**。

1. **拖窗口会抖的根因：`transform: scale` + `width: (100/s)%` 互相反馈。** 改 scale 会改变布局宽度，布局宽度一变又重新测量、再算新的 scale，resize 连续触发时形成正反馈，界面就乱跳。
   **正解：只用 `zoom`，一次算定** `z = min(1, W/needW, H/needH)`，下限 `Math.max(0.55, z)`；测量前先 `listEl.style.zoom = 1` 再 `void offsetWidth` 强制归零，让测量结果与当前 zoom 无关，彻底断掉反馈环。
2. **resize 必须节流到每帧一次**（`requestAnimationFrame` + 标记位），否则拖动时每个像素都重算。
3. **量高度不能用 `scrollHeight`**：它会把卡片自身高度也算进去，10px 的溢出抓不到。改为逐条累加 `.ev` 的 `getBoundingClientRect().height` + `rowGap` + `.srv-head` 高度 + 17（卡片 padding 9+8）。
4. **`.stage` 必须 `overflow:hidden` + `min-height:0`**，否则 flex 子项撑破容器。
5. **`grid-auto-rows:1fr` 强行等分会把条目压扁**：图标拉成长条、文字被裁。已否决。
6. **条目固定 48px**（`flex:0 0 48px`），六列齐平；事件少的卡片下方留白，这是刻意保留的，不要改成 stretch 等分。
7. 多次截图记录在项目根：`_shot5.png` 到 `_shot16.png`、`_min.png`（最小尺寸）、`_n1.png`/`_n2.png`（6 列）、`_next.png`（下一轮）、`_pkg.png`（成品）。

**1.2.0 实测各档尺寸（6 卡均无溢出，worst 为负 = 还有余量）**

| 内容尺寸 | zoom | 最紧卡片余量 |
|---|---|---|
| 1100×640 | 1 | −118px |
| 900×510 | 0.9603 | −10px |
| 800×470 | 0.8278 | −45px |
| 720×430 | 0.6954 | −80px |
| 680×405 | 0.6159 | −101px |
| 650×390 | 0.5629 | −115px |
| 620×380（最小） | 0.55 | −107px |

回到 900×510 时 zoom 仍为 0.9603、余量仍为 −10px，**数值一致**，证明没有正反馈抖动。

---

## 六、快捷键

默认 `Alt+A`，本机被占用，程序**自动回退**：`Alt+Shift+A` → `Control+Alt+A` → `Alt+Z` → `F8`。回退结果记在配置里，设置面板能改。

---

## 七、打包

```
cd H:\Apps\Deepseek\Work\dsh-plugins\arc-overlay
npm run dist
```

产物：`dist\ARC-Raiders-Overlay-1.3.0.exe`

### 打包踩到的坑（必看）

1. **`ELECTRON_RUN_AS_NODE=1` 必须先删。** 本机环境变量里带着它，会让 electron 进纯 Node 模式、`ipcMain` 变 undefined，报 `TypeError: Cannot read properties of undefined (reading 'handle')`；打包后启动 EXE 会「启动即退出」。每次启动前：
   ```powershell
   Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
   ```
2. **electron-builder 解 `winCodeSign` 会失败**（压缩包里含 macOS 符号链接，当前环境没建链接权限）：
   `ERROR: Cannot create symbolic link ... darwin\10.12\lib\libcrypto.dylib`
   绕过：手动只解 Windows 部分和 rcedit 到缓存目录 `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0`。
3. **`signAndEditExecutable: false` 已写进 `package.json`。** 开启时 rcedit 改写 exe 资源会报 `Fatal error: Unable to commit changes`（exe 刚生成、被占用，对副本也一样）。关掉后打包干净通过，代价是 exe 内嵌的版本信息与图标不生效 —— **窗口图标由 `build/icon.ico` 在运行时加载，不受影响**。
4. **`npm run dist` 在 PowerShell 里可能以非 0 退出但产物正常**，以 `dist` 目录里的文件为准。
5. **验证成品必须用 `--remote-debugging-port=9333` + CDP 截图**：窗口是透明 + `skipTaskbar`，常规窗口枚举抓不到。调试脚本 `.cdp-shot.mjs`（截图）、`.cdp-probe.mjs`（执行表达式）。主进程留了临时 IPC `__debug-set-size`（`window.ARC.__debugSetSize(w,h)`）用来改内容尺寸验证拖动适配。

---

## 八、配置文件

`C:\Users\Administrator\AppData\Roaming\ARC Raiders Overlay\config.json`

字段：`hotkey` / `region` / `lang` / `calibMin` / `x` / `y` / `width` / `height` / `opacity` / `pinned` / `clickThrough`。
当前默认窗口 **900 × 510**。

---

## 九、图标

`build\icon.ico`，15,030 字节，含 7 个尺寸（16/24/32/48/64/128/256）。形状：深底 + 琥珀色圆环 + 双弧 + 中心点。分尺寸 PNG 在 `build\png\icon-{size}.png`。

坑：GDI+ `Bitmap.Save(相对路径)` 会报「GDI+ 中发生一般性错误」，必须用**绝对路径** + MemoryStream + `File.WriteAllBytes`。

---

## 十、当前状态（1.3.0）

- 单 EXE 打包通过：`dist\ARC-Raiders-Overlay-1.3.0.exe`，**74,229,597 字节**，SHA256 `085D915AF0137779DBF828752A2728F6BA5ADA46BFD378FCC2A8A59E0A2A54B7`。
- 成品实测启动正常，`--remote-debugging-port=9333` 抓到的页面是 `resources/app.asar/src/index.html`（确认跑的是打包版，不是开发态）。
- 6 列横排，**「我的服区」那张卡永远排最左**（带 `*` 高亮），一屏全见、无滚动。
- 三档尺寸实测无溢出：620×380 / 900×510 / 1100×640，均为 `scrollX=false`、`scrollY=false`，两列卡片等高 **194px**。
- 设置面板：左右两列卡片（显示 / 窗口），无滚动条、不滚动。
- 「更新」行默认 `hidden`、`display:none`；点「检查」后出现，返回「已是最新 · mymota.pro」。

## 十一、1.3.0 变更记录

1. **国服改名为「国服二测」**：`CN_REGION.cn.label` = `国服二测`，`labelEn` = `China Beta`；`I18N` 的 `srv.cn` / `srcCN` / `brandCN` 同步；提示文案「5 个国际服 + 国服二测共 6 卡」。
2. **「我的服区」换成卡片式下拉**：`#pickRegion` > `.pick-btn`（区域代码 + 名称 + 旋转箭头） + `.pick-menu`（`#pickRegionMenu`，逐项 `.pick-code` / `.pick-name` / `.pick-tick`）。新增 `renderPick()` / `togglePick(open)`，`applyTexts()` 末尾调用 `renderPick()`；点外部或 `Escape` 关闭，`btnDone` / `btnCloseSet` 同时关。实测菜单 132 × 164，完整落在窗内。
3. **新增更新检查（双源）**：`UPDATE_SOURCES` 顺序为 `mymota` → `github`，`checkUpdate()` 依次试源并返回第一个可用的，`tried` 记录全部尝试。
   - 自有源 `https://mymota.pro/releases/arc/stable/manifest.json`
   - GitHub 源 `https://api.github.com/repos/Alexfoohao/arc-raiders-overlay/releases/latest`
   - 新增 `cmpVer` / `fetchJson`（`AbortController`，默认 8s）/ `readManifestServer` / `readManifestGithub`；IPC `check-update`、`open-download`（只放行 `^https?://`，走 `shell.openExternal`）。
   - preload 暴露 `checkUpdate()` / `openDownload(url)`。
4. **修 `renderPick` / 检查按钮的作用域错误**：两处都用了 `tx`，而 `tx` 是 `applyTexts()` 的局部变量，作用域外直接抛 `ReferenceError`。各自在函数开头补 `const tx = T();`。
5. **修「更新」行默认露出**：`.set-row{display:flex}` 覆盖了 `hidden` 的 `display:none`，补 `.set-row[hidden]{display:none !important;}`。
6. **版本号** `1.2.0` → **`1.3.0`**。

## 十二、发布（两条路线，都已实测）

| 路线 | 地址 |
|---|---|
| 自有服务器 | `https://mymota.pro/releases/arc/stable/ARC-Raiders-Overlay-1.3.0.exe` |
| GitHub 仓库 | `https://github.com/Alexfoohao/arc-raiders-overlay` |
| GitHub Release | `https://github.com/Alexfoohao/arc-raiders-overlay/releases/tag/v1.3.0` |

**服务器侧（121.196.101.66，`admin` 用户）**

- 发布目录 `/var/www/releases/arc/stable/`（`caddy:caddy`、`644`），放 exe + `manifest.json`。
- Caddy 块（已插在 `mymota.pro` 站点内、DSH 插件索引块之前）：
  ```
  handle /releases/arc/* {
      root * /var/www
      header /releases/arc/*/manifest.json Cache-Control "no-cache"
      header /releases/arc/*/*.exe Cache-Control "no-cache"
      file_server
  }
  ```
- 备份 `/root/site.caddy.bak-20261203-144244`。改 Caddy 前先备份，改完 `caddy validate` 通过再 `systemctl reload caddy`。
- **禁区**：QooTa 更新 feed `/releases/qoota/*` 与 landing 页两个 Caddy 块，一个字不动。

**manifest 生成**

```powershell
cd H:\Apps\Deepseek\Work\dsh-plugins\arc-overlay
node .mkmanifest.js          # 读 package.json 版本 + dist 里的 exe，算 SHA256
```

说明文字从 `.notes.txt` 读（用 node 写文件，**不要用 PowerShell 管道**，中文会变乱码）。输出 `dist\manifest.json`。

**验收清单（每次都跑）**

1. `https://mymota.pro/releases/arc/stable/manifest.json` → 200、`Cache-Control: no-cache`、`notes` 中文不乱码。
2. exe URL → 200、`Content-Length` 等于本地字节数。
3. 下载回来 `Get-FileHash` 与本地一致。
4. GitHub Release API `/releases/latest` → 200、`tag_name` 正确、asset `size` 一致。
5. GitHub asset 直链下载回来比对 SHA256。
6. 把服务器 manifest 临时改名（`mv manifest.json manifest.json.off`），程序点「检查」应自动落到 `source:'github'`，`tried` 两条分别是 404 / ok；测完立刻改回。

## 十三、设置面板的两个 CSS 坑

1. **`.set-row label{flex:0 0 58px}` 会把开关一起撑宽。** 开关本身的标签是 `<label class="switch">`，同一条规则命中后轨道被拉到 58px，而圆点只 `translateX(18px)`，看起来就「停在中间」。
   **正解**：` .set-row > label:not(.switch){flex:0 0 58px}` —— 只给文字标签限宽。
2. **设置页不允许滚动，内容就必须塞进最小窗口。** `overflow:hidden` 后内容超出会被直接裁掉，不会再给你滚动条提醒。所以行高、字号、说明文字行数都要按 **620×380** 反推，改大任何一项都要重新量 `scrollHeight - clientHeight` 是否为 0。

## 十四、验证脚本

- `.cdp-eval.mjs`：在运行中的窗口里求值任意表达式（`node .cdp-eval.mjs "<js>"`）。比 `.cdp-probe.mjs` 好用，输出是纯 JSON。
- `.cdp-shot.mjs`：截图。
- **必须先杀掉占着 9333 的旧进程**再启新包，否则量到的是旧实例。查：`Get-NetTCPConnection -LocalPort 9333 -State Listen`。

