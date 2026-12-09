// Botal ghar: the Note room. A moonlit sandy lagoon. Every note is a bottle stuck in the sand, each in its own shape,
// standing in rings around you; each ring is wider than the last, so many notes still fit. Its name is on a small
// wooden board beside it. You turn on the spot (drag, swipe or wheel). Click a bottle: the cork pops, the letter
// slides out, and the note's detail opens. The three newest wait on glowing stone cairns in front of you.
// Ported from prototypes/jalraj-3d/js/notes.js.
import * as THREE from 'three';
import { Shark } from '../shark.ts';
import { friendFor, tagTint } from '../hall.ts';
import {
  canvasTexture,
  causticMaterial,
  easeInOut,
  fbm2,
  labelSprite,
  lerp,
  makeBubbles,
  makeKelp,
  makeRays,
  makeSnow,
  rand,
  rockGeometry,
  rockMaterial,
  roundRect,
  smooth,
  wanderer,
} from '../common.ts';
import type { RoomItem } from '../bus.ts';
import type { Ctx, PlaceView } from '../place.ts';

const EYE = 1.4,
  BS = 0.8; // eye height; bottle size
const DAY = 86_400_000;
// flat where the bottles stand, rising into dunes beyond them
const floorY = (x: number, z: number) => {
  const r = Math.hypot(x, z);
  return (
    -0.25 + smooth(7, 11, r) * 0.3 * (fbm2(x * 0.2, z * 0.2, 3) - 0.5) + 0.9 * smooth(9, 18, r)
  );
};
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const LETTER = '#ffb54d'; // the lit letter inside each bottle
const GLASS = ['#7cc4b2', '#8fb8e8', '#d9a25a', '#c9a0e0', '#9fd17a'];
const hashOf = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// bottle shapes: a lathe profile [radius, height], the neck radius, and the rolled letter inside (radius, length, middle)
interface Shape {
  geo: THREE.LatheGeometry;
  top: number;
  neck: number;
  roll: number;
  len: number;
  mid: number;
}
const shape = (
  prof: [number, number][],
  neck: number,
  roll: number,
  len: number,
  mid: number,
): Shape => ({
  geo: new THREE.LatheGeometry(
    prof.map(([x, y]) => new THREE.Vector2(x, y)),
    24,
  ),
  top: prof[prof.length - 1]![1],
  neck,
  roll,
  len,
  mid,
});
let SHAPES: Shape[] | null = null;
const shapes = () =>
  (SHAPES ??= [
    shape(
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
      0.05,
      0.045,
      0.22,
      0.17,
    ),
    shape(
      [
        [0, 0],
        [0.1, 0],
        [0.11, 0.03],
        [0.11, 0.42],
        [0.09, 0.5],
        [0.04, 0.58],
        [0.035, 0.76],
        [0.042, 0.78],
        [0, 0.78],
      ],
      0.04,
      0.045,
      0.3,
      0.22,
    ), // tall
    shape(
      [
        [0, 0],
        [0.08, 0],
        [0.16, 0.06],
        [0.19, 0.16],
        [0.17, 0.27],
        [0.09, 0.33],
        [0.04, 0.37],
        [0.035, 0.55],
        [0.042, 0.57],
        [0, 0.57],
      ],
      0.04,
      0.045,
      0.16,
      0.17,
    ), // round flask
    shape(
      [
        [0, 0],
        [0.15, 0],
        [0.17, 0.03],
        [0.17, 0.27],
        [0.14, 0.31],
        [0.1, 0.33],
        [0.1, 0.37],
        [0.11, 0.38],
        [0, 0.38],
      ],
      0.1,
      0.05,
      0.2,
      0.15,
    ), // wide jar
    shape(
      [
        [0, 0],
        [0.06, 0],
        [0.065, 0.02],
        [0.065, 0.42],
        [0.05, 0.45],
        [0.05, 0.5],
        [0.056, 0.51],
        [0, 0.51],
      ],
      0.05,
      0.035,
      0.3,
      0.22,
    ), // slim vial
  ]);
const corkMat = () => new THREE.MeshStandardMaterial({ color: '#a07850', roughness: 0.9 });

