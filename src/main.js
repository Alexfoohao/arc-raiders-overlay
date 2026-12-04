'use strict';

const { app, BrowserWindow, ipcMain, globalShortcut, screen, Tray, Menu, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');

// 打包后无控制台，把关键阶段写进 userData/boot.log 便于排查
try {
  const bp = path.join(app.getPath('userData'), 'boot.log');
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
  middleSpace: true,     // 兼容旧配置的遗留字段，读取时折算进 wakeMode
  onboarded: false       // 是否看过首次引导
};

// 国际服：1.42.0 起排期分区域，接口返回欧洲基准（UTC）
const REGIONS = {
  asia: { label: '东亚',   labelEn: 'East Asia',      offsetHours: -5, code: 'ASIA' },
  na:   { label: '北美',   labelEn: 'North America',  offsetHours: 7,  code: 'NA'   },
  eu:   { label: '欧洲',   labelEn: 'Europe',         offsetHours: 0,  code: 'EU'   },
  br:   { label: '巴西',   labelEn: 'Brazil',         offsetHours: 6,  code: 'BR'   },
  oc:   { label: '大洋洲', labelEn: 'Oceania',        offsetHours: -9, code: 'OC'   }
};

// 国服二测：腾讯独立运营，单一服务器 + thresholds 由接口直接给出分区
const CN_REGION = { cn: { label: '国服二测', labelEn: 'China Beta', offsetHours: 0, code: 'CN' } };

// 「我的服区」可选范围 = 5 个国际服 + 国服
const ALL_REGIONS = { ...REGIONS, ...CN_REGION };

const API_INTL = 'https://metaforge.app/api/arc-raiders/events';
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
  'ARC Frigate': 'ARC护卫舰',
  'Bird City': '鸟城',
  'Close Scrutiny': '仔细搜查',
  'Cold Snap': '寒潮',
  'Electromagnetic Storm': '电磁风暴',
  'Harvester': '收割者',
  'Hidden Bunker': '隐藏地堡',
  'Hurricane': '飓风',
  'Husk Graveyard': '机壳墓地',
  'Launch Tower Loot': '发射塔上的战利品',
  'Locked Gate': '上锁的大门',
  'Matriarch': '族母',
  'Night Raid': '夜间奇袭',
  'Redirection': '诱导行动',
  'Uncovered Caches': '暴露的藏匿点',
  'Lush Blooms': '繁茂花丛',
  'Scattered Probes': '四处窥探的探测器',
  'Beach Scavenging': '海滩拾荒点'
};

// 国际服地图 → 官方简中
const MAP_CN = {
  'Blue Gate': '蓝门',
  'Buried City': '掩埋废城',
  'Dam': '大坝战场',
  'Pendola Pass': '彭多拉山口',
  'Riven Tides': '裂潮镇',
  'Spaceport': '太空港',
  'Stella Montis': '斯特拉·蒙蒂斯'
};

// 事件 → 线条图标形态（两边共用同一套，保证风格一致）
const EVENT_GLYPH = {
  'ARC Frigate': 'frigate',
  'Bird City': 'bird',
  'Close Scrutiny': 'scrutiny',
  'Cold Snap': 'cold',
  'Electromagnetic Storm': 'storm',
  'Harvester': 'harvester',
  'Hidden Bunker': 'bunker',
  'Hurricane': 'wind',
  'Husk Graveyard': 'husk',
  'Launch Tower Loot': 'tower',
  'Locked Gate': 'lock',
  'Matriarch': 'matriarch',
  'Night Raid': 'night',
  'Redirection': 'redirect',
  'Uncovered Caches': 'cache',
  'Lush Blooms': 'bloom',
  'Scattered Probes': 'probe',
  'Beach Scavenging': 'beach',
  // 国服口径
  'Data Retrieval': 'data',
  'Secured Grounds': 'shield',
  'Harvest Season': 'harvest',
  'Huskus Pocus': 'husk',
  'Cache Them All': 'cache',
  'Landing Probes': 'probe',
  'Wind Storm': 'wind'
};

function glyphOf(nameEn) {
  return EVENT_GLYPH[String(nameEn || '').trim()] || 'dot';
}

let win = null;
let tray = null;
let config = { ...DEFAULTS };
let configPath = null;

