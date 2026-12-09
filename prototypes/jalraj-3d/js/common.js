// Shared helpers for the Jalraj 3D prototype: noise, text textures, rocks, sea creatures, underwater dressing.
import * as THREE from 'three';

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const rand = (a, b) => a + Math.random() * (b - a);

function hash(n) {
  const s = Math.sin(n) * 43758.5453123;
  return s - Math.floor(s);
}
export function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const a = hash(ix * 127.1 + iy * 311.7);
  const b = hash((ix + 1) * 127.1 + iy * 311.7);
  const c = hash(ix * 127.1 + (iy + 1) * 311.7);
  const d = hash((ix + 1) * 127.1 + (iy + 1) * 311.7);
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
export function fbm2(x, y, oct = 4) {
  let v = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    v += a * noise2(x * f, y * f);
    f *= 2.03;
    a *= 0.5;
  }
  return v / (1 - Math.pow(0.5, oct));
}

export const srgb = (hex) => new THREE.Color(hex);
export function vcolor(r, g, b) {
  return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
}

// ---------- canvas textures ----------
export function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return {
    tex,
    canvas,
    g,
    redraw(fn) {
      fn(g, w, h);
      tex.needsUpdate = true;
    },
  };
}

let stoneTile = null;
function stoneCanvas() {
  if (stoneTile) return stoneTile;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const img = g.createImageData(256, 256);
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const n = fbm2(x * 0.03, y * 0.03, 4) * 0.7 + noise2(x * 0.45, y * 0.45) * 0.3;
      const k = Math.round(150 + (n - 0.5) * 120);
      const i = (y * 256 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = k;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  stoneTile = c;
  return c;
}
// fills with speckled stone tinted by `tint`
export function stoneFill(g, w, h, tint = '#7c8580') {
  g.save();
  g.fillStyle = g.createPattern(stoneCanvas(), 'repeat');
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = tint;
  g.fillRect(0, 0, w, h);
  g.restore();
  const v = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = v;
  g.fillRect(0, 0, w, h);
}
export function woodFill(g, w, h, base = '#6b4a2c') {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 2) {
    const n = fbm2(0.5, y * 0.05, 3);
    g.fillStyle = `rgba(0,0,0,${(n * 0.28).toFixed(3)})`;
    g.fillRect(0, y, w, 2);
  }
  for (let i = 0; i < 14; i++) {
    g.strokeStyle = 'rgba(30,18,8,0.25)';
    g.lineWidth = 1 + Math.random() * 2;
    g.beginPath();
    const y = Math.random() * h;
    g.moveTo(0, y);
    g.bezierCurveTo(w * 0.3, y + rand(-8, 8), w * 0.7, y + rand(-8, 8), w, y + rand(-6, 6));
    g.stroke();
  }
}
// engraved text: light lower lip, dark cut
export function carve(g, text, x, y, size, opt = {}) {
  g.font = `${opt.weight || 700} ${size}px ${opt.family || 'Cinzel, Georgia, serif'}`;
  g.textAlign = opt.align || 'center';
  g.textBaseline = 'middle';
  g.fillStyle = opt.lip || 'rgba(255,255,255,0.22)';
  g.fillText(text, x + 1, y + 2);
  g.fillStyle = opt.color || 'rgba(22,24,26,0.86)';
  g.fillText(text, x, y);
}
export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// ---------- rocks ----------
export function rockGeometry(r, seed = 0, rough = 0.32, segs = 26) {
  const geo = new THREE.SphereGeometry(r, segs, Math.round(segs * 0.7));
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    const d = fbm2(n.x * 1.9 + seed * 3.1 + n.z * 0.7, n.y * 2.2 + n.z * 1.6 - seed, 4);
    v.multiplyScalar(1 + (d - 0.5) * rough * 2.2);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}
export const rockMaterial = (color = '#6c7471') =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 });

