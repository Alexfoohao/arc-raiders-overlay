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
  hotkey: 'Alt+Q',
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
  middleSpace: true,     // 空格 + 鼠标中键 唤起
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
  win.on('resize', persist);
  win.on('closed', () => { win = null; });

  // 点窗口外的地方收起（设置页开着时不收）
  win.on('blur', () => {
    if (!config.hideOnBlur) return;
    if (!win || win.isDestroyed()) return;
    if (win.__settingsOpen) return;
    setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      if (!win.isVisible()) return;
      if (win.__settingsOpen) return;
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

function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  return globalShortcut.register(accel, toggleWindow);
}

// ---------- 空格 + 鼠标中键 组合唤起 ----------
// Electron 的 globalShortcut 拿不到鼠标键，这里用原生低层钩子判定
let spaceDown = false;
let hookStarted = false;
const hookSeen = { keydown: 0, keyup: 0, mousedown: 0, lastButton: null };
function startMouseHook() {
  if (hookStarted || !config.middleSpace) return;
  try {
    const { uIOhook, UiohookKey } = require('uiohook-napi');
    const SPACE = UiohookKey.Space;
    uIOhook.on('keydown', (e) => { hookSeen.keydown++; if (e.keycode === SPACE) spaceDown = true; });
    uIOhook.on('keyup', (e) => { hookSeen.keyup++; if (e.keycode === SPACE) spaceDown = false; });
    uIOhook.on('mousedown', (e) => {
      hookSeen.mousedown++; hookSeen.lastButton = e.button;
      if (e.button === 3 && spaceDown) toggleWindow();   // 3 = 中键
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
  if (config.middleSpace) startMouseHook();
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
        { label: '显示 / 隐藏  ' + config.hotkey, click: toggleWindow },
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
    middleSpace: config.middleSpace,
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

ipcMain.handle('set-hotkey', (_e, accel) => {
  if (!accel) return { ok: false, state: publicState() };
  const prev = config.hotkey;
  if (registerHotkey(accel)) {
    config.hotkey = accel; saveConfig(); broadcastState();
    return { ok: true, state: publicState() };
  }
  registerHotkey(prev);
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

// 空格 + 鼠标中键
ipcMain.handle('set-middle-space', (_e, v) => {
  config.middleSpace = !!v; saveConfig();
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
  visible: !!(win && !win.isDestroyed() && win.isVisible()),
  focused: !!(win && !win.isDestroyed() && win.isFocused()),
  settingsOpen: !!(win && !win.isDestroyed() && win.__settingsOpen),
  hideOnBlur: config.hideOnBlur
}));

// 调试用：模拟一次「空格+中键」唤起
ipcMain.handle('__debug-toggle', () => { toggleWindow(); return true; });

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

// 在外部浏览器打开下载页（不内置下载器，避免网盘式体验）
ipcMain.handle('open-download', async (_e, url) => {
  if (!url || !/^https?:\/\//i.test(String(url))) return { ok: false };
  await shell.openExternal(String(url));
  return { ok: true };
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

    if (!registerHotkey(config.hotkey)) {
      // 回退顺序：都避开 Alt+Shift（Windows 输入法切换组合）
      for (const f of ['Alt+Q', 'Control+Alt+Q', 'Alt+Z', 'F8']) {
        if (registerHotkey(f)) { config.hotkey = f; saveConfig(); break; }
      }
    }

    // 空格 + 鼠标中键
    startMouseHook();

    // 把「开机自启」的真实状态同步回来（用户可能在系统里手动关过）
    if (app.isPackaged) {
      try {
        const real = app.getLoginItemSettings().openAtLogin;
        if (real !== config.autoLaunch) { config.autoLaunch = real; saveConfig(); }
      } catch {}
    }

    // 启动时静默检查更新：有新版本就推给前端弹一条小提示
    if (config.autoCheckUpdate) {
      setTimeout(async () => {
        try {
          const u = await checkUpdate();
          if (u && u.ok && u.newer && win && !win.isDestroyed()) {
            win.webContents.send('update-available', u);
          }
        } catch {}
      }, 2500);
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