// a small wooden board stuck in the sand, the name burnt in, a dot per tag; it glows a little at night
function signTexture(item: RoomItem, tags: string[], badge: string | null) {
  return canvasTexture(768, 252, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 6, 6, w - 12, h - 12, 20);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#ecd9ae');
    bg.addColorStop(1, '#d2b37a');
    g.fillStyle = bg;
    g.fill();
    g.strokeStyle = '#5a3a1a';
    g.lineWidth = 9;
    g.stroke();
    g.fillStyle = '#2a1808';
    g.font = '800 90px "Nunito Variable", Nunito, sans-serif';
    g.textBaseline = 'middle';
    let title = item.title;
    const room = w - 84 - (badge ? 195 : 0);
    while (g.measureText(title).width > room && title.length > 4) title = title.slice(0, -2) + '…';
    g.fillText(title, 42, 93);
    item.tags.forEach((name, i) => {
      g.beginPath();
      g.arc(63 + i * 51, 192, 18, 0, Math.PI * 2);
      g.fillStyle = tagTint(name, tags);
      g.fill();
    });
    if (badge) {
      roundRect(g, w - 225, 51, 183, 81, 40);
      g.fillStyle = '#e0a63a';
      g.fill();
      g.fillStyle = '#2a1806';
      g.font = '800 48px "Nunito Variable", Nunito, sans-serif';
      g.textAlign = 'center';
      g.fillText(badge, w - 133, 93);
    }
  }).tex;
}
// lift: height of the board's middle above the sand
function makeSign(
  item: RoomItem,
  tags: string[],
  size: number,
  badge: string | null = null,
  lift = 0.3 * size,
) {
  const g = new THREE.Group();
  const tex = signTexture(item, tags, badge);
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: '#ffffff',
    emissiveIntensity: 0.45,
    roughness: 0.85,
    transparent: true,
  });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(0.72 * size, 0.236 * size), mat);
  board.position.y = lift;
  board.userData.id = item.id;
  g.add(board);
  const len = lift - 0.1 * size;
  const stick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015 * size, 0.015 * size, len, 6),
    corkMat(),
  );
  stick.position.set(0, len / 2, -0.01);
  g.add(stick);
  return { g, board, mat };
}

function makeBottle(item: RoomItem, S: Shape) {
  const g = new THREE.Group();
  const glass = new THREE.Mesh(
    S.geo,
    new THREE.MeshPhysicalMaterial({
      color: GLASS[hashOf(item.id) % GLASS.length]!,
      roughness: 0.08,
      transparent: true,
      opacity: 0.5,
      clearcoat: 1,
      depthWrite: false,
    }),
  );
  glass.renderOrder = 3;
  g.add(glass);
  const cork = new THREE.Mesh(
    new THREE.CylinderGeometry(S.neck * 0.9, S.neck * 0.75, 0.08, 12),
    corkMat(),
  );
  cork.position.y = S.top + 0.02;
  g.add(cork);
  const paperMat = new THREE.MeshStandardMaterial({
    color: '#e7d6ae',
    roughness: 0.9,
    emissive: LETTER,
    emissiveIntensity: 0.8,
  });
  const paper = new THREE.Mesh(new THREE.CylinderGeometry(S.roll, S.roll, S.len, 14), paperMat);
  paper.position.y = S.mid;
  g.add(paper);
  return { g, cork, paper, paperMat };
}

// the unrolled letter: parchment with the title and the note's first line (the list shows as much)
function sheetTexture(item: RoomItem) {
  return canvasTexture(840, 600, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 6, 6, w - 12, h - 12, 27);
    const pg = g.createLinearGradient(0, 0, 0, h);
    pg.addColorStop(0, '#f6ead0');
    pg.addColorStop(1, '#e2cb98');
    g.fillStyle = pg;
    g.fill();
    g.strokeStyle = '#7a5428';
    g.lineWidth = 8;
    g.stroke();
    g.fillStyle = '#22160a';
    g.font = '800 66px "Nunito Variable", Nunito, sans-serif';
    g.textBaseline = 'top';
    g.fillText(item.title, 45, 39, w - 90);
    g.font = '700 48px "Nunito Variable", Nunito, sans-serif';
    g.fillStyle = '#3a2810';
    g.fillText(item.sub, 45, 150, w - 90);
  }).tex;
}

