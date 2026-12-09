// Pandubbi: the Env set room. A sunlit submarine harbour. Every env set is its own little submarine moored along the
// pier, its name painted on the hull, one lit porthole per variable. Drag, scroll or arrow keys move along the pier;
// more env sets make a longer pier. Click a submarine: it pulls out of its berth towards you. The three newest fly as
// signal flags on the mast at the start of the pier.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { METALS } from './props.js';
import { TAGS } from './hall.js';
import { clamp, lerp, easeInOut, canvasTexture, causticMaterial, rockGeometry, rockMaterial, makeKelp, makeBubbles, wanderer, labelSprite, rand, reduceMotion } from './common.js';

// sample data (prototype only). Values of secret-looking names stay hidden.
export const ENVS = [
  { title: 'valt backend', project: 'valt', added: 3, tags: ['Office'], vars: [['DATABASE_URL', 'postgres://valt:9x2@db:5432/valt'], ['JWT_SECRET', 'k3y-gufa-77'], ['PORT', '8080'], ['SENTRY_DSN', 'https://abc@sentry.io/1']] },
  { title: 'staging', project: 'valt', added: 20, tags: ['Office'], vars: [['API_BASE', 'https://staging.example.com'], ['API_KEY', 'stg_4471'], ['LOG_LEVEL', 'debug']] },
  { title: 'production', project: 'valt', added: 90, tags: ['Office'], vars: [['DATABASE_URL', 'postgres://prod'], ['REDIS_URL', 'redis://cache:6379'], ['STRIPE_KEY', 'sk_live_xx'], ['SMTP_PASS', 'lahar-91'], ['PORT', '443']] },
  { title: 'android build', project: 'vault-app', added: 1, tags: ['Office'], vars: [['KEYSTORE_PASS', 'Moti$08'], ['KEY_ALIAS', 'release'], ['STORE_FILE', 'release.jks']] },
  { title: 'windows signing', project: 'vault-app', added: 45, tags: ['Office'], vars: [['CERT_PASS', 'Seep!61'], ['TIMESTAMP_URL', 'http://timestamp.example.com']] },
  { title: 'home server', project: 'ghar', added: 120, tags: ['personal'], vars: [['ROUTER_IP', '192.168.0.1'], ['NAS_USER', 'admin'], ['NAS_PASS', 'kekda-ghar-26']] },
  { title: 'blog', project: 'blog', added: 8, tags: ['personal'], vars: [['GHOST_KEY', 'gh_8812'], ['CDN_TOKEN', 'cdn_3391']] },
  { title: 'test runner', project: 'valt', added: 30, tags: ['Office'], vars: [['CI_TOKEN', 'ci_5521'], ['BROWSER', 'chromium'], ['HEADLESS', 'true']] },
  { title: 'payments sandbox', project: 'shop', added: 60, tags: ['Bank'], vars: [['PAYU_KEY', 'test_key'], ['PAYU_SALT', 'salt_77'], ['WEBHOOK_SECRET', 'whsec_19']] },
];
const secret = (name) => /PASS|SECRET|KEY|TOKEN|SALT|DSN|DATABASE_URL|REDIS_URL/.test(name);
export const HULLS = ['#e3b51e', '#e0702a', '#2a9d8f', '#c0392b', '#5b6bd6', '#8a9a9c'];
const GAP = 3.1; // berth spacing

// the parchment view of an env set: project, one secret to reveal or copy, all variables (secrets hidden)
export function envItem(e) {
  const first = e.vars.find((v) => secret(v[0]));
  return {
    title: e.title,
    user: e.project,
    pass: first && first[1],
    note: e.vars.map(([n, v]) => `${n} = ${secret(n) ? '••••••' : v}`).join('\n'),
    labels: { user: 'Project', pass: first && first[0], note: 'Sab variables' },
    tags: e.tags,
  };
}

