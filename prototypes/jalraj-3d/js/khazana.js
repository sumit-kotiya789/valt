// Khazana: Favorites, from every room. A treasure grotto: each favourite, whatever its type, sits on a velvet cushion on
// a stepped heap of gold, with an engraved gold plate in front naming it. Four to a step; more favourites add steps
// (scroll, drag or up/down keys climb them). Click one: it floats up to you.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { makeKey, makeEmblem, METALS } from './props.js';
import { TAGS } from './hall.js';
import { KEYS } from './keyroom.js';
import { NOTES } from './notes.js';
import { CARDS, makeCard } from './wallet.js';
import { FILES } from './godown.js';
import { ENVS, envItem, makeSub, HULLS } from './pandubbi.js';
import { CUSTOM, toItem, makePearl } from './karigar.js';
import { clamp, lerp, easeInOut, canvasTexture, roundRect, rockGeometry, rockMaterial, makeSnow, wanderer, labelSprite, rand, reduceMotion } from './common.js';

export const find = (list, title) => list.find((x) => x.title === title);
// per type: the thing that stands for it, and what the parchment shows
export const KINDS = {
  Login: { thing: (d) => makeKey(d.metal), item: (d) => d },
  Note: {
    thing: (d) => {
      const b = makeEmblem('bottle');
      b.children[0].material.color.set(d.glass);
      return b;
    },
    item: (d) => d,
  },
  Wallet: { thing: (d) => makeCard(d), item: (d) => d },
  File: { thing: () => makeEmblem('crate'), item: (d) => ({ title: d.title, user: `${d.type} · ${d.size}`, labels: { user: 'Type · size' }, tags: d.tags }) },
  'Env set': { thing: (d) => makeSub(d, HULLS[ENVS.indexOf(d) % HULLS.length]), item: envItem },
  Custom: { thing: (d) => makePearl(d, 0), item: toItem },
};
// wrap any thing so it stands on y = 0, centred, its biggest side `size` long
export function fitThing(obj, size) {
  const w = new THREE.Group();
  w.add(obj);
  const box = new THREE.Box3().setFromObject(w), dim = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  obj.position.x -= c.x;
  obj.position.y -= box.min.y;
  obj.position.z -= c.z;
  w.scale.setScalar(size / Math.max(dim.x, dim.y, dim.z));
  return w;
}
// an engraved plate: title, type, a dot per friend (tag); colours given
export function plateTex(title, line2, tags, bg, ink, line2Ink = ink) {
  return canvasTexture(512, 176, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 4, 4, w - 8, h - 8, 16);
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, bg[0]);
    gr.addColorStop(1, bg[1]);
    g.fillStyle = gr;
    g.fill();
    g.strokeStyle = ink;
    g.lineWidth = 6;
    g.stroke();
    g.fillStyle = ink;
    g.font = '800 58px Nunito, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(title, 26, 56, w - 52);
    g.font = '800 34px Nunito, sans-serif';
    g.fillStyle = line2Ink;
    g.fillText(line2, 26, 126, w - 52 - tags.length * 34);
    tags.forEach((name, i) => {
      g.beginPath();
      g.arc(w - 36 - i * 34, 126, 12, 0, Math.PI * 2);
      g.fillStyle = (TAGS.find((t) => t.name === name) || {}).tint || '#5a4a3a';
      g.fill();
    });
  }).tex;
}

// sample favourites (prototype only), picked from the other rooms
const FAVS = [
  ['Login', find(KEYS, 'GitHub')],
  ['Note', find(NOTES, 'Recovery codes')],
  ['Wallet', find(CARDS, 'Salary debit card')],
  ['File', find(FILES, 'passport.pdf')],
  ['Env set', find(ENVS, 'production')],
  ['Custom', find(CUSTOM, 'Gym locker')],
  ['Login', find(KEYS, 'Netbanking')],
  ['Note', find(NOTES, 'Locker number')],
  ['Wallet', find(CARDS, 'Health insurance')],
];
const PER = 4, STEP_Y = 0.55, STEP_Z = 1.15, SLOT = 1.3;