// ---------- caustics (own GLSL: animated voronoi edges) ----------
export const CAUSTIC_GLSL = /* glsl */ `
vec2 cHash(vec2 p){ return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453); }
float cEdge(vec2 p, float t){
  vec2 ip = floor(p), fp = fract(p);
  float f1 = 8.0, f2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 h = cHash(ip + o);
    h = 0.5 + 0.45 * sin(t * 0.7 + 6.2831 * h);
    vec2 r = o + h - fp;
    float d = dot(r, r);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
  }
  return 1.0 - smoothstep(0.0, 0.16, sqrt(f2) - sqrt(f1));
}
float caustic(vec2 p, float t){
  p *= 0.55;
  p += 0.3 * vec2(sin(p.y * 1.3 + t * 0.6), cos(p.x * 1.1 - t * 0.5));
  float a = cEdge(p, t);
  float b = cEdge(p * 1.7 + vec2(3.1, 1.7), t * 1.3);
  return pow(a, 2.0) * 0.75 + pow(b, 2.0) * 0.45;
}`;

export function causticMaterial(color, strength = 0.55, extra = {}) {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, ...extra });
  const uTime = { value: 0 };
  mat.userData.uTime = uTime;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec3 vCW;\n${CAUSTIC_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(0.8,1.0,0.95) * caustic(vCW.xz, uTime) * ${strength.toFixed(2)};`,
      );
  };
  return mat;
}

// ---------- underwater dressing ----------
function dotTexture() {
  return canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }).tex;
}

export function makeSnow(count, box, color = '#cdeef4', size = 0.06) {
  const pos = new Float32Array(count * 3);
  const vel = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = rand(box.min.x, box.max.x);
    pos[i * 3 + 1] = rand(box.min.y, box.max.y);
    pos[i * 3 + 2] = rand(box.min.z, box.max.z);
    vel[i] = rand(0.02, 0.09);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size,
    color,
    map: dotTexture(),
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return {
    obj: pts,
    update(dt, t) {
      for (let i = 0; i < count; i++) {
        pos[i * 3 + 1] -= vel[i] * dt;
        pos[i * 3] += Math.sin(t * 0.3 + i) * 0.02 * dt;
        if (pos[i * 3 + 1] < box.min.y) pos[i * 3 + 1] = box.max.y;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

export function makeBubbles(count, area) {
  const geo = new THREE.SphereGeometry(1, 10, 8);
  const mat = new THREE.MeshPhysicalMaterial({
    color: '#dff6ff',
    roughness: 0.05,
    transparent: true,
    opacity: 0.35,
    clearcoat: 1,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const b = [];
  const m = new THREE.Matrix4();
  for (let i = 0; i < count; i++)
    b.push({
      x: rand(area.x0, area.x1),
      y: rand(area.y0, area.y1),
      z: rand(area.z0, area.z1),
      r: rand(0.02, 0.07),
      v: rand(0.4, 0.9),
      ph: rand(0, 6),
    });
  return {
    obj: mesh,
    spawnAt(x, y, z, n = 6) {
      for (let k = 0; k < n; k++) {
        const o = b[Math.floor(Math.random() * count)];
        o.x = x + rand(-0.2, 0.2);
        o.y = y + rand(-0.1, 0.1);
        o.z = z + rand(-0.2, 0.2);
      }
    },
    update(dt, t) {
      for (let i = 0; i < count; i++) {
        const o = b[i];
        o.y += o.v * dt;
        if (o.y > area.y1) {
          o.y = area.y0;
          o.x = rand(area.x0, area.x1);
          o.z = rand(area.z0, area.z1);
        }
        const s = o.r * (1 + Math.sin(t * 3 + o.ph) * 0.12);
        m.makeScale(s, s, s);
        m.setPosition(o.x + Math.sin(t * 1.7 + o.ph) * 0.05, o.y, o.z);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function makeRays(n, spread, color = '#a8ecff', opacity = 0.07) {
  const group = new THREE.Group();
  const uniforms = [];
  for (let i = 0; i < n; i++) {
    const u = {
      uTime: { value: 0 },
      uOp: { value: opacity * rand(0.6, 1.2) },
      uPh: { value: rand(0, 6) },
      uColor: { value: new THREE.Color(color) },
    };
    uniforms.push(u);
    const mat = new THREE.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying float vY; varying vec3 vN; varying vec3 vV;
        void main(){ vY = uv.y; vec4 mv = modelViewMatrix * vec4(position,1.0);
          vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uOp, uPh; uniform vec3 uColor;
        varying float vY; varying vec3 vN; varying vec3 vV;
        void main(){ float edge = pow(abs(dot(vN, vV)), 2.0);
          float a = uOp * edge * smoothstep(0.0, 0.7, vY) * (0.7 + 0.3 * sin(uTime * 0.6 + uPh));
          gl_FragColor = vec4(uColor * a, a); }`,
    });
    const geo = new THREE.CylinderGeometry(rand(0.4, 0.9), rand(2.0, 3.6), 30, 24, 1, true);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(rand(-spread, spread), 12, rand(-spread * 0.8, spread * 0.3));
    mesh.rotation.z = rand(-0.25, 0.25);
    mesh.rotation.x = rand(-0.15, 0.15);
    group.add(mesh);
  }
  return {
    obj: group,
    update(dt, t) {
      for (const u of uniforms) u.uTime.value = t;
    },
  };
}

