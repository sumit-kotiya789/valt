// Chaabi gufa: the Login room. A long cave; every login is a key hanging on the wall with its name tag.
// The same cave, given other things to hang, is the Note room (notes.js).
import * as THREE from 'three';
import { Shark } from './shark.js';
import { makeKey } from './props.js';
import { TAGS } from './hall.js';
import {
  clamp, lerp, smooth, easeInOut, fbm2, canvasTexture, roundRect, rockMaterial, causticMaterial, makeSnow, makeBubbles,
  makeRays, wanderer, labelSprite, rand, reduceMotion, woodFill,
} from './common.js';

// sample data (prototype only)
export const KEYS = [
  { title: 'Treasure Mail', added: 120, user: 'captain@example.com', pass: 'Samundar#Raja42', url: 'https://mail.example.com', tags: ['Office'], metal: 'gold' },
  { title: 'Instagram', added: 40, user: 'me_insta', pass: 'lahar-lahar-91', url: 'https://instagram.com', tags: ['personal'], metal: 'copper' },
  { title: 'GitHub', added: 0, user: 'dev@example.com', pass: 'gh_K3yGufa!77', url: 'https://github.com', tags: ['Office'], metal: 'iron' },
  { title: 'Netbanking', added: 200, user: 'cust 448812', pass: 'Moti$Tijori08', url: 'https://bank.example.com', tags: ['Bank'], metal: 'gold' },
  { title: 'Ghar ka Wi-Fi', added: 15, user: 'admin', pass: 'kekda-ghar-2026', url: 'http://192.168.1.1', tags: ['personal'], metal: 'iron' },
  { title: 'Amazon', added: 60, user: 'me@example.com', pass: 'Pandubbi^55', url: 'https://amazon.in', tags: ['personal'], metal: 'brass' },
  { title: 'College ERP', added: 300, user: '21CS044', pass: 'ret-ghadi-44', url: 'https://erp.example.edu', tags: ['personal'], metal: 'copper' },
  { title: 'Hosting panel', added: 25, user: 'ops@example.com', pass: 'Lava&Daraar19', url: 'https://panel.example.com', tags: ['Office'], metal: 'iron' },
  { title: 'Netflix', added: 2, user: 'me@example.com', pass: 'jalpari-raat-3', url: 'https://netflix.com', tags: ['personal'], metal: 'gold' },
  { title: 'Payroll', added: 90, user: 'emp 1042', pass: 'Seep!Moti!61', url: 'https://pay.example.com', tags: ['Office', 'Bank'], metal: 'brass' },
  { title: 'Router admin', added: 18, user: 'root', pass: 'tooti-zanjeer-0', url: 'http://192.168.0.1', tags: ['Office'], metal: 'iron' },
  { title: 'Steam', added: 9, user: 'raja_42', pass: 'Shark&Chest^24', url: 'https://store.steampowered.com', tags: ['personal'], metal: 'copper' },
];

const AXIS_Y = 1.8, RADIUS = 4.2;
export const TAG_W = 0.86, TAG_H = 0.301;
const floorY = (x, z) => -0.9 + 0.12 * (fbm2(x * 0.5, z * 0.3, 3) - 0.5);

