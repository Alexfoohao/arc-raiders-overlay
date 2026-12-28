'use strict';

const { app, BrowserWindow, ipcMain, globalShortcut, screen, Tray, Menu, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fullscreen = require('./fullscreen');

// 调试 / 自测通道（__debug-* IPC）只在开发态（electron .）注册。
// 打包版（app.isPackaged === true）一律不注册，正式包不暴露「任意路径写文件 / 截图 / 改尺寸」这类测试能力。
const DEV_HOOKS = !app.isPackaged;

// preload 在 contextIsolation 下拿不到 app.isPackaged，由它同步问主进程一次「现在是不是开发态」。
ipcMain.on('arc-dev-hooks', (e) => { e.returnValue = DEV_HOOKS; });

// 仅开发态注册的调试通道；打包版调用这些频道会得到 "No handler registered"。
const devHandle = (channel, fn) => { if (DEV_HOOKS) ipcMain.handle(channel, fn); };

// 打包后无控制台，把关键阶段写进 userData/boot.log 便于排查
try {
  const bp = path.join(app.getPath('userData'), 'boot.log');
  // 只追加不轮转的话，日志会一直长下去，用户用几个月再出问题，
  // 打开就是一个几 MB 的文件，真正要看的那次启动反而埋在最后。
  // 超过 1 MB 就滚成 boot.log.1（只留一份上一轮），本次从空文件重新记。
  try {
    if (fs.statSync(bp).size > 1024 * 1024) {
      try { fs.unlinkSync(bp + '.1'); } catch {}   // Windows 上 rename 不会覆盖已存在的目标
      fs.renameSync(bp, bp + '.1');
    }
  } catch { /* 首次运行没有旧文件 */ }
  fs.writeFileSync(bp, '[' + new Date().toISOString() + '] main.js entered packaged=' + app.isPackaged + '\n');
  const log = (m) => { try { fs.appendFileSync(bp, '[' + new Date().toISOString() + '] ' + m + '\n'); } catch {} };
  global.__boot = log;
  process.on('uncaughtException', (e) => log('UNCAUGHT ' + (e && e.stack || e)));
  process.on('unhandledRejection', (e) => log('REJECT ' + (e && e.stack || e)));
  log('electron ' + process.versions.electron + ' node ' + process.versions.node);
} catch (e) { /* ignore */ }

// ---------- 配置 ----------
const DEFAULTS = {
  region: 'asia',
  lang: 'auto',          // auto | zh | en
  theme: 'light',        // light | dark（UI 规范 v1.2 双主题；默认浅色）
  calibMin: 0,
  source: 'global',      // global（国际服）| cn（国服）
  x: null,
  y: null,
  width: 900,
  height: 510,
  opacity: 1,
  pinned: true,
  clickThrough: false,
  autoLaunch: false,     // 开机自启
  autoCheckUpdate: true, // 启动时静默检查更新
  hideOnBlur: true,      // 点窗口外收起
  wakeMode: 'mid',       // 唤起方式三选一：mid（空格+中键）| hot（默认 Alt+Q）| custom（自定义键）
  hotkey: 'Alt+Q',       // hot 模式用的键
  customHotkey: '',      // custom 模式用的键，空表示还没设
  fullscreenAssist: true,// 自动把游戏切成无边框全屏（独占全屏下浮窗盖不住、钩子也失效）
  middleSpace: true,     // 兼容旧配置的遗留字段，读取时折算进 wakeMode
  onboarded: false       // 是否看过首次引导
};

// 国际服：每个服区各有独立排期，接口必须带 ?region= 才给该服的真数据。
// 五个服区不共用一份数据，也不靠时区偏移推算——实测同一 UTC 小时
// 各服的事件类型与地图完全不同（europe 是繁茂花丛/寒潮，east-asia 是飓风/鸟城）。
//
// offsetHours 恒为 0，只为兼容旧配置字段存在，不参与任何计算。
//
// 2026-12-16 附注：arctracker 的排期扫描（/api/map-events/timeline，timeline/v1）
// 只对 europe 写出 regionStarts；扫描过期时（实测 scanGeneratedAt 2026-12-15T12:01Z，
// 已过期 26 小时）返回 {"error":"timeline_unavailable","reason":"expired"}，
// 其余四区的 ?region= 也返回 fullRotation 24 档全 "None" + scheduleAvailable:false。
// 站点自己的 map-events 页面此时同样显示 "Event schedule unavailable"。
// 这种情况**必须如实显示「本站暂未提供排期」**，不许拿欧洲那份平移过去冒充，
// 那是用户 2026-12-10 明令禁止的做法（「不能拿一份欧洲数据加时差伪装」）。
const REGIONS = {
  asia: { label: '东亚',   labelEn: 'East Asia',     offsetHours: 0, code: 'ASIA', api: 'east-asia' },
  na:   { label: '北美',   labelEn: 'North America', offsetHours: 0, code: 'NA',   api: 'north-america' },
  eu:   { label: '欧洲',   labelEn: 'Europe',        offsetHours: 0, code: 'EU',   api: 'europe' },
  br:   { label: '巴西',   labelEn: 'Brazil',        offsetHours: 0, code: 'BR',   api: 'brazil' },
  oc:   { label: '大洋洲', labelEn: 'Oceania',       offsetHours: 0, code: 'OC',   api: 'oceania' }
};

// 服区 key → 接口 region 参数（顺序即卡片顺序）
const INT_REGION_KEYS = ['asia', 'na', 'eu', 'br', 'oc'];

// 国服二测：腾讯独立运营，单一服务器 + thresholds 由接口直接给出分区
const CN_REGION = { cn: { label: '国服二测', labelEn: 'China Beta', offsetHours: 0, code: 'CN' } };

// 「我的服区」可选范围 = 5 个国际服 + 国服
const ALL_REGIONS = { ...REGIONS, ...CN_REGION };

const API_INTL = 'https://arctracker.io/api/map-events';
const API_CN   = 'https://arc-api.qq.com/arc-web-mp-server/mp/api/wiki/getMapEventList';
const REFRESH_MS = 60 * 1000;

// 国服接口里不对外展示的地图（训练 / 死斗 / 占位地图）
const CN_EXCLUDE_MAP_IDS = ['PracticeRange', 'Deathmatch', 'NewDeathmatch'];
const CN_MAP_ID_ALIAS = { UnknownDestination: 'MountainCompound' };
const CN_PLACEHOLDER_NAMES = [
  'Redirection Placeholder Name',
  'Frigate (Placeholder)',
  '<MISSING STRING TABLE ENTRY>'
];

// 国际服事件 → 官方简中
const EVENT_CN = {
  // 官方 28 类（arctracker.io/api/map-events 的 eventTypes，2026-12-13 实测）
  'ARC Frigate': 'ARC“护卫者”',
  'Beachcombing': '海滩拾荒',
  'Bird City': '鸟城',
  'Ceasefire': '停火',
  'Close Scrutiny': '严密排查',
  'Cold Snap': '寒潮',
  'Derecho': '律法区',
  'Electromagnetic Storm': '电磁风暴',
  'Harvester': '收割者',
  'Hidden Bunker': '隐藏地堡',
  'High Winds': '强风',
  'Hurricane': '飓风',
  'Husk Graveyard': '机壳墓地',
  'Launch Tower Loot': '发射塔上的战利品',
  'Locked Gate': '上锁的大门',
  'Lost in Transit': '运输失联',
  'Lush Blooms': '繁茂花丛',
  'Matriarch': '族母',
  'Night Raid': '夜间奇袭',
  'None': '无',
  'Prospecting Probes': '四处窥探的探测器',
  'Redirection': '航向重定向',
  'Sandcombing': '沙滩拾荒点',
  'Sifting for Trinkets': '筛选饰品',
  'Snowblind': '雪盲',
  'Special Delivery': '特别配送',
  'Uncovered Caches': '暴露的奇袭者箱',
  'Windswept': '狂风区',
  // 旧名别名
  'Beach Scavenging': '海滩拾荒',
  'Scattered Probes': '四处窥探的探测器',
  // 国服专属（国际服接口无，国服事件名会出现）
  'Cache Them All': '一网打尽',
  'Data Retrieval': '数据猎取',
  'Harvest Season': '收获季',
  'Huskus Pocus': '机壳戏法',
  'Landing Probes': '探测器着陆',
  'Secured Grounds': '安保协议',
  'Wind Storm': '风暴',
};

// 国际服地图 → 官方简中
const MAP_CN = {
  'Blue Gate': '蓝门',
  'Buried City': '掩埋废城',
  'Dam': '大坝战场',
  'Pendola Pass': '彭多拉山口',
  'Riven Tides': '裂潮镇',
  'Spaceport': '太空港',
  'Stella Montis': '星辰山',
  // arctracker 用 mapId 形式，而且 pendola-pass 它自己没做中文翻译（直接给英文名），
  // 所以这里按 id 再补一份，取值时优先接口给的中文，英文就落到这张表。
  'dam-battleground': '大坝战场',
  'the-spaceport': '太空港',
  'buried-city': '掩埋废城',
  'blue-gate': '蓝门',
  'stella-montis': '星辰山',
  'riven-tides': '裂潮镇',
  'pendola-pass': '彭多拉山口'
};

// 事件 → 线条图标形态（两边共用同一套，保证风格一致）
const EVENT_GLYPH = {
  // 官方 28 类
  'ARC Frigate': 'frigate',
  'Beachcombing': 'beach',
  'Bird City': 'bird',
  'Ceasefire': 'ceasefire',
  'Close Scrutiny': 'scrutiny',
  'Cold Snap': 'cold',
  'Derecho': 'derecho',
  'Electromagnetic Storm': 'storm',
  'Harvester': 'harvester',
  'Hidden Bunker': 'bunker',
  'High Winds': 'highwind',
  'Hurricane': 'wind',
  'Husk Graveyard': 'husk',
  'Launch Tower Loot': 'tower',
  'Locked Gate': 'lock',
  'Lost in Transit': 'losttransit',
  'Lush Blooms': 'bloom',
  'Matriarch': 'matriarch',
  'Night Raid': 'night',
  'None': 'none',
  'Prospecting Probes': 'probe',
  'Redirection': 'redirect',
  'Sandcombing': 'sandcomb',
  'Sifting for Trinkets': 'sifting',
  'Snowblind': 'snowblind',
  'Special Delivery': 'delivery',
  'Uncovered Caches': 'cache',
  'Windswept': 'windswept',
  // 旧名别名
  'Beach Scavenging': 'beach',
  'Scattered Probes': 'probe',
  // 国服专属
  'Cache Them All': 'cache',
  'Data Retrieval': 'data',
  'Harvest Season': 'harvest',
  'Huskus Pocus': 'husk',
  'Landing Probes': 'probe',
  'Secured Grounds': 'shield',
  'Wind Storm': 'wind',
};

function glyphOf(nameEn) {
  const s = String(nameEn || '').trim();
  if (EVENT_GLYPH[s]) return EVENT_GLYPH[s];
  // arctracker 的事件键是 kebab-case（cold-snap），旧表用 Title Case（Cold Snap）
  const title = s.split(/[-_]/).filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  return EVENT_GLYPH[title] || 'dot';
}

let win = null;
let tray = null;
// 渲染进程崩溃时间戳（只用最近一分钟的），见 createWindow 里的 render-process-gone
let renderCrashes = [];
let lastRenderCrashAt = 0;
let config = { ...DEFAULTS };
let configPath = null;

// 两个数据源各自缓存
const cache = {
  global: { at: 0, events: [], maps: {}, error: null, byRegion: {}, regionErrors: {} },
  cn:     { at: 0, events: [], maps: {}, error: null }
};

function loadConfig() {
  configPath = path.join(app.getPath('userData'), 'config.json');
  try {
    config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configPath, 'utf8')) };
  } catch {
    config = { ...DEFAULTS };
  }
  if (!ALL_REGIONS[config.region]) config.region = DEFAULTS.region;
  if (config.source !== 'global' && config.source !== 'cn') config.source = DEFAULTS.source;

  // 旧默认键迁移：Alt+Shift+X 与 Windows 输入法切换组合冲突，一次性换掉
  const HOTKEY_MIGRATE = {
    'Alt+Shift+A': 'Alt+Q',
    'Control+Alt+A': 'Control+Alt+Q'
  };
  if (HOTKEY_MIGRATE[config.hotkey]) {
    config.hotkey = HOTKEY_MIGRATE[config.hotkey];
    saveConfig();
  }

  // 1.5.0 起「唤起方式」从布尔 middleSpace 升级成三态 wakeMode。
  // 老配置没有 wakeMode，就按 middleSpace 折算：真→mid，假→hot。折算完把遗留字段删掉。
  if (config.wakeMode !== 'mid' && config.wakeMode !== 'hot' && config.wakeMode !== 'custom') {
    config.wakeMode = config.middleSpace === false ? 'hot' : 'mid';
    saveConfig();
  }
  if ('middleSpace' in config) {
    delete config.middleSpace;
    saveConfig();
  }
  if (typeof config.customHotkey !== 'string') config.customHotkey = '';
  if (config.theme !== 'light' && config.theme !== 'dark') config.theme = DEFAULTS.theme;
}