// a small submarine along x, bow at +x; one lit porthole per variable on the side facing +z, the name below them
export function makeSub(e, color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.45 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2f3638', metalness: 0.6, roughness: 0.4 });
  const brass = new THREE.MeshStandardMaterial({ ...METALS.brass });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.6, 8, 24), paint);
  body.rotation.z = Math.PI / 2;
  g.add(body);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.25, 0.44, 18), paint);
  tower.position.set(0.2, 0.52, 0);
  g.add(tower);
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.4, 8), dark);
  scope.position.set(0.24, 0.9, 0);
  g.add(scope);
  const scopeHead = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.06), dark);
  scopeHead.position.set(0.28, 1.1, 0);
  g.add(scopeHead);
  for (const s of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.3), paint);
    fin.position.set(-1.05, 0, s * 0.3);
    g.add(fin);
  }
  const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.42, 0.03), paint);
  rudder.position.set(-1.05, 0.12, 0);
  g.add(rudder);
  const prop = new THREE.Group();
  prop.position.x = -1.3;
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.09), brass);
    blade.position.y = 0.14;
    const arm = new THREE.Group();
    arm.rotation.x = (i / 3) * Math.PI * 2;
    arm.add(blade);
    prop.add(arm);
  }
  g.add(prop);
  const lit = new THREE.MeshStandardMaterial({ color: '#ffe3a0', emissive: '#ffc45a', emissiveIntensity: 1.4 });
  const n = Math.min(e.vars.length, 6);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.27 + 0.05;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 8, 18), brass);
    ring.position.set(x, 0.1, 0.405);
    g.add(ring);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.07, 16), lit);
    glass.position.set(x, 0.1, 0.4);
    g.add(glass);
  }
  const name = new THREE.Mesh(
    new THREE.PlaneGeometry(1.6, 0.3),
    new THREE.MeshBasicMaterial({
      transparent: true,
      map: canvasTexture(640, 120, (c, w, h) => {
        c.clearRect(0, 0, w, h);
        c.font = '900 76px Nunito, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineWidth = 10;
        c.strokeStyle = 'rgba(0,0,0,0.55)';
        c.strokeText(e.title, w / 2, h / 2 + 4, w - 30);
        c.fillStyle = '#ffffff';
        c.fillText(e.title, w / 2, h / 2 + 4, w - 30);
      }).tex,
    }),
  );
  name.position.set(0, -0.17, 0.44);
  g.add(name);
  g.userData = { prop, lit, name, body };
  return g;
}

