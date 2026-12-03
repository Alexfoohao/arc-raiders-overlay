'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ARC', {
  getState: () => ipcRenderer.invoke('get-state'),
  getEvents: (payload) => ipcRenderer.invoke('get-events', payload),
  getAll: (payload) => ipcRenderer.invoke('get-all', payload),
  setRegion: (r) => ipcRenderer.invoke('set-region', r),
  setPinned: (p) => ipcRenderer.invoke('set-pinned', p),
  setClickThrough: (p) => ipcRenderer.invoke('set-click-through', p),
  setLang: (v) => ipcRenderer.invoke('set-lang', v),
  setOpacity: (v) => ipcRenderer.invoke('set-opacity', v),
  setCalib: (v) => ipcRenderer.invoke('set-calib', v),
  setHotkey: (a) => ipcRenderer.invoke('set-hotkey', a),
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
  setSettingsOpen: (v) => ipcRenderer.invoke('set-settings-open', v),
  setAutoLaunch: (v) => ipcRenderer.invoke('set-auto-launch', v),
  setAutoCheckUpdate: (v) => ipcRenderer.invoke('set-auto-check-update', v),
  setHideOnBlur: (v) => ipcRenderer.invoke('set-hide-on-blur', v),
  setMiddleSpace: (v) => ipcRenderer.invoke('set-middle-space', v),
  setOnboarded: (v) => ipcRenderer.invoke('set-onboarded', v),
  getCursor: () => ipcRenderer.invoke('get-cursor'),
  __debugSetSize: (w, h) => ipcRenderer.invoke('__debug-set-size', w, h),
  __debugHook: () => ipcRenderer.invoke('__debug-hook'),
  __debugToggle: () => ipcRenderer.invoke('__debug-toggle'),

  onEvents: (cb) => ipcRenderer.on('events', (_e, d) => cb(d)),
  onData: (cb) => ipcRenderer.on('data', (_e, d) => cb(d)),
  onState: (cb) => ipcRenderer.on('state', (_e, d) => cb(d)),
  onTick: (cb) => ipcRenderer.on('tick', (_e, d) => cb(d)),
  onRefreshNow: (cb) => ipcRenderer.on('refresh-now', () => cb()),
  onUpdateAvailable: (cb) => ipcRenderer.on('update-available', (_e, d) => cb(d)),
  onUpdateProgress: (cb) => ipcRenderer.on('update-progress', (_e, d) => cb(d))
});
