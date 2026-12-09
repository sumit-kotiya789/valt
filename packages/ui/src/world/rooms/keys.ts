// Chaabi gufa: the Login room. A long cave; every login is a key hanging from a beam with a parchment plate
// (its name, its username, a dot per tag). Drag up/down or scroll to walk; click a key to open it. Jellyfish carry
// the three newest; the tag creatures on the floor light up only their own keys. Ported from the prototype.
import * as THREE from 'three';
import { Shark } from '../shark.ts';
import { makeKey, type Metal } from '../props.ts';
import { friendFor, tagTint } from '../hall.ts';
import {
  canvasTexture,
  causticMaterial,
  clamp,
  fbm2,
  labelSprite,
  lerp,
  makeBubbles,
  makeRays,
  makeSnow,
  rand,
  rockMaterial,
  roundRect,
  smooth,
  wanderer,
  woodFill,
} from '../common.ts';
import type { RoomItem } from '../bus.ts';
import type { Ctx, PlaceView } from '../place.ts';

const AXIS_Y = 1.8,
  RADIUS = 4.2;
const TAG_W = 0.86,
  TAG_H = 0.301;
const DAY = 86_400_000;
const floorY = (x: number, z: number) => -0.9 + 0.12 * (fbm2(x * 0.5, z * 0.3, 3) - 0.5);
const readable = (dist: number) => clamp(dist / 6, 1, 1.35);
const METALS: Metal[] = ['gold', 'brass', 'copper', 'iron'];
const metalOf = (id: string) =>
  METALS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % METALS.length]!;

/** A parchment plate: the title, then a second line, or one dot per tag in its creature's colour. */
function plateTexture(
  item: RoomItem,
  tags: string[],
  sub: string | null = null,
  badge: string | null = null,
) {
  return canvasTexture(768, 268, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 6, 6, w - 12, h - 12, 26);
    const pg = g.createLinearGradient(0, 0, w, h);
    pg.addColorStop(0, '#f6ead0');
    pg.addColorStop(1, '#e4cf9f');
    g.fillStyle = pg;
    g.fill();
    g.strokeStyle = '#6b4a22';
    g.lineWidth = 7;
    g.stroke();
    g.textBaseline = 'middle';
    if (badge) {
      roundRect(g, w - 196, 34, 166, 66, 33);
      g.fillStyle = '#e0a63a';
      g.fill();
      g.fillStyle = '#2a1806';
      g.font = '800 40px "Nunito Variable", Nunito, sans-serif';
      g.textAlign = 'center';
      g.fillText(badge, w - 113, 69);
      g.textAlign = 'left';
    }
    const fit = (text: string, room: number) => {
      let t = text;
      while (g.measureText(t).width > room && t.length > 4) t = t.slice(0, -2) + '…';
      return t;
    };
    g.fillStyle = '#22160a';
    g.font = '800 76px "Nunito Variable", Nunito, sans-serif';
    g.fillText(fit(item.title, w - 70 - (badge ? 190 : 0)), 36, 80);
    g.font = '700 42px "Nunito Variable", Nunito, sans-serif';
    g.fillStyle = '#3a2810';
    const line = sub ?? item.sub;
    let x = 36;
    if (line) {
      g.fillText(fit(line, w - 72 - item.tags.length * 40), x, 186);
      x = w - 36 - item.tags.length * 40;
    }
    for (const name of item.tags) {
      g.beginPath();
      g.arc(x + 15, 186, 15, 0, Math.PI * 2);
      g.fillStyle = tagTint(name, tags);
      g.fill();
      x += 40;
    }
  }).tex;
}

