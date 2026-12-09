// Lava daraar: the Trash room. A glowing crack runs across the front; deleted things wait on a basalt
// ledge behind it. Jalraj carries one up to bring it back, or drops it into the lava. To burn everything
// he turns big for a moment and sweeps the whole ledge in. Burning for good always asks twice.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { makeKey, makeEmblem } from './props.js';
import {
  clamp, lerp, smooth, easeInOut, fbm2, canvasTexture, roundRect, rockGeometry, rockMaterial, causticMaterial, makeSnow,
  makeBubbles, rand, reduceMotion,
} from './common.js';

// sample data (prototype only): what was thrown away, and how many days ago
export const TRASHED = [
  { title: 'Purana Facebook', type: 'Login', kind: 'key', ago: 21 },
  { title: 'Shopping list', type: 'Note', kind: 'bottle', ago: 3 },
  { title: 'resume_2023.pdf', type: 'File', kind: 'crate', ago: 12 },
  { title: 'Purana debit card', type: 'Wallet', kind: 'card', ago: 7 },
  { title: 'test.env', type: 'Env set', kind: 'periscope', ago: 28 },
  { title: 'Old Twitter', type: 'Login', kind: 'key', ago: 29 },
  { title: 'Gym membership', type: 'Wallet', kind: 'card', ago: 16 },
  { title: 'party_photos.zip', type: 'File', kind: 'crate', ago: 9 },
  { title: 'Purana Wi-Fi', type: 'Login', kind: 'key', ago: 25 },
  { title: 'Meeting notes', type: 'Note', kind: 'bottle', ago: 1 },
  { title: 'Chai ki recipe', type: 'Note', kind: 'bottle', ago: 19 },
  { title: 'staging.env', type: 'Env set', kind: 'periscope', ago: 14 },
  { title: 'Library card', type: 'Wallet', kind: 'card', ago: 22 },
  { title: 'Gift ideas', type: 'Custom', kind: 'clam', ago: 6 },
];
const KEEP_DAYS = 30; // after this the lava takes an item on its own
const PLATE_W = 0.86, PLATE_H = 0.301;
const crackZ = (x) => 1.7 + 0.3 * Math.sin(x * 0.6) + 0.12 * Math.sin(x * 1.7);
const floorH = (x, z) => 0.15 * (fbm2(x * 0.3, z * 0.3, 3) - 0.5) - 0.8 * (1 - smooth(0.25, 1.0, Math.abs(z - crackZ(x))));
const GRIP = { key: 0.97, bottle: 0.85, crate: 0.66, card: 0.62, periscope: 0.95, clam: 0.45 }; // where Jalraj holds each kind
const live = (it) => !it.gone && !it.busy;

function plateTexture(it) {
  const left = KEEP_DAYS - it.ago;
  return canvasTexture(640, 224, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 6, 6, w - 12, h - 12, 22);
    const pg = g.createLinearGradient(0, 0, w, h);
    pg.addColorStop(0, '#f3e6cb');
    pg.addColorStop(1, '#d8bf8f');
    g.fillStyle = pg;
    g.fill();
    g.strokeStyle = '#5a3518';
    g.lineWidth = 6;
    g.stroke();
    g.textBaseline = 'middle';
    g.fillStyle = '#22160a';
    g.font = '800 60px Nunito, sans-serif';
    let title = it.title;
    while (g.measureText(title).width > w - 70 && title.length > 4) title = title.slice(0, -2) + '…';
    g.fillText(title, 36, 62);
    g.font = '700 34px Nunito, sans-serif';
    g.fillStyle = '#3a2810';
    g.fillText(`${it.type} · ${it.ago} din pehle phenka`, 36, 132);
    g.font = '800 34px Nunito, sans-serif';
    g.fillStyle = left <= 3 ? '#b3260f' : '#5a4630';
    g.fillText(`${left} din mein khud jal jayega`, 36, 180);
  }).tex;
}

