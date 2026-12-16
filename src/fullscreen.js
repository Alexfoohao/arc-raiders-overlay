'use strict';

// ============ 全屏兼容 ============
// 问题：ARC Raiders 默认用「独占全屏」，它会独占显卡输出通道。
//   - uiohook 的低层键鼠钩子收不到事件 → 「空格+中键」失效
//   - 任何普通窗口（包括置顶浮窗）都盖不到它上面 → 就算唤起了也看不见
// 结论：唯一 100% 可靠的方案是让游戏用「无边框全屏」。画面、帧数、分辨率完全一样，
//   但它是一个普通窗口，浮窗能稳定盖上去，全局热键也照常工作。
//
// 用户要求安装即用，不许自己进游戏改设置，所以这里直接改游戏的配置文件：
//   %LOCALAPPDATA%\PioneerGame\Saved\Config\WindowsClient\GameUserSettings.ini
//   [/Script/Engine.GameUserSettings]
//   FullscreenMode=0   ← 独占全屏（默认）
//                  1   ← 无边框全屏（我们要的）
//                  2   ← 窗口化
//
// 安全边界（必须守住）：
//   1. 游戏运行中绝不写文件。UE 在退出时会用内存里的设置覆盖写回文件，
//      运行中改等于白改，还可能被游戏判定为外部篡改。只在「确认没在跑」时动手。
//   2. 只改这三个键，其余内容逐字节保留（含 BOM、CRLF、注释、顺序）。
//   3. 动手前先备份，保留最近 3 份。
//   4. 文件不存在就什么都不做（游戏没装 / 没运行过），不自己造 ini。

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const CFG_TAIL = ['PioneerGame', 'Saved', 'Config', 'WindowsClient', 'GameUserSettings.ini'];
const SECTION = '/script/engine.gameusersettings';
// 这三处任何一个还停在 0（独占全屏），游戏就会按独占全屏起。
// 只改 FullscreenMode 不够：部分版本以 LastConfirmed / Preferred 为准。
const KEYS = ['FullscreenMode', 'LastConfirmedFullscreenMode', 'PreferredFullscreenMode'];
const GAME_EXE = 'PioneerGame.exe';
const MAX_BACKUPS = 3;

// 游戏可能装在别的盘、或用重定向的 LOCALAPPDATA，所以给几个候选位置兜底。
// ARC_UE_CONFIG 允许显式指定 ini 路径（便携版 / 自测隔离用），优先级最高。
function candidatePaths() {
  const out = [];
  if (process.env.ARC_UE_CONFIG) out.push(process.env.ARC_UE_CONFIG);
  const la = process.env.LOCALAPPDATA;
  const lu = process.env.USERPROFILE;
  if (la) out.push(path.join(la, ...CFG_TAIL));
  if (lu) out.push(path.join(lu, 'AppData', 'Local', ...CFG_TAIL));
  return [...new Set(out)];
}

function configPath() {
  for (const p of candidatePaths()) {
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return null;
}

// 预留位置：游戏还没运行过、目录不存在时，返回它能长出来的那个路径（用于状态显示）
function expectedPath() {
  return configPath() || candidatePaths()[0] || '';
}

// ---------- ini 解析 / 改写 ----------
// 逐行处理，只碰目标键，其余原样带过。返回 { text, before, after, changed, missingSection }
function patchIni(text) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let section = '';
  let seenSection = false;
  let sectionEnd = -1;          // 目标 section 结束位置（下一个 section 行或文件尾）
  const before = {};
  const after = {};
  const out = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sec = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sec) {
      section = sec[1].trim().toLowerCase();
      if (section === SECTION) seenSection = true;
      out.push(line);
      continue;
    }
    if (section !== SECTION) { out.push(line); continue; }

    const kv = line.match(/^(\s*)([A-Za-z0-9_.]+)\s*=\s*(.*?)(\s*)$/);
    if (!kv || !KEYS.includes(kv[2])) { out.push(line); continue; }

    const key = kv[2];
    const val = kv[3].trim();
    before[key] = val;
    // 已经是任意非 0 值就保留——窗口化(2)也能盖住浮窗，不强行拉回无边框(1)。
    if (val !== '0') { after[key] = val; out.push(line); continue; }
    after[key] = '1';
    out.push(kv[1] + key + '=1' + kv[4]);
  }

  // 记录目标 section 的末尾：从后往前第一个属于该 section 的行
  if (seenSection) {
    let sec = '';
    for (let i = 0; i < out.length; i++) {
      const m = out[i].match(/^\s*\[([^\]]+)\]\s*$/);
      if (m) { sec = m[1].trim().toLowerCase(); continue; }
      if (sec === SECTION) sectionEnd = i;
    }
  }

  // section 在、但整段没有 FullscreenMode 时补一行（绝不新建文件）
  let inserted = false;
  if (seenSection && !('FullscreenMode' in before) && sectionEnd >= 0) {
    out.splice(sectionEnd + 1, 0, 'FullscreenMode=1');
    before.FullscreenMode = null;
    after.FullscreenMode = '1';
    inserted = true;
  }

  const changed = Object.keys(after).some(k => String(before[k]) !== String(after[k]));
  return {
    text: out.join(eol),
    before, after, changed, inserted,
    missingSection: !seenSection
  };
}

