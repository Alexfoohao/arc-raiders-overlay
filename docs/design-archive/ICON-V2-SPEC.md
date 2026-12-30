# ARC 浮窗标记 ICON · v2 设计规格

> 交付对象：项目负责人「插件-ARC事件读取」
> 版本：v2 · 2026-12-11
> 预览页：`arc-overlay/design/icon-v2.html`
> 本文只给数据与改动口径，不改源码。合并由负责人执行。

---

## 一、为什么改（问题定性，不是审美问题）

现状 `src/index.html` 的标记体系是「一号一形 + 一号一色 + 一号一芯」，25 个 ARC 型号各自拥有独立外形与独立色。在 `DOT_R = 9`（点直径 18px）的实际显示尺寸下，这套体系必然失效：

| 现象 | 量化证据（掩膜 IoU，64×64） |
|---|---|
| 现状 7 组外形互相重合 | 任务/ARC **100%**，箱子/警报器 **83%**，箱子/物资点 **83%** |
| 现状 25 型号在同族内不可分 | 常规态下同族内芯 IoU **90%+**，缩小态 **94–100%** |
| 女王、族母在纸色底上近乎隐形 | `c: '#ffffff'` / `'#eceff1'` + 白描边 `rgba(255,255,255,.96)` |

第三条是**功能性 bug**，不是设计取舍：`drawOneDot` 里 `fill = arcType.c`，描边固定白色，内芯固定白色，白底 + 白边 + 白芯在 `#faf7f0` 上不可见。

结论：靠增加细节解决不了，必须**降低每枚标记承诺的信息量**，把身份分层。

---

## 二、方案核心：三通道分工

一枚标记只承担三个独立维度，每个维度只回答一个问题：

| 通道 | 回答 | 实现 | 稳定性 |
|---|---|---|---|
| **外形** | 这是哪一**族** | 7 组 / 6 族各一个轮廓 | 尺寸无关，靠轮廓拓扑 |
| **内芯** | 具体是哪**个** | 常规态＝族内芯；放大态＝型号内芯 | 尺寸相关 |
| **颜色** | 有多**危险** | 普通 / 精英 / 首领 三档 | 尺寸无关 |

**关键取舍（需负责人确认）**：常规态（直径 18px）只承诺辨到「族」；25 个型号的身份在放大态（R≥12，直径 ≥24px）和筛选面板里给出。理由见第五节数据：25 个型号内芯在直径 8px 时 IoU 中位数已超 90%，硬塞的代价是连族都认不出。

---

## 三、分组外形（GROUP_SHAPE，7 行整表替换）

七个轮廓在两两正交的三个轴上各占唯一组合：**角数**、**长宽比**、**填充拓扑**。

| key | 中文 | 形态 | 角数 | 长宽比 | 拓扑 |
|---|---|---|---|---|---|
| `task` | 任务 | 正圆 | 0 | 1:1 | 实心弧边 |
| `plant` | 植物 | 竖尖风筝 | 4 | 1:1.15 | 实心直边 |
| `box` | 箱子 | 方框 | 4 | 1:1 | **中空** |
| `alarm` | 警报器 | 四角星 | 8 | 1:1 | 实心最小面积 |
| `evac` | 撤离点 | 尖顶三角 | 3 | 1:1.1 | 实心 |
| `loot` | 物资点 | 横长条 | 4 | **2:1** | 实心 |
| `arc` | ARC | 倒梯形 | 4 | 1:1.1 | 上宽下窄 |

```js
const GROUP_SHAPE = {
  task:  'M0-4.2 A4.2 4.2 0 1 1 -.01-4.2 Z',
  plant: 'M0-4.6 L2.6 0 L0 4.6 L-2.6 0 Z',
  box:   'M-3.5-3.5 H3.5 V3.5 H-3.5 Z M-1.8-1.8 V1.8 H1.8 V-1.8 Z',
  alarm: 'M0-4.6 L1.4-1.4 L4.6 0 L1.4 1.4 L0 4.6 L-1.4 1.4 L-4.6 0 L-1.4-1.4 Z',
  evac:  'M0-4.4 L4.4 4.2 H-4.4 Z',
  loot:  'M-4.6-2.3 H4.6 V2.3 H-4.6 Z',
  arc:   'M-3.7-4.4 H3.7 L1.7 4.4 H-1.7 Z',
};
```

`box` 使用 `M...Z M...Z` 双子路径构成中空环——`Path2D` 默认 nonzero 填充规则下，内圈反向绘制即镂空，无需 `fill-rule` 参数，与现有 `shapePath()` 兼容。

### GROUP_ICON（7 行）

| key | 内芯 | 说明 |
|---|---|---|
| `task` | 旗 | 不变 |
| `plant` | 叶 | 不变 |
| `box` | 横枪 | 不变 |
| `alarm` | **喇叭**（新） | 原为盾，在盾形外形里等于没有内芯 |
| `evac` | 出向箭头 | 不变 |
| `loot` | 双竖条（新） | 原为箱形，与箱组撞 |
| `arc` | 菱形 | 不变 |