export function createBottleLagoon(ctx: Ctx): PlaceView {
  const items = ctx.items();
  const tags = ctx.tags();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1230');
  scene.fog = new THREE.FogExp2(new THREE.Color('#16224a'), 0.055);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 120);
  camera.userData.minAspect = 0.75; // phones: a little wider, still one or two bottles at a time

  scene.add(new THREE.HemisphereLight('#9fb4ff', '#3a2f20', 0.9));
  const moonLight = new THREE.DirectionalLight('#dfe8ff', 0.85);
  moonLight.position.set(-4, 12, -6);
  scene.add(moonLight);

  // the moon, seen through the water, and its light coming down in shafts
  const glowTex = canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 31);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }).tex;
  const moon = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: '#eef0ff',
      fog: false,
      transparent: true,
      depthWrite: false,
    }),
  );
  moon.position.set(-9, 15, -17);
  moon.scale.setScalar(6);
  scene.add(moon);
  const rays = makeRays(6, 7, '#c9d8ff', 0.07);
  scene.add(rays.obj);

  // darker sand, so the lit bottles stand out; it rises into dunes beyond the rings
  const fg = new THREE.PlaneGeometry(48, 48, 110, 110);
  fg.rotateX(-Math.PI / 2);
  const fp = fg.attributes.position!;
  for (let i = 0; i < fp.count; i++) fp.setY(i, floorY(fp.getX(i), fp.getZ(i)));
  fg.computeVertexNormals();
  const floorMat = causticMaterial('#7d6e52', 0.1);
  scene.add(new THREE.Mesh(fg, floorMat));

  // ---------- bottles, ring after ring ----------
  // a ring takes one bottle per 1.45 m of its length; the next ring is 1.7 m further out and its boards sit higher
  const rings: { r: number; n: number }[] = [];
  for (let left = items.length, r = 4.6; left > 0; r += 1.7) {
    const n = Math.min(left, Math.floor((2 * Math.PI * r) / 1.45));
    rings.push({ r, n });
    left -= n;
  }
  const outer = rings.length ? rings[rings.length - 1]!.r : 4.6;
  const step0 = rings[0] ? (Math.PI * 2) / rings[0].n : 0.4;
  let idx = 0;
  const bottles: {
    item: RoomItem;
    S: Shape;
    a: number;
    pivot: THREE.Group;
    cork: THREE.Mesh;
    paper: THREE.Mesh;
    paperMat: THREE.MeshStandardMaterial;
    glow: THREE.Sprite;
    signMat: THREE.MeshStandardMaterial;
    sheet: THREE.Mesh | null;
    home: THREE.Vector3;
    homeQ: THREE.Quaternion;
    k: number;
    want: number;
    opened: number;
    hover: number;
    dim: number;
    ph: number;
  }[] = [];
  const hits: THREE.Object3D[] = [];
  for (const [k, ring] of rings.entries()) {
    const step = (Math.PI * 2) / ring.n;
    for (let j = 0; j < ring.n; j++, idx++) {
      const item = items[idx]!,
        S = shapes()[hashOf(item.id) % 5]!;
      // the first ring leaves gaps straight ahead for the cairns
      const a = (j + (k === 0 ? 0.5 : 0)) * step,
        x = Math.sin(a) * ring.r,
        z = -Math.cos(a) * ring.r,
        y = floorY(x, z);
      const pivot = new THREE.Group();
      pivot.position.set(x, y - 0.06, z); // a little sunk in the sand
      pivot.rotation.set(0, -a, 0);
      const bot = makeBottle(item, S);
      bot.g.scale.setScalar(BS);
      pivot.add(bot.g);
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: LETTER,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      glow.position.y = S.mid * BS;
      glow.scale.setScalar(0.55);
      pivot.add(glow);
      scene.add(pivot);
      // its board stands just to its right as you face it, on a tall stick so it shows above the bottles and cairns in
      // front; outer rings get bigger, higher boards, so every board reads the same size
      const size = ring.r / 3.4,
        sign = makeSign(item, tags, size, null, 0.8 + 0.3 * k + 0.05 * k * k);
      sign.g.position.set(x + Math.cos(a) * 0.36 * size, y, z + Math.sin(a) * 0.36 * size);
      sign.g.lookAt(0, sign.g.position.y, 0);
      scene.add(sign.g);
      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 1.0, 0.6),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.y = 0.4;
      hit.userData.id = item.id;
      pivot.add(hit);
      hits.push(hit, sign.board);
      bottles.push({
        item,
        S,
        a,
        pivot,
        cork: bot.cork,
        paper: bot.paper,
        paperMat: bot.paperMat,
        glow,
        signMat: sign.mat,
        sheet: null,
        home: pivot.position.clone(),
        homeQ: pivot.quaternion.clone(),
        k: 0,
        want: 0,
        opened: 0,
        hover: 0,
        dim: 0,
        ph: rand(0, 6),
      });
    }
  }

  // boulders and tall dark kelp make the far wall of the lagoon, beyond the last ring
  const boulder = rockMaterial('#3e4456');
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rand(-0.15, 0.15),
      r = outer + rand(4.5, 7),
      s = rand(0.7, 1.8);
    const m = new THREE.Mesh(rockGeometry(s, i * 3.1, 0.35, 18), boulder);
    m.position.set(
      Math.sin(a) * r,
      floorY(Math.sin(a) * r, -Math.cos(a) * r) + s * 0.2,
      -Math.cos(a) * r,
    );
    m.scale.y = rand(0.6, 1.2);
    scene.add(m);
  }
  const kelp = makeKelp(
    46,
    () => {
      const a = rand(0, Math.PI * 2),
        r = outer + rand(3, 6);
      const x = Math.sin(a) * r,
        z = -Math.cos(a) * r;
      return { x, y: floorY(x, z) - 0.1, z };
    },
    ['#1f5a52', '#2a6b5c', '#3a6a45'],
  );
  scene.add(kelp.obj);
  const snow = makeSnow(
    350,
    new THREE.Box3(new THREE.Vector3(-10, -0.3, -10), new THREE.Vector3(10, 7, 10)),
    '#dfe6ff',
  );
  scene.add(snow.obj);
  const bubbles = makeBubbles(30, { x0: -6, x1: 6, y0: -0.3, y1: 7, z0: -6, z1: 6 });
  scene.add(bubbles.obj);

  // ---------- the three newest notes, each on a small cairn of glowing stones, in the gaps straight ahead ----------
  const stoneMat = rockMaterial('#59606a');
  const mossMat = rockMaterial('#4f5a60');
  mossMat.emissive = new THREE.Color('#3fe0b0');
  mossMat.emissiveIntensity = 0.25;
  const cairns = [...bottles]
    .sort((p, q) => q.item.created - p.item.created)
    .slice(0, 3)
    .map((b, i) => {
      const a = (i - 1) * step0,
        x = Math.sin(a) * 3.0,
        z = -Math.cos(a) * 3.0,
        y = floorY(x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      let h = 0;
      for (const [n, r] of [0.32, 0.24, 0.17].entries()) {
        const st = new THREE.Mesh(
          rockGeometry(r, i * 7 + n, 0.22, 14),
          n === 2 ? mossMat : stoneMat,
        );
        st.scale.y = 0.38;
        st.position.y = h + r * 0.3;
        st.rotation.y = rand(0, 3);
        h += r * 0.62;
        g.add(st);
      }
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: '#3fe0b0',
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      glow.position.y = h * 0.6;
      glow.scale.setScalar(1.1);
      g.add(glow);
      g.lookAt(0, y, 0); // its front faces you
      const small = makeBottle(b.item, b.S);
      small.g.scale.setScalar(0.45);
      small.g.rotation.z = Math.PI / 2;
      small.g.position.set(0.12, h + 0.04, 0.14);
      g.add(small.g);
      const sign = makeSign(
        b.item,
        tags,
        0.75,
        Date.now() - b.item.created < 7 * DAY ? 'Naya' : null,
      );
      sign.g.position.set(0, h - 0.02, -0.04);
      g.add(sign.g);
      const hit = new THREE.Mesh(
        new THREE.BoxGeometry(0.7, h + 0.5, 0.7),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.y = (h + 0.5) / 2;
      hit.userData.id = b.item.id;
      g.add(hit);
      hits.push(hit, sign.board);
      scene.add(g);
      return { b, glow, signMat: sign.mat, ph: rand(0, 6) };
    });

  // tag friends walk the sand between the cairns and the bottles; click one to light only its bottles
  const friends = tags.slice(0, 4).map((name, i) => {
    const kind = friendFor(i);
    const c = kind.make();
    c.group.scale.multiplyScalar(0.6);
    scene.add(c.group);
    const w = wanderer(c, { x0: -2.4, x1: 2.4, z0: -4.1, z1: -3.4 }, floorY, 0.2);
    const label = labelSprite(name, kind.label);
    scene.add(label);
    return { name, c, w, label };
  });
  let filter: string | null = null;
  function setFilter(name: string) {
    filter = filter === name ? null : name;
    friends.find((f) => f.name === name)?.w.hop();
    const n = filter ? items.filter((x) => x.tags.includes(name)).length : 0;
    ctx.say(filter ? `${name}: ${n} botlein chamak rahi hain.` : 'Sab botlein wapas.', 2600);
  }

  // Jalraj swims slow circles over your head; his collar lantern lights what he passes
  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);
  const lantern = new THREE.PointLight('#ffd9a0', 4, 6, 1.6);
  scene.add(lantern);

  // ---------- state ----------
  let yaw = 0,
    yawWant = 0,
    hovered: string | null = null,
    swim = 0,
    dragFrom: number | null = null;
  const ray = new THREE.Raycaster();
  const tmp = new THREE.Vector3(),
    tmpW = new THREE.Vector3(),
    fwd = new THREE.Vector3(),
    right = new THREE.Vector3();
  const look = new THREE.Object3D();
  const turnTo = (a: number) => (yawWant = yaw + wrap(a - yaw));

  function pick(ndc: THREE.Vector2) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return { id: h.object.userData.id as string };
    for (const f of friends) if (ray.intersectObject(f.c.group, true).length) return { friend: f };
    return null;
  }
  function openNote(id: string) {
    const b = bottles.find((x) => x.item.id === id);
    if (!b) return;
    for (const o of bottles) if (o !== b) o.want = 0;
    turnTo(b.a);
    b.want = 1;
    b.opened = 0;
  }

  // one number per bottle, 0 = in the sand, 1 = open in front of you; every step of the opening is read off it,
  // so going back simply runs it backwards
  function pose(b: (typeof bottles)[number]) {
    const k = b.k,
      e = easeInOut(smooth(0, 0.35, k));
    tmp.copy(camera.position).addScaledVector(fwd, 1.6).addScaledVector(right, -0.35);
    tmp.y = 1.15 - (b.S.top + 0.3) * BS;
    b.pivot.position.lerpVectors(b.home, tmp, e);
    look.position.copy(tmp);
    look.lookAt(camera.position.x, tmp.y, camera.position.z);
    b.pivot.quaternion.slerpQuaternions(b.homeQ, look.quaternion, e);
    const pop = smooth(0.35, 0.5, k);
    b.cork.position.set(pop * 0.1, b.S.top + 0.02 + pop * 0.22, 0);
    b.cork.rotation.z = -pop * 1.3;
    const rise = smooth(0.5, 0.75, k),
      unroll = smooth(0.75, 1, k);
    b.paper.position.y = b.S.mid + rise * (b.S.top + 0.3 - b.S.mid);
    b.paper.visible = unroll < 0.3;
    if (unroll > 0) {
      if (!b.sheet) {
        b.sheet = new THREE.Mesh(
          new THREE.PlaneGeometry(0.62, 0.44),
          new THREE.MeshBasicMaterial({
            map: sheetTexture(b.item),
            transparent: true,
            side: THREE.DoubleSide,
            fog: false,
          }),
        );
        b.pivot.children[0]!.add(b.sheet);
      }
      b.sheet.visible = true;
      b.sheet.position.y = b.S.top + 0.3;
      b.sheet.scale.set(Math.max(0.03, unroll), 0.25 + 0.75 * unroll, 1);
    } else if (b.sheet) b.sheet.visible = false;
  }

  function update(dt: number, t: number) {
    floorMat.userData.uTime.value = t;
    rays.update(dt, t);
    kelp.update(dt, t);
    snow.update(dt, t);
    bubbles.update(dt, t);

    // you stand in the middle and turn
    yaw = lerp(yaw, yawWant, Math.min(1, dt * 4));
    fwd.set(Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(Math.cos(yaw), 0, Math.sin(yaw));
    camera.position
      .set(0, EYE + ctx.pointer.y * 0.12, 0)
      .addScaledVector(right, ctx.pointer.x * 0.25);
    camera.lookAt(
      tmp
        .copy(fwd)
        .multiplyScalar(4.6)
        .setY(0.25 + ctx.pointer.y * 0.2)
        .addScaledVector(right, ctx.pointer.x * 0.5),
    );
    camera.updateMatrixWorld();

    const speed = ctx.reduceMotion() ? 0.2 : 1.3;
    for (const b of bottles) {
      const hot = b.item.id === hovered || b.want > 0;
      b.hover = lerp(b.hover, hot ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || b.item.tags.includes(filter);
      b.dim = lerp(b.dim, match ? 0 : 1, Math.min(1, dt * 5));
      const lit =
        (0.8 + 0.12 * Math.sin(t * 1.3 + b.ph) + b.hover * 0.9 + (filter && match ? 0.5 : 0)) *
        (1 - 0.8 * b.dim);
      b.paperMat.emissiveIntensity = lit;
      b.glow.material.opacity = 0.45 * lit;
      b.signMat.emissiveIntensity = (0.45 + b.hover * 0.45) * (1 - 0.75 * b.dim);
      b.signMat.color.setScalar(1 - 0.55 * b.dim);
      const k0 = b.k;
      b.k = b.want ? Math.min(1, b.k + dt / speed) : Math.max(0, b.k - dt / (speed * 0.6));
      if (b.k > 0 || k0 > 0) pose(b);
      // once the letter is out, the note opens beside it; the bottle then goes back to the sand
      if (b.want && b.k >= 1) {
        if (!b.opened) ctx.open(b.item.id);
        b.opened += dt;
        if (b.opened > 0.8) b.want = 0;
      }
    }
    for (const c of cairns) {
      c.signMat.emissiveIntensity = 0.45 + (c.b.item.id === hovered ? 0.45 : 0);
      c.glow.material.opacity = 0.4 + 0.12 * Math.sin(t * 1.1 + c.ph);
    }
    for (const f of friends) {
      f.w.update(dt, t);
      f.label.position.copy(f.c.group.position).add(tmpW.set(0, 0.55, 0));
      const ls = 0.5 * (filter === f.name ? 1.25 : 1);
      f.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }

    swim += dt * 0.24;
    const g = pet.group;
    g.position.set(Math.sin(swim) * 3.8, 1.9 + Math.sin(t * 0.9) * 0.12, -Math.cos(swim) * 3.8);
    g.rotation.y = -swim; // along the circle
    pet.swimFreq = 0.8;
    pet.swimAmp = 0.1;
    pet.update(dt);
    lantern.position.copy(g.position).add(tmpW.set(0, -0.3, 0));
  }

  return {
    scene,
    camera,
    update,
    bubble(out) {
      pet.headWorld(out).project(camera);
      return true;
    },
    pointer(ndc) {
      const p = pick(ndc);
      hovered = p && 'id' in p ? (p.id ?? null) : null;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if ('id' in p && p.id) openNote(p.id);
      else if ('friend' in p && p.friend) setFilter(p.friend.name);
    },
    drag(dx) {
      dragFrom ??= yawWant;
      yawWant -= dx * 0.005;
    },
    release() {
      if (dragFrom === null) return;
      // phones: a swipe settles on the next bottle of the first ring in its direction
      if (camera.aspect < 1 && step0) {
        const d = yawWant - dragFrom,
          k = (yawWant - step0 / 2) / step0;
        yawWant =
          (Math.abs(d) < 1e-3 ? Math.round(k) : d > 0 ? Math.ceil(k) : Math.floor(k)) * step0 +
          step0 / 2;
      }
      dragFrom = null;
    },
    status() {
      // phones: which bottle of the first ring is in front
      const n0 = rings[0]?.n ?? 0;
      if (camera.aspect >= 1 || !n0) return null;
      const j = (((Math.round((yaw - step0 / 2) / step0) % n0) + n0) % n0) + 1;
      return `‹  ${j} / ${n0}  ›`;
    },
    wheel(dy) {
      yawWant += dy * 0.0015;
    },
    enter() {
      yaw = yawWant = 0;
      for (const b of bottles) b.want = 0;
      if (!items.length) ctx.say('Lagoon khaali hai. Upar "+ New" se pehli chitthi likho.', 4000);
    },
    exit() {
      ctx.setCursor('');
    },
  };
}
