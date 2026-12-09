// Botal ghar: the Note room. A moonlit sandy lagoon, open water all round. Every note is a bottle stuck in the
// sand, each in its own shape. Bottles stand in rings around you; each ring is wider than the last, so many
// notes still fit. You turn on the spot (drag, scroll, arrow keys). Click a bottle: it rises, the cork pops
// and the letter slides out and unrolls. The three newest notes wait on glowing stone cairns in front of you.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { TAGS } from './hall.js';
import { readable } from './keyroom.js';
import {
  lerp, smooth, easeInOut, fbm2, canvasTexture, roundRect, causticMaterial, rockGeometry, rockMaterial, makeSnow, makeBubbles,
  makeRays, makeKelp, wanderer, labelSprite, rand, reduceMotion,
} from './common.js';

// sample data (prototype only); 22 notes, to show how the rings fill
export const NOTES = [
  { title: 'Recovery codes', added: 30, tags: ['personal'], glass: '#7cc4b2', note: 'Google 2FA backup:\n4821 9930 · 1177 5402 · 6630 2219\nEk code ek hi baar chalega.' },
  { title: 'Locker number', added: 140, tags: ['Bank'], glass: '#d9a25a', note: 'SBI locker 214, branch MG Road.\nChaabi alag dabbe mein hai.' },
  { title: 'Server SSH steps', added: 1, tags: ['Office'], glass: '#8fb8e8', note: '1. VPN chalu karo\n2. ssh deploy@10.0.4.12\n3. sudo systemctl restart app' },
  { title: 'Passport details', added: 260, tags: ['personal'], glass: '#9fd17a', note: 'Number: Z1234567\nExpiry: 2031\nRenewal 6 mahine pehle.' },
  { title: 'Gaadi insurance', added: 75, tags: ['personal', 'Bank'], glass: '#d9a25a', note: 'Policy 88-2231-09\nHar saal March mein renew.' },
  { title: 'Mummy ka gift', added: 4, tags: ['personal'], glass: '#c9a0e0', note: 'Silk saree (neela), ya naya phone.\nBudget 8000.' },
  { title: 'Team standup', added: 12, tags: ['Office'], glass: '#8fb8e8', note: 'Roz 10:30.\nLink calendar invite mein hai.' },
  { title: 'Wi-Fi mehmaan', added: 50, tags: ['personal'], glass: '#7cc4b2', note: 'Network: Kekda-Guest\nPassword fridge pe chipka hai.' },
  { title: 'Tax papers', added: 200, tags: ['Bank'], glass: '#d9a25a', note: 'Form 16, rent receipts, 80C proofs:\nsab "Tax 2026" folder mein.' },
  { title: 'Bike service', added: 6, tags: ['personal'], glass: '#c9a0e0', note: 'Agli service 12,000 km pe.\nChain lube har 500 km.' },
  { title: 'Gas connection', added: 90, tags: ['personal'], glass: '#9fd17a', note: 'Consumer no. 7731-22\nBooking ke liye SMS.' },
  { title: 'Doctor ki parchi', added: 20, tags: ['personal'], glass: '#7cc4b2', note: 'Dr. Mehta: Tue/Thu, 6 baje.\nDawai subah-shaam, khane ke baad.' },
  { title: 'Office address', added: 300, tags: ['Office'], glass: '#8fb8e8', note: 'Floor 4, Tower B.\nGate pass reception pe milega.' },
  { title: 'Laptop warranty', added: 110, tags: ['Office'], glass: '#c9a0e0', note: 'Serial 5CD-1234-XY\nWarranty March 2027 tak.' },
  { title: 'Rent agreement', added: 180, tags: ['Bank'], glass: '#d9a25a', note: '11 mahine, 1 April se.\nDeposit: do mahine ka kiraya.' },
  { title: 'Grocery list', added: 8, tags: ['personal'], glass: '#9fd17a', note: 'Atta, chai patti, doodh,\nkekde ke liye machhli.' },
  { title: 'Project ideas', added: 15, tags: ['Office'], glass: '#8fb8e8', note: 'Offline sync, QR export,\nJalraj ke naye kamre.' },
  { title: 'Blood group', added: 400, tags: ['personal'], glass: '#7cc4b2', note: 'Ghar mein sab: B+ aur O+.\nEmergency: 108.' },
  { title: 'PF number', added: 220, tags: ['Bank'], glass: '#d9a25a', note: 'UAN 1009 8877 6655\nPassbook EPFO site pe.' },
  { title: 'Books to read', added: 35, tags: ['personal'], glass: '#c9a0e0', note: 'Atomic Habits, Godaan,\nThe Old Man and the Sea.' },
  { title: 'Meeting room codes', added: 60, tags: ['Office'], glass: '#8fb8e8', note: 'Room 2: 4471\nRoom 5: 9902' },
  { title: 'Car parking', added: 25, tags: ['personal'], glass: '#9fd17a', note: 'Basement 2, pillar C-14.' },
];

