// language: JavaScript (Electron main), file: main.js, target: Windows 11
// Alt+Q: kursor tepasida ixcham Telegram diktant paneli; Send — kursor turgan joyga Ctrl+V.
const { app, BrowserWindow, globalShortcut, ipcMain, clipboard, screen, session } = require('electron');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const CORE = path.join(ROOT, 'core');
const MODELS = path.join(ROOT, 'models');
const TMP_TEXT = path.join(ROOT, '.send_text.txt');
const DEBUG = !!process.env.STT_DEBUG;

const MIN_H = 118;
const MAX_H = 300;
const WIDTH = 470;
const GAP_CM = 3;              // kursor bilan panel orasidagi masofa (sm)
const CM_PX = 37.795;

function gapPx() {
  const factor = screen.getPrimaryDisplay().scaleFactor || 1;
  return Math.round(GAP_CM * CM_PX * factor);
}

const LANG_MODELS = {
  'uz-Latn': 'uz.tzf',
  'uz-Cyrl': 'uz.tzf',
  'uz-Latin-Russian': 'uz.tzf',
  'en': 'en-ru-uk.tzf',
  'ru': 'en-ru-uk.tzf',
  'uk': 'en-ru-uk.tzf'
};

let win = null;
let engine = null;
let targetInfo = { top: '0', focus: '0', mx: 0, my: 0, cx: 0, cy: 0 };
let anchor = { x: 600, y: 400, gap: 113, growUp: true };
let ready = false;
let menuOpen = false;
let lastHeight = MIN_H;

function debugLog() {
  if (DEBUG) console.log('[dbg]', ...arguments);
}

function captureForeground() {
  try {
    const p = execFileSync(path.join(CORE, 'win_target.exe'), ['capture'], {
      encoding: 'utf8', timeout: 3000
    }).trim().split(/\s+/);
    return {
      top: p[0] || '0', focus: p[1] || '0',
      mx: parseInt(p[2], 10) || 0, my: parseInt(p[3], 10) || 0,
      cx: parseInt(p[4], 10) || 0, cy: parseInt(p[5], 10) || 0,
      cb: parseInt(p[6], 10) || 0
    };
  } catch {
    return { top: '0', focus: '0', mx: 0, my: 0, cx: 0, cy: 0, cb: 0 };
  }
}

function makeAnchor(info) {
  const gap = gapPx();
  if (info.cx || info.cy) {
    return { x: info.cx, y: info.cy, gap, growUp: true };
  }
  if (info.mx || info.my) {
    return { x: info.mx, y: info.my, gap, growUp: true };
  }
  const area = screen.getPrimaryDisplay().workArea;
  return { x: area.x + Math.round(area.width / 2), y: area.y + Math.round(area.height / 2), gap, growUp: true };
}

// Panel kursordan 3 sm masofada: yuqorida joy bo'lsa tepada (yuqoriga o'sadi),
// tepada joy bo'lmasa pastda (pastga o'sadi). Har doim ekran ish maydoni ichida qoladi.
function placePanel() {
  if (!win || win.isDestroyed()) return;
  const h = Math.max(MIN_H, Math.min(MAX_H, Math.round(lastHeight)));
  const w = WIDTH;
  const area = screen.getDisplayMatching({ x: anchor.x, y: anchor.y, width: 1, height: 1 }).workArea;
  const gap = anchor.gap;

  let x = Math.round(anchor.x - w / 2);
  x = Math.max(area.x, Math.min(area.x + area.width - w, x));

  const spaceAbove = (anchor.y - gap) - area.y;
  const spaceBelow = (area.y + area.height) - (anchor.y + gap);
  let y;
  if (spaceAbove >= h) {
    anchor.growUp = true;
    y = anchor.y - gap - h;
  } else if (spaceBelow >= h) {
    anchor.growUp = false;
    y = anchor.y + gap;
  } else if (spaceAbove >= spaceBelow) {
    anchor.growUp = true;
    y = Math.max(area.y, anchor.y - gap - h);
  } else {
    anchor.growUp = false;
    y = Math.min(area.y + area.height - h, anchor.y + gap);
  }
  y = Math.max(area.y, Math.min(area.y + area.height - h, y));
  win.setBounds({ x, y, width: w, height: h });
}