export function makeKelp(count, placeFn, palette = ['#2f7f5c', '#3d8f63', '#5a8f3a']) {
  const geo = new THREE.PlaneGeometry(0.34, 1, 1, 24);
  geo.translate(0, 0.5, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    pos.setX(i, pos.getX(i) * (1 - y * 0.55) + Math.sin(y * 9) * 0.05);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.7, side: THREE.DoubleSide });
  const uTime = { value: 0 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float ph = instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 0.6;
      #else
        float ph = 0.0;
      #endif
      float sw = sin(uTime * 1.1 + ph + position.y * 2.2) * 0.22 * position.y * position.y;
      transformed.x += sw; transformed.z += sw * 0.6;`,
    );
  };
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const at = placeFn(i);
    p.set(at.x, at.y, at.z);
    q.setFromEuler(new THREE.Euler(0, rand(0, Math.PI), 0));
    const h = rand(1.8, 4.6);
    s.set(rand(0.8, 1.4), h, 1);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    c.set(palette[i % palette.length]).multiplyScalar(rand(0.75, 1.1));
    mesh.setColorAt(i, c);
  }
  return {
    obj: mesh,
    update(dt, t) {
      uTime.value = t;
    },
  };
}

// ---------- tag creatures ----------
export function labelSprite(text, tint = '#f4ead2') {
  const ct = canvasTexture(320, 104, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 6, 10, w - 12, h - 20, 40);
    g.fillStyle = tint;
    g.fill();
    g.strokeStyle = 'rgba(40,30,20,0.55)';
    g.lineWidth = 4;
    g.stroke();
    g.fillStyle = '#2d2416';
    g.font = '700 44px Nunito, system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 2);
  });
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: ct.tex, transparent: true, depthWrite: false }));
  sp.scale.set(0.78, 0.25, 1);
  return sp;
}

function legSet(group, mat, n, spread, len, y, scale = 1) {
  const legGeo = new THREE.CylinderGeometry(0.02 * scale, 0.012 * scale, len, 6);
  legGeo.translate(0, -len / 2, 0);
  const legs = [];
  for (const s of [-1, 1])
    for (let i = 0; i < n; i++) {
      const pivot = new THREE.Group();
      pivot.position.set((-spread / 2 + (i * spread) / Math.max(1, n - 1)) * scale, y, s * 0.16 * scale);
      const leg = new THREE.Mesh(legGeo, mat);
      leg.rotation.x = -s * 1.05;
      leg.castShadow = true;
      pivot.add(leg);
      group.add(pivot);
      legs.push({ pivot, s, i });
    }
  return legs;
}
function stalkEyes(group, x, y, z, h, r) {
  const dark = new THREE.MeshStandardMaterial({ color: '#141312', roughness: 0.3 });
  const stalk = new THREE.MeshStandardMaterial({ color: '#8c5a3c', roughness: 0.6 });
  for (const s of [-1, 1]) {
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, h, 6), stalk);
    st.position.set(x, y + h / 2, s * z);
    group.add(st);
    const e = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), dark);
    e.position.set(x, y + h, s * z);
    group.add(e);
  }
}

export function makeCrab(color = '#c63f32', scale = 1) {
  const g = new THREE.Group();
  const shell = new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 0.4 });
  const under = new THREE.MeshStandardMaterial({ color: '#e7b49a', roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 28, 18), shell);
  body.scale.set(1.0, 0.46, 1.2);
  body.position.y = 0.27;
  body.castShadow = true;
  g.add(body);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 12), under);
  belly.scale.set(0.9, 0.3, 1.05);
  belly.position.y = 0.22;
  g.add(belly);
  const legs = legSet(g, shell, 4, 0.36, 0.36, 0.24, 1.3);
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.025, 0.24, 8), shell);
    arm.position.set(0.3, 0.3, s * 0.18);
    arm.rotation.set(s * 0.5, 0, -1.0);
    g.add(arm);
    const claw = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), shell);
    claw.scale.set(1.35, 0.75, 0.85);
    claw.position.set(0.42, 0.36, s * 0.24);
    claw.rotation.y = s * 0.4;
    claw.castShadow = true;
    g.add(claw);
    const pin = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.12, 8), shell);
    pin.position.set(0.52, 0.42, s * 0.25);
    pin.rotation.z = -1.2;
    g.add(pin);
  }
  stalkEyes(g, 0.22, 0.36, 0.07, 0.1, 0.03);
  g.scale.setScalar(scale);
  return {
    group: g,
    animate(t, walking) {
      for (const l of legs) l.pivot.rotation.z = walking ? Math.sin(t * 14 + l.i * 1.3 + (l.s > 0 ? 0 : Math.PI)) * 0.32 : 0;
      body.position.y = 0.27 + (walking ? Math.abs(Math.sin(t * 14)) * 0.01 : Math.sin(t * 1.5) * 0.004);
    },
  };
}

export function makeHermit(shellColor = '#7c6bd6', scale = 1) {
  const g = new THREE.Group();
  const shellMat = new THREE.MeshPhysicalMaterial({ color: shellColor, roughness: 0.38, clearcoat: 0.5 });
  const pts = [
    [0, 0],
    [0.15, 0.02],
    [0.25, 0.12],
    [0.27, 0.25],
    [0.23, 0.37],
    [0.16, 0.47],
    [0.09, 0.56],
    [0.03, 0.63],
    [0, 0.65],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const shellGeo = new THREE.LatheGeometry(pts, 32);
  const shell = new THREE.Mesh(shellGeo, shellMat);
  shell.castShadow = true;
  const profR = (y) => {
    for (let k = 1; k < pts.length; k++)
      if (y <= pts[k].y) {
        const a = pts[k - 1], b = pts[k];
        return a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
      }
    return 0;
  };
  const ridge = [];
  for (let i = 0; i <= 120; i++) {
    const u = i / 120, y = 0.06 + u * 0.55, a = u * Math.PI * 7;
    const r = profR(y) + 0.006;
    ridge.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
  }
  const ridgeMesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ridge), 240, 0.012, 6, false),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(shellColor).multiplyScalar(0.55), roughness: 0.5 }),
  );
  shell.add(ridgeMesh);
  shell.rotation.z = 1.85;
  shell.position.set(-0.05, 0.27, 0);
  g.add(shell);
  const skin = new THREE.MeshStandardMaterial({ color: '#d9774a', roughness: 0.55 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 12), skin);
  body.scale.set(1.2, 0.8, 1.0);
  body.position.set(0.24, 0.17, 0);
  g.add(body);
  const claw = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), skin);
  claw.scale.set(1.4, 0.8, 0.9);
  claw.position.set(0.37, 0.15, 0.09);
  g.add(claw);
  const legs = legSet(g, skin, 3, 0.2, 0.22, 0.16, 1);
  for (const l of legs) l.pivot.position.x += 0.22;
  stalkEyes(g, 0.32, 0.2, 0.05, 0.12, 0.022);
  g.scale.setScalar(scale);
  return {
    group: g,
    animate(t, walking) {
      for (const l of legs) l.pivot.rotation.z = walking ? Math.sin(t * 12 + l.i * 1.7 + (l.s > 0 ? 0 : Math.PI)) * 0.4 : 0;
      shell.rotation.x = walking ? Math.sin(t * 6) * 0.05 : 0;
    },
  };
}

export function makeSnail(shellColor = '#d98d2f', scale = 1) {
  const g = new THREE.Group();
  const shellMat = new THREE.MeshPhysicalMaterial({ color: shellColor, roughness: 0.35, clearcoat: 0.6 });
  const shellDark = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(shellColor).multiplyScalar(0.7),
    roughness: 0.4,
    clearcoat: 0.6,
  });
  const shell = new THREE.Group();
  for (let i = 0; i < 16; i++) {
    const a = i * 0.62, R = 0.17 * Math.exp(-0.105 * i), r = 0.135 * Math.exp(-0.1 * i);
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), i % 3 === 0 ? shellDark : shellMat);
    s.scale.z = 0.8;
    s.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    s.castShadow = true;
    shell.add(s);
  }
  shell.position.set(-0.04, 0.3, 0);
  g.add(shell);
  const skin = new THREE.MeshPhysicalMaterial({ color: '#b8c49a', roughness: 0.3, clearcoat: 0.8 });
  const foot = new THREE.Mesh(new THREE.SphereGeometry(0.2, 22, 12), skin);
  foot.scale.set(2.2, 0.36, 0.62);
  foot.position.set(0.04, 0.07, 0);
  g.add(foot);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), skin);
  head.scale.set(1.3, 1.1, 0.9);
  head.position.set(0.36, 0.13, 0);
  g.add(head);
  for (const s of [-1, 1]) {
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.2, 6), skin);
    st.position.set(0.42, 0.26, s * 0.04);
    st.rotation.set(s * 0.25, 0, -0.35);
    g.add(st);
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), new THREE.MeshStandardMaterial({ color: '#191714' }));
    e.position.set(0.46, 0.36, s * 0.06);
    g.add(e);
  }
  g.scale.setScalar(scale);
  return {
    group: g,
    animate(t, walking) {
      foot.scale.x = 2.2 + (walking ? Math.sin(t * 5) * 0.08 : 0);
      shell.position.y = 0.3 + (walking ? Math.sin(t * 5) * 0.008 : 0);
    },
  };
}

// walks a creature around random points inside bounds, standing on floorH
export function wanderer(c, bounds, floorH, speed = 0.32) {
  const pos = c.group.position;
  pos.set(rand(bounds.x0, bounds.x1), 0, rand(bounds.z0, bounds.z1));
  let target = new THREE.Vector2(rand(bounds.x0, bounds.x1), rand(bounds.z0, bounds.z1));
  let pause = rand(0, 2), yaw = 0, hop = 0;
  return {
    hop() {
      hop = 1;
    },
    update(dt, t) {
      let walking = false;
      if (pause > 0) pause -= dt;
      else {
        const dx = target.x - pos.x, dz = target.y - pos.z, d = Math.hypot(dx, dz);
        if (d < 0.08) {
          target.set(rand(bounds.x0, bounds.x1), rand(bounds.z0, bounds.z1));
          pause = rand(1, 3.5);
        } else {
          pos.x += (dx / d) * speed * dt;
          pos.z += (dz / d) * speed * dt;
          const want = Math.atan2(-dz, dx);
          let diff = want - yaw;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          yaw += diff * Math.min(1, dt * 4);
          walking = true;
        }
      }
      hop = Math.max(0, hop - dt * 1.8);
      pos.y = floorH(pos.x, pos.z) + Math.sin(hop * Math.PI) * 0.45;
      c.group.rotation.y = yaw;
      c.animate(t, walking);
    },
  };
}
