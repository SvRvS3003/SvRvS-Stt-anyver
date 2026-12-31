const { app, BrowserWindow, globalShortcut, ipcMain, clipboard, screen, session } = require('electron');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { pipeline } = require('stream');

const ROOT = __dirname;
const CORE = path.join(ROOT, 'core');
const MODELS = path.join(ROOT, 'models');
const TMP_TEXT = path.join(ROOT, '.send_text.txt');
const LOG_FILE = path.join(ROOT, 'app.log');
const DEBUG = !!process.env.STT_DEBUG;

const MIN_H = 118;
const MAX_H = 300;
const WIDTH = 470;
const GAP_CM = 1;
const CM_PX = 37.795;
const PANEL_INSET = 5;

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

const MODELS_BASE = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/';
const MODEL_GZ = {
  'uz.tzf': 'uz.tzf.gz',
  'en-ru-uk.tzf': 'en-ru-uk.tzf.gz',
  'silero_vad.onnx': 'silero_vad.onnx.gz',
  'tinypar.tpar': 'tinypar.tpar.gz',
  'tinylid.bin': 'tinylid.bin.gz'
};
const REQUIRED_BASE = ['silero_vad.onnx', 'tinypar.tpar'];

let phase = 'idle';
let win = null;
let engine = null;
let startSeq = 0;
let targetInfo = { top: '0', focus: '0', mx: 0, my: 0, cx: 0, cy: 0 };
let anchor = { x: 600, y: 400, gap: 38, growUp: true };
let ready = false;
let menuOpen = false;
let lastHeight = MIN_H;
let fxTimer = null;
let introEndTimer = null;
let menuExtra = 0;
let moveTimer = null;
let outroCaptureStarted = false;

function debugLog() {
  const line = Array.from(arguments).join(' ');
  if (DEBUG) console.log('[dbg]', line);
  try { fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + line + '\n'); } catch {}
}

process.on('uncaughtException', err => {
  debugLog('uncaught: ' + ((err && err.stack) || err));
});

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
  if (info.cx || info.cy) return { x: info.cx, y: info.cy, gap, growUp: true };
  if (info.mx || info.my) return { x: info.mx, y: info.my, gap, growUp: true };
  const area = screen.getPrimaryDisplay().workArea;
  return { x: area.x + Math.round(area.width / 2), y: area.y + Math.round(area.height / 2), gap, growUp: true };
}

function panelGeometry(h) {
  const hh = Math.max(MIN_H, Math.min(MAX_H, Math.round(h)));
  const w = WIDTH;
  const display = screen.getDisplayMatching({ x: anchor.x, y: anchor.y, width: 1, height: 1 });
  const area = display.workArea;
  const gap = anchor.gap;

  let x = Math.round(anchor.x - w / 2);
  x = Math.max(area.x, Math.min(area.x + area.width - w, x));

  const spaceAbove = (anchor.y - gap) - area.y;
  const spaceBelow = (area.y + area.height) - (anchor.y + gap);
  let y;
  if (spaceAbove >= hh) {
    anchor.growUp = true;
    y = anchor.y - gap - hh;
  } else if (spaceBelow >= hh) {
    anchor.growUp = false;
    y = anchor.y + gap;
  } else if (spaceAbove >= spaceBelow) {
    anchor.growUp = true;
    y = Math.max(area.y, anchor.y - gap - hh);
  } else {
    anchor.growUp = false;
    y = Math.min(area.y + area.height - hh, anchor.y + gap);
  }
  y = Math.max(area.y, Math.min(area.y + area.height - hh, y));
  return { x, y, w, h: hh, display };
}

function placePanel() {
  if (!win || win.isDestroyed()) return;
  if (phase === 'intro' || phase === 'outro') return;
  const g = panelGeometry(lastHeight);
  const b = g.display.bounds;

  const extra = menuOpen ? menuExtra : 0;
  const h = g.h + extra;
  const y = extra ? Math.max(b.y, Math.min(g.y, b.y + b.height - h)) : g.y;
  win.setBounds({ x: g.x, y, width: g.w, height: h });
  debugLog('placePanel extra=' + extra + ' bounds=' + JSON.stringify({ x: g.x, y, w: g.w, h }));

  win.webContents.send('panel-abs', extra ? {
    x: PANEL_INSET, y: PANEL_INSET,
    w: g.w - PANEL_INSET * 2, h: g.h - PANEL_INSET * 2, inset: PANEL_INSET
  } : null);
}

