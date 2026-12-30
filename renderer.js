// language: JavaScript (Electron renderer), file: renderer.js, target: Windows 11
// Telegram Lottie animatsiyalari + real-time TinyASR streaming + mustaqil auto-size.
const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const panel = $('panel'), editor = $('editor'), langSelect = $('langSelect'), menu = $('settingsMenu');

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
makeLottie($('micAnim'), 'voice_outlined2.json', false, true); // idle: bir marta ijro bo'lib tinadi
const waveLive = makeLottie($('waveAnim'), 'voice_mini.json', true, false); // jonli to'lqin
const sendIn = makeLottie($('sendAnim'), 'transcribe_in.json', false, false);
let sendOut = null;

let audioCtx = null, stream = null, source = null, processor = null;
let listening = false, engineReady = false;
let committed = '', partial = '', prevLiveCount = 0, lastRender = '';

const LANG_LABELS = {
  'uz-Latn': "O'zbek", 'uz-Cyrl': "O'zbek", 'uz-Latin-Russian': "O'zbek",
  'en': 'English', 'ru': 'Русский', 'uk': 'Українська'
};

const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const playOnce = anim => { if (anim) { anim.goToAndStop(0, true); anim.play(); } };

// Balandlikni oynadan mustaqil o'lchash: yashirin mirror editor bilan bir xil uslubda.
const mirror = document.createElement('div');
mirror.className = 'editor mirror';
document.body.appendChild(mirror);
const CHROME = 70; // panel margin/border + top-row + input margin/border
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

function showMicAnim(name, loop) {
  if (!listening) return;
  makeLottie($('micAnim'), name, loop, true);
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
    if (blocks % 25 === 0) {
      ipcRenderer.send('debug', 'pcm blocks=' + blocks + ' ready=' + engineReady + ' peak=' + peak.toFixed(4) + ' sr=' + audioCtx.sampleRate);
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
  makeLottie($('micAnim'), 'transcribe_loading.json', true, true); // engine tayyor bo'lguncha kutish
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
  ipcRenderer.send('stop');
  try { processor.disconnect(); source.disconnect(); } catch {}
  try { stream.getTracks().forEach(t => t.stop()); } catch {}
  try { audioCtx.close(); } catch {}
  makeLottie($('micAnim'), 'voice_outlined2.json', false, true);
  renderLive();
}

ipcRenderer.on('resized', () => autoSize());
ipcRenderer.on('deactivated', () => stopListening());
ipcRenderer.on('activated', () => {
  // Har chaqirilganda panel toza holatda: bo'sh maydon, minimal balandlik, idle animatsiya.
  if (listening) stopListening();
  editor.textContent = '';
  committed = ''; partial = ''; prevLiveCount = 0; lastRender = '';
  editor.dataset.placeholder = 'Gapiring yoki matnni tahrirlang...';
  panel.classList.remove('denied');
  makeLottie($('micAnim'), 'voice_outlined2.json', false, true);
  lastSentHeight = 0;
  autoSize();
});

ipcRenderer.on('engine', (e, msg) => {
  if (msg.type === 'ready') {
    engineReady = true;
    clearTimeout(startListening.slowTimer);
    if (listening) makeLottie($('micAnim'), 'voice_to_text.json', true, true); // jonli nutq→matn animatsiyasi
  } else if (msg.type === 'events' && Array.isArray(msg.data)) {
    ipcRenderer.send('debug', 'events: ' + msg.data.map(x => x.type).join(','));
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
$('trashBtn').addEventListener('click', () => {
  editor.textContent = '';
  committed = ''; partial = ''; lastRender = '';
  editor.dataset.placeholder = 'Gapiring yoki matnni tahrirlang...';
  setMenu(false);
  autoSize();
});
$('closeBtn').addEventListener('click', () => { stopListening(); setMenu(false); ipcRenderer.send('hide'); });
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') { stopListening(); setMenu(false); ipcRenderer.send('hide'); }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    stopListening();
    const text = editor.textContent.trim();
    if (text) ipcRenderer.send('submit', text);
  }
});
window.addEventListener('resize', () => { lastSentHeight = 0; autoSize(); });
