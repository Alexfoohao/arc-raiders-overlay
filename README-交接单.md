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

## 六、唤起方式（三选一，1.5.0 起）

**三种方式互斥，同一时间只有一种生效**——用户 2026-12-04 明确要求三选一，不要多套并存：

| 模式 | 配置 `wakeMode` | 实际注册的键 | 显示名 |
|---|---|---|---|
| 空格+中键（默认） | `'mid'` | 不注册全局热键；中键走鼠标钩子 | `空格+中键` |
| 键盘快捷键 | `'hot'` | `config.hotkey`（默认 `Alt+Q`） | 键位本身 |
| 自定义 | `'custom'` | `config.customHotkey` | 键位本身 |

- 切换入口：`applyWakeMode()`（`main.js`）。mid 先 `unregisterAll()` 再广播；hot/custom 注册各自的键，失败走回退链。
- `activeAccel()` 统一算当前生效键；`wakeLabel()` 统一算显示名。托盘菜单和设置页都走这两个函数，不要再各自判断。
- 回退链：`Alt+Q` → `Control+Alt+Q` → `Alt+Z` → `F8`（都避开 `Alt+Shift`，那是 Windows 输入法切换组合）。
- 旧配置迁移：`HOTKEY_MIGRATE` 把 `Alt+Shift+A` → `Alt+Q`、`Control+Alt+A` → `Control+Alt+Q`。
- **`middleSpace` 布尔字段已废弃**：读到旧配置时按「真→mid、假→hot」折算进 `wakeMode`，然后从配置里删掉。代码里只剩迁移段引用它，别处一律用 `wakeMode`。
- 设置页：`#wakeSeg` 三段按钮（`data-wake` = `mid` / `hot` / `custom`）。点 hot 或 custom 会进入**录入态**，按钮变「按键…」并闪烁，此时在页面任意位置按下组合键即写入，自动退出；按 `Esc` 或点别处也退出。录入走全局 `keydown` 监听，**不依赖隐藏 input 的焦点**（隐藏元素 `focus()` 拿不稳）。两个热键格用虚线边提示「点进去能改键」，选中那格转实线。
- 首次引导：`#obChoices` 三张卡三选一，下方写「之后可在设置里随时改」。选 hot/custom 直接生效；选 custom 会关掉引导后自动打开设置页并进入录入态，让用户当场按一个组合。
- 首次选 custom 且从未设过键时，`set-wake-mode` 会把 `hotkey` 拷进 `customHotkey` 当起点，避免空值。
- IPC：`set-wake-mode(mode)`、`set-hotkey(accel, mode)`（`mode` 决定写进 `hotkey` 还是 `customHotkey`）。

**实测（2026-12-04，真实 `keybd_event` + CDP 双路验证）**：

| 模式 | 按 Alt+Q | 按 Ctrl+Alt+J | 结论 |
|---|---|---|---|
| mid | 无反应 | 无反应 | 热键确实没注册 |
| hot | 收起→弹出 | 无反应 | 只有默认键生效 |
| custom | 无反应 | 收起→弹出 | 只有自定义键生效 |

- 录入态下按 `Ctrl+Alt+J` → `customHotkey` 变成 `Control+Alt+J`，「按键…」恢复成键位文字
- 设置页四个尺寸（620×380 / 700×600 / 900×512 / 1400×700）零滚动，三段按钮均无截断
- 首次引导 620×380：卡片高 268 ≤ 可用 344，三卡均 111×62 等高，无滚动
- 首页 + 百科页四尺寸回归：6 列无溢出、名字零截断、百科正文无滚动

---

## 七、打包

```
cd H:\Apps\Deepseek\Work\dsh-plugins\arc-overlay
npm run dist
```

产物：`dist\ARC-Raiders-Overlay-1.3.1.exe`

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

字段：`hotkey` / `customHotkey` / `wakeMode` / `region` / `lang` / `calibMin` / `source` / `x` / `y` / `width` / `height` / `opacity` / `pinned` / `clickThrough` / `autoLaunch` / `autoCheckUpdate` / `hideOnBlur` / `onboarded`。
1.5.0 的默认值：`wakeMode:'mid'`、`hotkey:'Alt+Q'`、`customHotkey:''`、`autoLaunch:false`、`autoCheckUpdate:true`、`hideOnBlur:true`、`onboarded:false`。`middleSpace` 已废弃，读到会自动折算并删除。
当前默认窗口 **900 × 510**。