function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  } catch (e) {
    console.error('saveConfig failed', e.message);
  }
}

// ---------- 数据：国际服（arctracker.io，与地图底图/点位同源） ----------
// 1.42.0 起五个服区各有独立排期：接口必须带 ?region= 才返回该服的真排期。
// 以前是「只取欧洲一份 + 按 offsetHours 推算出五份」，那是错的：
// 同一 UTC 小时各服内容完全不同（europe 繁茂花丛/寒潮，east-asia 飓风/鸟城），
// 偏移只能挪时间，挪不出内容，五个卡里三个就会空掉。
// 所以现在每个服区单独请求，事件带 region 标记，前端按标记分卡。

const zhOf = (loc, fallback) => (loc && loc['zh-CN']) || fallback || '';

// 事件起始时间：优先用接口的绝对毫秒 startsAt；
// 老格式（europe 那份）只有 hour，按「当前 UTC 整点 + (hour - 当前UTC小时) 小时」换回绝对时间，
// 跨天补 24。必须给毫秒数字——前端拿它做数值比较，给 ISO 字符串会当场变 NaN。
function eventStartMs(e, json) {
  const raw = Number(e && e.startsAt);
  if (Number.isFinite(raw) && raw > 1000000000000) return raw;
  const hour = Number(e && e.hour);
  const nowHour = new Date().getUTCHours();
  let dh = (Number.isFinite(hour) ? hour : 0) - nowHour;
  if (dh < 0) dh += 24;
  const base = Math.floor(Date.now() / 3600000) * 3600000;
  return base + dh * 3600000;
}

