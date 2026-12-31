const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const panel = $('panel'), editor = $('editor'), langSelect = $('langSelect'), menu = $('settingsMenu');

const fx = (() => {
  const canvas = document.getElementById('fx');
  const ctx = canvas.getContext('2d');
  const COLORS = ['rgb(94,179,246)', 'rgb(51,144,236)', 'rgb(196,226,255)', 'rgb(234,244,255)'];
  const STIFF = 220;
  const DAMP = 30;
  const FADE_MS = 140;
  const NEAR = 2.5;
  const STEP = 1;
  let W = 0, H = 0, dpr = 1;
  let parts = [];
  let ip = null, op = null;
  let raf = 0;
  let mode = 'idle';
  let t0 = 0;
  let lastFrame = 0;
  let revealed = false;
  let revealStart = 0;
  let introImg = null;
  let introRect = null;
  let frameCount = 0;

  function setSize(w, h) {
    W = Math.max(1, Math.round(w)); H = Math.max(1, Math.round(h));
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function samplePoint(r) {
    const rad = 16;
    for (let k = 0; k < 40; k++) {
      const x = r.x + Math.random() * r.w;
      const y = r.y + Math.random() * r.h;
      const dx = Math.max(r.x + rad - x, 0, x - (r.x + r.w - rad));
      const dy = Math.max(r.y + rad - y, 0, y - (r.y + r.h - rad));
      if (dx * dx + dy * dy <= rad * rad) return { x, y };
    }
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }

  let buf = null, buf32 = null, bw = 0, bh = 0, rx = 0, ry = 0;
  function setRegion(x, y, w, h) {
    x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
    w = Math.max(1, Math.min(Math.ceil(w), Math.round(W) - x));
    h = Math.max(1, Math.min(Math.ceil(h), Math.round(H) - y));
    rx = x; ry = y;
    const pw = Math.max(1, Math.ceil(w * dpr)), ph = Math.max(1, Math.ceil(h * dpr));
    if (!buf || bw !== pw || bh !== ph) {
      bw = pw; bh = ph;
      buf = ctx.createImageData(pw, ph);
      buf32 = new Uint32Array(buf.data.buffer);
    }
  }
  function putPx(x, y, c32, a) {
    const ix = ((x - rx) * dpr) | 0, iy = ((y - ry) * dpr) | 0;
    if (ix < 0 || iy < 0 || ix >= bw || iy >= bh) return;
    buf32[iy * bw + ix] = (a << 24) | (c32 & 0xffffff);
  }
  function flushBuf() {
    ctx.putImageData(buf, Math.floor(rx * dpr), Math.floor(ry * dpr));
  }

  function dot(x, y, radius, color, alpha) {
    if (alpha <= 0.01) return;
    if (x < -20 || y < -20 || x > W + 20 || y > H + 20) return;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 6.2831853);
    ctx.fill();
  }

  function count(r) {
    return Math.round(Math.max(380, Math.min(900, r.w * r.h / 60)));
  }

  function pixelsFromImage(pr, img, done) {
    const w = Math.max(1, Math.round(pr.w)), h = Math.max(1, Math.round(pr.h));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    let d;
    try { d = g.getImageData(0, 0, w, h).data; } catch { done(null); return; }
    const r = STEP / 2;
    let cnt = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] >= 16) cnt++;
    const xs = new Float32Array(cnt), ys = new Float32Array(cnt);
    const cols = new Uint32Array(cnt), al = new Float32Array(cnt);
    let k = 0;
    for (let y = 0; y < h; y += STEP) {
      for (let x = 0; x < w; x += STEP) {
        const i = (y * w + x) * 4;
        const a = d[i + 3];
        if (a < 16) continue;
        xs[k] = pr.x + x + r; ys[k] = pr.y + y + r;
        cols[k] = (d[i + 2] << 16) | (d[i + 1] << 8) | d[i];
        al[k] = a / 255;
        k++;
      }
    }
    done({ n: cnt, xs, ys, cols, a: al });
  }

  function intro(pr, scr, imgUrl) {
    cancelAnimationFrame(raf);
    setSize(scr ? scr.w : window.innerWidth, scr ? scr.h : window.innerHeight);
    panel.style.opacity = '0';
    const start = pix => {

      setRegion(pr.x - pr.w * 0.15 - 40, pr.y - pr.h * 0.65 - 40, pr.w * 1.3 + 80, pr.h * 2.3 + 80);
      const pcx = pr.x + pr.w / 2, pcy = pr.y + pr.h / 2;
      if (pix) {
        const n = pix.n;
        const x = new Float32Array(n), y = new Float32Array(n);
        const vx = new Float32Array(n), vy = new Float32Array(n);
        const delay = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const ang = Math.random() * 6.2831853;
          const rr = 0.25 + Math.random() * 0.85;
          x[i] = pcx + Math.cos(ang) * pr.w * 0.55 * rr;
          y[i] = pcy + Math.sin(ang) * pr.h * 0.95 * rr;
          vx[i] = (Math.random() - 0.5) * 130;
          vy[i] = (Math.random() - 0.5) * 130;
          delay[i] = ((pix.xs[i] - pr.x) / pr.w) * 0.10 + Math.random() * 0.06;
        }
        ip = { n, tx: pix.xs, ty: pix.ys, x, y, vx, vy, delay, a: pix.a, col: pix.cols };
        parts = [];
      } else {
        ip = null;
        const n = count(pr);
        parts = [];
        for (let i = 0; i < n; i++) {
          const ang = Math.random() * 6.2831853;
          const rr = 0.25 + Math.random() * 0.85;
          const p = samplePoint(pr);
          parts.push({
            tx: p.x, ty: p.y,
            x: pcx + Math.cos(ang) * pr.w * 0.55 * rr,
            y: pcy + Math.sin(ang) * pr.h * 0.95 * rr,
            vx: (Math.random() - 0.5) * 130,
            vy: (Math.random() - 0.5) * 130,
            delay: ((p.x - pr.x) / pr.w) * 0.10 + Math.random() * 0.06,
            r: 1 + Math.random() * 1.7,
            color: COLORS[(Math.random() * COLORS.length) | 0],
            a: 1,
            age: 0
          });
        }
      }
      mode = 'intro';
      t0 = performance.now();
      lastFrame = t0;
      frameCount = 0;
      slowFrames = 0; maxGap = 0;
      revealed = false;
      revealStart = 0;
      loop();
    };
    introImg = null;
    introRect = pr;
    if (!imgUrl) { start(null); return; }
    const img = new Image();
    img.onload = () => { introImg = img; pixelsFromImage(pr, img, start); };
    img.onerror = () => start(null);
    img.src = imgUrl;
  }

  function outro(pr, scr, imgUrl) {
    cancelAnimationFrame(raf);
    setSize(scr ? scr.w : window.innerWidth, scr ? scr.h : window.innerHeight);
    const start = pix => {

      const M = 460;
      setRegion(pr.x - M, pr.y - M, pr.w + M * 2, pr.h + M * 2);
      const cx = pr.x + pr.w / 2, cy = pr.y + pr.h / 2;
      if (pix) {
        const n = pix.n;
        const svx = new Float32Array(n), svy = new Float32Array(n);
        const delay = new Float32Array(n), dur = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const ang = Math.atan2(pix.ys[i] - cy, pix.xs[i] - cx) + (Math.random() - 0.5) * 1.2;
          const speed = 280 + Math.random() * 950;
          svx[i] = Math.cos(ang) * speed;
          svy[i] = Math.sin(ang) * speed;
          delay[i] = Math.random() * 70;
          dur[i] = 360 + Math.random() * 280;
        }
        op = { n, sx: pix.xs, sy: pix.ys, svx, svy, delay, dur, a: pix.a, col: pix.cols };
        parts = [];
      } else {
        op = null;
        const n = count(pr);
        parts = [];
        for (let i = 0; i < n; i++) {
          const p = samplePoint(pr);
          const ang = Math.atan2(p.y - cy, p.x - cx) + (Math.random() - 0.5) * 1.2;
          const speed = 280 + Math.random() * 950;
          parts.push({
            x: p.x, y: p.y,
            vx: Math.cos(ang) * speed,
            vy: Math.sin(ang) * speed,
            delay: Math.random() * 70,
            dur: 360 + Math.random() * 280,
            r: 1 + Math.random() * 1.7,
            color: COLORS[(Math.random() * COLORS.length) | 0],
            a: 1
          });
        }
      }
      mode = 'outro';
      t0 = performance.now();
      lastFrame = t0;
      frameCount = 0; slowFrames = 0; maxGap = 0;
      panel.style.opacity = '0';
      loop();
    };
    if (!imgUrl) { start(null); return; }
    const img = new Image();
    img.onload = () => pixelsFromImage(pr, img, start);
    img.onerror = () => start(null);
    img.src = imgUrl;
  }

  function abort() {
    cancelAnimationFrame(raf);
    raf = 0;
    mode = 'idle';
    parts = [];
    ip = null; op = null;
    ctx.clearRect(0, 0, W, H);
    panel.style.opacity = '0';
  }

  let slowFrames = 0, maxGap = 0;
  function loop() {
    const now = performance.now();
    const rawGap = now - lastFrame;
    if (rawGap > 34) { slowFrames++; if (rawGap > maxGap) maxGap = rawGap; }
    const dt = Math.min(0.033, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    ctx.clearRect(0, 0, W, H);
    let done = false;

    if (mode === 'intro') {
      frameCount++;
      const age = (now - t0) / 1000;

      let near = 0;
      const near2 = NEAR * NEAR;
      const total = ip ? ip.n : parts.length;
      if (ip) {
        const { n, tx, ty, x, y, vx, vy, delay } = ip;
        for (let i = 0; i < n; i++) {
          if (age < delay[i]) continue;
          const dx = tx[i] - x[i], dy = ty[i] - y[i];
          const nvx = vx[i] + (dx * STIFF - vx[i] * DAMP) * dt;
          const nvy = vy[i] + (dy * STIFF - vy[i] * DAMP) * dt;
          vx[i] = nvx; vy[i] = nvy;
          x[i] += nvx * dt; y[i] += nvy * dt;
          if (dx * dx + dy * dy <= near2) near++;
        }
      } else {
        for (const p of parts) {
          p.age += dt;
          const local = p.age - p.delay;
          if (local < 0) continue;
          const dx = p.tx - p.x, dy = p.ty - p.y;
          p.vx += (dx * STIFF - p.vx * DAMP) * dt;
          p.vy += (dy * STIFF - p.vy * DAMP) * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (dx * dx + dy * dy <= near2) near++;
        }
      }
      const nearRatio = near / Math.max(1, total);
      if (!revealed && (nearRatio >= 0.995 || now - t0 >= 1100)) {
        revealed = true;
        revealStart = now;
        ipcRenderer.send('debug', 'fx reveal t=' + (now - t0).toFixed(0) + ' frames=' + frameCount + ' slow=' + slowFrames + ' maxGap=' + maxGap.toFixed(0) + ' near=' + nearRatio.toFixed(3) + ' n=' + total);
      }
      if (revealed) {

        panel.style.opacity = '1';
        done = true;
      } else {
        panel.style.opacity = '0';
        if (ip) {
          buf32.fill(0);
          const { n, x, y, delay, col, a } = ip;
          for (let i = 0; i < n; i++) {
            const local = age - delay[i];
            if (local < 0) continue;
            let alpha = local / 0.12; if (alpha > 1) alpha = 1;
            alpha *= a[i];
            if (alpha <= 0.01) continue;
            putPx(x[i], y[i], col[i], (alpha * 255) | 0);
          }
          flushBuf();
        } else {
          for (const p of parts) {
            const local = p.age - p.delay;
            if (local < 0) continue;
            const alpha = Math.min(1, local / 0.12) * 0.85;
            dot(p.x, p.y, p.r, p.color, alpha);
          }
        }
      }
    } else if (mode === 'outro') {
      frameCount++;
      const tNow = now - t0;
      done = true;
      if (op) {
        const { n, sx, sy, svx, svy, delay, dur, a, col } = op;
        buf32.fill(0);
        for (let i = 0; i < n; i++) {
          const t = (tNow - delay[i]) / dur[i];
          if (t < 0) { done = false; continue; }
          if (t >= 1) continue;
          done = false;
          const secs = (t * dur[i]) / 1000;
          const damp = Math.pow(0.985, (t * dur[i]) / 16.7);
          const px = sx[i] + svx[i] * secs * damp;
          const py = sy[i] + svy[i] * secs * damp;
          const alpha = (1 - t) * 0.9 * a[i];
          if (alpha <= 0.01) continue;
          putPx(px, py, col[i], (alpha * 255) | 0);
        }
        flushBuf();
      } else {
        const pixelMode = parts.length > 2000;
        if (pixelMode) buf32.fill(0);
        for (const p of parts) {
          const t = (tNow - p.delay) / p.dur;
          if (t < 0) { done = false; continue; }
          if (t >= 1) continue;
          done = false;
          const secs = (t * p.dur) / 1000;
          const damp = Math.pow(0.985, (t * p.dur) / 16.7);
          const x = p.x + p.vx * secs * damp;
          const y = p.y + p.vy * secs * damp;
          const alpha = (1 - t) * 0.9 * p.a;
          if (alpha <= 0.01) continue;
          if (pixelMode) putPx(x, y, p.color32, (alpha * 255) | 0);
          else dot(x, y, p.r, p.color, alpha);
        }
        if (pixelMode) flushBuf();
      }
    }

    if (done) {
      const ended = mode;
      ctx.clearRect(0, 0, W, H);
      mode = 'idle';
      raf = 0;
      if (ended === 'outro') ipcRenderer.send('debug', 'fx outro end t=' + (now - t0).toFixed(0) + ' frames=' + frameCount + ' slow=' + slowFrames + ' maxGap=' + maxGap.toFixed(0));
      ipcRenderer.send(ended === 'outro' ? 'fx-outro-done' : 'fx-intro-done');
      return;
    }
    raf = requestAnimationFrame(loop);
  }

  return { intro, outro, abort, setSize };
})();

