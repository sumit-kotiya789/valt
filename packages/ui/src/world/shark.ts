// Jalraj: a procedural shark. The body is a swept cross-section rebuilt from a parameter set, so the guard
// (big, sleek) can morph into the pet (small, round) with one number, petK. Ported from prototypes/jalraj-3d.
import * as THREE from 'three';
import { canvasTexture, clamp, lerp, noise2, smooth } from './common.ts';

const NS = 84; // rings along the body
const NR = 30; // vertices per ring
const L = 4.2; // body length before scaling

type RGB = [number, number, number];
interface Shape {
  H: number;
  W: number;
  peak: number;
  tailExp: number;
  noseExp: number;
  pedH: number;
  pedW: number;
  belly: number;
  headFlat: number;
  snoutLift: number;
  eye: number;
  finScale: number;
  back: RGB;
  bellyC: RGB;
}
export const GUARD: Shape = {
  H: 0.6,
  W: 0.5,
  peak: 0.6,
  tailExp: 1.3,
  noseExp: 0.55,
  pedH: 0.15,
  pedW: 0.085,
  belly: 0.8,
  headFlat: 0.22,
  snoutLift: 0.16,
  eye: 0.05,
  finScale: 1.0,
  back: [0.29, 0.36, 0.43],
  bellyC: [0.86, 0.88, 0.88],
};
export const PET: Shape = {
  H: 0.9,
  W: 0.78,
  peak: 0.68,
  tailExp: 1.0,
  noseExp: 0.4,
  pedH: 0.2,
  pedW: 0.13,
  belly: 0.9,
  headFlat: 0.06,
  snoutLift: 0.05,
  eye: 0.115,
  finScale: 0.72,
  back: [0.4, 0.55, 0.67],
  bellyC: [0.94, 0.96, 0.97],
};
export const PET_SCALE = 0.42;

const mixRGB = (a: RGB, b: RGB, k: number): RGB => [
  lerp(a[0], b[0], k),
  lerp(a[1], b[1], k),
  lerp(a[2], b[2], k),
];
function mix(k: number): Shape {
  const n = (key: Exclude<keyof Shape, 'back' | 'bellyC'>) => lerp(GUARD[key], PET[key], k);
  return {
    H: n('H'),
    W: n('W'),
    peak: n('peak'),
    tailExp: n('tailExp'),
    noseExp: n('noseExp'),
    pedH: n('pedH'),
    pedW: n('pedW'),
    belly: n('belly'),
    headFlat: n('headFlat'),
    snoutLift: n('snoutLift'),
    eye: n('eye'),
    finScale: n('finScale'),
    back: mixRGB(GUARD.back, PET.back, k),
    bellyC: mixRGB(GUARD.bellyC, PET.bellyC, k),
  };
}
const vcolor = (r: number, g: number, b: number) =>
  new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

/** The body's cross-section at t (0 = tail, 1 = snout): half-heights above/below, half-width, centre height. */
export function prof(t: number, p: Shape) {
  let eh: number, ew: number;
  if (t < p.peak) {
    const s = Math.pow(Math.sin((t / p.peak) * Math.PI * 0.5), p.tailExp);
    eh = p.pedH + (1 - p.pedH) * s;
    ew = p.pedW + (1 - p.pedW) * s;
  } else {
    const u = (t - p.peak) / (1 - p.peak);
    eh = ew = Math.pow(Math.max(0.0004, Math.cos(u * Math.PI * 0.5)), p.noseExp);
  }
  const close = t < 0.03 ? Math.max(0.2, Math.sqrt(t / 0.03)) : 1;
  const hf = smooth(0.68, 1.0, t);
  const h = p.H * eh * close * (1 - p.headFlat * 0.45 * hf);
  const w = p.W * ew * close * (1 + p.headFlat * hf);
  const yc = p.snoutLift * p.H * smooth(0.7, 1.0, t);
  return { h: Math.max(h, 0.006), hb: Math.max(h * p.belly, 0.005), w: Math.max(w, 0.006), yc };
}

