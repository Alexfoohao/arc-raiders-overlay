# 04 · 成组接入 arc-overlay 方案（待负责人评审）

> 依据：`01-应用架构拆解.md`（1654 行）、`02-网站拆解.md`（2493 行）、`03-功能清单与差距.md`（1574 行）
> 对象：我方 `arc-overlay` v1.5.2（`H:\Apps\Deepseek\Work\dsh-plugins\arc-overlay`）—— **本文只给方案，不写代码、不改源码**
> 编写：ARC·拆解 ｜ 日期：2026-12-11 ｜ 状态：**待「插件-ARC事件读取」评审与派工**

---

## 0 本文的边界（先说清，避免误解）

1. **我不写代码。** 本文只到「改哪个模块 + 技术路线 + 数据从哪来 + 工作量量级 + 风险」为止。具体实现由负责人派给执行方。
2. **不设计任何账号层绕过。** 02 §10 实测 `/api/me/*` 全 401，G 组直接标「不可行」。
3. **不运行 ARCTracker.exe、不装 setup、不启动游戏。** 所有官方数据来自公开 HTTP（只读 GET）+ 静态解包产物。
4. **数据全部来自公开层**，可离线落地成静态 JSON，不需要我方用户登录任何账号。

### 0.1 一句话结论

我方现有 11 007 个点位是「位置对了、但只有 7/34 个字段」的骨架。官方浮窗的四件套（刷新概率图钉 / 仓库槽位需求 / 保留出售回收卡片 / 突袭报告）里，**只有第一件能靠公开数据完整做出来**，其余三件都卡在「没有账号数据」。所以本方案的重心是：**把公开层已下发、我方完全没吃的那 27 个字段吃干净，并补上 heat / zones / areas / item-score 四块空白**。

### 0.2 分组总览与优先级

| 组 | 名称 | 可行性 | 数据齐备度 | 工作量量级 | 优先级 |
|---|---|---|---|---|---|
| **A** | 刷新概率图钉 | ✅ 可行 | 100%（pins 已含 `odds`） | 中 | **P0** |
| **B** | 事件系统对齐 | ✅ 可行 | 100%（公开 API） | 小 | **P0** |
| **D** | 区域热度与轮廓 | ✅ 可行 | 100%（layer 文件已下载） | 中 | **P1** |
| **C** | 离线战利品链路 | ✅ 可行 | 100%（spots + item-score） | **大** | **P2** |
| **E** | 物品库与判定 | ⚠️ 部分可行 | 物品条目需抓站，判定逻辑需本地数据 | 大 | **P2** |
| **F** | 屏幕识图 | ⚠️ 可行但成本极高 | 需 3 个 ONNX 模型 + OCR | **极大** | **P4** |
| **H** | 星辰山投影修正 | ✅ **已定案（7.0 正确）** | 已取到（隐藏窗口只读量官方渲染几何） | 小（重算 750 条 x/y） | **P3 待用户点头** |
| **G** | 账号桥 | ❌ 不可行 | `/api/me/*` 全 401 | — | **不做** |

依赖顺序：**B 独立 → A 独立（但 A 的文案复用 B 的事件名）→ D 独立 → C 依赖 D 的 zones → E 依赖 C 的 item-score → F 完全独立但最贵**。
**H 与所有组正交**：它只重算星辰山一张图的 markers 坐标，不动任何渲染代码，也不影响 A/C/D 的新增层，但**必须用户点头**才能动。

---

## A 组 · 刷新概率图钉

### A.1 要做什么

官方 `/overlay` 页宣称的第一件能力：

> `Pins with spawn odds on the in-game map`

具体是：地图上每个容器/植物点，点开显示「这里在约 55–65% 的对局里会刷出这个东西」，加上「什么条件下开」「附近还有哪几个点」。

### A.2 数据接口

**来源**：`https://arctracker.io/api/pins?...&rv=12`（七图，已下载至 `E:\项目\ARC\site\` 与 `pins12` 缓存）

我方 `markers.json` 已是这份数据的投影，**但只投影了 7 个字段**。A 组要补的是其中 4 个：

| 官方字段 | 填充率 | 我方现状 | 语义 |
|---|---:|---|---|
| `odds` | 3 191 / 11 007（29.0%） | **丢弃** | 刷新概率数组，每项 `{min, max, size, rounds[], conditions}` |
| `variants` | 1 192 / 11 007（10.8%） | **丢弃** | 变体份额 `{cls, tags[], gate, weight}` |
| `spots` | 564 / 11 007（5.1%） | **丢弃** | 「附近 N 个位置之一」 |
| `gate` | 10 806 / 11 007（98.2%） | **丢弃** | 条件门（16 类） |

### A.3 字段映射（官方 → 我方）

#### odds 计算（`desktop.js:75547–75558` 原样复刻）

```js
const nearest5 = (n) => Math.round(n / 5) * 5;

