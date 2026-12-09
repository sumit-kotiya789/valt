// Kinara: the lock screen. A dusk beach, half sand half sea. Jalraj patrols with the chest chained to his back.
// The real password form is the app's own; this scene only reacts to the mood bus: every key tightens the chains,
// a wrong password makes him charge, the right one breaks the chains and turns him into the pet.
import * as THREE from 'three';
import { Shark, type Chest } from './shark.ts';
import {
  canvasTexture,
  carve,
  clamp,
  easeInOut,
  easeOut,
  fbm2,
  lerp,
  rand,
  rockGeometry,
  rockMaterial,
  smooth,
  woodFill,
} from './common.ts';
import type { Ctx, MoodState, PlaceView } from './place.ts';

const SAND_GLSL = 'float sandBase(vec2 p){ return 0.3 * (-0.55 * p.x + 0.35 * p.y) - 0.4; }';
const sandBase = (x: number, z: number) => 0.3 * (-0.55 * x + 0.35 * z) - 0.4;
function sandH(x: number, z: number) {
  const b = sandBase(x, z);
  return (
    b +
    0.06 * (fbm2(x * 0.35, z * 0.35, 3) - 0.5) +
    0.55 * fbm2(x * 0.07 + 3, z * 0.07, 3) * smooth(0.6, 5, b)
  );
}
const vcolor = (r: number, g: number, b: number) =>
  new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

const IDLE = [
  'Peti ke paas mat aana.',
  'Main dekh raha hoon...',
  'Is kinare pe meri chalti hai.',
  'Kaun hai be? Naam bata.',
];
const SPEED = [0.26, 0.36, 0.5, 0.68];
const FREQ = [0.75, 0.95, 1.25, 1.6];
const AMP = [0.13, 0.15, 0.18, 0.22];