export function createKhazana(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1a1208');
  scene.fog = new THREE.FogExp2(new THREE.Color('#2a1c0c'), 0.04);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 80);
  scene.add(new THREE.HemisphereLight('#ffe8c0', '#3a2a10', 1.3));
  const fill = new THREE.DirectionalLight('#fff0d0', 0.9);
  fill.position.set(0, 5, 9);
  scene.add(fill);
  const shine = new THREE.PointLight('#ffd27a', 16, 14, 1.2);
  shine.position.set(0, 4.5, 1.5);
  scene.add(shine);

  // the grotto: a rough dome of rock, a sandy floor, coins and gems everywhere
  const dome = new THREE.Mesh(rockGeometry(13, 7, 0.18, 40), Object.assign(rockMaterial('#5a4a36'), { side: THREE.BackSide }));
  dome.scale.y = 0.6;
  dome.position.z = -2;
  scene.add(dome);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(13, 48), new THREE.MeshStandardMaterial({ color: '#8a6a3a', roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const gold = new THREE.MeshStandardMaterial({ ...METALS.gold, color: '#e2b552', roughness: 0.32 });
  const tiers = Math.ceil(FAVS.length / PER);
  for (let t = 0; t < tiers; t++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(PER * SLOT + 0.8 - t * 0.2, STEP_Y, STEP_Z + 0.02), gold);
    step.position.set(0, STEP_Y * (t + 0.5), -t * STEP_Z);
    scene.add(step);
    // everything behind a step is solid gold too, so the heap looks like a heap
    if (t > 0) {
      const back = new THREE.Mesh(new THREE.BoxGeometry(PER * SLOT + 0.8 - t * 0.2, STEP_Y * t, STEP_Z), gold);
      back.position.set(0, (STEP_Y * t) / 2, -t * STEP_Z);
      scene.add(back);
    }
  }
  {
    const coins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.06, 0.014, 12), gold, 260);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 260; i++) {
      const x = rand(-4.2, 4.2), z = rand(-tiers * STEP_Z - 0.5, 2.4);
      const onStep = clamp(Math.floor(-z / STEP_Z + 0.5), 0, tiers - 1), y = z > 0.6 ? 0.01 : STEP_Y * (onStep + 1) + 0.01;
      e.set(rand(-0.4, 0.4), rand(0, 3), rand(-0.4, 0.4));
      m.compose(new THREE.Vector3(x, Math.abs(x) > PER * SLOT / 2 + 0.3 ? 0.01 : y, z), q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
      coins.setMatrixAt(i, m);
    }
    scene.add(coins);
    const gemColors = ['#e0115f', '#0f9fd8', '#2ecc71', '#9b59b6', '#f1c40f'];
    for (let i = 0; i < 26; i++) {
      const c = gemColors[i % gemColors.length];
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(rand(0.06, 0.12)), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.5, roughness: 0.15, metalness: 0.2 }));
      gem.position.set(rand(-4.5, 4.5), 0.08, rand(0.8, 2.6));
      gem.rotation.set(rand(0, 3), rand(0, 3), 0);
      scene.add(gem);
    }
  }
  // glints that twinkle over the gold
  const glintTex = canvasTexture(32, 32, (g) => {
    const r = g.createRadialGradient(16, 16, 0, 16, 16, 15);
    r.addColorStop(0, '#fff');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 32, 32);
  }).tex;
  const glints = [0, 1].map(() => {
    const n = 40, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos.set([rand(-3, 3), rand(0.1, STEP_Y * tiers + 0.4), rand(-tiers * STEP_Z, 1.2)], i * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.09, color: '#fff2c0', map: glintTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(pts);
    return pts;
  });
  const snow = makeSnow(160, new THREE.Box3(new THREE.Vector3(-6, 0, -5), new THREE.Vector3(6, 5, 4)), '#fff0d0');
  scene.add(snow.obj);

  // ---------- favourites on their cushions ----------
  const velvet = new THREE.MeshStandardMaterial({ color: '#8c1c2c', roughness: 0.9 });
  const favs = FAVS.map(([kind, d], i) => {
    const t = Math.floor(i / PER), inTier = Math.min(PER, FAVS.length - t * PER), j = i % PER;
    const x = (j - (inTier - 1) / 2) * SLOT, y = STEP_Y * (t + 1), z = -t * STEP_Z;
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.14, 0.7), velvet);
    cushion.position.set(x, y + 0.07, z - 0.1);
    scene.add(cushion);
    const thing = fitThing(KINDS[kind].thing(d), 0.72);
    const home = new THREE.Vector3(x, y + 0.14, z - 0.1);
    thing.position.copy(home);
    thing.rotation.y = kind === 'Env set' ? 0.5 : rand(-0.3, 0.3);
    thing.userData.fav = i;
    scene.add(thing);
    const tex = plateTex(d.title, kind, d.tags || [], ['#f6dc8a', '#c99a3a'], '#3a2406');
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.35, metalness: 0.4, roughness: 0.4, transparent: true });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.34), mat);
    plate.position.set(x, y - STEP_Y / 2, z + STEP_Z / 2 + 0.02); // on the step's front face
    plate.userData.fav = i;
    scene.add(plate);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(x, y + 0.45, z - 0.1);
    hit.userData.fav = i;
    scene.add(hit);
    return { kind, d, item: KINDS[kind].item(d), thing, plate, mat, hit, home, rot: thing.rotation.y, k: 0, want: 0, shown: false, hover: 0, dim: 0 };
  });

  // friends stroll along the side of the heap; click one to light only its favourites
  const friends = TAGS.map((tg) => {
    const c = tg.make();
    c.group.scale.multiplyScalar(0.55);
    scene.add(c.group);
    const w = wanderer(c, { x0: 3.4, x1: 4.6, z0: -1.5, z1: 1.0 }, () => 0, 0.2);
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
    const n = filter ? favs.filter((f) => (f.d.tags || []).includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} khazane chamak rahe hain. Dobara click karo to sab wapas.` : 'Sab khazane wapas.');
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);

  // ---------- state ----------
  const MAX_Y = Math.max(0, (tiers - 3) * STEP_Y);
  let camY = 0, camYWant = 0, hovered = -1, srFocus = -1, open = -1;
  const ray = new THREE.Raycaster();
  const hits = favs.flatMap((f) => [f.hit, f.plate]);
  const tmp = new THREE.Vector3(), tmpW = new THREE.Vector3();
  const focusOn = (f) => (camYWant = clamp(f.home.y - STEP_Y * 2, 0, MAX_Y));

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return h.object.userData;
    for (const fr of friends) if (ray.intersectObject(fr.c.group, true).length) return { friend: fr };
    return null;
  }
  function openFav(i) {
    if (open === i) return;
    closeFav();
    focusOn(favs[i]);
    favs[i].want = 1;
    favs[i].shown = false;
    open = i;
  }
  function closeFav() {
    if (open < 0) return;
    favs[open].want = 0;
    open = -1;
    ctx.ui.hideScroll();
  }

  function update(dt, t) {
    snow.update(dt, t);
    glints[0].material.opacity = 0.5 + 0.5 * Math.sin(t * 2.1);
    glints[1].material.opacity = 0.5 - 0.5 * Math.sin(t * 2.1);
    camY = lerp(camY, camYWant, Math.min(1, dt * 3.5));
    camera.position.set(ctx.pointer.x * 0.4, 2.7 + camY + ctx.pointer.y * 0.15, 6.4 - camY * 1.6);
    camera.lookAt(ctx.pointer.x * 0.5, 0.9 + camY, -1.2 - camY * 2);
    camera.updateMatrixWorld();
    shine.intensity = 16 + Math.sin(t * 1.7) * 1.5;

    for (const [i, f] of favs.entries()) {
      f.hover = lerp(f.hover, i === hovered || i === srFocus || i === open ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || (f.d.tags || []).includes(filter);
      f.dim = lerp(f.dim, match ? 0 : 1, Math.min(1, dt * 5));
      f.mat.emissiveIntensity = (0.35 + f.hover * 0.4 + (filter && match ? 0.3 : 0)) * (1 - 0.75 * f.dim);
      f.mat.color.setScalar(1 - 0.55 * f.dim);
      f.k = f.want ? Math.min(1, f.k + dt / (reduceMotion ? 0.15 : 0.8)) : Math.max(0, f.k - dt / (reduceMotion ? 0.12 : 0.6));
      const e = easeInOut(f.k);
      tmp.copy(camera.position).add(tmpW.set(-0.55 * ctx.scrollSide(), -0.75, -2.5));
      f.thing.position.lerpVectors(f.home, tmp, e);
      f.thing.position.y += Math.sin(Math.PI * e) * 0.4 + (1 - e) * f.hover * 0.06;
      f.thing.rotation.y = f.rot + e * t * 0.9;
      if (f.want && f.k > 0.9 && !f.shown) {
        f.shown = true;
        ctx.ui.showScroll(f.item, () => closeFav());
      }
    }
    for (const fr of friends) {
      fr.w.update(dt, t);
      fr.label.position.copy(fr.c.group.position).add(tmpW.set(0, 0.5, 0));
      const ls = 0.45 * (filter === fr.name ? 1.25 : 1);
      fr.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }
    // Jalraj circles above his treasure, proud of it
    const g = pet.group, a = t * 0.3;
    g.position.set(Math.sin(a) * 3.0, 3.4 + camY + Math.sin(t * 0.9) * 0.12, -1.6 - Math.cos(a) * 1.4);
    g.rotation.y = -a;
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
      hovered = p && p.fav !== undefined ? p.fav : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.fav !== undefined) openFav(p.fav);
      else setFilter(p.friend.name);
    },
    wheel(e) {
      move(-e.deltaY * 0.003);
    },
    drag(dy) {
      move(dy * 0.01);
    },
    key(e) {
      if (e.key === 'ArrowUp' || e.key === 'w') move(STEP_Y);
      else if (e.key === 'ArrowDown' || e.key === 's') move(-STEP_Y);
      else return false;
      return true;
    },
    escape() {
      if (open < 0) return false;
      closeFav();
      return true;
    },
    enter() {
      camY = camYWant = 0;
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(
        favs
          .map((f, i) => ({
            label: `Khazana: ${f.d.title} (${f.kind})`,
            focus: () => {
              srFocus = i;
              focusOn(f);
            },
            blur: () => (srFocus = -1),
            act: () => openFav(i),
          }))
          .concat(friends.map((fr) => ({ label: `Dost ${fr.name}: sirf iske khazane chamkao`, act: () => setFilter(fr.name) }))),
      );
    },
    exit() {
      closeFav();
      ctx.setCursor('');
    },
  };
}