// a parchment name plate: the title, then a line of text or one dot per friend (tag) in its shell colour
export function plateTexture(item, sub = null, badge = null) {
  return canvasTexture(640, 224, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 6, 6, w - 12, h - 12, 22);
    const pg = g.createLinearGradient(0, 0, w, h);
    pg.addColorStop(0, '#f6ead0');
    pg.addColorStop(1, '#e4cf9f');
    g.fillStyle = pg;
    g.fill();
    g.strokeStyle = '#6b4a22';
    g.lineWidth = 6;
    g.stroke();
    g.beginPath();
    g.arc(40, 66, 12, 0, Math.PI * 2);
    g.fillStyle = '#6b4a22';
    g.fill();
    g.textBaseline = 'middle';
    if (badge) {
      roundRect(g, w - 168, 30, 140, 56, 28);
      g.fillStyle = '#e0a63a';
      g.fill();
      g.fillStyle = '#2a1806';
      g.font = '800 34px Nunito, sans-serif';
      g.textAlign = 'center';
      g.fillText(badge, w - 98, 59);
      g.textAlign = 'left';
    }
    g.fillStyle = '#22160a';
    g.font = '800 66px Nunito, sans-serif';
    let title = item.title;
    const room = w - 100 - (badge ? 160 : 0);
    while (g.measureText(title).width > room && title.length > 4) title = title.slice(0, -2) + '…';
    g.fillText(title, 66, 70);
    g.font = '800 38px Nunito, sans-serif';
    if (sub) {
      g.fillStyle = '#3a2810';
      g.fillText(sub, 66, 161);
      return;
    }
    let x = 66;
    for (const name of item.tags) {
      const tint = (TAGS.find((t) => t.name === name) || {}).tint || '#5a4a3a';
      g.beginPath();
      g.arc(x + 13, 160, 13, 0, Math.PI * 2);
      g.fillStyle = tint;
      g.fill();
      g.fillStyle = '#3a2810';
      g.fillText(name, x + 34, 161);
      x += 34 + g.measureText(name).width + 30;
    }
  }).tex;
}

// a jellyfish lantern. With `carry` ({ item }) it holds a small copy of that item (from make) and wears its name plate.
export function makeJelly(carry, make, index) {
  const g = new THREE.Group();
  const body = new THREE.Group(); // bell, tentacles and key, drawn small; the plate a little smaller than a wall tag
  body.scale.setScalar(0.25);
  g.add(body);
  const bell = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshPhysicalMaterial({ color: '#8ff0ff', emissive: '#56d8ef', emissiveIntensity: 1.3, transparent: true, opacity: 0.6, roughness: 0.2, side: THREE.DoubleSide, depthWrite: false }),
  );
  body.add(bell);
  const tmat = new THREE.MeshBasicMaterial({ color: '#9ff3ff', transparent: true, opacity: 0.45 });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2, pts = [];
    for (let j = 0; j <= 8; j++) pts.push(new THREE.Vector3(Math.cos(a) * 0.2 + Math.sin(j + k) * 0.04, -j * 0.11, Math.sin(a) * 0.2));
    body.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.008, 4, false), tmat));
  }
  const light = new THREE.PointLight('#7fe8ff', 14, 10, 1.5);
  light.position.y = -0.1;
  g.add(light);
  g.userData = { ph: rand(0, 6), bell, hover: 0, carry, hits: [] };
  if (carry) {
    const fresh = carry.item.added < 7;
    const key = make(carry.item);
    key.scale.setScalar(0.667); // 0.25 x 0.667 = a sixth of a wall key
    key.position.y = -0.3; // held among the tentacles
    key.userData.mat.emissive = new THREE.Color('#ffd27a');
    key.userData.mat.emissiveIntensity = fresh ? 0.35 : 0;
    body.add(key);
    const when = carry.item.added === 0 ? 'aaj jodi' : `${carry.item.added} din pehle jodi`;
    const plate = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: plateTexture(carry.item, when, fresh ? 'Naya' : null), transparent: true, fog: false }),
    );
    plate.position.y = 0.2;
    plate.userData.jelly = index;
    g.add(plate);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(2.6, 4.8, 2.0), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = -0.1;
    hit.userData.jelly = index;
    body.add(hit); // big for its size, so the small jelly stays easy to hit
    Object.assign(g.userData, { key, plate, hits: [hit, plate] });
  }
  return g;
}

// swim toward target (rate: how quickly), pulse the bell, keep the plate readable. hot: pointed at or open.
const tmpJ = new THREE.Vector3();
export function tickJelly(j, target, rate, dt, t, camera, hot) {
  const ud = j.userData, { ph, bell } = ud;
  j.position.lerp(target, Math.min(1, dt * rate));
  bell.scale.set(1 + Math.sin(t * 2.2 + ph) * 0.08, 1 - Math.sin(t * 2.2 + ph) * 0.12, 1 + Math.sin(t * 2.2 + ph) * 0.08);
  if (!ud.carry) return;
  ud.hover = lerp(ud.hover, hot ? 1 : 0, Math.min(1, dt * 7));
  ud.key.rotation.y = Math.sin(t * 0.6 + ph) * 0.5;
  const s = readable(ud.plate.getWorldPosition(tmpJ).distanceTo(camera.position)) * (1 + ud.hover * 0.12);
  ud.plate.scale.set(TAG_W * s * 0.72, TAG_H * s * 0.72, 1);
  bell.material.emissiveIntensity = 1.3 + ud.hover * 0.8;
}