const EYE = 1.4, BS = 0.8; // eye height; bottle size
// flat where the bottles stand, rising into dunes beyond them
const floorY = (x, z) => {
  const r = Math.hypot(x, z);
  return -0.25 + smooth(7, 11, r) * 0.3 * (fbm2(x * 0.2, z * 0.2, 3) - 0.5) + 0.9 * smooth(9, 18, r);
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const LETTER = '#ffb54d'; // the lit letter inside each bottle

// bottle shapes: a lathe profile [radius, height], the neck radius, and the rolled letter inside (radius, length, middle)
const SHAPES = [
  { prof: [[0, 0], [0.13, 0], [0.15, 0.04], [0.15, 0.3], [0.12, 0.38], [0.05, 0.44], [0.045, 0.56], [0.05, 0.58], [0, 0.58]], neck: 0.05, roll: 0.045, len: 0.22, mid: 0.17 },
  { prof: [[0, 0], [0.1, 0], [0.11, 0.03], [0.11, 0.42], [0.09, 0.5], [0.04, 0.58], [0.035, 0.76], [0.042, 0.78], [0, 0.78]], neck: 0.04, roll: 0.045, len: 0.3, mid: 0.22 }, // tall
  { prof: [[0, 0], [0.08, 0], [0.16, 0.06], [0.19, 0.16], [0.17, 0.27], [0.09, 0.33], [0.04, 0.37], [0.035, 0.55], [0.042, 0.57], [0, 0.57]], neck: 0.04, roll: 0.045, len: 0.16, mid: 0.17 }, // round flask
  { prof: [[0, 0], [0.15, 0], [0.17, 0.03], [0.17, 0.27], [0.14, 0.31], [0.1, 0.33], [0.1, 0.37], [0.11, 0.38], [0, 0.38]], neck: 0.1, roll: 0.05, len: 0.2, mid: 0.15 }, // wide jar
  { prof: [[0, 0], [0.06, 0], [0.065, 0.02], [0.065, 0.42], [0.05, 0.45], [0.05, 0.5], [0.056, 0.51], [0, 0.51]], neck: 0.05, roll: 0.035, len: 0.3, mid: 0.22 }, // slim vial
];
for (const s of SHAPES) {
  s.geo = new THREE.LatheGeometry(s.prof.map(([x, y]) => new THREE.Vector2(x, y)), 24);
  s.top = s.prof[s.prof.length - 1][1];
}
const corkMat = new THREE.MeshStandardMaterial({ color: '#a07850', roughness: 0.9 });

// a small wooden board stuck in the sand, the name burnt in, a dot per friend (tag); it glows a little at night
function signTexture(item, badge) {
  return canvasTexture(512, 168, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 4, 4, w - 8, h - 8, 14);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#ecd9ae');
    bg.addColorStop(1, '#d2b37a');
    g.fillStyle = bg;
    g.fill();
    g.strokeStyle = '#5a3a1a';
    g.lineWidth = 6;
    g.stroke();
    g.fillStyle = '#2a1808';
    g.font = '800 60px Nunito, sans-serif';
    g.textBaseline = 'middle';
    let title = item.title;
    const room = w - 56 - (badge ? 130 : 0);
    while (g.measureText(title).width > room && title.length > 4) title = title.slice(0, -2) + '…';
    g.fillText(title, 28, 62);
    item.tags.forEach((name, i) => {
      g.beginPath();
      g.arc(42 + i * 34, 128, 12, 0, Math.PI * 2);
      g.fillStyle = (TAGS.find((t) => t.name === name) || {}).tint || '#5a4a3a';
      g.fill();
    });
    if (badge) {
      roundRect(g, w - 150, 34, 122, 54, 27);
      g.fillStyle = '#e0a63a';
      g.fill();
      g.fillStyle = '#2a1806';
      g.font = '800 32px Nunito, sans-serif';
      g.textAlign = 'center';
      g.fillText(badge, w - 89, 62);
    }
  }).tex;
}
// lift: height of the board's middle above the sand
function makeSign(item, size, badge = null, lift = 0.3 * size) {
  const g = new THREE.Group();
  const tex = signTexture(item, badge);
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.45, roughness: 0.85, transparent: true });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(0.72 * size, 0.236 * size), mat);
  board.position.y = lift;
  g.add(board);
  const len = lift - 0.1 * size;
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.015 * size, 0.015 * size, len, 6), corkMat);
  stick.position.set(0, len / 2, -0.01);
  g.add(stick);
  g.userData = { board, mat };
  return g;
}