const ANIM_CACHE = new Map();
function animData(name) {
  if (!ANIM_CACHE.has(name)) {
    ANIM_CACHE.set(name, JSON.parse(fs.readFileSync(path.join(__dirname, 'animations', name), 'utf8')));
  }
  return ANIM_CACHE.get(name);
}
function makeLottie(el, name, loop = true, autoplay = true) {
  el.innerHTML = '';
  return lottie.loadAnimation({
    container: el, renderer: 'svg', loop, autoplay, animationData: animData(name),
    rendererSettings: { preserveAspectRatio: 'xMidYMid meet' }
  });
}

makeLottie($('micAnim'), 'voice_outlined2.json', false, true);
const waveLive = makeLottie($('waveAnim'), 'voice_mini.json', true, false);
const sendIn = makeLottie($('sendAnim'), 'transcribe_in.json', false, false);

let audioCtx = null, stream = null, source = null, processor = null;
let listening = false, engineReady = false;
let modelLoading = false, modelError = false, pendingRestart = false;
let committed = '', partial = '', prevLiveCount = 0, lastRender = '';

let speechLevel = 0;
let flowRate = 1;
let flowAnim = null;
function findFlowAnim() {
  if (flowAnim) return flowAnim;
  try {
    for (const a of panel.getAnimations()) {
      if (a.animationName === 'waterFlow') { flowAnim = a; break; }
    }
  } catch {}
  return flowAnim;
}
setInterval(() => {
  const anim = findFlowAnim();
  if (!anim) return;

  const target = 1 + speechLevel * 3;
  flowRate += (target - flowRate) * 0.16;
  if (Math.abs(flowRate - 1) < 0.01 && speechLevel === 0) {
    if (flowRate !== 1) { flowRate = 1; anim.playbackRate = 1; }
    return;
  }
  anim.playbackRate = flowRate;
}, 50);
let flowDbgAt = 0;
setInterval(() => {
  if (!listening) return;
  const now = performance.now();
  if (now - flowDbgAt < 400) return;
  flowDbgAt = now;
  ipcRenderer.send('debug', 'flow rate=' + flowRate.toFixed(2) + ' lvl=' + speechLevel.toFixed(2));
}, 100);
let editedTail = '';