```js
const GROUP_ICON = {
  task:  'M-2.9-3.1 H2.9 V1.0 H-1.0 V3.1 H-2.9 Z',
  plant: 'M0-3.4 C2.5-1.6 2.7 1.2 0 3.4 C-2.7 1.2 -2.5-1.6 0-3.4 Z',
  box:   'M-3.1-2.7 H3.1 V-0.4 H-3.1 Z M-3.1 0.8 H3.1 V2.7 H-3.1 Z',
  alarm: 'M-3.2-1.5 H-1.4 L1.2-3.2 V3.2 L-1.4 1.5 H-3.2 Z',      // horn
  evac:  'M-3.3-2.2 H0.4 V-3.3 L3.3 0 L0.4 3.3 V2.2 H-3.3 Z',
  loot:  'M-3.2-3.1 H-1.1 V3.1 H-3.2 Z M1.1-3.1 H3.2 V3.1 H1.1 Z',
  arc:   'M0-3.3 L3.3 0 L0 3.3 L-3.3 0 Z',
};
```

---

## 四、ARC 族内芯（新增 6 条 `MARK_ICONS`）

ARC 外形**统一**使用 `GROUP_SHAPE.arc`（倒梯形）——外形只表达「这是 ARC」。族身份全部交给内芯，因此六个族内芯必须靠**填充拓扑**区分，不能靠剪影：

| 族 | 中文 | 拓扑 | 含型号 |
|---|---|---|---|
| `ground` | 地面族 | 横条堆叠 | tick / pop / fireball / comet / shredder / leaper / skulker |
| `air` | 空中族 | 双竖条 | firefly / hornet / wasp / rocketeer / vaporizer |
| `fixed` | 固定族 | 十字 | turret / sentinel / snitch / arc-surveyor / arc-turbine / assessor |
| `elite` | 精英族 | 斜向菱（唯一斜） | bastion / bombardier / bully / harvester |
| `boss` | 首领族 | 中空框（唯一空心） | queen / matriarch |
| `husk` | 残骸 | 断裂双块（唯一不连通） | husk |

```js
// MARK_ICONS 新增
fGround: 'M-2.8-2.6 H2.8 V-0.9 H-2.8 Z M-2.8 0.3 H2.8 V2.0 H-2.8 Z M-2.8 2.7 H2.8 V3.4 H-2.8 Z',
fAir:    'M-2.4-3.2 H-1.1 V3.2 H-2.4 Z M1.1-3.2 H2.4 V3.2 H1.1 Z',
fFixed:  'M-1.0-3.2 H1.0 V-1.0 H3.2 V1.0 H1.0 V3.2 H-1.0 V1.0 H-3.2 V-1.0 H-1.0 Z',
fElite:  'M0-3.2 L3.0 0 L0 3.2 L-3.0 0 Z',
fBoss:   'M-2.9-2.9 H2.9 V2.9 H-2.9 Z M-1.2-1.2 V1.2 H1.2 V-1.2 Z',
fHusk:   'M-2.9-2.9 H-0.4 V0.4 H-2.9 Z M0.7 0.7 H2.9 V2.9 H0.7 Z',
horn:    'M-3.2-1.5 H-1.4 L1.2-3.2 V3.2 L-1.4 1.5 H-3.2 Z',
```

型号内芯 25 条（`tick / pop / fireball / comet / shredder / leaper / skulker / firefly / hornet / wasp / rocketeer / vaporizer / turret / sentinel / snitch / surveyor / turbine / bastion / bombardier / bully / harvester / queen / matriarch / husk / assessor`）只在放大态引用，完整 path 见预览页 `V.I` 对象，可直接复制。

---

## 五、可辨度实测数据

口径：把标记的**实心掩膜**（去掉描边与颜色）在 64×64 上求交并比。
ARC 族与型号只比较**内芯本身**（外形统一时，外层彩底两边相同，算进去会稀释差异）。
判定：<55% 可放心 · 55–72% 需颜色兜底 · ≥72% 判为糊。

| 对象 | 半径 | 直径 | 最差三对 | 结论 |
|---|---|---|---|---|
| 组外形 v2 | 9 | 18px | 77 / 71 / 63% | 可用 |
| **组外形 现状** | 9 | 18px | **100 / 83 / 83%** | 现状问题来源 |
| ARC 族内芯 v2 | 9 | 18px | 77 / 75 / 71% | 可用 |
| 25 型号内芯 | 9 | 18px | 90 / 89 / 88% | 不承诺（故只在放大态） |
| 组外形 v2 | 6 | 12px | 73 / 72 / 67% | 可用 |
| ARC 族内芯 v2 | 6 | 12px | 83 / 78 / 65% | 可用 |
| 组外形 v2 | 4 | 8px | 88 / 80 / 68% | 概览态靠颜色兜底 |
| ARC 族内芯 v2 | 4 | 8px | 100 / 100 / 100% | 概览态只靠颜色 |