function toGlobalEvent(e, json, regionKey) {
  const st = eventStartMs(e, json);
  const key = e.eventType || '';
  const mapZh = zhOf(e.mapLocalizations, '');
  // 接口对个别图没给中文（pendola-pass 直接是英文名），纯英文就当没翻译
  const mapIsEnglish = !mapZh || /^[A-Za-z0-9\s'’.\-]+$/.test(mapZh);
  const mapName = mapIsEnglish
    ? (MAP_CN[e.mapId] || MAP_CN[e.mapName] || mapZh || e.mapName || '')
    : mapZh;
  return {
    name: zhOf(e.eventLocalizations, EVENT_CN[key] || key),
    nameEn: key,
    map: mapName,
    mapId: e.mapId || '',
    icon: e.iconPath || '',
    glyph: glyphOf(key),
    startTime: st,
    endTime: st + 3600000,
    category: e.eventCategory || '',
    region: regionKey
  };
}

// 把接口的 eventTypes（28 类事件的 displayName / 图标 / 分类 / 多语言名）
// 建一张「displayName → 定义」的反查表。
// fullRotation 里给的是 displayName（"Harvester"），而 eventTypes 的键是 id（"harvester"），
// 名字本身不带 id，只能靠 displayName / names 反查，不能拿 displayName 当 id 用。
function buildEventTypeIndex(eventTypes) {
  const byName = {};
  const src = eventTypes && typeof eventTypes === 'object' ? eventTypes : {};
  for (const id of Object.keys(src)) {
    const d = src[id];
    if (!d) continue;
    const rec = {
      id,
      displayName: d.displayName || '',
      icon: d.icon || '',
      category: d.category || '',
      localizations: d.localizations || {}
    };
    if (rec.displayName) byName[rec.displayName] = rec;
    const names = Array.isArray(d.names) ? d.names : [];
    for (const nm of names) if (nm) byName[nm] = rec;
  }
  return byName;
}

// 从 fullRotation 展开出「整张 24 小时轮换表」的事件数组。
//
// 为什么必须补这一步：接口的 currentEvents / upcomingEvents 只覆盖**7 个整点**
//（2026-12-16 实测 europe：current=5 条 hour=3，upcoming=29 条 hour=4~9），
// 但 fullRotation 给的是完整 24 小时、120 个非空事件。前端「全天事件」的
// 后续期阶梯是按事件集合里出现过的 startTime 建的，只有 7 小时就永远只能
// 排出三四档，用户看到的就是「事件板块没有更新完整」。
//
// hour 是「该服区当天的 UTC 整点序号」（0~23），必须换算成绝对毫秒：
// 以接口返回时的 UTC 当天 0 点为基准加 hour 小时；已经过去的小时顺延一天，
// 否则「今天早些时候」的事件会被排到当前轮次之前，把 live/next 判错。
function eventsFromRotation(json, regionKey, offsetHours) {
  const rot = Array.isArray(json && json.fullRotation) ? json.fullRotation : [];
  if (!rot.length) return [];
  const byName = buildEventTypeIndex(json && json.eventTypes);
  const shift = Number(offsetHours) || 0;

  // 基准：UTC 当天 0 点（整点对齐，和 eventStartMs 的 base 同一口径）
  const now = Date.now();
  const dayStart = Math.floor(now / 86400000) * 86400000;
  const nowHour = Math.floor((now - dayStart) / 3600000);

  const out = [];
  for (const slot of rot) {
    const hour = Number(slot && slot.hour);
    if (!Number.isFinite(hour) || hour < 0 || hour > 23) continue;
    let start = dayStart + hour * 3600000;
    // 轮换表是「循环表」，不是「今天的日记」：早于当前小时的一律算明天，
    // 这样整张表的 24 档都落在「现在和未来」，阶梯能一直排到明天同一时刻。
    if (hour < nowHour) start += 86400000;
    // offsetHours：本服区相对欧洲基准的轮换平移（见 REGIONS 注释）。
    // 只平移起始时刻，不改事件内容——同一 UTC 时刻各区看到的是同一套轮换。
    if (shift) start += shift * 3600000;
    const maps = (slot && slot.maps) || {};
    for (const mapId of Object.keys(maps)) {
      const cell = maps[mapId] || {};
      for (const kind of ['minor', 'major']) {
        const name = cell[kind];
        if (!name || name === 'None') continue;
        const def = byName[name] || null;
        // 同一张图同一小时 major/minor 各一条，名字不同就是两场，不能去重成一场
        out.push({
          name: zhOf(def && def.localizations, EVENT_CN[name] || name),
          nameEn: name,
          map: MAP_CN[mapId] || mapId,
          mapId,
          icon: (def && def.icon) || '',
          glyph: glyphOf((def && def.id) || name),
          startTime: start,
          endTime: start + 3600000,
          category: (def && def.category) || kind,
          region: regionKey,
          fromRotation: true
        });
      }
    }
  }
  return out;
}

// ---------- 备用事件源：MetaForge ----------
//
// 为什么有这一层（2026-12-16 用户要求「主站出问题时用备用站点」）：
// arctracker.io 的排期扫描会整体过期，过期时 /api/map-events/timeline 返回
// {"error":"timeline_unavailable","reason":"expired"}，四个国际服区 fullRotation
// 24 档全 "None"、scheduleAvailable:false。这时我们不该只显示「已停更」，
// 而该去备用站点把这一档的排期补上。
//
// MetaForge（metaforge.app）的 ARC Raiders 事件接口：
//   GET https://metaforge.app/api/arc-raiders/events?region=<region>
//   返回 { data:[{name,map,icon,startTime,endTime}], cachedAt, region }
//   startTime/endTime 是毫秒时间戳，name 是英文事件名，map 是英文地图名。
//
// 2026-12-16 14:57 实测（五区各拉一次）：
//   europe 201 条 / east-asia 201 / north-america 201 / brazil 201 / oceania 184
//   各服区时间确实不同（ASIA 比 EU 早 5 小时），不是同一份数据换标签。
//   覆盖 2026-12-15 23:00 ~ 2026-12-17 16:00，42 个整点档。
//   17 个事件名全部命中我们已有的 EVENT_CN / EVENT_GLYPH 映射。
const API_BACKUP = 'https://metaforge.app/api/arc-raiders/events';

// 备用源的事件 → 我方事件键（EVENT_CN 的键就是这套英文名）
// MetaForge 直接用 displayName，和 arctracker 的 displayName 完全一致，
// 所以这里不需要额外的名字翻译表，只把 map 名对到 mapId。
const BACKUP_MAP_ID = {
  'Dam': 'dam-battleground',
  'Spaceport': 'the-spaceport',
  'Buried City': 'buried-city',
  'Blue Gate': 'blue-gate',
  'Stella Montis': 'stella-montis',
  'Riven Tides': 'riven-tides',
  'Pendola Pass': 'pendola-pass'
};

async function fetchBackupRegion(key, meta) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(API_BACKUP + '?region=' + encodeURIComponent(meta.api), {
      signal: ctrl.signal,
      headers: {
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ARC-Overlay/1.5'
      }
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const rows = Array.isArray(json && json.data) ? json.data : [];
    if (!rows.length) throw new Error('empty backup payload');

    const events = [];
    const maps = {};
    for (const r of rows) {
      const st = Number(r.startTime);
      if (!Number.isFinite(st) || st <= 0) continue;
      const nameEn = String(r.name || '');
      const mapName = String(r.map || '');
      const mapId = BACKUP_MAP_ID[mapName] || '';
      const mapZh = MAP_CN[mapId] || MAP_CN[mapName] || mapName;
      if (mapId && !maps[mapId]) maps[mapId] = mapZh;
      events.push({
        name: EVENT_CN[nameEn] || nameEn,
        nameEn,
        map: mapZh,
        mapId,
        icon: r.icon || '',
        glyph: glyphOf(nameEn),
        startTime: st,
        endTime: Number(r.endTime) || st + 3600000,
        category: '',
        region: key
      });
    }
    if (!events.length) throw new Error('no usable backup rows');

    const starts = events.map((e) => e.startTime);
    const ends = events.map((e) => e.endTime);
    return {
      at: Date.now(),
      events,
      maps,
      error: null,
      curHour: 0,
      region: json.region || meta.api,
      windowStart: Math.min.apply(null, starts),
      coverageUntil: Math.max.apply(null, ends),
      stale: false,
      partial: false,
      scheduleAvailable: true,
      // 前端要能看出来这一档是备用源给的
      source: 'metaforge'
    };
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}

async function fetchGlobalRegion(key, force) {
  const meta = REGIONS[key];
  const now = Date.now();
  const prev = cache.global.byRegion[key];
  // 空结果也是有效快照（例如接口明确返回 scheduleAvailable=false / stale=true）；
  // 按时间缓存，避免空排期区每分钟重复请求并在短暂网络故障时误报整服区错误。
  if (!force && prev && prev.at && now - prev.at < REFRESH_MS) return prev;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(API_INTL + '?region=' + encodeURIComponent(meta.api), {
      signal: ctrl.signal,
      headers: {
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ARC-Overlay/1.5'
      }
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (!json || !Array.isArray(json.currentEvents)) throw new Error('unexpected payload');

    // 三份数据合一：
    // 1) currentEvents / upcomingEvents —— 接口只给未来 7 个整点，是「短窗口」；
    // 2) fullRotation —— 完整 24 小时轮换表，才是「全天事件」该用的数据。
    // 两边的 startTime 都是整点毫秒，前端按 startTime 归轮次，重复的自然合并到同一档。
    // 但同一个 (mapId, hour) 可能在短窗口和轮换表里各出现一次，名字一致就只留一条，
    // 否则同一张图同一小时会显示两遍相同事件。
    const shortEvents = [
      ...(json.currentEvents || []),
      ...(json.upcomingEvents || [])
    ].map((e) => toGlobalEvent(e, json, key));
    const rotEvents = eventsFromRotation(json, key, meta.offsetHours);

    const seen = new Set();
    const events = [];
    const pushEv = (e) => {
      // 去重键：图 + 起始时刻 + 事件名。名字用英文键，中英文两种语言下都稳定。
      const k = String(e.mapId) + '|' + e.startTime + '|' + String(e.nameEn || e.name);
      if (seen.has(k)) return;
      seen.add(k);
      events.push(e);
    };
    // 短窗口优先：它带的元数据（startsAt 等）比轮换表更权威，先占位
    for (const e of shortEvents) pushEv(e);
    for (const e of rotEvents) pushEv(e);

    // 地图字典：接口自带中文名
    const maps = {};
    const rawMaps = json.maps || {};
    for (const k of Object.keys(rawMaps)) {
      const m = rawMaps[k];
      maps[k] = zhOf(m && m.localizations, m && m.displayName) || k;
    }
    for (const e of events) if (e.mapId && !maps[e.mapId]) maps[e.mapId] = e.map;

    const out = {
      at: now,
      events,
      maps,
      error: null,
      curHour: Number.isFinite(json.currentHour) ? json.currentHour : 0,
      region: json.region || meta.api,
      windowStart: json.windowStart || null,
      coverageUntil: json.coverageUntil || null,
      stale: !!json.stale,
      partial: !!json.partial,
      scheduleAvailable: json.scheduleAvailable !== false
    };
    cache.global.byRegion[key] = out;
    // 主站这一档没给东西（空排期 / 自认过期）：立刻去备用站补，别让用户看到空卡。
    // 主站有数据就用主站的，备用站只在主站缺位时接管，不抢主站口径。
    if (!events.length || out.stale || out.scheduleAvailable === false) {
      const better = await tryBackupRegion(key, meta, out);
      if (better) return better;
    }
    return out;
  } catch (e) {
    const out = { ...(prev || { at: 0, events: [], maps: {} }), error: e.message || String(e) };
    // 主站请求本身就挂了，也必须走备用站
    const better = await tryBackupRegion(key, meta, out);
    if (better) return better;
    cache.global.byRegion[key] = out;
    return out;
  }
}

// 用备用源替换一张卡：成功就吞掉错误和 stale 标记，失败就把主站那份原样留着。
async function tryBackupRegion(key, meta, fallback) {
  try {
    const bak = await fetchBackupRegion(key, meta);
    bak.backup = true;
    cache.global.byRegion[key] = bak;
    return bak;
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    const keep = { ...fallback, backupError: msg };
    cache.global.byRegion[key] = keep;
    return keep;
  }
}

// 五个服区一起拉，合并成一份「所有服区的事件」交给前端分卡
async function fetchGlobal(force) {
  const now = Date.now();
  if (!force && cache.global.events.length && now - cache.global.at < REFRESH_MS) return cache.global;

  const list = await Promise.all(INT_REGION_KEYS.map((k) => fetchGlobalRegion(k, force)));

  const events = [];
  const maps = {};
  const errors = {};
  let curHour = 0;
  for (let i = 0; i < INT_REGION_KEYS.length; i++) {
    const key = INT_REGION_KEYS[i];
    const r = list[i];
    if (r.error) errors[key] = r.error;
    for (const e of r.events || []) events.push(e);
    for (const k of Object.keys(r.maps || {})) if (!maps[k]) maps[k] = r.maps[k];
    if (!curHour) curHour = r.curHour || 0;
  }
  // 全部服区都挂了才算整体错误；个别服区失败只让那一张卡显示错误
  const allFailed = INT_REGION_KEYS.every((k) => errors[k]);
  cache.global = {
    at: now,
    events,
    maps,
    error: allFailed ? (errors[INT_REGION_KEYS[0]] || 'fetch failed') : null,
    region: '',
    curHour,
    byRegion: cache.global.byRegion,
    regionErrors: errors
  };
  return cache.global;
}

// ---------- 数据：国服 ----------
async function fetchCN(force) {
  const now = Date.now();
  if (!force && cache.cn.events.length && now - cache.cn.at < REFRESH_MS) return cache.cn;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(API_CN, {
      signal: ctrl.signal,
      headers: {
        accept: 'application/json',
        referer: 'https://arc.qq.com/act/a20261201tools/index.html',
        origin: 'https://arc.qq.com',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ARC-Overlay/1.1'
      }
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (!json || json.code !== 0 || !json.data) {
      throw new Error('code=' + (json && json.code) + ' ' + ((json && json.message) || ''));
    }
    const d = json.data;

    // 地图字典：接口自带中文名
    const maps = {};
    const rawMaps = d.maps || {};
    for (const k of Object.keys(rawMaps)) {
      if (CN_EXCLUDE_MAP_IDS.includes(k)) continue;
      const norm = CN_MAP_ID_ALIAS[k] || k;
      if (rawMaps[norm]) continue;              // 别名指回真实 id 时优先真实 id
      maps[norm] = (rawMaps[k] && rawMaps[k].name) || k;
    }

    // 接口同时给 ongoing / upcoming，合并成一个扁平数组，前端按时间自行判定
    const src = [...(d.ongoing || []), ...(d.upcoming || [])];
    const seen = {};
    const events = [];
    for (const e of src) {
      if (!e || !e.startTime || !e.endTime) continue;
      if (CN_EXCLUDE_MAP_IDS.includes(e.mapId)) continue;
      const name = e.eventName || e.eventNameEn || '';
      if (CN_PLACEHOLDER_NAMES.includes(name)) continue;
      const id = String(e.mapId) + '|' + e.startTime + '|' + name;
      if (seen[id]) continue;
      seen[id] = true;
      const mapId = CN_MAP_ID_ALIAS[e.mapId] || e.mapId;
      events.push({
        name,
        nameEn: e.eventNameEn || name,
        map: maps[mapId] || rawMaps[e.mapId] && rawMaps[e.mapId].name || mapId,
        mapId,
        icon: e.eventIcon || '',
        glyph: glyphOf(e.eventNameEn || name),
        startTime: e.startTime,
        endTime: e.endTime
      });
    }
    cache.cn = { at: now, events, maps, error: null };
  } catch (e) {
    cache.cn = { ...cache.cn, error: e.message || String(e) };
  }
  return cache.cn;
}

function fetchSource(src, force) {
  return src === 'cn' ? fetchCN(force) : fetchGlobal(force);
}

function payloadFor(src) {
  const c = cache[src];
  const out = {
    source: src,
    events: c.events || [],
    maps: c.maps || {},
    at: c.at,
    error: c.error
  };
  // 国际服额外带上「每个服区各自的错误与可用状态」，前端逐卡展示服务状态。
  if (src === 'global') {
    out.regionErrors = c.regionErrors || {};
    out.byRegion = c.byRegion || {};
  }
  return out;
}

// 两边一起给：国服不再单独切换，作为第 6 个"服区"并入国际服同一视图
function payloadAll() {
  return {
    source: 'all',
    global: payloadFor('global'),
    cn: payloadFor('cn')
  };
}

function broadcastAll() {
  if (win && !win.isDestroyed()) win.webContents.send('data', payloadAll());
}

// ---------- 窗口 ----------
// 窗口该落在哪块屏（B-11，2026-12-28 用户新规）：
//   · 打包版（玩家）：主屏 —— 游戏在主屏，浮窗要盖在游戏上，保持 1.7.2 行为不变。
//   · 开发态（electron . / 测试 / 验收实例）：非主屏的第一块副屏 —— Bot 拉起/显示的窗口
//     一律在副屏，不得在主屏闪出；只有一块屏时回退主屏。
//   · 显式参数优先：--screen=primary | secondary | <display id>
//     （例：electron . --screen=primary 可回主屏作对照）。
// 第一帧就必须在选定的屏：createWindow() 直接用这块屏的 workArea 建窗，不事后 move。
function pickOverlayDisplay() {
  const all = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const arg = (process.argv || []).find(a => /^--screen=/.test(String(a)));
  if (arg) {
    const v = String(arg).split('=')[1] || '';
    if (v === 'primary') return primary;
    if (v === 'secondary') {
      const sec = all.find(d => d.id !== primary.id);
      if (sec) return sec;
    }
    if (v && v !== 'secondary') {
      const byId = all.find(d => String(d.id) === v);
      if (byId) return byId;
    }
  }
  if (!app.isPackaged) {
    const sec = all.find(d => d.id !== primary.id);
    if (sec) return sec;
  }
  return primary;
}

function defaultPosition(w, h) {
  const { workArea } = pickOverlayDisplay();
  return {
    x: Math.round(workArea.x + workArea.width - w - 20),
    y: Math.round(workArea.y + 20)
  };
}

function clampToScreen(x, y, w, h) {
  const ok = screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return x + w > a.x + 40 && x < a.x + a.width - 40 && y + h > a.y + 20 && y < a.y + a.height - 20;
  });
  return ok ? { x, y } : defaultPosition(w, h);
}

function createWindow() {
  // 架构：窗口铺满整个屏幕的「透明互动层」，卡片本体是层里的一块。
  // 这样透明区域能接住鼠标滚动（切板块），而卡片外的左右键由全局钩子处理收起。
  // 原来的小窗尺寸改由 config.card* 记录卡片矩形，窗口本身始终全屏。
  const disp = pickOverlayDisplay();
  const wa = disp.workArea;
  const w = wa.width, h = wa.height;
  const pos = { x: wa.x, y: wa.y };

  win = new BrowserWindow({
    width: w, height: h, x: pos.x, y: pos.y,
    frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: config.pinned, hasShadow: false,
    show: false, minWidth: 320, minHeight: 240,
    useContentSize: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  });

  win.setAlwaysOnTop(config.pinned, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'index.html'));

  win.once('ready-to-show', () => {
    // 首次显示也走淡入，跟唤起同一个观感（用户的「打开必须丝滑」）
    try { win.setOpacity(0); } catch {}
    win.showInactive();
    if (config.clickThrough) win.setIgnoreMouseEvents(true, { forward: true });
    // 首次显示也跟唤起走同一套提升，否则刚启动就压在全屏游戏下面
    raiseOverlay();
    startTopKeeper(2000);
    fadeTo(baseOpacity(), 220);
  });

  let saveTimer = null;
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      // 窗口现在恒为全屏透明层，尺寸不再写 config；
      // 卡片矩形由渲染层通过 'card-rect' 上报（见 IPC）。
      saveConfig();
    }, 400);
  };
  win.on('move', persist);

  // 窗口恒为全屏透明互动层，不再有长宽比约束。
  // 卡片本体的尺寸与位置由渲染层自己算（拖边改的是卡片，不是窗口）。
  win.on('closed', () => { win = null; });

  // 点窗口外收起：主判断在全局鼠标钩子里（见 startMouseHook）。
  // 这里保留 blur 作为补路——窗口被拖进焦点后 blur 也会到，两条路都通。
  win.on('blur', () => {
    if (!config.hideOnBlur) return;
    if (!win || win.isDestroyed()) return;
    if (win.__settingsOpen) return;
    setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      if (!win.isVisible()) return;
      if (win.__settingsOpen) return;
      if (win.isFocused()) return;
      hideFaded();
    }, 120);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // 渲染进程崩溃兜底。浮窗是全屏透明层，渲染进程一崩，用户看到的是
  // 一个什么都点不动的空窗/白窗，既没有提示也不知道该重启插件。
  // 所以：第一次崩直接重载（用户几乎无感）；一分钟内崩到第三次就说明
  // 重载也救不回来，留着这层反而挡游戏，干脆退出让用户重开。
  win.webContents.on('render-process-gone', (_e, details) => {
    const now = Date.now();
    // Chromium 对同一次崩溃有时会上报两遍（实测间隔约 50ms）。
    // 不去抖的话「崩一次」会被算成两次，第二次真崩就直接退出，太激进。
    if (now - lastRenderCrashAt < 1000) return;
    lastRenderCrashAt = now;
    if (global.__boot) global.__boot('render-process-gone ' + JSON.stringify(details));
    if (!win || win.isDestroyed()) return;
    renderCrashes = renderCrashes.filter((t) => now - t < 60000);
    renderCrashes.push(now);
    if (renderCrashes.length <= 2) {
      try { win.webContents.reload(); } catch (e) { /* 下面还有一次机会 */ }
    } else {
      if (global.__boot) global.__boot('render crashed ' + renderCrashes.length + 'x in 60s, exiting');
      app.exit(1);
    }
  });

  // 主线程被长任务堵住（卡死）。这里只记录不重载：重载会丢掉用户正在看的地图
  // 和筛选状态，而多数 unresponsive 过几秒会自己恢复（responsive 事件）。
  win.on('unresponsive', () => { if (global.__boot) global.__boot('window unresponsive'); });
  win.on('responsive', () => { if (global.__boot) global.__boot('window responsive again'); });
}

