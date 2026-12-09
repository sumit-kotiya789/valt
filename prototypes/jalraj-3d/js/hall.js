// Jalraj ka ghar: an underwater hall. Each item type is a room behind its own stone arch.
import * as THREE from 'three';
import { Shark } from './shark.js';
import { makeEmblem, pedestal } from './props.js';
import {
  clamp, lerp, smooth, easeInOut, fbm2, canvasTexture, stoneFill, carve, rockGeometry, rockMaterial, causticMaterial,
  makeSnow, makeBubbles, makeRays, makeKelp, makeCrab, makeHermit, makeSnail, wanderer, labelSprite, rand, reduceMotion,
} from './common.js';

export const ROOMS = [
  { id: 'fav', name: 'Khazana', sub: 'Favorites', glow: '#f0d79a', emblem: 'pearl', place: 'khazana' },
  { id: 'wallet', name: 'Tijori jahaaz', sub: 'Wallet', glow: '#e8a944', emblem: 'wheel', place: 'walletroom' },
  { id: 'note', name: 'Botal ghar', sub: 'Note', glow: '#8fd0ff', emblem: 'bottle', place: 'noteroom' },
  { id: 'file', name: 'Godown', sub: 'File', glow: '#ffaa70', emblem: 'crate', place: 'godown' },
  { id: 'login', name: 'Chaabi gufa', sub: 'Login', glow: '#5fe0c6', emblem: 'key', place: 'keyroom' },
  { id: 'env', name: 'Pandubbi', sub: 'Env set', glow: '#79e38a', emblem: 'periscope', place: 'pandubbi' },
  { id: 'custom', name: 'Karigar seep', sub: 'Custom', glow: '#b49cff', emblem: 'clam', place: 'karigar' },
  { id: 'exp', name: 'Ret-ghadi', sub: 'Expiring', glow: '#ff97ad', emblem: 'hourglass', place: 'retghadi' },
  { id: 'trash', name: 'Lava daraar', sub: 'Trash', glow: '#ff6331', emblem: 'lava', place: 'trash' },
];
export const TAGS = [
  { name: 'personal', tint: '#c63f32', make: () => makeCrab('#c63f32', 1.3), color: '#f3d3cd' },
  { name: 'Office', tint: '#7c6bd6', make: () => makeHermit('#7c6bd6', 1.25), color: '#ddd6fb' },
  { name: 'Bank', tint: '#d98d2f', make: () => makeSnail('#d98d2f', 1.2), color: '#f7e0bd' },
];

export function hallFloor(x, z) {
  const r = Math.hypot(x, z - 1);
  return 0.35 * (fbm2(x * 0.12, z * 0.12, 3) - 0.5) + 1.4 * smooth(8.5, 15, r);
}