export function createPandubbi(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1d4a60');
  scene.fog = new THREE.FogExp2(new THREE.Color('#2a5a70'), 0.03);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight('#d8f2ff', '#5a5040', 1.5));
  const sun = new THREE.DirectionalLight('#fff4dc', 1.1);
  sun.position.set(4, 12, 8);
  scene.add(sun);

  const N = ENVS.length, LEN = (N - 1) * GAP, X0 = -LEN / 2;
  // sand, the pier behind the berths, bollards, lamps, and a row of rocks and kelp beyond
  const fg = new THREE.PlaneGeometry(LEN + 40, 30, 80, 40);
  fg.rotateX(-Math.PI / 2);
  const sandMat = causticMaterial('#b3a27e', 0.2);
  scene.add(new THREE.Mesh(fg, sandMat));
  const concrete = new THREE.MeshStandardMaterial({ color: '#a7a8a0', roughness: 0.9 });
  const pier = new THREE.Mesh(new THREE.BoxGeometry(LEN + 9, 0.5, 1.6), concrete);
  pier.position.set(0, 0.25, -1.9);
  scene.add(pier);
  const iron = new THREE.MeshStandardMaterial({ color: '#2f3638', metalness: 0.6, roughness: 0.4 });
  const rope = new THREE.MeshStandardMaterial({ color: '#c9b07a', roughness: 1 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: '#fff1c8' });
  for (let i = 0; i < N; i++) {
    const x = X0 + i * GAP;
    const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.3, 12), iron);
    bollard.position.set(x - 0.9, 0.65, -1.3);
    scene.add(bollard);
    // the mooring line from the bollard to the sub's tail
    const a = new THREE.Vector3(x - 0.9, 0.7, -1.3), b = new THREE.Vector3(x - 1.0, 1.0, -0.3);
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, a.distanceTo(b), 5), rope);
    line.position.copy(a).add(b).multiplyScalar(0.5);
    line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    scene.add(line);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 2.0, 8), iron);
    post.position.set(x + GAP / 2, 1.5, -2.5);
    scene.add(post);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), bulbMat);
    bulb.position.set(x + GAP / 2, 2.55, -2.5);
    scene.add(bulb);
  }
  for (let i = 0; i < Math.ceil(LEN / 3) + 6; i++) {
    const x = X0 - 9 + i * 3 + rand(-1, 1), s = rand(0.8, 1.8);
    const m = new THREE.Mesh(rockGeometry(s, i * 3.3, 0.35, 16), rockMaterial('#58646a'));
    m.position.set(x, s * 0.2, rand(-7, -5));
    scene.add(m);
  }
  const kelp = makeKelp(40, () => ({ x: rand(X0 - 10, -X0 + 10), y: 0, z: rand(-8, -4.5) }), ['#2f7f5c', '#3d8f63', '#5a8f3a']);
  scene.add(kelp.obj);
  const bubbles = makeBubbles(30, { x0: X0 - 4, x1: -X0 + 4, y0: 0, y1: 5, z0: -2, z1: 2 });
  scene.add(bubbles.obj);

  // ---------- the submarines ----------
  const subs = ENVS.map((e, i) => {
    const g = makeSub(e, HULLS[i % HULLS.length]);
    const home = new THREE.Vector3(X0 + i * GAP, 1.0, 0);
    g.position.copy(home);
    scene.add(g);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.3, 0.95), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 0.2;
    hit.userData.env = i;
    g.add(hit);
    return { e, item: envItem(e), g, hit, home, ph: rand(0, 6), k: 0, want: 0, shown: false, hover: 0, dim: 0 };
  });

  // ---------- the signal mast with the three newest as flags ----------
  const RECENT = subs.slice().sort((p, q) => p.e.added - q.e.added).slice(0, 3);
  const mastX = X0 - 3.2;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.4, 10), new THREE.MeshStandardMaterial({ color: '#e8e2d4', roughness: 0.6 }));
  mast.position.set(mastX, 2.2, -1.7);
  scene.add(mast);
  const flags = RECENT.map((s, i) => {
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.5, 12, 1),
      new THREE.MeshStandardMaterial({
        side: THREE.DoubleSide,
        roughness: 0.8,
        map: canvasTexture(480, 160, (c, w, h) => {
          c.fillStyle = HULLS[subs.indexOf(s) % HULLS.length];
          c.fillRect(0, 0, w, h);
          c.fillStyle = 'rgba(255,255,255,0.9)';
          c.fillRect(0, 0, 16, h);
          c.fillStyle = '#ffffff';
          c.font = '900 52px Nunito, sans-serif';
          c.textBaseline = 'middle';
          c.lineWidth = 8;
          c.strokeStyle = 'rgba(0,0,0,0.45)';
          c.strokeText(s.e.title, 34, 62, w - 50);
          c.fillText(s.e.title, 34, 62, w - 50);
          c.font = '800 30px Nunito, sans-serif';
          c.fillText(s.e.added < 7 ? 'NAYA' : `${s.e.added} din`, 34, 122);
        }).tex,
      }),
    );
    flag.geometry.translate(0.75, 0, 0); // hangs from its left edge
    flag.position.set(mastX + 0.06, 4.1 - i * 0.68, -1.7);
    flag.userData.flag = i;
    scene.add(flag);
    return { s, flag, base: flag.geometry.attributes.position.array.slice() };
  });

  // friends walk the sand in front of the subs, small but in sight
  const friends = TAGS.map((tg) => {
    const c = tg.make();
    c.group.scale.multiplyScalar(0.55);
    scene.add(c.group);
    const w = wanderer(c, { x0: X0 - 2, x1: Math.min(-X0, X0 + 6), z0: 1.3, z1: 2.3 }, () => 0, 0.2);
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
    const n = filter ? ENVS.filter((x) => x.tags.includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} pandubbiyan chamak rahi hain. Dobara click karo to sab wapas.` : 'Sab pandubbiyan wapas.');
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);

  // ---------- state ----------
  const minX = X0 - 2.2, maxX = Math.max(minX, -X0);
  let camX = minX, camXWant = minX, hovered = -1, srFocus = -1, open = -1;
  const ray = new THREE.Raycaster();
  const hits = subs.map((s) => s.hit).concat(flags.map((f) => f.flag));
  const tmp = new THREE.Vector3();

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return h.object.userData;
    for (const fr of friends) if (ray.intersectObject(fr.c.group, true).length) return { friend: fr };
    return null;
  }
  function openSub(i) {
    if (open === i) return;
    closeSub();
    const s = subs[i];
    camXWant = clamp(s.home.x, minX, maxX);
    s.want = 1;
    s.shown = false;
    open = i;
  }
  function closeSub() {
    if (open < 0) return;
    subs[open].want = 0;
    open = -1;
    ctx.ui.hideScroll();
  }
  const move = (d) => (camXWant = clamp(camXWant + d, minX, maxX));

  function update(dt, t) {
    sandMat.userData.uTime.value = t;
    kelp.update(dt, t);
    bubbles.update(dt, t);
    camX = lerp(camX, camXWant, Math.min(1, dt * 4));
    camera.position.set(camX + ctx.pointer.x * 0.4, 2.3 + ctx.pointer.y * 0.2, 6.6);
    camera.lookAt(camX + ctx.pointer.x * 0.6, 1.1, -0.5);
    camera.updateMatrixWorld();

    for (const [i, s] of subs.entries()) {
      s.hover = lerp(s.hover, i === hovered || i === srFocus || i === open ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || s.e.tags.includes(filter);
      s.dim = lerp(s.dim, match ? 0 : 1, Math.min(1, dt * 5));
      const ud = s.g.userData;
      ud.lit.emissiveIntensity = (1.2 + s.hover * 1.0 + (filter && match ? 0.6 : 0)) * (1 - 0.8 * s.dim);
      ud.body.material.color.set(HULLS[i % HULLS.length]).multiplyScalar(1 - 0.5 * s.dim);
      ud.prop.rotation.x += dt * (1.2 + s.k * 8);
      // moored: a slow bob; opened: it pulls out towards you and turns a little to show its side
      s.k = s.want ? Math.min(1, s.k + dt / (reduceMotion ? 0.15 : 0.9)) : Math.max(0, s.k - dt / (reduceMotion ? 0.12 : 0.7));
      const e = easeInOut(s.k);
      s.g.position.set(s.home.x, s.home.y + Math.sin(t * 0.9 + s.ph) * 0.05 + e * 0.35, s.home.z + e * 1.8);
      s.g.rotation.y = e * 0.25;
      if (s.want && s.k > 0.9 && !s.shown) {
        s.shown = true;
        ctx.ui.showScroll(s.item, () => closeSub());
      }
    }
    // the flags wave
    for (const [i, f] of flags.entries()) {
      const p = f.flag.geometry.attributes.position;
      for (let v = 0; v < p.count; v++) p.setZ(v, Math.sin(f.base[v * 3] * 3 - t * 3 + i) * 0.08 * f.base[v * 3]);
      p.needsUpdate = true;
    }
    for (const fr of friends) {
      fr.w.update(dt, t);
      fr.label.position.copy(fr.c.group.position).add(tmp.set(0, 0.5, 0));
      const ls = 0.45 * (filter === fr.name ? 1.25 : 1);
      fr.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }
    // Jalraj patrols above the berths near you
    const g = pet.group;
    g.position.set(camX + Math.sin(t * 0.3) * 3.2, 2.9 + Math.sin(t * 0.9) * 0.1, -0.8);
    g.rotation.y = Math.cos(t * 0.3) > 0 ? lerp(g.rotation.y, 0, Math.min(1, dt * 3)) : lerp(g.rotation.y, Math.PI, Math.min(1, dt * 3));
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
      hovered = p && p.env !== undefined ? p.env : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.env !== undefined) openSub(p.env);
      else if (p.flag !== undefined) openSub(subs.indexOf(flags[p.flag].s));
      else setFilter(p.friend.name);
    },
    wheel(e) {
      move((e.deltaY + e.deltaX) * 0.006);
    },
    drag(dy, dx) {
      move(-(dx || 0) * 0.02);
    },
    key(e) {
      if (e.key === 'ArrowRight' || e.key === 'd') move(GAP);
      else if (e.key === 'ArrowLeft' || e.key === 'a') move(-GAP);
      else return false;
      return true;
    },
    escape() {
      if (open < 0) return false;
      closeSub();
      return true;
    },
    enter() {
      camX = camXWant = minX; // start at the mast
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(
        flags
          .map((f) => ({ label: `Naya env set: ${f.s.e.title}`, act: () => openSub(subs.indexOf(f.s)) }))
          .concat(
            subs.map((s, i) => ({
              label: `Env set: ${s.e.title} (${s.e.vars.length} variables)`,
              focus: () => {
                srFocus = i;
                camXWant = clamp(s.home.x, minX, maxX);
              },
              blur: () => (srFocus = -1),
              act: () => openSub(i),
            })),
          )
          .concat(friends.map((fr) => ({ label: `Dost ${fr.name}: sirf iski pandubbiyan chamkao`, act: () => setFilter(fr.name) }))),
      );
    },
    exit() {
      closeSub();
      ctx.setCursor('');
    },
  };
}
