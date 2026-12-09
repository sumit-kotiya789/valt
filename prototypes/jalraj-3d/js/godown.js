// Godown: the File room. A sunken harbour warehouse under work lights, seen from above like a map. Every file is a
// crate on a pallet in a grid of aisles, its name painted on the lid; a bigger file is a bigger crate. Drag to move
// over the floor, scroll to come closer or rise. Click a crate: the overhead crane lifts it, the lid opens and the
// file rises out. The three newest wait on the loading dock at the front ("Naya maal").
import * as THREE from 'three';
import { Shark } from './shark.js';
import { TAGS } from './hall.js';
import { clamp, lerp, smooth, easeInOut, canvasTexture, roundRect, woodFill, stoneFill, makeSnow, makeBubbles, wanderer, labelSprite, rand, reduceMotion } from './common.js';

// sample data (prototype only)
export const FILES = [
  { title: 'resume_2025.pdf', type: 'PDF', size: '240 KB', bytes: 240e3, tags: ['personal'], added: 12 },
  { title: 'aadhaar_scan.jpg', type: 'JPG', size: '1.8 MB', bytes: 1.8e6, tags: ['personal'], added: 300 },
  { title: 'tax_2026.xlsx', type: 'XLSX', size: '96 KB', bytes: 96e3, tags: ['Bank'], added: 40 },
  { title: 'goa_photos.zip', type: 'ZIP', size: '420 MB', bytes: 420e6, tags: ['personal'], added: 90 },
  { title: 'contract_final.docx', type: 'DOCX', size: '310 KB', bytes: 310e3, tags: ['Office'], added: 2 },
  { title: 'deploy_key.pem', type: 'PEM', size: '3 KB', bytes: 3e3, tags: ['Office'], added: 25 },
  { title: 'passport.pdf', type: 'PDF', size: '1.1 MB', bytes: 1.1e6, tags: ['personal'], added: 260 },
  { title: 'invoice_march.pdf', type: 'PDF', size: '180 KB', bytes: 180e3, tags: ['Bank'], added: 5 },
  { title: 'design_v3.fig', type: 'FIG', size: '24 MB', bytes: 24e6, tags: ['Office'], added: 18 },
  { title: 'phone_backup.zip', type: 'ZIP', size: '2.3 GB', bytes: 2.3e9, tags: ['personal'], added: 150 },
  { title: 'medical_report.pdf', type: 'PDF', size: '650 KB', bytes: 650e3, tags: ['personal'], added: 60 },
  { title: 'rent_receipts.pdf', type: 'PDF', size: '410 KB', bytes: 410e3, tags: ['Bank'], added: 33 },
  { title: 'logo.svg', type: 'SVG', size: '18 KB', bytes: 18e3, tags: ['Office'], added: 1 },
  { title: 'old_notes.txt', type: 'TXT', size: '6 KB', bytes: 6e3, tags: ['personal'], added: 500 },
  { title: 'salary_slips.zip', type: 'ZIP', size: '3.4 MB', bytes: 3.4e6, tags: ['Bank'], added: 70 },
  { title: 'team_photo.png', type: 'PNG', size: '5.2 MB', bytes: 5.2e6, tags: ['Office'], added: 45 },
];
const TYPE_COLOR = { PDF: '#c0392b', JPG: '#2e8b57', PNG: '#2e8b57', ZIP: '#c99a12', DOCX: '#2f6db5', XLSX: '#1f7a45', PEM: '#6c4ab6', FIG: '#d35400', SVG: '#c2185b', TXT: '#5b6066' };

const COLS = 5, CX = 1.9, CZ = 2.0, DOCK_Z = 2.6, LIFT = 2.5, HOOK_UP = 3.7;
const crateSize = (b) => (b < 1e6 ? 0.7 : b < 1e8 ? 0.9 : 1.1);