function actionSprite(text, bg, fg) {
  const ct = canvasTexture(440, 120, () => {});
  const draw = (label, b = bg, f = fg) =>
    ct.redraw((g, w, h) => {
      g.clearRect(0, 0, w, h);
      roundRect(g, 6, 8, w - 12, h - 16, 50);
      g.fillStyle = b;
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 4;
      g.stroke();
      g.fillStyle = f;
      g.font = '800 46px Nunito, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, w / 2, h / 2 + 2);
    });
  draw(text);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: ct.tex, transparent: true, fog: false, depthTest: false }));
  sprite.renderOrder = 10;
  sprite.scale.set(0.95, 0.26, 1);
  return { sprite, draw };
}

function makeThing(kind) {
  const g = new THREE.Group();
  if (kind === 'key') {
    const k = makeKey('iron');
    k.position.y = 0.97;
    k.rotation.z = 0.25;
    g.add(k);
  } else if (kind === 'card') {
    const card = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.36, 0.03), new THREE.MeshStandardMaterial({ color: '#2f5d8c', roughness: 0.5 }));
    card.position.y = 0.4;
    card.rotation.x = -0.35;
    const chip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.012), new THREE.MeshStandardMaterial({ color: '#d8b04e', metalness: 0.7, roughness: 0.3 }));
    chip.position.set(-0.15, 0.04, 0.02);
    card.add(chip);
    g.add(card);
  } else {
    const e = makeEmblem(kind);
    e.position.y += { bottle: 0.43, crate: 0.43, periscope: 0.56, clam: 0.3 }[kind] ?? 0.4;
    g.add(e);
  }
  g.traverse((o) => o.isMesh && (o.castShadow = true));
  return g;
}