function finGeo(drawShape: (s: THREE.Shape) => void, depth = 0.05) {
  const s = new THREE.Shape();
  drawShape(s);
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 2,
    curveSegments: 14,
  });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}

const FRAMES = {
  tail: 0.012,
  d2: 0.24,
  anal: 0.21,
  pelvic: 0.35,
  dorsal: 0.47,
  chainA: 0.585,
  chest: 0.66,
  pect: 0.665,
  chainB: 0.735,
  gill: 0.745,
  collar: 0.755,
  head: 0.88,
};
type FrameKey = keyof typeof FRAMES;

export type Chest = ReturnType<typeof buildChest>;
interface Debris {
  mesh: THREE.InstancedMesh;
  items: {
    p: THREE.Vector3;
    q: THREE.Quaternion;
    s: THREE.Vector3;
    v: THREE.Vector3;
    av: THREE.Vector3;
  }[];
  t: number;
  scene: THREE.Object3D;
}

export class Shark {
  readonly group = new THREE.Group();
  readonly root = new THREE.Group();
  /** 0 calm .. 1+ angry: reddens the guard's eyes. */
  anger = 0;
  mouthOpen = 0;
  swimAmp = 0.13;
  swimFreq = 0.8;
  twitch = 0;
  petK = 0;
  chest: Chest | null = null;
  private phase = Math.random() * 6;
  private flash = 0;
  private debris: Debris | null = null;
  private p: Shape = GUARD;
  private chestY = 0;
  private readonly base: Float32Array;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly geo = new THREE.BufferGeometry();
  private readonly frames = {} as Record<FrameKey, THREE.Group>;
  private readonly finMat = new THREE.MeshPhysicalMaterial({
    roughness: 0.5,
    clearcoat: 0.3,
    color: '#4a5866',
  });
  private readonly eyeMat = new THREE.MeshPhysicalMaterial({
    color: '#050607',
    roughness: 0.1,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    emissive: '#ff2410',
    emissiveIntensity: 0,
  });
  private readonly fins: Record<
    'dorsal' | 'd2' | 'anal' | 'tail' | 'pectR' | 'pectL' | 'pelvR' | 'pelvL',
    THREE.Mesh
  >;
  private readonly eyes: { m: THREE.Mesh; cl: THREE.Mesh; s: number }[];
  private readonly gills: { g: THREE.Mesh; s: number; k: number }[] = [];
  private mouth!: THREE.Group;
  private mouthInner!: THREE.Mesh;
  private upperTeeth!: THREE.Group;
  private lowerTeeth!: THREE.Group;
  private smile!: THREE.Group;
  private collar!: THREE.Group;
  private chainMat: THREE.MeshStandardMaterial | null = null;
  private linkGeo: THREE.TorusGeometry | null = null;
  private readonly loops: { frame: THREE.Group; mesh: THREE.InstancedMesh }[] = [];

