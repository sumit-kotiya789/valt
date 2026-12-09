// Ret-ghadi: Expiring, from every room. A bright sand flat with a stone path running away from you. Every item that
// runs out soon is an hourglass beside the path: the sooner it runs out, the nearer it stands, the less sand is
// left on top and the redder it glows. Stones on the path mark one week, one month, three months. Scroll, drag or
// up/down keys walk the path. Click an hourglass: it floats up to you with what is running out.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { TAGS } from './hall.js';
import { KEYS } from './keyroom.js';
import { NOTES } from './notes.js';
import { CARDS } from './wallet.js';
import { FILES } from './godown.js';
import { ENVS } from './pandubbi.js';
import { KINDS, find, fitThing, plateTex } from './khazana.js';
import { clamp, lerp, easeInOut, fbm2, canvasTexture, causticMaterial, rockGeometry, rockMaterial, makeBubbles, makeSnow, wanderer, labelSprite, rand, reduceMotion } from './common.js';

// sample data (prototype only): what runs out, in how many days, and why
const EXP = [
  ['Wallet', find(CARDS, 'Travel credit card'), 3, 'card ki expiry'],
  ['Wallet', find(CARDS, 'Gym membership'), 9, 'membership khatam'],
  ['Login', find(KEYS, 'Netbanking'), 14, 'password 200 din purana, badlo'],
  ['Env set', find(ENVS, 'windows signing'), 21, 'signing certificate'],
  ['Note', find(NOTES, 'Gaadi insurance'), 30, 'insurance renew'],
  ['Wallet', find(CARDS, 'Health insurance'), 60, 'policy renew'],
  ['File', find(FILES, 'deploy_key.pem'), 75, 'key rotate karo'],
  ['Wallet', find(CARDS, 'Office ID card'), 110, 'ID card renew'],
  ['Note', find(NOTES, 'Passport details'), 200, 'passport renewal ki taiyari'],
].sort((a, b) => a[2] - b[2]);
const urgency = (days) => (days <= 7 ? '#ff4a2a' : days <= 30 ? '#ffa630' : '#3fc3c8');
const MARKS = [[7, '1 hafta'], [30, '1 mahina'], [90, '3 mahine']];
const GAP = 2.3, Z0 = 0.5;
const sandY = (x, z) => 0.25 * (fbm2(x * 0.15, z * 0.15, 3) - 0.5) * Math.min(1, Math.abs(x) / 3);

// an hourglass: wooden caps and posts, glass, sand above (what is left) and below (what is gone), a falling stream
function makeHourglass(frac, color) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#6a4426', roughness: 0.8 });
  for (const y of [0.035, 1.3]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.07, 20), wood);
    cap.position.y = y;
    g.add(cap);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2, post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.24, 8), wood);
    post.position.set(Math.cos(a) * 0.29, 0.67, Math.sin(a) * 0.29);
    g.add(post);
  }
  const prof = [[0.02, 0.07], [0.25, 0.1], [0.26, 0.3], [0.19, 0.5], [0.045, 0.66], [0.19, 0.82], [0.26, 1.02], [0.25, 1.22], [0.02, 1.26]];
  const glass = new THREE.Mesh(
    new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 24),
    new THREE.MeshPhysicalMaterial({ color: '#e8f6ff', roughness: 0.05, transparent: true, opacity: 0.28, depthWrite: false }),
  );
  glass.renderOrder = 3;
  g.add(glass);
  const sandMat = new THREE.MeshStandardMaterial({ color: '#e8c27a', roughness: 0.9, emissive: '#8a5a20', emissiveIntensity: 0.2 });
  const h = Math.max(0.02, frac * 0.4);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.05 + h * 0.5, 0.04, h, 18), sandMat);
  top.position.y = 0.68 + h / 2;
  g.add(top);
  const ph = 0.03 + (1 - frac) * 0.3;
  const pile = new THREE.Mesh(new THREE.ConeGeometry(0.24, ph, 18), sandMat);
  pile.position.y = 0.1 + ph / 2;
  g.add(pile);
  const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.56 - ph, 5), sandMat);
  stream.position.y = 0.66 - (0.56 - ph) / 2;
  g.add(stream);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.03, 8, 32), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.2 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.02;
  g.add(ring);
  g.userData = { stream, ring };
  return g;
}