export function createTrash(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1416');
  scene.fog = new THREE.FogExp2(new THREE.Color('#1c2426'), 0.045);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 120);
  const CAM_Y = 2.8, CAM_Z = 6.2, LOOK = new THREE.Vector3(0, 0.2, -0.6);

  scene.add(new THREE.HemisphereLight('#7fb8c4', '#3a1a10', 1.0));
  const top = new THREE.DirectionalLight('#cfefff', 0.6);
  top.position.set(-3, 12, 6);
  scene.add(top);
  const lavaLights = [0, 1, 2].map(() => {
    const l = new THREE.PointLight('#ff6a2a', 10, 7, 1.6);
    scene.add(l);
    return l;
  });

  // Layout: two rows on the ledge behind the crack; the back row sits half a step over, so every item
  // shows between its neighbours. Soonest to burn on the left. More than fit on screen: scroll sideways.
  const STEP = 0.75, N = TRASHED.length;
  const HALF = ((N - 1) * STEP) / 2 + 0.6; // half the width the items take
  const LEN = Math.max(18, 2 * HALF + 6); // the crack, rocks and floor grow with it

  // floor with a trench where the crack runs
  const fg = new THREE.PlaneGeometry(LEN + 12, 24, Math.round((LEN + 12) * 3), 72);
  fg.rotateX(-Math.PI / 2);
  fg.translate(0, 0, -2);
  const fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) fp.setY(i, floorH(fp.getX(i), fp.getZ(i)));
  fg.computeVertexNormals();
  const floorMat = causticMaterial('#4a403a', 0.22);
  const floor = new THREE.Mesh(fg, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  // the lava itself: flowing noise, dark crust at the edges
  const lg = new THREE.PlaneGeometry(LEN, 1, Math.round(LEN * 10), 6);
  lg.rotateX(-Math.PI / 2);
  const lp = lg.attributes.position;
  for (let i = 0; i < lp.count; i++) {
    const x = lp.getX(i), z = lp.getZ(i);
    lp.setXYZ(i, x, -0.58, crackZ(x) + z * (0.75 + 0.25 * Math.sin(x * 1.3)));
  }
  const lavaU = { uTime: { value: 0 } };
  const lava = new THREE.Mesh(
    lg,
    new THREE.ShaderMaterial({
      uniforms: lavaU,
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vW;
        void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec2 vUv; varying vec3 vW;
        float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hs(i), hs(i+vec2(1,0)), f.x), mix(hs(i+vec2(0,1)), hs(i+vec2(1,1)), f.x), f.y); }
        void main(){
          vec2 p = vW.xz * vec2(1.2, 2.5);
          float f = vn(p * 1.5 + vec2(uTime * 0.25, 0.0)) * 0.6 + vn(p * 3.7 - vec2(uTime * 0.4, uTime * 0.1)) * 0.4;
          float edge = abs(vUv.y - 0.5) * 2.0;
          float heat = clamp(f * 1.3 - edge * 0.95 + 0.15, 0.0, 1.0);
          vec3 col = mix(vec3(0.12, 0.02, 0.0), vec3(1.0, 0.32, 0.04), smoothstep(0.15, 0.6, heat));
          col = mix(col, vec3(1.0, 0.85, 0.35), smoothstep(0.72, 1.0, heat));
          gl_FragColor = vec4(col * 1.6, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  scene.add(lava);

  // basalt along both lips of the crack, and darker rocks behind the ledge
  const basalt = rockMaterial('#2b2726');
  for (let x = -LEN / 2 + 1; x <= LEN / 2 - 1; x += 0.7)
    for (const side of [-1, 1]) {
      const z = crackZ(x) + side * (0.62 + rand(0, 0.15)), r = rand(0.1, 0.24);
      const m = new THREE.Mesh(rockGeometry(r, x * 3 + side, 0.4, 12), basalt);
      m.position.set(x + rand(-0.2, 0.2), floorH(x, z) + r * 0.3, z);
      m.receiveShadow = true;
      scene.add(m);
    }
  for (let i = 0; i < Math.ceil(LEN / 2) + 1; i++) {
    const x = -LEN / 2 + i * 2 + rand(-0.5, 0.5), z = rand(-7, -5), r = rand(1.2, 2.4);
    const m = new THREE.Mesh(rockGeometry(r, i * 5.3, 0.36, 20), rockMaterial('#38403f'));
    m.position.set(x, floorH(x, z) + r * 0.3, z);
    m.scale.y = rand(1.1, 1.7);
    scene.add(m);
  }

  const snow = makeSnow(250, new THREE.Box3(new THREE.Vector3(-LEN / 2, -0.3, -6), new THREE.Vector3(LEN / 2, 6, 5)));
  scene.add(snow.obj);
  const bubbles = makeBubbles(40, { x0: -LEN / 2, x1: LEN / 2, y0: -0.4, y1: 6, z0: 1.2, z1: 2.2 });
  scene.add(bubbles.obj);

  // embers thrown up when something burns
  const EMB = 120, ePos = new Float32Array(EMB * 3).fill(-100), eVel = new Float32Array(EMB * 3), eLife = new Float32Array(EMB);
  const eGeo = new THREE.BufferGeometry();
  eGeo.setAttribute('position', new THREE.BufferAttribute(ePos, 3));
  const dot = canvasTexture(32, 32, (g) => {
    const r = g.createRadialGradient(16, 16, 0, 16, 16, 15);
    r.addColorStop(0, '#fff');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 32, 32);
  }).tex;
  const embers = new THREE.Points(
    eGeo,
    new THREE.PointsMaterial({ size: 0.09, color: '#ffb347', map: dot, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  embers.frustumCulled = false;
  scene.add(embers);
  let eNext = 0;
  function spark(at, n) {
    for (let k = 0; k < n; k++) {
      const i = eNext++ % EMB;
      ePos.set([at.x + rand(-0.2, 0.2), at.y + rand(0, 0.2), at.z + rand(-0.2, 0.2)], i * 3);
      eVel.set([rand(-0.6, 0.6), rand(1, 2.4), rand(-0.6, 0.6)], i * 3);
      eLife[i] = rand(0.8, 1.4);
    }
  }

  // ---------- the ledge and the thrown-away things ----------
  const order = TRASHED.slice().sort((a, b) => b.ago - a.ago); // fewest days left first
  const items = order.map((data, i) => {
    const back = i % 2 === 1;
    const x = -HALF + 0.6 + i * STEP, z = back ? -1.4 : -0.4, y = floorH(x, z);
    const ped = new THREE.Mesh(rockGeometry(0.36, i + 11, 0.25, 16), basalt);
    ped.scale.set(1, 0.35, 1);
    ped.position.set(x, y + 0.02, z);
    ped.receiveShadow = true;
    scene.add(ped);
    const group = makeThing(data.kind);
    group.position.set(x, y + 0.12, z);
    group.rotation.y = rand(-0.4, 0.4);
    const plate = new THREE.Sprite(new THREE.SpriteMaterial({ map: plateTexture(data), transparent: true, fog: false }));
    plate.position.y = back ? 1.8 : 1.3; // back row plates sit higher, so no two share a line
    plate.userData.item = i;
    group.add(plate);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.4, 0.8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 0.6;
    hit.userData.item = i;
    group.add(hit);
    scene.add(group);
    return { data, group, plate, hit, ped, grip: GRIP[data.kind] || 0.6, hover: 0, anim: null, busy: false, carried: false, pedK: -1, gone: false };
  });

  const actRestore = actionSprite('Wapas lao', '#cfeee8', '#0f3a36');
  const actBurn = actionSprite('Jala do', '#ff9a62', '#3a0f02');
  const actAll = actionSprite('Sab jala do', '#ff9a62', '#3a0f02');
  actRestore.sprite.userData.act = 'restore';
  actBurn.sprite.userData.act = 'burn';
  actAll.sprite.userData.act = 'all';
  actAll.sprite.position.set(0, 2.6, -2.0);
  actAll.sprite.scale.set(1.2, 0.33, 1);
  scene.add(actRestore.sprite, actBurn.sprite, actAll.sprite);

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);

  // ---------- state ----------
  let sel = -1, hovered = -1, armed = null, clock = 0, camX = 0, camXWant = 0;
  const jobs = [];
  let job = null;
  const FRONT_DIST = 6.6; // camera to the front row
  const maxX = () => Math.max(0, HALF - FRONT_DIST * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect + 0.4);
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3(), aim = new THREE.Vector3();
  const home = (out) => out.set(camX + 3.0, 1.4, 0.4);

  function relabel() {
    if (armed && armed.target !== 'all') actBurn.draw('Pakka? Dobara', '#ff4a1c', '#fff2e4');
    else actBurn.draw('Jala do');
    if (armed && armed.target === 'all') actAll.draw('Pakka? Dobara', '#ff4a1c', '#fff2e4');
    else actAll.draw('Sab jala do');
  }
  function select(i) {
    sel = i;
    armed = null;
    relabel();
  }
  const srList = () =>
    items
      .filter(live)
      .flatMap((it) => [
        { label: `${it.data.title} (${it.data.type}, ${KEEP_DAYS - it.data.ago} din bache): wapas lao`, act: () => restore(it) },
        { label: `${it.data.title}: hamesha ke liye jalao (do baar dabao)`, act: () => burnAsk(it) },
      ])
      .concat(items.some(live) ? [{ label: 'Sab jala do (do baar dabao)', act: () => burnAsk('all') }] : []);

  function restore(it) {
    if (!live(it)) return;
    it.busy = true;
    jobs.push({ kind: 'restore', it });
    select(-1);
    ctx.setSr(srList());
    ctx.ui.toast(`Jalraj ${it.data.title} ko utha ke upar le ja raha hai.`);
  }
  function burnAsk(target) {
    if (armed && armed.target === target && clock < armed.until) {
      armed = null;
      relabel();
      if (target === 'all') {
        const targets = items.filter(live);
        targets.forEach((it) => (it.busy = true));
        jobs.push({ kind: 'sweep', targets });
        ctx.ui.toast('Jalraj ko gussa aa gaya! Poora kinara lava mein jaayega.');
      } else {
        target.busy = true;
        jobs.push({ kind: 'burn', it: target });
      }
      select(-1);
      ctx.setSr(srList());
      return;
    }
    armed = { target, until: clock + 3 };
    relabel();
    ctx.ui.toast('Lava mein gaya to wapas nahi aayega. Pakka ho to 3 second mein dobara dabao.');
  }
  // the item leaves Jalraj (or the ledge) and falls into the lava
  function intoLava(it, arc) {
    const x = it.group.position.x, mats = [];
    it.group.traverse((o) => {
      if (o.isMesh && o.material && 'emissive' in o.material) {
        o.material = o.material.clone();
        mats.push(o.material);
      }
    });
    it.carried = false;
    it.anim = { t: 0, from: it.group.position.clone(), to: new THREE.Vector3(x, -0.45, crackZ(x)), mats, arc };
  }
  function done(it) {
    scene.remove(it.group, it.ped);
    it.gone = true;
    ctx.setSr(srList());
  }

  // ---------- Jalraj's jobs: fetch and lift, fetch and drop, or grow and sweep ----------
  // Every target is fixed when its phase starts, so he never chases a point that moves with him.
  const SPEED = reduceMotion ? 20 : 8; // fast: a whole job takes a second or two
  const MOUTH = 0.8; // his mouth sits this far ahead of his middle (pet size)
  const mouth = (yaw, out) => out.set(Math.cos(yaw) * MOUTH, 0, -Math.sin(yaw) * MOUTH);
  // swim toward target; face `yaw` if given, else the way he swims
  function steer(target, dt, speed = SPEED, yaw) {
    const g = pet.group;
    tmp.subVectors(target, g.position);
    const d = tmp.length();
    if (d > 1e-3) g.position.addScaledVector(tmp, Math.min(d, speed * dt) / d);
    const want = yaw ?? (tmp.x * tmp.x + tmp.z * tmp.z > 1e-4 ? Math.atan2(-tmp.z, tmp.x) : null);
    if (want !== null) g.rotation.y += Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) * Math.min(1, dt * 12);
    return d;
  }
  function morph(k) {
    if (Math.abs(k - pet.petK) > 1e-3) pet.setPet(k);
  }
  const next = (phase) => Object.assign(job, { phase, t: 0 });
  function delivered(it) {
    it.carried = false;
    done(it);
    ctx.ui.toast(`${it.data.title} wapas apne kamre (${it.data.type}) mein pahunch gaya.`);
  }
  function dropped(it) {
    intoLava(it, 0);
    ctx.ui.toast(`${it.data.title} lava mein. Ab wapas nahi aayega.`);
  }
  function runJob(dt) {
    if (!job) {
      job = jobs.shift() || null;
      if (!job) return false;
      next('go');
    }
    const g = pet.group;
    job.t += dt;
    if (job.t > 5) {
      // ponytail: safety net. A phase stuck for 5 s finishes its job on the spot, so the queue can never block.
      for (const it of job.targets || [job.it]) {
        if (it.gone || it.anim) continue;
        if (job.kind === 'restore') delivered(it);
        else if (job.kind === 'burn') dropped(it);
        else intoLava(it, 0.9);
      }
      morph(1);
      pet.anger = 0;
      pet.mouthOpen = 0;
      job = null;
      return true;
    }
    if (job.kind === 'sweep') {
      if (job.x0 === undefined) {
        const xs = job.targets.map((it) => it.group.position.x);
        job.x0 = Math.min(...xs) - 2.6;
        job.x1 = Math.max(...xs) + 2.6;
      }
      if (job.phase === 'go') {
        if (steer(aim.set(job.x0, 0.75, 0.35), dt, SPEED * 1.5) < 0.1) next('grow');
      } else if (job.phase === 'grow') {
        morph(1 - smooth(0, reduceMotion ? 0.05 : 0.3, job.t));
        pet.anger = 2;
        pet.mouthOpen = lerp(pet.mouthOpen, 0.35, Math.min(1, dt * 4));
        g.rotation.y = lerp(g.rotation.y, 0, Math.min(1, dt * 6));
        if (job.t > (reduceMotion ? 0.06 : 0.35)) next('sweep');
      } else if (job.phase === 'sweep') {
        steer(aim.set(job.x1, 0.75, 0.35), dt, SPEED * 1.4, 0);
        // his snout knocks each thing forward into the crack
        for (const it of job.targets) if (!it.anim && !it.gone && g.position.x + 1.6 > it.group.position.x) intoLava(it, 0.9);
        camXWant = g.position.x;
        if (g.position.x > job.x1 - 0.1) next('shrink');
      } else if (job.phase === 'shrink') {
        morph(smooth(0, reduceMotion ? 0.05 : 0.3, job.t));
        pet.anger = 0;
        pet.mouthOpen = lerp(pet.mouthOpen, 0, Math.min(1, dt * 4));
        if (job.t > (reduceMotion ? 0.06 : 0.35)) {
          morph(1);
          ctx.ui.toast('Kinara saaf. Jalraj phir se chhota aur shaant.');
          next('home');
        }
      } else if (steer(home(aim), dt) < 0.1) job = null;
      return true;
    }
    const it = job.it;
    if (job.phase === 'go') {
      if (!job.at) {
        // face it from where he is now, and bring his mouth just above its grip
        const p = it.group.position;
        job.yaw = Math.atan2(-(p.z - g.position.z), p.x - g.position.x);
        job.at = p.clone().add(tmp2.set(0, it.grip + 0.55, 0)).sub(mouth(job.yaw, tmp3));
        job.bite = job.at.clone().setY(job.at.y - 0.55);
      }
      if (steer(job.at, dt, SPEED, job.yaw) < 0.08) next('grab');
    } else if (job.phase === 'grab') {
      // dip down and take it in his mouth
      if (steer(job.bite, dt, 5, job.yaw) < 0.02) {
        it.carried = true;
        it.plate.visible = false;
        it.pedK = 0;
        // fixed end points: straight up out of view, or mouth over the crack while facing you
        job.top = new THREE.Vector3(g.position.x, 6.5, g.position.z + 0.3);
        const x = it.group.position.x;
        job.drop = new THREE.Vector3(x, 1.0 + it.grip, crackZ(x)).sub(mouth(-Math.PI / 2, tmp3));
        next(job.kind === 'restore' ? 'lift' : 'carry');
      }
    } else if (job.phase === 'lift') {
      if (steer(job.top, dt, SPEED * 1.2, g.rotation.y) < 0.1) {
        delivered(it);
        next('home');
      }
    } else if (job.phase === 'carry') {
      if (steer(job.drop, dt, SPEED, -Math.PI / 2) < 0.08) {
        dropped(it);
        next('home');
      }
    } else if (steer(home(aim), dt) < 0.1) job = null;
    return true;
  }

  const ray = new THREE.Raycaster();
  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const targets = [];
    if (sel >= 0) targets.push(actRestore.sprite, actBurn.sprite);
    if (actAll.sprite.visible) targets.push(actAll.sprite);
    for (const it of items) if (live(it)) targets.push(it.hit, it.plate);
    const h = ray.intersectObjects(targets, false)[0];
    return h ? h.object.userData : null;
  }

  function update(dt, t) {
    clock = t;
    floorMat.userData.uTime.value = t;
    lavaU.uTime.value = t;
    snow.update(dt, t);
    bubbles.update(dt, t);
    if (armed && t > armed.until) {
      armed = null;
      relabel();
    }

    // Jalraj: a job if there is one, otherwise he waits at the side
    const g = pet.group;
    if (!runJob(dt)) {
      g.position.lerp(home(aim).add(tmp2.set(Math.sin(t * 0.4) * 0.3, Math.sin(t * 1.1) * 0.1, 0)), Math.min(1, dt * 2));
      g.rotation.y = lerp(g.rotation.y, Math.PI + Math.sin(t * 0.5) * 0.2, Math.min(1, dt * 2));
    }
    pet.swimFreq = job ? 1.4 : 0.6;
    pet.swimAmp = job ? 0.15 : 0.08;
    pet.update(dt);

    for (const [i, it] of items.entries()) {
      if (it.gone) continue;
      it.hover = lerp(it.hover, i === hovered || i === sel ? 1 : 0, Math.min(1, dt * 7));
      const s = clamp(it.plate.getWorldPosition(tmp).distanceTo(camera.position) / 6, 1, 1.35) * (1 + it.hover * 0.1);
      it.plate.scale.set(PLATE_W * s, PLATE_H * s, 1);
      // its stone sinks once the item leaves it
      if (it.pedK >= 0 && it.pedK < 1) {
        it.pedK = Math.min(1, it.pedK + dt / 0.3);
        const k = 1 - it.pedK * 0.98;
        it.ped.scale.set(k, 0.35 * k, k);
      }
      if (it.carried) it.group.position.copy(pet.group.position).add(mouth(pet.group.rotation.y, tmp2)).add(tmp3.set(0, -it.grip, 0));
      const a = it.anim;
      if (!a) continue;
      it.plate.visible = false;
      if (it.pedK < 0) it.pedK = 0;
      a.t += dt / (reduceMotion ? 0.2 : 0.6);
      const u = Math.min(1, a.t);
      const m = easeInOut(Math.min(1, u / 0.55));
      it.group.position.lerpVectors(a.from, a.to, m);
      const sink = smooth(0.55, 1, u);
      it.group.position.y += Math.sin(m * Math.PI) * a.arc - sink * 0.5;
      it.group.scale.setScalar(Math.max(0.01, 1 - sink * 0.95));
      for (const mat of a.mats) {
        mat.emissive.set('#ff5a1f');
        mat.emissiveIntensity = u * 2.5;
      }
      if (u > 0.55 && !a.sparked) {
        a.sparked = true;
        spark(a.to, 40);
        bubbles.spawnAt(a.to.x, a.to.y + 0.2, a.to.z, 12);
      }
      if (u >= 1) {
        it.anim = null;
        done(it);
        if (!items.some((x) => !x.gone) && (!job || job.kind !== 'sweep')) ctx.ui.toast('Daraar khaali. Lava shaant hai.');
      }
    }

    // action bubbles float above the chosen item
    const chosen = sel >= 0 && live(items[sel]) ? items[sel] : null;
    actRestore.sprite.visible = actBurn.sprite.visible = !!chosen;
    if (chosen) {
      const p = chosen.group.position, py = p.y + chosen.plate.position.y + 0.42;
      actRestore.sprite.position.set(p.x - 0.5, py, p.z + 0.1);
      actBurn.sprite.position.set(p.x + 0.5, py, p.z + 0.1);
    }
    actAll.sprite.visible = items.some(live);

    for (let i = 0; i < EMB; i++) {
      if (eLife[i] <= 0) continue;
      eLife[i] -= dt;
      for (let k = 0; k < 3; k++) ePos[i * 3 + k] += eVel[i * 3 + k] * dt;
      eVel[i * 3 + 1] *= 1 - dt * 0.8;
      if (eLife[i] <= 0) ePos[i * 3 + 1] = -100;
    }
    eGeo.attributes.position.needsUpdate = true;

    const mx = maxX();
    camXWant = clamp(camXWant, -mx, mx);
    camX = lerp(camX, camXWant, Math.min(1, dt * 4));
    camera.position.set(camX + ctx.pointer.x * 0.4, CAM_Y + ctx.pointer.y * 0.2, CAM_Z);
    camera.lookAt(camX, LOOK.y, LOOK.z);
    actAll.sprite.position.x = camX;
    for (const [k, l] of lavaLights.entries()) {
      const x = camX - 4 + k * 4;
      l.position.set(x, 0.4, crackZ(x));
      l.intensity = 10 + Math.sin(t * 3.1 + k * 2) * 1.5 + Math.sin(t * 7.7 + k) * 0.8;
    }
  }

  return {
    scene,
    camera,
    update,
    pointer(ndc) {
      const ud = pick(ndc);
      hovered = ud && ud.item !== undefined ? ud.item : -1;
      ctx.setCursor(ud ? 'pointer' : '');
    },
    click(ndc) {
      const ud = pick(ndc);
      if (!ud) return select(-1);
      if (ud.item !== undefined) select(ud.item);
      else if (ud.act === 'restore') restore(items[sel]);
      else if (ud.act === 'burn') burnAsk(items[sel]);
      else if (ud.act === 'all') burnAsk('all');
    },
    wheel(e) {
      camXWant += (e.deltaY + e.deltaX) * 0.006;
    },
    drag(dy, dx) {
      camXWant -= (dx || 0) * 0.02;
    },
    key(e) {
      if (e.key === 'ArrowRight' || e.key === 'd') camXWant += 1.5;
      else if (e.key === 'ArrowLeft' || e.key === 'a') camXWant -= 1.5;
      else return false;
      return true;
    },
    escape() {
      if (sel >= 0) {
        select(-1);
        return true;
      }
      return false;
    },
    enter() {
      select(-1);
      if (!job && !jobs.length) {
        camX = camXWant = -maxX(); // start at the left end: the things about to burn
        pet.group.position.copy(home(tmp));
        pet.group.rotation.y = Math.PI;
      }
      ctx.setLockedUi(false, { back: true });
      ctx.setSr(srList());
    },
    exit() {
      select(-1);
      ctx.setCursor('');
    },
  };
}
