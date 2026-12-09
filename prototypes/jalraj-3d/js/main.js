// Scene manager: one renderer, three places (kinara, ghar, chaabi gufa), fades between them, all input routed to the active place.
import * as THREE from 'three';
import { createShore } from './shore.js';
import { createHall } from './hall.js';
import { createKeyRoom } from './keyroom.js';
import { createTrash } from './trash.js';
import { createNoteRoom } from './notes.js';
import { createWalletRoom } from './wallet.js';
import { createGodown } from './godown.js';
import { createPandubbi } from './pandubbi.js';
import { createKarigar } from './karigar.js';
import { createKhazana } from './khazana.js';
import { createRetGhadi } from './retghadi.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const loading = $('#loading');

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  loading.querySelector('p').textContent = 'Is browser mein WebGL nahi chal raha. 3D ke liye Chrome ya Edge kholo.';
  throw e;
}
// quality: start at most 1.25 device pixels per CSS pixel; step down while frames stay slow (phones, weak GPUs)
const RATIOS = [2, 1.5, 1]; // never below 1, so text never goes blurry
const MAX_FPS = 30;
let ratioStep = 0;
renderer.setPixelRatio(Math.min(devicePixelRatio, RATIOS[0]));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const ROUTES = { kinara: 'shore', ghar: 'hall', 'chaabi-gufa': 'keyroom', 'botal-ghar': 'noteroom', 'tijori-jahaaz': 'walletroom', godown: 'godown', pandubbi: 'pandubbi', 'karigar-seep': 'karigar', khazana: 'khazana', 'ret-ghadi': 'retghadi', 'lava-daraar': 'trash' };
const HASH = Object.fromEntries(Object.entries(ROUTES).map(([h, s]) => [s, h]));
const MAKERS = { shore: createShore, hall: createHall, keyroom: createKeyRoom, noteroom: createNoteRoom, walletroom: createWalletRoom, godown: createGodown, pandubbi: createPandubbi, karigar: createKarigar, khazana: createKhazana, retghadi: createRetGhadi, trash: createTrash };

// ---------- DOM overlays ----------
const pw = $('#pw'), form = $('#pwForm'), bubble = $('#bubble'), toastEl = $('#toast'), fade = $('#fade');
const backBtn = $('#back'), lockBtn = $('#lock'), sr = $('#sr ul'), scroll = $('#scroll');
let bubbleTimer = 0, toastTimer = 0, scrollClose = null;

const ui = {
  pw,
  form,
  say(text) {
    bubble.textContent = text;
    bubble.classList.add('on');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => bubble.classList.remove('on'), 3600);
  },
  hideBubble() {
    bubble.classList.remove('on');
  },
  placeBubble(ndc) {
    if (ndc.z > 1) return bubble.classList.add('off');
    bubble.classList.remove('off');
    const x = Math.min(size.w - 150, Math.max(150, (ndc.x * 0.5 + 0.5) * size.w));
    const y = Math.max(70, (-ndc.y * 0.5 + 0.5) * size.h - 40);
    bubble.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  },
  toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('on'), 3400);
  },
  showScroll(item, onClose) {
    scrollClose = onClose;
    $('#sTitle').textContent = item.title;
    // a row shows only when the item has it; a card or a note can rename the rows
    const L = item.labels || {};
    $('#lUser').textContent = L.user || 'Username';
    $('#lPass').textContent = L.pass || 'Password';
    $('#lNote').textContent = L.note || 'Chitthi';
    $('#rUser').hidden = !item.user;
    $('#rPass').hidden = !item.pass;
    $('#rUrl').hidden = !item.url;
    $('#sNoteRow').hidden = !item.note;
    $('#sNote').textContent = item.note || '';
    if (item.user) $('#sUser').textContent = item.user;
    if (item.pass) {
      const pass = $('#sPass');
      pass.dataset.secret = item.pass;
      pass.textContent = '•'.repeat(12);
      $('#sReveal').setAttribute('aria-pressed', 'false');
      $('#sReveal').textContent = 'Dikhao';
    }
    if (item.url) {
      const url = $('#sUrl');
      url.textContent = item.url.replace(/^https?:\/\//, '');
      url.href = item.url;
    }
    $('#sTags').innerHTML = '';
    for (const t of item.tags) {
      const li = document.createElement('li');
      li.textContent = t;
      $('#sTags').append(li);
    }
    scroll.hidden = false;
    requestAnimationFrame(() => scroll.classList.add('on'));
    setTimeout(() => $('#sClose').focus({ preventScroll: true }), 50);
  },
  hideScroll() {
    scroll.classList.remove('on');
    scrollClose = null;
    setTimeout(() => {
      if (!scroll.classList.contains('on')) scroll.hidden = true;
    }, 320);
  },
};