// 把浮窗真正提到最前。
// 只调一次 setAlwaysOnTop 不够：全屏/无边框游戏窗口会持续抢 topmost，
// 我们的窗口就藏在后面。这里显式 moveTop() 并在一小段时间内反复重提，
// 等游戏那边稳定下来就停，避免长期占用。
let topKeeper = null;
function raiseOverlay() {
  if (!win || win.isDestroyed()) return;
  if (!config.pinned) return;
  try {
    win.setAlwaysOnTop(true, 'screen-saver');
    win.moveTop();
  } catch {}
}
function stopTopKeeper() {
  if (topKeeper) { clearInterval(topKeeper); topKeeper = null; }
}
function startTopKeeper(ms) {
  stopTopKeeper();
  if (!config.pinned) return;
  const until = Date.now() + (ms || 2500);
  let raises = 0;
  topKeeper = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible()) { stopTopKeeper(); return; }
    raiseOverlay();
    raises++;
    if (Date.now() > until) stopTopKeeper();
    if (raises > 40) stopTopKeeper();
  }, 120);
}

// ---------- 全屏自动适配 ----------
// 用户要求「装上就能用，不用自己进游戏改设置」。
// 独占全屏下浮窗必然盖不住，所以由插件自己把游戏配置改成无边框全屏。
// 三条硬规矩：游戏在跑就绝不写文件；只改显示模式那三个键；改前先备份。
const fsAssist = { at: 0, last: null, busy: false };

function fullscreenStatus() {
  return fullscreen.status();
}

// 主动适配一次。async 包装，供 IPC 和启动流程共用。
function runFullscreenAssist() {
  if (!config.fullscreenAssist) {
    return Promise.resolve({ ok: false, reason: 'disabled' });
  }
  if (fsAssist.busy) return Promise.resolve(fsAssist.last || { ok: false, reason: 'busy' });
  fsAssist.busy = true;
  return new Promise((resolve) => {
    fullscreen.isGameRunning((running) => {
      const finish = (res) => {
        fsAssist.busy = false;
        fsAssist.at = Date.now();
        fsAssist.last = res;
        (global.__boot || function(){})('fullscreenAssist: ' + JSON.stringify({
          ok: res.ok, reason: res.reason, mode: res.mode, running
        }));
        broadcastState();
        resolve(res);
      };
      // running 为 true 时绝不写：UE 退出时会用内存设置覆盖回去，改了等于没改。
      // running 为 null（查不出来）也按不动手处理，宁可下次再说。
      if (running === true) return finish({ ok: false, reason: 'game-running' });
      if (running === null) return finish({ ok: false, reason: 'unknown' });
      let res;
      try {
        res = fullscreen.ensureBorderless({ force: false });
      } catch (e) {
        res = { ok: false, reason: 'error', err: String((e && e.message) || e) };
      }
      finish(res);
    });
  });
}

// ---------- 渐入渐出 ----------
// 窗口是全屏透明层，直接 show/hide 会「啪」一下，很生硬。
// 这里用窗口透明度做一小段动画：显示 0 → 用户设定值，隐藏 设定值 → 0 再真正 hide。
// 目标值始终是 config.opacity（设置页里的不透明度），动画只是过程。
let fadeTimer = null;

function baseOpacity() {
  const o = Number(config.opacity);
  return Number.isFinite(o) && o > 0 ? Math.min(1, Math.max(0.1, o)) : 1;
}

function stopFade() {
  if (fadeTimer) { clearInterval(fadeTimer); fadeTimer = null; }
}

function fadeTo(target, ms, done) {
  if (!win || win.isDestroyed()) return;
  stopFade();
  const from = win.getOpacity();
  const to = Math.min(1, Math.max(0, target));
  const dur = Math.max(1, ms);
  const t0 = Date.now();
  fadeTimer = setInterval(() => {
    if (!win || win.isDestroyed()) { stopFade(); return; }
    const p = Math.min(1, (Date.now() - t0) / dur);
    // easeOutCubic：起步快、收尾稳，观感比线性顺
    const e = 1 - Math.pow(1 - p, 3);
    try { win.setOpacity(from + (to - from) * e); } catch {}
    if (p >= 1) {
      stopFade();
      if (done) done();
    }
  }, 16);
}

// 显示：先透明显示再淡入，位置/层级都按原来的顺序摆好
function showFaded() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (config.pinned) win.setAlwaysOnTop(true, 'screen-saver');
  // 关键：必须在 showInactive() 之前就把透明度压到 0。
  // 窗口从「隐藏」变「显示」的那一下，Windows 会先按当前透明度合成一帧；
  // 如果这时 opacity 还是 1，就会先闪一帧完整画面再被淡入覆盖——用户看到的就是「唤起时闪一下」。
  try { win.setOpacity(0); } catch {}
  stopFade();
  win.showInactive();
  // 显示后再确认一次 0：个别显示路径（DPI 切换、从最小化恢复）会重置窗口透明度
  try { win.setOpacity(0); } catch {}
  raiseOverlay();
  startTopKeeper(2500);
  win.webContents.send('refresh-now');
  fadeTo(baseOpacity(), 190);
}

// 隐藏：先淡出再 hide，动画结束才真正收起，避免中间闪一下
function hideFaded() {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) return;
  fadeTo(0, 150, () => {
    if (!win || win.isDestroyed()) return;
    try { win.setOpacity(baseOpacity()); } catch {}
    win.hide();
  });
}

function toggleWindow() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isVisible()) {
    hideFaded();
  } else {
    showFaded();
  }
  // 唤起/收起时顺带校一次游戏显示模式：游戏没在跑就静默修正，
  // 下次进游戏就是无边框全屏，用户不用自己改任何设置。
  if (!win.isVisible()) return;
  fullscreen.isGameRunning((running) => {
    if (running !== false) return;      // 在跑或查不出 → 不动
    if (!config.fullscreenAssist) return;
    const st = fullscreen.status();
    if (st.mode === 1 || st.mode === 2) return;   // 已能用，不折腾
    runFullscreenAssist();
  });
}

// 当前模式下实际生效的键（custom 还没设时退回默认键）
function activeAccel() {
  if (config.wakeMode === 'custom') return config.customHotkey || config.hotkey;
  return config.hotkey;
}

// 唤起方式的显示名（托盘菜单、设置页都用它）
function wakeLabel() {
  if (config.wakeMode === 'mid') return '空格+中键';
  if (config.wakeMode === 'custom') return config.customHotkey || '未设置';
  return config.hotkey;
}

function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  return globalShortcut.register(accel, toggleWindow);
}

// 唤起方式三选一：mid 用「空格+中键」，hot 用默认键，custom 用自定义键。
// 三种不能同时挂着，否则用户按哪个都能弹，等于没有选择。
function applyWakeMode() {
  if (config.wakeMode === 'mid') {
    // 中键模式也必须留一条系统热键保底。
    // 原因：独占全屏游戏接管输入通道，uiohook 的低层键鼠钩子收不到事件，
    // 「空格+中键」在全屏里必然失效。没有保底键，用户全屏时按什么都没反应。
    // 保底键默认 hotkey（Alt+Q），可在设置里改；它和「空格+中键」是主路+备用，
    // 不是 hot/custom 那种「两套键并挂任你按」的语义。
    globalShortcut.unregisterAll();
    let fallback = config.hotkey;
    let ok = fallback ? globalShortcut.register(fallback, toggleWindow) : false;
    if (!ok) {
      for (const f of ['Alt+Q', 'Control+Alt+Q', 'Alt+Z', 'F8']) {
        if (globalShortcut.register(f, toggleWindow)) {
          config.hotkey = f;
          saveConfig();
          ok = true;
          break;
        }
      }
    }
    (global.__boot || function(){})('applyWakeMode mid: fallback=' + config.hotkey + ' registered=' + ok);
    broadcastState();
    return ok;
  }
  let accel = activeAccel();
  let ok = accel ? registerHotkey(accel) : false;
  (global.__boot || function(){})('applyWakeMode ' + config.wakeMode + ': hotkey=' + accel + ' registered=' + ok);
  if (!ok) {
    // custom 没设或注册失败 → 先退回默认键，再走回退链
    for (const f of ['Alt+Q', 'Control+Alt+Q', 'Alt+Z', 'F8']) {
      if (registerHotkey(f)) {
        if (config.wakeMode === 'custom') config.customHotkey = f;
        else config.hotkey = f;
        saveConfig();
        ok = true;
        break;
      }
    }
  }
  broadcastState();
  return ok;
}

// ---------- 空格 + 鼠标中键 组合唤起 ----------
// Electron 的 globalShortcut 拿不到鼠标键，这里用原生低层钩子判定
let spaceDown = false;
let hookStarted = false;
const hookSeen = { keydown: 0, keyup: 0, mousedown: 0, lastButton: null };
const hookDebug = { last: null };

// 卡片矩形（屏幕 DIP 坐标），由渲染层通过 'card-rect' 上报。
// 窗口本身铺满全屏，但「软件本体」只是其中一块卡片：
// 卡片内 = 卡片内操作；卡片外的屏幕区域 = 软件操作（点一下就收起）。
let cardRect = null;   // { x, y, w, h }
// 临时弹窗（二级筛选面板、地图选择菜单）的屏幕矩形列表。
// 它们是 fixed 定位，可能伸出卡片外，判断「点窗外收起」时必须一起算，
// 不然点面板就被当成点外面，整个浮窗直接消失（用户反馈的「点一下 APP 最小化」）。
let popupRects = [];