function fxContext() {
  const g = panelGeometry(lastHeight);
  const b = g.display.bounds;
  return {
    panel: { x: g.x - b.x + PANEL_INSET, y: g.y - b.y + PANEL_INSET, w: g.w - PANEL_INSET * 2, h: g.h - PANEL_INSET * 2, inset: PANEL_INSET },
    screen: { x: b.x, y: b.y, w: b.width, h: b.height }
  };
}

function enterFx() {
  const ctx = fxContext();
  win.setIgnoreMouseEvents(true);
  win.setBounds({ x: ctx.screen.x, y: ctx.screen.y, width: ctx.screen.w, height: ctx.screen.h });
  return ctx;
}

function leaveFx() {
  win.setIgnoreMouseEvents(false);
  const g = panelGeometry(lastHeight);
  win.setBounds({ x: g.x, y: g.y, width: g.w, height: g.h });
}

function syncAnchorFromWindow() {
  if (!win || win.isDestroyed() || phase !== 'open') return;
  const b = win.getBounds();
  const extra = menuOpen ? menuExtra : 0;
  anchor = {
    x: Math.round(b.x + b.width / 2),
    y: anchor.growUp ? b.y + b.height - extra + anchor.gap : b.y - anchor.gap,
    gap: anchor.gap,
    growUp: anchor.growUp
  };
}

