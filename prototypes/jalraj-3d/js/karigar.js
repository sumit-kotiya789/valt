// Karigar seep: the Custom room. A giant open clam on a reef, in warm evening light; its inside shines like
// mother-of-pearl. Every custom item is a pearl on a thin coral stalk in a ring inside the clam; its name is
// engraved on a nacre tablet on the clam's outer lip. You walk round the clam (drag, scroll, arrow keys); the
// tablets on the far side face away and drop out of view by themselves. The three newest pearls sit on the
// craftsman's turntable in the middle.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { TAGS } from './hall.js';
import { lerp, easeInOut, canvasTexture, roundRect, causticMaterial, rockGeometry, rockMaterial, makeKelp, makeSnow, makeBubbles, wanderer, labelSprite, rand, reduceMotion } from './common.js';

// sample data (prototype only); a field marked true is secret
export const CUSTOM = [
  { title: 'Gym locker', added: 2, tags: ['personal'], color: '#f5e6c8', fields: [['Locker no', '214'], ['Combination', '31-07-19', true]] },
  { title: 'Car details', added: 40, tags: ['personal'], color: '#cfe3f5', fields: [['Number', 'MH12 AB 1234'], ['Chassis', 'MA3EWDE1S00', true], ['Insurance', '88-2231-09']] },
  { title: 'Router admin', added: 15, tags: ['Office'], color: '#e4cff5', fields: [['IP', '192.168.0.1'], ['Password', 'tooti-zanjeer-0', true]] },
  { title: 'Mummy ka phone', added: 6, tags: ['personal'], color: '#f5cfdc', fields: [['Model', 'Galaxy A54'], ['PIN', '4821', true]] },
  { title: 'Office cupboard', added: 100, tags: ['Office'], color: '#cff5e0', fields: [['Cupboard', '3B'], ['Code', '7781', true]] },
  { title: 'Wi-Fi printer', added: 60, tags: ['Office'], color: '#f5ecc8', fields: [['Name', 'HP-Office'], ['PIN', '12345670', true]] },
  { title: 'Bank nominee', added: 200, tags: ['Bank'], color: '#d9d0f5', fields: [['Name', 'S Sharma'], ['Rishta', 'Maa'], ['Account', '•••• 4821']] },
  { title: 'Cycle lock', added: 1, tags: ['personal'], color: '#f5d6c4', fields: [['Combination', '0-4-2-9', true]] },
  { title: 'Society gate', added: 30, tags: ['personal'], color: '#c8eef5', fields: [['Gate code', '1906#', true], ['Guard', 'Ramesh bhaiya']] },
];

const BOWL = 3.2, FLAT = 0.35, RIM = 0.9, RING = 2.1, LIP = 3.4;
const CAM_D = 6.4, CAM_H = 3.4;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const bowlY = (r) => RIM - BOWL * FLAT * Math.sqrt(Math.max(0, 1 - (r / BOWL) ** 2)); // the clam's inner floor

// the parchment view of a custom item: its fields become the rows
export function toItem(c) {
  const plain = c.fields.find((f) => !f[2]), hidden = c.fields.find((f) => f[2]);
  const rest = c.fields.filter((f) => f !== plain && f !== hidden).map(([n, v, s]) => `${n}: ${s ? '••••••' : v}`);
  return {
    title: c.title,
    user: plain && plain[1],
    pass: hidden && hidden[1],
    note: rest.join('\n'),
    labels: { user: plain && plain[0], pass: hidden && hidden[0], note: 'Aur' },
    tags: c.tags,
  };
}

// a nacre tablet with the name engraved, a dot per friend (tag), and an optional badge
function tabletTexture(c, badge) {
  return canvasTexture(512, 168, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 4, 4, w - 8, h - 8, 30);
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#fbf3f8');
    bg.addColorStop(0.5, '#e6d7ea');
    bg.addColorStop(1, '#d4e3ee');
    g.fillStyle = bg;
    g.fill();
    g.strokeStyle = '#7a5a74';
    g.lineWidth = 6;
    g.stroke();
    g.fillStyle = '#3a2236';
    g.font = '800 60px Nunito, sans-serif';
    g.textBaseline = 'middle';
    let title = c.title;
    const room = w - 60 - (badge ? 130 : 0);
    while (g.measureText(title).width > room && title.length > 4) title = title.slice(0, -2) + '…';
    g.fillText(title, 30, 64);
    c.tags.forEach((name, i) => {
      g.beginPath();
      g.arc(44 + i * 34, 128, 12, 0, Math.PI * 2);
      g.fillStyle = (TAGS.find((t) => t.name === name) || {}).tint || '#5a4a3a';
      g.fill();
    });
    if (badge) {
      roundRect(g, w - 150, 36, 122, 54, 27);
      g.fillStyle = '#e0a63a';
      g.fill();
      g.fillStyle = '#2a1806';
      g.font = '800 32px Nunito, sans-serif';
      g.textAlign = 'center';
      g.fillText(badge, w - 89, 64);
    }
  }).tex;
}
function makeTablet(c, size, badge = null) {
  const tex = tabletTexture(c, badge);
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.4, roughness: 0.35, transparent: true });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.72 * size, 0.236 * size), mat);
  m.userData.mat = mat;
  return m;
}