---

## 九、图标

`build\icon.ico`，15,030 字节，含 7 个尺寸（16/24/32/48/64/128/256）。形状：深底 + 琥珀色圆环 + 双弧 + 中心点。分尺寸 PNG 在 `build\png\icon-{size}.png`。

坑：GDI+ `Bitmap.Save(相对路径)` 会报「GDI+ 中发生一般性错误」，必须用**绝对路径** + MemoryStream + `File.WriteAllBytes`。

---

## 十、当前状态（1.3.1）

- 单 EXE 打包通过：`dist\ARC-Raiders-Overlay-1.3.1.exe`，**74,672,659 字节**，SHA256 `50054A4E4866443A57391903FBB496967A4EEAB6BA45FC980DA24AFCB1955791`。
- 成品实测启动正常，`--remote-debugging-port=9333` 抓到的页面是 `resources/app.asar/src/index.html`（确认跑的是打包版，不是开发态）；`boot.log` 记 `packaged=true` + `uiohook started, Space=57`。
- 6 列横排，**「我的服区」那张卡永远排最左**（带 `*` 高亮），一屏全见、无滚动。
- 三档尺寸实测无溢出：620×380 / 900×510 / 1100×640，均为 `scrollX=false`、`scrollY=false`。
- 设置面板：左右两列卡片（显示 / 窗口），无滚动条、不滚动。**620×380 实测 `scrollHeight === clientHeight === 294`**，两列卡片等高 **215px**。
- 「更新」行默认 `hidden`、`display:none`；点「检查」后出现。

## 十一、1.3.1 变更记录

### 全天事件五档

1. **结构**：`#dayPast`（左侧 20px 竖排「过去」竖条） / `#rdLive` 本轮 / `#rdNext` 下一期 / `#rd2` 下下期 / `#dayFuture` 后续期。`#rd3`（下下下期）已删。
2. **下下期压成一条线**：`.round.sm{flex:0 0 8px;width:8px;min-width:8px;padding:0;border-radius:4px}`，`.r-tag`/`.r-num` 一律 `display:none`，信息只走悬浮浮窗。
3. **后续期也每段一条等宽细线**：`.dayf .seg{flex:0 0 8px;width:8px;min-width:8px;border-radius:4px}`，固定 8 段，取消按距离渐变、取消 `::after` 底部色条。实测三档尺寸每段都是 **8px**。
4. **实测宽度**（620×380 / 900×510 / 1100×640）：
   - `dayPast 20`、`rd2 8`、`dayFuture 92`（三档一致）
   - `rdLive`/`rdNext` = `214/214`、`354/354`、`454/454`
5. **删掉卡片头部的数量数字**：`h += '<span class="srv-cnt">' + list.length + '</span>'` 已移除，实测 `.srv-cnt` 数量 0。

### 悬浮浮窗

规则：**只有「当前选中的那一期」不显示，其他所有期悬浮都显示。** 实测选中 `rdLive` 时 `t_live.show=false`、`t_next/t_d2` 均 `true`；点 `rd2` 后 `t2_d2.show=false`、`t2_live.show=true`。

外观：白底 `#fff`、`border:1px solid var(--line)`、`--r-lg` 圆角、`width:max-content; max-width:260px`、全 `nowrap`。`.tip-h` 是 15px 加粗等宽时间标题（如 `18:00–19:00`），下方 `.tip-row` 只列**我的服区**事件名 + 地图名。实测浮窗 125×188，三档尺寸都 `inside:true`。

### 六项新功能（都已实测）

