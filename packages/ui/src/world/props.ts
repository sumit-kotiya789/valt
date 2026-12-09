// Small sea-house props: each room's emblem, and the keys of the key cave. Ported from prototypes/jalraj-3d.
import * as THREE from 'three';
import { rockGeometry, rockMaterial } from './common.ts';

export const METALS = {
  brass: { color: '#c39a45', metalness: 0.7, roughness: 0.34 },
  gold: { color: '#e0b955', metalness: 0.7, roughness: 0.28 },
  copper: { color: '#c47446', metalness: 0.7, roughness: 0.36 },
  iron: { color: '#a3abb2', metalness: 0.6, roughness: 0.42 },
};
export type Metal = keyof typeof METALS;
const metal = (name: Metal) => new THREE.MeshStandardMaterial({ ...METALS[name] });
const woodMat = (c = '#6a4529') => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 });
const glassMat = (c = '#8fd3c4') =>
  new THREE.MeshPhysicalMaterial({
    color: c,
    roughness: 0.06,
    transparent: true,
    opacity: 0.42,
    clearcoat: 1,
    depthWrite: false,
  });
const lathe = (prof: [number, number][], segs: number) =>
  new THREE.LatheGeometry(
    prof.map(([x, y]) => new THREE.Vector2(x, y)),
    segs,
  );

/** A key hanging from the top of its bow (the origin); `userData.mat` is its metal, to make it glow. */
export function makeKey(metalName: Metal = 'brass') {
  const m = metal(metalName);
  const g = new THREE.Group();
  const bow = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.028, 12, 32), m);
  bow.position.y = -0.12;
  g.add(bow);
  const inner = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 8, 20), m);
  inner.position.y = -0.12;
  g.add(inner);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.6, 12), m);
  shaft.position.y = -0.54;
  g.add(shaft);
  for (const y of [-0.27, -0.33]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.01, 8, 16), m);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    g.add(ring);
  }
  const bit1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.026), m);
  bit1.position.set(0.06, -0.76, 0);
  g.add(bit1);
  const bit2 = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.04, 0.026), m);
  bit2.position.set(0.045, -0.68, 0);
  g.add(bit2);
  g.userData.mat = m;
  return g;
}