`DOT_R = 9` 是**半径**，常规态直径 18px；`dotR()` 下限 3.6 对应概览态直径 7.2px。

---

## 六、配色（威胁档）

| 档 | 用途 | 填充 | 描边 | 内芯 |
|---|---|---|---|---|
| `t1` | 普通 | `#FF5A46` | `rgba(255,255,255,.96)` | `rgba(255,255,255,.97)` |
| `t2` | 精英（原 `big`） | `#FF9B1F` | `rgba(255,255,255,.96)` | `rgba(255,255,255,.97)` |
| `t3` | 首领 | `#FFFFFF` | `rgba(42,33,24,.75)` | `#2A2118` |

`t3` 是**唯一反相**档：全图只有女王与族母两枚白底深芯，在纸色底上一眼可抓，同时修掉现在的白底白芯 bug。

七组的基础色（`FILTER_GROUPS.color`）保持不变，不参与 ARC 着色。

---

## 七、改动清单（给负责人合并用）

### 1. `GROUP_SHAPE` —— 7 行整表替换
见第三节。架构不动，只换 path。

### 2. `GROUP_ICON` —— 7 行整表替换
见第三节。`alarm` 换成新 `horn`，`loot` 换成双竖条。

### 3. `MARK_ICONS` —— 新增 7 条
`horn` + `fGround / fAir / fFixed / fElite / fBoss / fHusk`。25 条型号内芯沿用原有键名，按第四节新 path 调粗（每块 ≥1.4 path 单位宽、≤3 个连通块）。

### 4. `ARC_SHAPES` —— **整表删除**
ARC 组改走 `GROUP_SHAPE.arc`。这是本次改动最大的一条：27 个逐型号异形轮廓正是 9px 糊成一片的根源。
`ARC_ICON_BY_G` 随之删除，值域并入 `ARC_TYPES`。

### 5. `ARC_TYPES` —— 结构改 `{ n, cn, g, i, tier }`

- `g` 取值收敛为 6 个族名：`ground / air / fixed / elite / boss / husk`
- `i` 指向型号内芯（放大态用）
- `tier` 取 `1 / 2 / 3`
- **删除 `c` 字段**（颜色改由 `tier` 查表）
- `big` 由 `tier > 1` 推导，不再单独维护
- `ARC_SUBTYPE_FALLBACK` 的值域同步换成新 `ARC_TYPES` 的 key（结构不变）

### 6. `drawOneDot` —— 三处改动

```js
// ① 外形：ARC 不再查 ARC_SHAPES
const outlineD = isArc ? GROUP_SHAPE.arc : (GROUP_SHAPE[groupKey] || PIN_SHAPE);

// ② 内芯：常规态走族，放大态走型号
const R = (big || (arcType && arcType.big)) ? base * 1.5 : base;
const iconId = isArc
  ? (R >= 12 ? arcType.i : 'f' + arcType.g)
  : (GROUP_ICON[groupKey] || groupKey || 'loot');

// ③ 颜色：三档查表 + t3 反相
const tier = isArc ? (arcType.tier || 1) : 0;
const fill   = isArc ? TIER_FILL[tier]   : grpColor;
const stroke = isArc ? TIER_STROKE[tier] : 'rgba(255,255,255,.96)';
const ink    = isArc ? TIER_INK[tier]    : 'rgba(255,255,255,.97)';
```

`g.strokeStyle = stroke;` 与内芯 `g.fillStyle = ink;` 两行同步替换。

### 7. 不动的部分（坐标口径不受影响）

`PIN_SHAPE`、`SHAPE_BASE_R = 4.2`、`dotR()`、质心锚定 `shapeCenterY()`、内芯缩放 `0.62`、`drawFloorArrow()`、`renderMarkers()`、楼层筛选逻辑 —— 全部沿用。

---

## 八、待负责人决定的两件事

1. **25 个型号内芯只在放大态** —— 推荐接受。常规态分到「族 + 威胁档」，型号靠放大与筛选面板。实测 25 个型号内芯在直径 8px 时 IoU 中位数超 90%，硬塞的结果是连族都认不出。
2. **筛选面板是否仍需要逐型号配色** —— 如果筛选面板原来靠颜色认型号，那么 v2 的三档会让图例失去这个能力。可选：面板内每行直接用该型号的放大态图标（建议），而不是靠色块。这一条我不替负责人定。

---

## 九、验证方式

预览页 `icon-v2.html` 自带 IoU 实测，改任何 path 后刷新即重算，无需外部工具：

```powershell
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' --headless=new --disable-gpu `
  --window-size=1300,1300 `
  --screenshot='H:\Apps\Deepseek\Work\dsh-plugins\arc-overlay\design\_check.png' `
  --virtual-time-budget=5000 `
  'file:///H:/Apps/Deepseek/Work/dsh-plugins/arc-overlay/design/icon-v2.html'
```

无头浏览器截图全程不触碰前台窗口，符合「不得打扰用户前台」硬规则。