| 功能 | 实现 | 实测 |
|---|---|---|
| 空格 + 鼠标中键唤起 | `uiohook-napi@1.5.5`，`UiohookKey.Space` 记 `spaceDown`，`mousedown` 里 `e.button === 3 && spaceDown` 调 `toggleWindow()` | 真实 SendInput 验证：keydown/keyup/mousedown 计数各 +1、`lastButton=3`、可见态隐藏↔显示双向切换；只按空格不点中键不切换 |
| 点窗口外收起 | `win.on('blur')` 延迟 120ms 调 `win.hide()`，`win.__settingsOpen` 为真时豁免 | 点窗口内拿焦点后点桌面：`visible` 由 true 变 false；设置页打开时同样操作保持 `visible:true` |
| 开机自启 | `app.setLoginItemSettings({openAtLogin, path: process.execPath, args:['--hidden']})`；非打包态只存配置不写登录项；启动时 `getLoginItemSettings().openAtLogin` 回读真实状态 | 开关勾选/取消写入 config，回读一致 |
| 启动时静默检查更新 | `whenReady` 里 `setTimeout(2500)` 调 `checkUpdate()`，`u.newer` 才 `send('update-available', u)` | 服务器 manifest 临时改名后 `checkUpdate()` 自动落到 `source:'github'`，`tried` 两条 = mymota HTTP 404 / github ok |
| 首次启动引导 | `#onboard` 全屏遮罩 + `.ob-card`（标题 + 四条要点 + 开始按钮），`setOnboarded(true)` 落盘 | 卡片 360×304、`inside:true`，点开始后消失且 `onboarded:true` |
| 窗口置顶 | 原有 `config.pinned` 默认 `true` + `setAlwaysOnTop(pinned,'screen-saver')` + `setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true})` | 无需改，沿用 |

### 四个新开关（设置页「窗口」右列，两列网格）

`#chkMiddle`（空格+中键） / `#chkBlur`（点外面收起） / `#chkAutoRun`（开机自启） / `#chkAutoUpd`（自动查更新）。

- 用 `.set-toggles` 两列网格 + `.set-tg` 单行 + `.switch.sm`（32×18，圆点 12px、`translateX(14px)`），**省下两行高度**，620×380 才不滚动。
- 四个开关都实测写入 config 并回读一致。

### 三个交互 bug 修复

1. **点阶梯后高亮被复位**：`render()` 重建 DOM 后 `e.target` 脱离文档，document 上的全局监听器 `closest('#dayFuture')` 匹配不到。修法：`#dayFuture` / `#dayPast` 的 click 里加 `e.stopPropagation()`。
2. **高亮判断失效**：`viewRound` 存 `'d2'` 却与 `'rd2'` 比较。修法：`el.classList.toggle('on', viewRound === 'd' + m.idx)`。
3. **全局点击监听器范围过宽**：原为逐个 id 排除，改为 `if (e.target.closest('.rounds')) return;`。

### 打包配置（1.3.1 新增，必看）

`uiohook-napi` 是原生模块，Electron 33 打包时会被 `@electron/rebuild` 自动 `preparing/finished moduleName=uiohook-napi`。`package.json` 的 `build` 里必须显式带上：

```json
"files": [
  "src/**/*",
  "build/icon.ico",
  "node_modules/uiohook-napi/package.json",
  "node_modules/uiohook-napi/dist/**/*",
  "node_modules/uiohook-napi/prebuilds/win32-x64/**/*",
  "node_modules/node-gyp-build/**/*"
],
"asarUnpack": ["node_modules/uiohook-napi/prebuilds/**/*"]
```

`uiohook-napi` 靠 `require('node-gyp-build')(path.join(__dirname,'..'))` 找 `prebuilds/<platform>-<arch>/*.node`，**`node-gyp-build` 本身也必须在 files 里**，否则打包后 `require` 直接失败（表现为 `uiohook unavailable`，窗口不崩溃但中键失效）。`prebuilds` 必须 `asarUnpack`，`.node` 不能留在 asar 内。

### 版本号

`1.3.0` → **`1.3.1`**。

## 十二、1.3.0 变更记录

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
| 自有服务器 | `https://mymota.pro/releases/arc/stable/ARC-Raiders-Overlay-1.3.1.exe` |
| GitHub 仓库 | `https://github.com/Alexfoohao/arc-raiders-overlay` |
| GitHub Release | `https://github.com/Alexfoohao/arc-raiders-overlay/releases/tag/v1.3.1` |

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

**上传前的一个坑（1.3.1 踩到）**：成品 exe 正在被测试实例占用时，`Invoke-RestMethod -InFile` 和 `scp` 都会报「正由另一进程使用」。用共享读方式复制一份副本再传：