// 判断一个屏幕点是否落在「卡片本体」内（不是整窗，整窗是全屏透明层）。
// hx/hy 是钩子给的物理像素坐标，只在拿不到 getCursorScreenPoint 时兜底用。
function isPointInsideWindow(px, py, hx, hy) {
  if (!win || win.isDestroyed()) return false;
  try {
    const { screen } = require('electron');
    let dp = null;
    try { dp = screen.getCursorScreenPoint(); } catch {}
    // getCursorScreenPoint 给的是 DIP，与 cardRect / getBounds 同坐标系，优先用它。
    // 万一取不到，才退回钩子的物理像素换算。
    if (!dp) {
      const b = win.getBounds();
      const sf = (pickOverlayDisplay && pickOverlayDisplay().scaleFactor) || 1;   // B-11：按浮窗所在屏的 DPI，不是主屏
      dp = { x: hx / sf, y: hy / sf };
      if (!Number.isFinite(dp.x) || !Number.isFinite(dp.y)) return false;
    }
    const r = cardRect;
    if (!r) {
      // 还没上报矩形时退回整窗判断，避免误收起
      const b = win.getBounds();
      const inside0 = dp.x >= b.x && dp.x <= b.x + b.width &&
                      dp.y >= b.y && dp.y <= b.y + b.height;
      hookDebug.last = { px, py, bounds: b, cursor: dp, hit: inside0, fallback: true };
      return inside0;
    }
    const inside = dp.x >= r.x && dp.x <= r.x + r.w &&
                   dp.y >= r.y && dp.y <= r.y + r.h;
    if (inside) {
      hookDebug.last = { px, py, card: r, cursor: dp, hit: true, via: 'card' };
      return true;
    }
    // 弹窗（二级筛选面板 / 地图菜单）常常伸出卡片外：
    // 点在它们上面也算「在浮窗内」，否则点一下弹窗整个窗口就收起来了。
    for (const p of popupRects) {
      if (dp.x >= p.x && dp.x <= p.x + p.w && dp.y >= p.y && dp.y <= p.y + p.h) {
        hookDebug.last = { px, py, card: r, popup: p, cursor: dp, hit: true, via: 'popup' };
        return true;
      }
    }
    hookDebug.last = { px, py, card: r, cursor: dp, hit: false };
    return false;
  } catch (e) {
    hookDebug.last = { px, py, err: String(e && e.message || e) };
    // 判断不了时按窗外处理（用户点了别处就该收起）
    return false;
  }
}

function startMouseHook() {
  // 钩子还负责「点窗外收起」，所以即使中键唤起关掉了也要起
  if (hookStarted) return;
  try {
    const { uIOhook, UiohookKey } = require('uiohook-napi');
    const SPACE = UiohookKey.Space;
    uIOhook.on('keydown', (e) => { hookSeen.keydown++; if (e.keycode === SPACE) spaceDown = true; });
    uIOhook.on('keyup', (e) => { hookSeen.keyup++; if (e.keycode === SPACE) spaceDown = false; });
    uIOhook.on('mousedown', (e) => {
      hookSeen.mousedown++; hookSeen.lastButton = e.button;
      if (e.button === 3 && spaceDown && config.wakeMode === 'mid') { toggleWindow(); return; }   // 3 = 中键

      // 点浮窗外面收起：窗口是 showInactive() 起的、不抢焦点，
      // 所以拿不到 blur 事件，只能靠全局钩子自己判断点在哪。
      // 左键(1)/右键(2)都算，点卡片内不处理。
      // 注意：这里不再看 config.hideOnBlur——「点透明区收起」是这个界面的基本交互，
      // 之前那个开关一关掉，用户点卡片外就完全没反应（实测反馈「总是失灵」）。
      if (e.button !== 1 && e.button !== 2) return;
      if (!win || win.isDestroyed() || !win.isVisible()) return;
      if (win.__settingsOpen) return;
      const inside = isPointInsideWindow(e.x, e.y, e.x, e.y);
      if (inside === false) hideFaded();
    });
    uIOhook.start();
    hookStarted = true;
    (global.__boot || function(){})('uiohook started, Space=' + SPACE);
  } catch (e) {
    (global.__boot || function(){})('uiohook unavailable: ' + (e && e.message || e));
  }
}
function stopMouseHook() {
  if (!hookStarted) return;
  try { require('uiohook-napi').uIOhook.stop(); } catch {}
  hookStarted = false; spaceDown = false;
}
function restartMouseHook() {
  stopMouseHook();
  startMouseHook();
}

// ---------- 开机自启 ----------
function setAutoLaunch(v) {
  config.autoLaunch = !!v;
  saveConfig();
  if (!app.isPackaged) { broadcastState(); return; }   // 开发态不写登录项
  try {
    app.setLoginItemSettings({
      openAtLogin: config.autoLaunch,
      path: process.execPath,
      args: ['--hidden']
    });
  } catch (e) {
    (global.__boot || function(){})('autoLaunch failed: ' + (e && e.message || e));
  }
  broadcastState();
}

// ---------- 托盘 ----------
function createTray() {
  try {
    const ico = path.join(__dirname, '..', 'build', 'icon.ico');
    let img = nativeImage.createFromPath(ico);
    if (img.isEmpty()) img = nativeImage.createEmpty();
    tray = new Tray(img);

    const rebuild = () => {
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: '显示 / 隐藏  ' + wakeLabel(), click: toggleWindow },
        { type: 'separator' },
        {
          label: '语言 / Language',
          submenu: [
            { label: '自动 / Auto', type: 'radio', checked: config.lang === 'auto', click: () => setLang('auto') },
            { label: '中文', type: 'radio', checked: config.lang === 'zh', click: () => setLang('zh') },
            { label: 'English', type: 'radio', checked: config.lang === 'en', click: () => setLang('en') }
          ]
        },
        {
          label: 'Always on top / 置顶',
          type: 'checkbox', checked: config.pinned,
          click: (mi) => { setPinned(mi.checked); }
        },
        {
          label: '点击穿透 / Click-through',
          type: 'checkbox', checked: config.clickThrough,
          click: (mi) => { setClickThrough(mi.checked); }
        },
        { label: '刷新 / Refresh', click: () => Promise.all([fetchGlobal(true), fetchCN(true)]).then(() => broadcastAll()) },
        { type: 'separator' },
        { label: '退出 / Quit', click: () => { app.isQuitting = true; app.quit(); } }
      ]));
    };
    rebuild();
    tray.__rebuild = rebuild;
    tray.setToolTip('ARC Raiders · Map Intel');
    tray.on('click', toggleWindow);
  } catch (e) {
    console.error('tray failed', e.message);
  }
}

function broadcastData(src) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('events', payloadFor(src || config.source));
  }
}

function publicState() {
  return {
    hotkey: config.hotkey,
    wakeLabel: wakeLabel(),
    region: config.region,
    regions: ALL_REGIONS,
    source: config.source,
    cnRegion: CN_REGION,
    lang: config.lang,
    theme: config.theme,
    calibMin: config.calibMin,
    pinned: config.pinned,
    opacity: config.opacity,
    clickThrough: config.clickThrough,
    autoLaunch: config.autoLaunch,
    autoCheckUpdate: config.autoCheckUpdate,
    hideOnBlur: config.hideOnBlur,
    wakeMode: config.wakeMode,
    customHotkey: config.customHotkey,
    hotkeyLabel: activeAccel(),
    fullscreenAssist: config.fullscreenAssist,
    fsStatus: fullscreen.status(),
    onboarded: config.onboarded,
    // 卡片本体尺寸（窗口恒为全屏透明层，卡片大小由渲染层按这几个值算）
    cardW: config.cardW || 0,
    cardH: config.cardH || 0,
    cardX: Number.isFinite(config.cardX) ? config.cardX : null,
    cardY: Number.isFinite(config.cardY) ? config.cardY : null,
    version: app.getVersion()
  };
}

function broadcastState() {
  if (win && !win.isDestroyed()) win.webContents.send('state', publicState());
  if (tray && tray.__rebuild) tray.__rebuild();
}

function setLang(v) {
  config.lang = v; saveConfig(); broadcastState();
}
function setTheme(v) {
  config.theme = (v === 'dark') ? 'dark' : 'light';
  saveConfig(); broadcastState();
}
function setPinned(v) {
  config.pinned = !!v; saveConfig();
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(config.pinned, 'screen-saver');
    if (config.pinned) { raiseOverlay(); startTopKeeper(1200); }
    else stopTopKeeper();
  }
  broadcastState();
}
function setClickThrough(v) {
  config.clickThrough = !!v; saveConfig();
  if (win && !win.isDestroyed()) {
    if (config.clickThrough) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  }
  broadcastState();
}
async function setSource(v) {
  if (v !== 'global' && v !== 'cn') return publicState();
  config.source = v; saveConfig();
  broadcastState();
  if (!cache[v].events.length) {
    await fetchSource(v, true);
  }
  broadcastData(v);
  return publicState();
}

// ---------- IPC ----------
ipcMain.handle('get-state', () => publicState());

ipcMain.handle('get-events', async (_e, payload) => {
  const src = (payload && payload.source) || config.source;
  const force = !!(payload && payload.force);
  const c = await fetchSource(src, force);
  return payloadFor(src);
});

// 一次性拿国际服 + 国服两边数据
ipcMain.handle('get-all', async (_e, payload) => {
  const force = !!(payload && payload.force);
  await Promise.all([fetchGlobal(force), fetchCN(force)]);
  return payloadAll();
});

// ---------- 事件百科 ----------
// 数据随包发布（src/wiki.json），断网可用、不依赖腾讯接口存活。
// 图片是 src/img/*.webp，随 asar 打包，前端用相对路径直接引用。
const WIKI_PATH = path.join(__dirname, 'wiki.json');

function readWiki() {
  try {
    const raw = fs.readFileSync(WIKI_PATH, 'utf8');
    const j = JSON.parse(raw);
    return { ok: true, builtAt: j.builtAt || '', events: j.events || [], maps: j.maps || {} };
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), events: [], maps: {} };
  }
}

ipcMain.handle('get-wiki', () => readWiki());

// ---------- 地图点位名的中英对照 ----------
// 数据源（arctracker）只给英文名，中文名必须随包带一份对照表。
// 放在独立 json 里而不是写进 markers.json：markers.json 是脚本重建的，
// 每次重跑都会被覆盖，翻译表得能活下来。
const MARK_NAMES_PATH = path.join(__dirname, 'i18n-marks.json');

ipcMain.handle('get-mark-names', () => {
  try {
    const raw = fs.readFileSync(MARK_NAMES_PATH, 'utf8');
    const j = JSON.parse(raw);
    return { ok: true, cats: j.cats || {} };
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), cats: {} };
  }
});

// ---------- ARC 型号名（官方 enemies.lead）----------
// 官网把 ARC 按「型号名」分类（跳蚤/萤火虫/马蜂/炮塔…），但 markers.json 只有
// 7 元组 [mapId,x,y,cat,subtype,floor,evac]，没有型号名。
// 型号名藏在官方 pins 的 enemies.lead 字段里，所以旁挂一份 arc-leads.json：
//   { maps: { "<mapId>": { "<x>,<y>,<subtype>": ["tick"] | ["firefly","hornet"] } } }
// 与 i18n-marks.json 同理放独立文件，markers.json 重建不会冲掉它。
// 生成脚本见 q-gen-leads.js（实测 2297/2297 全匹配）。
const ARC_LEADS_PATH = path.join(__dirname, 'arc-leads.json');
let arcLeadsCache = null;

ipcMain.handle('get-arc-leads', () => {
  try {
    if (arcLeadsCache) return arcLeadsCache;
    const raw = fs.readFileSync(ARC_LEADS_PATH, 'utf8');
    const j = JSON.parse(raw);
    arcLeadsCache = { ok: true, maps: j.maps || {} };
    return arcLeadsCache;
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), maps: {} };
  }
});

// ---------- 刷新概率 / 变体 / 多候选（A 组）----------
// 数据源 arctracker 的 pins 里，每个点带 odds（刷新概率区间）、variants（变体份额）、
// 以及 gate（开启条件）。markers.json 为了体积只投影了坐标与分类，
// 这三项旁挂成 marker-odds.json，按「图 id : 图内序号」索引（序号与 markers 同图顺序一致，
// 已实测 6 张瓦片图 11007 条坐标逐条零错位）。
// 只读、只查，不写回 markers.json。
const MARKER_ODDS_PATH = path.join(__dirname, 'marker-odds.json');
let markerOddsCache = null;

ipcMain.handle('get-marker-odds', () => {
  try {
    if (markerOddsCache) return markerOddsCache;
    const raw = fs.readFileSync(MARKER_ODDS_PATH, 'utf8');
    const j = JSON.parse(raw);
    markerOddsCache = {
      ok: true,
      v: j.v || 1,
      oddsCount: j.oddsCount || 0,
      variantCount: j.variantCount || 0,
      spotCount: j.spotCount || 0,
      roundsCn: j.roundsCn || {},
      condCn: j.condCn || {},
      odds: j.odds || {},
      variants: j.variants || {},
      spots: j.spots || {}
    };
    return markerOddsCache;
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), odds: {}, variants: {}, spots: {}, roundsCn: {}, condCn: {} };
  }
});