export function createHall(ctx) {
  const scene = new THREE.Scene();
  const WATER = new THREE.Color('#0b4250');
  scene.background = new THREE.Color('#072f3a');
  scene.fog = new THREE.FogExp2(WATER, 0.034);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  const camBase = new THREE.Vector3(0, 3.3, 10.6), camLook = new THREE.Vector3(0, 1.7, -1.2);

  scene.add(new THREE.HemisphereLight('#a3e6ef', '#2d2619', 1.6));
  // soft light from the viewer's side, so the fronts of doors and friends are never in shadow
  const front = new THREE.DirectionalLight('#9fdcf0', 0.7);
  front.position.set(0, 5, 16);
  scene.add(front);
  const sun = new THREE.DirectionalLight('#d9fbff', 1.7);
  sun.position.set(4, 16, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 40 });
  scene.add(sun);
  const hoverLight = new THREE.PointLight('#ffffff', 0, 7, 1.6);
  scene.add(hoverLight);

  // floor
  const fg = new THREE.PlaneGeometry(90, 90, 120, 120);
  fg.rotateX(-Math.PI / 2);
  const fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) fp.setY(i, hallFloor(fp.getX(i), fp.getZ(i)));
  fg.computeVertexNormals();
  const floorMat = causticMaterial('#8b7f63', 0.6);
  const floor = new THREE.Mesh(fg, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  // rock walls around the hall
  const wallMat = rockMaterial('#4f5b5a');
  for (let i = 0; i < 26; i++) {
    const a = -Math.PI * 0.62 + (i / 25) * Math.PI * 1.24 + rand(-0.04, 0.04);
    const R = rand(12.2, 13.6), r = rand(1.6, 3.2);
    const x = Math.sin(a) * R, z = 1 - Math.cos(a) * R;
    const m = new THREE.Mesh(rockGeometry(r, i * 1.7, 0.36, 22), wallMat);
    m.position.set(x, hallFloor(x, z) + r * 0.4, z);
    m.scale.y = rand(1.1, 1.8);
    m.rotation.y = rand(0, 6);
    scene.add(m);
  }
  for (let i = 0; i < 14; i++) {
    const x = rand(-8, 8), z = rand(-2, 8);
    if (Math.hypot(x, z - 1.5) < 2.6) continue;
    const r = rand(0.15, 0.45);
    const m = new THREE.Mesh(rockGeometry(r, i + 40, 0.4, 14), wallMat);
    m.position.set(x, hallFloor(x, z) + r * 0.2, z);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }

  const kelp = makeKelp(70, (i) => {
    const a = -Math.PI * 0.7 + Math.random() * Math.PI * 1.4, R = rand(10.5, 13);
    const x = Math.sin(a) * R, z = 1 - Math.cos(a) * R;
    return { x, y: hallFloor(x, z) - 0.1, z };
  });
  scene.add(kelp.obj);
  const rays = makeRays(7, 9);
  scene.add(rays.obj);
  const snow = makeSnow(450, new THREE.Box3(new THREE.Vector3(-14, -0.5, -12), new THREE.Vector3(14, 9, 12)));
  scene.add(snow.obj);
  const bubbles = makeBubbles(50, { x0: -10, x1: 10, y0: -0.5, y1: 10, z0: -10, z1: 8 });
  scene.add(bubbles.obj);

  // ---------- doors ----------
  const archMat = rockMaterial('#66706b');
  const doors = [];
  const CEN = new THREE.Vector3(0, 0, 1.4), RAD = 8.6;
  ROOMS.forEach((room, i) => {
    const a = -1.2 + (i / (ROOMS.length - 1)) * 2.4;
    const x = CEN.x + Math.sin(a) * RAD, z = CEN.z - Math.cos(a) * RAD;
    const g = new THREE.Group();
    g.position.set(x, hallFloor(x, z) - 0.05, z);
    g.lookAt(CEN.x, g.position.y, CEN.z);
    for (const sx of [-1, 1]) {
      const pg = new THREE.CylinderGeometry(0.32, 0.42, 2.4, 14, 8);
      const p = pg.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const vx = p.getX(k), vy = p.getY(k), vz = p.getZ(k);
        const f = 1 + (fbm2(vx * 3 + i + sx, vy * 2.5 + vz * 3, 3) - 0.5) * 0.45;
        p.setXYZ(k, vx * f, vy, vz * f);
      }
      pg.computeVertexNormals();
      const pil = new THREE.Mesh(pg, archMat);
      pil.position.set(sx * 1.02, 1.2, 0);
      pil.castShadow = pil.receiveShadow = true;
      g.add(pil);
    }
    const tg = new THREE.TorusGeometry(1.02, 0.36, 12, 30, Math.PI);
    const tp = tg.attributes.position;
    for (let k = 0; k < tp.count; k++) {
      const vx = tp.getX(k), vy = tp.getY(k), vz = tp.getZ(k);
      const f = 1 + (fbm2(vx * 2.5 + i * 3, vy * 2.5 + vz * 2, 3) - 0.5) * 0.18;
      tp.setXYZ(k, vx * f, vy * f, vz * (1 + (f - 1) * 2));
    }
    tg.computeVertexNormals();
    const top = new THREE.Mesh(tg, archMat);
    top.position.y = 2.3;
    top.castShadow = true;
    g.add(top);

    const u = { uGlow: { value: new THREE.Color(room.glow) }, uHover: { value: 0 }, uTime: { value: 0 } };
    const og = new THREE.PlaneGeometry(1.6, 3.1);
    og.translate(0, 1.55, 0);
    const opening = new THREE.Mesh(
      og,
      new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uGlow; uniform float uHover, uTime; varying vec2 vUv;
          void main(){
            vec2 p = (vUv - vec2(0.5, 0.0)) * vec2(1.6, 3.1);
            bool inside = (p.y < 2.3 && abs(p.x) < 0.7) || length(p - vec2(0.0, 2.3)) < 0.7;
            if (!inside) discard;
            float d = length(vec2(p.x * 1.3, (p.y - 1.1) * 0.6));
            float sw = 0.5 + 0.5 * sin(atan(p.y - 1.3, p.x) * 3.0 + uTime * 0.7 + d * 5.0);
            vec3 col = mix(uGlow * (0.42 + 0.6 * uHover), vec3(0.0, 0.015, 0.03), smoothstep(0.0, 1.45, d));
            col += uGlow * sw * (0.05 + 0.08 * uHover) * (1.0 - smoothstep(0.0, 1.3, d));
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    opening.position.z = -0.12;
    g.add(opening);

    const signTex = canvasTexture(768, 208, (c, w, h) => {
      // dark slate, glowing inlaid letters: the name in cream, the type in the room's own colour
      stoneFill(c, w, h, '#4f5956');
      carve(c, room.name, w / 2, h * 0.42, 72, { color: '#f6ebcd', lip: 'rgba(0,0,0,0.6)' });
      carve(c, room.sub, w / 2, h * 0.78, 36, { family: 'Nunito, sans-serif', weight: 800, color: room.glow, lip: 'rgba(0,0,0,0.6)' });
    }).tex;
    const stone = new THREE.MeshStandardMaterial({ color: '#7d857f', roughness: 0.92 });
    const faceMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.9, emissive: '#ffffff', emissiveMap: signTex, emissiveIntensity: 0.45 });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.54, 0.14), [stone, stone, stone, stone, faceMat, stone]);
    sign.position.set(0, 3.98, 0.12);
    sign.rotation.x = 0.08;
    sign.castShadow = true;
    g.add(sign);

    const ped = pedestal(i + 2);
    ped.position.set(0, 0.12, 1.25);
    g.add(ped);
    const em = makeEmblem(room.emblem);
    const emHolder = new THREE.Group();
    emHolder.position.set(0, 0.78, 1.25);
    emHolder.add(em);
    g.add(emHolder);

    const hit = new THREE.Mesh(new THREE.BoxGeometry(2.8, 4.6, 2.6), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(0, 2.2, 0.6);
    hit.userData.door = i;
    g.add(hit);
    scene.add(g);
    doors.push({ room, g, u, faceMat, emHolder, em, hit, sign, hover: 0, shake: 0 });
  });

  // ---------- Jalraj's bed and Jalraj ----------
  const bedPos = new THREE.Vector3(0, hallFloor(0, 1.4), 1.4);
  const bed = new THREE.Mesh(rockGeometry(1, 77, 0.18, 30), rockMaterial('#5a6662'));
  bed.scale.set(1.7, 0.32, 1.25);
  bed.position.copy(bedPos);
  bed.receiveShadow = true;
  scene.add(bed);
  const anemone = new THREE.MeshStandardMaterial({ color: '#e46f8a', roughness: 0.6, emissive: '#5a1222', emissiveIntensity: 0.3 });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.035, rand(0.25, 0.45), 6), anemone);
    t.position.set(bedPos.x + Math.cos(a) * 1.55, bedPos.y + 0.12, bedPos.z + Math.sin(a) * 1.15);
    t.rotation.set(rand(-0.3, 0.3), 0, rand(-0.3, 0.3));
    scene.add(t);
  }
  const pet = new Shark({ pet: 1, chest: false });
  scene.add(pet.group);
  const restPos = new THREE.Vector3(0, bedPos.y + 0.62, 1.4);
  const restYaw = Math.atan2(-1, 0.55);
  pet.group.position.copy(restPos);
  pet.group.rotation.y = restYaw;
  const lap = { on: false, t: 0, dur: 12, end: 0 };
  const LAPC = new THREE.Vector3(0, 2.7, 0.6), LAPR = 5.4;
  const lapStart = new THREE.Vector3(LAPC.x + LAPR, LAPC.y, LAPC.z);
  function lapPos(u, out) {
    if (u < 0.12) return out.lerpVectors(restPos, lapStart, easeInOut(u / 0.12));
    if (u < 0.88) {
      const a = ((u - 0.12) / 0.76) * Math.PI * 2;
      return out.set(LAPC.x + Math.cos(a) * LAPR, LAPC.y + Math.sin(a * 2) * 0.45, LAPC.z - Math.sin(a) * LAPR);
    }
    return out.lerpVectors(lapStart, restPos, easeInOut((u - 0.88) / 0.12));
  }

  // ---------- tag friends ----------
  const friends = TAGS.map((tg, i) => {
    const c = tg.make();
    c.group.traverse((o) => o.isMesh && (o.castShadow = true));
    scene.add(c.group);
    const w = wanderer(c, { x0: -4.6, x1: 4.6, z0: 3.6, z1: 7.4 }, hallFloor, 0.3 + i * 0.05);
    const label = labelSprite(tg.name, tg.color);
    scene.add(label);
    return { tg, c, w, label, i };
  });

  // ---------- interaction ----------
  const ray = new THREE.Raycaster();
  let hovered = -1, flying = null, srFocus = -1;
  const hits = doors.map((d) => d.hit);
  function pick(ndc) {
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits, false)[0];
    if (h) return { door: h.object.userData.door };
    for (const f of friends) if (ray.intersectObject(f.c.group, true).length) return { friend: f };
    return null;
  }
  function openDoor(i) {
    const d = doors[i];
    if (!d.room.place) {
      d.shake = 1;
      ctx.ui.toast(`${d.room.name} (${d.room.sub}): ye kamra agle phase mein banega. Abhi ${ROOMS.filter((r) => r.place).map((r) => r.name).join(', ')} khule hain.`);
      return;
    }
    if (flying) return;
    const front = new THREE.Vector3(0, 1.6, 1.6).applyMatrix4(d.g.matrixWorld);
    const inside = new THREE.Vector3(0, 1.5, -1).applyMatrix4(d.g.matrixWorld);
    flying = { t: 0, from: camera.position.clone(), look0: camLook.clone(), front, inside, place: d.room.place };
  }

  function update(dt, t) {
    floorMat.userData.uTime.value = t;
    kelp.update(dt, t);
    rays.update(dt, t);
    snow.update(dt, t);
    bubbles.update(dt, t);

    for (const [i, d] of doors.entries()) {
      const want = i === hovered || i === srFocus ? 1 : 0;
      d.hover = lerp(d.hover, want, Math.min(1, dt * 6));
      d.u.uHover.value = d.hover;
      d.u.uTime.value = t;
      d.faceMat.emissiveIntensity = 0.45 + d.hover * 0.4;
      d.em.rotation.y += dt * (0.3 + d.hover * 1.2);
      d.emHolder.position.y = 0.78 + Math.sin(t * 1.2 + i) * 0.04 + d.hover * 0.12;
      d.shake = Math.max(0, d.shake - dt * 2);
      d.sign.rotation.z = Math.sin(t * 30) * 0.04 * d.shake;
      if (d.em.userData.core) d.em.userData.core.material.emissiveIntensity = 1.8 + Math.sin(t * 3 + i) * 0.5;
    }
    const hi = hovered >= 0 ? hovered : srFocus;
    if (hi >= 0) {
      hoverLight.color.set(doors[hi].room.glow);
      hoverLight.position.copy(new THREE.Vector3(0, 1.6, 1.4).applyMatrix4(doors[hi].g.matrixWorld));
    }
    hoverLight.intensity = lerp(hoverLight.intensity, hi >= 0 ? 9 : 0, Math.min(1, dt * 5));

    // Jalraj: rests, and after 5 s of nobody doing anything he swims one lap of the house
    const now = performance.now() / 1000;
    const idle = Math.min(ctx.idleFor(), now - lap.end);
    if (!lap.on && idle > 5 && !flying && !reduceMotion) {
      lap.on = true;
      lap.t = 0;
    }
    const g = pet.group;
    if (lap.on) {
      lap.t += dt / lap.dur;
      const u = Math.min(1, lap.t);
      lapPos(u, g.position);
      const ahead = lapPos(Math.min(1, u + 0.01), new THREE.Vector3());
      const dir = ahead.sub(g.position);
      if (dir.lengthSq() > 1e-6) {
        let want = Math.atan2(-dir.z, dir.x), d = Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y));
        g.rotation.y += d * Math.min(1, dt * 5);
        g.rotation.x = lerp(g.rotation.x, clamp(-d * 2, -0.4, 0.4), Math.min(1, dt * 3));
      }
      pet.swimFreq = 1.5;
      pet.swimAmp = 0.17;
      if (lap.t >= 1) {
        lap.on = false;
        lap.end = now;
      }
    } else {
      g.position.lerp(restPos, Math.min(1, dt * 2));
      g.position.y = restPos.y + Math.sin(t * 1.3) * 0.05;
      let d = Math.atan2(Math.sin(restYaw - g.rotation.y), Math.cos(restYaw - g.rotation.y));
      g.rotation.y += d * Math.min(1, dt * 2);
      g.rotation.x = lerp(g.rotation.x, 0, Math.min(1, dt * 2));
      pet.swimFreq = 0.55;
      pet.swimAmp = 0.07;
    }
    pet.update(dt);

    for (const f of friends) {
      f.w.update(dt, t);
      f.label.position.copy(f.c.group.position).add(new THREE.Vector3(0, 0.95 + f.i * 0.02, 0));
    }

    // camera: gentle drift, or flying into a door
    if (flying) {
      flying.t += dt / (reduceMotion ? 0.2 : 1.4);
      const u = easeInOut(clamp(flying.t, 0, 1));
      camera.position.lerpVectors(flying.from, flying.front, u);
      camera.lookAt(flying.look0.clone().lerp(flying.inside, u));
      if (flying.t > 0.82 && !flying.done) {
        flying.done = true;
        ctx.go(flying.place);
      }
    } else {
      camera.position.set(camBase.x + ctx.pointer.x * 0.5 + Math.sin(t * 0.15) * 0.3, camBase.y + ctx.pointer.y * 0.25, camBase.z);
      camera.lookAt(camLook);
    }
  }

  return {
    scene,
    camera,
    update,
    pointer(ndc) {
      const p = flying ? null : pick(ndc);
      hovered = p && p.door !== undefined ? p.door : -1;
      ctx.setCursor(p ? 'pointer' : '');
    },
    click(ndc) {
      if (flying) return;
      const p = pick(ndc);
      if (!p) return;
      if (p.door !== undefined) openDoor(p.door);
      else if (p.friend) {
        p.friend.w.hop();
        ctx.ui.toast(`${p.friend.tg.name}: is dost ke saath ke items yahan filter honge (agla phase).`);
      }
    },
    enter() {
      flying = null;
      hovered = -1;
      ctx.setLockedUi(false, { back: false });
      ctx.setSr(
        doors.map((d, i) => ({
          label: `${d.room.name} (${d.room.sub}) mein jao`,
          focus: () => (srFocus = i),
          blur: () => (srFocus = -1),
          act: () => openDoor(i),
        })),
      );
    },
    exit() {
      srFocus = -1;
      ctx.setCursor('');
    },
  };
}
