# 05 · arctracker.io zones 区域层语义查证

> 任务：为 ARC 地图区域层接入查证 `tier`、`cutoffsPct`、cells 格网、chips、small/floor。
> 口径：只读本地缓存与 ARC-Tracker 2.4.18 静态解包产物；不运行 ARCTracker.exe、不启动游戏、不写 arc-overlay 源码。
> 日期：2026-12-16

## 0 结论速览

| 项 | 已确认结论 | 证据边界 |
|---|---|---|
| `tier` 1~4 | 官方把它作为区域的 **Loot amount（战利品数量）等级**展示，不是危险度字段 | 解包 `desktop.js` 的多语言键 `zone.amount: "Loot amount: {tier}"`；zones 原始 JSON 的 `tier` 值 |
| `tier=null` | 表示该区域没有可展示的 Loot amount 等级；常见于事件专属/特殊区域，但「null 的完整生成规则」查不到 | `tier:null` 与 `kind:"event-only"` 的原始样本；未找到生成器 |
| `cutoffsPct` | 三个数的单位是百分比，含义来自 heat 的 `lootZones`：区域 loot amount 相对全图均值的百分比 | heat JSON 的 `unit` 原文；但三数如何精确映射 tier 的算法查不到 |
| `cells` | `cell = row * cols + col`；`row=floor((lat-lat0)/size)`、`col=floor((lng-lng0)/size)` | heat JSON `unit` 原文 + dam 原始参数 |
| 轴向 | 存储坐标中 `lng` 是 x，`lat` 是纵轴；渲染到图片时 y 向下翻转：`y=H-lat*k` | pins/markers 已有坐标约定与 `applyGlobalAffineOnce` |
| `chips.richer` | 官方文案：`Richer during {event}`，即该事件期间区域更富 | 解包 `desktop.js` 英文语言表 |
| `chips.only` | 官方文案：`Only during {event}`，即仅该事件期间出现/有效 | 解包 `desktop.js` 英文语言表；具体物资生成规则查不到 |
| `small` | 是区域大小/小区域标志的候选字段；具体控制哪个 UI 行为查不到 | 原始布尔值分布 + 未发现解释代码 |
| `floor` | `top`/`bottom` 指楼层；`null` 表示该区域未指定单独楼层，不等于“整张图只有一层” | 7 图原始分布：有 `floors:["top","bottom"]` 的图仍有 zone `floor:null` |

---

## 1 数据范围与原始文件

官方 layer 数据缓存于：

```text
E:\项目\ARC\site\layer-<map>__zones.json
E:\项目\ARC\site\layer-<map>__heat.json
```

七图 `zones` 数量与 `cutoffsPct`：

```text
blue-gate       zones=10  cutoffsPct=[116.9,131.7,142]
buried-city     zones=23  cutoffsPct=[118.7,125.4,137.5]
dam-battleground zones=9  cutoffsPct=[221.4,270.8,286.1]
pendola-pass    zones=10  cutoffsPct=[107.9,118,173.5]
riven-tides     zones=7   cutoffsPct=[122,143.6,172.9]
stella-montis   zones=11  cutoffsPct=[116.7,122.3,131.1]
the-spaceport   zones=13  cutoffsPct=[239.2,260.8,282.1]
合计             83
```

`zones` 原始顶层只有 `map, cutoffsPct, zones`；单条 zone 的键实测为：

```text
id,name,kind,tier,small,floor,chips,cells,containers,plants
```

七图 tier 分布：

```text
blue-gate        null=2 t1=2 t2=2 t3=2 t4=2
buried-city      null=1 t1=6 t2=5 t3=5 t4=6
dam-battleground t1=2 t2=2 t3=2 t4=3
pendola-pass     t1=3 t2=1 t3=3 t4=3
riven-tides      t1=2 t2=1 t3=2 t4=2
stella-montis    t1=3 t2=3 t3=2 t4=3
the-spaceport    null=1 t1=3 t2=2 t3=3 t4=4
合计             null=4 t1=21 t2=16 t3=19 t4=23
```