```powershell
$base = "H:\Apps\Deepseek\Work\dsh-plugins\arc-overlay\dist"
$fs  = [System.IO.File]::Open((Join-Path $base "ARC-Raiders-Overlay-1.3.1.exe"), 'Open','Read','ReadWrite')
$out = [System.IO.File]::Create((Join-Path $base "upload-131.exe"))
$fs.CopyTo($out); $out.Close(); $fs.Close()
```

注意 `Push-Location`/`cd` 之后相对路径可能解析到别处，**一律用绝对路径**。

**GitHub Release 上传**

```powershell
$cred = (Get-Content "C:\Users\Administrator\.git-credentials" -Encoding UTF8 | Select-Object -First 1)
if ($cred -match 'https://([^:]+):([^@]+)@') { $tok = $matches[2] }
# 建 Release
Invoke-RestMethod -Uri "https://api.github.com/repos/Alexfoohao/arc-raiders-overlay/releases" -Method Post `
  -Headers @{ Authorization="Bearer $tok"; Accept="application/vnd.github+json" } `
  -Body ([Text.Encoding]::UTF8.GetBytes($json)) -ContentType "application/json; charset=utf-8"
# 传资产
Invoke-RestMethod -Uri "https://uploads.github.com/repos/Alexfoohao/arc-raiders-overlay/releases/<ID>/assets?name=ARC-Raiders-Overlay-<ver>.exe" `
  -Method Post -Headers @{ Authorization="Bearer $tok"; Accept="application/vnd.github+json" } `
  -ContentType "application/octet-stream" -InFile $exe
```

**1.3.1 实测验收结果（全部通过）**

| 项 | 结果 |
|---|---|
| manifest | 200、`Cache-Control: no-cache`、UTF-8 中文正常（node `fetch().json()` 解析正确） |
| 服务器 exe | HEAD 200、`Content-Length 74672659`；下载回来 SHA256 一致 |
| GitHub API `/releases/latest` | 200、`tag_name=v1.3.1`、asset size 74672659 |
| GitHub 直链下载 | 74672659 字节、SHA256 一致 |
| 双源回退 | 服务器 manifest 临时改名 → `source:'github'`、`tried` = mymota HTTP 404 / github ok；已恢复并验 200 |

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

## 十三之二、四角暗角的根因（1.5.0 已修，绝对不要再加回来）

**现象**：浮窗四角外侧有一圈发灰的渐变，底部两角最重，截图能看出圆角外还有一层阴影。

**根因**：窗口是 `transparent:true` + `hasShadow:false` 的无边框窗口。`.shell` 上任何**外溢**的 `box-shadow`（旧版是 `box-shadow:0 24px 70px rgba(0,0,0,.20)` 加 `border:1px solid rgba(0,0,0,.06)`）都会画在窗口的透明像素里。圆角外侧是那片阴影路径最薄、最贴近透明像素的地方，所以四个角先暗下来。

**正解**（当前 `src/index.html` 的 `.shell` 就是这样，别改）：
```css
.shell{
  border-radius:var(--r-xl);
  overflow:hidden;
  box-shadow:inset 0 0 0 1px rgba(0,0,0,.06);   /* 只允许 inset */
}
```
`.shell` 上不许出现：`border`、`outline`、任何非 inset 的 `box-shadow`。inset 只往元素内部画，永远不越过圆角边界。

**实测对照**（CDP 截图，读四角沿对角线的 alpha）：

| 版本 | 左上 A | 右上 A | 左下 A | 右下 A |
|---|---|---|---|---|
| 1.4.3（旧外阴影） | 6→8 | 7→8 | 19→23 | 19→23 |
| 1.5.0（只有 inset） | **0** | **0** | **0** | **0** |

1.4.3 那些非 0 的 alpha 就是用户看到的暗角。1.5.0 四角全 0 = 完全透明。

**顺带修掉的隐患**：`src/` 里曾留着 `index.html.bak-20261203-131353`（旧外阴影样式）和 `wiki.json.bak`，打包时被一起塞进 asar。虽然运行时不加载，但会让人在包里搜到旧样式、误判「没修好」。`package.json` 的 `build.files` 已加排除：
```json
"!src/**/*.bak", "!src/**/*.bak-*", "!src/**/*.orig*", "!src/**/.expr-*"
```
实测：新包 127 个条目，含 bak/orig 的 = 0。

**验证方法**：`.probe.ps1 -file <截图.png> -label <名字>`，读四角 alpha，全 0 才算过。