export function createShore(ctx: Ctx): PlaceView {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 700);
  const camBase = new THREE.Vector3(-1.7, 2.55, 8.8);
  const camLook = new THREE.Vector3(1.55, 0.26, 1.49);
  camera.userData.minAspect = 0.75; // phones: widen the view less, so Jalraj stays big

  const HORIZON = new THREE.Color('#d9926d'),
    FOG = new THREE.Color('#4b6386');
  scene.fog = new THREE.Fog(FOG, 30, 150);
  const moonDir = new THREE.Vector3(0.5, 0.26, -1).normalize();

  // ---------- sky ----------
  const skyU = { uMoon: { value: moonDir }, uTime: { value: 0 } };
  scene.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(500, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: skyU,
        vertexShader: /* glsl */ `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
        uniform vec3 uMoon; uniform float uTime; varying vec3 vD;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
        void main(){
          vec3 d = normalize(vD); float y = d.y;
          vec3 zen = vec3(0.035,0.075,0.17), mid = vec3(0.16,0.29,0.47), hor = vec3(0.86,0.56,0.42);
          float warm = 0.55 + 0.45 * smoothstep(0.2, -0.9, dot(normalize(d.xz), normalize(uMoon.xz)));
          vec3 col = mix(hor * warm + mid * (1.0 - warm), mid, smoothstep(0.0, 0.16, y));
          col = mix(col, zen, smoothstep(0.16, 0.75, y));
          col = mix(col, vec3(0.22,0.3,0.42), smoothstep(0.0, -0.08, y));
          float md = dot(d, uMoon);
          col += vec3(1.0,0.96,0.86) * smoothstep(0.99955, 0.99975, md);
          col += vec3(0.75,0.8,0.9) * pow(max(md, 0.0), 180.0) * 0.45;
          vec3 cell = floor(d * 260.0);
          float star = step(0.9975, h(cell)) * smoothstep(0.12, 0.5, y) * (0.6 + 0.4 * sin(uTime * 2.0 + h(cell + 1.0) * 40.0));
          col += vec3(star);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      }),
    ),
  );

  // ---------- light ----------
  scene.add(new THREE.HemisphereLight('#8aa6cc', '#4a3d2c', 1.45));
  const moon = new THREE.DirectionalLight('#d6e4ff', 1.9);
  moon.position
    .copy(moonDir)
    .multiplyScalar(30)
    .add(new THREE.Vector3(0, 10, 0));
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  Object.assign(moon.shadow.camera, {
    left: -12,
    right: 12,
    top: 12,
    bottom: -12,
    near: 1,
    far: 80,
  });
  moon.shadow.bias = -0.0006;
  scene.add(moon);
  const warmFill = new THREE.DirectionalLight('#ffb88a', 0.7);
  warmFill.position.set(-25, 6, 10);
  scene.add(warmFill);

  // ---------- sand ----------
  const sandGeo = new THREE.PlaneGeometry(140, 140, 160, 160);
  sandGeo.rotateX(-Math.PI / 2);
  {
    const p = sandGeo.attributes.position!;
    const cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        z = p.getZ(i),
        y = Math.max(-7, sandH(x, z));
      p.setY(i, y);
      const n = 0.93 + fbm2(x * 1.3, z * 1.3, 2) * 0.12;
      const wet = smooth(-0.03, -1.2, y);
      const c: [number, number, number] =
        y < -0.03
          ? [lerp(0.55, 0.36, wet), lerp(0.5, 0.4, wet), lerp(0.4, 0.37, wet)]
          : y < 0.28
            ? [0.62, 0.53, 0.39]
            : [0.8, 0.72, 0.56];
      const cc = vcolor(c[0] * n, c[1] * n, c[2] * n);
      cols[i * 3] = cc.r;
      cols[i * 3 + 1] = cc.g;
      cols[i * 3 + 2] = cc.b;
    }
    sandGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    sandGeo.computeVertexNormals();
  }
  const sand = new THREE.Mesh(
    sandGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 }),
  );
  sand.receiveShadow = true;
  scene.add(sand);

  // ---------- water ----------
  const waterU = {
    uTime: { value: 0 },
    uMoon: { value: moonDir },
    uDeep: { value: new THREE.Color('#0b2f45') },
    uShallow: { value: new THREE.Color('#2f7d86') },
    uHor: { value: HORIZON },
    uSky: { value: new THREE.Color('#29466d') },
    uFog: { value: FOG },
  };
  const waterGeo = new THREE.PlaneGeometry(420, 420, 140, 140);
  waterGeo.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(
    waterGeo,
    new THREE.ShaderMaterial({
      uniforms: waterU,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime; varying vec3 vW;
        float waveH(vec2 p, float t){ return 0.05*sin(p.x*0.8 + t*1.0) + 0.035*sin(p.y*1.25 - t*0.85 + p.x*0.4) + 0.018*sin((p.x+p.y)*2.4 + t*1.8); }
        void main(){ vec4 w = modelMatrix * vec4(position,1.0); w.y += waveH(w.xz, uTime); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uMoon, uDeep, uShallow, uHor, uSky, uFog; varying vec3 vW;
        ${SAND_GLSL}
        float waveH(vec2 p, float t){ return 0.05*sin(p.x*0.8 + t*1.0) + 0.035*sin(p.y*1.25 - t*0.85 + p.x*0.4) + 0.018*sin((p.x+p.y)*2.4 + t*1.8); }
        float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hs(i), hs(i+vec2(1,0)), f.x), mix(hs(i+vec2(0,1)), hs(i+vec2(1,1)), f.x), f.y); }
        void main(){
          float e = 0.06; float h0 = waveH(vW.xz, uTime);
          vec3 n = normalize(vec3(-(waveH(vW.xz+vec2(e,0.0),uTime)-h0)/e, 1.0, -(waveH(vW.xz+vec2(0.0,e),uTime)-h0)/e));
          n = normalize(n + vec3(vn(vW.xz*3.1 + uTime*0.5) - 0.5, 0.0, vn(vW.zx*3.3 - uTime*0.45) - 0.5) * 0.3);
          vec3 V = normalize(cameraPosition - vW);
          float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0);
          float depth = max(0.0, vW.y - sandBase(vW.xz));
          vec3 col = mix(uShallow, uDeep, smoothstep(0.0, 2.2, depth));
          vec3 R = reflect(-V, n);
          vec3 sky = mix(uHor, uSky, smoothstep(0.0, 0.35, R.y));
          col = mix(col, sky, clamp(fres * 0.9, 0.0, 0.85));
          col += vec3(1.0, 0.93, 0.8) * pow(max(dot(R, uMoon), 0.0), 260.0) * 2.4;
          float fn = vn(vW.xz * 4.2 + vec2(uTime * 0.35, -uTime * 0.28));
          float foam = smoothstep(0.14, 0.0, depth + (fn - 0.5) * 0.12);
          float wash = 0.22 + 0.12 * sin(uTime * 0.7);
          foam += smoothstep(0.05, 0.0, abs(depth - wash)) * 0.55 * fn;
          col = mix(col, vec3(0.9, 0.95, 0.96), clamp(foam, 0.0, 1.0));
          float a = mix(0.32, 0.9, smoothstep(0.0, 1.4, depth));
          a = max(a, clamp(foam, 0.0, 1.0));
          a = mix(a, 1.0, fres * 0.5);
          float dist = length(cameraPosition - vW);
          col = mix(col, uFog, smoothstep(30.0, 150.0, dist));
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  water.renderOrder = 2;
  scene.add(water);

  // ---------- rocks and shells ----------
  const rockMat = rockMaterial('#6f7573');
  for (const [x, z, r, s] of [
    [-4.6, 2.2, 0.9, 1],
    [-5.6, 1.4, 0.55, 2],
    [6.2, 3.4, 0.8, 5],
    [7.4, 2.2, 0.5, 6],
    [-3.4, 7.3, 0.36, 7],
    [-6.8, 6.0, 0.7, 8],
    [9.5, -6, 1.4, 9],
  ] as const) {
    const m = new THREE.Mesh(rockGeometry(r, s), rockMat);
    m.position.set(x, sandH(x, z) + r * 0.25, z);
    m.scale.y = 0.75;
    m.rotation.y = s;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }
  const shellMat = new THREE.MeshStandardMaterial({ color: '#e9d7c3', roughness: 0.6 });
  for (let i = 0; i < 9; i++) {
    const x = rand(-5, 0),
      z = rand(4, 8);
    if (sandH(x, z) < 0.05) continue;
    const sh = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      shellMat,
    );
    sh.scale.set(1, 0.45, 0.85);
    sh.position.set(x, sandH(x, z) + 0.005, z);
    sh.rotation.y = rand(0, 6);
    scene.add(sh);
  }

  // ---------- the warning sign ----------
  {
    const sx = -0.86,
      sz = 0.84,
      sy = sandH(sx, sz);
    const woodMat = new THREE.MeshStandardMaterial({ color: '#5a3d24', roughness: 0.9 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.7, 8), woodMat);
    post.position.set(sx, sy + 0.8, sz);
    post.castShadow = true;
    scene.add(post);
    const face = canvasTexture(768, 256, (g, w, h) => {
      woodFill(g, w, h, '#6c4a2b');
      carve(g, 'JALRAJ KI SEEMA', w / 2, h * 0.4, 78, {
        color: 'rgba(240,226,196,0.92)',
        lip: 'rgba(0,0,0,0.35)',
      });
      carve(g, 'bina password, paani mat chhoona', w / 2, h * 0.75, 40, {
        family: '"Nunito Variable", Nunito, sans-serif',
        weight: 700,
        color: 'rgba(240,226,196,0.85)',
        lip: 'rgba(0,0,0,0.3)',
      });
    }).tex;
    const faceMat = new THREE.MeshStandardMaterial({
      map: face,
      roughness: 0.85,
      emissive: '#ffffff',
      emissiveMap: face,
      emissiveIntensity: 0.22,
    });
    const plank = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 0.06), [
      woodMat,
      woodMat,
      woodMat,
      woodMat,
      faceMat,
      woodMat,
    ]);
    plank.position.set(sx, sy + 1.55, sz + 0.07);
    plank.lookAt(camBase.x, plank.position.y, camBase.z);
    plank.rotateZ(0.05);
    plank.castShadow = true;
    scene.add(plank);
  }

  // a torch on the sand, warm against the blue dusk
  const torchLight = new THREE.PointLight('#ffa65c', 5, 6, 1.6);
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.07, 0.26, 12),
    new THREE.MeshBasicMaterial({
      color: '#ffc46b',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  {
    const x = 0.15,
      z = 5.7,
      y = sandH(x, z);
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.05, 1.5, 8),
      new THREE.MeshStandardMaterial({ color: '#4a311c', roughness: 0.9 }),
    );
    post.position.set(x, y + 0.72, z);
    post.castShadow = true;
    scene.add(post);
    const bowl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.06, 0.16, 12, 1, true),
      new THREE.MeshStandardMaterial({
        color: '#3b3632',
        metalness: 0.6,
        roughness: 0.5,
        side: THREE.DoubleSide,
      }),
    );
    bowl.position.set(x, y + 1.5, z);
    scene.add(bowl);
    flame.position.set(x, y + 1.68, z);
    scene.add(flame);
    torchLight.position.set(x, y + 1.75, z);
    scene.add(torchLight);
  }

  // ---------- Jalraj ----------
  let shark!: Shark;
  let chest: Chest | null = null;
  let chestFly: {
    from: THREE.Vector3;
    land: THREE.Vector3;
    ctrl: THREE.Vector3;
    q0: THREE.Quaternion;
    q1: THREE.Quaternion;
    landed: boolean;
  } | null = null;
  type Charge = {
    p0: THREE.Vector3;
    ctrl: THREE.Vector3;
    p2: THREE.Vector3;
    t: number;
    dur: number;
    sNext: number;
  };
  const S = {
    mode: 'patrol' as 'patrol' | 'charge' | 'unlock',
    s: 0,
    anger: 0,
    typed: 0,
    said: 0,
    lastType: 0,
    idleSay: 6,
    t0: 0,
    charge: null as Charge | null,
    flash: null as string | null,
  };
  // patrol: an ellipse along the shoreline, in water 0.65 to 1 deep, so his back and the chest break the surface
  const C = new THREE.Vector3(3.6, -0.28, 1.6),
    RA = 2.2,
    RB = 0.9;
  const patrol = (s: number, out = new THREE.Vector3()) => {
    const a = RA * Math.cos(s),
      b = RB * Math.sin(s);
    return out.set(C.x + 0.536 * a + 0.843 * b, C.y, C.z + 0.843 * a - 0.536 * b);
  };
  const bez = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    u: number,
    out: THREE.Vector3,
  ) =>
    out
      .set(0, 0, 0)
      .addScaledVector(a, (1 - u) * (1 - u))
      .addScaledVector(b, 2 * (1 - u) * u)
      .addScaledVector(c, u * u);

  function spawnShark() {
    if (shark) scene.remove(shark.group);
    if (chest) scene.remove(chest.group);
    chest = null;
    chestFly = null;
    shark = new Shark({ pet: 0, chest: true });
    shark.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
    scene.add(shark.group);
    Object.assign(S, { mode: 'patrol', anger: 0, s: 0, typed: 0 });
    patrol(0, shark.group.position);
  }
  spawnShark();

  function wrong() {
    S.anger = Math.min(3, S.anger + 1);
    shark.setTension(0);
    const p0 = shark.group.position.clone();
    const p1 = new THREE.Vector3(1.6, -0.28, 2.9);
    const sNext = S.s + 1.4;
    const p2 = patrol(sNext);
    const ctrl = p1.clone().multiplyScalar(2).sub(p0.clone().add(p2).multiplyScalar(0.5));
    S.charge = { p0, ctrl, p2, t: 0, dur: ctx.reduceMotion() ? 0.01 : 2.4, sNext };
    S.mode = 'charge';
  }

  function unlock() {
    if (S.mode === 'unlock') return;
    S.mode = 'unlock';
    S.t0 = 0;
    shark.breakChains(scene);
    shark.twitch = 1;
    chest = shark.detachChest(scene);
    if (!chest) return;
    const from = chest.group.position.clone();
    const land = new THREE.Vector3(0.87, sandH(0.87, 5.74) + 0.01, 5.74);
    chestFly = {
      from,
      land,
      ctrl: from
        .clone()
        .lerp(land, 0.5)
        .add(new THREE.Vector3(0, 2.6, 0)),
      q0: chest.group.quaternion.clone(),
      q1: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.7, 0)),
      landed: false,
    };
  }

  const tmp = new THREE.Vector3(),
    tmp2 = new THREE.Vector3(),
    spot = new THREE.Vector3(2.1, -0.1, 3.0);
  let camShake = 0;
  let dive: {
    t: number;
    from: THREE.Vector3;
    look: THREE.Vector3;
    to: THREE.Vector3;
    aim: THREE.Vector3;
  } | null = null;

  function turnTo(dir: THREE.Vector3, dt: number, rate = 3) {
    const g = shark.group;
    const d0 = Math.atan2(-dir.z, dir.x) - g.rotation.y;
    const d = Math.atan2(Math.sin(d0), Math.cos(d0));
    g.rotation.y += d * Math.min(1, dt * rate);
    g.rotation.x = lerp(g.rotation.x, clamp(-d * 0.6, -0.35, 0.35), Math.min(1, dt * 3));
  }

  function update(dt: number, t: number) {
    skyU.uTime.value = t;
    waterU.uTime.value = t;
    const g = shark.group;
    if (S.mode === 'patrol') {
      S.s += SPEED[S.anger]! * dt;
      patrol(S.s, tmp);
      g.position.lerp(tmp, Math.min(1, dt * 4));
      g.position.y = C.y + Math.sin(t * 0.8) * 0.04;
      patrol(S.s + 0.12, tmp2);
      turnTo(tmp2.sub(g.position), dt);
      const jaw = S.anger === 3 ? 0.22 + 0.1 * Math.sin(t * 2) : 0;
      shark.mouthOpen = lerp(shark.mouthOpen, jaw, Math.min(1, dt * 3));
      // with nobody typing he grumbles now and then
      if (t - S.said > S.idleSay && ctx.idleFor() > 6 && !S.typed) {
        S.said = t;
        ctx.say(IDLE[Math.floor(Math.random() * IDLE.length)]!);
        S.idleSay = rand(11, 17);
      }
    } else if (S.mode === 'charge' && S.charge) {
      const c = S.charge;
      c.t += dt / c.dur;
      const u = easeInOut(clamp(c.t, 0, 1));
      bez(c.p0, c.ctrl, c.p2, u, g.position);
      g.position.y += Math.sin(u * Math.PI) * 0.22;
      bez(c.p0, c.ctrl, c.p2, Math.min(1, u + 0.02), tmp);
      turnTo(tmp.sub(g.position), dt, 6);
      shark.mouthOpen = Math.pow(Math.sin(u * Math.PI), 1.4);
      camShake = Math.max(camShake, Math.pow(Math.sin(u * Math.PI), 6) * 0.6);
      if (c.t >= 1) {
        S.s = c.sNext;
        S.mode = 'patrol';
      }
    } else if (S.mode === 'unlock') {
      // fast enough to finish while the app waits: chains burst, the chest lands and opens,
      // he shrinks into the pet and the camera dives in after him
      S.t0 += dt;
      const k = S.t0;
      if (chest && chestFly) {
        const u = clamp(k / 1.0, 0, 1);
        bez(
          chestFly.from,
          chestFly.ctrl,
          chestFly.land,
          easeOut(u) * 0.3 + u * 0.7,
          chest.group.position,
        );
        chest.group.quaternion.slerpQuaternions(chestFly.q0, chestFly.q1, u);
        chest.group.rotateZ(Math.sin(u * Math.PI) * 0.6);
        if (u >= 1 && !chestFly.landed) {
          chestFly.landed = true;
          camShake = 0.35;
        }
        chest.open(easeOut(clamp((k - 1.0) / 0.6, 0, 1)));
      }
      const m = easeInOut(clamp((k - 0.2) / 1.1, 0, 1));
      if (Math.abs(m - shark.petK) > 1e-4) shark.setPet(m);
      shark.mouthOpen = Math.max(0, shark.mouthOpen - dt * 3);
      g.position.lerp(spot, Math.min(1, dt * 1.6));
      g.position.y = lerp(g.position.y, -0.1 + Math.sin(t * 2) * 0.05, Math.min(1, dt * 2));
      turnTo(tmp.set(-1, 0, 0.9), dt, 2);
      if (k > 1.5 && !dive)
        dive = {
          t: 0,
          from: camera.position.clone(),
          look: camLook.clone(),
          // end just above the surface beside him, looking down into deeper water (never into the sand)
          to: g.position.clone().add(new THREE.Vector3(-1.0, 0.35, 1.6)),
          aim: g.position.clone().add(new THREE.Vector3(1.3, -1.2, -0.8)),
        };
    }

    shark.anger = S.mode === 'unlock' ? 0 : S.anger;
    shark.swimFreq = S.mode === 'unlock' ? lerp(FREQ[0]!, 1.9, shark.petK) : FREQ[S.anger]!;
    shark.swimAmp = S.mode === 'charge' ? 0.26 : AMP[S.anger]!;
    shark.update(dt);

    camShake = Math.max(0, camShake - dt * 1.6);
    if (dive) {
      dive.t = Math.min(1, dive.t + dt / 1.1);
      const u = easeInOut(dive.t);
      camera.position.lerpVectors(dive.from, dive.to, u);
      camera.lookAt(tmp2.copy(dive.look).lerp(dive.aim, u));
    } else {
      camera.position.set(
        camBase.x + ctx.pointer.x * 0.25 + (Math.random() - 0.5) * camShake * 0.12,
        camBase.y +
          ctx.pointer.y * 0.12 +
          Math.sin(t * 0.4) * 0.03 +
          (Math.random() - 0.5) * camShake * 0.1,
        camBase.z,
      );
      camera.lookAt(camLook);
    }
    torchLight.intensity = 5 + Math.sin(t * 13) * 0.5 + Math.sin(t * 7.3) * 0.4;
    flame.scale.set(1 + Math.sin(t * 11) * 0.08, 1 + Math.sin(t * 9) * 0.15, 1);
  }

  return {
    scene,
    camera,
    update,
    bubble(out) {
      shark.headWorld(out).project(camera);
      return !dive;
    },
    mood(m: MoodState) {
      if (S.mode === 'unlock') return;
      if (m.typed !== S.typed) {
        const grew = m.typed > S.typed;
        S.typed = m.typed;
        shark.setTension(Math.min(1, m.typed / 12));
        if (grew) shark.pulseChain();
      }
      if (m.flash !== S.flash) {
        if (m.flash === 'no') wrong();
        if (m.flash === 'happy') unlock();
        S.flash = m.flash;
      }
    },
    enter() {
      // coming back from the house (locked again): a fresh guard with his chest
      if (S.mode === 'unlock' || dive) {
        dive = null;
        spawnShark();
      }
    },
  };
}