// the lid: planks with the type in a coloured block and the name painted on in big letters
function lidTexture(f) {
  return canvasTexture(512, 512, (g, w, h) => {
    woodFill(g, w, h, '#b08f5e');
    g.strokeStyle = '#4a3318';
    g.lineWidth = 14;
    g.strokeRect(7, 7, w - 14, h - 14);
    roundRect(g, 34, 34, 170, 76, 12);
    g.fillStyle = TYPE_COLOR[f.type] || '#555';
    g.fill();
    g.fillStyle = '#ffffff';
    g.font = '900 52px Nunito, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(f.type, 119, 74);
    // the name, broken after _ . - so it fits in up to three lines
    g.textAlign = 'left';
    g.fillStyle = '#1d140a';
    g.font = '900 66px Nunito, sans-serif';
    const parts = f.title.split(/(?<=[_.\-])/), lines = [''];
    for (const p of parts) {
      const next = lines[lines.length - 1] + p;
      if (g.measureText(next).width > w - 70 && lines[lines.length - 1]) lines.push(p);
      else lines[lines.length - 1] = next;
    }
    lines.slice(0, 3).forEach((l, i) => g.fillText(l, 36, 190 + i * 82, w - 70));
    g.font = '800 40px Nunito, sans-serif';
    g.fillStyle = '#4a3318';
    g.fillText(f.size, 36, 452);
    f.tags.forEach((name, i) => {
      g.beginPath();
      g.arc(w - 50 - i * 46, 452, 17, 0, Math.PI * 2);
      g.fillStyle = (TAGS.find((t) => t.name === name) || {}).tint || '#555';
      g.fill();
    });
  }).tex;
}

// the file that rises out of the crate: a sheet of paper with a folded corner
function sheetTexture(f) {
  return canvasTexture(400, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.beginPath();
    g.moveTo(10, 10);
    g.lineTo(w - 90, 10);
    g.lineTo(w - 10, 90);
    g.lineTo(w - 10, h - 10);
    g.lineTo(10, h - 10);
    g.closePath();
    g.fillStyle = '#fbf7ee';
    g.fill();
    g.strokeStyle = '#8a7a60';
    g.lineWidth = 6;
    g.stroke();
    g.fillStyle = TYPE_COLOR[f.type] || '#555';
    g.fillRect(10, 130, w - 20, 90);
    g.fillStyle = '#ffffff';
    g.font = '900 64px Nunito, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(f.type, w / 2, 176);
    g.fillStyle = '#2a2a2a';
    g.font = '800 34px Nunito, sans-serif';
    g.fillText(f.title, w / 2, 290, w - 40);
    g.font = '700 30px Nunito, sans-serif';
    g.fillStyle = '#5a5a5a';
    g.fillText(f.size, w / 2, 344);
    g.fillStyle = '#dcd6c8';
    for (let i = 0; i < 3; i++) g.fillRect(50, 400 + i * 30, w - 100 - i * 60, 12);
  }).tex;
}

