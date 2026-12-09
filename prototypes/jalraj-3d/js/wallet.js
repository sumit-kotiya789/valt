// Tijori jahaaz: the Wallet room. The hold of a sunken ship, lit by lanterns. Cards hang in brass frames on the
// back wall, four to a deck, deck above deck; you rise and sink between the decks (scroll, drag, up/down keys).
// More cards simply make the hold taller. The three newest lie fanned out in an open treasure chest on the floor.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { makeEmblem, METALS } from './props.js';
import { TAGS } from './hall.js';
import { plateTexture, readable, TAG_W, TAG_H } from './keyroom.js';
import { clamp, lerp, easeInOut, canvasTexture, roundRect, woodFill, makeSnow, makeBubbles, makeRays, wanderer, labelSprite, rand, reduceMotion } from './common.js';

// sample data (prototype only)
export const CARDS = [
  { title: 'Salary debit card', kind: 'DEBIT', color: '#1f4e79', user: 'A SHARMA', pass: '4821 7730 1192 0457', exp: '08/29', tags: ['Bank'], added: 40 },
  { title: 'Travel credit card', kind: 'CREDIT', color: '#6b2d5c', user: 'A SHARMA', pass: '5312 0098 4471 2210', exp: '11/28', tags: ['Bank'], added: 3 },
  { title: 'Office ID card', kind: 'ID', color: '#2e5d4f', user: 'A Sharma, EMP 1042', pass: 'EMP-1042', exp: '03/27', tags: ['Office'], added: 200 },
  { title: 'Metro smart card', kind: 'TRAVEL', color: '#8a5a1c', user: 'A SHARMA', pass: '0042 1180 3391', exp: '—', tags: ['personal'], added: 15 },
  { title: 'Gym membership', kind: 'MEMBER', color: '#3b3b6d', user: 'Arjun S', pass: 'GYM-55821', exp: '12/26', tags: ['personal'], added: 9 },
  { title: 'Health insurance', kind: 'INSURANCE', color: '#145a6e', user: 'Sharma parivaar', pass: 'POL-88-2231', exp: '04/27', tags: ['personal', 'Bank'], added: 120 },
  { title: 'Library card', kind: 'MEMBER', color: '#5c3d2e', user: 'A SHARMA', pass: 'LIB-0091', exp: '01/28', tags: ['personal'], added: 300 },
  { title: 'Fuel card', kind: 'FUEL', color: '#7a2e1f', user: 'OFFICE POOL', pass: '6011 2299 0012 7781', exp: '06/27', tags: ['Office'], added: 2 },
  { title: 'Driving licence', kind: 'ID', color: '#3d4a2a', user: 'Arjun Sharma', pass: 'DL-14-2019-0012345', exp: '2039', tags: ['personal'], added: 600 },
  { title: 'Shopping gift card', kind: 'GIFT', color: '#8c2f6a', user: '—', pass: '7788 1200 4455', exp: '09/27', tags: ['personal'], added: 5 },
].map((c) => ({ ...c, labels: { user: 'Naam (card pe)', pass: 'Card number', note: 'Valid till' }, note: c.exp }));

const PER = 4, DECK = 1.9, Y0 = 2.1, WALL = -3; // cards per deck, deck height, first deck's card height, back wall z
const COLS = [-2.4, -0.8, 0.8, 2.4];
const CARD_W = 0.86, CARD_H = 0.54;

// the card's face: its colour, a chip for bank cards, the last four digits, the name and the expiry
function cardTexture(c) {
  return canvasTexture(512, 322, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 0, 0, w, h, 26);
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, c.color);
    bg.addColorStop(1, '#0d0d14');
    g.fillStyle = bg;
    g.fill();
    g.globalAlpha = 0.12;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(w * 0.86, h * 0.1, 170, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = '800 28px Nunito, sans-serif';
    g.textBaseline = 'top';
    g.fillText(c.kind, 30, 26);
    if (['DEBIT', 'CREDIT', 'FUEL'].includes(c.kind)) {
      roundRect(g, 30, 110, 70, 52, 9);
      g.fillStyle = '#d8b04e';
      g.fill();
    }
    const digits = c.pass.replace(/\D/g, '');
    g.fillStyle = '#ffffff';
    g.font = '800 40px Nunito, sans-serif';
    g.fillText(`•••• ${digits.slice(-4) || c.pass.slice(-4)}`, 30, 186);
    g.font = '700 24px Nunito, sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillText(c.user.toUpperCase().slice(0, 22), 30, 258);
    g.textAlign = 'right';
    g.fillText(c.exp, w - 30, 258);
  }).tex;
}