// ---------- 战利品区域 / 热区 / 轮廓（B 组，v1.6）----------
// 数据来源：
//   arctracker.io/generated/client/map-layers/<slug>/{heat,zones,areas}.json
//   arctracker.io/generated/client/map-layers/<slug>/spots.json（撒点规则，离线生成时用）
//   arctracker.io/api/items（物品多语言名，抽 zh-CN）
// 生成脚本：q-gen-layers.js → src/map-<slug>.json + src/item-names.json
// 每张图一个文件，按需读，不一次性把 7 张全塞内存。
const MAP_LAYER_SLUGS = {
  1: 'the-spaceport',
  2: 'dam-battleground',
  3: 'buried-city',
  4: 'blue-gate',
  5: 'stella-montis',
  6: 'riven-tides',
  7: 'pendola-pass'
};
const mapLayerCache = {};

ipcMain.handle('get-map-layers', (_e, mapId) => {
  const slug = MAP_LAYER_SLUGS[mapId];
  if (!slug) return { ok: false, err: 'unknown mapId ' + mapId };
  if (mapLayerCache[slug]) return mapLayerCache[slug];
  try {
    const p = path.join(__dirname, 'map-' + slug + '.json');
    const raw = fs.readFileSync(p, 'utf8');
    const j = JSON.parse(raw);
    mapLayerCache[slug] = {
      ok: true,
      map: j.map || slug,
      raids: j.raids || [],
      areas: j.areas || [],
      zones: j.zones || null,
      heat: j.heat || null
    };
    (global.__boot || function () {})('map-layers: ' + slug +
      ' areas=' + mapLayerCache[slug].areas.length +
      (j.heat ? ' heatLayers=' + Object.keys(j.heat.layers || {}).length : ''));
    return mapLayerCache[slug];
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), map: slug, raids: [], areas: [], zones: null, heat: null };
  }
});

// 物品中文名与元数据（205 个 item-score 物品，zh-CN 取自 arctracker.io/api/items）
const ITEM_NAMES_PATH = path.join(__dirname, 'item-names.json');
let itemNamesCache = null;

ipcMain.handle('get-item-names', () => {
  try {
    if (itemNamesCache) return itemNamesCache;
    const j = JSON.parse(fs.readFileSync(ITEM_NAMES_PATH, 'utf8'));
    itemNamesCache = { ok: true, rarityCn: j.rarityCn || {}, items: j.items || {} };
    return itemNamesCache;
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), rarityCn: {}, items: {} };
  }
});

// 区域卡里容器/植物的简中名（67 容器 + 14 植物，逐个取自 arctracker.io/zh-CN/containers/<slug>）
// 上游 zones.json 的 containers/plants 只给英文 slug，没有语言字段；
// 这张表是逐条实测抓来的官方简中名，抓不到的条目不在表里，界面会如实标「待补」。
// 生成脚本：_v7test/q-gen-zone-item-cn.js
const ZONE_ITEM_CN_PATH = path.join(__dirname, 'zone-item-cn.json');
let zoneItemCnCache = null;

ipcMain.handle('get-zone-item-cn', () => {
  try {
    if (zoneItemCnCache) return zoneItemCnCache;
    const j = JSON.parse(fs.readFileSync(ZONE_ITEM_CN_PATH, 'utf8'));
    zoneItemCnCache = {
      ok: true,
      containers: j.containers || {},
      plants: j.plants || {},
      missing: j.missing || { containers: [], plants: [] },
      fetchedAt: j.fetchedAt || null,
      source: j.source || null
    };
    return zoneItemCnCache;
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), containers: {}, plants: {}, missing: { containers: [], plants: [] } };
  }
});

// 物品库百科（1005 条，字段已裁剪：id/n/e/r/t/v/w/s/d/f/rc/ry/sv/cb）
// 原始 api-items.json 是 4.2 MB，这里用离线生成的 245 KB 版本随包发布。
const ITEM_LIB_PATH = path.join(__dirname, 'item-library.json');
let itemLibCache = null;

ipcMain.handle('get-item-library', () => {
  try {
    if (itemLibCache) return itemLibCache;
    const j = JSON.parse(fs.readFileSync(ITEM_LIB_PATH, 'utf8'));
    itemLibCache = {
      ok: true,
      count: j.count || 0,
      generatedAt: j.generatedAt || '',
      rarityCn: j.rarityCn || {},
      typeCn: j.typeCn || {},
      types: j.types || [],
      items: j.items || {},
    };
    return itemLibCache;
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), count: 0, rarityCn: {}, typeCn: {}, types: [], items: {} };
  }
});

// 活动项目与阶段材料（12 个项目 / 4 个当前活动 / 56 阶段 / 140 行材料 / 36 条类别目标）
// 来源 https://arctracker.io/api/projects，由 q-gen-projects.js 离线生成 src/projects.json。
// 只裁剪界面要用的字段：物品名不落在这里，统一由 item-library.json 提供，避免同一名称两个来源。
const PROJECTS_PATH = path.join(__dirname, 'projects.json');
let projectsCache = null;

ipcMain.handle('get-projects', () => {
  try {
    if (projectsCache) return projectsCache;
    const j = JSON.parse(fs.readFileSync(PROJECTS_PATH, 'utf8'));
    projectsCache = {
      ok: true,
      builtAt: j.builtAt || '',
      source: j.source || '',
      projects: j.projects || [],
    };
    return projectsCache;
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e), builtAt: '', source: '', projects: [] };
  }
});

// ---------- 地图标记 ----------
// 同 wiki.json：随包发布，断网可用。底图是 src/img/base-*.webp，前端相对路径引用。
const MARKERS_PATH = path.join(__dirname, 'markers.json');
let markersCache = null;

// 标记数据「每天只解析一次」。
// markers.json 有 1.8MB / 5 万条，JSON.parse 本身要几百毫秒。
// 之前是每次启动都重新读+解析（虽然进程内有缓存，但每次开软件都付一次成本）。
// 这里按「文件 mtime + 自然日」判重：同一天内、文件没动过，直接用上一次的解析结果
// （存成紧凑的临时文件，读它比解析原始 json 快得多）；跨天或文件更新才重新解析。
const MARKERS_CACHE_PATH = path.join(app.getPath('userData'), 'markers.parsed.json');
const MARKERS_CACHE_DAY_PATH = path.join(app.getPath('userData'), 'markers.day.txt');

function todayKey() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function readMarkersFresh() {
  const raw = fs.readFileSync(MARKERS_PATH, 'utf8');
  const j = JSON.parse(raw);
  return {
    ok: true,
    size: j.size || 4096,
    z: j.z || 4,
    cats: j.cats || [],
    cnMaps: j.cnMaps || [],
    source: j.source || '',
    // 元组 r[7..9] 的目标名与标签名必须一起透传，否则渲染层拿到索引却翻不出中文。
    // 这两张表是 markers.json 顶层的 gates/gateCn、tags/tagCn。
    gates: j.gates || [],
    gateCn: j.gateCn || {},
    tags: j.tags || [],
    tagCn: j.tagCn || {},
    marks: j.marks || []
  };
}

// 国服点位：来自 arcraiders.top 的 B 站 wiki「地图坐标API」，坐标已转成 4096 逻辑像素。
// 文件只有 360KB，直接读，不走每日缓存那套。
const MARKERS_CN_PATH = path.join(__dirname, 'markers-cn.json');
let markersCnCache = null;

ipcMain.handle('get-markers', (_e, region) => {
  if (region === 'cn') {
    if (markersCnCache) return markersCnCache;
    try {
      const j = JSON.parse(fs.readFileSync(MARKERS_CN_PATH, 'utf8'));
      markersCnCache = {
        ok: true,
        size: j.size || 4096,
        z: j.z || 4,
        cats: j.cats || [],
        cnMaps: j.cnMaps || [],
        source: j.source || '',
        imgW: j.imgW || null,
        marks: j.marks || []
      };
      (global.__boot || function () {})('markers-cn: loaded ' + markersCnCache.marks.length);
      return markersCnCache;
    } catch (e) {
      return { ok: false, err: String((e && e.message) || e), size: 4096, z: 4, cats: [], cnMaps: [], source: '', marks: [] };
    }
  }

  if (markersCache) return markersCache;
  const day = todayKey();
  let stamp = null;
  try { stamp = fs.statSync(MARKERS_PATH).mtimeMs; } catch {}

  // 1) 同一天 + 文件没动过 → 用磁盘上已解析好的结果
  try {
    const savedDay = fs.readFileSync(MARKERS_CACHE_DAY_PATH, 'utf8').trim();
    if (savedDay === day + '|' + stamp) {
      const packed = fs.readFileSync(MARKERS_CACHE_PATH, 'utf8');
      markersCache = JSON.parse(packed);
      if (markersCache && markersCache.ok) {
        (global.__boot || function () {})('markers: loaded from daily cache');
        return markersCache;
      }
    }
  } catch { /* 没缓存或坏了，走下面的完整解析 */ }

  // 2) 完整解析一次
  try {
    markersCache = readMarkersFresh();
  } catch (e) {
    markersCache = { ok: false, err: String((e && e.message) || e), size: 4096, z: 4, cats: [], cnMaps: [], source: '', marks: [] };
  }

  // 3) 把解析结果存下来，供同一天内后续启动直接复用
  try {
    fs.writeFileSync(MARKERS_CACHE_PATH, JSON.stringify(markersCache), 'utf8');
    fs.writeFileSync(MARKERS_CACHE_DAY_PATH, day + '|' + stamp, 'utf8');
  } catch (e) {
    (global.__boot || function () {})('markers: cache write failed ' + (e && e.message || e));
  }
  return markersCache;
});

ipcMain.handle('set-region', (_e, region) => {
  if (ALL_REGIONS[region]) { config.region = region; saveConfig(); broadcastState(); }
  return publicState();
});

ipcMain.handle('set-pinned', (_e, v) => { setPinned(v); return publicState(); });

ipcMain.handle('set-click-through', (_e, v) => { setClickThrough(v); return publicState(); });

ipcMain.handle('set-lang', (_e, v) => { setLang(v); return publicState(); });
ipcMain.handle('set-theme', (_e, v) => { setTheme(v); return publicState(); });

ipcMain.handle('set-opacity', (_e, v) => {
  const o = Math.min(1, Math.max(0.35, Number(v) || 1));
  config.opacity = o; saveConfig();
  if (win && !win.isDestroyed()) win.setOpacity(o);
  return publicState();
});

ipcMain.handle('set-calib', (_e, v) => {
  config.calibMin = Math.max(-180, Math.min(180, Math.round(Number(v) || 0)));
  saveConfig();
  return publicState();
});

// 设热键：mode 决定写进哪一格（hot = 默认键那格，custom = 自定义那格）
ipcMain.handle('set-hotkey', (_e, accel, mode) => {
  if (!accel) return { ok: false, state: publicState() };
  const target = mode === 'custom' ? 'custom' : 'hot';
  const prevMode = config.wakeMode;
  const prevKey = target === 'custom' ? config.customHotkey : config.hotkey;

  // 先按新模式注册，成功了才落盘：三选一，不能两套并存
  if (registerHotkey(accel)) {
    if (target === 'custom') { config.customHotkey = accel; config.wakeMode = 'custom'; }
    else { config.hotkey = accel; config.wakeMode = 'hot'; }
    saveConfig(); restartMouseHook(); broadcastState();
    return { ok: true, state: publicState() };
  }
  // 失败：还原
  config.wakeMode = prevMode;
  if (target === 'custom') config.customHotkey = prevKey; else config.hotkey = prevKey;
  applyWakeMode();
  restartMouseHook();
  return { ok: false, state: publicState() };
});

ipcMain.handle('hide-window', () => { hideFaded(); });
ipcMain.handle('quit-app', () => { app.isQuitting = true; app.quit(); });