function wheel() {
  const g = new THREE.Group(),
    m = woodMat('#7a5230'),
    br = metal('brass');
  g.add(new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.032, 10, 36), m));
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.08, 16), br);
  hub.rotation.x = Math.PI / 2;
  g.add(hub);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.52, 8), m);
    sp.position.set(Math.cos(a) * 0.26, Math.sin(a) * 0.26, 0);
    sp.rotation.z = a - Math.PI / 2;
    g.add(sp);
    const h = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), m);
    h.position.set(Math.cos(a) * 0.52, Math.sin(a) * 0.52, 0);
    g.add(h);
  }
  return g;
}
function bottle() {
  const g = new THREE.Group();
  const glass = new THREE.Mesh(
    lathe(
      [
        [0, 0],
        [0.13, 0],
        [0.15, 0.04],
        [0.15, 0.3],
        [0.12, 0.38],
        [0.05, 0.44],
        [0.045, 0.56],
        [0.05, 0.58],
        [0, 0.58],
      ],
      28,
    ),
    glassMat('#7cc4b2'),
  );
  glass.renderOrder = 3;
  g.add(glass);
  const cork = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.036, 0.08, 12),
    woodMat('#a07850'),
  );
  cork.position.y = 0.6;
  g.add(cork);
  const scroll = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 0.24, 14),
    new THREE.MeshStandardMaterial({ color: '#e7d6ae', roughness: 0.9 }),
  );
  scroll.position.y = 0.17;
  scroll.rotation.z = 0.3;
  g.add(scroll);
  g.position.y = -0.25;
  return g;
}
function crate() {
  const g = new THREE.Group(),
    m = woodMat('#7b5736'),
    d = woodMat('#4d3320');
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.42, 0.42), m));
  for (const y of [-0.19, 0.19])
    for (const z of [-0.2, 0.2]) {
      const e = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.05), d);
      e.position.set(0, y, z);
      g.add(e);
    }
  const x = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.02), d);
  x.rotation.z = 0.68;
  x.position.z = 0.215;
  g.add(x);
  return g;
}
function periscope() {
  const g = new THREE.Group(),
    m = metal('iron');
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.7, 16), m));
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.14), m);
  head.position.set(0.05, 0.38, 0);
  g.add(head);
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.05, 20),
    new THREE.MeshStandardMaterial({
      color: '#1a3b2a',
      emissive: '#7ce38b',
      emissiveIntensity: 1.2,
    }),
  );
  lens.position.set(0.152, 0.38, 0);
  lens.rotation.y = Math.PI / 2;
  g.add(lens);
  const br = metal('brass');
  for (const y of [-0.2, 0.1]) {
    const r = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.012, 8, 20), br);
    r.rotation.x = Math.PI / 2;
    r.position.y = y;
    g.add(r);
  }
  return g;
}
function clam() {
  const g = new THREE.Group();
  const m = new THREE.MeshPhysicalMaterial({
    color: '#b8a2ff',
    roughness: 0.4,
    clearcoat: 0.6,
    side: THREE.DoubleSide,
  });
  const half = new THREE.SphereGeometry(0.32, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const bottom = new THREE.Mesh(half, m);
  bottom.scale.set(1, 0.42, 0.9);
  bottom.rotation.x = Math.PI;
  g.add(bottom);
  const top = new THREE.Mesh(half, m);
  top.scale.set(1, 0.42, 0.9);
  top.position.z = 0.27;
  const hinge = new THREE.Group();
  hinge.position.z = -0.27;
  hinge.add(top);
  hinge.rotation.x = -0.65;
  g.add(hinge);
  const pearl = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 24, 16),
    new THREE.MeshPhysicalMaterial({
      color: '#f6efe6',
      roughness: 0.15,
      clearcoat: 1,
      sheen: 1,
      sheenColor: '#ffd9f0',
    }),
  );
  pearl.position.set(0, 0.04, 0.02);
  g.add(pearl);
  return g;
}
function pearlShell() {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(
    new THREE.ConeGeometry(0.36, 0.14, 14, 1, true),
    new THREE.MeshPhysicalMaterial({
      color: '#f0d9b5',
      roughness: 0.5,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
  );
  shell.rotation.x = Math.PI;
  shell.position.y = -0.05;
  g.add(shell);
  const pearl = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 32, 20),
    new THREE.MeshPhysicalMaterial({
      color: '#fbf6ee',
      roughness: 0.12,
      clearcoat: 1,
      sheen: 1,
      sheenColor: '#ffe3f4',
      emissive: '#3a3020',
      emissiveIntensity: 0.3,
    }),
  );
  pearl.position.y = 0.1;
  g.add(pearl);
  return g;
}
function hourglass() {
  const g = new THREE.Group(),
    w = woodMat('#5d3d22');
  for (const y of [-0.34, 0.34]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 20), w);
    cap.position.y = y;
    g.add(cap);
  }
  for (const a of [0, 2.1, 4.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.68, 8), w);
    post.position.set(Math.cos(a) * 0.19, 0, Math.sin(a) * 0.19);
    g.add(post);
  }
  const glass = new THREE.Mesh(
    lathe(
      [
        [0.001, -0.32],
        [0.15, -0.3],
        [0.16, -0.18],
        [0.03, -0.02],
        [0.03, 0.02],
        [0.16, 0.18],
        [0.15, 0.3],
        [0.001, 0.32],
      ],
      24,
    ),
    glassMat('#f6d2dc'),
  );
  glass.renderOrder = 3;
  g.add(glass);
  const sandMat = new THREE.MeshStandardMaterial({
    color: '#e7c38d',
    roughness: 0.9,
    emissive: '#ff9db0',
    emissiveIntensity: 0.12,
  });
  const top = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.12, 16), sandMat);
  top.rotation.x = Math.PI;
  top.position.y = 0.09;
  g.add(top);
  const bot = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.1, 16), sandMat);
  bot.position.y = -0.26;
  g.add(bot);
  return g;
}
function lava() {
  const g = new THREE.Group();
  const rock = new THREE.Mesh(
    rockGeometry(0.3, 4, 0.5, 20),
    new THREE.MeshStandardMaterial({ color: '#2a2422', roughness: 0.95 }),
  );
  rock.scale.y = 0.7;
  g.add(rock);
  const core = new THREE.Mesh(
    rockGeometry(0.27, 9, 0.6, 20),
    new THREE.MeshStandardMaterial({
      color: '#ff5a1f',
      emissive: '#ff5a1f',
      emissiveIntensity: 2.2,
    }),
  );
  core.scale.set(1.04, 0.68, 1.04);
  g.add(core);
  g.userData.core = core;
  return g;
}

export type Emblem =
  'key' | 'wheel' | 'bottle' | 'crate' | 'periscope' | 'clam' | 'pearl' | 'hourglass' | 'lava';
export function makeEmblem(kind: Emblem): THREE.Group {
  switch (kind) {
    case 'key': {
      const k = makeKey('gold');
      k.position.y = 0.45;
      k.rotation.z = 0.5;
      return k;
    }
    case 'wheel':
      return wheel();
    case 'bottle':
      return bottle();
    case 'crate':
      return crate();
    case 'periscope':
      return periscope();
    case 'clam':
      return clam();
    case 'pearl':
      return pearlShell();
    case 'hourglass':
      return hourglass();
    case 'lava':
      return lava();
  }
}

export function pedestal(seed = 1) {
  const m = new THREE.Mesh(rockGeometry(0.42, seed, 0.25, 18), rockMaterial('#5f6966'));
  m.scale.set(1, 0.55, 1);
  return m;
}