$('#sClose').addEventListener('click', () => (scrollClose ? scrollClose() : ui.hideScroll()));
$('#sReveal').addEventListener('click', (e) => {
  const pass = $('#sPass'), on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  e.currentTarget.textContent = on ? 'Chhupao' : 'Dikhao';
  pass.textContent = on ? pass.dataset.secret : '•'.repeat(12);
});
for (const b of document.querySelectorAll('[data-copy]')) {
  b.addEventListener('click', async () => {
    const src = b.dataset.copy === 'pass' ? $('#sPass').dataset.secret : $('#sUser').textContent;
    try {
      await navigator.clipboard.writeText(src);
      ui.toast(b.dataset.copy === 'pass' ? 'Password copy ho gaya.' : 'Username copy ho gaya.');
    } catch {
      ui.toast('Copy nahi hua: is frame ne clipboard band rakha hai.');
    }
  });
}

// ---------- ctx shared with every place ----------
const size = { w: innerWidth, h: innerHeight };
const pointer = new THREE.Vector2();
let lastActive = performance.now() / 1000;
const places = {};
let activeName = null, switching = false;

const ctx = {
  ui,
  size,
  pointer,
  idleFor: () => performance.now() / 1000 - lastActive,
  isActive: (n) => activeName === n,
  setCursor: (c) => (canvas.style.cursor = c),
  scrollSide: () => (size.w > 760 ? 1 : 0),
  setLockedUi(locked, opt = {}) {
    form.classList.toggle('off', !locked);
    pw.disabled = !locked;
    lockBtn.hidden = locked || activeName === 'shore';
    backBtn.hidden = locked || !opt.back;
  },
  setSr(items) {
    sr.innerHTML = '';
    for (const it of items) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = it.label;
      b.addEventListener('focus', () => it.focus && it.focus());
      b.addEventListener('blur', () => it.blur && it.blur());
      b.addEventListener('click', () => it.act());
      li.append(b);
      sr.append(li);
    }
    $('#sr').hidden = !items.length;
  },
  go,
};

function place(name) {
  if (!places[name]) {
    const p = MAKERS[name](ctx);
    p.camera.userData.baseFov = p.camera.fov;
    places[name] = p;
  }
  return places[name];
}

function fitCamera(cam) {
  // keep the horizontal framing of a 1.2 aspect on tall screens (phones)
  const aspect = size.w / size.h, base = cam.userData.baseFov;
  let fov = base;
  if (aspect < 1.2) {
    const h = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(base) / 2) * 1.2);
    fov = Math.min(92, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / aspect)));
  }
  if (cam.aspect !== aspect || cam.fov !== fov) {
    cam.aspect = aspect;
    cam.fov = fov;
    cam.updateProjectionMatrix();
  }
}

function enter(name) {
  const prev = activeName && places[activeName];
  if (prev && prev.exit) prev.exit();
  activeName = name;
  const p = place(name);
  fitCamera(p.camera);
  p.enter && p.enter();
  const h = HASH[name];
  if (location.hash.slice(1) !== h) history.replaceState(null, '', `#${h}`);
  document.body.dataset.place = name;
  if (HINTS[name] && !seen.has(name)) {
    seen.add(name);
    setTimeout(() => ui.toast(HINTS[name]), 900);
  }
}
const seen = new Set();
const HINTS = {
  hall: 'Jalraj ka ghar. Kisi darwaze pe click karo; 5 second kuch na karo to wo ek chakkar lagayega.',
  keyroom: 'Scroll, drag ya arrow keys: gufa mein aage-peeche. Kisi chaabi ya jellyfish pe click karo.',
  noteroom: 'Har chitthi ek botal mein. Drag, scroll ya arrow keys se ghoomo; kisi botal ya jellyfish pe click karo.',
  walletroom: 'Dooba jahaaz. Scroll, drag ya ↑/↓ se decks pe upar-neeche jao; kisi card ya khazane ki peti pe click karo.',
  godown: 'Upar se godown. Drag se ghoomo, scroll se paas ya door; kisi crate pe click karo, crane uthayegi.',
  pandubbi: 'Pandubbiyon ka bandar. Drag, scroll ya ←/→ se ghaat pe chalo; kisi pandubbi ya mast ke jhande pe click karo.',
  khazana: 'Jalraj ka khazana: har kamre ki pasandida cheezein. Kisi pe click karo.',
  retghadi: 'Jo jaldi khatam hogi wo sabse paas. Scroll ya ↑/↓ se raaste pe aage badho; kisi ret-ghadi pe click karo.',
  karigar: 'Karigar ka seep. Drag, scroll ya ←/→ se seep ke chaaron taraf ghoomo; kisi moti ya takhti pe click karo.',
  trash: 'Baayein wali sabse jaldi jalengi. Scroll ya drag se daayein-baayein. Kisi cheez pe click: wapas lao ya jalao (do baar).',
};

// build a place and compile its shaders without blocking the page; the first compile on Windows can take seconds
const prepared = {};
function prepare(name) {
  return (prepared[name] ||= (async () => {
    const p = place(name);
    try {
      await renderer.compileAsync(p.scene, p.camera);
    } catch (e) {
      console.warn('compileAsync', e);
    }
    return p;
  })());
}