const LANG_LABELS = {
  'uz-Latn': "O'zbek", 'uz-Cyrl': "O'zbek", 'uz-Latin-Russian': "O'zbek",
  'en': 'English', 'ru': 'Русский', 'uk': 'Українська'
};

const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const playOnce = anim => { if (anim) { anim.goToAndStop(0, true); anim.play(); } };

const mirror = document.createElement('div');
mirror.className = 'editor mirror';
document.body.appendChild(mirror);
const CHROME = 70;
let lastSentHeight = 0;

function measureHeight() {
  mirror.style.width = editor.clientWidth + 'px';
  mirror.innerHTML = editor.innerHTML;
  return Math.max(44, Math.ceil(mirror.offsetHeight));
}
function autoSize() {
  const h = CHROME + (modelLoading ? 52 : measureHeight());
  if (h !== lastSentHeight) {
    lastSentHeight = h;
    ipcRenderer.send('auto-size', h);
  }
}

function liveWords(base, raw) {
  let words = raw.trim() ? raw.trim().split(/\s+/) : [];
  if (!words.length || !base) return words;
  const trimmed = base.replace(/\s+$/, '');
  if (ENDS_SENTENCE.test(trimmed)) return words;
  words[0] = lowerFirst(words[0]);
  const last = words.length - 1;
  words[last] = words[last].replace(/[.!?…]+$/, '');
  if (!words[last]) words.pop();
  return words;
}