function stopEngine() {
  const old = engine;
  engine = null;
  ready = false;
  if (old) {
    try { old.stdin.end(); } catch {}
    try { old.kill(); } catch {}
  }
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
  const child = spawn(path.join(CORE, 'stt_stream.exe'), args, {
    cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  engine = child;
  child.stdout.setEncoding('utf8');
  let buf = '';
  child.stdout.on('data', chunk => {
    if (engine !== child) return;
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
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', d => debugLog('tinyasr:', d.trim()));
  child.on('error', err => {
    if (engine !== child) return;
    debugLog('engine error:', err.message);
    ready = false;
    if (win && !win.isDestroyed()) win.webContents.send('engine', { type: 'closed', code: -1 });
  });
  child.on('exit', code => {
    if (engine !== child) return;
    debugLog('engine exit code=' + code);
    ready = false;
    if (win && !win.isDestroyed()) win.webContents.send('engine', { type: 'closed', code });
  });
}

const modelJobs = new Map();

function sendModelProgress(info) {
  if (win && !win.isDestroyed()) win.webContents.send('model-progress', info);
}

function sendModelDone(lang, error) {
  if (win && !win.isDestroyed()) win.webContents.send('model-done', { lang, error: error || null });
}

function fileOk(p) {
  try { return fs.statSync(p).size > 0; } catch { return false; }
}

function downloadFile(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'SvRvS-Stt-anyver' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects >= 6) return reject(new Error('juda ko\'p yo\'naltirish'));
        const next = new URL(res.headers.location, url).toString();
        return resolve(downloadFile(next, dest, onProgress, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
      let received = 0, lastAt = 0;
      res.on('data', chunk => {
        received += chunk.length;
        const now = Date.now();
        if (now - lastAt >= 80) {
          lastAt = now;
          onProgress({ received, total });
        }
      });
      pipeline(res, fs.createWriteStream(dest), err => {
        if (err) return reject(err);
        onProgress({ received, total: total || received });
        resolve();
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('tarmoq vaqti tugadi')));
  });
}

function gzUncompressedSize(gzPath) {
  try {
    const fd = fs.openSync(gzPath, 'r');
    const st = fs.fstatSync(fd);
    let size = 0;
    if (st.size >= 4) {
      const b = Buffer.alloc(4);
      fs.readSync(fd, b, 0, 4, st.size - 4);
      size = b.readUInt32LE(0);
    }
    fs.closeSync(fd);
    return size;
  } catch { return 0; }
}

function extractGz(gzPath, dst, onProgress) {
  return new Promise((resolve, reject) => {
    const tmp = dst + '.part';
    const total = gzUncompressedSize(gzPath);
    let written = 0, lastAt = 0;
    const gun = zlib.createGunzip();
    gun.on('data', chunk => {
      written += chunk.length;
      const now = Date.now();
      if (now - lastAt >= 80) {
        lastAt = now;
        onProgress({ received: written, total: total || written });
      }
    });
    pipeline(fs.createReadStream(gzPath), gun, fs.createWriteStream(tmp), err => {
      if (err) {
        try { fs.unlinkSync(tmp); } catch {}
        return reject(err);
      }
      onProgress({ received: written, total: total || written });
      try {
        try { fs.unlinkSync(dst); } catch {}
        fs.renameSync(tmp, dst);
      } catch (e) { return reject(e); }
      resolve();
    });
  });
}

function ensureModels(lang) {
  if (modelJobs.has(lang)) return modelJobs.get(lang);
  const job = (async () => {
    try { fs.mkdirSync(MODELS, { recursive: true }); } catch {}
    const files = [LANG_MODELS[lang] || 'uz.tzf', ...REQUIRED_BASE];
    for (let i = 0; i < files.length; i++) {
      const name = files[i];
      const dst = path.join(MODELS, name);
      const gz = dst + '.gz';
      if (fileOk(dst)) continue;
      const base = { lang, file: name, index: i, count: files.length };
      if (!fileOk(gz)) {
        const url = MODELS_BASE + (MODEL_GZ[name] || (name + '.gz'));
        debugLog('model yuklanmoqda: ' + url);
        sendModelProgress({ ...base, phase: 'download', percent: 0, receivedMB: 0, totalMB: 0 });
        await downloadFile(url, gz, p => {
          sendModelProgress({
            ...base, phase: 'download',
            percent: p.total ? Math.min(100, p.received / p.total * 100) : 0,
            receivedMB: p.received / 1048576, totalMB: p.total / 1048576
          });
        });
        debugLog('model yuklandi: ' + name + ' ' + (fs.statSync(gz).size / 1048576).toFixed(2) + 'MB');
      }
      sendModelProgress({ ...base, phase: 'extract', percent: 0, receivedMB: 0, totalMB: 0 });
      await extractGz(gz, dst, p => {
        sendModelProgress({
          ...base, phase: 'extract',
          percent: p.total ? Math.min(100, p.received / p.total * 100) : 0,
          receivedMB: p.received / 1048576, totalMB: p.total / 1048576
        });
      });
      debugLog('model tayyor: ' + name);
    }
    return true;
  })();
  modelJobs.set(lang, job);
  job.then(() => modelJobs.delete(lang), () => modelJobs.delete(lang));
  return job;
}

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH,
    height: MIN_H,
    minWidth: 420,
    minHeight: MIN_H,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: { contextIsolation: false, nodeIntegration: true, backgroundThrottling: false }
  });
  win.webContents.on('console-message', (e, level, message, line, sourceId) => {
    if (level >= 3) {
      console.log('[renderer]', message, '(' + sourceId + ':' + line + ')');
      debugLog('renderer-xato: ' + message + ' (' + sourceId + ':' + line + ')');
    }
  });
  win.webContents.on('did-fail-load', (e, code, desc) => {
    console.log('[load-fail]', code, desc);
    debugLog('load-fail ' + code + ' ' + desc);
  });

  win.on('move', () => {
    if (phase !== 'open') return;
    clearTimeout(moveTimer);
    moveTimer = setTimeout(syncAnchorFromWindow, 70);
  });
  if (process.env.STT_TEST_MIC) win.loadFile(path.join(ROOT, 'index.html'), { query: { testmic: '1' } });
  else win.loadFile(path.join(ROOT, 'index.html'));
  win.on('closed', () => {
    win = null; stopEngine(); phase = 'idle'; clearTimeout(fxTimer); fxTimer = null;
  });
}

function clearFxTimer() {
  clearTimeout(fxTimer); fxTimer = null;
  clearTimeout(introEndTimer); introEndTimer = null;
}

function openPanel() {
  if (phase === 'intro' || phase === 'open') return;
  if (!win || win.isDestroyed()) createWindow();
  clearFxTimer();

  if (phase === 'outro') { leaveFx(); win.hide(); stopEngine(); }

  targetInfo = captureForeground();
  anchor = makeAnchor(targetInfo);
  lastHeight = MIN_H;
  menuOpen = false;
  phase = 'intro';
  debugLog('openPanel target=' + JSON.stringify(targetInfo) + ' anchor=' + JSON.stringify(anchor));

  const ctx = fxContext();
  win.webContents.send('fx-intro-prepare', ctx);
  fxTimer = setTimeout(beginIntroFx, 70);
}

let introCtx = null;

function beginIntroFx() {
  if (phase !== 'intro') return;
  clearFxTimer();
  const ctx = fxContext();
  introCtx = ctx;

  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.setBounds({ x: ctx.screen.x, y: ctx.screen.y, width: ctx.screen.w, height: ctx.screen.h });
  win.showInactive();
  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.send('fx-intro-show');
  fxTimer = setTimeout(capturePanelIntro, 500);
}