async function go(name) {
  if (switching || name === activeName || !MAKERS[name]) return;
  switching = true;
  fade.classList.toggle('deep', name !== 'shore');
  fade.classList.add('on');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    await Promise.all([prepare(name), new Promise((r) => setTimeout(r, reduce ? 30 : 420))]);
    enter(name);
  } catch (e) {
    showError(e);
  }
  setTimeout(() => {
    fade.classList.remove('on');
    switching = false;
  }, 120);
}

// a prototype: show errors on screen so a screenshot is enough to report them
// every new message shows once; a repeat every frame stays quiet
let lastError = '';
function showError(e) {
  console.error(e);
  const msg = e && e.message ? e.message : String(e);
  if (msg === lastError) return;
  lastError = msg;
  ui.toast(`Gadbad: ${msg}. Page reload karo; screenshot bhej do.`);
}
addEventListener('error', (e) => showError(e.error || e.message));
addEventListener('unhandledrejection', (e) => showError(e.reason));
canvas.addEventListener('webglcontextlost', () => ui.toast('GPU ne 3D band kar diya. Page reload karo.'));

// ---------- input ----------
const touch = () => (lastActive = performance.now() / 1000);
const ndc = (e) => new THREE.Vector2((e.clientX / size.w) * 2 - 1, -(e.clientY / size.h) * 2 + 1);
let down = null;

canvas.addEventListener('pointermove', (e) => {
  touch();
  const n = ndc(e);
  pointer.copy(n);
  const p = places[activeName];
  if (down) {
    const dy = e.clientY - down.y, dx = e.clientX - down.x;
    if (Math.abs(e.clientY - down.y0) + Math.abs(e.clientX - down.x0) > 6) down.moved = true;
    if (down.moved && p.drag) p.drag(dy, dx);
    down.y = e.clientY;
    down.x = e.clientX;
  } else if (p && p.pointer && !switching) p.pointer(n);
});
canvas.addEventListener('pointerdown', (e) => {
  touch();
  down = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup', (e) => {
  const wasDrag = down && down.moved;
  down = null;
  if (wasDrag || switching) return;
  const p = places[activeName], n = ndc(e);
  if (p && p.pointer) p.pointer(n);
  if (p && p.click) p.click(n);
});
canvas.addEventListener('pointercancel', () => (down = null));
canvas.addEventListener(
  'wheel',
  (e) => {
    touch();
    const p = places[activeName];
    if (p && p.wheel) {
      e.preventDefault();
      p.wheel(e);
    }
  },
  { passive: false },
);
addEventListener('keydown', (e) => {
  touch();
  if (switching) return;
  const p = places[activeName];
  if (e.key === 'Escape') {
    if (p.escape && p.escape()) return;
    if (activeName !== 'shore' && activeName !== 'hall') go('hall');
    return;
  }
  if (e.target === pw) return;
  if (p.key && p.key(e)) e.preventDefault();
});
backBtn.addEventListener('click', () => go('hall'));
lockBtn.addEventListener('click', () => go('shore'));
addEventListener('hashchange', () => go(ROUTES[location.hash.slice(1)] || 'shore'));

function resize() {
  size.w = innerWidth;
  size.h = innerHeight;
  renderer.setSize(size.w, size.h, false);
  if (activeName) fitCamera(places[activeName].camera);
}
addEventListener('resize', resize);

// ---------- start ----------
async function start() {
  const fonts = Promise.all([
    document.fonts.load('700 72px Cinzel'),
    document.fonts.load('700 40px Nunito'),
    document.fonts.load('800 58px Nunito'),
  ]);
  await Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]);
  resize();
  const first = ROUTES[location.hash.slice(1)] || 'shore';
  await prepare(first);
  enter(first);
  let last = performance.now();
  const perf = { frames: 0, since: last + 3000 };
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    // ponytail: fixed 30 fps cap halves GPU work; slow sea motion still looks smooth. Raise MAX_FPS if a 60 fps mode is wanted.
    if (now - last < 1000 / MAX_FPS - 4) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const p = places[activeName];
    try {
      p.update(dt, now / 1000);
      renderer.render(p.scene, p.camera);
    } catch (e) {
      showError(e);
    }
    // every 2 s after a 3 s warm-up: under 80% of MAX_FPS, drop resolution one step (never back up, so it cannot flicker)
    if (now < perf.since) return;
    perf.frames++;
    if (now - perf.since > 2000) {
      const fps = (perf.frames * 1000) / (now - perf.since);
      if (fps < MAX_FPS * 0.8 && ratioStep < RATIOS.length - 1 && !document.hidden) {
        ratioStep++;
        renderer.setPixelRatio(Math.min(devicePixelRatio, RATIOS[ratioStep]));
      }
      perf.frames = 0;
      perf.since = now;
    }
  });
  loading.classList.add('done');
  setTimeout(() => loading.remove(), 700);
  // get the other places ready while the visitor is still on this one
  setTimeout(async () => {
    for (const n of Object.keys(MAKERS)) await prepare(n);
  }, 1500);
}
start();