function renderLive() {
  const key = committed + '|' + partial + '|' + listening;
  if (key === lastRender) return;
  lastRender = key;
  if (!listening) {
    const finalText = (committed + ' ' + partial).trim();
    if (editor.textContent !== finalText) editor.textContent = finalText;
    autoSize();
    return;
  }
  const cBase = committed.replace(/\s+$/, '');
  const words = liveWords(committed, partial);
  const addComma = words.length && cBase && !ENDS_SENTENCE.test(cBase) &&
    COMMA_BEFORE.test(words[0]) && !ENDS_SOFT.test(cBase);
  const base = cBase ? esc(cBase + (addComma ? ',' : '')) : '';
  const liveHtml = words.map((w, i) => i < prevLiveCount
    ? esc(w)
    : '<span class="live-word">' + esc(w) + '</span>').join(' ');
  const active = document.activeElement === editor;
  const selection = active ? readEditorSelection() : null;
  editor.innerHTML = base + (base && liveHtml ? ' ' : '') +
    (liveHtml ? '<span class="live-line">' + liveHtml + '</span>' : '') +
    '<span class="caret"></span>';
  if (selection) restoreEditorSelection(selection);
  prevLiveCount = words.length;
  editor.scrollTop = editor.scrollHeight;
  autoSize();
}