async function capturePanelIntro() {
  if (phase !== 'intro' || !introCtx) return;
  clearFxTimer();
  const ctx = introCtx;
  let img = null;
  try {
    const native = await win.webContents.capturePage({
      x: ctx.panel.x, y: ctx.panel.y, width: ctx.panel.w, height: ctx.panel.h
    });
    if (!native.isEmpty()) img = native.toDataURL();
  } catch (err) { debugLog('capture xato: ' + err.message); }
  if (!win || win.isDestroyed()) return;
  if (img) win.webContents.send('fx-intro', { ...ctx, img });
  else win.webContents.send('fx-intro', ctx);
  debugLog('fx-intro ' + (img ? ('img ' + img.length + 'b') : 'img yoq') + ' ' + JSON.stringify(ctx.panel));

  introEndTimer = setTimeout(sendIntroEnd, 1600);
}

function sendIntroEnd() {
  if (phase !== 'intro') return;
  clearFxTimer();
  debugLog('fx-intro-end yuborildi');
  phase = 'open';
  win.webContents.send('fx-intro-end');

  fxTimer = setTimeout(() => { if (phase === 'open') leaveFx(); }, 250);
}

function finishOutro() {
  clearFxTimer();
  if (win && !win.isDestroyed()) {
    win.setOpacity(0);
    win.setIgnoreMouseEvents(false);
    const g = panelGeometry(lastHeight);
    win.setBounds({ x: g.x, y: g.y, width: g.w, height: g.h });
    win.hide();
  }
  stopEngine();
  phase = 'idle';
  outroCaptureStarted = false;
  debugLog('outro tugadi');
}

function startOutro() {
  if (phase !== 'open') return;
  if (!win || win.isDestroyed() || !win.isVisible()) { phase = 'idle'; return; }
  clearFxTimer();
  phase = 'outro';
  outroCaptureStarted = false;
  win.setOpacity(0);
  debugLog('startOutro');

  win.webContents.send('fx-outro-prepare');
  fxTimer = setTimeout(() => {
    if (phase === 'outro' && win && !win.isDestroyed()) {
      debugLog('fx-outro-ready timeout, fallback');
      beginOutroFx();
    }
  }, 700);
}

function currentFxContext() {
  const b = win.getBounds();
  const d = screen.getDisplayMatching(b);
  const db = d.bounds;
  return {
    panel: {
      x: b.x - db.x + PANEL_INSET, y: b.y - db.y + PANEL_INSET,
      w: b.width - PANEL_INSET * 2, h: b.height - PANEL_INSET * 2, inset: PANEL_INSET
    },
    screen: { x: db.x, y: db.y, w: db.width, h: db.height }
  };
}

async function beginOutroFx() {
  if (phase !== 'outro' || !win) return;
  if (outroCaptureStarted) return;
  outroCaptureStarted = true;
  clearFxTimer();
  if (menuOpen) { menuOpen = false; menuExtra = 0; }

  const g = panelGeometry(lastHeight);
  win.setOpacity(0);
  win.setBounds({ x: g.x, y: g.y, width: g.w, height: g.h });
  win.webContents.send('panel-abs', null);

  await new Promise(resolve => setTimeout(resolve, 40));
  if (phase !== 'outro' || win.isDestroyed()) return;

  const ctx = currentFxContext();
  let img = null;
  try {
    const native = await win.webContents.capturePage({
      x: PANEL_INSET, y: PANEL_INSET,
      width: ctx.panel.w, height: ctx.panel.h
    });
    if (!native.isEmpty()) img = native.toDataURL();
  } catch (err) { debugLog('outro capture xato: ' + err.message); }
  if (phase !== 'outro' || !win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(true);
  win.setBounds({ x: ctx.screen.x, y: ctx.screen.y, width: ctx.screen.w, height: ctx.screen.h });
  win.webContents.send('fx-outro', img ? { ...ctx, img } : ctx);
  debugLog('fx-outro ' + (img ? ('img ' + img.length + 'b') : 'img yoq') + ' ' + JSON.stringify(ctx.panel));
  fxTimer = setTimeout(finishOutro, 1600);
}

function cancelIntro() {
  clearFxTimer();
  leaveFx();
  if (win && !win.isDestroyed()) {
    win.webContents.send('fx-abort');
    win.hide();
  }
  stopEngine();
  phase = 'idle';
  debugLog('intro bekor qilindi');
}

let lastToggle = 0;
function toggleWindow() {
  const now = Date.now();
  if (now - lastToggle < 300) { debugLog('toggle debounce'); return; }
  lastToggle = now;
  if (!win || win.isDestroyed()) createWindow();
  debugLog('toggle phase=' + phase);
  if (phase === 'idle') openPanel();
  else if (phase === 'open') startOutro();
  else if (phase === 'intro') cancelIntro();

}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (phase === 'idle') openPanel(); });
  app.whenReady().then(() => {
    try {
      if (fs.statSync(LOG_FILE).size > 500000) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    } catch {}
    debugLog('boot electron=' + process.versions.electron + ' pid=' + process.pid);
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media'));
    session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media');
    createWindow();
    const ok = globalShortcut.register('Alt+Q', toggleWindow);
    debugLog('Alt+Q royxatga olindi=' + ok);
    if (!ok) {
      const ok2 = globalShortcut.register('Alt+Shift+Q', toggleWindow);
      debugLog('Alt+Shift+Q zaxira royxatga olindi=' + ok2);
    }
  });
}

