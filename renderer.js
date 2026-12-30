// language: JavaScript (Electron renderer), file: renderer.js, target: Windows 11
// Telegram Lottie animatsiyalari + real-time TinyASR streaming + mustaqil auto-size
// + butun ekran bo'ylab nuqta zarrachalari (ochilish/yopilish).
const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const panel = $('panel'), editor = $('editor'), langSelect = $('langSelect'), menu = $('settingsMenu');

// FX: oyna vaqtincha butun ekranga kengayadi. Nuqtalar chap chetdan prujina fizikasi bilan
// oqib kelib panel shaklini yasaydi, so'ng panel nuqtalar so'nishi bilan sinxron ochiladi.
const fx = (() => {
  const canvas = document.getElementById('fx');
  const ctx = canvas.getContext('2d');
  const COLORS = ['rgb(94,179,246)', 'rgb(51,144,236)', 'rgb(196,226,255)', 'rgb(234,244,255)'];
  const STIFF = 44;        // prujina tortish qattiqligi
  const DAMP = 13.2;       // havo qarshiligi (kritik: tebranish yo'q)
  const REVEAL_MS = 150;   // panel ochilish davomiyligi (nuqtalar so'nishi bilan sinxron)
  const NEAR = 5;          // targetga "yetdi" chegarasi (px)
  let W = 0, H = 0, dpr = 1;
  let parts = [];
  let raf = 0;
  let mode = 'idle';
  let t0 = 0;
  let lastFrame = 0;
  let revealed = false;
  let revealStart = 0;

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

  function intro(pr, scr) {
    cancelAnimationFrame(raf);
    setSize(scr ? scr.w : window.innerWidth, scr ? scr.h : window.innerHeight);
    const n = count(pr);
    parts = [];
    const pcx = pr.x + pr.w / 2, pcy = pr.y + pr.h / 2;
    for (let i = 0; i < n; i++) {
      const p = samplePoint(pr);
      // Nuqtalar PANEL O'Z JOYIDA (kursor tepasida) paydo bo'ladi — panel atrofidagi ellipsda.
      const ang = Math.random() * 6.2831853;
      const rr = 0.25 + Math.random() * 0.85;
      parts.push({
        tx: p.x, ty: p.y,
        x: pcx + Math.cos(ang) * pr.w * 0.55 * rr,
        y: pcy + Math.sin(ang) * pr.h * 0.9 * rr,
        vx: (Math.random() - 0.5) * 120,
        vy: (Math.random() - 0.5) * 120,
        delay: ((p.x - pr.x) / pr.w) * 0.11 + Math.random() * 0.06,
        r: 1 + Math.random() * 1.7,
        color: COLORS[(Math.random() * COLORS.length) | 0],
        age: 0
      });
    }
    mode = 'intro';
    t0 = performance.now();
    lastFrame = t0;
    revealed = false;
    revealStart = 0;
    panel.style.opacity = '0';
    loop();
  }

  function outro(pr, scr) {
    cancelAnimationFrame(raf);
    setSize(scr ? scr.w : window.innerWidth, scr ? scr.h : window.innerHeight);
    const n = count(pr);
    const cx = pr.x + pr.w / 2, cy = pr.y + pr.h / 2;
    parts = [];
    for (let i = 0; i < n; i++) {
      const p = samplePoint(pr);
      const ang = Math.atan2(p.y - cy, p.x - cx) + (Math.random() - 0.5) * 1.6;
      const speed = 300 + Math.random() * 1000;
      parts.push({
        x: p.x, y: p.y,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        delay: Math.random() * 70,
        dur: 380 + Math.random() * 260,
        r: 1 + Math.random() * 1.7,
        color: COLORS[(Math.random() * COLORS.length) | 0]
      });
    }
    mode = 'outro';
    t0 = performance.now();
    lastFrame = t0;
    loop();
  }

  function abort() {
    cancelAnimationFrame(raf);
    raf = 0;
    mode = 'idle';
    parts = [];
    ctx.clearRect(0, 0, W, H);
    panel.style.opacity = '0';
  }

  function loop() {
    const now = performance.now();
    const dt = Math.min(0.033, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    ctx.clearRect(0, 0, W, H);
    let done = false;

    if (mode === 'intro') {
      // Fizika: prujina tortish kuchi + havo qarshiligi.
      let near = 0;
      const near2 = NEAR * NEAR;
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
      const nearRatio = near / parts.length;
      // Panel nuqtalar yig'ilishi bilan birga, uzluksiz ko'rinadi (yig'ilib bo'lgach — to'liq).
      const prog = Math.max(0, Math.min(1, (nearRatio - 0.5) / 0.45));
      const smooth = prog * prog * (3 - 2 * prog);
      panel.style.opacity = smooth.toFixed(3);
      const alphaMul = 1 - smooth;
      if (nearRatio >= 0.995 || now - t0 >= 900) done = true;
      for (const p of parts) {
        const local = p.age - p.delay;
        if (local < 0) continue;
        const alpha = Math.min(1, local / 0.14) * 0.85 * alphaMul;
        dot(p.x, p.y, p.r, p.color, alpha);
      }
    } else if (mode === 'outro') {
      const fade = Math.min(1, (now - t0) / 130);
      panel.style.opacity = (1 - fade).toFixed(3);
      done = true;
      for (const p of parts) {
        const t = (now - t0 - p.delay) / p.dur;
        if (t < 0) { done = false; continue; }
        if (t >= 1) continue;
        done = false;
        const secs = (t * p.dur) / 1000;
        const damp = Math.pow(0.985, (t * p.dur) / 16.7);
        const x = p.x + p.vx * secs * damp;
        const y = p.y + p.vy * secs * damp + 26 * t * t;
        const alpha = (1 - t) * 0.9;
        dot(x, y, p.r, p.color, alpha);
      }
    }

    if (done) {
      const ended = mode;
      ctx.clearRect(0, 0, W, H);
      mode = 'idle';
      raf = 0;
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

// Telegram'ning haqiqiy Lottie animatsiyalari
makeLottie($('micAnim'), 'voice_outlined2.json', false, true);
const waveLive = makeLottie($('waveAnim'), 'voice_mini.json', true, false);
const sendIn = makeLottie($('sendAnim'), 'transcribe_in.json', false, false);

let audioCtx = null, stream = null, source = null, processor = null;
let listening = false, engineReady = false;
let committed = '', partial = '', prevLiveCount = 0, lastRender = '';

const LANG_LABELS = {
  'uz-Latn': "O'zbek", 'uz-Cyrl': "O'zbek", 'uz-Latin-Russian': "O'zbek",
  'en': 'English', 'ru': 'Русский', 'uk': 'Українська'
};

const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const playOnce = anim => { if (anim) { anim.goToAndStop(0, true); anim.play(); } };

// Balandlikni oynadan mustaqil o'lchash (yashirin mirror editor bilan bir xil uslubda).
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
  const h = CHROME + measureHeight();
  if (h !== lastSentHeight) {
    lastSentHeight = h;
    ipcRenderer.send('auto-size', h);
  }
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
  const base = committed ? esc(committed) : '';
  const words = partial.trim() ? partial.trim().split(/\s+/) : [];
  const liveHtml = words.map((w, i) => i < prevLiveCount
    ? esc(w)
    : '<span class="live-word">' + esc(w) + '</span>').join(' ');
  editor.innerHTML = base + (base && liveHtml ? ' ' : '') +
    (liveHtml ? '<span class="live-line">' + liveHtml + '</span>' : '') +
    '<span class="caret"></span>';
  prevLiveCount = words.length;
  editor.scrollTop = editor.scrollHeight;
  autoSize();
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
    for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i]); if (v > peak) peak = v; }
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
  editor.dataset.placeholder = 'Gapiring yoki matnni tahrirlang...';
  panel.classList.remove('denied');
  makeLottie($('micAnim'), 'voice_outlined2.json', false, true);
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

// Panel DOM'i oyna kengayishidan OLDIN ekran koordinatasiga qo'yiladi — sakrash/flicker yo'q.
ipcRenderer.on('fx-intro-prepare', (e, ctx) => {
  resetPanelState();
  panel.style.opacity = '0';
  placePanelDom(ctx.panel);
  ipcRenderer.send('fx-intro-prepared');
});

ipcRenderer.on('fx-intro', (e, ctx) => {
  placePanelDom(ctx.panel);
  fx.intro(ctx.panel, ctx.screen);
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

ipcRenderer.on('fx-outro-prepare', (e, ctx) => {
  if (listening) stopListening();
  setMenu(false);
  placePanelDom(ctx.panel);
  panel.style.opacity = '0';
  ipcRenderer.send('fx-outro-prepared');
});

ipcRenderer.on('fx-outro', (e, ctx) => {
  placePanelDom(ctx.panel);
  panel.style.opacity = '0';
  fx.outro(ctx.panel, ctx.screen);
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
          committed = (committed + ' ' + t).trim();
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
  if (!listening) { committed = editor.textContent; partial = ''; lastRender = committed + '|' + listening; }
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
  $('langLabel').textContent = LANG_LABELS[langSelect.value] || langSelect.value;
  $('langPill').classList.remove('open');
  if (listening) { stopListening(); startListening(); }
});
$('langPill').addEventListener('mousedown', () => $('langPill').classList.add('open'));
$('langPill').addEventListener('mouseleave', () => $('langPill').classList.remove('open'));

function setMenu(open) {
  menu.classList.toggle('open', open);
  ipcRenderer.send('menu-toggle', open);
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