export function createRetGhadi(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#5fa8c8');
  scene.fog = new THREE.FogExp2(new THREE.Color('#7ab8d0'), 0.035);
  const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight('#fff6e0', '#a08860', 1.5));
  const sun = new THREE.DirectionalLight('#fff0d0', 1.1);
  sun.position.set(-4, 12, 6);
  scene.add(sun);

  const N = EXP.length, END = Z0 - (N - 1) * GAP;
  // dunes, a path of flat stones, pink coral and a few rocks
  const fg = new THREE.PlaneGeometry(40, -END + 30, 80, 80);
  fg.rotateX(-Math.PI / 2);
  fg.translate(0, 0, END / 2 - 4);
  const fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) fp.setY(i, sandY(fp.getX(i), fp.getZ(i)));
  fg.computeVertexNormals();
  const sandMat = causticMaterial('#d8c49a', 0.22);
  scene.add(new THREE.Mesh(fg, sandMat));
  const stone = rockMaterial('#9a9488');
  for (let z = 3; z > END - 3; z -= 0.85) {
    const s = new THREE.Mesh(rockGeometry(0.32, z * 7, 0.2, 12), stone);
    s.scale.y = 0.18;
    s.position.set(rand(-0.15, 0.15), 0.02, z);
    scene.add(s);
  }
  const coral = new THREE.MeshStandardMaterial({ color: '#e86a8a', roughness: 0.6 });
  for (let i = 0; i < 26; i++) {
    const side = i % 2 ? 1 : -1, x = side * rand(3.2, 6), z = rand(END - 6, 3);
    const c = new THREE.Group();
    for (let b = 0; b < 4; b++) {
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, rand(0.4, 0.9), 6), coral);
      br.position.y = 0.3;
      br.rotation.set(rand(-0.6, 0.6), 0, rand(-0.6, 0.6));
      c.add(br);
    }
    c.position.set(x, sandY(x, z), z);
    scene.add(c);
  }
  for (let i = 0; i < 10; i++) {
    const side = i % 2 ? 1 : -1, s = rand(0.8, 1.6);
    const r = new THREE.Mesh(rockGeometry(s, i * 4.1, 0.35, 16), rockMaterial('#8a7f70'));
    r.position.set(side * rand(7, 10), s * 0.2, rand(END - 8, 2));
    scene.add(r);
  }
  const snow = makeSnow(220, new THREE.Box3(new THREE.Vector3(-6, 0, END - 6), new THREE.Vector3(6, 5, 5)), '#fffaf0');
  scene.add(snow.obj);
  const bubbles = makeBubbles(20, { x0: -5, x1: 5, y0: 0, y1: 5, z0: END - 4, z1: 4 });
  scene.add(bubbles.obj);

  // ---------- milestones on the path ----------
  let mi = 0;
  EXP.forEach(([, , days], i) => {
    while (mi < MARKS.length && days > MARKS[mi][0]) {
      const z = Z0 - i * GAP + GAP / 2;
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1.4, 0.4),
        new THREE.MeshBasicMaterial({
          transparent: true,
          map: canvasTexture(420, 120, (g, w, h) => {
            g.clearRect(0, 0, w, h);
            g.fillStyle = 'rgba(70,50,30,0.75)';
            g.font = '900 72px Nunito, sans-serif';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(MARKS[mi][1], w / 2, h / 2 + 4);
          }).tex,
        }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(0, 0.06, z);
      scene.add(m);
      mi++;
    }
  });

  // ---------- the hourglasses ----------
  const glows = canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 31);
    r.addColorStop(0, 'rgba(255,255,255,0.9)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }).tex;
  const glasses = EXP.map(([kind, d, days, what], i) => {
    const side = i % 2 ? 1 : -1, x = side * 1.7, z = Z0 - i * GAP, color = urgency(days);
    const g = new THREE.Group();
    g.position.set(x, sandY(x, z), z);
    const hg = makeHourglass(Math.min(1, days / 120), color);
    g.add(hg);
    const thing = fitThing(KINDS[kind].thing(d), 0.38);
    thing.position.y = 1.34;
    g.add(thing);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glows, color, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.y = 0.35;
    glow.scale.setScalar(1.4);
    g.add(glow);
    scene.add(g);
    // its board in the sand, between it and the path, turned towards you
    const tex = plateTex(d.title, `${days} din baaki · ${kind}`, d.tags || [], ['#f3e3c0', '#d8bf8a'], '#3a2810', days <= 7 ? '#b3260f' : days <= 30 ? '#8a5200' : '#1f5e60');
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.3, roughness: 0.8, transparent: true });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.36), mat);
    board.position.set(x - side * 0.85, 0.42, z + 0.55);
    board.lookAt(0, 0.42, z + 6);
    board.userData.exp = i;
    scene.add(board);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.26, 6), new THREE.MeshStandardMaterial({ color: '#6a4426' }));
    stick.position.set(board.position.x, 0.12, board.position.z - 0.01);
    scene.add(stick);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.8, 0.8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 0.85;
    hit.userData.exp = i;
    g.add(hit);
    const base = KINDS[kind].item(d);
    const item = { ...base, note: `${days} din baaki: ${what}`, labels: { ...(base.labels || {}), note: 'Kab khatam' } };
    return { kind, d, days, item, g, hg, glow, board, mat, hit, home: g.position.clone(), k: 0, want: 0, shown: false, hover: 0, dim: 0 };
  });

  // friends wander on the dunes beside the start of the path
  const friends = TAGS.map((tg) => {
    const c = tg.make();
    c.group.scale.multiplyScalar(0.55);
    scene.add(c.group);
    const w = wanderer(c, { x0: -4.2, x1: -2.8, z0: -3, z1: 0 }, sandY, 0.2);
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
    const n = filter ? glasses.filter((x) => (x.d.tags || []).includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} ret-ghadiyan chamak rahi hain. Dobara click karo to sab wapas.` : 'Sab ret-ghadiyan wapas.');
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);

  // ---------- state ----------
  const startZ = Z0 + 4.6, endZ = Math.min(startZ, END + 5.5);
  let camZ = startZ, camZWant = startZ, hovered = -1, srFocus = -1, open = -1;
  const ray = new THREE.Raycaster();
  const hits = glasses.flatMap((h) => [h.hit, h.board]);
  const tmp = new THREE.Vector3(), tmpW = new THREE.Vector3();
  const walk = (d) => (camZWant = clamp(camZWant + d, endZ, startZ));
  const focusOn = (h) => (camZWant = clamp(h.home.z + 4.6, endZ, startZ));

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return h.object.userData;
    for (const fr of friends) if (ray.intersectObject(fr.c.group, true).length) return { friend: fr };
    return null;
  }
  function openGlass(i) {
    if (open === i) return;
    closeGlass();
    focusOn(glasses[i]);
    glasses[i].want = 1;
    glasses[i].shown = false;
    open = i;
  }
  function closeGlass() {
    if (open < 0) return;
    glasses[open].want = 0;
    open = -1;
    ctx.ui.hideScroll();
  }

  function update(dt, t) {
    sandMat.userData.uTime.value = t;
    snow.update(dt, t);
    bubbles.update(dt, t);
    camZ = lerp(camZ, camZWant, Math.min(1, dt * 3.5));
    camera.position.set(ctx.pointer.x * 0.35, 2.0 + ctx.pointer.y * 0.15, camZ);
    camera.lookAt(ctx.pointer.x * 0.5, 0.7, camZ - 6);
    camera.updateMatrixWorld();

    for (const [i, h] of glasses.entries()) {
      h.hover = lerp(h.hover, i === hovered || i === srFocus || i === open ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || (h.d.tags || []).includes(filter);
      h.dim = lerp(h.dim, match ? 0 : 1, Math.min(1, dt * 5));
      h.mat.emissiveIntensity = (0.3 + h.hover * 0.4 + (filter && match ? 0.3 : 0)) * (1 - 0.75 * h.dim);
      h.mat.color.setScalar(1 - 0.55 * h.dim);
      // the soonest pulse
      const pulse = h.days <= 7 ? 0.5 + 0.5 * Math.sin(t * 4) : 0.4;
      h.glow.material.opacity = (0.3 + 0.35 * pulse + h.hover * 0.3) * (1 - 0.8 * h.dim);
      h.hg.userData.stream.scale.x = 0.7 + 0.6 * Math.random();
      h.k = h.want ? Math.min(1, h.k + dt / (reduceMotion ? 0.15 : 0.8)) : Math.max(0, h.k - dt / (reduceMotion ? 0.12 : 0.6));
      const e = easeInOut(h.k);
      tmp.copy(camera.position).add(tmpW.set(-0.55 * ctx.scrollSide(), -1.15, -2.6));
      h.g.position.lerpVectors(h.home, tmp, e);
      h.g.position.y += Math.sin(Math.PI * e) * 0.4;
      h.g.rotation.y = e * Math.sin(t * 0.8) * 0.4;
      h.g.scale.setScalar(1 - e * 0.45); // a hand-sized hourglass, not a wall
      if (h.want && h.k > 0.9 && !h.shown) {
        h.shown = true;
        ctx.ui.showScroll(h.item, () => closeGlass());
      }
    }
    for (const fr of friends) {
      fr.w.update(dt, t);
      fr.label.position.copy(fr.c.group.position).add(tmpW.set(0, 0.5, 0));
      const ls = 0.45 * (filter === fr.name ? 1.25 : 1);
      fr.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }
    // Jalraj swims slowly up the path ahead of you
    const g = pet.group;
    g.position.set(Math.sin(t * 0.4) * 1.0, 2.2 + Math.sin(t * 0.9) * 0.1, camZ - 5 + Math.sin(t * 0.2) * 0.8);
    g.rotation.y = Math.PI / 2 + Math.cos(t * 0.4) * 0.4;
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
      hovered = p && p.exp !== undefined ? p.exp : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.exp !== undefined) openGlass(p.exp);
      else setFilter(p.friend.name);
    },
    wheel(e) {
      walk(-e.deltaY * 0.006);
    },
    drag(dy) {
      walk(dy * 0.02);
    },
    key(e) {
      if (e.key === 'ArrowUp' || e.key === 'w') walk(-GAP);
      else if (e.key === 'ArrowDown' || e.key === 's') walk(GAP);
      else return false;
      return true;
    },
    escape() {
      if (open < 0) return false;
      closeGlass();
      return true;
    },
    enter() {
      camZ = camZWant = startZ;
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(
        glasses
          .map((h, i) => ({
            label: `${h.d.title} (${h.kind}): ${h.days} din baaki`,
            focus: () => {
              srFocus = i;
              focusOn(h);
            },
            blur: () => (srFocus = -1),
            act: () => openGlass(i),
          }))
          .concat(friends.map((fr) => ({ label: `Dost ${fr.name}: sirf iski ret-ghadiyan chamkao`, act: () => setFilter(fr.name) }))),
      );
    },
    exit() {
      closeGlass();
      ctx.setCursor('');
    },
  };
}