function makeBottle(item, S) {
  const g = new THREE.Group();
  const glass = new THREE.Mesh(
    S.geo,
    new THREE.MeshPhysicalMaterial({ color: item.glass, roughness: 0.08, transparent: true, opacity: 0.5, clearcoat: 1, depthWrite: false }),
  );
  glass.renderOrder = 3;
  g.add(glass);
  const cork = new THREE.Mesh(new THREE.CylinderGeometry(S.neck * 0.9, S.neck * 0.75, 0.08, 12), corkMat);
  cork.position.y = S.top + 0.02;
  g.add(cork);
  const paper = new THREE.Mesh(
    new THREE.CylinderGeometry(S.roll, S.roll, S.len, 14),
    new THREE.MeshStandardMaterial({ color: '#e7d6ae', roughness: 0.9, emissive: LETTER, emissiveIntensity: 0.8 }),
  );
  paper.position.y = S.mid;
  g.add(paper);
  return { g, cork, paper };
}

// the unrolled letter: parchment with the title and the note, made the first time it is opened
function sheetTexture(item) {
  return canvasTexture(560, 400, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 4, 4, w - 8, h - 8, 18);
    const pg = g.createLinearGradient(0, 0, 0, h);
    pg.addColorStop(0, '#f6ead0');
    pg.addColorStop(1, '#e2cb98');
    g.fillStyle = pg;
    g.fill();
    g.strokeStyle = '#7a5428';
    g.lineWidth = 5;
    g.stroke();
    g.fillStyle = '#22160a';
    g.font = '800 44px Nunito, sans-serif';
    g.textBaseline = 'top';
    g.fillText(item.title, 30, 26, w - 60);
    g.font = '700 32px Nunito, sans-serif';
    g.fillStyle = '#3a2810';
    item.note.split('\n').slice(0, 6).forEach((line, i) => g.fillText(line, 30, 100 + i * 46, w - 60));
  }).tex;
}

