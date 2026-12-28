'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// 是否开发态（electron .）：contextIsolation 下这里读不到 app.isPackaged，
// 由主进程同步回答一次（见 main.js 的 DEV_HOOKS）。
const DEV_HOOKS = ipcRenderer.sendSync('arc-dev-hooks') === true;

contextBridge.exposeInMainWorld('ARC', {
  getState: () => ipcRenderer.invoke('get-state'),
  getEvents: (payload) => ipcRenderer.invoke('get-events', payload),
  getAll: (payload) => ipcRenderer.invoke('get-all', payload),
  setRegion: (r) => ipcRenderer.invoke('set-region', r),
  setPinned: (p) => ipcRenderer.invoke('set-pinned', p),
  setClickThrough: (p) => ipcRenderer.invoke('set-click-through', p),
  setLang: (v) => ipcRenderer.invoke('set-lang', v),
  setTheme: (v) => ipcRenderer.invoke('set-theme', v),
  setOpacity: (v) => ipcRenderer.invoke('set-opacity', v),
  setCalib: (v) => ipcRenderer.invoke('set-calib', v),
  setHotkey: (a, mode) => ipcRenderer.invoke('set-hotkey', a, mode),
  hideWindow: () => ipcRenderer.invoke('hide-window'),
  quitApp: () => ipcRenderer.invoke('quit-app'),
  openSite: (u) => ipcRenderer.invoke('open-site', u),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  openDownload: (u) => ipcRenderer.invoke('open-download', u),
  downloadUpdate: (info) => ipcRenderer.invoke('download-update', info),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  updateState: () => ipcRenderer.invoke('update-state'),
  relaunch: () => ipcRenderer.invoke('relaunch-app'),
  getVersion: () => ipcRenderer.invoke('get-version'),
  getWiki: () => ipcRenderer.invoke('get-wiki'),
  getMarkers: (region) => ipcRenderer.invoke('get-markers', region),
  getMarkNames: () => ipcRenderer.invoke('get-mark-names'),
  getArcLeads: () => ipcRenderer.invoke('get-arc-leads'),
  getMarkerOdds: () => ipcRenderer.invoke('get-marker-odds'),
  getMapLayers: (mapId) => ipcRenderer.invoke('get-map-layers', mapId),
  getItemNames: () => ipcRenderer.invoke('get-item-names'),
  getZoneItemCn: () => ipcRenderer.invoke('get-zone-item-cn'),
  getItemLibrary: () => ipcRenderer.invoke('get-item-library'),
  // 活动阶段材料（12 个项目 / 4 个当前活动 / 56 阶段），由 q-gen-projects.js 从
  // arctracker /api/projects 生成 src/projects.json，这里只读不联网
  getProjects: () => ipcRenderer.invoke('get-projects'),
  setSettingsOpen: (v) => ipcRenderer.invoke('set-settings-open', v),
  setAutoLaunch: (v) => ipcRenderer.invoke('set-auto-launch', v),
  setAutoCheckUpdate: (v) => ipcRenderer.invoke('set-auto-check-update', v),
  setHideOnBlur: (v) => ipcRenderer.invoke('set-hide-on-blur', v),
  setWakeMode: (m) => ipcRenderer.invoke('set-wake-mode', m),
  setFullscreenAssist: (v) => ipcRenderer.invoke('set-fullscreen-assist', v),
  getFsStatus: () => ipcRenderer.invoke('get-fs-status'),
  runFsAssist: () => ipcRenderer.invoke('run-fs-assist'),
  setOnboarded: (v) => ipcRenderer.invoke('set-onboarded', v),
  getCursor: () => ipcRenderer.invoke('get-cursor'),
  // 上报卡片本体在屏幕上的矩形（主进程据此判断点是否落在卡片内）
  setCardRect: (r) => ipcRenderer.invoke('card-rect', r),
  saveCardPos: (r) => ipcRenderer.invoke('card-rect', r),
  // 上报临时弹窗（二级筛选面板、地图选择菜单）的屏幕矩形。
  // 这些面板是 fixed 定位、可能伸出卡片外，主进程判断「点窗外收起」时
  // 必须把它们算进来，否则点面板就被当成点外面，整个窗口直接收掉。
  setPopupRects: (list) => ipcRenderer.invoke('popup-rects', list),
  // 自测用：读回卡片矩形 / 按屏幕坐标跑命中判断。
  // 只在开发态（electron .）暴露；打包版这 8 个键是 undefined，主进程也没注册对应通道。
  ...(DEV_HOOKS ? {
    __debugCardRect: () => ipcRenderer.invoke('debug-card-rect'),
    __debugHitTest: (x, y) => ipcRenderer.invoke('debug-hit-test', x, y),
    __debugSetSize: (w, h) => ipcRenderer.invoke('__debug-set-size', w, h),
    __debugHook: () => ipcRenderer.invoke('__debug-hook'),
    // 验收用只读：把主进程收到的外链请求原样读回来（判断点击到底发了什么、协议过没过闸）
    __debugSiteLog: (clear) => ipcRenderer.invoke('__debug-site-log', clear),
    __debugToggle: () => ipcRenderer.invoke('__debug-toggle'),
    __debugShot: (p) => ipcRenderer.invoke('__debug-shot', p),
    __debugSaveB64: (n, b) => ipcRenderer.invoke('__debug-save-b64', n, b)
  } : {}),

  onEvents: (cb) => ipcRenderer.on('events', (_e, d) => cb(d)),
  onData: (cb) => ipcRenderer.on('data', (_e, d) => cb(d)),
  onState: (cb) => ipcRenderer.on('state', (_e, d) => cb(d)),
  onTick: (cb) => ipcRenderer.on('tick', (_e, d) => cb(d)),
  onRefreshNow: (cb) => ipcRenderer.on('refresh-now', () => cb()),
  // index.html 顶层无条件调用它，打包版保留为空函数（不订阅任何东西），否则页面启动会 TypeError
  onDebugCardSize: DEV_HOOKS
    ? ((cb) => ipcRenderer.on('debug-card-size', (_e, d) => cb(d)))
    : (() => {}),
  onUpdateAvailable: (cb) => ipcRenderer.on('update-available', (_e, d) => cb(d)),
  onUpdateProgress: (cb) => ipcRenderer.on('update-progress', (_e, d) => cb(d))
});