// plates grow a little with distance, so far ones stay readable
export const readable = (dist) => clamp(dist / 6, 1, 1.35);

export const createKeyRoom = (ctx) =>
  createCaveRoom(ctx, { items: KEYS, make: (it) => makeKey(it.metal), one: 'Chaabi', many: 'chaabiyan', fresh: 'Nayi chaabi' });

// R: { items, make(item) -> hanging thing with userData.mat, one, many, fresh, bg?, fog?, specks? }
export function createCaveRoom(ctx, R) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(R.bg || '#031b22');
  scene.fog = new THREE.FogExp2(new THREE.Color(R.fog || '#06303a'), 0.045);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 120);

  scene.add(new THREE.HemisphereLight('#7fd3dc', '#2e2416', 1.35));
  const shaft = new THREE.DirectionalLight('#cff7ff', 1.1);
  shaft.position.set(1, 10, 6);
  scene.add(shaft);

  // cave tube
  const tg = new THREE.CylinderGeometry(RADIUS, RADIUS, 42, 64, 90, true);
  tg.rotateX(Math.PI / 2);
  tg.translate(0, AXIS_Y, -13);
  const tp = tg.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), y = tp.getY(i) - AXIS_Y, z = tp.getZ(i);
    const a = Math.atan2(y, x);
    const n = fbm2(Math.cos(a) * 2.2 + z * 0.18, Math.sin(a) * 2.2 + z * 0.07, 4);
    const s = 1 + (n - 0.5) * 0.42;
    tp.setXYZ(i, x * s, AXIS_Y + y * s, z);
  }
  tg.computeVertexNormals();
  const cave = new THREE.Mesh(tg, Object.assign(rockMaterial('#4b5654'), { side: THREE.BackSide }));
  scene.add(cave);

  const fl = new THREE.PlaneGeometry(9, 44, 36, 140);
  fl.rotateX(-Math.PI / 2);
  fl.translate(0, 0, -13);
  const fpp = fl.attributes.position;
  for (let i = 0; i < fpp.count; i++) fpp.setY(i, floorY(fpp.getX(i), fpp.getZ(i)));
  fl.computeVertexNormals();
  const floorMat = causticMaterial('#7a705a', 0.5);
  const floor = new THREE.Mesh(fl, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  // glowing specks on the walls
  {
    const n = 500, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = rand(-0.3, Math.PI + 0.3), z = rand(-32, 6), r = RADIUS * rand(0.82, 0.95);
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = AXIS_Y + Math.sin(a) * r;
      pos[i * 3 + 2] = z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dot = canvasTexture(32, 32, (g) => {
      const r = g.createRadialGradient(16, 16, 0, 16, 16, 15);
      r.addColorStop(0, '#fff');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, 32, 32);
    }).tex;
    scene.add(
      new THREE.Points(
        geo,
        new THREE.PointsMaterial({ size: 0.07, color: R.specks || '#6fe8ff', map: dot, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      ),
    );
  }

  // wooden beams the keys hang from
  const beamTex = canvasTexture(512, 64, (g, w, h) => woodFill(g, w, h, '#5a3d24')).tex;
  beamTex.wrapS = THREE.RepeatWrapping;
  beamTex.repeat.set(8, 1);
  for (const s of [-1, 1]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 34), new THREE.MeshStandardMaterial({ map: beamTex, roughness: 0.9 }));
    beam.position.set(s * 3.45, 2.72, -12);
    scene.add(beam);
  }

  // keys
  const hookMat = new THREE.MeshStandardMaterial({ color: '#3a3f45', metalness: 0.8, roughness: 0.45 });
  const keys = R.items.map((item, i) => {
    const side = i % 2 ? 1 : -1, row = Math.floor(i / 2), z = 1.4 - row * 2.7;
    const pivot = new THREE.Group();
    const hookPos = new THREE.Vector3(side * 3.25, 2.56, z);
    pivot.position.copy(hookPos);
    pivot.lookAt(0, 2.56, z + 2.4);
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.014, 8, 16, Math.PI * 1.4), hookMat);
    hook.position.copy(hookPos).add(new THREE.Vector3(0, 0.04, 0));
    hook.lookAt(0, 2.6, z + 2.4);
    scene.add(hook);
    const key = R.make(item);
    key.userData.mat.emissive = new THREE.Color('#ffd27a');
    key.userData.mat.emissiveIntensity = 0;
    pivot.add(key);
    // the name plate: a parchment card that always turns to face you
    const tagTex = plateTexture(item);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex, transparent: true, fog: false }));
    tag.position.set(0.55, -0.42, 0.08);
    tag.scale.set(TAG_W, TAG_H, 1);
    tag.userData.key = i;
    pivot.add(tag);
    scene.add(pivot);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.0, 0.3), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(0.22, -0.45, 0);
    hit.userData.key = i;
    pivot.add(hit);
    return { item, pivot, key, tag, hit, hookPos, homeQ: pivot.quaternion.clone(), hover: 0, dim: 0, sway: rand(0, 6), z };
  });
  const minZ = keys[keys.length - 1].z + 2.6;

  // jellyfish lanterns. The first three carry the newest keys and swim along with you at
  // different distances (near, middle, far); a key added in the last 7 days glows and wears a "Naya" badge.
  const RECENT = R.items.map((item, i) => ({ item, i })).sort((a, b) => a.item.added - b.item.added).slice(0, 3);
  const JELLY_AT = [new THREE.Vector3(-1.5, 2.3, -2.6), new THREE.Vector3(1.45, 2.55, -4.2), new THREE.Vector3(-0.15, 2.85, -6.0)]; // z is relative to the camera
  const jellies = [], jellyHits = [];
  for (let i = 0; i < 4; i++) {
    const carry = RECENT[i];
    const g = makeJelly(carry, R.make, i);
    g.userData.base = carry ? JELLY_AT[i].clone() : new THREE.Vector3(rand(-1.6, 1.6), rand(2.6, 3.6), -9);
    g.position.copy(g.userData.base).add(new THREE.Vector3(0, 0, carry ? 5.2 : 0));
    jellyHits.push(...g.userData.hits);
    scene.add(g);
    jellies.push(g);
  }

  const rays = makeRays(3, 1.5, '#b8f2ff', 0.09);
  rays.obj.position.set(0, 0, 4);
  scene.add(rays.obj);
  const snow = makeSnow(400, new THREE.Box3(new THREE.Vector3(-3.5, -0.8, -32), new THREE.Vector3(3.5, 4.5, 6)));
  scene.add(snow.obj);
  const bubbles = makeBubbles(30, { x0: -3, x1: 3, y0: -0.8, y1: 5, z0: -30, z1: 5 });
  scene.add(bubbles.obj);

  // friends walking on the cave floor
  // the same friends as in the hall; click one to light up only its keys
  const friends = TAGS.map((tg, i) => {
    const c = tg.make();
    scene.add(c.group);
    const w = wanderer(c, { x0: -2.2, x1: 2.2, z0: -12 + i * 4, z1: 1.5 }, floorY, 0.28);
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
    const n = filter ? R.items.filter((k) => k.tags.includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} ${R.many} chamak rahi hain. Dobara click karo to sab wapas.` : `Sab ${R.many} wapas.`);
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);
  // his collar tag glows like a small lantern, lighting the keys he swims past
  const lantern = new THREE.PointLight('#ffd9a0', 6, 6, 1.6);
  scene.add(lantern);

  // ---------- state ----------
  let camZ = 5.2, camZWant = 5.2, hovered = -1, hoverJelly = -1, srFocus = -1, open = null, back = null, jellyOpen = -1;
  const ray = new THREE.Raycaster();
  const hits = keys.flatMap((k) => [k.hit, k.tag]).concat(jellyHits);
  const tmp = new THREE.Vector3(), tmpW = new THREE.Vector3();

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return h.object.userData.jelly !== undefined ? { jelly: h.object.userData.jelly } : { key: h.object.userData.key };
    for (const f of friends) if (ray.intersectObject(f.c.group, true).length) return { friend: f };
    return null;
  }
  // plates grow a little with distance; only the nearest rows show theirs, so cards never stack.
  // a far key still shows its plate while you point at it.
  function openJelly(i) {
    if (open) closeKey(true);
    jellyOpen = i;
    ctx.ui.showScroll(jellies[i].userData.carry.item, () => closeJelly());
  }
  function closeJelly(silent) {
    if (jellyOpen < 0) return;
    jellyOpen = -1;
    if (!silent) ctx.ui.hideScroll();
  }
  function openKey(i) {
    if (open && open.i === i) return;
    if (open) closeKey(true);
    closeJelly(true);
    const k = keys[i];
    camZWant = clamp(k.z + 3.0, minZ, 5.2);
    open = { i, t: 0, from: k.pivot.position.clone(), q0: k.pivot.quaternion.clone() };
    ctx.ui.showScroll(k.item, () => closeKey());
  }
  function closeKey(silent) {
    if (!open) return;
    const k = keys[open.i];
    back = { i: open.i, t: 0, from: k.pivot.position.clone(), q0: k.pivot.quaternion.clone() };
    open = null;
    if (!silent) ctx.ui.hideScroll();
  }

  function update(dt, t) {
    floorMat.userData.uTime.value = t;
    rays.update(dt, t);
    snow.update(dt, t);
    bubbles.update(dt, t);
    camZ = lerp(camZ, camZWant, Math.min(1, dt * 3));
    camera.position.set(ctx.pointer.x * 0.35, 1.55 + ctx.pointer.y * 0.15, camZ);
    camera.lookAt(ctx.pointer.x * 0.6, 1.45, camZ - 6);
    camera.updateMatrixWorld();

    for (const [i, k] of keys.entries()) {
      const want = i === hovered || i === srFocus ? 1 : 0;
      k.hover = lerp(k.hover, want, Math.min(1, dt * 7));
      const match = !filter || k.item.tags.includes(filter);
      k.dim = lerp(k.dim, match ? 0 : 1, Math.min(1, dt * 5));
      k.key.userData.mat.emissiveIntensity = Math.max(k.hover * 0.35, filter && match ? 0.28 : 0);
      const dist = k.tag.getWorldPosition(tmpW).distanceTo(camera.position);
      const s = readable(dist) * (1 + k.hover * 0.12);
      k.tag.scale.set(TAG_W * s, TAG_H * s, 1);
      const near = Math.max(1 - smooth(9, 12.5, dist), k.hover, open && open.i === i ? 1 : 0);
      k.tag.material.opacity = near * (1 - 0.75 * k.dim);
      k.tag.visible = k.tag.material.opacity > 0.01;
      if ((open && open.i === i) || (back && back.i === i)) continue;
      k.pivot.position.copy(k.hookPos);
      k.pivot.quaternion.copy(k.homeQ);
      k.pivot.rotateZ(Math.sin(t * 0.9 + k.sway) * 0.04 + k.hover * Math.sin(t * 5) * 0.03);
    }
    // the opened key floats up in front of the camera
    if (open) {
      const k = keys[open.i];
      open.t = Math.min(1, open.t + dt / (reduceMotion ? 0.1 : 0.7));
      const u = easeInOut(open.t);
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      const target = camera.position.clone().addScaledVector(fwd, 1.55).addScaledVector(right, -0.55 * ctx.scrollSide()).add(new THREE.Vector3(0, 0.38, 0));
      k.pivot.position.lerpVectors(open.from, target, u);
      const look = new THREE.Object3D();
      look.position.copy(target);
      look.lookAt(camera.position);
      k.pivot.quaternion.slerpQuaternions(open.q0, look.quaternion, u);
      k.pivot.rotateY(Math.sin(t * 0.8) * 0.18 * u);
    }
    if (back) {
      const k = keys[back.i];
      back.t = Math.min(1, back.t + dt / (reduceMotion ? 0.1 : 0.6));
      const u = easeInOut(back.t);
      k.pivot.position.lerpVectors(back.from, k.hookPos, u);
      k.pivot.quaternion.slerpQuaternions(back.q0, k.homeQ, u);
      if (back.t >= 1) back = null;
    }

    for (const [i, j] of jellies.entries()) {
      const { base, ph, carry } = j.userData;
      // carriers keep their distance from you as you move, trailing a little; an opened one swims up close
      const sway = carry ? 0.15 : 0.45, follow = carry ? camZ : 0;
      if (i === jellyOpen) {
        const fwd = tmpW.set(0, 0, -1).applyQuaternion(camera.quaternion);
        tmp.copy(camera.position).addScaledVector(fwd, 1.9).add(new THREE.Vector3(-0.55 * ctx.scrollSide(), 0.45, 0));
      } else tmp.set(base.x + Math.sin(t * 0.3 + ph) * sway, base.y + Math.sin(t * 0.7 + ph) * sway * 0.6, follow + base.z + Math.cos(t * 0.2 + ph) * sway);
      tickJelly(j, tmp, i === jellyOpen ? 3 : 1.2, dt, t, camera, i === hoverJelly || i === jellyOpen);
    }
    for (const f of friends) {
      f.w.update(dt, t);
      f.label.position.copy(f.c.group.position).add(tmpW.set(0, 0.95, 0));
      const ls = readable(f.label.position.distanceTo(camera.position)) * (filter === f.name ? 1.25 : 1);
      f.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }

    // Jalraj keeps you company, a little ahead and to the right
    const target = tmp.set(1.35 + Math.sin(t * 0.5) * 0.3, 0.75 + Math.sin(t * 0.9) * 0.12, camZ - 3.2);
    const g = pet.group;
    const before = g.position.clone();
    g.position.lerp(target, Math.min(1, dt * 1.6));
    const vz = (g.position.z - before.z) / Math.max(dt, 1e-3);
    const want = vz > 0.25 ? -Math.PI / 2 : Math.PI / 2 + Math.sin(t * 0.5) * 0.25;
    const d = Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y));
    g.rotation.y += d * Math.min(1, dt * 3);
    pet.swimFreq = 0.8 + Math.min(1.2, Math.abs(vz) * 0.5);
    pet.swimAmp = 0.1;
    pet.update(dt);
    lantern.position.copy(pet.group.position).add(tmp.set(0, 0.25, 0));
  }

  return {
    scene,
    camera,
    update,
    pointer(ndc) {
      const p = pick(ndc);
      hovered = p && p.key !== undefined ? p.key : -1;
      hoverJelly = p && p.jelly !== undefined ? p.jelly : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.key !== undefined) openKey(p.key);
      else if (p.jelly !== undefined) openJelly(p.jelly);
      else setFilter(p.friend.name);
    },
    wheel(e) {
      camZWant = clamp(camZWant - e.deltaY * 0.006, minZ, 5.2);
    },
    drag(dy) {
      camZWant = clamp(camZWant + dy * 0.02, minZ, 5.2);
    },
    key(e) {
      if (e.key === 'ArrowUp' || e.key === 'w') camZWant = clamp(camZWant - 1.5, minZ, 5.2);
      else if (e.key === 'ArrowDown' || e.key === 's') camZWant = clamp(camZWant + 1.5, minZ, 5.2);
      else return false;
      return true;
    },
    escape() {
      if (open) {
        closeKey();
        return true;
      }
      if (jellyOpen >= 0) {
        closeJelly();
        return true;
      }
      return false;
    },
    enter() {
      camZ = camZWant = 5.2;
      pet.group.position.set(1.4, 0.8, 2.4);
      pet.group.rotation.y = Math.PI / 2;
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(
        jellies.filter((j) => j.userData.carry).map((j, i) => ({ label: `${R.fresh}: ${j.userData.carry.item.title}`, act: () => openJelly(i) })).concat(keys.map((k, i) => ({
          label: `${R.one}: ${k.item.title}`,
          focus: () => {
            srFocus = i;
            camZWant = clamp(k.z + 3.0, minZ, 5.2);
          },
          blur: () => (srFocus = -1),
          act: () => openKey(i),
        })))
          .concat(friends.map((f) => ({ label: `Dost ${f.name}: sirf iski ${R.many} chamkao`, act: () => setFilter(f.name) }))),
      );
    },
    exit() {
      if (open) closeKey();
      closeJelly();
      ctx.setCursor('');
    },
  };
}