export function createGodown(ctx) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0e2a2c');
  scene.fog = new THREE.FogExp2(new THREE.Color('#1a3a3a'), 0.035);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 120);
  scene.add(new THREE.HemisphereLight('#e6f4f0', '#5a5040', 1.5));
  const sun = new THREE.DirectionalLight('#ffffff', 0.9);
  sun.position.set(3, 10, 6);
  scene.add(sun);
  const work = [0, 1].map(() => {
    const l = new THREE.PointLight('#fff1d6', 9, 11, 1.2);
    scene.add(l);
    return l;
  });

  // newest three go to the dock, the rest fill the grid row by row
  const order = FILES.map((f, i) => ({ f, i })).sort((a, b) => a.f.added - b.f.added);
  const dockSet = new Set(order.slice(0, 3).map((o) => o.i));
  const gridList = FILES.filter((f, i) => !dockSet.has(i));
  const rows = Math.ceil(gridList.length / COLS);
  const halfW = ((COLS - 1) * CX) / 2, backZ = -(rows - 1) * CZ;

  // concrete floor with yellow aisle lines
  const floorTex = canvasTexture(512, 512, (g, w, h) => stoneFill(g, w, h, '#8a8c84')).tex;
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(6, 6);
  const floorW = 2 * halfW + 9, floorD = -backZ + DOCK_Z + 10;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(floorW, floorD), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = (backZ + DOCK_Z) / 2;
  scene.add(floor);
  const paint = new THREE.MeshBasicMaterial({ color: '#d9b62c' });
  for (let c = 0; c <= COLS; c++) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.07, -backZ + CZ), paint);
    line.rotation.x = -Math.PI / 2;
    line.position.set(-halfW - CX / 2 + c * CX, 0.005, backZ / 2);
    scene.add(line);
  }
  for (let r = 0; r <= rows; r++) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(2 * halfW + CX, 0.07), paint);
    line.rotation.x = -Math.PI / 2;
    line.position.set(0, 0.005, CZ / 2 - r * CZ);
    scene.add(line);
  }

  // the loading dock with hazard stripes, and "NAYA MAAL" painted in front of it
  const stripes = canvasTexture(512, 64, (g, w, h) => {
    g.fillStyle = '#1b1b1b';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#e3b51e';
    for (let x = -64; x < w; x += 64) {
      g.beginPath();
      g.moveTo(x, h);
      g.lineTo(x + 32, 0);
      g.lineTo(x + 64, 0);
      g.lineTo(x + 32, h);
      g.fill();
    }
  }).tex;
  stripes.wrapS = THREE.RepeatWrapping;
  stripes.repeat.set(4, 1);
  const concrete = new THREE.MeshStandardMaterial({ color: '#9a9b94', roughness: 0.9 });
  const dock = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.25, 1.7), [concrete, concrete, concrete, concrete, new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.8 }), concrete]);
  dock.position.set(0, 0.125, DOCK_Z);
  scene.add(dock);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 0.6),
    new THREE.MeshBasicMaterial({
      transparent: true,
      map: canvasTexture(640, 120, (g, w, h) => {
        g.clearRect(0, 0, w, h);
        g.fillStyle = '#e3b51e';
        g.font = '900 92px Nunito, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('NAYA MAAL', w / 2, h / 2 + 4);
      }).tex,
    }),
  );
  sign.rotation.x = -Math.PI / 2;
  sign.position.set(0, 0.006, DOCK_Z + 1.35);
  scene.add(sign);

  // steel: columns, crane rails along the sides, the crane bridge, trolley, cable and hook
  const steel = new THREE.MeshStandardMaterial({ color: '#c9a227', metalness: 0.5, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: '#3c4246', metalness: 0.6, roughness: 0.5 });
  const railX = halfW + CX / 2 + 0.9, zMin = backZ - CZ, zMax = DOCK_Z + 1.2;
  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, zMax - zMin), dark);
    rail.position.set(s * railX, 4.4, (zMin + zMax) / 2);
    scene.add(rail);
    for (let z = zMax; z >= zMin; z -= 3) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.4, 0.22), dark);
      col.position.set(s * railX, 2.2, z);
      scene.add(col);
    }
  }
  const crane = new THREE.Group(); // moves along z
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(2 * railX + 0.2, 0.32, 0.36), steel);
  bridge.position.y = 4.65;
  crane.add(bridge);
  for (const lx of [-halfW / 2, halfW / 2]) {
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.22, 16, 1, true), dark);
    shade.position.set(lx, 4.3, 0);
    crane.add(shade);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), new THREE.MeshBasicMaterial({ color: '#fff4d8' }));
    bulb.position.set(lx, 4.2, 0);
    crane.add(bulb);
  }
  const trolley = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.26, 0.5), dark);
  trolley.position.y = 4.42;
  crane.add(trolley);
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1, 6), dark);
  crane.add(cable);
  const hook = new THREE.Group();
  const block = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.14), steel);
  hook.add(block);
  const claw = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.025, 8, 16, Math.PI * 1.3), dark);
  claw.position.y = -0.18;
  claw.rotation.z = Math.PI * 0.85;
  hook.add(claw);
  crane.add(hook);
  scene.add(crane);
  const craneAt = new THREE.Vector3(0, HOOK_UP, 0); // x of the trolley, hook height, z of the bridge
  function setCrane(x, hy, z) {
    craneAt.set(x, hy, z);
    crane.position.z = z;
    trolley.position.x = x;
    hook.position.set(x, hy, 0);
    cable.position.set(x, (4.3 + hy) / 2, 0);
    cable.scale.y = Math.max(0.05, 4.3 - hy);
  }
  setCrane(0, HOOK_UP, zMin); // parked at the back, out of the way

  const snow = makeSnow(250, new THREE.Box3(new THREE.Vector3(-halfW - 3, 0, zMin), new THREE.Vector3(halfW + 3, 6, zMax + 3)), '#e8efe6');
  scene.add(snow.obj);
  const bubbles = makeBubbles(25, { x0: -halfW - 2, x1: halfW + 2, y0: 0, y1: 6, z0: zMin, z1: zMax });
  scene.add(bubbles.obj);

  // ---------- crates ----------
  const woodTex = canvasTexture(256, 256, (g, w, h) => woodFill(g, w, h, '#9a7a4c')).tex;
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.85 });
  const palletMat = new THREE.MeshStandardMaterial({ color: '#5a4026', roughness: 0.9 });
  let gi = 0;
  const crates = FILES.map((f, i) => {
    const onDock = dockSet.has(i);
    const slot = onDock ? [...dockSet].indexOf(i) : gi++;
    const x = onDock ? (slot - 1) * 1.45 : -halfW + (slot % COLS) * CX, z = onDock ? DOCK_Z : -Math.floor(slot / COLS) * CZ;
    const baseY = onDock ? 0.25 : 0.12;
    const s = crateSize(f.bytes), h = s * 0.72;
    if (!onDock) {
      const pallet = new THREE.Mesh(new THREE.BoxGeometry(s + 0.18, 0.12, s + 0.18), palletMat);
      pallet.position.set(x, 0.06, z);
      scene.add(pallet);
    }
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.rotation.y = rand(-0.06, 0.06);
    const body = new THREE.Mesh(new THREE.BoxGeometry(s, h, s), woodMat);
    body.position.y = h / 2;
    body.userData.file = i;
    g.add(body);
    const band = new THREE.Mesh(new THREE.BoxGeometry(s + 0.02, 0.09, s + 0.02), new THREE.MeshStandardMaterial({ color: TYPE_COLOR[f.type] || '#555', roughness: 0.6 }));
    band.position.y = h * 0.5;
    g.add(band);
    const tex = lidTexture(f);
    const top = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.2, roughness: 0.8 });
    const hinge = new THREE.Group();
    hinge.position.set(0, h, -s / 2);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(s + 0.04, 0.05, s + 0.04), [woodMat, woodMat, top, woodMat, woodMat, woodMat]);
    lid.position.set(0, 0.025, s / 2);
    lid.userData.file = i;
    hinge.add(lid);
    g.add(hinge);
    scene.add(g);
    const item = {
      title: f.title,
      user: `${f.type} · ${f.size}`,
      note: `${f.added === 0 ? 'Aaj' : `${f.added} din pehle`} jodi\n${onDock ? 'Loading dock (naya maal)' : `Aisle ${String.fromCharCode(65 + Math.floor(slot / COLS))}, khaana ${(slot % COLS) + 1}`}`,
      tags: f.tags,
      labels: { user: 'Type · size', note: 'Kab aur kahan' },
    };
    return { f, item, g, body, lid, hinge, top, s, h, baseY, home: g.position.clone(), onDock, k: 0, want: 0, shown: false, sheet: null, hover: 0, dim: 0 };
  });

  // friends walk the aisles; click one to light only its crates
  const friends = TAGS.map((tg) => {
    const c = tg.make();
    c.group.scale.multiplyScalar(0.8);
    scene.add(c.group);
    const w = wanderer(c, { x0: -halfW, x1: halfW, z0: Math.max(backZ, -2.5), z1: 1.4 }, () => 0, 0.3);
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
    const n = filter ? FILES.filter((x) => x.tags.includes(filter)).length : 0;
    ctx.ui.toast(filter ? `${filter}: ${n} crate chamak rahe hain. Dobara click karo to sab wapas.` : 'Sab crate wapas.');
  }

  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);

  // ---------- state ----------
  let camX = 0, camZ = 1.2, camH = 6.2, camXWant = 0, camZWant = 1.2, camHWant = 6.2;
  let hovered = -1, srFocus = -1, open = -1;
  const craneFrom = craneAt.clone();
  let lookY = 0; // rises to the lifted crate while one is open
  const ray = new THREE.Raycaster();
  const hits = crates.flatMap((c) => [c.body, c.lid]);
  const tmp = new THREE.Vector3();
  const minZ = backZ - 0.5, maxZ = DOCK_Z + 0.4;
  const lookAtCrate = (c) => {
    camXWant = clamp(c.home.x, -halfW, halfW);
    camZWant = clamp(c.home.z, minZ, maxZ);
  };

  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return { file: h.object.userData.file };
    for (const fr of friends) if (ray.intersectObject(fr.c.group, true).length) return { friend: fr };
    return null;
  }
  function openCrate(i) {
    if (open === i) return;
    if (open >= 0) {
      const old = crates[open];
      old.want = 0;
      old.k = 0; // the crane can carry one crate: the last one drops straight back
      poseCrate(old);
      ctx.ui.hideScroll();
    }
    const c = crates[i];
    craneFrom.copy(craneAt);
    lookAtCrate(c);
    c.want = 1;
    c.shown = false;
    open = i;
  }
  function closeCrate() {
    if (open < 0) return;
    crates[open].want = 0;
    open = -1;
    ctx.ui.hideScroll();
  }

  // 0 = on its pallet, 1 = lifted, open, file out; closing runs it backwards
  function poseCrate(c) {
    const k = c.k, top = c.baseY + c.h + 0.24;
    const travel = easeInOut(smooth(0, 0.3, k)), down = smooth(0.3, 0.42, k), up = easeInOut(smooth(0.42, 0.65, k));
    const lift = up * (LIFT - c.baseY - c.h); // its lid ends at LIFT
    const hy = k < 0.42 ? lerp(HOOK_UP, top, down) : top + lift;
    setCrane(lerp(craneFrom.x, c.home.x, travel), hy, lerp(craneFrom.z, c.home.z, travel));
    c.g.position.set(c.home.x, c.baseY + lift, c.home.z);
    c.hinge.rotation.x = -1.9 * smooth(0.65, 0.8, k);
    const rise = smooth(0.8, 1, k);
    if (rise > 0) {
      if (!c.sheet) {
        c.sheet = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.8), new THREE.MeshBasicMaterial({ map: sheetTexture(c.f), transparent: true, side: THREE.DoubleSide, fog: false }));
        scene.add(c.sheet);
      }
      c.sheet.visible = true;
      c.sheet.position.set(c.home.x, c.g.position.y + c.h * 0.6 + rise * 0.75, c.home.z);
      c.sheet.lookAt(camera.position);
      c.sheet.scale.setScalar(0.3 + 0.7 * rise);
    } else if (c.sheet) c.sheet.visible = false;
  }

  function update(dt, t) {
    snow.update(dt, t);
    bubbles.update(dt, t);
    camX = lerp(camX, camXWant, Math.min(1, dt * 4));
    camZ = lerp(camZ, camZWant, Math.min(1, dt * 4));
    camH = lerp(camH, camHWant, Math.min(1, dt * 4));
    camera.position.set(camX + ctx.pointer.x * 0.3, camH, camZ + camH * 0.8 + ctx.pointer.y * 0.2);
    lookY = lerp(lookY, open >= 0 ? 2.0 : 0, Math.min(1, dt * 3));
    camera.lookAt(camX, lookY, camZ);
    camera.updateMatrixWorld();
    for (const [i, l] of work.entries()) l.position.set(camX + (i ? 2.2 : -2.2), 3.4, camZ - 0.6);

    for (const [i, c] of crates.entries()) {
      c.hover = lerp(c.hover, i === hovered || i === srFocus || i === open ? 1 : 0, Math.min(1, dt * 7));
      const match = !filter || c.f.tags.includes(filter);
      c.dim = lerp(c.dim, match ? 0 : 1, Math.min(1, dt * 5));
      c.top.emissiveIntensity = (0.2 + c.hover * 0.35 + (filter && match ? 0.3 : 0)) * (1 - 0.8 * c.dim);
      c.top.color.setScalar(1 - 0.55 * c.dim);
      const k0 = c.k;
      c.k = c.want ? Math.min(1, c.k + dt / (reduceMotion ? 0.2 : 1.6)) : Math.max(0, c.k - dt / (reduceMotion ? 0.15 : 0.9));
      if (c.k > 0 || k0 > 0) poseCrate(c);
      if (c.want && c.k > 0.95 && !c.shown) {
        c.shown = true;
        ctx.ui.showScroll(c.item, () => closeCrate());
      }
    }
    for (const fr of friends) {
      fr.w.update(dt, t);
      fr.label.position.copy(fr.c.group.position).add(tmp.set(0, 0.75, 0));
      const ls = 0.6 * (filter === fr.name ? 1.25 : 1);
      fr.label.scale.set(0.78 * ls, 0.25 * ls, 1);
    }

    // Jalraj circles over the spot you are looking at
    const g = pet.group, a = t * 0.35;
    g.position.set(camX + Math.sin(a) * 2.6, 1.6 + Math.sin(t * 0.9) * 0.12, camZ - 0.5 - Math.cos(a) * 1.8); // above the crates, below a lifted one
    g.rotation.y = -a + 0.2;
    pet.swimFreq = 0.8;
    pet.swimAmp = 0.1;
    pet.update(dt);
  }

  const pan = (dx, dz) => {
    camXWant = clamp(camXWant + dx, -halfW, halfW);
    camZWant = clamp(camZWant + dz, minZ, maxZ);
  };
  return {
    scene,
    camera,
    update,
    pointer(ndc) {
      const p = pick(ndc);
      hovered = p && p.file !== undefined ? p.file : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      const p = pick(ndc);
      if (!p) return;
      if (p.file !== undefined) openCrate(p.file);
      else setFilter(p.friend.name);
    },
    wheel(e) {
      camHWant = clamp(camHWant + e.deltaY * 0.005, 3.8, 9);
    },
    drag(dy, dx) {
      const k = (0.011 * camH) / 6;
      pan(-(dx || 0) * k, -dy * k);
    },
    key(e) {
      if (e.key === 'ArrowUp' || e.key === 'w') pan(0, -CZ);
      else if (e.key === 'ArrowDown' || e.key === 's') pan(0, CZ);
      else if (e.key === 'ArrowLeft' || e.key === 'a') pan(-CX, 0);
      else if (e.key === 'ArrowRight' || e.key === 'd') pan(CX, 0);
      else return false;
      return true;
    },
    escape() {
      if (open < 0) return false;
      closeCrate();
      return true;
    },
    enter() {
      camX = camXWant = 0;
      camZ = camZWant = 1.2;
      camH = camHWant = 6.2;
      ctx.setLockedUi(false, { back: true });
      const lab = (c, i) => ({
        label: `${c.onDock ? 'Naya maal' : 'Crate'}: ${c.f.title} (${c.f.type}, ${c.f.size})`,
        focus: () => {
          srFocus = i;
          lookAtCrate(c);
        },
        blur: () => (srFocus = -1),
        act: () => openCrate(i),
      });
      ctx.setSr(
        crates
          .map(lab)
          .sort((a, b) => b.label.startsWith('Naya') - a.label.startsWith('Naya'))
          .concat(friends.map((fr) => ({ label: `Dost ${fr.name}: sirf iske crate chamkao`, act: () => setFilter(fr.name) }))),
      );
    },
    exit() {
      closeCrate();
      ctx.setCursor('');
    },
  };
}