// a pearl: round, a drop, or lumpy (baroque)
export function makePearl(c, shape) {
  const geo = new THREE.SphereGeometry(0.15, 28, 18);
  if (shape === 1) geo.scale(1, 1.3, 1);
  if (shape === 2) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      v.multiplyScalar(1 + 0.1 * Math.sin(v.x * 40) * Math.cos(v.y * 33));
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
  }
  const mat = new THREE.MeshPhysicalMaterial({ color: c.color, roughness: 0.12, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.1, emissive: c.color, emissiveIntensity: 0.12 });
  return new THREE.Mesh(geo, mat);
}

export function createKarigar(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1e2c4c');
  scene.fog = new THREE.FogExp2(new THREE.Color('#2c3a5c'), 0.035);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight('#ffe2cc', '#3a2c48', 1.4));
  const sun = new THREE.DirectionalLight('#ffd2a0', 1.1); // low evening sun through the water
  sun.position.set(5, 8, 4);
  scene.add(sun);
  const glowLight = new THREE.PointLight('#ffe8f4', 6, 8, 1.4); // the clam's shine
  glowLight.position.set(0, 2.2, 0);
  scene.add(glowLight);

  // sand and a ring of rocks and kelp around the reef
  const fg = new THREE.PlaneGeometry(40, 40, 60, 60);
  fg.rotateX(-Math.PI / 2);
  const sandMat = causticMaterial('#a48e74', 0.14);
  const sand = new THREE.Mesh(fg, sandMat);
  sand.position.y = -0.2;
  scene.add(sand);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rand(-0.2, 0.2), r = rand(8, 11), s = rand(0.6, 1.5);
    const m = new THREE.Mesh(rockGeometry(s, i * 2.7, 0.35, 16), rockMaterial('#5a5068'));
    m.position.set(Math.sin(a) * r, -0.2 + s * 0.2, Math.cos(a) * r);
    scene.add(m);
  }
  const kelp = makeKelp(36, () => {
    const a = rand(0, Math.PI * 2), r = rand(9, 13);
    return { x: Math.sin(a) * r, y: -0.3, z: Math.cos(a) * r };
  }, ['#3c6a4a', '#5a7a3a', '#2f5f56']);
  scene.add(kelp.obj);
  const snow = makeSnow(250, new THREE.Box3(new THREE.Vector3(-8, -0.2, -8), new THREE.Vector3(8, 6, 8)), '#fff0e6');
  scene.add(snow.obj);
  const bubbles = makeBubbles(25, { x0: -4, x1: 4, y0: 0, y1: 6, z0: -4, z1: 4 });
  scene.add(bubbles.obj);

  // ---------- the clam ----------
  // a hemisphere, flattened, with radial ribs; the inside is nacre, the outside rough shell
  function shellGeo(top) {
    const g = new THREE.SphereGeometry(BOWL, 72, 18, 0, Math.PI * 2, top ? 0 : Math.PI / 2, Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.035 * Math.sin(Math.atan2(z, x) * 18);
      p.setXYZ(i, x * k, y * FLAT, z * k);
    }
    g.computeVertexNormals();
    return g;
  }
  const nacre = new THREE.MeshPhysicalMaterial({ color: '#f4e9f0', roughness: 0.25, metalness: 0.12, clearcoat: 1, emissive: '#5a3a5a', emissiveIntensity: 0.18, side: THREE.BackSide });
  const shellOut = new THREE.MeshStandardMaterial({ color: '#8c6f7e', roughness: 0.85 });
  const lower = shellGeo(false);
  for (const mat of [nacre, shellOut]) {
    const m = new THREE.Mesh(lower, mat);
    m.position.y = RIM;
    scene.add(m);
  }
  // the top half lies thrown open behind, its nacre side up
  const hinge = new THREE.Group();
  hinge.position.set(0, RIM, -BOWL);
  hinge.rotation.x = -2.55;
  const upper = shellGeo(true);
  for (const mat of [nacre, shellOut]) {
    const m = new THREE.Mesh(upper, mat);
    m.position.z = BOWL;
    hinge.add(m);
  }
  scene.add(hinge);

  // ---------- pearls, tablets ----------
  const N = CUSTOM.length, STEP = (Math.PI * 2) / N;
  const coral = new THREE.MeshStandardMaterial({ color: '#e0705a', roughness: 0.7 });
  const glowTex = canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 31);
    r.addColorStop(0, 'rgba(255,255,255,0.9)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }).tex;
  const pearls = CUSTOM.map((c, i) => {
    const a = i * STEP, x = Math.sin(a) * RING, z = Math.cos(a) * RING, y0 = bowlY(RING);
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.045, 1.05 - y0, 8), coral);
    stalk.position.set(x, (1.05 + y0) / 2, z);
    scene.add(stalk);
    const cup = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.025, 8, 16), coral);
    cup.rotation.x = Math.PI / 2;
    cup.position.set(x, 1.06, z);
    scene.add(cup);
    const pearl = makePearl(c, i % 3);
    const home = new THREE.Vector3(x, 1.2, z);
    pearl.position.copy(home);
    pearl.userData.custom = i;
    scene.add(pearl);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c.color, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.setScalar(0.6);
    pearl.add(glow);
    // the tablet on the outer lip, facing out and tilted up to whoever walks round
    const tab = makeTablet(c, 1.25);
    tab.position.set(Math.sin(a) * LIP, 0.62, Math.cos(a) * LIP);
    tab.lookAt(Math.sin(a) * LIP * 2, 0.62, Math.cos(a) * LIP * 2);
    tab.rotateX(-0.35);
    tab.userData.custom = i;
    scene.add(tab);
    return { c, item: toItem(c), a, pearl, glow, tab, home, k: 0, want: 0, shown: false, hover: 0, dim: 0 };
  });

  // the craftsman's turntable in the middle, with the three newest pearls
  const RECENT = pearls.slice().sort((p, q) => p.c.added - q.c.added).slice(0, 3);
  const standY = bowlY(0);
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 1.05 - standY, 16), coral);
  stand.position.y = (1.05 + standY) / 2;
  scene.add(stand);
  const table = new THREE.Group();
  table.position.y = 1.05;
  scene.add(table);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.06, 36), new THREE.MeshStandardMaterial({ color: '#c9a35a', metalness: 0.6, roughness: 0.35 }));
  table.add(disc);
  const fresh = RECENT.map((p, i) => {
    const a = (i / 3) * Math.PI * 2;
    const pearl = makePearl(p.c, (pearls.indexOf(p) % 3));
    pearl.position.set(Math.sin(a) * 0.32, 0.2, Math.cos(a) * 0.32);
    pearl.userData.fresh = i;
    table.add(pearl);
    const tab = makeTablet(p.c, 1.2, p.c.added < 7 ? 'Naya' : null);
    tab.position.set(Math.sin(a) * 0.77, -0.12, Math.cos(a) * 0.77); // hangs on the turntable's edge, facing out
    tab.rotation.y = a;
    tab.userData.fresh = i;
    table.add(tab);
    return { p, pearl, tab };
  });

  // friends stroll on the sand beside the clam, away from you; click one to light only its pearls
  const friends = TAGS.map((tg) => {
    const c = tg.make();
    c.group.scale.multiplyScalar(0.6);
    scene.add(c.group);
    const w = wanderer(c, { x0: 3.9, x1: 5.0, z0: -1.6, z1: 1.6 }, () => -0.2, 0.2);
    const label = labelSprite(tg.name, tg.color);
    label.material.fog = false;
    scene.add(label);
    return { name: tg.name, c, w, label };
  });
  let filter = null;
  function setFilter(name) {
    filter = filter === name ? null : name;
    const fr = friends.find((x) => x.name === name);
    if (fr) fr.w.hop();
    const n = filter ? CUSTOM.filter((x) => x.tags.includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} moti chamak rahe hain. Dobara click karo to sab wapas.` : 'Sab moti wapas.');
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);

  // ---------- state ----------
  let yaw = 0, yawWant = 0, hovered = -1, srFocus = -1, open = -1;
  const ray = new THREE.Raycaster();
  const hits = pearls.flatMap((p) => [p.pearl, p.tab]).concat(fresh.flatMap((f) => [f.pearl, f.tab]));
  const tmp = new THREE.Vector3(), fwd = new THREE.Vector3(), right = new THREE.Vector3();
  const turnTo = (a) => (yawWant = yaw + wrap(a - yaw));

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return h.object.userData;
    for (const fr of friends) if (ray.intersectObject(fr.c.group, true).length) return { friend: fr };
    return null;
  }
  function openPearl(i) {
    if (open === i) return;
    closePearl();
    const p = pearls[i];
    turnTo(p.a);
    p.want = 1;
    p.shown = false;
    open = i;
  }
  function closePearl() {
    if (open < 0) return;
    pearls[open].want = 0;
    open = -1;
    ctx.ui.hideScroll();
  }

  function update(dt, t) {
    sandMat.userData.uTime.value = t;
    kelp.update(dt, t);
    snow.update(dt, t);
    bubbles.update(dt, t);
    yaw = lerp(yaw, yawWant, Math.min(1, dt * 3.5));
    fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    camera.position.set(Math.sin(yaw) * CAM_D, CAM_H + ctx.pointer.y * 0.2, Math.cos(yaw) * CAM_D).addScaledVector(right, ctx.pointer.x * 0.4);
    camera.lookAt(0, 0.8, 0);
    camera.updateMatrixWorld();
    table.rotation.y = t * 0.25;

    for (const [i, p] of pearls.entries()) {
      p.hover = lerp(p.hover, i === hovered || i === srFocus || i === open ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || p.c.tags.includes(filter);
      p.dim = lerp(p.dim, match ? 0 : 1, Math.min(1, dt * 5));
      p.tab.userData.mat.emissiveIntensity = (0.4 + p.hover * 0.45) * (1 - 0.75 * p.dim);
      p.tab.userData.mat.color.setScalar(1 - 0.5 * p.dim);
      p.glow.material.opacity = (0.45 + p.hover * 0.4 + (filter && match ? 0.3 : 0)) * (1 - 0.8 * p.dim);
      // the opened pearl floats up off its stalk to just in front of you, turning slowly
      const k0 = p.k;
      p.k = p.want ? Math.min(1, p.k + dt / (reduceMotion ? 0.15 : 0.8)) : Math.max(0, p.k - dt / (reduceMotion ? 0.12 : 0.6));
      if (p.k > 0 || k0 > 0) {
        const e = easeInOut(p.k);
        tmp.copy(camera.position).addScaledVector(fwd, 2.1).addScaledVector(right, -0.5 * ctx.scrollSide()).add(new THREE.Vector3(0, -0.45, 0));
        p.pearl.position.lerpVectors(p.home, tmp, e);
        p.pearl.position.y += Math.sin(Math.PI * e) * 0.5;
        p.pearl.scale.setScalar(1 + e * 0.3);
        p.pearl.rotation.y = t * 0.8 * e;
      }
      if (p.want && p.k > 0.9 && !p.shown) {
        p.shown = true;
        ctx.ui.showScroll(p.item, () => closePearl());
      }
    }
    for (const f of fresh) f.tab.userData.mat.emissiveIntensity = 0.45;
    for (const fr of friends) {
      fr.w.update(dt, t);
      fr.label.position.copy(fr.c.group.position).add(tmp.set(0, 0.5, 0));
      const ls = 0.5 * (filter === fr.name ? 1.25 : 1);
      fr.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }
    // Jalraj circles the clam, opposite you
    const g = pet.group, a = t * 0.2;
    g.position.set(Math.sin(a) * 4.4, 2.3 + Math.sin(t * 0.9) * 0.12, Math.cos(a) * 4.4);
    g.rotation.y = a + Math.PI; // along the circle
    pet.swimFreq = 0.8;
    pet.swimAmp = 0.1;
    pet.update(dt);
  }

  return {
    scene,
    camera,
    update,
    pointer(ndc) {
      const p = pick(ndc);
      hovered = p && p.custom !== undefined ? p.custom : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.custom !== undefined) openPearl(p.custom);
      else if (p.fresh !== undefined) openPearl(pearls.indexOf(fresh[p.fresh].p));
      else setFilter(p.friend.name);
    },
    wheel(e) {
      yawWant += (e.deltaY + e.deltaX) * 0.0015;
    },
    drag(dy, dx) {
      yawWant -= (dx || 0) * 0.005;
    },
    key(e) {
      if (e.key === 'ArrowRight' || e.key === 'd') yawWant += STEP;
      else if (e.key === 'ArrowLeft' || e.key === 'a') yawWant -= STEP;
      else return false;
      return true;
    },
    escape() {
      if (open < 0) return false;
      closePearl();
      return true;
    },
    enter() {
      yaw = yawWant = 0;
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(
        RECENT.map((p) => ({ label: `Naya moti: ${p.c.title}`, act: () => openPearl(pearls.indexOf(p)) }))
          .concat(
            pearls.map((p, i) => ({
              label: `Moti: ${p.c.title}`,
              focus: () => {
                srFocus = i;
                turnTo(p.a);
              },
              blur: () => (srFocus = -1),
              act: () => openPearl(i),
            })),
          )
          .concat(friends.map((fr) => ({ label: `Dost ${fr.name}: sirf iske moti chamkao`, act: () => setFilter(fr.name) }))),
      );
    },
    exit() {
      closePearl();
      ctx.setCursor('');
    },
  };
}
