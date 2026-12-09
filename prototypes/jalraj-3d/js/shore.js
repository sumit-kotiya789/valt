// Kinara: the lock screen. Dusk beach, half sand half sea. Jalraj patrols with the chest chained to his back.
import * as THREE from 'three';
import { Shark, PET_SCALE } from './shark.js';
import {
  clamp, lerp, smooth, easeInOut, easeOut, fbm2, noise2, vcolor, canvasTexture, stoneFill, woodFill, carve,
  roundRect, rockGeometry, rockMaterial, reduceMotion, rand,
} from './common.js';

const SAND_GLSL = 'float sandBase(vec2 p){ return 0.3 * (-0.55 * p.x + 0.35 * p.y) - 0.4; }';
const sandBase = (x, z) => 0.3 * (-0.55 * x + 0.35 * z) - 0.4;
export function sandH(x, z) {
  const b = sandBase(x, z);
  return b + 0.06 * (fbm2(x * 0.35, z * 0.35, 3) - 0.5) + 0.55 * fbm2(x * 0.07 + 3, z * 0.07, 3) * smooth(0.6, 5, b);
}

const LINES = {
  idle: ['Peti ke paas mat aana.', 'Main dekh raha hoon...', 'Is kinare pe meri chalti hai.', 'Kaun hai be? Naam bata.'],
  focus: ['Haan, likh. Main gin raha hoon.', 'Patthar pe likh, dhire se.'],
  typing: ['Ek-ek akshar gin raha hoon.', 'Zanjeer aur kas rahi hai... soch le.', 'Ungliyan kaanp kyun rahi hain?', 'Dhire likh. Main padh nahi raha. Sach mein.'],
  long: 'Itna lamba? Kuch chhupa raha hai kya?',
  wrong: [
    [],
    ['Galat. Ye chaabi kisi aur peti ki hai.', 'Naa. Dobara soch.'],
    ['Phir galat? Daant dikhaun?', 'Ek aur galti, aur main kinare pe aa jaunga.'],
    ['Bas! Ab koi baat nahi. Saans le, phir likh.', 'Teesri baar? Paani garam ho raha hai.'],
  ],
  right: 'Arre Malik! Maaf karna, pehchana nahi. Aaiye, ghar chalein.',
};
const SPEED = [0.26, 0.36, 0.5, 0.68];
const FREQ = [0.75, 0.95, 1.25, 1.6];
const AMP = [0.13, 0.15, 0.18, 0.22];