## 十四、验证脚本

- `.cdp-eval.mjs`：在运行中的窗口里求值任意表达式（`node .cdp-eval.mjs "<js>"`）。比 `.cdp-probe.mjs` 好用，输出是纯 JSON。
- `.cdp-shot.mjs`：截图。
- **必须先杀掉占着 9333 的旧进程**再启新包，否则量到的是旧实例。查：`Get-NetTCPConnection -LocalPort 9333 -State Listen`。


---

## 十五、1.4.x 应用内自动更新（2026-12-03 晚）

### 1.4.0 的致命缺陷（已修，勿回退）

**便携版替换错了目标。** electron-builder 的 `portable` 是 NSIS 自解压：外层单文件启动后先把自己解到 `%TEMP%\ARCOverlay`，再运行里面的 electron。所以主进程里的 `process.execPath` 指向**临时解压副本**，不是用户双击的那个文件。

1.4.0 把新 exe 覆盖到 `process.execPath`，结果：临时副本被换掉，下次启动 stub 重新解压旧文件，**版本永远不变**——界面显示「装好并重启」，重启后还是旧版。

**正确目标**：自解压 stub 会把原始路径写进环境变量 `PORTABLE_EXECUTABLE_FILE`。实测该变量存在，值就是用户双击的那个 exe。

```js
function portableTarget() {
  const env = String(process.env.PORTABLE_EXECUTABLE_FILE || '').trim();
  if (env && /\.exe$/i.test(env) && fs.existsSync(env)) return env;
  return process.execPath;
}
```

### 另外两个必修项

1. **批处理不能写中文。** cmd.exe 按系统代码页读 .bat（中文系统是 GBK），用 `utf8` 写进去路径全是乱码，`copy` 必然失败。**改法**：.bat 内容保持纯 ASCII（`writeFileSync(...,'ascii')`），所有路径通过 `spawn` 的 `env` 传入（`ARC_TGT`/`ARC_BAK`/`ARC_SRC`/`ARC_LOG`）。env 是 UTF-16，中文路径不会坏。
2. **下载器不能写死 https。** 原来 `https.get(url)` 遇到 http 地址直接抛 `Protocol "http:" not supported`。改成按协议选 `http`/`https`。

### 替换脚本要点

- 轮询等 **stub 进程** 退出（`tasklist /fi "IMAGENAME eq <名>"`），最多 60 秒。不能按时间盲等：stub 会 `WaitForSingleObject` 等子进程，子进程退出后它随即退出，在此之前它锁着目标 exe，`move` 必失败。
- 先 `move` 旧 exe 到 `.old` 备份 → `copy` 新 exe → 失败则 `move` 回滚。
- 成功路径：`start "" "%ARC_TGT%" --relaunched` → 清备份 → 清下载文件 → 自删 .bat。
- 失败路径写 `%TEMP%\arc-update-<ts>.log`，旧 exe 保持可用。
- **开发态（`!app.isPackaged`）检查必须放最前面**，否则会把 `electron.exe` 覆盖坏。

### 1.4.2 实测验收（全部通过）

| 项 | 结果 |
|---|---|
| 提示条 | 启动后出现「有新版本 v1.4.2 / 当前 v1.4.1 / 下载」 |
| 下载 | 74677753 字节落盘，SHA256 与清单完全一致 |
| 安装 | 桌面 exe 被替换为 1.4.2，`.old` 备份自动清理 |
| 重启 | 自动拉起并带 `--relaunched`，界面报告版本 1.4.2，提示条不再出现 |
| 线上清单 | 200、`Cache-Control: no-cache`、中文正常、指向 1.4.2 |
| 线上 exe | 下载回来 size 74677753、SHA256 `18401D3B...2080` 一致 |
| 旧版本包 | 1.3.0 / 1.3.1 / 1.4.0 仍全部 200 |
| GitHub | `/releases/latest` → `v1.4.2`，asset 74677753 |

产物：`dist\ARC-Raiders-Overlay-1.4.2.exe`，**74,677,753 字节**，SHA256 `18401D3B12ACA121ABE97B79D7C83B775E074F23E65796B4576DFE5EFCEF2080`。

Release id `467926400`，tag `v1.4.2`，仓库 `Alexfoohao/arc-raiders-overlay`。