function readEditorSelection() {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !editor.contains(sel.anchorNode)) return null;
  const range = sel.getRangeAt(0);
  const offsetOf = (node, offset) => {
    const before = document.createRange();
    before.selectNodeContents(editor);
    try { before.setEnd(node, offset); } catch { return 0; }
    return before.toString().length;
  };
  return { start: offsetOf(range.startContainer, range.startOffset), end: offsetOf(range.endContainer, range.endOffset) };
}

function restoreEditorSelection(saved) {
  const pointAt = target => {
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let node, seen = 0;
    while ((node = walker.nextNode())) {
      const end = seen + node.length;
      if (target <= end) return [node, Math.max(0, target - seen)];
      seen = end;
    }
    return [editor, editor.childNodes.length];
  };
  const [startNode, startOffset] = pointAt(saved.start);
  const [endNode, endOffset] = pointAt(saved.end);
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function wordsText(arr) {
  let out = '';
  for (const w of (arr || [])) {
    const t = w.text || '';
    if (!t) continue;
    out += (out && !w.join ? ' ' : '') + t;
  }
  return out.trim();
}

const KEEP_CASE = new Set([
  'SvRvS', 'Telegram', 'TinyASR', 'Google', 'YouTube', 'Windows', 'Android', 'Linux', 'GitHub',
  'Electron', 'Python', 'Yandex', 'OpenAI', 'ChatGPT', 'Alloh', "Qur'on", 'Navro\'z',
  "O'zbekiston", "O'zbek", "O'zbekcha", "O'zbekistonning", 'Toshkent', 'Samarqand', 'Buxoro', 'Xiva',
  'Nukus', 'Qarshi', 'Termiz', 'Andijon', 'Namangan', "Farg'ona", 'Jizzax', 'Guliston', 'Navoiy',
  'Moskva', 'Rossiya', 'Украина', 'Киев', 'Москва', 'Россия', 'Русский', 'Узбекистан'
]);

const COMMA_BEFORE = /^(lekin|ammo|biroq|chunki|shuning uchun|shu sababli|shu bois|shuningdek|ya['’]ni|balki|garchi|vaholanki|albatta|darhaqiqat|afsuski|shukrki|aslida|qolaversa|bundan tashqari|shu bilan birga|menimcha|bizningcha|ehtimol|birinchidan|ikkinchidan|uchinchidan|aksincha|shunga qaramay|deb)(?=\s|$|[,.;:!?])/i;

const ENDS_SENTENCE = /[.!?…]["»”')]?\s*$/;
const ENDS_SOFT = /[,;:—–-]\s*$/;

function lowerFirst(s) {
  if (!s) return s;
  const m = s.match(/^["«„'(]*\S+/);
  const tok = m ? m[0].replace(/^["«„'(]+/, '') : '';
  if (!tok) return s;
  if (KEEP_CASE.has(tok)) return s;
  if (/^[A-ZА-ЯЁ]{2,}/.test(tok)) return s;
  if (tok.length <= 1) return s;
  const c = s.charAt(0);
  if (c !== c.toLowerCase()) return c.toLowerCase() + s.slice(1);
  return s;
}

function smartContinue(base, add) {
  base = (base || '').replace(/\s+$/, '');
  add = (add || '').replace(/^\s+/, '');
  if (!base) return add;
  if (!add) return base;
  add = lowerFirst(add);
  const needComma = COMMA_BEFORE.test(add) && !ENDS_SOFT.test(base);
  return base + (needComma ? ', ' : ' ') + add;
}

function joinCommit(base, add) {
  base = (base || '').replace(/\s+$/, '');
  add = (add || '').replace(/^\s+/, '');
  if (!base) return add;
  if (!add) return base;
  if (ENDS_SENTENCE.test(base)) return base + ' ' + add;
  return smartContinue(base, add);
}

async function acquireStream(micId) {
  const base = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: micId ? { ...base, deviceId: { exact: micId } } : base });
  } catch (err) {
    ipcRenderer.send('debug', 'getUserMedia 1-xato: ' + err.name + ' ' + err.message);
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: { exact: micId } } : true });
    } catch (err2) {
      ipcRenderer.send('debug', 'getUserMedia 2-xato: ' + err2.name + ' ' + err2.message);
      if (micId) return await navigator.mediaDevices.getUserMedia({ audio: true });
      throw err2;
    }
  }
}

async function startListening() {
  if (listening) return;
  committed = editor.textContent.trim();
  partial = '';
  prevLiveCount = 0;
  lastRender = '';
  editedTail = '';
  makeLottie($('micAnim'), 'permission_request_microphone.json', false, true);
  try {
    let micId = $('micSelect').value;
    if (new URLSearchParams(location.search).get('testmic') === '1' && !micId) {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const cable = devs.find(d => d.kind === 'audioinput' && /CABLE Output/i.test(d.label));
      if (cable) micId = cable.deviceId;
    }
    stream = await acquireStream(micId);
    ipcRenderer.send('debug', 'mic=' + (stream.getAudioTracks()[0]?.label || '?'));
  } catch (err) {
    ipcRenderer.send('debug', 'mikrofon ochilmadi: ' + err.name + ' ' + err.message);
    panel.classList.add('denied');
    makeLottie($('micAnim'), 'voice_muted.json', true, true);
    editor.dataset.placeholder = 'Mikrofon ochilmadi: ' + err.name;
    return;
  }
  panel.classList.remove('denied');
  audioCtx = new AudioContext({ sampleRate: 16000 });
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  source = audioCtx.createMediaStreamSource(stream);
  processor = audioCtx.createScriptProcessor(4096, 1, 1);
  let blocks = 0, peak = 0;
  processor.onaudioprocess = e => {
    if (!listening) return;
    const data = e.inputBuffer.getChannelData(0);
    let sq = 0;
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      sq += v * v;
      const av = v < 0 ? -v : v;
      if (av > peak) peak = av;
    }

    speechLevel = Math.max(0, Math.min(1, (Math.sqrt(sq / data.length) - 0.008) / 0.07));
    blocks++;
    if (blocks % 40 === 0) {
      ipcRenderer.send('debug', 'pcm blocks=' + blocks + ' ready=' + engineReady + ' peak=' + peak.toFixed(4));
      peak = 0;
    }
    if (!engineReady) return;
    const copy = new Float32Array(data);
    ipcRenderer.send('pcm', copy.buffer);
  };
  source.connect(processor);
  processor.connect(audioCtx.destination);

  listening = true;
  engineReady = false;
  panel.classList.add('listening');
  makeLottie($('micAnim'), 'transcribe_loading.json', true, true);
  clearTimeout(startListening.slowTimer);
  startListening.slowTimer = setTimeout(() => {
    if (listening && !engineReady) makeLottie($('micAnim'), 'transcribe.json', true, true);
  }, 1500);
  waveLive.goToAndStop(0, true); waveLive.play();
  renderLive();
  ipcRenderer.send('start', langSelect.value);
}