export function createShore(ctx) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 700);
  const camBase = new THREE.Vector3(-1.7, 2.55, 8.8);
  const camLook = new THREE.Vector3(1.55, 0.26, 1.49);
  camera.position.copy(camBase);
  camera.lookAt(camLook);

  const HORIZON = new THREE.Color('#d9926d'), FOG = new THREE.Color('#4b6386');
  scene.fog = new THREE.Fog(FOG, 30, 150);
  const moonDir = new THREE.Vector3(0.5, 0.26, -1).normalize();

  // ---------- sky ----------
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(500, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uMoon: { value: moonDir }, uTime: { value: 0 } },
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
  );
  scene.add(sky);

  // ---------- light ----------
  scene.add(new THREE.HemisphereLight('#8aa6cc', '#4a3d2c', 1.45));
  const moon = new THREE.DirectionalLight('#d6e4ff', 1.9);
  moon.position.copy(moonDir).multiplyScalar(30).add(new THREE.Vector3(0, 10, 0));
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  Object.assign(moon.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 80 });
  moon.shadow.bias = -0.0006;
  scene.add(moon);
  const warmFill = new THREE.DirectionalLight('#ffb88a', 0.7);
  warmFill.position.set(-25, 6, 10);
  scene.add(warmFill);

  // ---------- sand ----------
  const sandGeo = new THREE.PlaneGeometry(140, 140, 160, 160);
  sandGeo.rotateX(-Math.PI / 2);
  {
    const p = sandGeo.attributes.position;
    const cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = Math.max(-7, sandH(x, z));
      p.setY(i, y);
      const n = 0.93 + fbm2(x * 1.3, z * 1.3, 2) * 0.12;
      let c;
      if (y < -0.03) c = [0.36, 0.4, 0.37].map((v, k) => lerp([0.55, 0.5, 0.4][k], v, smooth(-0.03, -1.2, y)));
      else if (y < 0.28) c = [0.62, 0.53, 0.39];
      else c = [0.8, 0.72, 0.56];
      const cc = vcolor(c[0] * n, c[1] * n, c[2] * n);
      cols[i * 3] = cc.r;
      cols[i * 3 + 1] = cc.g;
      cols[i * 3 + 2] = cc.b;
    }
    sandGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    sandGeo.computeVertexNormals();
  }
  const sand = new THREE.Mesh(sandGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 }));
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

  // ---------- rocks, shells ----------
  const rockMat = rockMaterial('#6f7573');
  const rocks = [
    [-4.6, 2.2, 0.9, 1], [-5.6, 1.4, 0.55, 2], [6.2, 3.4, 0.8, 5],
    [7.4, 2.2, 0.5, 6], [-3.4, 7.3, 0.36, 7], [-6.8, 6.0, 0.7, 8], [9.5, -6, 1.4, 9],
  ];
  for (const [x, z, r, s] of rocks) {
    const m = new THREE.Mesh(rockGeometry(r, s), rockMat);
    m.position.set(x, sandH(x, z) + r * 0.25, z);
    m.scale.y = 0.75;
    m.rotation.y = s;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }
  const shellMat = new THREE.MeshStandardMaterial({ color: '#e9d7c3', roughness: 0.6 });
  for (let i = 0; i < 9; i++) {
    const x = rand(-5, 0), z = rand(4, 8);
    if (sandH(x, z) < 0.05) continue;
    const sh = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), shellMat);
    sh.scale.set(1, 0.45, 0.85);
    sh.position.set(x, sandH(x, z) + 0.005, z);
    sh.rotation.y = rand(0, 6);
    scene.add(sh);
  }

  // ---------- warning sign ----------
  {
    const sx = -0.86, sz = 0.84, sy = sandH(sx, sz);
    const woodMat = new THREE.MeshStandardMaterial({ color: '#5a3d24', roughness: 0.9 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.7, 8), woodMat);
    post.position.set(sx, sy + 0.8, sz);
    post.castShadow = true;
    scene.add(post);
    const face = canvasTexture(768, 256, (g, w, h) => {
      woodFill(g, w, h, '#6c4a2b');
      carve(g, 'JALRAJ KI SEEMA', w / 2, h * 0.4, 78, { color: 'rgba(240,226,196,0.92)', lip: 'rgba(0,0,0,0.35)' });
      carve(g, 'bina password, paani mat chhoona', w / 2, h * 0.75, 40, {
        family: 'Nunito, sans-serif',
        weight: 700,
        color: 'rgba(240,226,196,0.85)',
        lip: 'rgba(0,0,0,0.3)',
      });
    }).tex;
    const plankMat = [woodMat, woodMat, woodMat, woodMat, new THREE.MeshStandardMaterial({ map: face, roughness: 0.85, emissive: '#ffffff', emissiveMap: face, emissiveIntensity: 0.22 }), woodMat];
    const plank = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 0.06), plankMat);
    plank.position.set(sx, sy + 1.55, sz + 0.07);
    plank.lookAt(camBase.x, plank.position.y, camBase.z);
    plank.rotateZ(0.05);
    plank.castShadow = true;
    scene.add(plank);
  }

  // ---------- the stone tablet (password is "carved" here; a real input sits over it) ----------
  const TW = 1.9, TH = 1.25;
  const tablet = new THREE.Group();
  {
    const shape = new THREE.Shape();
    const r = 0.14, w = TW, h = TH;
    shape.moveTo(-w / 2 + r, -h / 2);
    shape.lineTo(w / 2 - r, -h / 2);
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    shape.lineTo(w / 2, h / 2 - r);
    shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    shape.lineTo(-w / 2 + r, h / 2);
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    shape.lineTo(-w / 2, -h / 2 + r);
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    const slab = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 3 }),
      new THREE.MeshStandardMaterial({ color: '#7a807c', roughness: 0.92 }),
    );
    slab.castShadow = slab.receiveShadow = true;
    tablet.add(slab);
  }
  let focused = false, wrongFlash = 0, opened = false;
  const face = canvasTexture(1024, 672, () => {});
  const faceMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(TW - 0.04, TH - 0.04),
    new THREE.MeshStandardMaterial({ map: face.tex, roughness: 0.9, emissive: '#ffffff', emissiveIntensity: 0.4, emissiveMap: face.tex }),
  );
  faceMesh.position.z = 0.215;
  tablet.add(faceMesh);
  const tx = -0.95, tz = 5.28;
  tablet.position.set(tx, sandH(tx, tz) + TH / 2 - 0.08, tz);
  tablet.lookAt(camBase.x, tablet.position.y + 0.6, camBase.z);
  tablet.rotateX(-0.12);
  scene.add(tablet);

  // a torch beside the tablet, so the carving can be read at dusk
  const torchLight = new THREE.PointLight('#ffa65c', 5, 6, 1.6);
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.07, 0.26, 12),
    new THREE.MeshBasicMaterial({ color: '#ffc46b', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  {
    const x = 0.15, z = 5.7, y = sandH(x, z);
    const wood = new THREE.MeshStandardMaterial({ color: '#4a311c', roughness: 0.9 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.5, 8), wood);
    post.position.set(x, y + 0.72, z);
    post.castShadow = true;
    scene.add(post);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.06, 0.16, 12, 1, true), new THREE.MeshStandardMaterial({ color: '#3b3632', metalness: 0.6, roughness: 0.5, side: THREE.DoubleSide }));
    bowl.position.set(x, y + 1.5, z);
    scene.add(bowl);
    flame.position.set(x, y + 1.68, z);
    scene.add(flame);
    torchLight.position.set(x, y + 1.75, z);
    scene.add(torchLight);
  }

  function drawTablet(len, caretOn) {
    face.redraw((g, w, h) => {
      stoneFill(g, w, h, '#55605c');
      carve(g, 'One Piece.vault', w / 2, 92, 66, { weight: 700, color: '#f6ebcd', lip: 'rgba(0,0,0,0.6)' });
      carve(g, 'Jalraj ko password batao', w / 2, 168, 38, { family: 'Nunito, sans-serif', weight: 700, color: '#bfe9e4', lip: 'rgba(0,0,0,0.6)' });
      // recessed slot
      roundRect(g, 90, 230, w - 180, 150, 26);
      g.fillStyle = wrongFlash > 0 ? `rgba(150,36,28,${0.5 + 0.4 * wrongFlash})` : 'rgba(10,14,16,0.72)';
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.lineWidth = 3;
      g.stroke();
      const n = Math.min(len, 16);
      const gap = 46, x0 = w / 2 - ((n - 1) * gap) / 2;
      for (let i = 0; i < n; i++) {
        g.beginPath();
        g.arc(x0 + i * gap, 305, 13, 0, Math.PI * 2);
        g.fillStyle = '#d6fbff';
        g.fill();
      }
      if (len > 16) carve(g, `+${len - 16}`, w - 140, 305, 34, { family: 'Nunito, sans-serif', color: '#d6fbff', lip: 'rgba(0,0,0,0.6)' });
      if (caretOn && !opened) {
        const cx = n ? x0 + (n - 1) * gap + 30 : w / 2;
        g.fillStyle = 'rgba(210,240,244,0.9)';
        g.fillRect(cx, 280, 5, 52);
      }
      if (!len && !focused && !opened)
        carve(g, 'yahan chhuo aur likho', w / 2, 305, 36, { family: 'Nunito, sans-serif', weight: 600, color: 'rgba(225,240,240,0.85)', lip: 'rgba(0,0,0,0.5)' });
      if (opened) carve(g, 'Khul gaya', w / 2, 305, 56, { color: 'rgba(255,214,120,0.95)', lip: 'rgba(0,0,0,0.4)' });
      carve(g, 'Enter dabao: peti kholo', w / 2, 470, 40, { family: 'Nunito, sans-serif', weight: 700, color: '#f6ebcd', lip: 'rgba(0,0,0,0.6)' });
      carve(g, 'demo password: jalraj', w / 2, 560, 30, { family: 'Nunito, sans-serif', weight: 700, color: '#bfe9e4', lip: 'rgba(0,0,0,0.6)' });
    });
  }

  // ---------- Jalraj ----------
  let shark, chest = null, chestFly = null;
  const S = { mode: 'patrol', s: 0, anger: 0, pw: '', said: 0, lastType: 0, idleSay: 6, t0: 0, charge: null };
  // patrol: an ellipse along the shoreline, in water 0.65 to 1 deep, so his back and the chest break the surface
  const C = new THREE.Vector3(3.6, -0.28, 1.6), RA = 2.2, RB = 0.9;
  const TA = [0.536, 0.843], NO = [0.843, -0.536];
  const patrol = (s, out = new THREE.Vector3()) => {
    const a = RA * Math.cos(s), b = RB * Math.sin(s);
    return out.set(C.x + TA[0] * a + NO[0] * b, C.y, C.z + TA[1] * a + NO[1] * b);
  };
  const bez = (a, b, c, u, out) => out.set(0, 0, 0).addScaledVector(a, (1 - u) * (1 - u)).addScaledVector(b, 2 * (1 - u) * u).addScaledVector(c, u * u);

  function spawnShark() {
    if (shark) scene.remove(shark.group);
    shark = new Shark({ pet: 0, chest: true });
    scene.add(shark.group);
    shark.group.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    S.mode = 'patrol';
    S.anger = 0;
    S.s = 0;
    patrol(0, shark.group.position);
  }
  spawnShark();

  function say(text, force = false) {
    const now = performance.now() / 1000;
    if (!force && now - S.said < 4) return;
    S.said = now;
    ctx.ui.say(text);
  }
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  // ---------- input wiring ----------
  const input = ctx.ui.pw;
  input.addEventListener('focus', () => {
    focused = true;
    say(pick(LINES.focus));
  });
  input.addEventListener('blur', () => (focused = false));
  input.addEventListener('input', () => {
    if (S.mode !== 'patrol') return;
    const grew = input.value.length > S.pw.length;
    S.pw = input.value;
    S.lastType = performance.now() / 1000;
    shark.setTension(Math.min(1, S.pw.length / 12));
    if (grew) {
      shark.pulseChain();
      say(S.pw.length === 14 ? LINES.long : pick(LINES.typing));
    }
  });
  ctx.ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ctx.isActive('shore') || S.mode !== 'patrol') return;
    if (input.value.trim().toLowerCase() === 'jalraj') unlock();
    else wrong();
  });

  function wrong() {
    S.anger = Math.min(3, S.anger + 1);
    input.value = '';
    S.pw = '';
    shark.setTension(0);
    wrongFlash = 1;
    say(pick(LINES.wrong[S.anger]), true);
    const p0 = shark.group.position.clone();
    const p1 = new THREE.Vector3(1.6, -0.28, 2.9);
    const sNext = S.s + 1.4;
    const p2 = patrol(sNext);
    const ctrl = p1.clone().multiplyScalar(2).sub(p0.clone().add(p2).multiplyScalar(0.5));
    S.charge = { p0, ctrl, p2, t: 0, dur: reduceMotion ? 0.01 : 2.4, sNext };
    S.mode = 'charge';
  }

  function unlock() {
    S.mode = 'unlock';
    S.t0 = 0;
    opened = true;
    input.blur();
    input.value = '';
    shark.breakChains(scene);
    shark.twitch = 1;
    chest = shark.detachChest(scene);
    const from = chest.group.position.clone();
    const land = new THREE.Vector3(0.87, sandH(0.87, 5.74) + 0.01, 5.74);
    chestFly = {
      from,
      land,
      ctrl: from.clone().lerp(land, 0.5).add(new THREE.Vector3(0, 2.6, 0)),
      q0: chest.group.quaternion.clone(),
      q1: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.7, 0)),
    };
    say(LINES.right, true);
    ctx.setLockedUi(false);
  }

  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), prev = new THREE.Vector3();
  let camShake = 0, dive = null;

  function turnTo(dir, dt, rate = 3) {
    const want = Math.atan2(-dir.z, dir.x);
    let d = want - shark.group.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    shark.group.rotation.y += d * Math.min(1, dt * rate);
    shark.group.rotation.x = lerp(shark.group.rotation.x, clamp(-d * 0.6, -0.35, 0.35), Math.min(1, dt * 3));
  }

  function update(dt, t) {
    sky.material.uniforms.uTime.value = t;
    waterU.uTime.value = t;
    const g = shark.group;
    prev.copy(g.position);

    if (S.mode === 'patrol') {
      S.s += SPEED[S.anger] * dt;
      patrol(S.s, tmp);
      g.position.lerp(tmp, Math.min(1, dt * 4));
      g.position.y = C.y + Math.sin(t * 0.8) * 0.04;
      patrol(S.s + 0.12, tmp2);
      turnTo(tmp2.sub(g.position), dt);
      const jaw = S.anger === 3 ? 0.22 + 0.1 * Math.sin(t * 2) : 0;
      shark.mouthOpen = lerp(shark.mouthOpen, jaw, Math.min(1, dt * 3));
      if (t - S.said > S.idleSay && performance.now() / 1000 - S.lastType > 6) {
        say(pick(LINES.idle), true);
        S.idleSay = rand(11, 17);
      }
    } else if (S.mode === 'charge') {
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
      S.t0 += dt;
      const k = S.t0;
      // chest arcs onto the sand, then opens
      if (chest) {
        const u = clamp(k / 1.3, 0, 1);
        bez(chestFly.from, chestFly.ctrl, chestFly.land, easeOut(u) * 0.3 + u * 0.7, chest.group.position);
        chest.group.quaternion.slerpQuaternions(chestFly.q0, chestFly.q1, u);
        chest.group.rotateZ(Math.sin(u * Math.PI) * 0.6);
        if (u >= 1 && !chestFly.landed) {
          chestFly.landed = true;
          camShake = 0.35;
        }
        chest.open(easeOut(clamp((k - 1.6) / 0.9, 0, 1)));
      }
      // shark shrinks into the pet and comes to the shore
      const m = easeInOut(clamp((k - 0.5) / 1.6, 0, 1));
      if (Math.abs(m - shark.petK) > 1e-4) shark.setPet(m);
      shark.anger = 0;
      shark.mouthOpen = Math.max(0, shark.mouthOpen - dt * 3);
      const spot = new THREE.Vector3(2.1, -0.1, 3.0);
      g.position.lerp(spot, Math.min(1, dt * 1.2));
      g.position.y = lerp(g.position.y, -0.1 + Math.sin(t * 2) * 0.05, Math.min(1, dt * 2));
      turnTo(tmp.set(-1, 0, 0.9), dt, 2);
      if (k > 4.6 && !dive)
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
    shark.swimFreq = S.mode === 'unlock' ? lerp(FREQ[0], 1.9, shark.petK) : FREQ[S.anger];
    shark.swimAmp = S.mode === 'charge' ? 0.26 : AMP[S.anger];
    shark.update(dt);

    // camera
    wrongFlash = Math.max(0, wrongFlash - dt * 1.4);
    camShake = Math.max(0, camShake - dt * 1.6);
    const mx = ctx.pointer.x * 0.25, my = ctx.pointer.y * 0.12;
    if (dive) {
      dive.t += dt / 1.8;
      const u = easeInOut(clamp(dive.t, 0, 1));
      camera.position.lerpVectors(dive.from, dive.to, u);
      camera.lookAt(tmp2.copy(dive.look).lerp(dive.aim, u));
      if (dive.t > 0.72 && !dive.gone) {
        dive.gone = true;
        ctx.go('hall', { fromShore: true });
      }
    } else {
      camera.position.set(
        camBase.x + mx + (Math.random() - 0.5) * camShake * 0.12,
        camBase.y + my + Math.sin(t * 0.4) * 0.03 + (Math.random() - 0.5) * camShake * 0.1,
        camBase.z,
      );
      camera.lookAt(camLook);
    }

    // tablet & overlays
    const blink = focused && Math.floor(t * 2) % 2 === 0;
    const key = `${S.pw.length}|${blink}|${wrongFlash > 0 ? Math.round(wrongFlash * 10) : 0}|${focused}|${opened}`;
    if (key !== S.faceKey) {
      S.faceKey = key;
      drawTablet(S.pw.length, blink);
    }
    faceMesh.material.emissiveIntensity = focused ? 0.55 : 0.4;
    torchLight.intensity = 5 + Math.sin(t * 13) * 0.5 + Math.sin(t * 7.3) * 0.4;
    flame.scale.set(1 + Math.sin(t * 11) * 0.08, 1 + Math.sin(t * 9) * 0.15, 1);
    placeInput();
    shark.headWorld(tmp).project(camera);
    ctx.ui.placeBubble(tmp);
  }

  // keep the invisible input over the tablet face
  const corners = [
    new THREE.Vector3(-TW / 2, -TH / 2, 0.22), new THREE.Vector3(TW / 2, -TH / 2, 0.22),
    new THREE.Vector3(-TW / 2, TH / 2, 0.22), new THREE.Vector3(TW / 2, TH / 2, 0.22),
  ];
  function placeInput() {
    tablet.updateMatrixWorld();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of corners) {
      tmp.copy(c).applyMatrix4(tablet.matrixWorld).project(camera);
      const x = (tmp.x * 0.5 + 0.5) * ctx.size.w, y = (-tmp.y * 0.5 + 0.5) * ctx.size.h;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    Object.assign(input.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
  }

  return {
    scene,
    camera,
    update,
    enter() {
      if (S.mode === 'unlock' || opened) {
        // coming back from the house: lock again
        if (chest) scene.remove(chest.group);
        chest = null;
        dive = null;
        opened = false;
        spawnShark();
        say('Hmm... phir aa gaya? Password bol.', true);
      } else say('Kaun hai be? Peti ke paas mat aana.', true);
      S.pw = '';
      input.value = '';
      S.faceKey = '';
      ctx.setLockedUi(true);
      ctx.setSr([]);
    },
    exit() {
      ctx.ui.hideBubble();
    },
  };
}