export function createNoteRoom(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1230');
  scene.fog = new THREE.FogExp2(new THREE.Color('#16224a'), 0.055);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 120);

  scene.add(new THREE.HemisphereLight('#9fb4ff', '#3a2f20', 0.9));
  const moonLight = new THREE.DirectionalLight('#dfe8ff', 0.85);
  moonLight.position.set(-4, 12, -6);
  scene.add(moonLight);

  // the moon, seen through the water, and its light coming down in shafts
  const glowTex = canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 31);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }).tex;
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#eef0ff', fog: false, transparent: true, depthWrite: false }));
  moon.position.set(-9, 15, -17);
  moon.scale.setScalar(6);
  scene.add(moon);
  const rays = makeRays(6, 7, '#c9d8ff', 0.07);
  scene.add(rays.obj);

  // darker sand, so the lit bottles stand out; it rises into dunes beyond the rings
  const fg = new THREE.PlaneGeometry(48, 48, 110, 110);
  fg.rotateX(-Math.PI / 2);
  const fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) fp.setY(i, floorY(fp.getX(i), fp.getZ(i)));
  fg.computeVertexNormals();
  const floorMat = causticMaterial('#7d6e52', 0.1);
  scene.add(new THREE.Mesh(fg, floorMat));

  // ---------- bottles, ring after ring ----------
  // a ring takes one bottle per 1.45 m of its length; the next ring is 1.5 m further out and its boards sit higher
  const rings = [];
  for (let left = NOTES.length, r = 4.6; left > 0; r += 1.7) {
    const n = Math.min(left, Math.floor((2 * Math.PI * r) / 1.45));
    rings.push({ r, n });
    left -= n;
  }
  const outer = rings[rings.length - 1].r;
  const step0 = (Math.PI * 2) / rings[0].n;
  let idx = 0;
  const bottles = [];
  for (const [k, ring] of rings.entries()) {
    const step = (Math.PI * 2) / ring.n;
    for (let j = 0; j < ring.n; j++, idx++) {
      const item = NOTES[idx], S = SHAPES[idx % SHAPES.length];
      // the first ring leaves gaps straight ahead for the cairns
      const a = (j + (k === 0 ? 0.5 : 0)) * step, x = Math.sin(a) * ring.r, z = -Math.cos(a) * ring.r, y = floorY(x, z);
      const pivot = new THREE.Group();
      pivot.position.set(x, y - 0.06, z); // a little sunk in the sand
      pivot.rotation.set(0, -a, 0); // upright, all in line
      const bot = makeBottle(item, S);
      bot.g.scale.setScalar(BS);
      pivot.add(bot.g);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: LETTER, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.position.y = S.mid * BS;
      glow.scale.setScalar(0.55);
      pivot.add(glow);
      scene.add(pivot);
      // its board stands just to its right as you face it, on a tall stick so it shows above the bottles and cairns
      // in front; outer rings get bigger, higher boards, so every board reads the same size
      const size = ring.r / 3.4, sign = makeSign(item, size, null, 0.8 + 0.3 * k + 0.05 * k * k);
      sign.position.set(x + Math.cos(a) * 0.36 * size, y, z + Math.sin(a) * 0.36 * size);
      sign.lookAt(0, sign.position.y, 0);
      sign.userData.board.userData.note = idx;
      scene.add(sign);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.0, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.y = 0.4;
      hit.userData.note = idx;
      pivot.add(hit);
      bottles.push({ item, S, a, ring: k, pivot, cork: bot.cork, paper: bot.paper, glow, sign, hit, sheet: null, home: pivot.position.clone(), homeQ: pivot.quaternion.clone(), k: 0, want: 0, shown: false, hover: 0, dim: 0, ph: rand(0, 6) });
    }
  }

  // boulders and tall dark kelp make the far wall of the lagoon, beyond the last ring
  const boulder = rockMaterial('#3e4456');
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rand(-0.15, 0.15), r = outer + rand(4.5, 7), s = rand(0.7, 1.8);
    const m = new THREE.Mesh(rockGeometry(s, i * 3.1, 0.35, 18), boulder);
    m.position.set(Math.sin(a) * r, floorY(Math.sin(a) * r, -Math.cos(a) * r) + s * 0.2, -Math.cos(a) * r);
    m.scale.y = rand(0.6, 1.2);
    scene.add(m);
  }
  const kelp = makeKelp(
    46,
    () => {
      const a = rand(0, Math.PI * 2), r = outer + rand(3, 6);
      const x = Math.sin(a) * r, z = -Math.cos(a) * r;
      return { x, y: floorY(x, z) - 0.1, z };
    },
    ['#1f5a52', '#2a6b5c', '#3a6a45'],
  );
  scene.add(kelp.obj);
  const snow = makeSnow(350, new THREE.Box3(new THREE.Vector3(-10, -0.3, -10), new THREE.Vector3(10, 7, 10)), '#dfe6ff');
  scene.add(snow.obj);
  const bubbles = makeBubbles(30, { x0: -6, x1: 6, y0: -0.3, y1: 7, z0: -6, z1: 6 });
  scene.add(bubbles.obj);

  // ---------- the three newest notes, each on a small cairn of glowing stones, in the gaps straight ahead ----------
  const RECENT = bottles.slice().sort((p, q) => p.item.added - q.item.added).slice(0, 3);
  const stoneMat = rockMaterial('#59606a');
  const mossMat = Object.assign(rockMaterial('#4f5a60'), { emissive: new THREE.Color('#3fe0b0'), emissiveIntensity: 0.25 });
  const cairns = RECENT.map((b, i) => {
    const a = (i - 1) * step0, x = Math.sin(a) * 3.0, z = -Math.cos(a) * 3.0, y = floorY(x, z);
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let h = 0;
    for (const [n, r] of [0.32, 0.24, 0.17].entries()) {
      const st = new THREE.Mesh(rockGeometry(r, i * 7 + n, 0.22, 14), n === 2 ? mossMat : stoneMat);
      st.scale.y = 0.38;
      st.position.y = h + r * 0.3;
      st.rotation.y = rand(0, 3);
      h += r * 0.62;
      g.add(st);
    }
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#3fe0b0', transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.y = h * 0.6;
    glow.scale.setScalar(1.1);
    g.add(glow);
    g.lookAt(0, y, 0); // its front faces you
    const small = makeBottle(b.item, b.S);
    small.g.scale.setScalar(0.45);
    small.g.rotation.z = Math.PI / 2;
    small.g.position.set(0.12, h + 0.04, 0.14);
    g.add(small.g);
    const sign = makeSign(b.item, 0.75, b.item.added < 7 ? 'Naya' : null);
    sign.position.set(0, h - 0.02, -0.04);
    sign.userData.board.userData.cairn = i;
    g.add(sign);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.7, h + 0.5, 0.7), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = (h + 0.5) / 2;
    hit.userData.cairn = i;
    g.add(hit);
    scene.add(g);
    return { b, g, sign, hit, glow, hover: 0, ph: rand(0, 6) };
  });

  // friends walk the sand around you; click one to light only its bottles
  const friends = TAGS.map((tg) => {
    const c = tg.make();
    c.group.scale.multiplyScalar(0.6);
    scene.add(c.group);
    // out between the cairns and the bottles, not at your feet
    const w = wanderer(c, { x0: -2.4, x1: 2.4, z0: -4.1, z1: -3.4 }, floorY, 0.2);
    const label = labelSprite(tg.name, tg.color);
    label.material.fog = false;
    scene.add(label);
    return { name: tg.name, c, w, label };
  });
  let filter = null;
  function setFilter(name) {
    filter = filter === name ? null : name;
    const f = friends.find((x) => x.name === name);
    if (f) f.w.hop();
    const n = filter ? NOTES.filter((x) => x.tags.includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} botlein chamak rahi hain. Dobara click karo to sab wapas.` : 'Sab botlein wapas.');
  }

  // Jalraj swims slow circles over your head; his collar lantern lights what he passes
  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);
  const lantern = new THREE.PointLight('#ffd9a0', 4, 6, 1.6);
  scene.add(lantern);

  // ---------- state ----------
  let yaw = 0, yawWant = 0, hovered = -1, hoverCairn = -1, srFocus = -1, open = -1, swim = 0;
  const ray = new THREE.Raycaster();
  const hits = bottles.flatMap((b) => [b.hit, b.sign.userData.board]).concat(cairns.flatMap((c) => [c.hit, c.sign.userData.board]));
  const tmp = new THREE.Vector3(), tmpW = new THREE.Vector3(), fwd = new THREE.Vector3(), right = new THREE.Vector3();
  const look = new THREE.Object3D();
  const turnTo = (a) => (yawWant = yaw + wrap(a - yaw));

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return h.object.userData;
    for (const f of friends) if (ray.intersectObject(f.c.group, true).length) return { friend: f };
    return null;
  }
  function openNote(i) {
    if (open === i) return;
    closeNote();
    const b = bottles[i];
    turnTo(b.a);
    b.want = 1;
    b.shown = false;
    open = i;
  }
  function closeNote() {
    if (open < 0) return;
    bottles[open].want = 0;
    open = -1;
    ctx.ui.hideScroll();
  }

  // one number per bottle, 0 = in the sand, 1 = open in front of you; every step of the opening is read off it,
  // so closing simply runs it backwards
  function pose(b) {
    const k = b.k, e = easeInOut(smooth(0, 0.35, k));
    // in front of you, on the side away from the parchment, low enough that the letter above it stays in view
    tmp.copy(camera.position).addScaledVector(fwd, 1.5).addScaledVector(right, -0.42 * ctx.scrollSide());
    tmp.y = 1.3 - (b.S.top + 0.3) * BS;
    b.pivot.position.lerpVectors(b.home, tmp, e);
    look.position.copy(tmp);
    look.lookAt(camera.position.x, tmp.y, camera.position.z);
    b.pivot.quaternion.slerpQuaternions(b.homeQ, look.quaternion, e);
    const pop = smooth(0.35, 0.5, k);
    b.cork.position.set(pop * 0.1, b.S.top + 0.02 + pop * 0.22, 0);
    b.cork.rotation.z = -pop * 1.3;
    const rise = smooth(0.5, 0.75, k), unroll = smooth(0.75, 1, k);
    b.paper.position.y = b.S.mid + rise * (b.S.top + 0.3 - b.S.mid);
    b.paper.visible = unroll < 0.3;
    if (unroll > 0) {
      if (!b.sheet) {
        b.sheet = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.44), new THREE.MeshBasicMaterial({ map: sheetTexture(b.item), transparent: true, side: THREE.DoubleSide, fog: false }));
        b.pivot.children[0].add(b.sheet);
      }
      b.sheet.visible = true;
      b.sheet.position.y = b.S.top + 0.3;
      b.sheet.scale.set(Math.max(0.03, unroll), 0.25 + 0.75 * unroll, 1);
    } else if (b.sheet) b.sheet.visible = false;
  }

  function update(dt, t) {
    floorMat.userData.uTime.value = t;
    rays.update(dt, t);
    kelp.update(dt, t);
    snow.update(dt, t);
    bubbles.update(dt, t);

    // you stand in the middle and turn
    yaw = lerp(yaw, yawWant, Math.min(1, dt * 4));
    fwd.set(Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(Math.cos(yaw), 0, Math.sin(yaw));
    camera.position.set(0, EYE + ctx.pointer.y * 0.12, 0).addScaledVector(right, ctx.pointer.x * 0.25);
    camera.lookAt(tmp.copy(fwd).multiplyScalar(4.6).setY(0.25 + ctx.pointer.y * 0.2).addScaledVector(right, ctx.pointer.x * 0.5));
    camera.updateMatrixWorld();

    for (const [i, b] of bottles.entries()) {
      const hot = i === hovered || i === srFocus || i === open;
      b.hover = lerp(b.hover, hot ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || b.item.tags.includes(filter);
      b.dim = lerp(b.dim, match ? 0 : 1, Math.min(1, dt * 5));
      const lit = (0.8 + 0.12 * Math.sin(t * 1.3 + b.ph) + b.hover * 0.9 + (filter && match ? 0.5 : 0)) * (1 - 0.8 * b.dim);
      b.paper.material.emissiveIntensity = lit;
      b.glow.material.opacity = 0.45 * lit;
      b.sign.userData.mat.emissiveIntensity = (0.45 + b.hover * 0.45) * (1 - 0.75 * b.dim);
      b.sign.userData.mat.color.setScalar(1 - 0.55 * b.dim);
      const k0 = b.k;
      b.k = b.want ? Math.min(1, b.k + dt / (reduceMotion ? 0.2 : 1.5)) : Math.max(0, b.k - dt / (reduceMotion ? 0.15 : 0.8));
      if (b.k > 0 || k0 > 0) pose(b);
      // the parchment comes once the letter is out
      if (b.want && b.k > 0.95 && !b.shown) {
        b.shown = true;
        ctx.ui.showScroll(b.item, () => closeNote());
      }
    }
    for (const [i, c] of cairns.entries()) {
      c.hover = lerp(c.hover, i === hoverCairn ? 1 : 0, Math.min(1, dt * 7));
      c.sign.userData.mat.emissiveIntensity = 0.45 + c.hover * 0.45;
      c.glow.material.opacity = 0.4 + 0.12 * Math.sin(t * 1.1 + c.ph) + c.hover * 0.3;
    }
    for (const f of friends) {
      f.w.update(dt, t);
      f.label.position.copy(f.c.group.position).add(tmpW.set(0, 0.55, 0));
      const ls = 0.5 * (filter === f.name ? 1.25 : 1);
      f.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }

    swim += dt * 0.24;
    const g = pet.group;
    g.position.set(Math.sin(swim) * 3.8, 1.9 + Math.sin(t * 0.9) * 0.12, -Math.cos(swim) * 3.8);
    g.rotation.y = -swim; // along the circle
    pet.swimFreq = 0.8;
    pet.swimAmp = 0.1;
    pet.update(dt);
    lantern.position.copy(g.position).add(tmpW.set(0, -0.3, 0));
  }

  const TURN = step0; // one bottle per arrow press
  return {
    scene,
    camera,
    update,
    pointer(ndc) {
      const p = pick(ndc);
      hovered = p && p.note !== undefined ? p.note : -1;
      hoverCairn = p && p.cairn !== undefined ? p.cairn : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.note !== undefined) openNote(p.note);
      else if (p.cairn !== undefined) openNote(bottles.indexOf(cairns[p.cairn].b));
      else setFilter(p.friend.name);
    },
    wheel(e) {
      yawWant += (e.deltaY + e.deltaX) * 0.0015;
    },
    drag(dy, dx) {
      yawWant -= (dx || 0) * 0.005;
    },
    key(e) {
      if (e.key === 'ArrowRight' || e.key === 'd') yawWant += TURN;
      else if (e.key === 'ArrowLeft' || e.key === 'a') yawWant -= TURN;
      else return false;
      return true;
    },
    escape() {
      if (open < 0) return false;
      closeNote();
      return true;
    },
    enter() {
      yaw = yawWant = 0;
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(
        cairns
          .map((c) => ({ label: `Nayi chitthi: ${c.b.item.title}`, act: () => openNote(bottles.indexOf(c.b)) }))
          .concat(
            bottles.map((b, i) => ({
              label: `Botal: ${b.item.title}`,
              focus: () => {
                srFocus = i;
                turnTo(b.a);
              },
              blur: () => (srFocus = -1),
              act: () => openNote(i),
            })),
          )
          .concat(friends.map((f) => ({ label: `Dost ${f.name}: sirf iski botlein chamkao`, act: () => setFilter(f.name) }))),
      );
    },
    exit() {
      closeNote();
      ctx.setCursor('');
    },
  };
}