证据文件：`E:\项目\ARC\_ev\tier_check.out.txt`；生成脚本：`E:\项目\ARC\_ev\tier_check.js`。

---

## 2 tier：等级语义与可确定范围

### 2.1 已确定：tier 是 Loot amount 等级，不是危险度

ARC-Tracker 2.4.18 解包文件：

```text
E:\项目\ARC\asar-extracted\dist\desktop\desktop.js
```

该文件的英文语言表原始片段为：

```text
zone.amount:"Loot amount: {tier}"
zone.containers:"Containers here"
zone.lootAreas:"Loot areas here"
zone.lootValueVaries:"varies"
chip.richer:"Richer during {event}"
chip.only:"Only during {event}"
chip.onlyIn:"Only during {events}"
chip.absentIn:"Not here during {events}"
```

中文语言表中同一键的原始片段为：

```text
zone.amount:"战利品数量：{tier}"
```

因此 `tier` 的直接产品语义是区域的**战利品数量等级**。当前证据没有把它定义成危险度、敌人强度或撤离风险；zones 对象也没有名为 `threat`、`danger` 或类似字段。

### 2.2 1~4 的精确算法：查不到

原始 JSON 只给出已经计算好的整数 `tier`，没有给出计算公式或输入分数。静态解包中目前找到的是展示文案 `zone.amount`，没有找到把 heat 数值、区域 cells、`cutoffsPct` 计算成 tier 的生成器或前端函数。

所以现阶段可写入实施规则的是：

```text
tier=1 / 2 / 3 / 4：按官方已经下发的四档 Loot amount 等级显示。
不要在 arc-overlay 前端自行用均值猜 tier。
```

### 2.3 null 的精确生成规则：查不到

已取到的 null 样本：

```json
{
  "id":"blue-gate/Checkpoint",
  "kind":"event-only",
  "tier":null,
  "small":false,
  "floor":"top",
  "chips":[{"kind":"only","event":"electromagnetic-storm"}]
}
```

另一个样本：

```json
{
  "id":"the-spaceport/HiddenBunker",
  "kind":"place",
  "tier":null,
  "small":false,
  "floor":"top",
  "chips":[{"kind":"only","event":"hidden-bunker"}]
}
```

这说明 null 常见于事件专属/特殊区域，但第二个样本的 `kind` 是 `place`，所以不能把 null 简化为 `kind=event-only`，也不能断言 null 等于“无战利品”。准确表述只能是：**官方没有为该区域下发 Loot amount 等级；完整生成规则查不到。**

---

## 3 cutoffsPct：量纲、与 heat 的关系、是否为 tier 阈值

### 3.1 已确定量纲：百分比

`heat.json` 的原始顶层 `unit` 字段（七图同一语义）为：

```text
stored map lat/lng; cell index = row * cols + col, rows from lat0 and columns from lng0; each layer is flat [cellIndex, value, ...] pairs of its non-empty cells; a value is the props (or loose sockets) in the cell; lootZones: the area loot amount as a percent of the map mean
```

关键原文是：

```text
lootZones: the area loot amount as a percent of the map mean
```

所以 `lootZones` 中每个 cell 的值是「该格区域战利品数量 / 全图均值 × 100」的百分比量纲。它不是倍率（例如 `1.2x`），而是以 100 为全图均值基准的百分数。

### 3.2 `cutoffsPct` 与 lootZones

`cutoffsPct` 与 `lootZones` 使用相同的百分比量纲，数值形态也吻合该指标：

```json
{
  "map":"dam-battleground",
  "cutoffsPct":[221.4,270.8,286.1]
}
```

```json
{
  "map":"dam-battleground",
  "unit":"... lootZones: the area loot amount as a percent of the map mean",
  "size":12.1,
  "lat0":157.3,
  "lng0":193.6,
  "rows":57,
  "cols":55
}
```

因此实施时可把 `cutoffsPct` 当作**该图 lootZones 百分比指标的三个官方分界候选值**来保存，不应把它当成像素、米、格数或倍率。

### 3.3 是否就是 tier 的三个分界阈值：静态证据不足，不能断言