// a jellyfish lantern holding a small copy of a key, with that key's plate
function makeJelly(item: RoomItem, tags: string[], fresh: boolean) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(0.25);
  g.add(body);
  const bell = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshPhysicalMaterial({
      color: '#8ff0ff',
      emissive: '#56d8ef',
      emissiveIntensity: 1.3,
      transparent: true,
      opacity: 0.6,
      roughness: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  body.add(bell);
  const tmat = new THREE.MeshBasicMaterial({ color: '#9ff3ff', transparent: true, opacity: 0.45 });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2,
      pts: THREE.Vector3[] = [];
    for (let j = 0; j <= 8; j++)
      pts.push(
        new THREE.Vector3(Math.cos(a) * 0.2 + Math.sin(j + k) * 0.04, -j * 0.11, Math.sin(a) * 0.2),
      );
    body.add(
      new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.008, 4, false),
        tmat,
      ),
    );
  }
  const light = new THREE.PointLight('#7fe8ff', 10, 8, 1.5);
  light.position.y = -0.1;
  g.add(light);
  const key = makeKey(metalOf(item.id));
  key.scale.setScalar(0.667);
  key.position.y = -0.3;
  const mat = key.userData.mat as THREE.MeshStandardMaterial;
  mat.emissive = new THREE.Color('#ffd27a');
  mat.emissiveIntensity = fresh ? 0.35 : 0;
  body.add(key);
  const days = Math.floor((Date.now() - item.created) / DAY);
  const plate = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: plateTexture(
        item,
        tags,
        days <= 0 ? 'aaj jodi' : `${days} din pehle jodi`,
        fresh ? 'Naya' : null,
      ),
      transparent: true,
      fog: false,
    }),
  );
  plate.position.y = 0.2;
  plate.userData.id = item.id;
  g.add(plate);
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 3.6, 1.6),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.y = -0.1;
  hit.userData.id = item.id;
  body.add(hit);
  return { g, bell, key, plate, hits: [hit, plate], ph: rand(0, 6), hover: 0, item };
}