### 一个容易踩的坑（不是代码问题）

调试时若 shell 里残留 `ELECTRON_RUN_AS_NODE=1`，**所有打包好的 exe 双击就立刻退出、不写任何日志**（被当成普通 Node 进程，无脚本参数 → exit 0）。连原本能跑的旧版本也一样闪退，极易误判成打包坏了。

**本机该变量只在当前 PowerShell 会话里，没有写进系统**；判别方法：跑 exe 前先 `Remove-Item Env:\ELECTRON_RUN_AS_NODE`。

---

## 十六、1.4.3 · 更新检查改为周期复查，并新增人类可读下载页

### 修的是什么

1.4.0 ~ 1.4.2 的自动更新检查**只在启动后 2.5 秒做一次**，之后进程内没有任何复查。

这是个真实的用户场景缺陷：本程序是常驻浮窗（托盘常驻、失焦收起、点击穿透），用户普遍开着不关。**谁开着不关，后面发多少版他都收不到提示**，等于自动更新对这类用户完全失效。

### 改法

`src/main.js` 里把启动时的一次性检查包成函数 `silentCheckUpdate()`，并加周期复查：

```js
let updNotified = '';        // 已提示过的版本号
let updChecking = false;     // 防重入

async function silentCheckUpdate() {
  if (!config.autoCheckUpdate) return;
  if (updChecking) return;
  // 正在下载/安装时不打扰
  if (dlState && (dlState.status === 'downloading' || dlState.status === 'installing')) return;
  updChecking = true;
  try {
    const u = await checkUpdate();
    if (u && u.ok && u.newer && win && !win.isDestroyed()) {
      if (updNotified !== u.version) {
        updNotified = u.version;
        win.webContents.send('update-available', u);
      }
    }
  } catch {}
  finally { updChecking = false; }
}

if (config.autoCheckUpdate) {
  setTimeout(silentCheckUpdate, 2500);              // 启动后 2.5 秒首查
  setInterval(silentCheckUpdate, 30 * 60 * 1000);   // 之后每 30 分钟复查
}
```

三个约束一起做才安全，缺一个都可能出问题：

- **防重入**：周期触发和手动点「检查」可能撞在一起，并发打接口没必要。
- **下载/安装中跳过**：否则正在下载时又弹一次提示条，会把已渲染的进度条冲掉。
- **同版本不重弹**：否则每 30 分钟弹一次同一版本，用户会烦。用 `updNotified` 记住已经提示过的版本号。

注意 `dlState` 定义在 837 行、这段在 1118 行附近，顺序上没问题（都是模块级 `let`，函数在 whenReady 回调里调用时才求值）。

### 顺手做的：人类可读下载页

原来 `/releases/arc/` 只有清单和 exe，没有给人看的页面。加了 `site/index.html`（约 6.7 KB，无外部依赖）：

- 部署到 `/var/www/releases/arc/index.html` → 访问 `https://mymota.pro/releases/arc/`
- **不需要改 Caddy**：既有 `handle /releases/arc/*` 已是 `root /var/www` + `file_server`，放 index.html 就会被当目录默认页返回
- 内含：下载按钮（指向 mymota.pro 直链）、Windows 拦截提示怎么点、**「1.4.0 及更早请手动更新」醒目警告块**、功能清单、用法、数据来源、全部版本表
- 深色模式跟随系统

### 1.4.3 实测验收（全部通过）

| 项 | 结果 |
|---|---|
| 构建 | `electron-builder --win portable` 成功，74,679,542 字节 |
| 本地启动 | boot.log 正常写 whenReady / window created / tray created / uiohook started |
| 界面版本 | CDP 求值 `ARC.getVersion()` → `1.4.3` |
| 内容渲染 | 6 个服区卡、25 个事件行、底栏「25 场 · 6 个服区」 |
| 提示条 | class 为 `upd-toast`、`show` 未加、文本为空 → 已是最新版不乱弹（`updNotified` 逻辑正确） |
| 线上清单 | 200，version 1.4.3，中文说明正常，指向 1.4.3 |
| 线上 exe | 下载回来 74,679,542 字节，SHA256 `DCA47510...AE02` 与清单一致 |
| 下载页 | `/releases/arc/` 与 `/index.html` 均 200，含 1.4.3 与手动更新提示 |
| 旧版本包 | 1.3.0 / 1.3.1 / 1.4.0 / 1.4.2 全部仍 200 |
| GitHub | `/releases/latest` → `v1.4.3`，asset 74,679,542 |