从产品结构看，三个 cutoff 很可能对应四档 tier（低于第 1 个、两 cutoff 之间、两者之间、高于第 3 个），但静态样本的 zone 级 cells 均值不能直接复现所有 `tier`：

```text
dam-battleground cutoffs=[221.4,270.8,286.1]
Administration tier=1，所含 cells 的 lootZones 均值=144.182
Hydrodomes tier=4，所含 cells 的 lootZones 均值=270.840
PowerControl tier=4，所含 cells 的 lootZones 均值=197.420
```

原因可能包括区域分数不是简单 cells 算术均值、层/稀疏格处理不同、或 tier 使用了未公开的原始数据；当前没有生成算法可验证。因此准确结论是：

```text
cutoffsPct 与 lootZones 同量纲，且很可能是 tier 分档所用的官方阈值；
“确切对应 tier 分界”目前查不到，禁止在实现中自行由 cutoffsPct 重算 tier。
```

实现建议：读取 zone 自带 `tier`；`cutoffsPct` 仅作为 heat 图例/说明或后续验证数据，不覆盖官方 tier。

---

## 4 cells 格网换算

### 4.1 官方原始说明

每个 heat 文件都有 `unit` 原文：

```text
stored map lat/lng; cell index = row * cols + col, rows from lat0 and columns from lng0; each layer is flat [cellIndex, value, ...] pairs of its non-empty cells
```

以 `dam-battleground` 为例，原始参数：

```json
{
  "map":"dam-battleground",
  "size":12.1,
  "lat0":157.3,
  "lng0":193.6,
  "rows":57,
  "cols":55,
  "floors":null
}
```

七图参数实测：

```text
blue-gate        size=15.9 lat0=15.9  lng0=15.9  rows=52 cols=57 floors=["top","bottom"]
buried-city      size=6.7  lat0=314.9 lng0=321.6 rows=56 cols=54 floors=null
dam-battleground size=12.1 lat0=157.3 lng0=193.6 rows=57 cols=55 floors=null
pendola-pass     size=14.8 lat0=88.8  lng0=222   rows=56 cols=37 floors=null
riven-tides      size=16.3 lat0=130.4 lng0=65.2  rows=42 cols=56 floors=null
stella-montis    size=16.3 lat0=179.3 lng0=48.9  rows=40 cols=57 floors=["top","bottom"]
the-spaceport    size=10.8 lat0=194.4 lng0=172.8 rows=57 cols=56 floors=["top","bottom"]
```

### 4.2 格号 → row/col

```js
const row = Math.floor(cellIndex / cols);
const col = cellIndex % cols;
```

`dam-battleground/Administration` 原始 cells：

```text
[1075,1076,1129,1130,1131,1132,1185,1186,1187,1239,1240,1241,1242,
 1294,1295,1296,1297,1298,1351,1352,1353,1406]
```

例如 `cellIndex=1075`：

```text
row = floor(1075 / 55) = 19
col = 1075 % 55 = 30
```

### 4.3 row/col → 存储 lat/lng 矩形

`size` 的单位是与官方存储坐标相同的 lat/lng 归一化坐标单位；它不是像素、米或经纬度角度。对 `row,col`，该格的存储坐标边界为：

```js
latMin = lat0 + row * size;
latMax = lat0 + (row + 1) * size;
lngMin = lng0 + col * size;
lngMax = lng0 + (col + 1) * size;
```

格中心：

```js
latCenter = lat0 + (row + 0.5) * size;
lngCenter = lng0 + (col + 0.5) * size;
```

因此 `cellIndex=1075`（dam，`row=19,col=30`）的格子是：

```text
lat = 387.2 .. 399.3
lng = 556.6 .. 568.7
中心 = (lat 393.25, lng 562.65)
```

### 4.4 存储坐标 → 0~1024 归一化显示坐标

官方点位和我方 `markers.json` 的存储约定是：`lng` 为横轴，`lat` 为纵轴；图片显示坐标 y 向下，所以纵轴要翻转。

定义 0~1024 的归一化图片坐标：

```js
x1024 = lng;
y1024 = 1024 - lat;
```