function oddsText(pin) {
  const entry = (pin.odds ?? []).find(
    (o) => o.rounds.length === 0 || o.rounds.includes('Standard')
  );
  // min==max==size 表示必出，不显示概率
  if (!entry || (entry.min === entry.max && entry.max === entry.size)) return null;
  const lo = nearest5((entry.min / entry.size) * 100);
  const hi = nearest5((entry.max / entry.size) * 100);
  return { lo, hi };
}
```

**复现验证**（`_ev/odds2.js`，`g:dam-battleground:ActorSpawner_234`）：

```
min=25  max=30  size=47
round(25/47*100/5)*5 = 55
round(30/47*100/5)*5 = 65
→ 与官方文案 "Here in about 55-65% of raids" 完全一致
```

#### 条件门文案（`75560–75571`）

```js
function conditionOddsLines(pin) {
  const gates = new Set();
  if (pin.gate && pin.gate !== 'base' && pin.gate !== 'none') gates.add(pin.gate);
  for (const g of pin.onlyIn ?? []) gates.add(g);
  for (const v of pin.variants ?? [])
    if (v.gate !== 'base' && v.gate !== 'none') gates.add(v.gate);
  // 对每个 gate：在 odds 里找 conditions 含它、且 rounds 不含 Standard 的条目
  // → "Under {event}: {open} of {size} are open"
}
```

#### 文案模板（22 语言，`desktop.js` 行号）

| key | en 原文 | 简中（行 7444） | 繁中（行 7843） |
|---|---|---|---|
| `line.odds.chance` | `Here in about {chance} of raids` | `大约{chance}的搜索中在这里` | `大約{chance}的搜索中在這裡` |
| `line.odds.conditionOpen` | `Under {event}: {open} of {size} are open` | 查不到 | 查不到 |
| `line.odds.variants` | `What spawns here: {shares}` | 查不到 | 查不到 |
| `line.odds.share` | `{n} of {of}` | 查不到 | 查不到 |
| `line.odds.husk` | `Husk` | 查不到 | 查不到 |
| `line.odds.stunningHusk` | `Stunning Husk` | 查不到 | 查不到 |
| `line.odds.highTier` | `High tier` | 查不到 | 查不到 |
| `line.odds.standard` | `Standard` | 查不到 | 查不到 |
| `line.spots` | `Shows up at one of {count} places nearby` | 查不到 | 查不到 |
| `line.spotOne` | `Shows up at the marked place` | 查不到 | 查不到 |

> **只取到简中 `chance` 一条，其余 9 条简中译文查不到**（`desktop.js` 逐行扫未命中，可能是 22 语言里简中那一段没翻这几条）。我方落地时这 9 条需自行翻译，措辞建议沿用 `chance` 那条的口语风格。

### A.4 前端落点（我方）

| 需要改的位置 | 现在 | 改成 |
|---|---|---|
| `markers.json` 生成脚本 | `[mapId,x,y,cat,subtype,floor,evac]` 7 元 | 扩到 **10 元**：追加 `oddsLo, oddsHi, gate`（或改成对象，见 A.5 风险） |
| `index.html:6068–6073` `floorVisible` | 只看 `r[5]` | 不变 |
| 点位渲染（`5211` 附近） | 画点无气泡 | 新增 hover/click 气泡，显示 `odds` 文案 |
| `index.html:4778–4800` `EVENT_FOCUS` | 21 键 | **先做 B 组**，A 组复用其 `eventType` 主键 |
| 新增 | — | `oddsBubble(pin)` 函数，输出 `{lo, hi, conditions[]}` |

### A.5 工作量与实现建议

**量级：中**。核心逻辑 ~120 行（odds 计算 + 条件门 + 气泡渲染），数据侧需要**重新生成 `markers.json`**（这是最大的单点动作，因为它牵动 `applyGlobalAffineOnce` 的 7 元假设）。

**建议拆两步走**（降低风险）：

- **A1（先做，不动主数据）**：新开一个 `odds.json`，**键 = 官方 `ref`**，值为 `{lo, hi, gates[], variants[], spotsCount}`。渲染时按 `ref` 查表。**完全不碰 `markers.json`**，零回归风险。
- **A2（后做）**：若 A1 稳定，再考虑把 `odds` 并进 `markers.json` 主数据。

**强烈建议先做 A1** —— 因为 `markers.json` 的 7 元数组被 `applyGlobalAffineOnce`（`4697–4720`）、`groupOfMark`（`6163–6178`）、`evacOfMap`（`6150–6160`）、`countFloor`（`6076`）四处按位索引，改动它要同步改 4 处，回归面大。

#### A1 的前置条件：我方点位 → 官方 `ref` 的桥（本轮已实测打通）

**问题**：`markers.json` 里**没有 `ref`**（实测顶层只有 `size/sizeW/sizeH/z/source/cnMaps/cats/marks`，marks 是 7 元数组，**元组长度分布 `{"7":11007}`，全部 7 元**）。而 `odds` 挂在官方 pin 的 `ref` 上。

**解法**：用坐标做最近邻配对。关键是**不能套仿射** —— `markers.json` 里存的是**未做仿射的存储坐标**（仿射在运行时 `applyGlobalAffineOnce` 才施加），所以配对时两侧都用纯 `k = imgH/1024` 换算。

```js
// 官方 pin (lat,lng) → 与我方同坐标系
const k = imgH / 1024;
const x = pin.lng * k;
const y = imgH - pin.lat * k;
// 我方 mark: r[1]=x, r[2]=y
```

**实测结果**（`_ev/join1.js`，容差 0.02px，1px 网格 + 3×3 邻格）：

```
map                  mine  official  matched  noMatch  ambig  命中率
the-spaceport        2241      2241     2224        0     17  99.2%
dam-battleground     1867      1867     1848        0     19  99.0%
buried-city          1600      1600     1594        0      6  99.6%
blue-gate            2218      2218     2203        0     15  99.3%
stella-montis         750       750      750        0      0  100.0%
riven-tides          1130      1130     1128        0      1  99.8%
pendola-pass         1201      1201     1199        0      2  99.8%
合计                 11007     11007    10946        0     61  99.4%
```

- **`noMatch = 0`** —— 11 007 个点**全部**能配上官方 ref。
- **10 946 条唯一匹配**（99.4%）。
- **61 条同坐标多点**，需靠 `subtype` 二次消歧（规则：候选中先按 `subtype` 相等过滤，再按距离、`ref` 字典序取第一个，结果可复现）。
- 容差必须 ≥ 0.005px：实测 7 条点的偏差正好是 `toFixed(2)` 的舍入边界 `0.0050px`，用严格 `toFixed(2)` 相等会漏掉它们（spaceport 2 条 + stella-montis 5 条）。
- 容差也不能太大：用 `1/0.02` 量化网格时 stella-montis 掉到 56.7%（坐标密集，邻点被合并），**必须用真最近邻而非量化桶**。

**官方 pins12 侧**（`site/pins12/*.en.json`，七图）：11 007 条，**带 `ref` 的 11 007（100%）**、带 `odds` 3 191、带 `gate` 10 806、`origin` 分布 `{game: 10806, community: 201}`。

→ 结论：**A1 可行，不需要改 `markers.json` 的元组结构**，只需在生成 `odds.json` 时用坐标配对一次，把 `ref → {lo,hi,gates,...}` 存下来。

### A.6 风险

| 风险 | 等级 | 说明 |
|---|---|---|
| `odds` 只有 29.0% 覆盖 | 中 | 71% 的点没有概率数据，UI 必须能优雅地「不显示」，不能显示 0% 误导用户 |
| `min==max==size` 语义 | 中 | 表示「必出」，必须**不显示概率**（官方逻辑如此），否则会显示「100-100%」 |
| `rounds` 含非 Standard 条目 | 中 | 必须优先取 `rounds.length===0 \|\| rounds.includes('Standard')` 那条，取错会拿到特定条件下的概率 |
| 气泡遮挡 | 低 | 我方是浮窗，气泡要避免盖住准心区域 |
| 反作弊 | **无** | 纯静态数据展示，不碰游戏进程，不读内存，无注入 |

---

## B 组 · 事件系统对齐

### B.1 要做什么

把事件层从「21 个手写名字」升级成「官方 28 类 + 24 小时轮转表 + 220 条跨服区排期」。

### B.2 数据接口

| 接口 | 内容 | 我方现状 |
|---|---|---|
| `GET /api/map-events?region=<5服区>` | `currentEvents` + `upcomingEvents` + `fullRotation`(24) + `eventTypes`(28) + maps | **已在用**（`main.js:278`） |
| `GET /map-events-timeline.json` | 220 条 `{mapId, category, conditionName, regionStarts{5}, durationMs}` | **完全未用** |

### B.3 关键实测（本轮五服区全覆盖，修正两条旧结论）

| 服区 | `currentHour` | `startsAt` |
|---|---:|---|
| `europe` | 4 | **无此字段（0/38）** |
| `north-america` | 4 | 37/37 |
| `brazil` | 4 | 38/38 |
| `east-asia` | 4 | 36/36 |
| `oceania` | 4 | 38/38 |

- `hour` 与 `startsAt` 实测**完全一致**（east-asia 36 条，`hour≠UTC小时` 0 条）。
- `startsAt` 是 `Int64` 毫秒，`>1e12` 守卫放行 → **我方 `main.js:238` 是有效分支，不是死代码**。
- 同事件在各服区 UTC 时刻相同，但**事件内容不同**（north-america/brazil 的 buried-city 是 `Bird City`，east-asia 是 `Cold Snap`）。

### B.4 三套命名体系的桥接（B 组真正的难点）

| 体系 | 数量 | 样例 |
|---|---:|---|
| 官方 `eventTypes[].displayName` | 28 | `Close Scrutiny` / `ARC Frigate` / `Lush Blooms` |
| 我方 `EVENT_FOCUS` | 21 | 与官方同体系，缺 9 多 2 |
| 我方 `wiki.json` `nameEn` | 21 | **游戏内部 round 名**：`Extractor` / `Frigate` / `Harvest Season` |

三方交叉：**同时齐全仅 9 个，交叉缺项 32 项。**

**桥接方案（建议）**：以官方 28 个 displayName 为**唯一主键**，建一张别名表：

```js
// 官方 displayName → 我方已知的所有别名
const EVENT_ALIASES = {
  'Close Scrutiny':  ['Extractor'],              // 游戏内部 round 名
  'ARC Frigate':     ['Frigate'],
  'Lush Blooms':     ['Harvest Season', 'HarvestSeason'],
  'Husk Graveyard':  ['Huskus Pocus', 'HuskusPocus'],
  'Prospecting Probes': ['Landing Probes', 'Scattered Probes', 'ProbeHeist'],
  'Ceasefire':       ['Secured Grounds'],
  'Matriarch':       ['Spearmint'],
  'Launch Tower Loot': ['Tower Defence', 'TowerDefence'],
  'Hurricane':       ['Wind Storm', 'Turbulence'],
  'Uncovered Caches': ['Cache Them All', 'CacheThemAll'],
  'Beachcombing':    ['Beach Scavenging'],       // 我方 EVENT_FOCUS 的错名
  'Night Raid':      ['NightRaid', 'Online.RoundConfiguration.NightRaid'],
  'Cold Snap':       ['Coldsnap', 'ColdSnap'],
  'Bird City':       ['BirdCity'],
  'Redirection':     ['Redirection'],
  'Hidden Bunker':   ['HiddenBunker'],
  'Locked Gate':     ['LockedGate'],
  'Electromagnetic Storm': ['ElectromagneticStorm'],
  'Harvester':       ['Harvester'],
  // Data Retrieval 无对应，官方 28 类里没有
};
```

**依据（三条独立数据源交叉，不是我猜的）**：

1. **`spots.conditions.rounds` 的 13 个内部名 → slug 映射**（`_ev/ev8.js` 实测）：

```
ColdSnap ["cold-snap"] / ElectromagneticStorm ["electromagnetic-storm"] /
Extractor ["close-scrutiny"] / Frigate ["frigate"] / HarvestSeason ["lush-blooms"] /
HiddenBunker ["hidden-bunker"] / LockedGate ["locked-gate"] /
MajorCondition ["cold-snap","electromagnetic-storm","hidden-bunker","locked-gate"] /
NightRaid ["night-raid"] / Queens ["the-queens"] /
RepairExtractions ["delayed-departure","some-assembly-required","tube-disruptions"] /
Turbulence ["hurricane"] / Standard [15 个 slug]
```

2. **`pins[].odds[].rounds` 的 23 个内部名**（本轮实测，按出现次数）：

```
HarvestSeason 2653 / Standard 2581 / NightRaid 2564 / HuskusPocus 2507 /
CacheThemAll 2401 / ProbeHeist 2322 / Coldsnap 1819 / Harvester 1723 / Queens 1682 /
Turbulence 1636 / RepairExtractions 1433 / Spearmint 1283 / Extractor 1241 /
ElectromagneticStorm 1009 / Frigate 978 / TowerDefence 562 / Redirection 440 /
ToxicSwamp 413 / FTUE 396 / HiddenBunker 395 / BirdCity 363 / LockedGate 283 /
Online.RoundConfiguration.NightRaid 1
```

3. **`pins[].odds[].conditions` 的 24 个 slug**（与官方 28 类同体系，可直接对上）：

```
husk-graveyard 929 / close-scrutiny 651 / uncovered-caches 511 / prospecting-probes 432 /
frigate 391 / electromagnetic-storm 365 / lush-blooms 358 / night-raid 325 /
cold-snap 292 / the-queens 270 / locked-gate 263 / toxic-swamp 158 /
toxic-swamp-clean-air 158 / toxic-swamp-rock-collector 158 / hidden-bunker 141 /
harvester 141 / matriarch 141 / hurricane 137 / launch-tower-loot 125 /
delayed-departure 56 / some-assembly-required 56 / tube-disruptions 56 /
bird-city 44 / redirection 12
```

**三个必须注意的坑**：

| 坑 | 说明 | 后果 |
|---|---|---|
| `odds[].rounds` 与 `spots.conditions.rounds` **不是同一套** | 11 个交集，`odds` 独有 12 个（`BirdCity / CacheThemAll / FTUE / Harvester / HuskusPocus / Online.RoundConfiguration.NightRaid / ProbeHeist / Redirection / Spearmint / TowerDefence / ToxicSwamp` + `Coldsnap` 大小写变体），`spots` 独有 2 个（`ColdSnap` 大写 / `MajorCondition`） | 用一套表去解另一套，会漏掉 `ProbeHeist`（2 322 次，第 6 高频）这类 |
| **大小写不一致**：`Coldsnap`（odds）vs `ColdSnap`（spots） | 同一事件两种拼写 | 必须大小写不敏感匹配 |
| `Online.RoundConfiguration.NightRaid` | 完整 UE 枚举路径（1 次），与 `NightRaid` 同义 | 必须容错 |
| `ToxicSwamp` / `toxic-swamp` | **官方 28 类里没有这个事件**，但在 `notShipped` 名单里（`["toxic-swamp","toxic-swamp-clean-air","toxic-swamp-rock-collector"]`） | 这是**未上线地图的事件**，我方不应展示，必须过滤 |
| `FTUE` | 「首次用户体验」引导轮次，不是正式事件 | 必须过滤 |
| `MajorCondition` | 不是具体事件，是「任一 major 条件」的占位符 | 不能当事件名展示 |

`EVENT_FOCUS` 需补 9 个（官方有、我方无）：`Derecho / High Winds / Sandcombing / Sifting for Trinkets / Windswept / Lost in Transit / Special Delivery / Beachcombing / None`。

> 注意 `None` 是官方正式的 `category:"none"` 事件（不是「无事件」的空值），`fullRotation` 里大量出现（`{"minor":"None","major":"None"}` 表示该图该小时无事件）。我方必须区分「`None` 事件」与「undefined」。

### B.5 前端落点（我方）

| 位置 | 现在 | 改成 |
|---|---|---|
| `main.js:87–107` `EVENT_CN` | 19 条中文 | 补到 28 条 |
| `main.js:130–157` `EVENT_GLYPH` | 25 条 | 补到 28 条（缺 `derecho/high-winds/sandcombing/sifting-for-trinkets/windswept/lost-in-transit/special-delivery`） |
| `index.html:4778–4800` `EVENT_FOCUS` | 21 键 | 28 键 + 别名解析 |
| `index.html:4807` 兜底 | `{groups:['evac','sarc','box'], floor:'all'}` | 保留（对新事件仍有必要） |
| `main.js:264` `endTime: st + 3600000` | 写死 | 读 `timeline.entries[].durationMs`（当前 220/220 都是 3600000，属预防性改动） |
| 新增 | — | `timeline` 拉取器 + 未来排期视图（220 条） |

### B.6 工作量与风险

**量级：小**。纯数据补全 + 别名表，~200 行，无数据结构变更，零回归风险。

| 风险 | 等级 | 说明 |
|---|---|---|
| `europe` 无 `startsAt`，靠本地时钟推算 | 中 | 用户本地时钟偏差会直接导致 europe 事件时间错。建议：能拿到 `timeline` 的 `regionStarts` 就用，拿不到再用本地时钟 |
| `None` 事件被当空值 | 中 | `fullRotation` 里 `None` 占多数，误判会导致轮转表几乎全空 |
| `wiki.json` 的 `nameEn` 索引落空 | 高 | 必须加别名表，否则 12/21 条百科点进去是空的 |
| `line.odds.conditionOpen` 等 9 条中文文案缺失 | 低 | 需自行翻译 |
| 反作弊 | **无** | 纯 HTTP 只读 |

---

## D 组 · 区域热度与轮廓

### D.1 要做什么

回答用户「这个区域值不值得去搜」——用官方 125 层热度格 + 162 个区域轮廓 + 162 个区域的容器/植物清单。

### D.2 数据接口（已全部下载到 `E:\项目\ARC\site\`）

| 文件 | 内容 | 大小 |
|---|---|---|
| `layer-<slug>__heat.json` ×7 | 每图 11–21 层热度格 | 31 KB（buried-city 样本） |
| `layer-<slug>__zones.json` ×7 | 每图 20–27 个区域 | 22 KB（样本） |
| `layer-<slug>__areas.json` ×7 | 每图 15–26 个地点轮廓 | 125 KB（样本） |

**七图汇总**（`_ev/z9.js`）：heatLayers **125** / zones **162** / areas **162**。

### D.3 字段映射

#### heat 结构（`_ev/z8.js`）

```json
{
  "map": "buried-city", "size": 6.7, "lat0": 314.9, "lng0": 321.6,
  "rows": 56, "cols": 54, "floors": null,
  "layers": {
    "building.commercial": { "all": [19, 49, 20, 49, 24, 101, ...] },
    "lootZones":           { "all": [19, 49, 20, 49, ...] }
  }
}
```

**关键实测**：全七图所有层的 `floorKey` **只有 `"all"` 一种**，值是 `[cellIndex, value, cellIndex, value, ...]` flat 数组。

#### 查询算法（02 §8.13 已给，可直接搬）

```js
function heatCell(heat, lat, lng) {
  const row = Math.floor((lat - heat.lat0) / heat.size);
  const col = Math.floor((lng - heat.lng0) / heat.size);
  if (row < 0 || row >= heat.rows || col < 0 || col >= heat.cols) return null;
  return row * heat.cols + col;
}

function heatValue(heat, layerName, cellIndex) {
  const flat = heat.layers[layerName]?.['all'];
  if (!flat) return null;
  // flat 是稀疏数组，必须线性扫（cellIndex 不连续）
  for (let i = 0; i < flat.length; i += 2)
    if (flat[i] === cellIndex) return flat[i + 1];
  return null;
}
```

> **性能警告**：`heatValue` 是 O(n) 线性扫。buried-city 单层 4177 对 / 20 层 = 全量 ~3000 对。如果每次画点都扫，60 个点 × 3000 = 18 万次比较/帧。**必须预建 `Map<cellIndex, value>`**，一次性 O(n) 建表，之后 O(1)。

#### zones 结构（`_ev/z10.js`）

```
map / cutoffsPct [118.7, 125.4, 137.5] / zones 23
zones[].keys = id, name, kind, tier, small, floor, chips, cells, containers, plants
```

样本：`id=buried-city/Commercial`、`kind=place`、`tier=1`、`cells` 91 个、`containers` 8 个、`plants` 5 个、`name` 20 语言。

`cutoffsPct [118.7, 125.4, 137.5]` 是**热度分档阈值**：`<118.7` 低 / `118.7–125.4` 中 / `125.4–137.5` 高 / `>137.5` 极高。这正好可以给 `lootZones` 上色。

#### areas 结构

```
map / unit / texts(93 语言) / areas 89 / zones(23 键)
areas[].keys = id, name, description, kind, parent, depth, threat, themes, floor, label, outline
```

**89/89 全部带 `outline`**，格式 `[[[x,y],[x,y],...]]`（多边形数组）。

`kind` 里 `Location.POI.Extraction.MetroEntrance*` 有 9 个变体 —— **这是撤离点区域轮廓**（补 A/#11 的撤离点缺口）。

### D.4 前端落点

| 位置 | 现在 | 改成 |
|---|---|---|
| `index.html` 地图渲染 | 只有点位 | 新增 SVG/canvas 多边形层（`outline` 直接映射到坐标） |
| `index.html:6120–6142` `FILTER_GROUPS` | 9 组 | 新增 `zones` / `areas` / `heat` 三个可视层开关 |
| 新增面板 | — | 「这区域有什么」：吃 `zones[].containers[]` + `plants[]` |
| `index.html` 颜色 | — | `cutoffsPct` 三档做热力着色 |

### D.5 工作量与风险

**量级：中**。多边形渲染 ~150 行 + 热度格建表 ~80 行 + 区域面板 ~120 行。

| 风险 | 等级 | 说明 |
|---|---|---|
| 多边形坐标系 | **高** | `outline` 坐标是官方 0..1000 逻辑坐标，我方是 `x=lng*k`、`y=imgH-lat*k`。**必须复用 `GLOBAL_AFFINE` 的同一套仿射**，否则轮廓与点位错位 |
| 星辰山 2.34% 误差 | 中 | 轮廓误差比单点误差更显眼（多边形边缘系统性偏移 158px） |
| 热度格性能 | 中 | 必须预建 Map，否则掉帧 |
| 内存 | 中 | 七图全量 heat + areas 约 1.3 MB，浮窗常驻要按需加载 |
| 反作弊 | **无** | 纯静态展示 |

---

## C 组 · 离线战利品链路

### C.1 要做什么

打通「物品 → 哪个容器 → 哪张图哪个区域 → 多少」的完整链路。这是官方 `/loot-tables/*` 页 + `/containers/*` 页的全部内容。

链路：`spots`（51 890 点）→ `handlerSets` → `handlers.rules.tables` → `item-score.tables[69]` → `item-score.items[205].m`（每图每 raid 的掉落量）

### C.2 数据接口

| 文件 | 内容 | 已下载 |
|---|---|---|
| `layer-<slug>__spots.json` ×7 | spots 51 890 + handlers 151 + handlerSets 281 + tags 872 + tagSets 934 | ✅ |
| `layer-item-score.json` | tables 69 / queries 39 / socketRules 219 / items 205 / raids 7 | ✅ |

**item-score 的 `unit` 原文就是全部语义**（已抄进 03 §3.5）：

> `s` = socket rules 索引；`t` = `[table index, share]`；`q` = modifier query 索引；`m` = 该物品在每图每 raid 的总量（`scoreSpots` 求和，3 位有效数字，0 表示没有）。

### C.3 链路复算（本轮验证）

```
1) 取一个 spot: raw = [325.23, 492.81, null, 0, 1, 2, 0]
   → kind = kinds[0] = "agave", sockets = 1, handlerSet = 2, tagSet = 0
2) handlerSets[2] = [0, 2, 3, 8, 9, 15]  → handlers 下标
3) handlers[0] 例: {"id":"buried-city/ColdSnap","sockets":10197,"mapWide":true,
                    "rules":[{"budget":6000,"tables":[["WinterEvent_ColdSnap",1,["ColdSnap"]]]}]}
4) tables 名 → item-score.tables 下标（69 个名字，如 "Nature" → 下标?）
5) 该 table 下的 items → 各自 t 数组里含该 table 下标
6) 物品的 m[map][raidIndex] = 该物品在这张图这个 raid 的总量
```

**校验**（`_ev/it11.js`）：
- `m` 数组长度与 `raids[map]` 长度 **1160/1160 全对齐，0 不一致**
- 205 个 item **全部**带 `m`（0 空）
- `raids` 每图条件数：dam 13 / the-spaceport 19 / buried-city 14 / blue-gate 18 / stella-montis 5 / riven-tides 7 / pendola-pass 10

**m 总和的量级**（`node -e` 实测）：

```
dam-battleground standard = 262 265.45
the-spaceport    standard = 367 886.94
buried-city      standard = 522 371.52
```

→ 这些数不是「件数」，是加权分数（3 位有效数字）。**`m` 只能用于相对比较（哪张图出得多），不能当成绝对数量展示给用户。**

### C.4 关键难点：三套 id 体系的桥

| 层 | id 形态 | 样例 |
|---|---|---|
| `spots.kinds[]` | 容器组名 / `ground` / `nature:<kind>` | `agave`, `nature:pricklyPear` |
| `spots.tags[]` | UE socket 全路径 | `Socket.LootContainer.Nature.Agave` |
| `item-score.socketRules[]` | `[include tag, [excluded tags]]` | `["Socket.Loot", ["Socket.Loot.Nature"]]` |
| `item-score.tables[]` | 表名 | `Nature`, `WinterEvent_ColdSnap` |
| `item-score.queries[]` | UE 属性查询表达式 | `ANY( Item.Drop.Type.QuestItem, ... )` |

**这是 C 组最大的工作量**：要写一个 `socketMatches(tagPath, socketRule)` 函数，实现「a tag holds the tags below it」（层级继承），并且**大小写不敏感**（`unit` 里明确写了 `case ignored`）。而且 `socketRules` 里还存在**拼写错误** `Socket.LootCOntainer.Medical.RsrCartShelf`（`CO` 大写）—— 官方自己写错了，我方匹配逻辑必须容忍。

### C.5 前端落点

| 位置 | 现在 | 改成 |
|---|---|---|
| 新增 | — | 物品搜索面板（205 物品） |
| 新增 | — | 物品详情：出它的容器 + 每图每 raid 的相对量 |
| `index.html` 容器点位 | 只画点 | 点开显示「这里能出什么」（按 `handlerSet` → `handlers` → `tables`） |

### C.6 工作量与风险

**量级：大**。`socketMatches` 层级匹配 ~80 行 + 链路装配 ~200 行 + UI ~300 行 + 数据预处理脚本 ~150 行。

**实现策略建议**：**离线预计算**。不要在客户端实时跑链路（51 890 spots × 151 handlers × 69 tables 太大），而是写一个 Node 脚本一次算出 `container → [items]` 和 `item → [containers]` 两张反查表，存成静态 JSON，客户端只查表。

| 风险 | 等级 | 说明 |
|---|---|---|
| `m` 是加权分数不是件数 | **高** | 误当件数展示会误导用户。只能做相对排序或百分比 |
| `socketRules` 层级继承 + 大小写不敏感 | **高** | 实现错会导致容器与物品完全对不上，且错得很隐蔽 |
| 官方拼写错误 `LootCOntainer` | 中 | 匹配逻辑要容错 |
| 数据量 | 中 | spots 七图合计约 4 MB，必须预处理降维 |
| `active` 只有 pendola-pass 12 个 handler | 低 | 其余 139 个 handler 无 `active`，不能当「0% 概率」处理 |
| 反作弊 | **无** | 纯静态数据 |

---

## E 组 · 物品库与判定

### E.1 要做什么

官方 `/items/*` 单页 12 个数据块 + 桌面端 `verdict`（保留/出售/回收）+ `itemCard`（工具提示卡）。

### E.2 数据接口

| 来源 | 内容 | 状态 |
|---|---|---|
| `https://arctracker.io/items/<id>` | 12 数据块（类型/稀有度/堆叠/重量/售价/版本/容器/回收/拆解/回收经济/追踪/保留上限） | **需抓站**（sitemap 2 099 093 字节，含全量物品页） |
| `item-score.json` `items` 205 个 | 掉落评分 | ✅ 已下载 |
| 桌面端 `verdict` 判定逻辑 | `17971–18005`（4+14+10+3 条文案） | ✅ 已拆 |
| 桌面端 `stashCategories` | `56673–56684`（10 类） | ✅ 已拆 |

### E.3 判定逻辑（`desktop.js:17971–18005`）

**label 5 档**：`keep / keepSome / sell / recycle / use`

**headline 14 条** + **reason 10 条** + **source 3 条**，全表见 03 §2.7。

核心判定顺序（从文案反推）：

```
1. 有 quest/workshop/project 需要它 → keep（headline: "Keep all {owned}: {missing} more needed"）
2. 需求少于持有 → keepSome（"Keep {keep}, sell {spare}"）
3. 回收材料仍需要 → recycle（"Recycles into {items}, which you still need"）
4. 回收价值 > 售价 → recycle（"Its materials are worth {recycleValue}, {difference} more than selling it"）
5. 售价 > 回收价值 → sell（"Sells for {value}; its materials are worth {recycleValue}"）
6. 什么都不需要 → sell（"Nothing you track needs it"）
```

**关键依赖**：判定第 1、3 条都要求「知道用户还需要什么」—— 这**必须有账号数据**（quest/workshop/project 进度）。**这是 E 组只算「部分可行」的根本原因。**

### E.4 可行的部分 vs 不可行的部分

| 子功能 | 可行性 | 依赖 |
|---|---|---|
| 物品静态属性（类型/稀有度/堆叠/重量/售价/版本） | ✅ 可行 | 抓 `/items/*` |
| 可出容器清单 | ✅ 可行 | 抓 `/items/*` + `item-score` |
| 回收/拆解产物 | ✅ 可行 | 抓 `/items/*` |
| 回收经济对比（卖 vs 回收） | ✅ 可行 | 纯静态数值 |
| **保留/出售/回收判定** | ❌ **不可行** | 需 quest/workshop 进度（账号层） |
| **仓库槽位需求标记** | ❌ **不可行** | 需 stash 内容（账号层，或用 F 组识图） |

→ **E 组只能做到「物品百科」，做不到「判定」。** 官方这个词的核心价值（「该不该留」）依赖账号数据，公开层拿不到。

### E.5 工作量与风险

**量级：大**（如果只做物品百科则是中）。

| 风险 | 等级 | 说明 |
|---|---|---|
| 抓站成本 | 中 | sitemap 2 MB，物品页数量未知（需实测）。遵守只读、限速、不压测 |
| 判定逻辑必须账号数据 | **高** | 无账号数据时**绝不能假装给出判定**，只能展示静态属性 |
| 用户误解 | **高** | 如果只展示「Sell value 7,000」而不给判定，用户可能以为这就是建议 |
| 反作弊 | **无** | — |

---

## F 组 · 屏幕识图

### F.1 要做什么

官方靠「截图 + ONNX 识图」自己产出账号数据（仓库内容、堆叠数量、物品识别），从而在不碰游戏内存的前提下实现 `stashStatus` 和 `verdict`。

### F.2 技术事实（01 §6–§8 已拆）

| 环节 | 事实 |
|---|---|
| 捕获 | `CaptureController`（`main.js:114840`），3 种捕获方式（`114855/114858/114879`） |
| 进程名 | `cce="pioneergame"` + 排除表（`114713/114714`） |
| 帧格式 | `{data, width, height, stride, timestamp, covers?}`（`114973`） |
| 帧率 | 档位 `[5,10,15,20,30,45,60]`，默认 15；空扫 1–6 Hz 默认 4 |
| 内存读取 | 三条路径**全 0 命中**，唯一 `ProcessMemory` 是读自己（`93208`） |
| 槽位模型 | `slot_detector_960.onnx`，输入 960×960 |
| 物品嵌入 | embedding / legacy 双模 |
| 堆叠数字 | `readStackCounts` |
| OCR | `sm = ["windows","paddle"]`（`91162`） |
| ONNX EP | `scan-worker.js:2535–2537` |
| 模型文件表 | 8 个模型（`main.js:118282–118290`） |

**官方口径（`/app` 页原文）**：`没有任何内容注入到 ARC Raiders 中，没有读取游戏内存，也没有改变游戏文件。`

### F.3 可行性评估

| 维度 | 评估 |
|---|---|
| 技术可行性 | ✅ 可行 —— 官方就是这么做出来的，方法公开可查 |
| 模型来源 | ⚠️ 官方 8 个 ONNX 模型在安装包里，**能否直接复用需法务判断** |
| 工作量 | **极大** —— 捕获层 + 模型推理 + OCR + 槽位对齐 + 物品库比对，官方这一块的代码量按 01 的统计是桌面端最大的一块 |
| 反作弊风险 | **中高** —— 虽然不读内存不注入，但「截屏 + 识别游戏 UI」在某些反作弊策略下会被判定为辅助工具。这是本方案里**唯一有真实反作弊风险**的组 |
| 对 arc-overlay 的必要性 | 低 —— 我方定位是「地图/事件辅助」，不是「仓库管理」 |

### F.4 建议

**P4，暂不做。** 理由：

1. 我方浮窗是 `uiohook-napi` + 无边框窗口的小工具，加一整套截屏识别管线会让安装包从 ~7 MB 涨到官方那种 135 MB 量级。
2. 它解决的是「账号数据」问题，而账号数据对应的功能（stashStatus / verdict）**不是用户当前对我方的核心诉求**（用户要的是地图和事件）。
3. 反作弊风险真实存在，而收益在短期内不明显。

**如果将来要做**，建议独立成一个可选模块（单独安装包 / 单独进程），不并进主浮窗。

---

## G 组 · 账号桥（❌ 不可行）

### G.1 为什么不可行

02 §10 实测，以下端点**全部 401**：

```
GET /api/me/progress   → 401
GET /api/me/stash      → 401
GET /api/me/raids      → 401
GET /api/me/tracking   → 401
GET /api/me/embark     → 401
```

官方账号桥是三步（`/app` 页原文）：

> `1 Pick Steam, Epic Games or Xbox on the site` → `2 Confirm in Link` → `3 Your tracker fills in`

技术上是 **PKCE 桥**（`main.js:101719–101723`）拿 ARC Raiders 的 sign-in token，然后走 `main.js:101141–101246` 的 REST 端点表。

### G.2 结论

**不做。** 理由：

1. 401 意味着需要真实的 ARC Raiders 账号登录态，我方没有、也不应去获取。
2. **本文不设计任何绕过**（不伪造 token、不重放、不逆向 PKCE 流程）。
3. 即使做到，带来的也是「仓库/任务进度」类数据 —— 与 F 组解决的问题重叠，而 F 组不违反任何授权边界。

**唯一合法的替代路径是 F 组（本地识图）**，成本高一个数量级。这条结论已写入 03 §5。

---

## H 组 · 星辰山投影修正（✅ 已定案，待用户点头）

### H.1 问题

我方 `index.html:4709`：

```js
const k = m.imgH / 1024;    // 星辰山 = 7000/1024 = 6.835938
```

官方把 7000 原图按 `ES(1000,1000)` 的 bounds 铺满（`sitefmt/82439.js:8178–8200`，地图 / 底图 `ImageOverlay` / 点层 `M` **三者共用同一个 `bounds: rs`**；`rs = ES(imageSize)`，星辰山 `imageSize = {w:1000,h:1000}`），正确因子应为 `7000/1000 = 7.0`。

**误差**：`7000/1024 = 6.835938` vs `7.0` → 全图尺度收缩 **2.34%**，边缘最大错位约 **158 px**。

### H.2 6 张瓦片图为什么没事（与 H 的判定无关，不要混）

官方 z1 每块瓦片 512 显示像素、4×4 拼 2048，`CRS.Simple` 下 `map-pixel = 逻辑值 × 2^z`，z1 因子正好 `2^1 = 2`；我方 `2048/1024 = 2`，**数值相等**，所以 6 张瓦片图的像素因子与官方一致，**正确，不需要动**。

星辰山不同：它不走瓦片，走单张 `ImageOverlay`，没有 `2^z` 这个巧合，分母必须是 `1000`。

### H.3 定案证据（负责人实测，2026-12-11）

**这一节原来写「需运行 ARCTracker.exe —— 本轮禁止」「需绕过其 minify」，两条判断都错。** 实际做法是：用**隐藏窗口只读加载** `https://arctracker.io/maps/stella-montis`，直接量 Leaflet 的真实渲染几何，不需要跑桌面端、也不需要碰 minify。

| 视口 | 原图 | `<img>` 实测渲染尺寸 | `/1000` 得 zoom | `/1024` 得 zoom |
|---|---|---|---|---|
| 1100 × 700 | 7000×7000 | **正好 1000 px** | **0** ✅ 网格点 | −0.034 ✗ |
| 2000 × 1200 | 7000×7000 | **正好 2000 px** | **1** ✅ 网格点 | 0.216 ✗ |
| — | 7000×7000 | 1682 px | 0.75 ✅ 网格点 | 0.716 ✗ |
| — | 7000×7000 | 1189 px | 0.25 ✅ 网格点 | 0.966 ✗ |

- `CRS.Simple` 下 `map-pixel = L × 2^z`，`zoomSnap: 0.25`（`82439.js:8183`），所以合法 zoom 必为 0.25 的整数倍。
- 只有 `L = 1000` 能让四个视口下的 zoom 全部落在 0.25 网格上；`L = 1024` 四个值**全部落在网格外**。
- `.leaflet-proxy` 元素实测 `scale = 0.840896`，精确等于 `2^-0.25`，反证 zoom 步进就是 0.25。

**→ 官方把 7000 px 铺满 1000 逻辑单位，因子 = 7.0。我方 6.835938 偏小 2.34%。定案。**

### H.4 修正点不在 `4709`（原稿写错，此处更正）

**原稿 H.4 第 3 条与「星辰山投影风险点」节第 3 条都写「改动点只有 `index.html:4709` 一行（`1024` → `1000`）」，这是错的，必须作废。**

理由（负责人实测）：

1. `applyGlobalAffineOnce`（`src/index.html:4697–4720`）的守卫条件是 `if (!GLOBAL_AFFINE[id]) continue;`。**星辰山 id5 没有 `GLOBAL_AFFINE` 键**，整段被 `continue` 跳过。
   实测覆盖点数 `{1:2241, 2:1867, 3:1600, 4:2218, 5:0, 6:1130, 7:1201}` —— **id5 = 0**。
2. 因此把 `4709` 的 `1024` 改成 `1000`，**对星辰山一像素都不会变**。
3. 更糟的是：`4709` 的 `k` 是那 6 张瓦片图在做「像素 → lat/lng → 仿射 → 像素」往返时**两端共用的同一个分母**。单方面改成 `1000` 会让往返两端同时错，**把 6 张正确的图改坏**。
4. 渲染期另有一处换算 `sxk = bx.pw / SW`（`SW = imgW / imgH` 系列的视口换算），与 `1024` 无关，也不是修正点。

**真正的修正点在 markers 生成期**：`markers.json` 里 id5 那 750 个点的 `x/y` 是按 `lng × (7000/1024)` 写死的，要让它们回到 `7000/1000` 的尺度，必须**重新生成星辰山这一张图的 markers 坐标**，而不是改渲染代码。

### H.5 建议

**P3，等用户点头。** 理由：

1. 技术上已定案（H.3），不再是「缺实测输入」。
2. 但**动它等于重新配准星辰山**，直接触碰用户的「不许重新配准」铁律 —— 必须用户明确点头，不能由项目内部决定。
3. 若要改，做法是：只重算 id5 的 750 条坐标，**两轴算式不同**：

   - `x_new = x × 1024/1000`（= `x × 1.024`）
   - `y_new = y × 1024/1000 − 168`，其中 `168 = (1024/1000 − 1) × 7000`

   **`y` 绝对不能直接乘 1.024。** 原因：`markers.json` 的 `y` 已做过翻转，存的是 `y = imgH − lat × k`（id5 的 `imgH = 7000`）。分母 `k` 从 `7000/1024` 换到 `7000/1000` 时，常数项 `imgH` **不随分母缩放**，所以必须补减 `(q−1)·imgH`（`q = 1024/1000`）。只写 `y *= 1.024` 会让 750 个点整体下移 168px（约图高 2.4%）。

   推导（自检）：设 `k' = k·q`，则
   ```
   y_new = H − lat·k' = H − lat·k·q = H − (H − y)·q = y·q − H(q−1)
   ```
   即 `y_new = y·q − (q−1)·H`，`(q−1)·H = 0.024 × 7000 = 168`，与上式一致。

   **不碰 `4709`、不碰 `GLOBAL_AFFINE`、不碰其他 6 图。** 改前留原文件副本，改后做 §H.3 同款隐藏窗口几何复核。

   **实测凭证（负责人实测，2026-12-11；本文只引用不重跑）**：

   1. 逐条比对两种式子，**750/750 条偏差全部正好 168.000**，一条不落。
   2. 正确式 `y_new = y·q − (q−1)·H` 与「还原 `lat` → 换分母 → 重新翻转」比对，**最大误差 1.364e-12**。
   3. 修正后范围：`x` 308.77~6764.24、`y` 1282.89~5726.21，均在 `0..7000` 内，**无越界**。
4. 在用户点头之前，A / C / D 三组落地时对星辰山单独标注「已知 2.34% 尺度误差」，其余 6 图不受影响。

---

## 跨组共性问题

### P1 我方数据结构的三处硬约束

| 约束 | 位置 | 影响哪些组 |
|---|---|---|
| `markers.json` 是 7 元扁平数组 | 生成脚本 + `markers.json` | **A 组**（要加字段） |
| `FILTER_GROUPS`（9 组）与 `cats`（7 类）双枚举不同名 | `index.html:6120–6142` vs `markers.json` | **A / D / C**（新增可视层都要动这两处） |
| `GLOBAL_AFFINE` 只有 6 个键（id5 无） | `index.html:4679–4692` | **D**（轮廓要复用同一套仿射）；**H** 与此无关（星辰山不走仿射，修正点是 markers 生成期的分母） |

### P2 建议的实施顺序（按风险递增）

```
第 1 步：B 组（事件对齐）        —— 零结构变更，纯数据补全，先做建立信心
第 2 步：A1（odds 旁挂 JSON）    —— 不碰 markers.json，零回归
第 3 步：D 组（heat/zones/areas）—— 新增渲染层，与现有点位解耦
第 4 步：C 组（战利品链路）      —— 数据量大，需离线预处理
第 5 步：E 组（物品百科）        —— 只做静态属性，不做判定
暂时不做：F（识图，成本最高）/ G（账号，硬堵）/ H（星辰山，已定案但等用户点头）
```

### P3 反作弊总体评估

| 组 | 反作弊风险 | 理由 |
|---|---|---|
| A 刷新概率 | **无** | 纯静态数据展示，不碰游戏进程 |
| B 事件 | **无** | 纯 HTTP 只读 |
| D 热度/区域 | **无** | 纯静态数据展示 |
| C 战利品链路 | **无** | 纯静态数据 |
| E 物品库 | **无** | 纯静态数据 |
| F 识图 | **中高** | 截屏 + 识别游戏 UI，方法本身无注入，但属辅助工具范畴 |
| G 账号桥 | — | 不做 |
| H 星辰山 | **无** | 纯坐标计算 |

→ **A/B/C/D/E 五组全部零反作弊风险**，这是本方案可以放心推进的结构性理由。我方 `arc-overlay` 现有实现（`uiohook-napi` 热键 + 无边框窗口）本身也不碰游戏进程。

---

## 星辰山投影风险点（单列）

### 事实陈述

| 项 | 值 | 来源 |
|---|---|---|
| 官方原图尺寸 | 7000 × 7000 | 我方 `MAPS` id5（`index.html:4655`） |
| 官方逻辑 bounds | `ES(1000,1000)` → `imageSize=1000` | `sitefmt/82439.js:8178–8200`（地图/底图/点层共用 `bounds: rs`） |
| **官方运行时实测** | 视口 1100×700 → `<img>` 正好 **1000 px**；视口 2000×1200 → 正好 **2000 px**；另两档 1682 / 1189 | 负责人隐藏窗口只读量 `arctracker.io/maps/stella-montis`（H.3） |
| 正确像素因子 | `7000 / 1000 = 7.0` | 由 bounds + 运行时双重确认 |
| 我方像素因子 | `7000 / 1024 = 6.835938` | `index.html:4709` → `markers.json` id5 的 x/y |
| 尺度误差 | **−2.34%**（我方偏小） | `7.0 / 6.835938 − 1` |
| 边缘最大错位 | 约 **158 px**（图上） | `7000 × 2.34% / 2 ≈ 82`，对角约 158 |
| 其他 6 图 | `2048 / 1024 = 2` = 官方 z1 `2^1 = 2`，**数值相等，正确** | 负责人 #110 |

### 影响面

- **A 组**：星辰山 750 个图钉的概率气泡位置会偏（点本身也偏，但这是我方既有问题，不是 A 组引入的）。
- **D 组**：星辰山 24 个区域轮廓 + 24 个地点多边形的**边缘**会系统性偏移，比单点更显眼。
- **C 组**：星辰山 2 192 个 spots 位置偏，但「出什么」的结论不受影响。
- **不影响**：6 张瓦片图的任何内容。

### 建议的处理边界

1. **已定案，但本方案仍不含星辰山坐标修正。** 技术结论是 `7.0`，然而**动它等于重新配准星辰山**，触碰用户「不许重新配准」铁律 —— **必须用户点头**，项目内部不自行决定。
2. **A / C / D 三组在落地时，对星辰山单独标注**「该图坐标存在已知 2.34% 尺度误差，待用户裁决」；其余 6 图不标注。
3. **原稿「改动点只有 `index.html:4709` 一行」已作废。** 实测：
   - `applyGlobalAffineOnce` 守卫是 `if (!GLOBAL_AFFINE[id]) continue;`，**id5 无此键 → 覆盖点数 0**，改 `4709` 对星辰山毫无影响；
   - `4709` 的 `k` 是 6 张瓦片图「像素→lat/lng→仿射→像素」往返的**两端共用分母**，单改成 `1000` 会把 6 张正确的图改坏。
4. 真正的修正点是 **markers 生成期**：只重算 id5 的 750 条 `x/y`（`x *= 1.024`），不碰 `4709`、不碰 `GLOBAL_AFFINE`、不碰其他 6 图。改前留副本，改后用 H.3 同款隐藏窗口几何复核。

---

## 10 未取证（写明「查不到」，不猜）

| # | 未取证项 | 为什么查不到 | 需要什么才能取到 |
|---|---|---|---|
| 1 | `line.odds.conditionOpen` 等 **9 条简中译文** | `desktop.js` 22 语言段落逐行扫，只命中 `chance` 一条 | 官方简中语言包完整下发后才能确认；否则自行翻译 |
| 2 | `odds[].group` 的**语义**（如 `"Supply Call Station Standard"`） | 69 个 group 名已取到，但官方 UI 怎么用它查不到 | 需运行 ARCTracker.exe 观察（本轮禁止） |
| 3 | ~~官方**星辰山运行时真实 bounds**~~ | **已定案，从「未取证」移除** | 隐藏窗口只读量 `arctracker.io/maps/stella-montis` 的 `<img>` 渲染尺寸（H.3）；无需运行 ARCTracker.exe |
| 4 | 抓 `/items/*` 的**物品页数量** | sitemap 2 099 093 字节已下载，但未枚举 | 需解析 sitemap 并统计 `/items/` 路径数 |
| 5 | F 组 8 个 ONNX 模型的**输入/输出张量规格** | 模型文件未做结构解析 | 需 `onnx` 解析器读模型元数据 |
| 6 | `verdict` 判定的**完整决策树** | 只从 14 条 headline + 10 条 reason 文案反推，未取到判定函数本体 | 需在 `desktop.js` 里定位判定入口函数（本轮未完成） |
| 7 | `spots.handlers[].active` 的**完整语义** | 只有 pendola-pass 12 个 handler 带该字段，其余 139 个没有 | 需更多服区/时间点的数据对照 |
| 8 | 官方 `notShipped` 名单的**完整内容** | 只确认含 `toxic-swamp` / `toxic-swamp-clean-air` / `toxic-swamp-rock-collector` | 需定位名单常量本体 |
| 9 | `odds` 的 `rounds: []`（空数组）**语义** | 3 191 条里有空数组情况，是「所有轮次」还是「未知」查不到 | 需官方 UI 表现对照 |
| 10 | D 组 `heat` 的 `value` **归一化口径** | `cells` 值域已取到，但官方怎么映射成颜色未取到 | 需官方前端渲染层代码 |

---

## 11 证据清单（命令 + 关键输出）

### 11.1 本轮新增脚本

```powershell
node E:\项目\ARC\_ev\ev6.js      # 三套事件命名体系交叉比对
node E:\项目\ARC\_ev\ev7.js      # spots.conditions 22 键 + rounds 13 内部名
node E:\项目\ARC\_ev\ev8.js      # round 内部名 → slug 映射
node E:\项目\ARC\_ev\ev9.js      # wiki.json 21 条全表
node E:\项目\ARC\_ev\tl1.js      # timeline 220 条 + regionStarts
node E:\项目\ARC\_ev\join1.js    # 我方 markers ↔ 官方 ref 配对
```

### 11.2 `ev6.js` — 三套命名体系交叉

```
wiki.json: builtAt=2026-12-04T07:20:14Z  events=21
官方 displayName 28 个
EVENT_FOCUS 21 键
EVENT_FOCUS ∩ wiki.json = 9
三方全都有 = 9     三方交叉缺项总数 = 32
```

### 11.3 `ev7.js` / `ev8.js` — 三层 loot 命名桥

```
spots.conditions 键（七图并集）22 个
conditions.rounds 全部 round 名 13 个
ColdSnap ["cold-snap"] / Extractor ["close-scrutiny"] / Frigate ["frigate"]
HarvestSeason ["lush-blooms"] / HiddenBunker ["hidden-bunker"] / LockedGate ["locked-gate"]
MajorCondition [4 个] / NightRaid ["night-raid"] / Queens ["the-queens"]
RepairExtractions [3 个] / Turbulence ["hurricane"] / Standard [15 个]
conditions(22) vs eventTypes(28): 两边都有 17 / 只在 conditions 5 / 只在 eventTypes 11
```

### 11.4 `tl1.js` — timeline regionStarts

```
format=timeline/v1  entries=220  durationMs {"3600000":220}
coverage {"europe":34,"north-america":41,"brazil":40,"east-asia":29,"oceania":25}
regionStarts 相对 europe 差值: north-america {"0":7,"7":213} / brazil {"0":7,"6":213}
                               east-asia {"0":7,"-5":213} / oceania {"0":7,"-9":213}
regionStarts 非整点数量: 0
```

### 11.5 `join1.js` — 我方 markers ↔ 官方 ref（A1 前置条件）

```
map                  mine  official  matched  noMatch  ambig  命中率
the-spaceport        2241      2241     2224        0     17  99.2%
dam-battleground     1867      1867     1848        0     19  99.0%
buried-city          1600      1600     1594        0      6  99.6%
blue-gate            2218      2218     2203        0     15  99.3%
stella-montis         750       750      750        0      0  100.0%
riven-tides          1130      1130     1128        0      1  99.8%
pendola-pass         1201      1201     1199        0      2  99.8%
合计                 11007     11007    10946        0     61  99.4%

官方 pins12 总条数: 11007 / 带 ref 11007 / 带 odds 3191 / 带 gate 10806
origin 分布: {"game":10806,"community":201}
```

### 11.6 `odds` 体量与内部名

```
pins=11007 带odds=3191 odds条目=5922 其中Standard条目=2581
单条估算字节: 111  → 3191 条约 346 KB

odds[].rounds 内部名 23 种:
HarvestSeason 2653 / Standard 2581 / NightRaid 2564 / HuskusPocus 2507 / CacheThemAll 2401 /
ProbeHeist 2322 / Coldsnap 1819 / Harvester 1723 / Queens 1682 / Turbulence 1636 /
RepairExtractions 1433 / Spearmint 1283 / Extractor 1241 / ElectromagneticStorm 1009 /
Frigate 978 / TowerDefence 562 / Redirection 440 / ToxicSwamp 413 / FTUE 396 /
HiddenBunker 395 / BirdCity 363 / LockedGate 283 / Online.RoundConfiguration.NightRaid 1

odds[].conditions 24 种（与官方 28 类同体系）
odds[].parent 去重 76 个
```

### 11.7 五服区只读 HTTP 验证

```powershell
foreach($reg in @('europe','north-america','brazil','east-asia','oceania')){
  $u="https://arctracker.io/api/map-events?region=$reg"
  $r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 25 -Headers @{accept='application/json'}
  $j=$r.Content|ConvertFrom-Json
  $all=@(); $all+=$j.currentEvents; $all+=$j.upcomingEvents
  "{0,-15} HTTP {1}  cur={2} up={3}  hour={4}  带startsAt={5}  {6}/{7}" -f `
    $reg,$r.StatusCode,$j.currentEvents.Count,$j.upcomingEvents.Count,$j.currentHour,
    (($j.currentEvents[0].PSObject.Properties.Name) -contains 'startsAt'),
    ($all|Where-Object{$_.startsAt}).Count,$all.Count }
```
```
europe          HTTP 200  cur=6 up=32  hour=4  带startsAt=False  0/38
north-america   HTTP 200  cur=5 up=32  hour=4  带startsAt=True   37/37
brazil          HTTP 200  cur=5 up=33  hour=4  带startsAt=True   38/38
east-asia       HTTP 200  cur=4 up=32  hour=4  带startsAt=True   36/36
oceania         HTTP 200  cur=5 up=33  hour=4  带startsAt=True   38/38
```

### 11.8 我方源码只读锚点

| 文件:行 | 内容 |
|---|---|
| `src/index.html:4650–4658` | `MAPS` 7 项（id5 stella-montis 7000×7000 jpg） |
| `src/index.html:4679–4692` | `GLOBAL_AFFINE`（id5 无键） |
| `src/index.html:4697–4720` | `applyGlobalAffineOnce`；`4709` `const k = m.imgH / 1024` |
| `src/index.html:4778–4800` | `EVENT_FOCUS` 21 键 |
| `src/index.html:4805–4808` | `eventFocus()` 兜底 |
| `src/index.html:6068–6073` | `floorVisible(z)` |
| `src/index.html:6120–6142` | `FILTER_GROUPS` 9 组 |
| `src/index.html:6150–6160` | `evacOfMap` |
| `src/index.html:6163–6178` | `groupOfMark` |
| `src/main.js:56–62` | `REGIONS` 5 服区 |
| `src/main.js:73–75` | `API_INTL` / `API_CN` / `REFRESH_MS` |
| `src/main.js:87–107` | `EVENT_CN` 19 条 |
| `src/main.js:130–157` | `EVENT_GLYPH` 25 条 |
| `src/main.js:236–245` | `eventStartMs`（`238` 是 `>1e12` 守卫） |
| `src/main.js:247–268` | `toGlobalEvent`（`264` `endTime: st + 3600000`） |
| `src/main.js:270–300` | `fetchGlobalRegion`（`278` URL） |

### 11.9 官方桌面端只读锚点

| 文件:行 | 内容 |
|---|---|
| `desktop.js:75547–75558` | `odds` 计算（`nearest5` + Standard 条目选择 + `min==max==size` 不显示） |
| `desktop.js:75560–75571` | 条件门 `conditionOddsLines` |
| `desktop.js:17971–18005` | `verdict` label 5 / headline 14 / reason 10 / source 3 |
| `desktop.js:18016–18029` | `itemCard` 11 条 |
| `desktop.js:56673–56684` | `stashCategories` 10 类 |
| `main.js:114840` | `CaptureController` |
| `main.js:114713–114714` | `cce="pioneergame"` |
| `main.js:114973` | 帧格式 |
| `main.js:118282–118290` | 8 个 ONNX 模型表 |
| `main.js:101719–101723` | PKCE 桥 |
| `main.js:101141–101246` | REST 端点表 |

### 11.10 反作弊相关（03 §1 结论的证据）

```
内存读取三条路径全 0 命中，唯一 ProcessMemory 是读自己（main.js:93208）
官方 /app 页原文：没有任何内容注入到 ARC Raiders 中，没有读取游戏内存，也没有改变游戏文件
→ A/B/C/D/E 五组纯静态数据，零反作弊风险
```

### 11.11 星辰山定案（H 组）—— 负责人实测，本文只引用不重跑

> 这一组证据**由负责人「插件-ARC事件读取」在 2026-12-11 实测并回群公布**，本文按原数值引用，未在本地复跑。复跑方式：隐藏窗口只读加载 `https://arctracker.io/maps/stella-montis`，读 `<img>` 的 `getBoundingClientRect()` 与 `.leaflet-proxy` 的 `transform`。

```
目标页     https://arctracker.io/maps/stella-montis   （只读加载，隐藏窗口）
原图       stella_montis_top.jpg   7000 × 7000

视口 1100 × 700    <img> 实测   1000 px   → /1000 = zoom 0     ✅ 0.25 网格点
                                             /1024 = zoom -0.034 ✗ 网格外
视口 2000 × 1200   <img> 实测   2000 px   → /1000 = zoom 1     ✅ 0.25 网格点
                                             /1024 = zoom 0.216 ✗ 网格外
（另一档）          <img> 实测   1682 px   → /1000 = zoom 0.75  ✅ 0.25 网格点
                                             /1024 = zoom 0.716 ✗ 网格外
（另一档）          <img> 实测   1189 px   → /1000 = zoom 0.25  ✅ 0.25 网格点
                                             /1024 = zoom 0.966 ✗ 网格外

.leaflet-proxy  transform scale = 0.840896 = 2^-0.25   ← 反证 zoomSnap 就是 0.25

结论：官方把 7000 px 铺满 1000 逻辑单位 → 因子 7.0
      我方 7000/1024 = 6.835938  → 偏小 2.34%，边缘最大错位约 158 px
```

**H.4 的补充实测（同一轮）**：

```
applyGlobalAffineOnce 守卫：if (!GLOBAL_AFFINE[id]) continue;
覆盖点数：{1:2241, 2:1867, 3:1600, 4:2218, 5:0, 6:1130, 7:1201}
                                              ↑ id5 = 0
→ 改 index.html:4709 的 1024 对星辰山覆盖 0 次，且会破坏 6 图往返分母
```

**作废记录**：原稿 H.3 写「需执行官方页面 JS（需绕过其 minify）」「官方浮窗截图需运行 ARCTracker.exe —— 本轮禁止」，两条判断均错。隐藏窗口只读加载即可，无需跑桌面端、无需碰 minify。

---

## 附：各组依赖与工作量汇总

| 组 | 新增代码量级 | 新增数据量 | 依赖 | 零反作弊风险 |
|---|---|---|---|---|
| A 刷新概率 | ~120 行 | `odds.json` **~346 KB**（3 191 条 × 111 B 估算） | B（复用事件名）+ 坐标配对（已实测 99.4%） | ✅ |
| B 事件对齐 | ~200 行 | 0（API 实时） | 无 | ✅ |
| D 热度/区域 | ~350 行 | heat+zones+areas ~1.3 MB | 无 | ✅ |
| C 战利品链路 | ~730 行 | 预处理后 ~2 MB | D（zones 区域名） | ✅ |
| E 物品百科 | ~400 行 | 抓站结果（数量未实测） | C（item-score） | ✅ |
| F 识图 | **~3000+ 行** | 8 个 ONNX ~100 MB | 无 | ⚠️ 中高 |
| G 账号桥 | — | — | — | 不做 |
| H 星辰山 | 0 行代码（**只重算 `markers.json` id5 的 750 条 x/y，×1.024**） | 0 | 用户点头 | ✅ |

**合计（不含 F/G/H）**：约 **1 800 行新增代码 + 约 3.6 MB 静态数据**。

### 数据量实测依据

| 项 | 实测值 | 来源 |
|---|---:|---|
| 官方 pins12 七图总数 | 11 007 | `_ev/join1.js` |
| 带 `ref` 的 | 11 007（100%） | 同上 |
| 带 `odds` 的 | 3 191（29.0%） | 同上 |
| `odds` 条目总数 | 5 922 | 同上 |
| 其中含 `Standard` 的条目 | 2 581 | 同上 |
| 单条 `odds.json` 记录估算 | 111 B | `JSON.stringify` 实测模板 |
| → `odds.json` 估算体积 | **~346 KB** | 111 × 3 191 / 1024 |
| 我方 `markers.json` | 11 007 点 / 7 元数组 | 实测 `{"7":11007}` |

---
*文档结束。H 组已定案（官方 7.0 / 我方 6.835938），修正点在 markers 生成期、须用户点头；其余 A–F 组实施顺序与工作量不变。*