// 读当前显示模式：0 独占 / 1 无边框 / 2 窗口化 / null 未知
function readMode(text) {
  const m = text.match(/^\s*FullscreenMode\s*=\s*([0-9]+)/m);
  if (!m) return null;
  return Number(m[1]);
}

function modeLabel(m) {
  if (m === 0) return 'exclusive';
  if (m === 1) return 'borderless';
  if (m === 2) return 'windowed';
  return 'unknown';
}

function backup(file) {
  const dir = path.dirname(file);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `GameUserSettings.ini.arcbak-${stamp}`);
  fs.copyFileSync(file, dest);
  // 只留最近 3 份
  try {
    const olds = fs.readdirSync(dir)
      .filter(n => n.startsWith('GameUserSettings.ini.arcbak-'))
      .map(n => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const o of olds.slice(MAX_BACKUPS)) {
      try { fs.unlinkSync(path.join(dir, o.n)); } catch {}
    }
  } catch {}
  return dest;
}

// 写盘不用 fs.writeFileSync 的自动编码：必须原样保住 BOM。
// 带 BOM 的 ini 用 UTF8 无 BOM 重写会让 UE 读成乱码 → 设置全丢。
function writeRaw(file, text) {
  const buf = Buffer.from(text, 'utf8');
  fs.writeFileSync(file, buf);
}

// 主入口：把游戏改成无边框全屏。
// 返回结构统一为 { ok, reason, ... }，reason 用于界面提示，不抛异常。
function ensureBorderless(opts) {
  const force = !!(opts && opts.force);
  const p = configPath();
  if (!p) {
    return { ok: false, reason: 'no-config', path: expectedPath() };
  }
  let raw;
  try {
    raw = fs.readFileSync(p, 'utf8');
  } catch (e) {
    return { ok: false, reason: 'read-failed', path: p, err: String(e && e.message || e) };
  }

  const hadBom = raw.charCodeAt(0) === 0xFEFF;
  const body = hadBom ? raw.slice(1) : raw;
  const r = patchIni(body);

  if (r.missingSection) {
    return { ok: false, reason: 'no-section', path: p, mode: null };
  }
  if (!r.changed && !force) {
    return { ok: true, reason: 'already-borderless', path: p, mode: readMode(body), changed: false };
  }
  if (!r.changed && force) {
    return { ok: true, reason: 'already-borderless', path: p, mode: readMode(body), changed: false };
  }

  let bak = null;
  try {
    bak = backup(p);
  } catch (e) {
    return { ok: false, reason: 'backup-failed', path: p, err: String(e && e.message || e) };
  }

  try {
    writeRaw(p, (hadBom ? '\ufeff' : '') + r.text);
  } catch (e) {
    return { ok: false, reason: 'write-failed', path: p, err: String(e && e.message || e), backup: bak };
  }

  // 写完复读一遍确认真的落盘（不信任自己的返回值）
  let verify = null;
  try {
    const check = fs.readFileSync(p, 'utf8');
    verify = readMode(check.charCodeAt(0) === 0xFEFF ? check.slice(1) : check);
  } catch {}

  return {
    ok: verify === 1,
    reason: verify === 1 ? 'patched' : 'verify-failed',
    path: p, mode: verify, changed: true, backup: bak,
    before: r.before, after: r.after
  };
}

// ---------- 游戏是否在运行 ----------
// 只读查询，不动游戏进程。用 tasklist 列进程比 WMI 快一个量级。
function isGameRunning(cb) {
  execFile('tasklist', ['/FI', `IMAGENAME eq ${GAME_EXE}`, '/NH'], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
    if (err) return cb(null); // 查不出来就返回 null（未知），调用方按「不动手」处理
    cb(new RegExp(GAME_EXE.replace('.', '\\.'), 'i').test(String(stdout || '')));
  });
}

// 状态快照：给设置页显示用
function status() {
  const p = configPath();
  if (!p) return { installed: false, path: expectedPath(), mode: null, label: 'unknown' };
  let text = '';
  try {
    text = fs.readFileSync(p, 'utf8');
  } catch {
    return { installed: false, path: p, mode: null, label: 'unknown' };
  }
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const m = readMode(text);
  return { installed: true, path: p, mode: m, label: modeLabel(m) };
}

module.exports = {
  configPath, expectedPath, patchIni, readMode, modeLabel,
  ensureBorderless, isGameRunning, status,
  GAME_EXE, KEYS, SECTION
};