function stopEngine() {
  if (engine) {
    try { engine.stdin.end(); } catch {}
    try { engine.kill(); } catch {}
    engine = null;
  }
  ready = false;
}

function startEngine(lang) {
  stopEngine();
  const model = LANG_MODELS[lang] || 'uz.tzf';
  const args = [
    path.join(MODELS, model),
    path.join(MODELS, 'silero_vad.onnx'),
    path.join(MODELS, 'tinypar.tpar'),
    lang
  ];
  engine = spawn(path.join(CORE, 'stt_stream.exe'), args, {
    cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  engine.stdout.setEncoding('utf8');
  let buf = '';
  engine.stdout.on('data', chunk => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'ready') ready = true;
      if (win && !win.isDestroyed()) win.webContents.send('engine', msg);
    }
  });
  engine.stderr.setEncoding('utf8');
  engine.stderr.on('data', d => debugLog('tinyasr:', d.trim()));
  engine.on('error', err => {
    debugLog('engine error:', err.message);
    ready = false;
    if (win && !win.isDestroyed()) win.webContents.send('engine', { type: 'closed', code: -1 });
  });
  engine.on('exit', code => {
    ready = false;
    if (win && !win.isDestroyed()) win.webContents.send('engine', { type: 'closed', code });
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH,
    height: MIN_H,
    minWidth: 420,
    minHeight: MIN_H,
    maxWidth: 640,
    maxHeight: MAX_H,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: { contextIsolation: false, nodeIntegration: true }
  });
  if (process.env.STT_TEST_MIC) win.loadFile(path.join(ROOT, 'index.html'), { query: { testmic: '1' } });
  else win.loadFile(path.join(ROOT, 'index.html'));
  win.on('closed', () => { win = null; stopEngine(); });
}

function openPanel() {
  targetInfo = captureForeground();
  anchor = makeAnchor(targetInfo);
  lastHeight = MIN_H;
  menuOpen = false;
  placePanel();
  // Fokusni olmasdan ko'rsatamiz: oldingi ilovadagi kursor o'z joyida qoladi.
  win.showInactive();
  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.send('activated', { targetInfo });
}

function toggleWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isVisible()) {
    win.webContents.send('deactivated');
    win.hide();
    stopEngine();
  } else {
    openPanel();
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win && !win.isDestroyed()) openPanel(); });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media'));
    session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media');
    createWindow();
    const ok = globalShortcut.register('Alt+Q', toggleWindow);
    debugLog('Alt+Q royxatga olindi=' + ok);
    if (!ok) globalShortcut.register('Alt+Shift+Q', toggleWindow);
  });
}

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopEngine();
  try { fs.unlinkSync(TMP_TEXT); } catch {}
});

ipcMain.on('debug', (e, m) => debugLog(m));
ipcMain.on('auto-size', (e, height) => {
  lastHeight = Math.max(MIN_H, Math.min(MAX_H, Math.round(height)));
  if (!menuOpen) placePanel();
});
ipcMain.on('menu-toggle', (e, open) => {
  menuOpen = !!open;
  placePanel();
});
ipcMain.on('start', (e, lang) => startEngine(lang));
ipcMain.on('stop', () => {
  if (engine && ready) { try { engine.stdin.end(); } catch {} }
});
ipcMain.on('pcm', (e, ab) => {
  if (engine && ready && !engine.stdin.destroyed) {
    try { engine.stdin.write(Buffer.from(ab)); } catch {}
  }
});
ipcMain.on('hide', () => { win.hide(); stopEngine(); });
ipcMain.on('copy-only', (e, text) => clipboard.writeText(text));
ipcMain.on('submit', (e, text) => {
  try { fs.writeFileSync(TMP_TEXT, text, 'utf8'); } catch { return; }
  try {
    execFileSync(path.join(CORE, 'win_target.exe'),
      ['paste', targetInfo.top, targetInfo.focus,
       String(targetInfo.cx || 0), String(targetInfo.cy || 0), TMP_TEXT],
      { timeout: 5000 });
  } catch (err) {
    debugLog('paste xatosi:', err.message);
    clipboard.writeText(text);
  }
  win.hide();
  stopEngine();
});