// 两个数据源各自缓存
const cache = {
  global: { at: 0, events: [], maps: {}, error: null },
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
}

function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  } catch (e) {
    console.error('saveConfig failed', e.message);
  }
}

// ---------- 数据：国际服 ----------
async function fetchGlobal(force) {
  const now = Date.now();
  if (!force && cache.global.events.length && now - cache.global.at < REFRESH_MS) return cache.global;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(API_INTL, {
      signal: ctrl.signal,
      headers: {
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ARC-Overlay/1.1'
      }
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (!json || !Array.isArray(json.data)) throw new Error('unexpected payload');

    // 归一成统一结构：{ name, nameEn, map, mapId, icon, glyph, startTime, endTime }
    const events = json.data.map(e => ({
      name: EVENT_CN[e.name] || e.name,
      nameEn: e.name,
      map: MAP_CN[e.map] || e.map,
      mapId: e.map,
      icon: e.icon || '',
      glyph: glyphOf(e.name),
      startTime: e.startTime,
      endTime: e.endTime
    }));
    const maps = {};
    for (const e of events) if (!maps[e.mapId]) maps[e.mapId] = e.map;
    cache.global = { at: now, events, maps, error: null };
  } catch (e) {
    cache.global = { ...cache.global, error: e.message || String(e) };
  }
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
  return {
    source: src,
    events: c.events || [],
    maps: c.maps || {},
    at: c.at,
    error: c.error
  };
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
function defaultPosition(w, h) {
  const { workArea } = screen.getPrimaryDisplay();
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
  const w = config.width || DEFAULTS.width;
  const h = config.height || DEFAULTS.height;
  const pos = (Number.isInteger(config.x) && Number.isInteger(config.y))
    ? clampToScreen(config.x, config.y, w, h)
    : defaultPosition(w, h);

  win = new BrowserWindow({
    width: w, height: h, x: pos.x, y: pos.y,
    frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: true, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: config.pinned, hasShadow: false,
    show: false, minWidth: 620, minHeight: 380,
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
    win.showInactive();
    if (config.opacity < 1) win.setOpacity(config.opacity);
    if (config.clickThrough) win.setIgnoreMouseEvents(true, { forward: true });
  });

  let saveTimer = null;
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      const b = win.getBounds();
      config.x = b.x; config.y = b.y; config.width = b.width; config.height = b.height;
      saveConfig();
    }, 400);
  };
  win.on('move', persist);

  // 长宽比锁在固定区间：内容天然比例约 1.8:1，比例跑太远就会在某一侧留下大片空白。
  // 允许的宽高比区间 1.30 ~ 2.30，超出时把窗口往合法比例拉回，拖动边角会跟着走。
  // 内容网格天然比例约 1.8:1，比例离它越远，空白越明显。
  // 锁在 1.60 ~ 2.05 这个窄区间，拖动时既不憋屈也不会出现大片空白。
  const RATIO_MIN = 1.60, RATIO_MAX = 2.05;
  let ratioGuard = false;
  let lastRatioBounds = null;
  const clampRatio = () => {
    if (!win || win.isDestroyed() || ratioGuard) return;
    const b = win.getBounds();
    const r = b.width / b.height;

    // 在区间内就只记账，不打断手
    if (r >= RATIO_MIN - 0.006 && r <= RATIO_MAX + 0.006) {
      lastRatioBounds = { width: b.width, height: b.height };
      persist();
      return;
    }

    // 超出区间：优先保住用户正在拖的那条边，修另一条边
    const prev = lastRatioBounds || { width: b.width, height: b.height };
    const dw = Math.abs(b.width - prev.width);
    const dh = Math.abs(b.height - prev.height);

    let width = b.width, height = b.height;
    if (dh > dw) {
      // 用户在拖高：宽不动，把高收进合法区间
      width = Math.max(620, b.width);
      const minH = Math.round(width / RATIO_MAX);
      const maxH = Math.round(width / RATIO_MIN);
      height = Math.min(maxH, Math.max(minH, b.height));
    } else {
      // 用户在拖宽：高不动，把宽收进合法区间
      height = Math.max(380, b.height);
      const minW = Math.round(height * RATIO_MIN);
      const maxW = Math.round(height * RATIO_MAX);
      width = Math.min(maxW, Math.max(minW, b.width));
    }

    if (width === b.width && height === b.height) { persist(); return; }
    ratioGuard = true;
    win.setBounds({ x: b.x, y: b.y, width, height });
    ratioGuard = false;
    lastRatioBounds = { width, height };
    persist();
  };
  win.on('resize', clampRatio);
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
      win.hide();
    }, 120);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function toggleWindow() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isVisible()) win.hide();
  else {
    win.showInactive();
    win.setAlwaysOnTop(config.pinned, 'screen-saver');
    win.webContents.send('refresh-now');
  }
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
    globalShortcut.unregisterAll();
    broadcastState();
    return true;
  }
  let accel = activeAccel();
  let ok = accel ? registerHotkey(accel) : false;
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