function stopListening() {
  if (!listening) return;
  listening = false;
  engineReady = false;
  speechLevel = 0;
  pendingRestart = false;
  hideModelLoad();
  panel.classList.remove('listening');
  waveLive.stop();
  clearTimeout(startListening.slowTimer);
  ipcRenderer.send('stop');
  try { processor.disconnect(); source.disconnect(); } catch {}
  try { stream.getTracks().forEach(t => t.stop()); } catch {}
  try { audioCtx.close(); } catch {}
  makeLottie($('micAnim'), 'voice_outlined2.json', false, true);
  renderLive();
}

function resetPanelState() {
  if (listening) stopListening();
  editor.textContent = '';
  committed = ''; partial = ''; prevLiveCount = 0; lastRender = '';
  editedTail = '';
  editor.dataset.placeholder = 'Gapiring yoki matnni tahrirlang...';
  panel.classList.remove('denied');
  makeLottie($('micAnim'), 'voice_outlined2.json', false, true);
  hideModelLoad();
  pendingRestart = false;
  lastSentHeight = 0;
}

ipcRenderer.on('resized', () => autoSize());

function placePanelDom(pr) {
  panel.style.position = 'fixed';
  panel.style.margin = '0';
  panel.style.left = pr.x + 'px';
  panel.style.top = pr.y + 'px';
  panel.style.width = pr.w + 'px';
  panel.style.height = pr.h + 'px';
}
function resetPanelDom() {
  panel.style.position = '';
  panel.style.margin = '';
  panel.style.left = '';
  panel.style.top = '';
  panel.style.width = '';
  panel.style.height = '';
}

