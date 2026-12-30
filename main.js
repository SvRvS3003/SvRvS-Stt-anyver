// language: JavaScript (Electron main), file: main.js, target: Windows 11
// Alt+Q ixcham Telegram diktant paneli: TinyASR streaming + fokus/kursor saqlangan joyga kiritish.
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
let targetInfo = { top: '0', focus: '0', x: '0', y: '0' };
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
    return { top: p[0] || '0', focus: p[1] || '0', x: p[2] || '0', y: p[3] || '0' };
  } catch {
    return { top: '0', focus: '0', x: '0', y: '0' };
  }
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

// Oynani ekran ichida ushlab, yuqori chetini saqlagan holda balandlikni o'rnatish.
function resizeTo(height) {
  if (!win || win.isDestroyed()) return;
  const h = Math.max(MIN_H, Math.min(MAX_H, Math.round(height)));
  const [w, cur] = win.getSize();
  if (cur === h) return;
  const bounds = win.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  let y = bounds.y;
  if (y + h > area.y + area.height) y = area.y + area.height - h;
  if (y < area.y) y = area.y;
  win.setBounds({ x: bounds.x, y, width: w, height: h });
}

function createWindow() {
  win = new BrowserWindow({
    width: 470,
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

function toggleWindow() {
  if (!win || win.isDestroyed()) createWindow();
  const wasVisible = win.isVisible();
  if (!wasVisible) targetInfo = captureForeground();
  if (wasVisible && win.isFocused()) {
    if (win && !win.isDestroyed()) win.webContents.send('deactivated');
    win.hide();
    stopEngine();
  } else {
    win.show();
    win.focus();
    win.webContents.send('activated', { targetInfo });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (!win.isVisible()) targetInfo = captureForeground();
      win.show();
      win.focus();
      win.webContents.send('activated', { targetInfo });
    }
  });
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
  if (!menuOpen) resizeTo(lastHeight);
});
ipcMain.on('menu-toggle', (e, open) => {
  menuOpen = !!open;
  resizeTo(open ? Math.max(lastHeight, 252) : lastHeight);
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
      ['paste', targetInfo.top, targetInfo.focus, targetInfo.x, targetInfo.y, TMP_TEXT],
      { timeout: 5000 });
  } catch (err) {
    debugLog('paste xatosi:', err.message);
    clipboard.writeText(text);
  }
  win.hide();
  stopEngine();
});