// 判断点击是否落在浮窗内。
// 实测（scaleFactor=1.5）：点屏幕逻辑坐标 (220,320) 时钩子报 (330,480)=220*1.5，
// 钩子给的是物理像素，而 win.getBounds() 是 DIP 逻辑像素，两者不能直接比。
// 更稳的做法是不用钩子坐标：mousedown 触发时 screen.getCursorScreenPoint()
// 返回的就是逻辑像素，和 bounds 同一坐标系，直接比即可。
const hookDebug = { last: null };
function isPointInsideWindow(px, py) {
  if (!win || win.isDestroyed()) return false;
  try {
    const { screen } = require('electron');
    const b = win.getBounds();
    const dp = screen.getCursorScreenPoint();
    const inside = dp.x >= b.x && dp.x <= b.x + b.width &&
                   dp.y >= b.y && dp.y <= b.y + b.height;
    hookDebug.last = { px, py, bounds: b, cursor: dp, hit: inside };
    return inside;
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
      // 左键(1)/右键(2)都算，点窗内不处理。
      if (!config.hideOnBlur) return;
      if (!win || win.isDestroyed() || !win.isVisible()) return;
      if (win.__settingsOpen) return;
      const inside = isPointInsideWindow(e.x, e.y);
      if (inside === false) win.hide();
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
    onboarded: config.onboarded,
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
function setPinned(v) {
  config.pinned = !!v; saveConfig();
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(config.pinned, 'screen-saver');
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

ipcMain.handle('set-region', (_e, region) => {
  if (ALL_REGIONS[region]) { config.region = region; saveConfig(); broadcastState(); }
  return publicState();
});

ipcMain.handle('set-pinned', (_e, v) => { setPinned(v); return publicState(); });

ipcMain.handle('set-click-through', (_e, v) => { setClickThrough(v); return publicState(); });

ipcMain.handle('set-lang', (_e, v) => { setLang(v); return publicState(); });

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

ipcMain.handle('hide-window', () => { if (win && !win.isDestroyed()) win.hide(); });
ipcMain.handle('quit-app', () => { app.isQuitting = true; app.quit(); });
ipcMain.handle('open-site', (_e, url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); });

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

// 取当前鼠标位置（引导里定位提示用）
ipcMain.handle('get-cursor', () => screen.getCursorScreenPoint());

// 调试用：设窗口内容尺寸（打包后无控制台，靠它验拖动/最小尺寸）
ipcMain.handle('__debug-set-size', (_e, w, h) => {
  if (!win || win.isDestroyed()) return null;
  win.setContentSize(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  return win.getContentSize();
});

// 调试用：读鼠标钩子计数与窗口可见态
ipcMain.handle('__debug-hook', () => ({
  spaceDown, hookStarted, seen: { ...hookSeen },
  point: hookDebug.last,
  visible: !!(win && !win.isDestroyed() && win.isVisible()),
  focused: !!(win && !win.isDestroyed() && win.isFocused()),
  settingsOpen: !!(win && !win.isDestroyed() && win.__settingsOpen),
  hideOnBlur: config.hideOnBlur
}));

// 调试用：模拟一次「空格+中键」唤起
ipcMain.handle('__debug-toggle', () => { toggleWindow(); return true; });

// 调试用：主进程截图。透明窗口走 CDP 的 Page.captureScreenshot 只能拿到空白图，
// 必须用 webContents.capturePage()，它取的是 Chromium 合成后的真实帧。
ipcMain.handle('__debug-shot', async (_e, outPath) => {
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
ipcMain.handle('__debug-save-b64', async (_e, name, b64) => {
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