ipcRenderer.on('panel-abs', (e, pr) => {
  if (pr) placePanelDom(pr); else resetPanelDom();
  const r = panel.getBoundingClientRect();
  ipcRenderer.send('debug', 'panel-abs pr=' + JSON.stringify(pr) + ' rect=' + r.x + ',' + r.y + ',' + r.width + 'x' + r.height + ' op=' + panel.style.opacity + ' win=' + window.innerWidth + 'x' + window.innerHeight);
});

ipcRenderer.on('fx-intro-prepare', (e, ctx) => {
  resetPanelState();
  panel.style.opacity = '0';
  placePanelDom(ctx.panel);
  ipcRenderer.send('fx-intro-prepared');
});

ipcRenderer.on('fx-intro-show', () => {
  panel.style.opacity = '1';
  requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('fx-capture-ready')));
});

ipcRenderer.on('fx-intro', (e, ctx) => {
  placePanelDom(ctx.panel);
  panel.style.opacity = '0';
  fx.intro(ctx.panel, ctx.screen, ctx.img);

  requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('fx-intro-shown')));
});

ipcRenderer.on('fx-intro-end', () => {
  panel.style.opacity = '1';
  resetPanelDom();
  lastSentHeight = 0;
  autoSize();
  ipcRenderer.send('fx-intro-acked');
  if ($('autoMic').checked && !listening) startListening();
});

ipcRenderer.on('fx-abort', () => {
  fx.abort();
  resetPanelDom();
  panel.style.opacity = '0';
});

ipcRenderer.on('fx-outro-prepare', () => {
  if (listening) stopListening();
  setMenu(false);
  panel.style.opacity = '1';
  autoSize();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const h = CHROME + (modelLoading ? 52 : measureHeight());
    ipcRenderer.send('fx-outro-ready', h);
  }));
});

ipcRenderer.on('fx-outro', (e, ctx) => {
  placePanelDom(ctx.panel);
  panel.style.opacity = '0';
  fx.outro(ctx.panel, ctx.screen, ctx.img);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    ipcRenderer.send('fx-outro-shown');
  }));
});

ipcRenderer.on('fx-outro-end', () => {
  resetPanelDom();
});

let closing = false;
function requestClose() {
  if (closing) return;
  closing = true;
  setMenu(false);
  stopListening();
  ipcRenderer.send('request-close');
  setTimeout(() => { closing = false; }, 900);
}

function showModelLoad(info) {
  const extracting = info.phase === 'extract';
  if (modelError) { modelError = false; panel.classList.remove('model-error'); }
  modelLoading = true;
  panel.classList.add('model-loading');
  const file = info.file || '';
  const idx = info.count ? ' (' + (info.index + 1) + '/' + info.count + ')' : '';
  $('modelLoadText').textContent = (extracting ? 'Tayyorlanmoqda: ' : 'Yuklanmoqda: ') + file + idx;
  const pct = Math.max(0, Math.min(100, info.percent || 0));
  $('modelLoadPct').textContent = Math.round(pct) + '%';
  $('modelLoadBar').style.width = pct.toFixed(1) + '%';
  const r = (info.receivedMB || 0).toFixed(2), t = (info.totalMB || 0).toFixed(2);
  $('modelLoadSub').textContent = t > 0 ? (r + ' / ' + t + ' MB') : (r + ' MB');
  autoSize();
}

function hideModelLoad() {
  if (!modelLoading && !modelError) return;
  modelLoading = false;
  modelError = false;
  panel.classList.remove('model-loading', 'model-error');
  autoSize();
}

function showModelError(msg) {
  modelLoading = false;
  modelError = true;
  panel.classList.remove('model-loading');
  panel.classList.add('model-error');
  $('modelLoadText').textContent = 'Yuklab bo\'lmadi: ' + msg;
  $('modelLoadPct').textContent = '0%';
  $('modelLoadBar').style.width = '100%';
  $('modelLoadSub').textContent = 'Internetni tekshirib, tilni qayta tanlang';
  autoSize();
}

ipcRenderer.on('model-progress', (e, info) => showModelLoad(info));

ipcRenderer.on('model-done', (e, d) => {
  if (d && d.error) {
    pendingRestart = false;
    showModelError(d.error);
    return;
  }
  hideModelLoad();
  if (pendingRestart) {
    pendingRestart = false;
    if (!listening) startListening();
  }
});