// 外链统一出口。只放 http/https —— 页面上任何一处想开外链都走这里，
// 渲染进程不直接碰 shell，协议白名单只有这一份。
// siteLog 是验收用的只读记录：渲染进程的 window.ARC 是 contextBridge 冻结对象，
// 套件在页面里 stub 不掉，于是「点击到底发了什么」只能到主进程这一层看。
// 只记最近 8 条、只在测试实例里被读，不影响任何行为。
const siteLog = [];
ipcMain.handle('open-site', (_e, url) => {
  const ok = typeof url === 'string' && /^https?:\/\//i.test(url);
  siteLog.push({ url: String(url || '').slice(0, 300), ok, t: Date.now() });
  if (siteLog.length > 8) siteLog.shift();
  if (ok) shell.openExternal(url);
  return { ok };
});
devHandle('__debug-site-log', (_e, clear) => {
  const out = siteLog.slice();
  if (clear) siteLog.length = 0;
  return out;
});

// 设置页开合：页面告诉主进程，用于「点外面收起」的豁免
ipcMain.handle('set-settings-open', (_e, v) => {
  if (win && !win.isDestroyed()) win.__settingsOpen = !!v;
  return true;
});

// 开机自启
ipcMain.handle('set-auto-launch', (_e, v) => { setAutoLaunch(v); return publicState(); });

// 启动时静默检查更新
ipcMain.handle('set-auto-check-update', (_e, v) => {
  config.autoCheckUpdate = !!v; saveConfig(); broadcastState();
  return publicState();
});

// 点外面收起
ipcMain.handle('set-hide-on-blur', (_e, v) => {
  config.hideOnBlur = !!v; saveConfig(); broadcastState();
  return publicState();
});

// 唤起方式：mid（空格+中键）/ hot（默认键）/ custom（自定义键）三选一
ipcMain.handle('set-wake-mode', (_e, mode) => {
  if (mode !== 'mid' && mode !== 'hot' && mode !== 'custom') return publicState();
  // 切到 custom 但还没设过键 → 先把当前默认键拷过去当起点
  if (mode === 'custom' && !config.customHotkey) config.customHotkey = config.hotkey;
  config.wakeMode = mode; saveConfig();
  applyWakeMode();
  restartMouseHook();
  broadcastState();
  return publicState();
});

// 首次引导完成标记
ipcMain.handle('set-onboarded', (_e, v) => {
  config.onboarded = !!v; saveConfig(); broadcastState();
  return publicState();
});

// 全屏自动适配开关
ipcMain.handle('set-fullscreen-assist', (_e, v) => {
  config.fullscreenAssist = !!v; saveConfig();
  if (config.fullscreenAssist) runFullscreenAssist();
  broadcastState();
  return publicState();
});

// 设置页打开时读一次真实状态（游戏是否安装、当前显示模式）
ipcMain.handle('get-fs-status', () => fullscreen.status());

// 用户在设置页点「立即适配」
ipcMain.handle('run-fs-assist', async () => {
  const res = await runFullscreenAssist();
  return { ...res, status: fullscreen.status() };
});

// 取当前鼠标位置（引导里定位提示用）
ipcMain.handle('get-cursor', () => screen.getCursorScreenPoint());

// 渲染层上报「卡片本体」在屏幕上的矩形（DIP）。主进程用它判断点击是否在卡片内。
ipcMain.handle('card-rect', (_e, r) => {
  if (!r || typeof r !== 'object') return null;
  const x = Number(r.x), y = Number(r.y), w = Number(r.w), h = Number(r.h);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  cardRect = { x, y, w, h };
  // ephemeral: 只更新内存里的「点窗外判断」矩形，不写 config。
  // 顶栏黄键「全屏展开」用它：展开态不能把全屏尺寸持久化（还原 / 重启要回到用户原尺寸）。
  if (r.ephemeral === true) return cardRect;
  // 卡片矩形持久化，下次唤起时保持用户调过的大小
  config.cardW = Math.round(w);
  config.cardH = Math.round(h);
  config.cardX = Math.round(x);
  config.cardY = Math.round(y);
  saveConfig();
  return cardRect;
});

// 调试：读回当前记着的卡片矩形（自测用，确认拖动后确实同步了）
devHandle('debug-card-rect', () => cardRect);

// 渲染层上报「临时弹窗」的屏幕矩形（可多个，也可是空数组表示都收起了）。
// 主进程判断「点窗外收起」时把它们和卡片矩形一起算。
ipcMain.handle('popup-rects', (_e, list) => {
  if (!Array.isArray(list)) { popupRects = []; return popupRects; }
  popupRects = list
    .map((r) => ({
      x: Number(r && r.x), y: Number(r && r.y),
      w: Number(r && r.w), h: Number(r && r.h)
    }))
    .filter((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0);
  return popupRects;
});

// 调试：用指定屏幕坐标跑一次「点在哪」的判断。
// 不自测真实鼠标（那会动用户的鼠标），直接喂坐标验证判定逻辑。
devHandle('debug-hit-test', (_e, x, y) => {
  const px = Number(x), py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  const r = cardRect;
  if (!r) return { x: px, y: py, hit: null, reason: 'no-card-rect' };
  const inCard = px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  const inPopup = popupRects.some((p) => px >= p.x && px <= p.x + p.w && py >= p.y && py <= p.y + p.h);
  return { x: px, y: py, card: r, popups: popupRects.length, inCard, inPopup, hit: inCard || inPopup };
});

// 调试用：改「卡片」尺寸（窗口现在是全屏透明层，不再改窗口）
devHandle('__debug-set-size', (_e, w, h) => {
  if (!win || win.isDestroyed()) return null;
  const cw = Math.max(1, Math.round(w));
  const ch = Math.max(1, Math.round(h));
  if (win.webContents) win.webContents.send('debug-card-size', { w: cw, h: ch });
  return [cw, ch];
});

// 调试用：读鼠标钩子计数与窗口可见态
devHandle('__debug-hook', () => ({
  spaceDown, hookStarted, seen: { ...hookSeen },
  point: hookDebug.last,
  visible: !!(win && !win.isDestroyed() && win.isVisible()),
  focused: !!(win && !win.isDestroyed() && win.isFocused()),
  settingsOpen: !!(win && !win.isDestroyed() && win.__settingsOpen),
  hideOnBlur: config.hideOnBlur,
  // 热键是否真被系统收下：GlobalShortcut.isRegistered 是唯一可信来源。
  // 注意：三种模式实际注册的键不同——mid/hot 用 hotkey，custom 用 customHotkey，
  // 所以这里必须查「当前模式实际生效的那个键」，否则 custom 下会误报 false。
  wakeMode: config.wakeMode,
  hotkey: config.hotkey,
  effectiveAccel: activeAccel(),
  hotkeyRegistered: globalShortcut.isRegistered(activeAccel()),
  topKeeperActive: !!topKeeper,
  fullscreenAssist: config.fullscreenAssist,
  fsStatus: fullscreen.status(),
  fsAssist: { at: fsAssist.at, last: fsAssist.last, busy: fsAssist.busy }
}));

// 调试用：模拟一次「空格+中键」唤起
devHandle('__debug-toggle', () => { toggleWindow(); return true; });

// 调试用：主进程截图。透明窗口走 CDP 的 Page.captureScreenshot 只能拿到空白图，
// 必须用 webContents.capturePage()，它取的是 Chromium 合成后的真实帧。
devHandle('__debug-shot', async (_e, outPath) => {
  if (!win || win.isDestroyed()) return { ok: false, err: 'no window' };
  try {
    const img = await win.webContents.capturePage();
    const buf = img.toPNG();
    if (!buf || !buf.length) return { ok: false, err: 'empty' };
    fs.writeFileSync(outPath, buf);
    const sz = img.getSize();
    return { ok: true, bytes: buf.length, w: sz.width, h: sz.height, path: outPath };
  } catch (err) {
    return { ok: false, err: String((err && err.message) || err) };
  }
});

// 调试用：把页面生成的 base64 图片写到 src/img，用于合成事件大图
devHandle('__debug-save-b64', async (_e, name, b64) => {
  try {
    const buf = Buffer.from(String(b64 || ''), 'base64');
    if (!buf.length) return { ok: false, err: 'empty' };
    const dir = path.join(__dirname, 'img');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, path.basename(String(name || 'x.png')));
    fs.writeFileSync(dest, buf);
    return { ok: true, bytes: buf.length, path: dest };
  } catch (err) {
    return { ok: false, err: String((err && err.message) || err) };
  }
});

// ---------- 更新源 ----------
// 主源：自有服务器（mymota.pro）。备份：GitHub Releases。
// 两边都挂同一份 manifest，客户端按 UPDATE_SOURCES 顺序首胜。
const UPDATE_SOURCES = [
  { id: 'mymota', label: 'mymota.pro', manifest: 'https://mymota.pro/releases/arc/stable/manifest.json' },
  { id: 'github', label: 'GitHub',      manifest: 'https://api.github.com/repos/Alexfoohao/arc-raiders-overlay/releases/latest' }
];

const GH_OWNER = 'Alexfoohao';
const GH_REPO  = 'arc-raiders-overlay';