export function createKeyCave(ctx: Ctx): PlaceView {
  const items = ctx.items();
  const tags = ctx.tags();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#031b22');
  scene.fog = new THREE.FogExp2(new THREE.Color('#06303a'), 0.045);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 120);
  camera.userData.minAspect = 0.75; // phones: widen a little, the keys hang in one line down the middle

  scene.add(new THREE.HemisphereLight('#7fd3dc', '#2e2416', 1.35));
  const shaft = new THREE.DirectionalLight('#cff7ff', 1.1);
  shaft.position.set(1, 10, 6);
  scene.add(shaft);

  // the cave: a rough tube with a sandy floor
  const LEN = Math.max(42, Math.ceil(items.length / 2) * 2.7 + 16);
  const tg = new THREE.CylinderGeometry(RADIUS, RADIUS, LEN, 64, Math.round(LEN * 2), true);
  tg.rotateX(Math.PI / 2);
  tg.translate(0, AXIS_Y, 6 - LEN / 2);
  const tp = tg.attributes.position!;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i),
      y = tp.getY(i) - AXIS_Y,
      z = tp.getZ(i);
    const a = Math.atan2(y, x);
    const n = fbm2(Math.cos(a) * 2.2 + z * 0.18, Math.sin(a) * 2.2 + z * 0.07, 4);
    const s = 1 + (n - 0.5) * 0.42;
    tp.setXYZ(i, x * s, AXIS_Y + y * s, z);
  }
  tg.computeVertexNormals();
  const caveMat = rockMaterial('#4b5654');
  caveMat.side = THREE.BackSide;
  scene.add(new THREE.Mesh(tg, caveMat));
  const fl = new THREE.PlaneGeometry(9, LEN + 2, 36, Math.round(LEN * 3));
  fl.rotateX(-Math.PI / 2);
  fl.translate(0, 0, 6 - LEN / 2);
  const fpp = fl.attributes.position!;
  for (let i = 0; i < fpp.count; i++) fpp.setY(i, floorY(fpp.getX(i), fpp.getZ(i)));
  fl.computeVertexNormals();
  const floorMat = causticMaterial('#7a705a', 0.5);
  scene.add(new THREE.Mesh(fl, floorMat));
  {
    // glowing specks on the walls
    const n = 500,
      pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = rand(-0.3, Math.PI + 0.3),
        r = RADIUS * rand(0.82, 0.95);
      pos.set([Math.cos(a) * r, AXIS_Y + Math.sin(a) * r, rand(6 - LEN, 6)], i * 3);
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
        new THREE.PointsMaterial({
          size: 0.07,
          color: '#6fe8ff',
          map: dot,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
    );
  }

  // wooden beams the keys hang from (moved in for phones)
  const beamTex = canvasTexture(512, 64, (g, w, h) => woodFill(g, w, h, '#5a3d24')).tex;
  beamTex.wrapS = THREE.RepeatWrapping;
  beamTex.repeat.set(8, 1);
  const beamMat = new THREE.MeshStandardMaterial({ map: beamTex, roughness: 0.9 });
  const beams = [-1, 1].map((s) => {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, LEN - 8), beamMat);
    beam.userData.side = s;
    scene.add(beam);
    return beam;
  });

  // ---------- keys ----------
  const keys = items.map((item, i) => {
    const pivot = new THREE.Group();
    const key = makeKey(metalOf(item.id));
    const mat = key.userData.mat as THREE.MeshStandardMaterial;
    mat.emissive = new THREE.Color('#ffd27a');
    mat.emissiveIntensity = 0;
    pivot.add(key);
    const tag = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: plateTexture(item, tags), transparent: true, fog: false }),
    );
    tag.scale.set(TAG_W, TAG_H, 1);
    tag.userData.id = item.id;
    pivot.add(tag);
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.95, 0.3),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.set(0.03, -0.42, 0); // just the key: its plate is clickable on its own
    hit.userData.id = item.id;
    pivot.add(hit);
    scene.add(pivot);
    return {
      item,
      i,
      pivot,
      mat,
      tag,
      hit,
      hookPos: new THREE.Vector3(),
      homeQ: new THREE.Quaternion(),
      hover: 0,
      dim: 0,
      sway: rand(0, 6),
      z: 0,
    };
  });
  // wide screens: a key on each wall per row; phones: one line down the middle, the plate under each key
  let narrow: boolean | null = null;
  let minZ = 2.6;
  function layout(n: boolean) {
    narrow = n;
    for (const b of beams)
      b.position.set((b.userData.side as number) * (n ? 0.75 : 3.45), 2.72, 6 - LEN / 2);
    for (const k of keys) {
      const side = k.i % 2 ? 1 : -1;
      k.z = n ? 1.4 - k.i * 1.7 : 1.4 - Math.floor(k.i / 2) * 2.7;
      k.hookPos.set(side * (n ? 0.55 : 3.25), 2.56, k.z);
      k.pivot.position.copy(k.hookPos);
      k.pivot.lookAt(0, 2.56, k.z + 2.4);
      k.homeQ.copy(k.pivot.quaternion);
      k.tag.position.set(n ? 0 : 0.55, n ? -1.0 : -0.42, 0.08);
    }
    minZ = keys.length ? keys[keys.length - 1]!.z + 2.6 : 2.6;
  }

  // ---------- jellyfish with the three newest ----------
  const JELLY_AT = [
    new THREE.Vector3(-1.5, 2.3, -2.6),
    new THREE.Vector3(1.45, 2.55, -4.2),
    new THREE.Vector3(-0.15, 2.85, -6.0),
  ];
  const jellies = [...items]
    .sort((a, b) => b.created - a.created)
    .slice(0, 3)
    .map((item, i) => {
      const j = makeJelly(item, tags, Date.now() - item.created < 7 * DAY);
      j.g.position.copy(JELLY_AT[i]!).add(new THREE.Vector3(0, 0, 5.2));
      scene.add(j.g);
      return { ...j, base: JELLY_AT[i]! };
    });

  const rays = makeRays(3, 1.5, '#b8f2ff', 0.09);
  rays.obj.position.set(0, 0, 4);
  scene.add(rays.obj);
  const snow = makeSnow(
    400,
    new THREE.Box3(new THREE.Vector3(-3.5, -0.8, 6 - LEN), new THREE.Vector3(3.5, 4.5, 6)),
  );
  scene.add(snow.obj);
  const bubbles = makeBubbles(30, { x0: -3, x1: 3, y0: -0.8, y1: 5, z0: 6 - LEN, z1: 5 });
  scene.add(bubbles.obj);

  // ---------- the tag friends: click one to light up only its keys ----------
  const friends = tags.slice(0, 4).map((name, i) => {
    const kind = friendFor(i);
    const c = kind.make();
    c.group.scale.multiplyScalar(0.7);
    scene.add(c.group);
    const w = wanderer(c, { x0: -2.2, x1: 2.2, z0: -10 + i * 3, z1: 0.5 }, floorY, 0.25);
    const label = labelSprite(name, kind.label);
    scene.add(label);
    return { name, c, w, label };
  });
  let filter: string | null = null;
  function setFilter(name: string) {
    filter = filter === name ? null : name;
    friends.find((f) => f.name === name)?.w.hop();
    const n = filter ? items.filter((k) => k.tags.includes(name)).length : 0;
    ctx.say(filter ? `${name}: ${n} chaabiyan chamak rahi hain.` : 'Sab chaabiyan wapas.', 2600);
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);
  const lantern = new THREE.PointLight('#ffd9a0', 6, 6, 1.6);
  scene.add(lantern);

  // ---------- state ----------
  let camZ = 5.2,
    camZWant = 5.2,
    hovered: string | null = null,
    pulse: { id: string; t: number } | null = null;
  // phones: one key at a time, big, right in front of you; a swipe brings the next or the previous one
  let focus = 0,
    swipe = 0;
  const camX = { now: 0 };
  const step = (d: number) => {
    focus = clamp(focus + d, 0, Math.max(0, keys.length - 1));
  };
  const ray = new THREE.Raycaster();
  const hits: THREE.Object3D[] = [
    ...keys.flatMap((k) => [k.hit, k.tag]),
    ...jellies.flatMap((j) => j.hits),
  ];
  const tmp = new THREE.Vector3(),
    tmpW = new THREE.Vector3(),
    prev = new THREE.Vector3();
  const walk = (d: number) => (camZWant = clamp(camZWant + d, minZ, 5.2));

  function pick(ndc: THREE.Vector2) {
    ray.setFromCamera(ndc, camera);
    // faded plates are not there to click: the key behind them is
    const h = ray
      .intersectObjects(hits, false)
      .find(
        (x) =>
          !(x.object instanceof THREE.Sprite) ||
          (x.object.visible && x.object.material.opacity > 0.3),
      );
    if (h) return { id: h.object.userData.id as string };
    for (const f of friends) if (ray.intersectObject(f.c.group, true).length) return { friend: f };
    return null;
  }
  function open(id: string) {
    const k = keys.find((x) => x.item.id === id);
    if (k) {
      camZWant = clamp(k.z + 3.0, minZ, 5.2);
      focus = k.i;
    }
    pulse = { id, t: 0 };
    ctx.open(id);
  }

  function update(dt: number, t: number) {
    const n = camera.aspect < 1;
    if (n !== narrow) layout(n);
    floorMat.userData.uTime.value = t;
    rays.update(dt, t);
    snow.update(dt, t);
    bubbles.update(dt, t);
    const fk = keys[focus];
    if (narrow && fk) {
      // stand a couple of metres in front of the key in focus, a little above it, so it and its plate fill the screen
      camZ = lerp(camZ, fk.z + 2.3, Math.min(1, dt * 4));
      camX.now = lerp(camX.now, fk.hookPos.x * 0.5, Math.min(1, dt * 4));
      camera.position.set(camX.now + ctx.pointer.x * 0.15, 2.2 + ctx.pointer.y * 0.08, camZ);
      camera.lookAt(fk.hookPos.x, 1.8, fk.z);
    } else {
      camZ = lerp(camZ, camZWant, Math.min(1, dt * 3));
      camX.now = 0;
      camera.position.set(ctx.pointer.x * 0.35, 1.55 + ctx.pointer.y * 0.15, camZ);
      camera.lookAt(ctx.pointer.x * 0.6, 1.45, camZ - 6);
    }
    camera.updateMatrixWorld();
    if (pulse) pulse.t += dt;

    for (const k of keys) {
      const hot = k.item.id === hovered || k.item.id === pulse?.id;
      k.hover = lerp(k.hover, hot ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || k.item.tags.includes(filter);
      k.dim = lerp(k.dim, match ? 0 : 1, Math.min(1, dt * 5));
      k.mat.emissiveIntensity = Math.max(k.hover * 0.4, filter && match ? 0.3 : 0);
      const dist = k.tag.getWorldPosition(tmpW).distanceTo(camera.position);
      const s = readable(dist) * (1 + k.hover * 0.12);
      k.tag.scale.set(TAG_W * s, TAG_H * s, 1);
      // only the nearest rows show their plates; pointing at a far key shows its plate too
      // phones look straight down one line of keys, so only the nearest two or three show their plates
      const near = Math.max(1 - (narrow ? smooth(4.5, 6.5, dist) : smooth(9, 12.5, dist)), k.hover);
      k.tag.material.opacity = near * (1 - 0.75 * k.dim);
      k.tag.visible = k.tag.material.opacity > 0.01;
      k.pivot.position.copy(k.hookPos);
      k.pivot.quaternion.copy(k.homeQ);
      k.pivot.rotateZ(Math.sin(t * 0.9 + k.sway) * 0.04 + k.hover * Math.sin(t * 5) * 0.03);
    }
    for (const j of jellies) {
      // they keep their distance from you as you walk, trailing a little
      tmp.set(
        j.base.x + Math.sin(t * 0.3 + j.ph) * 0.15,
        j.base.y + Math.sin(t * 0.7 + j.ph) * 0.09,
        camZ + j.base.z + Math.cos(t * 0.2 + j.ph) * 0.15,
      );
      if (narrow) {
        // up out of the way of the keys
        tmp.x *= 0.4;
        tmp.y += 0.9;
      }
      j.g.position.lerp(tmp, Math.min(1, dt * 1.2));
      j.bell.scale.set(
        1 + Math.sin(t * 2.2 + j.ph) * 0.08,
        1 - Math.sin(t * 2.2 + j.ph) * 0.12,
        1 + Math.sin(t * 2.2 + j.ph) * 0.08,
      );
      const hot = j.item.id === hovered;
      j.hover = lerp(j.hover, hot ? 1 : 0, Math.min(1, dt * 7));
      j.key.rotation.y = Math.sin(t * 0.6 + j.ph) * 0.5;
      const s =
        readable(j.plate.getWorldPosition(tmpW).distanceTo(camera.position)) *
        0.72 *
        (1 + j.hover * 0.12);
      j.plate.scale.set(TAG_W * s, TAG_H * s, 1);
      (j.bell.material as THREE.MeshPhysicalMaterial).emissiveIntensity = 1.3 + j.hover * 0.8;
    }
    for (const f of friends) {
      f.w.update(dt, t);
      f.label.position.copy(f.c.group.position).add(tmpW.set(0, 0.7, 0));
      const ls = 0.6 * (filter === f.name ? 1.25 : 1);
      f.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }

    // Jalraj keeps you company, a little ahead and to the side
    const g = pet.group;
    prev.copy(g.position);
    g.position.lerp(
      tmp.set(
        (narrow ? 0.7 : 1.35) + Math.sin(t * 0.5) * 0.3,
        0.75 + Math.sin(t * 0.9) * 0.12,
        camZ - 3.2,
      ),
      Math.min(1, dt * 1.6),
    );
    const vz = (g.position.z - prev.z) / Math.max(dt, 1e-3);
    const want = vz > 0.25 ? -Math.PI / 2 : Math.PI / 2 + Math.sin(t * 0.5) * 0.25;
    g.rotation.y +=
      Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) *
      Math.min(1, dt * 3);
    pet.swimFreq = 0.8 + Math.min(1.2, Math.abs(vz) * 0.5);
    pet.swimAmp = 0.1;
    pet.update(dt);
    lantern.position.copy(g.position).add(tmpW.set(0, 0.25, 0));
  }

  return {
    scene,
    camera,
    update,
    bubble(out) {
      pet.headWorld(out).project(camera);
      return true;
    },
    pointer(ndc) {
      const p = pick(ndc);
      hovered = p && 'id' in p ? (p.id ?? null) : null;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if ('id' in p && p.id) open(p.id);
      else if ('friend' in p && p.friend) setFilter(p.friend.name);
    },
    drag(dx, dy) {
      if (narrow) swipe += Math.abs(dx) >= Math.abs(dy) ? -dx : -dy;
      else walk(dy * 0.02);
    },
    release() {
      if (Math.abs(swipe) > 40) step(Math.sign(swipe));
      swipe = 0;
    },
    wheel(dy) {
      if (narrow) step(Math.sign(dy));
      else walk(-dy * 0.006);
    },
    status() {
      return narrow && keys.length ? `‹  ${focus + 1} / ${keys.length}  ›` : null;
    },
    enter() {
      pulse = null;
      focus = 0;
      if (!items.length) ctx.say('Gufa khaali hai. Upar "+ New" se pehli chaabi banao.', 4000);
    },
    exit() {
      ctx.setCursor('');
    },
  };
}