  constructor({ pet = 0, chest = true } = {}) {
    this.group.rotation.order = 'YXZ';
    this.group.add(this.root);

    // ----- body -----
    const n = (NS + 1) * NR;
    this.base = new Float32Array(n * 3);
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const idx: number[] = [];
    for (let i = 0; i < NS; i++)
      for (let j = 0; j < NR; j++) {
        const a = i * NR + j,
          b = i * NR + ((j + 1) % NR),
          c = (i + 1) * NR + j,
          d = (i + 1) * NR + ((j + 1) % NR);
        idx.push(a, c, b, b, c, d);
      }
    this.geo.setIndex(idx);
    const body = new THREE.Mesh(
      this.geo,
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.48,
        clearcoat: 0.45,
        clearcoatRoughness: 0.35,
      }),
    );
    body.frustumCulled = false;
    this.root.add(body);

    // frames ride the swim wave; attachments live inside them
    for (const k of Object.keys(FRAMES) as FrameKey[]) {
      const f = new THREE.Group();
      f.userData.t = FRAMES[k];
      this.root.add(f);
      this.frames[k] = f;
    }

    // ----- fins -----
    const dorsal = finGeo((s) => {
      s.moveTo(0.34, 0);
      s.quadraticCurveTo(0.12, 0.55, -0.22, 0.8);
      s.quadraticCurveTo(-0.2, 0.38, -0.4, 0.03);
      s.lineTo(0.34, 0);
    }, 0.06);
    const small = finGeo((s) => {
      s.moveTo(0.14, 0);
      s.quadraticCurveTo(0.04, 0.2, -0.1, 0.27);
      s.quadraticCurveTo(-0.1, 0.12, -0.18, 0.01);
      s.lineTo(0.14, 0);
    }, 0.035);
    const pect = finGeo((s) => {
      s.moveTo(0.3, 0);
      s.quadraticCurveTo(0.08, -0.45, -0.44, -0.8);
      s.quadraticCurveTo(-0.22, -0.32, -0.22, 0);
      s.lineTo(0.3, 0);
    }, 0.045);
    const caudal = finGeo((s) => {
      s.moveTo(0.14, 0.1);
      s.quadraticCurveTo(-0.38, 0.42, -1.02, 0.98);
      s.quadraticCurveTo(-0.72, 0.42, -0.62, 0.08);
      s.quadraticCurveTo(-0.62, -0.2, -0.56, -0.62);
      s.quadraticCurveTo(-0.24, -0.26, 0.14, -0.08);
      s.lineTo(0.14, 0.1);
    }, 0.05);
    const mk = (g: THREE.BufferGeometry, frame: FrameKey) => {
      const m = new THREE.Mesh(g, this.finMat);
      this.frames[frame].add(m);
      return m;
    };
    this.fins = {
      dorsal: mk(dorsal, 'dorsal'),
      d2: mk(small, 'd2'),
      anal: mk(small, 'anal'),
      tail: mk(caudal, 'tail'),
      pectR: mk(pect, 'pect'),
      pectL: mk(pect, 'pect'),
      pelvR: mk(small, 'pelvic'),
      pelvL: mk(small, 'pelvic'),
    };
    this.fins.anal.rotation.x = Math.PI;
    this.fins.pectR.rotation.x = -0.95;
    this.fins.pectL.rotation.x = 0.95;
    this.fins.pelvR.rotation.x = 2.2;
    this.fins.pelvL.rotation.x = -2.2;

    // ----- eyes -----
    const glint = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.eyes = [-1, 1].map((s) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), this.eyeMat);
      const cl = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), glint);
      cl.position.set(0.42, 0.42, s * 0.6);
      cl.scale.setScalar(0.26);
      m.add(cl);
      this.frames.head.add(m);
      return { m, cl, s };
    });

    // ----- gills -----
    const gillMat = new THREE.MeshStandardMaterial({ color: '#1f262d', roughness: 0.7 });
    for (const s of [-1, 1])
      for (let k = 0; k < 5; k++) {
        const g = new THREE.Mesh(new THREE.BoxGeometry(0.014, 1, 0.012), gillMat);
        this.frames.gill.add(g);
        this.gills.push({ g, s, k });
      }

    this.buildMouths();
    this.buildCollar();
    if (chest) {
      this.chest = buildChest();
      this.frames.chest.add(this.chest.group);
    }
    this.setPet(pet); // sets chestY, which the chain loops need
    if (chest) this.buildChains();
    this.update(0);
  }

  // ---- guard mouth (crescent + teeth) and pet smile, each built for its own proportions ----
  private buildMouths() {
    const dark = new THREE.MeshStandardMaterial({ color: '#160c0c', roughness: 0.6 });
    const xo = (0.905 - 0.88) * L;
    const pm = prof(0.905, GUARD);
    const arm = pm.yc - pm.hb * 0.55,
      mid = pm.yc - pm.hb * 0.97;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(xo - 0.2, arm, -pm.w * 0.84),
      new THREE.Vector3(xo - 0.03, mid + 0.04, -pm.w * 0.52),
      new THREE.Vector3(xo + 0.07, mid, 0),
      new THREE.Vector3(xo - 0.03, mid + 0.04, pm.w * 0.52),
      new THREE.Vector3(xo - 0.2, arm, pm.w * 0.84),
    ]);
    this.mouth = new THREE.Group();
    this.mouth.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 30, 0.016, 6, false), dark));
    this.mouthInner = new THREE.Mesh(
      new THREE.SphereGeometry(1, 20, 12),
      new THREE.MeshStandardMaterial({ color: '#3a0e10', roughness: 0.7 }),
    );
    this.mouthInner.position.set(xo - 0.04, mid - 0.02, 0);
    this.mouth.add(this.mouthInner);
    const toothGeo = new THREE.ConeGeometry(0.014, 0.05, 6);
    const bone = new THREE.MeshStandardMaterial({ color: '#f2efe6', roughness: 0.35 });
    this.upperTeeth = new THREE.Group();
    this.lowerTeeth = new THREE.Group();
    for (let i = 1; i < 12; i++) {
      const p = curve.getPoint(i / 12);
      const up = new THREE.Mesh(toothGeo, bone);
      up.position.set(p.x, p.y - 0.022, p.z * 0.98);
      up.rotation.x = Math.PI;
      this.upperTeeth.add(up);
      const lo = new THREE.Mesh(toothGeo, bone);
      lo.position.set(p.x - 0.01, p.y - 0.03, p.z * 0.94);
      this.lowerTeeth.add(lo);
    }
    this.mouth.add(this.upperTeeth, this.lowerTeeth);
    this.frames.head.add(this.mouth);

    const pp = prof(0.9, PET);
    this.smile = new THREE.Group();
    for (const s of [-1, 1]) {
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(xo - 0.12, pp.yc - pp.hb * 0.36, s * pp.w * 0.93),
        new THREE.Vector3(xo + 0.02, pp.yc - pp.hb * 0.52, s * pp.w * 0.86),
        new THREE.Vector3(xo + 0.15, pp.yc - pp.hb * 0.42, s * pp.w * 0.64),
      ]);
      this.smile.add(new THREE.Mesh(new THREE.TubeGeometry(c, 16, 0.022, 6, false), dark));
    }
    this.frames.head.add(this.smile);
  }

  private buildCollar() {
    const pc = prof(0.755, PET);
    const g = new THREE.Group();
    // ring around the neck: a torus turned to face along the body, squashed to the body's cross-section
    const wrap = new THREE.Group();
    const rr = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.055, 10, 48),
      new THREE.MeshStandardMaterial({ color: '#b3262f', roughness: 0.55 }),
    );
    rr.rotation.y = Math.PI / 2;
    wrap.add(rr);
    wrap.scale.set(1, (pc.h + pc.hb) * 0.53, pc.w * 1.05);
    wrap.position.y = pc.yc + (pc.h - pc.hb) / 2;
    g.add(wrap);
    const tagTex = canvasTexture(128, 128, (c, w, h) => {
      c.fillStyle = '#d4a93f';
      c.fillRect(0, 0, w, h);
      c.fillStyle = 'rgba(70,45,10,0.85)';
      c.font = '700 84px Cinzel, Georgia, serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('J', w / 2, h / 2 + 6);
    }).tex;
    const gold = new THREE.MeshStandardMaterial({
      color: '#d4a93f',
      metalness: 0.9,
      roughness: 0.3,
    });
    const face = new THREE.MeshStandardMaterial({ map: tagTex, metalness: 0.6, roughness: 0.35 });
    const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.025, 28), [gold, face, face]);
    tag.rotation.x = Math.PI / 2;
    tag.position.set(0.02, pc.yc - pc.hb * 1.06 - 0.1, 0);
    g.add(tag);
    this.collar = g;
    this.frames.collar.add(g);
  }

  private buildChains() {
    this.chainMat = new THREE.MeshStandardMaterial({
      color: '#858c93',
      metalness: 0.92,
      roughness: 0.32,
      emissive: '#ffb070',
      emissiveIntensity: 0,
    });
    this.linkGeo = new THREE.TorusGeometry(0.048, 0.014, 6, 14);
    this.linkGeo.scale(1.35, 0.78, 1);
    for (const k of ['chainA', 'chainB'] as const) {
      const mesh = new THREE.InstancedMesh(this.linkGeo, this.chainMat, 110);
      mesh.frustumCulled = false;
      this.frames[k].add(mesh);
      this.loops.push({ frame: this.frames[k], mesh });
    }
    this.setTension(0);
  }

  /** 0 = slack chains hanging loose, 1 = cinched tight. */
  setTension(k: number) {
    if (!this.loops.length) return;
    const slack = 1 - clamp(k, 0, 1);
    const A = new THREE.Vector3(1, 0, 0),
      X = new THREE.Vector3(),
      Y = new THREE.Vector3(),
      Z = new THREE.Vector3();
    const m = new THREE.Matrix4();
    for (const l of this.loops) {
      const { h, hb, w, yc } = prof(l.frame.userData.t as number, GUARD);
      const top = this.chestY + 0.57;
      const sag = slack * 0.3,
        wid = 1.06 + slack * 0.14;
      const ring: [number, number][] = [
        [-0.24, top],
        [0, top + 0.015],
        [0.24, top],
        [0.31, top - 0.27],
        [w * wid, yc + h * 0.25],
        [w * wid * 0.97, yc - hb * 0.45 - sag * 0.3],
        [w * 0.62, yc - hb * 1.06 - sag],
        [0, yc - hb * 1.1 - sag * 1.1],
        [-w * 0.62, yc - hb * 1.06 - sag],
        [-w * wid * 0.97, yc - hb * 0.45 - sag * 0.3],
        [-w * wid, yc + h * 0.25],
        [-0.31, top - 0.27],
      ];
      const curve = new THREE.CatmullRomCurve3(
        ring.map(([z, y]) => new THREE.Vector3(0, y, z)),
        true,
        'centripetal',
      );
      const n = Math.min(110, Math.floor(curve.getLength() / 0.074));
      const sp = curve.getSpacedPoints(n);
      for (let i = 0; i < n; i++) {
        X.subVectors(sp[i + 1]!, sp[i]!).normalize();
        if (i % 2) Z.copy(A);
        else Z.crossVectors(X, A).normalize();
        Y.crossVectors(Z, X);
        m.makeBasis(X, Y, Z).setPosition(sp[i]!);
        l.mesh.setMatrixAt(i, m);
      }
      l.mesh.count = n;
      l.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** A wrong key: the chains flash and he twitches. */
  pulseChain() {
    this.flash = 1;
    this.twitch = Math.min(1, this.twitch + 0.5);
  }

  /** 0 = guard, 1 = pet; in between he morphs. */
  setPet(k: number) {
    this.petK = clamp(k, 0, 1);
    this.p = mix(this.petK);
    this.rebuild();
    this.root.scale.setScalar(lerp(1, PET_SCALE, this.petK));
  }

  private rebuild() {
    const p = this.p;
    for (let i = 0; i <= NS; i++) {
      const t = i / NS;
      const { h, hb, w, yc } = prof(t, p);
      const x = (t - 0.5) * L;
      for (let j = 0; j < NR; j++) {
        const th = (j / NR) * Math.PI * 2;
        const s = Math.sin(th),
          co = Math.cos(th);
        const k = (i * NR + j) * 3;
        this.base[k] = x;
        this.base[k + 1] = yc + (s >= 0 ? h : hb) * Math.sign(s) * Math.pow(Math.abs(s), 0.92);
        this.base[k + 2] = w * Math.sign(co) * Math.pow(Math.abs(co), 0.95);
        const f = smooth(-0.42, 0.3, s);
        const mott = 1 + (noise2(i * 0.31, j * 0.7) - 0.5) * 0.12 * f;
        const ridge = 1 - 0.1 * smooth(0.75, 1.0, s);
        const tip = 1 - 0.18 * smooth(0.1, 0.0, t);
        const c = vcolor(
          lerp(p.bellyC[0], p.back[0] * mott * ridge, f) * tip,
          lerp(p.bellyC[1], p.back[1] * mott * ridge, f) * tip,
          lerp(p.bellyC[2], p.back[2] * mott * ridge, f) * tip,
        );
        this.col[k] = c.r;
        this.col[k + 1] = c.g;
        this.col[k + 2] = c.b;
      }
    }
    this.geo.attributes.color!.needsUpdate = true;
    this.finMat.color.copy(vcolor(p.back[0] * 0.86, p.back[1] * 0.86, p.back[2] * 0.86));
    this.layout();
  }

  private layout() {
    const p = this.p,
      fs = p.finScale;
    const at = (key: FrameKey) => prof(FRAMES[key], p);
    let q = at('dorsal');
    this.fins.dorsal.position.set(0, q.yc + q.h - 0.035, 0);
    this.fins.dorsal.scale.setScalar(fs);
    q = at('d2');
    this.fins.d2.position.set(0, q.yc + q.h - 0.02, 0);
    this.fins.d2.scale.setScalar(fs);
    q = at('anal');
    this.fins.anal.position.set(0, q.yc - q.hb + 0.02, 0);
    this.fins.anal.scale.setScalar(fs);
    q = at('pelvic');
    this.fins.pelvR.position.set(0, q.yc - q.hb * 0.8, q.w * 0.6);
    this.fins.pelvL.position.set(0, q.yc - q.hb * 0.8, -q.w * 0.6);
    this.fins.pelvR.scale.setScalar(fs);
    this.fins.pelvL.scale.setScalar(fs);
    q = at('pect');
    this.fins.pectR.position.set(0, q.yc - q.hb * 0.55, q.w * 0.78);
    this.fins.pectL.position.set(0, q.yc - q.hb * 0.55, -q.w * 0.78);
    this.fins.pectR.scale.setScalar(fs);
    this.fins.pectL.scale.setScalar(fs);
    q = at('tail');
    this.fins.tail.position.set(0.02, q.yc, 0);
    this.fins.tail.scale.setScalar(lerp(1, 0.82, this.petK));

    const te = 0.872,
      e = prof(te, p),
      xo = (te - 0.88) * L;
    const sy = 0.3,
      cz = Math.pow(Math.sqrt(1 - sy * sy), 0.95);
    for (const { m, s } of this.eyes) {
      m.position.set(xo, e.yc + e.h * Math.pow(sy, 0.92) * 0.96, s * e.w * cz * 0.92);
      m.scale.setScalar(p.eye);
    }
    for (const { g, s, k } of this.gills) {
      const t = 0.712 + k * 0.017,
        r = prof(t, p);
      g.position.set((t - 0.745) * L, r.yc - r.hb * 0.05, s * r.w * 0.985);
      g.scale.y = r.h * 0.55 * (1 - this.petK * 0.35);
      g.rotation.z = 0.12;
    }
    const c = at('chest');
    this.chestY = c.yc + c.h * 0.9;
    if (this.chest && this.chest.group.parent === this.frames.chest)
      this.chest.group.position.set(0, this.chestY, 0);
  }

  private wave(t: number) {
    const amp = this.swimAmp * (1 + this.twitch * 1.4);
    return amp * (0.04 + Math.pow(1 - t, 2.1)) * Math.sin(1.7 * Math.PI * (1 - t) - this.phase);
  }

  update(dt: number) {
    this.phase += dt * this.swimFreq * Math.PI * 2;
    this.twitch = Math.max(0, this.twitch - dt * 2.2);
    for (let i = 0; i <= NS; i++) {
      const zo = this.wave(i / NS);
      for (let j = 0; j < NR; j++) {
        const k = (i * NR + j) * 3;
        this.pos[k] = this.base[k]!;
        this.pos[k + 1] = this.base[k + 1]!;
        this.pos[k + 2] = this.base[k + 2]! + zo;
      }
    }
    this.geo.attributes.position!.needsUpdate = true;
    this.geo.computeVertexNormals();
    for (const key of Object.keys(FRAMES) as FrameKey[]) {
      const f = this.frames[key],
        t = FRAMES[key];
      const dz = (this.wave(t + 0.01) - this.wave(t - 0.01)) / (0.02 * L);
      f.position.set((t - 0.5) * L, 0, this.wave(t));
      f.rotation.y = -Math.atan(dz) * (key === 'tail' ? 1.7 : 1);
    }
    // pectoral fins paddle a little
    const pad = Math.sin(this.phase * 0.5) * 0.08;
    this.fins.pectR.rotation.z = pad;
    this.fins.pectL.rotation.z = -pad;

    const pk = this.petK;
    this.eyeMat.emissiveIntensity = (1 - pk) * (this.anger * 0.5 + this.mouthOpen * 0.9);
    for (const e of this.eyes) e.cl.visible = pk > 0.25;
    this.mouth.visible = pk < 0.5;
    this.smile.visible = pk >= 0.5;
    this.collar.visible = pk > 0.55;
    const mo = this.mouthOpen;
    this.upperTeeth.visible = this.lowerTeeth.visible = mo > 0.04;
    this.lowerTeeth.position.y = -mo * 0.15;
    this.mouthInner.visible = mo > 0.04;
    this.mouthInner.scale.set(0.17, 0.02 + mo * 0.09, 0.2);
    const pm = prof(0.905, GUARD);
    this.mouthInner.position.y = pm.yc - pm.hb * 0.97 - mo * 0.07;

    if (this.chainMat) {
      this.flash = Math.max(0, this.flash - dt * 4);
      this.chainMat.emissiveIntensity = this.flash * 1.6;
    }
    if (this.debris) this.updateDebris(dt);
    this.group.updateMatrixWorld(true);
  }

  /** The chains burst into loose links that fall away. */
  breakChains(scene: THREE.Object3D) {
    if (!this.loops.length || !this.linkGeo || !this.chainMat) return;
    this.group.updateMatrixWorld(true);
    const items: Debris['items'] = [];
    const m = new THREE.Matrix4(),
      w = new THREE.Matrix4();
    const center = new THREE.Vector3().setFromMatrixPosition(this.frames.chest.matrixWorld);
    for (const l of this.loops) {
      for (let i = 0; i < l.mesh.count; i++) {
        l.mesh.getMatrixAt(i, m);
        w.multiplyMatrices(l.mesh.matrixWorld, m);
        const p = new THREE.Vector3(),
          q = new THREE.Quaternion(),
          s = new THREE.Vector3();
        w.decompose(p, q, s);
        const v = p
          .clone()
          .sub(center)
          .normalize()
          .multiplyScalar(1.6 + Math.random() * 2.2);
        v.y += 2.2 + Math.random() * 1.5;
        items.push({
          p,
          q,
          s,
          v,
          av: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
        });
      }
      l.mesh.visible = false;
    }
    const mesh = new THREE.InstancedMesh(this.linkGeo, this.chainMat, items.length);
    mesh.frustumCulled = false;
    scene.add(mesh);
    this.debris = { mesh, items, t: 0, scene };
    this.flash = 1.5;
  }

  private updateDebris(dt: number) {
    const d = this.debris!;
    d.t += dt;
    const m = new THREE.Matrix4(),
      e = new THREE.Euler(),
      dq = new THREE.Quaternion();
    const fade = clamp(1 - (d.t - 1.2) / 0.8, 0, 1);
    d.items.forEach((it, i) => {
      it.v.y -= 7 * dt;
      if (it.p.y < -0.2) it.v.multiplyScalar(0.9);
      it.p.addScaledVector(it.v, dt);
      e.set(it.av.x * dt, it.av.y * dt, it.av.z * dt);
      it.q.multiply(dq.setFromEuler(e));
      m.compose(it.p, it.q, it.s.clone().multiplyScalar(fade));
      d.mesh.setMatrixAt(i, m);
    });
    d.mesh.instanceMatrix.needsUpdate = true;
    if (d.t > 2.1) {
      d.scene.remove(d.mesh);
      this.debris = null;
    }
  }

  /** Hands the chest over to `scene`, keeping where it is in the world. */
  detachChest(scene: THREE.Object3D) {
    const c = this.chest;
    if (!c) return null;
    scene.attach(c.group);
    this.chest = null;
    return c;
  }

  /** World position of the snout, for speech bubbles and cameras (valid after update). */
  headWorld(out = new THREE.Vector3()) {
    return out.set(0.3, prof(0.9, this.p).yc + 0.25, 0).applyMatrix4(this.frames.head.matrixWorld);
  }
}

// ---------- the chest ----------
export function buildChest() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#5b3b22', roughness: 0.86 });
  const wood2 = new THREE.MeshStandardMaterial({ color: '#6f4a2b', roughness: 0.8 });
  const iron = new THREE.MeshStandardMaterial({
    color: '#3a3f45',
    roughness: 0.42,
    metalness: 0.85,
  });
  const brass = new THREE.MeshStandardMaterial({ color: '#b58f3e', roughness: 0.3, metalness: 1 });
  const W = 0.72,
    D = 0.5,
    Hb = 0.3;
  const base = new THREE.Mesh(new THREE.BoxGeometry(W, Hb, D), wood);
  base.position.y = Hb / 2;
  g.add(base);
  for (const x of [-W / 2 + 0.05, 0, W / 2 - 0.05]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.05, Hb + 0.012, D + 0.02), iron);
    band.position.set(x, Hb / 2, 0);
    g.add(band);
  }
  const seam = new THREE.MeshStandardMaterial({ color: '#3e2716', roughness: 0.9 });
  for (const y of [0.07, 0.2]) {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(W + 0.004, 0.008, D + 0.004), seam);
    plank.position.y = y;
    g.add(plank);
  }
  // treasure glow inside
  const coinMat = new THREE.MeshStandardMaterial({
    color: '#d9a640',
    emissive: '#ffbe4a',
    emissiveIntensity: 0,
    metalness: 0.8,
    roughness: 0.35,
  });
  const coins = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, 0.04, D - 0.08), coinMat);
  coins.position.y = Hb - 0.03;
  g.add(coins);
  const light = new THREE.PointLight('#ffc768', 0, 4, 1.6);
  light.position.set(0, Hb + 0.25, 0);
  g.add(light);
  // the lid pivots on its back edge
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, Hb, -D / 2);
  g.add(lidPivot);
  const lidGeo = new THREE.CylinderGeometry(D / 2, D / 2, W, 24, 1, false, -Math.PI / 2, Math.PI);
  lidGeo.rotateZ(-Math.PI / 2);
  lidGeo.rotateX(-Math.PI / 2);
  const lid = new THREE.Mesh(lidGeo, wood2);
  lid.position.z = D / 2;
  lidPivot.add(lid);
  for (const x of [-W / 2 + 0.05, 0, W / 2 - 0.05]) {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(D / 2 + 0.006, 0.02, 6, 18, Math.PI), iron);
    arc.rotation.y = Math.PI / 2;
    arc.position.set(x, 0, D / 2);
    lidPivot.add(arc);
  }
  const lock = new THREE.Group();
  lock.add(new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.15, 0.05), brass));
  const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 8, 16, Math.PI), iron);
  shackle.position.y = 0.075;
  lock.add(shackle);
  const hole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.02, 10),
    new THREE.MeshStandardMaterial({ color: '#111' }),
  );
  hole.rotation.x = Math.PI / 2;
  hole.position.set(0, -0.01, 0.027);
  lock.add(hole);
  lock.position.set(0, Hb * 0.62, D / 2 + 0.035);
  g.add(lock);
  return {
    group: g,
    lidPivot,
    lock,
    /** 0 = shut and locked, 1 = thrown open and glowing. */
    open(k: number) {
      lidPivot.rotation.x = -1.95 * k;
      light.intensity = 7 * k;
      coinMat.emissiveIntensity = 0.9 * k;
      lock.visible = k < 0.05;
    },
  };
}