// 比较 a.b.c；a > b 返回 1
function cmpVer(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchJson(url, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs || 8000);
  try {
    const r = await fetch(url, {
      signal: ctl.signal,
      headers: { 'accept': 'application/json', 'user-agent': 'ARC-Overlay/' + app.getVersion() }
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

// 自有服务器 manifest 格式：
// { version, notes, pubDate, asset: { name, url, size, sha256 } }
function readManifestServer(m) {
  if (!m || !m.version || !m.asset) return null;
  return {
    version: String(m.version).replace(/^v/i, ''),
    notes: m.notes || '',
    pubDate: m.pubDate || '',
    asset: {
      name: m.asset.name,
      url: m.asset.url,
      size: m.asset.size || 0,
      sha256: m.asset.sha256 || ''
    }
  };
}

// GitHub Releases latest 格式：读 tag_name 和第一个 .exe 资产
function readManifestGithub(rel) {
  if (!rel || !rel.tag_name) return null;
  const exe = (rel.assets || []).find(a => /\.exe$/i.test(a.name));
  if (!exe) return null;
  return {
    version: String(rel.tag_name).replace(/^v/i, ''),
    notes: rel.body || '',
    pubDate: rel.published_at || '',
    asset: {
      name: exe.name,
      url: exe.browser_download_url,
      size: exe.size || 0,
      sha256: ''   // GitHub 不存自定义哈希，落盘后再算
    }
  };
}

// 按顺序问每个源，返回第一个能用的结果
async function checkUpdate() {
  const cur = app.getVersion();
  const tried = [];
  for (const s of UPDATE_SOURCES) {
    try {
      const raw = await fetchJson(s.manifest, 8000);
      const m = s.id === 'github' ? readManifestGithub(raw) : readManifestServer(raw);
      if (!m) { tried.push({ id: s.id, label: s.label, ok: false, err: 'bad manifest' }); continue; }
      tried.push({ id: s.id, label: s.label, ok: true, version: m.version });
      return {
        ok: true,
        source: s.id,
        sourceLabel: s.label,
        current: cur,
        version: m.version,
        newer: cmpVer(m.version, cur) > 0,
        notes: m.notes,
        pubDate: m.pubDate,
        asset: m.asset,
        tried
      };
    } catch (e) {
      tried.push({ id: s.id, label: s.label, ok: false, err: String(e && e.message || e) });
    }
  }
  return { ok: false, current: cur, tried, err: 'no source reachable' };
}

ipcMain.handle('check-update', async () => checkUpdate());

// 在外部浏览器打开下载页（保留旧入口，站内不再用它）
ipcMain.handle('open-download', async (_e, url) => {
  if (!url || !/^https?:\/\//i.test(String(url))) return { ok: false };
  await shell.openExternal(String(url));
  return { ok: true };
});

// ---------- 内置下载 / 安装 / 自动重启 ----------
// 流程：主进程流式下载 exe → 进度推给界面 → 校验大小与 sha256 →
// 静默启动安装包（NSIS /S）→ 安装器替换 exe → 用 --relaunched 参数拉起新版 →
// 当前进程退出。用户的感受是：点一下，窗口消失两秒，回来就是新版。
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

let dlState = {
  status: 'idle',   // idle | downloading | verifying | ready | installing | error
  percent: 0,
  received: 0,
  total: 0,
  path: '',
  error: '',
  version: ''
};

function pushDlState() {
  try { if (win && !win.isDestroyed()) win.webContents.send('update-progress', { ...dlState }); } catch {}
}

function setDl(patch) {
  dlState = { ...dlState, ...patch };
  (global.__boot || function(){})(`update: ${dlState.status} ${dlState.percent}% ${dlState.error || ''}`);
  pushDlState();
}

// 下载目录：userData/updates，固定文件名，便于安装器覆盖
function updateDir() {
  const d = path.join(app.getPath('userData'), 'updates');
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
  return d;
}

function sha256File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(p);
    s.on('data', c => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', reject);
  });
}

// 跟随重定向的下载（GitHub Releases 一定跳转）
function download(url, dest, onProgress, depth) {
  depth = depth || 0;
  return new Promise((resolve, reject) => {
    if (depth > 6) return reject(new Error('too many redirects'));
    // 按 URL 的协议选 http/https；写死 https 会让 http 源直接抛
    // ERR_INVALID_PROTOCOL（"Protocol http: not supported"）。
    const isHttps = /^https:/i.test(url);
    const agent = isHttps ? https : http;
    const req = agent.get(url, {
      headers: { 'user-agent': 'ARC-Overlay/' + app.getVersion() }
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(download(next, dest, onProgress, depth + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
      let received = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (c) => {
        received += c.length;
        onProgress(received, total);
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve({ received, total })));
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(new Error('timeout')); });
  });
}

ipcMain.handle('download-update', async (_e, info) => {
  try {
    if (!info || !info.asset || !/^https?:\/\//i.test(String(info.asset.url || ''))) {
      return { ok: false, error: 'bad url' };
    }
    if (dlState.status === 'downloading') return { ok: false, error: 'already downloading' };

    const name = String(info.asset.name || 'ARC-Raiders-Overlay-Setup.exe').replace(/[^\w.\-]/g, '_');
    const dest = path.join(updateDir(), name);
    try { fs.unlinkSync(dest); } catch {}

    setDl({ status: 'downloading', percent: 0, received: 0, total: info.asset.size || 0, path: dest, error: '', version: info.version || '' });

    const { received, total } = await download(String(info.asset.url), dest, (r, t) => {
      const tot = t || info.asset.size || 0;
      const pct = tot ? Math.min(99, Math.round(r / tot * 100)) : 0;
      setDl({ percent: pct, received: r, total: tot || r });
    });

    setDl({ status: 'verifying', percent: 100 });
    const st = fs.statSync(dest);

    // 大小校验：manifest 声明了 size 就比对，允许 1KB 误差
    if (info.asset.size && Math.abs(st.size - info.asset.size) > 1024) {
      throw new Error(`size mismatch ${st.size} vs ${info.asset.size}`);
    }
    if (st.size < 1024 * 1024) throw new Error('file too small: ' + st.size);

    // sha256 校验：manifest 有才校验，GitHub 源没有就跳过
    if (info.asset.sha256) {
      const got = await sha256File(dest);
      if (got.toLowerCase() !== String(info.asset.sha256).toLowerCase()) {
        throw new Error('sha256 mismatch');
      }
    }

    setDl({ status: 'ready', percent: 100, received: st.size, total: st.size });
    return { ok: true, path: dest, size: st.size };
  } catch (err) {
    setDl({ status: 'error', error: String(err && err.message || err) });
    return { ok: false, error: String(err && err.message || err) };
  }
});

ipcMain.handle('update-state', async () => ({ ...dlState }));

ipcMain.handle('get-version', async () => app.getVersion());

// 手动重启（通用）
ipcMain.handle('relaunch-app', async () => {
  app.isQuiting = true;
  app.relaunch();
  app.quit();
  return { ok: true };
});

// 便携版真正需要被替换的那个 exe。
// electron-builder 的 portable 是 NSIS 自解压：外层单文件先把自己解到
// %TEMP%\ARCOverlay 再跑里面的 electron。所以本进程的 process.execPath 是
// 那个临时副本——替换它毫无意义，下次启动照样重新解压出旧文件。
// 自解压 stub 会把原始路径写进 PORTABLE_EXECUTABLE_FILE，那才是要覆盖的目标。
function portableTarget() {
  const env = String(process.env.PORTABLE_EXECUTABLE_FILE || '').trim();
  if (env && /\.exe$/i.test(env) && fs.existsSync(env)) return env;
  return process.execPath;
}

// 替换式自更新：本应用是 portable 单文件自解压，没有安装器可调。
// 流程：下载到 userData/updates → 写一个批处理，等当前进程退出后
// 把新 exe 覆盖到外层单文件 exe → 重新拉起 → 删掉临时文件。
// 失败时旧 exe 原样保留（先备份再替换，任何一步失败就回滚）。
ipcMain.handle('install-update', async () => {
  try {
    // 开发态（未打包）绝不做替换，否则会把 electron.exe 覆盖坏。这个检查放最前面。
    if (!app.isPackaged) {
      setDl({ status: 'error', error: 'dev mode: replace skipped' });
      return { ok: false, error: 'dev mode' };
    }

    const src = dlState.path;
    if (!src || !fs.existsSync(src)) return { ok: false, error: 'no installer' };

    const target = portableTarget();                       // 外层单文件 exe
    const dir = path.dirname(target);
    const bak = target + '.old';
    const stamp = Date.now();
    const bat = path.join(app.getPath('temp'), 'arc-update-' + stamp + '.bat');
    const log = path.join(app.getPath('temp'), 'arc-update-' + stamp + '.log');

    // 要替换的就是它自身，不再另起文件名
    if (path.resolve(target) === path.resolve(process.execPath)) {
      (global.__boot || function(){} )('WARN portable env 缺失，退化为 execPath');
    }
    (global.__boot || function(){} )('update target = ' + target + ' | src = ' + src + ' | pid = ' + process.pid);

    setDl({ status: 'installing', percent: 100 });

    // 批处理策略：
    // 1) 轮询等外层单文件 exe 的进程（自解压 stub）真的退出，最多 60 秒
    //    —— stub 会 WaitForSingleObject 等子进程，子进程退出它随即退出，
    //    但它一秒钟前还可能活着，并且此时它把目标 exe 锁着，move 必失败
    // 2) 再把旧 exe 移开做备份
    // 3) 拷新 exe 到原名
    // 4) 拉起 → 清备份 → 清下载文件 → 自删
    // 任何一步失败都停在原地并写日志，旧 exe 保持可用
    //
    // 路径一律走环境变量（spawn 的 env 是 UTF-16，中文路径不会坏），
    // 批处理文件本身保持纯 ASCII —— cmd.exe 按系统代码页读文件，
    // 把中文写进 .bat 必然乱码，copy 会全部失败。
    const lines = [
      '@echo off',
      'setlocal enableextensions',
      'for %%F in ("%ARC_TGT%") do set "IMG=%%~nxF"',
      'set "N=0"',
      ':waitproc',
      'timeout /t 1 /nobreak >nul',
      'set /a N+=1',
      'if %N% gtr 60 goto swap',
      'tasklist /fi "IMAGENAME eq %IMG%" 2>nul | find /i "%IMG%" >nul',
      'if not errorlevel 1 goto waitproc',
      ':swap',
      'timeout /t 3 /nobreak >nul',
      'if exist "%ARC_BAK%" del /f /q "%ARC_BAK%" >nul 2>&1',
      'if exist "%ARC_TGT%" move /y "%ARC_TGT%" "%ARC_BAK%" >nul 2>&1',
      'if exist "%ARC_TGT%" goto locked',
      'copy /y "%ARC_SRC%" "%ARC_TGT%" >nul 2>&1',
      'if not exist "%ARC_TGT%" goto rollback',
      'start "" "%ARC_TGT%" --relaunched',
      'timeout /t 3 /nobreak >nul',
      'if exist "%ARC_BAK%" del /f /q "%ARC_BAK%" >nul 2>&1',
      'if exist "%ARC_SRC%" del /f /q "%ARC_SRC%" >nul 2>&1',
      'exit',
      ':locked',
      'echo target still locked, old exe kept>>"%ARC_LOG%"',
      'exit',
      ':rollback',
      'if exist "%ARC_BAK%" move /y "%ARC_BAK%" "%ARC_TGT%" >nul 2>&1',
      'echo copy failed, rolled back>>"%ARC_LOG%"',
      'exit'
    ];
    fs.writeFileSync(bat, lines.join('\r\n'), 'ascii');

    app.isQuiting = true;
    try { if (tray) tray.destroy(); } catch {}

    const child = spawn('cmd.exe', ['/c', 'start', '/min', '""', bat], {
      detached: true, stdio: 'ignore', windowsHide: true,
      env: Object.assign({}, process.env, {
        ARC_TGT: target,
        ARC_BAK: bak,
        ARC_SRC: src,
        ARC_LOG: log
      })
    });
    child.unref();

    setTimeout(() => { app.exit(0); }, 400);
    return { ok: true, target };
  } catch (err) {
    setDl({ status: 'error', error: String(err && err.message || err) });
    return { ok: false, error: String(err && err.message || err) };
  }
});


// ---------- 生命周期 ----------
(global.__boot || function(){})('lifecycle reached');
if (!app.requestSingleInstanceLock()) {
  (global.__boot || function(){})('single instance lock FAILED -> quit');
  app.quit();
} else {
  (global.__boot || function(){})('single instance lock OK');
  app.on('second-instance', () => { if (win && !win.isDestroyed()) win.showInactive(); });

  app.whenReady().then(async () => {
    (global.__boot || function(){})('whenReady');
    loadConfig();
    createWindow();
    (global.__boot || function(){})('window created');
    createTray();
    (global.__boot || function(){})('tray created');

    // 唤起方式三选一（中键 / 默认键 / 自定义键）：非中键模式才注册全局快捷键，
    // 避免多套键同时生效（用户 2026-12-04 要求三选一互斥）。
    applyWakeMode();

    // 全局鼠标钩子：中键唤起 + 点外面收起
    startMouseHook();

    // 安装即用：启动后先静默把游戏显示模式校成无边框全屏。
    // 游戏在跑就跳过（不碰运行中的游戏），下次唤起或重开自动补上。
    if (config.fullscreenAssist) setTimeout(() => { runFullscreenAssist(); }, 4000);

    // 把「开机自启」的真实状态同步回来（用户可能在系统里手动关过）
    if (app.isPackaged) {
      try {
        const real = app.getLoginItemSettings().openAtLogin;
        if (real !== config.autoLaunch) { config.autoLaunch = real; saveConfig(); }
      } catch {}
    }

    // 静默检查更新：启动后查一次，之后每隔一段时间再查，
    // 否则常驻不关的浮窗永远收不到新版提示（启动查一次就不再查了）。
    // 已经有下载中的任务或已提示过同一版本时不重复弹。
    let updNotified = '';        // 已提示过的版本号
    let updChecking = false;

    async function silentCheckUpdate() {
      if (!config.autoCheckUpdate) return;
      if (updChecking) return;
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

    // 两个源都先拉一次：国际服 + 国服一起显示，不再切换
    await Promise.all([fetchGlobal(true), fetchCN(true)]);
    broadcastAll();

    setInterval(async () => {
      await Promise.all([fetchGlobal(true), fetchCN(true)]);
      broadcastAll();
    }, REFRESH_MS);

    setInterval(() => {
      if (win && !win.isDestroyed()) win.webContents.send('tick', Date.now());
    }, 1000);
  });

  app.on('will-quit', () => { globalShortcut.unregisterAll(); stopMouseHook(); });
  app.on('window-all-closed', () => { /* 托盘常驻 */ });
}