app.on('will-quit', () => {
  debugLog('quit');
  globalShortcut.unregisterAll();
  stopEngine();
  try { fs.unlinkSync(TMP_TEXT); } catch {}
});

ipcMain.on('debug', (e, m) => debugLog(m));
ipcMain.on('auto-size', (e, height) => {
  lastHeight = Math.max(MIN_H, Math.min(MAX_H, Math.round(height)));
  if (!menuOpen) placePanel();
});
ipcMain.on('menu-toggle', (e, open, extra) => {
  menuOpen = !!open;
  menuExtra = open ? Math.max(0, Math.round(extra || 0)) : 0;
  placePanel();
});
ipcMain.on('fx-intro-prepared', () => beginIntroFx());
ipcMain.on('fx-capture-ready', () => capturePanelIntro());
ipcMain.on('fx-intro-shown', () => {
  if (phase === 'intro' && win && !win.isDestroyed()) win.setOpacity(1);
});
ipcMain.on('fx-intro-done', () => sendIntroEnd());
ipcMain.on('fx-intro-acked', () => {
  if (phase !== 'open') return;
  clearFxTimer();
  debugLog('fx-intro-acked -> leaveFx');
  leaveFx();
});
ipcMain.on('fx-outro-shown', () => {
  if (phase !== 'outro' || !win || win.isDestroyed()) return;
  win.setOpacity(1);
});
ipcMain.on('fx-outro-prepared', () => beginOutroFx());
ipcMain.on('fx-outro-ready', (e, height) => {
  if (phase !== 'outro') return;
  const h = Math.max(MIN_H, Math.min(MAX_H, Math.round(Number(height) || lastHeight)));
  lastHeight = h;
  beginOutroFx();
});
ipcMain.on('fx-outro-done', () => {
  if (phase !== 'outro') return;
  debugLog('fx-outro-done');
  finishOutro();
  if (win && !win.isDestroyed()) win.webContents.send('fx-outro-end');
});
ipcMain.on('request-close', () => startOutro());
ipcMain.on('start', (e, lang) => {
  const seq = ++startSeq;
  ensureModels(lang).then(() => {
    sendModelDone(lang, null);
    if (seq !== startSeq) return;
    startEngine(lang);
  }).catch(err => {
    const msg = (err && err.message) || String(err);
    debugLog('model xatosi: ' + msg);
    sendModelDone(lang, msg);
    if (seq !== startSeq) return;
    if (win && !win.isDestroyed()) win.webContents.send('engine', { type: 'closed', code: -2 });
  });
});
ipcMain.on('prepare-lang', (e, lang) => {
  const seq = ++startSeq;
  ensureModels(lang).then(() => {
    debugLog('til tayyor: ' + lang + ' seq=' + seq + '/' + startSeq);
    sendModelDone(lang, null);
  }).catch(err => {
    const msg = (err && err.message) || String(err);
    debugLog('til modeli xatosi: ' + lang + ' ' + msg);
    sendModelDone(lang, msg);
  });
});
ipcMain.on('stop', () => {
  startSeq++;
  if (engine && ready) { try { engine.stdin.end(); } catch {} }
});
ipcMain.on('pcm', (e, ab) => {
  if (engine && ready && !engine.stdin.destroyed) {
    try { engine.stdin.write(Buffer.from(ab)); } catch {}
  }
});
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
  clearFxTimer();
  leaveFx();
  phase = 'idle';
  win.hide();
  stopEngine();
});