所以该格在 0~1024 显示坐标中的矩形为：

```js
xMin = lng0 + col * size;
xMax = lng0 + (col + 1) * size;
yMin = 1024 - (lat0 + (row + 1) * size);
yMax = 1024 - (lat0 + row * size);
```

`dam/Administration/1075` 的 0~1024 矩形：

```text
x = 556.6 .. 568.7
y = 624.7 .. 636.8
中心 = (x 562.65, y 630.75)
```

### 4.5 0~1024 → 图片像素与现有 affine 的关系

若地图原始底图高度为 `imgH`，先用同一归一化因子：

```js
k = imgH / 1024;
xPixel0 = x1024 * k;
yPixel0 = y1024 * k;
```

然后按该图现有 `GLOBAL_AFFINE` 走 `applyGlobalAffineOnce` 的显示变换；不能为 zones 另造一套投影。

等价地，直接从存储 lat/lng 计算未仿射像素：

```js
xPixel0 = lng * imgH / 1024;
yPixel0 = imgH - lat * imgH / 1024;
```

注意：这是坐标换算，不代表 zones 有官方 polygon。当前 83 条 zone 的 `poly=0`，区域轮廓只能由 cells 格子拼出；不要把格子中心误当成完整区域边界。

---

## 5 chips：`richer` 与 `only`

### 5.1 官方原始文案

解包文件：

```text
E:\项目\ARC\asar-extracted\dist\desktop\desktop.js
```

英文原始语言表片段：

```text
chip.richer:"Richer during {event}"
chip.only:"Only during {event}"
chip.onlyIn:"Only during {events}"
chip.absentIn:"Not here during {events}"
```

中文原始语言表中同键为：

```text
chip.richer:"在{event}期间更丰富"
chip.only:"仅在{event}期间"
```

### 5.2 语义结论

- `kind:"richer"`：该区域在对应事件期间**战利品更丰富**；它仍是该区域的普通/基础战利品条件上叠加的事件增强，不应渲染成“只在事件出现”。
- `kind:"only"`：该区域的这类区域内容**仅在对应事件期间出现或有效**；不能把它解释为普通战利品只是数量增加。

七图合计实测：chips 28 个，其中 `richer=25`、`only=3`。例如：

```json
{
  "id":"dam-battleground/Administration",
  "chips":[{"kind":"richer","event":"electromagnetic-storm"}]
}
```

```json
{
  "id":"blue-gate/Checkpoint",
  "kind":"event-only",
  "chips":[{"kind":"only","event":"electromagnetic-storm"}]
}
```

`kind` 的产品显示语义已经由官方文案确认；事件期间具体增加哪些容器/植物、增加多少，zones 文件本身没有数量字段，查不到。

---

## 6 small 与 floor

### 6.1 `small`

原始 JSON 中 `small` 是布尔值，不是面积数值。样本：

```json
{"id":"dam-battleground/Administration","tier":1,"small":false,"floor":null}
```

```json
{"id":"buried-city/SpawnPointBuriedBuilding","tier":1,"small":true,"floor":null}
```

静态解包中没有找到可把 `small` 与具体 CSS、缩放等级、标签隐藏规则直接对应起来的函数；因此：

```text
small=true 应保留为“官方标记的小区域”元数据；
它是否控制标签、点击范围、字体或显示优先级，查不到。
```

不要用 cells 数量自行重算 `small`：例如 small 区域可能是 1~7 格，但 `small=false` 区域也可能只有 2~3 格。

### 6.2 `floor`

原始值实测包括 `top`、`bottom`、`null`。七图 heat 的 `floors`：

```text
blue-gate     ["top","bottom"]
stella-montis ["top","bottom"]
the-spaceport ["top","bottom"]
其余四图       null
```

重要反例：有多层 heat 的图中仍有 `floor:null` 的 zone，例如：

```json
{
  "id":"the-spaceport/GroundControl",
  "floor":null
}
```

因此 `floor:null` 的准确解释是“该 zone 没有被指定到 top/bottom 某一层”，而不是“该图一定是单层图”。

接入时：