产物：`dist\ARC-Raiders-Overlay-1.4.3.exe`，**74,679,542 字节**，SHA256 `DCA475107698DBBFF87B2020EEC15C66761EAD32D07A26808929277479E5AE02`。

Release id `468586912`，tag `v1.4.3`。

### 服务器备份

- `/var/www/releases/arc/stable/manifest.json.bak-20261204095943`（1.4.2 时期）
- 更早：`...bak-20261203231253`、`...bak-20261203193041`

### 部署踩到的三个小坑

- **scp 一次传 exe + manifest 会被 reset**：大文件和小文件混在一个 scp 命令里容易 `Connection reset by peer`。**分开传**，加 `-o ServerAliveInterval=15`。
- **ssh 命令里拼时间戳别用 PowerShell 单引号**：`'...bak-'$(Get-Date ...)'` 这种写法传给远端后参数被拆开（`cp: target '20261204095935': No such file or directory`）。改用双引号整串拼接：`$cmd="cd ... && sudo cp manifest.json manifest.json.bak-$ts ..."; ssh ... $cmd`。
- **PowerShell 里写含反引号的 node -e 会炸**：模板字符串的反引号交给 PowerShell 解析必然报 `TerminatorExpectedAtEndOfString`。改模板字符串 / 带引号的 patch，**写成 .js 文件再 node 跑**。

### 这版之后的状态

- 桌面 `C:\Users\Administrator\Desktop\ARC Raiders Overlay.exe` = 1.4.3（74,679,542 字节，FileVersion 1.4.3）
- 桌面旧的 `ARC-Raiders-Overlay-1.3.1.exe` **已按用户指示删除**
- 用户批准的四项：① 通知 1.4.0 用户（→ 下载页警告块 + 本节文案）② 下载页加提示（→ 已上线）③ 删旧文件（→ 已删）④ 百科页开工（→ 见下一节）

---

## 十七、事件百科页（M1）· 开工记录

### 数据源（2026-12-04 复验可用）

`https://arc-api.qq.com/arc-web-mp-server/mp/api/wiki/getMapEventList`

返回结构（实测）：

```
data.ongoing[]   正在进行的场次（实测 4 条）
data.upcoming[]  后续场次（实测 76 条）
data.maps{}      按 mapId 索引的地图元数据
data.area / serverTime / voteCounting
```

单条事件字段：`hour / eventId / eventName / eventNameEn / difficulty / eventDescription / eventHighlights[] / eventIcon / eventImage / mapId / startTime / endTime`。

`data.maps` 的 key 实测有 11 个：`BuriedCity / TheBlueGate / FrozenTrail / UnknownDestination / MountainCompound / PracticeRange / RivenTides / Spaceport / TheDam / NewDeathmatch / Deathmatch`；每个含 `name / description / image / difficulty`。

图片是 `https://img-cdn.arc.qq.com/arc-wiki/assets/*.png`。已抓取 22 张到 `_evimg/`（webp，约 1.5 MB）。

### 方案文档

`ARC-事件百科与本地标记-规划.md`（修订版）与 `小窗口地图可读性-方案.md`。

要点：

- **入口**：点事件行（现在事件行是纯展示，无点击）→ 浮窗内部切到详情覆盖层，复用设置页那套 `.settings / .open` 机制
- **布局自适应**：窄窗（620–899）上下分栏；宽窗（≥900）左右分栏。默认 900×510 落在宽窗侧
- **热路径**：地图预加载、返回不重建主列表 DOM、全程不重设窗口尺寸
- **不做**：共享标记、点赞点踩、防刷、登录身份、不碰服务器

### 原方案里的三个问题（用户已答复「按你推荐」）

1. 布局：窄窗上下 / 宽窗左右自适应 → **采纳**
2. 底图：先用开源 1000×1000 做原型，发版前解决授权 → **采纳**
3. 预置标记：预置各图撤离点 + 出生点 → **采纳**

**授权风险仍在**：开源底图项目无 LICENSE 文件。发版前必须解决或换图，否则不能对外分发。