ipcRenderer.on('engine', (e, msg) => {
  if (msg.type === 'ready') {
    engineReady = true;
    clearTimeout(startListening.slowTimer);
    if (listening) makeLottie($('micAnim'), 'voice_to_text.json', true, true);
  } else if (msg.type === 'events' && Array.isArray(msg.data)) {
    for (const ev of msg.data) {
      if (ev.type === 'commit') {
        const t = wordsText(ev.words);
        if (t) {
          const dup = editedTail && t.toLowerCase() === editedTail.toLowerCase();
          if (!dup) committed = joinCommit(committed, t);
          editedTail = '';
          partial = '';
          prevLiveCount = 0;
          flashSend();
        }
      } else if (ev.type === 'replace') {
        const t = wordsText(ev.words);
        if (t) { committed = t; partial = ''; prevLiveCount = 0; }
      } else if (ev.type === 'partial') {
        partial = (wordsText(ev.open) + ' ' + wordsText(ev.tail)).trim();
      }
    }
    if (listening) renderLive();
  } else if (msg.type === 'done') {
    engineReady = false;
    if (listening) stopListening();
    else renderLive();
  } else if (msg.type === 'closed' && listening) {
    stopListening();
  }
});

function flashSend() {
  const btn = $('sendBtn');
  btn.classList.add('firing');
  playOnce(sendIn);
  clearTimeout(flashSend.timer);
  flashSend.timer = setTimeout(() => btn.classList.remove('firing'), 200);
}

editor.addEventListener('input', () => {
  if (listening) editedTail = partial;
  committed = editor.textContent;
  partial = '';
  prevLiveCount = 0;
  lastRender = '';
  autoSize();
});

$('micBtn').addEventListener('click', () => listening ? stopListening() : startListening());
$('sendBtn').addEventListener('click', () => {
  stopListening();
  const text = editor.textContent.trim();
  if (!text) return;
  const btn = $('sendBtn');
  btn.classList.add('firing');
  makeLottie($('sendAnim'), 'transcribe_out.json', false, true);
  setTimeout(() => btn.classList.remove('firing'), 360);
  ipcRenderer.send('submit', text);
});
langSelect.addEventListener('change', () => {
  const lang = langSelect.value;
  $('langLabel').textContent = LANG_LABELS[lang] || lang;
  $('langPill').classList.remove('open');
  const wasListening = listening;
  if (wasListening) stopListening();
  pendingRestart = wasListening;
  ipcRenderer.send('prepare-lang', lang);
});
$('langPill').addEventListener('mousedown', () => $('langPill').classList.add('open'));
$('langPill').addEventListener('mouseleave', () => $('langPill').classList.remove('open'));

function setMenu(open) {
  menu.classList.toggle('open', open);
  let extra = 0;
  if (open) {
    const pr = panel.getBoundingClientRect();
    const mr = menu.getBoundingClientRect();
    extra = Math.max(0, Math.ceil(mr.bottom - pr.bottom)) + 8;
  }
  ipcRenderer.send('menu-toggle', open, extra);
}

$('settingsBtn').addEventListener('click', async () => {
  const open = !menu.classList.contains('open');
  setMenu(open);
  if (open) {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const sel = $('micSelect');
      const prev = sel.value;
      sel.innerHTML = '<option value="">Tizim defaulti</option>';
      devs.filter(d => d.kind === 'audioinput').forEach((d, i) => {
        const o = document.createElement('option');
        o.value = d.deviceId;
        o.textContent = d.label || ('Mikrofon ' + (i + 1));
        sel.appendChild(o);
      });
      sel.value = prev;
    } catch {}
  }
});
document.addEventListener('mousedown', e => {
  if (!menu.contains(e.target) && e.target.id !== 'settingsBtn') setMenu(false);
});
$('copyBtn').addEventListener('click', () => {
  if (editor.textContent.trim()) ipcRenderer.send('copy-only', editor.textContent.trim());
  setMenu(false);
});
const autoMic = $('autoMic');
autoMic.checked = localStorage.getItem('autoMic') !== '0';
autoMic.addEventListener('change', () => {
  localStorage.setItem('autoMic', autoMic.checked ? '1' : '0');
  if (!autoMic.checked && listening) stopListening();
});

$('trashBtn').addEventListener('click', () => {
  editor.textContent = '';
  committed = ''; partial = ''; lastRender = '';
  editor.dataset.placeholder = 'Gapiring yoki matnni tahrirlang...';
  setMenu(false);
  autoSize();
});
$('closeBtn').addEventListener('click', () => requestClose());
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (menu.classList.contains('open')) { setMenu(false); return; } requestClose(); }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    stopListening();
    const text = editor.textContent.trim();
    if (text) ipcRenderer.send('submit', text);
  }
});
window.addEventListener('resize', () => { lastSentHeight = 0; autoSize(); });