```js
if (zone.floor === 'top')  // 只显示 top 层
if (zone.floor === 'bottom') // 只显示 bottom 层
if (zone.floor === null) // 不因楼层过滤；按官方 zone 数据保留
```

`floor` 是否还有其他 UI 行为（例如切换楼层时的特殊隐藏规则），从已取静态证据中查不到；当前只能确认它是区域楼层标签。

---

## 7 给负责人实施的硬结论

1. **tier 直接用 zone 自带值**，不要依据 `cutoffsPct` 在客户端重算。
2. **cutoffsPct 可作为 heat 百分比图例**；三个值与 `lootZones` 同量纲，但其是否严格就是 tier 分界，查不到。
3. cells 按 `row=floor(i/cols)`、`col=i%cols`；坐标边界按 `lat0/lng0 + row/col*size`；显示坐标 `x=lng`、`y=1024-lat`。
4. 图像像素继续走现有 `k=imgH/1024` 与图级 affine；zones 不改既有底图与点位坐标。
5. `richer` 显示“事件期间更丰富”，`only` 显示“仅在事件期间”；不要混为同一种事件标记。
6. `small` 保留元数据，具体 UI 行为查不到；`floor:null` 不是单层图证明。
7. 没有 polygon/outline 时，区域边界只能由 cells 格子拼接；不要伪造平滑轮廓。

---

## 8 证据清单（命令 + 关键输出）

### 8.1 七图 zones / heat 元数据

```powershell
node E:\项目\ARC\_ev\tier_check.js > E:\项目\ARC\_ev\tier_check.out.txt
```

关键输出：

```text
blue-gate cutoffs=[116.9,131.7,142] zones=10
buried-city cutoffs=[118.7,125.4,137.5] zones=23
dam-battleground cutoffs=[221.4,270.8,286.1] zones=9
pendola-pass cutoffs=[107.9,118,173.5] zones=10
riven-tides cutoffs=[122,143.6,172.9] zones=7
stella-montis cutoffs=[116.7,122.3,131.1] zones=11
the-spaceport cutoffs=[239.2,260.8,282.1] zones=13
```

### 8.2 cells 与 heat 值交叉

```powershell
node E:\项目\ARC\_ev\tier_check.js > E:\项目\ARC\_ev\tier_check.out.txt
```

关键输出：

```text
dam-battleground cut=221.4/270.8/286.1
Administration tier=1 cells=22 mean=144.182
Hydrodomes tier=4 cells=50 mean=270.840
PowerControl tier=4 cells=69 mean=197.420
```

这组输出证明不能仅凭“区域 cells 算术均值”重建全部 tier。

### 8.3 原始 JSON 片段

```powershell
node E:\项目\ARC\_ev\z10.js
node E:\项目\ARC\_ev\z8.js
```

关键字段：

```text
zones 顶层: map,cutoffsPct,zones
zones[0]: id,name,kind,tier,small,floor,chips,cells,containers,plants
heat.unit: stored map lat/lng; cell index = row * cols + col, ... lootZones: the area loot amount as a percent of the map mean
```

### 8.4 解包 JS 文案证据

```powershell
# 只读打印 desktop.js 中 chip 文案附近的原始内容
$path='E:\项目\ARC\asar-extracted\dist\desktop\desktop.js'
# 搜索关键词：zone.amount / chip.richer / chip.only
```

关键原始输出：

```text
zone.amount:"Loot amount: {tier}"
chip.richer:"Richer during {event}"
chip.only:"Only during {event}"
chip.onlyIn:"Only during {events}"
chip.absentIn:"Not here during {events}"
```

### 8.5 查不到清单

- tier 1~4 的内部生成公式与精确分界算法：**查不到**。
- `tier:null` 的完整生成规则：**查不到**。
- `cutoffsPct` 是否严格对应 tier 的三个分界：**查不到**；只能确认与 `lootZones` 同为百分比量纲。
- `chips` 事件期间实际增加/限定的具体物品数量：**查不到**。
- `small` 控制的具体 CSS/缩放/标签行为：**查不到**。
- `floor:null` 是否有额外的官方 UI 特殊规则：**查不到**。