export function makeCard(c) {
  const g = new THREE.Group();
  const face = new THREE.MeshStandardMaterial({ map: cardTexture(c), roughness: 0.35, metalness: 0.1, emissive: '#ffffff', emissiveIntensity: 0.42, transparent: true });
  face.emissiveMap = face.map;
  const front = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W, CARD_H), face);
  front.position.z = 0.006;
  g.add(front);
  const back = new THREE.Mesh(new THREE.BoxGeometry(CARD_W * 0.98, CARD_H * 0.97, 0.01), new THREE.MeshStandardMaterial({ color: '#1a1a22', roughness: 0.5 }));
  g.add(back);
  g.userData.face = face;
  return g;
}

export function createWalletRoom(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#081820');
  scene.fog = new THREE.FogExp2(new THREE.Color('#14262b'), 0.05);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 120);
  scene.add(new THREE.HemisphereLight('#b4dce4', '#6a4422', 1.4));
  const sun = new THREE.DirectionalLight('#bfe6f0', 0.45); // daylight leaking in from the broken deck above
  sun.position.set(2, 14, 4);
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#ffe2b8', 0.8); // warm light from where you stand, so the wall reads clearly
  fill.position.set(0, 5, 12);
  scene.add(fill);

  const decks = Math.ceil(CARDS.length / PER);
  const H = Y0 + decks * DECK + 0.8; // height of the hold
  const plankTex = (base, rx, ry) => {
    const t = canvasTexture(512, 512, (g, w, h) => woodFill(g, w, h, base)).tex;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    return t;
  };
  const wood = (base, rx, ry) => new THREE.MeshStandardMaterial({ map: plankTex(base, rx, ry), roughness: 0.9 });

  // back wall, side walls, floor
  const back = new THREE.Mesh(new THREE.PlaneGeometry(10, H + 1), wood('#6e4c30', 3, (H + 1) / 2.5));
  back.position.set(0, (H + 1) / 2 - 0.5, WALL - 0.05);
  scene.add(back);
  for (const s of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.PlaneGeometry(11, H + 1), wood('#5a3f28', 3.4, (H + 1) / 2.5));
    side.rotation.y = -s * Math.PI / 2;
    side.position.set(s * 4.7, (H + 1) / 2 - 0.5, 2.5);
    scene.add(side);
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 11), wood('#6a4a2c', 3, 3.4));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = 2.5;
  scene.add(floor);

  // heavy posts and the ship's ribs
  const beamMat = wood('#2e1f12', 0.3, 4);
  for (const x of [-3.45, 3.45, -4.5, 4.5]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, H + 1, 0.28), beamMat);
    post.position.set(x, (H + 1) / 2 - 0.5, WALL + 0.1);
    scene.add(post);
  }
  const brass = new THREE.MeshStandardMaterial({ ...METALS.brass });
  const iron = new THREE.MeshStandardMaterial({ color: '#3b3f44', metalness: 0.7, roughness: 0.5 });

  // one deck per four cards: a shelf, a lantern and a porthole showing the sea outside
  const lanterns = [];
  for (let d = 0; d < decks; d++) {
    const y = Y0 + d * DECK;
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.1, 0.9), wood('#5e4128', 4, 0.4));
    shelf.position.set(0, y - 0.62, WALL + 0.45);
    scene.add(shelf);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.16, 0.08), beamMat);
    lip.position.set(0, y - 0.6, WALL + 0.9);
    scene.add(lip);
    const lx = d % 2 ? 3.0 : -3.0;
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.24, 10), new THREE.MeshStandardMaterial({ color: '#ffcf7a', emissive: '#ffae45', emissiveIntensity: 2 }));
    lamp.position.set(lx, y + 0.55, WALL + 0.6);
    scene.add(lamp);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.1, 10), iron);
    cap.position.set(lx, y + 0.72, WALL + 0.6);
    scene.add(cap);
    const light = new THREE.PointLight('#ffb45a', 11, 9, 1.3);
    light.position.set(lx, y + 0.5, WALL + 1.0);
    scene.add(light);
    lanterns.push({ light, ph: rand(0, 6) });
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.05, 10, 28), brass);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(s * 4.66, y + 0.1, -1.2);
      scene.add(ring);
      const sea = new THREE.Mesh(new THREE.CircleGeometry(0.26, 24), new THREE.MeshBasicMaterial({ color: '#3fa8d8' }));
      sea.rotation.y = -s * Math.PI / 2;
      sea.position.set(s * 4.68, y + 0.1, -1.2);
      scene.add(sea);
    }
  }

  // things on the floor: barrels, the ship's wheel, a hanging chain, and coins everywhere
  for (const [x, z, r] of [[-3.6, 0.2, 0], [-3.9, 1.0, 0.4], [3.7, 0.6, 1.2]]) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.3, 0.8, 16), wood('#6a4728', 1, 1));
    b.position.set(x, 0.4, z);
    b.rotation.y = r;
    scene.add(b);
    for (const y of [0.15, 0.65]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.335, 0.015, 6, 24), iron);
      band.rotation.x = Math.PI / 2;
      band.position.set(x, y, z);
      scene.add(band);
    }
  }
  const wheel = makeEmblem('wheel');
  wheel.scale.setScalar(1.3);
  wheel.position.set(4.55, 1.2, 0.6);
  wheel.rotation.y = -Math.PI / 2;
  scene.add(wheel);
  const coinGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.012, 12);
  const coins = new THREE.InstancedMesh(coinGeo, new THREE.MeshStandardMaterial({ ...METALS.gold }), 140);
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 140; i++) {
      const a = rand(0, Math.PI * 2), r = Math.pow(Math.random(), 0.6) * 2.6;
      e.set(rand(-0.3, 0.3), rand(0, 3), rand(-0.3, 0.3));
      m.compose(new THREE.Vector3(-1.2 + Math.cos(a) * r, 0.01, -0.3 + Math.sin(a) * r * 0.6), q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
      coins.setMatrixAt(i, m);
    }
  }
  scene.add(coins);

  // light and bits of sea falling through the broken deck above
  const rays = makeRays(4, 3, '#bfe6f0', 0.08);
  rays.obj.position.set(0, H - 12, 0);
  scene.add(rays.obj);
  const snow = makeSnow(260, new THREE.Box3(new THREE.Vector3(-4.4, 0, -2.8), new THREE.Vector3(4.4, H, 3)), '#e7ddc8');
  scene.add(snow.obj);
  const bubbles = makeBubbles(20, { x0: -4, x1: 4, y0: 0, y1: H, z0: -2.5, z1: 2 });
  scene.add(bubbles.obj);

  // ---------- cards on the wall ----------
  const cards = CARDS.map((item, i) => {
    const d = Math.floor(i / PER), x = COLS[i % PER], y = Y0 + d * DECK;
    const frame = new THREE.Group();
    frame.position.set(x, y, WALL + 0.02);
    for (const [w, h, fx, fy] of [[1.02, 0.06, 0, 0.36], [1.02, 0.06, 0, -0.36], [0.06, 0.78, -0.48, 0], [0.06, 0.78, 0.48, 0]]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), brass);
      bar.position.set(fx, fy, 0);
      frame.add(bar);
    }
    scene.add(frame);
    const card = makeCard(item);
    const home = new THREE.Vector3(x, y, WALL + 0.06);
    card.position.copy(home);
    scene.add(card);
    const plate = new THREE.Sprite(new THREE.SpriteMaterial({ map: plateTexture(item), transparent: true, fog: false }));
    plate.position.set(x, y + 0.6, WALL + 0.2);
    plate.userData.card = i;
    scene.add(plate);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.75, 0.2), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.copy(home);
    hit.userData.card = i;
    scene.add(hit);
    return { item, d, card, face: card.userData.face, plate, hit, home, k: 0, want: 0, shown: false, hover: 0, dim: 0 };
  });

  // ---------- the treasure chest with the three newest cards ----------
  const chest = new THREE.Group();
  chest.position.set(-1.2, 0, -0.3);
  chest.rotation.y = 0.25;
  {
    const body = wood('#6b4423', 1, 0.6);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.5, 0.66), body);
    base.position.y = 0.25;
    chest.add(base);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 1.1, 18, 1, false, 0, Math.PI), body);
    lid.rotation.z = Math.PI / 2;
    lid.rotation.y = 0;
    const hinge = new THREE.Group();
    hinge.position.set(0, 0.5, -0.33);
    hinge.rotation.x = -1.9; // thrown open
    lid.position.set(0, 0, 0.33);
    hinge.add(lid);
    chest.add(hinge);
    for (const x of [-0.42, 0.42]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 0.68), brass);
      band.position.set(x, 0.25, 0);
      chest.add(band);
    }
    const heap = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ ...METALS.gold, roughness: 0.4 }));
    heap.scale.set(1.0, 0.25, 0.6);
    heap.position.y = 0.46;
    chest.add(heap);
  }
  scene.add(chest);
  const RECENT = cards.slice().sort((p, q) => p.item.added - q.item.added).slice(0, 3);
  const fanned = RECENT.map((c, i) => {
    const g = makeCard(c.item);
    g.scale.setScalar(0.62);
    g.position.set((i - 1) * 0.3, 0.68, 0.02 * i);
    g.rotation.z = (1 - i) * 0.32;
    g.rotation.x = -0.2;
    chest.add(g);
    const fresh = c.item.added < 7;
    const when = c.item.added === 0 ? 'aaj jodi' : `${c.item.added} din pehle jodi`;
    const plate = new THREE.Sprite(new THREE.SpriteMaterial({ map: plateTexture(c.item, when, fresh ? 'Naya' : null), transparent: true, fog: false }));
    plate.position.set((i - 1) * 0.62, 1.08 + (i % 2) * 0.2, 0.1);
    plate.userData.fan = i;
    chest.add(plate);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.2), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.copy(g.position);
    hit.userData.fan = i;
    chest.add(hit);
    return { c, plate, hit, hover: 0 };
  });

  // friends walk the floor of the hold; click one to light only its cards
  const friends = TAGS.map((tg) => {
    const c = tg.make();
    c.group.scale.multiplyScalar(0.6); // small next to the chest and barrels
    scene.add(c.group);
    const w = wanderer(c, { x0: -0.2, x1: 3.3, z0: -1.6, z1: 0.6 }, () => 0, 0.22);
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
    const n = filter ? CARDS.filter((x) => x.tags.includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} cards chamak rahe hain. Dobara click karo to sab wapas.` : 'Sab cards wapas.');
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);

  // ---------- state ----------
  const MAX_Y = (decks - 1) * DECK + 0.9;
  let camY = 0, camYWant = 0, hovered = -1, hoverFan = -1, srFocus = -1, open = -1;
  const ray = new THREE.Raycaster();
  const hits = cards.flatMap((c) => [c.hit, c.plate]).concat(fanned.flatMap((f) => [f.hit, f.plate]));
  const tmp = new THREE.Vector3(), tmpW = new THREE.Vector3();
  const look = new THREE.Object3D();
  const deckY = (d) => clamp(d * DECK + 0.9, 0, MAX_Y);

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return h.object.userData;
    for (const f of friends) if (ray.intersectObject(f.c.group, true).length) return { friend: f };
    return null;
  }
  function openCard(i) {
    if (open === i) return;
    closeCard();
    const c = cards[i];
    camYWant = deckY(c.d);
    c.want = 1;
    c.shown = false;
    open = i;
  }
  function closeCard() {
    if (open < 0) return;
    cards[open].want = 0;
    open = -1;
    ctx.ui.hideScroll();
  }
  // 0 = in its frame, 1 = held up in front of you; closing runs the same path backwards
  function pose(c, t) {
    const e = easeInOut(c.k);
    tmp.copy(camera.position).add(tmpW.set(-0.45 * ctx.scrollSide(), -0.15, -1.3));
    c.card.position.lerpVectors(c.home, tmp, e);
    look.position.copy(tmp);
    look.lookAt(camera.position);
    look.rotateY(Math.sin(t * 0.8) * 0.15);
    c.card.quaternion.identity().slerp(look.quaternion, e);
    c.card.position.z += Math.sin(Math.PI * e) * 0.3; // it swings out of the frame first
  }

  function update(dt, t) {
    rays.update(dt, t);
    snow.update(dt, t);
    bubbles.update(dt, t);
    camY = lerp(camY, camYWant, Math.min(1, dt * 3.5));
    camera.position.set(ctx.pointer.x * 0.3, 1.35 + camY + ctx.pointer.y * 0.15, 6.3); // stood back, to see a whole deck and the floor
    camera.lookAt(ctx.pointer.x * 0.5, 1.45 + camY, WALL);
    camera.updateMatrixWorld();
    for (const l of lanterns) l.light.intensity = 11 + Math.sin(t * 3 + l.ph) * 0.6 + Math.sin(t * 7.3 + l.ph) * 0.4;

    for (const [i, c] of cards.entries()) {
      c.hover = lerp(c.hover, i === hovered || i === srFocus || i === open ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || c.item.tags.includes(filter);
      c.dim = lerp(c.dim, match ? 0 : 1, Math.min(1, dt * 5));
      c.face.emissiveIntensity = (0.42 + c.hover * 0.25 + (filter && match ? 0.2 : 0)) * (1 - 0.7 * c.dim);
      c.face.color.setScalar(1 - 0.6 * c.dim);
      const s = readable(c.plate.position.distanceTo(camera.position)) * (1 + c.hover * 0.12);
      c.plate.scale.set(TAG_W * s, TAG_H * s, 1);
      c.plate.material.opacity = 1 - 0.65 * c.dim;
      const k0 = c.k;
      c.k = c.want ? Math.min(1, c.k + dt / (reduceMotion ? 0.15 : 0.8)) : Math.max(0, c.k - dt / (reduceMotion ? 0.12 : 0.6));
      if (c.k > 0 || k0 > 0) pose(c, t);
      else if (c.hover > 0.01) c.card.position.z = c.home.z + c.hover * 0.05;
      if (c.want && c.k > 0.9 && !c.shown) {
        c.shown = true;
        ctx.ui.showScroll(c.item, () => closeCard());
      }
    }
    for (const [i, f] of fanned.entries()) {
      f.hover = lerp(f.hover, i === hoverFan ? 1 : 0, Math.min(1, dt * 7));
      const s = readable(f.plate.getWorldPosition(tmpW).distanceTo(camera.position)) * 0.72 * (1 + f.hover * 0.12);
      f.plate.scale.set(TAG_W * s, TAG_H * s, 1);
    }
    for (const f of friends) {
      f.w.update(dt, t);
      f.label.position.copy(f.c.group.position).add(tmpW.set(0, 0.6, 0));
      const ls = 0.6 * (filter === f.name ? 1.25 : 1);
      f.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }

    // Jalraj patrols the hold low in front of you, rising and sinking with you
    const g = pet.group, px = Math.sin(t * 0.3) * 2.8;
    tmp.set(px, Math.max(0.5, camY + 0.35) + Math.sin(t * 0.9) * 0.1, 0.2);
    g.position.lerp(tmp, Math.min(1, dt * 2));
    g.rotation.y = Math.cos(t * 0.3) > 0 ? lerp(g.rotation.y, 0, Math.min(1, dt * 3)) : lerp(g.rotation.y, Math.PI, Math.min(1, dt * 3));
    pet.swimFreq = 0.8;
    pet.swimAmp = 0.1;
    pet.update(dt);
  }

  const move = (d) => (camYWant = clamp(camYWant + d, 0, MAX_Y));
  return {
    scene,
    camera,
    update,
    pointer(ndc) {
      const p = pick(ndc);
      hovered = p && p.card !== undefined ? p.card : -1;
      hoverFan = p && p.fan !== undefined ? p.fan : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.card !== undefined) openCard(p.card);
      else if (p.fan !== undefined) openCard(cards.indexOf(fanned[p.fan].c));
      else setFilter(p.friend.name);
    },
    wheel(e) {
      move(-e.deltaY * 0.004);
    },
    drag(dy) {
      move(dy * 0.012);
    },
    key(e) {
      if (e.key === 'ArrowUp' || e.key === 'w') move(DECK);
      else if (e.key === 'ArrowDown' || e.key === 's') move(-DECK);
      else return false;
      return true;
    },
    escape() {
      if (open < 0) return false;
      closeCard();
      return true;
    },
    enter() {
      camY = camYWant = 0;
      pet.group.position.set(-2.5, 0.6, 0.2);
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(
        fanned
          .map((f) => ({ label: `Naya card: ${f.c.item.title}`, act: () => openCard(cards.indexOf(f.c)) }))
          .concat(
            cards.map((c, i) => ({
              label: `Card: ${c.item.title}`,
              focus: () => {
                srFocus = i;
                camYWant = deckY(c.d);
              },
              blur: () => (srFocus = -1),
              act: () => openCard(i),
            })),
          )
          .concat(friends.map((f) => ({ label: `Dost ${f.name}: sirf iske cards chamkao`, act: () => setFilter(f.name) }))),
      );
    },
    exit() {
      closeCard();
      ctx.setCursor('');
    },
  };
}
