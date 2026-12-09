// The 3D engine: one WebGL renderer, the places (built on first visit), and a frame loop that stays sharp and
// spares the battery. Loaded on demand (World.tsx imports it lazily), so three.js never weighs on the 2D app.
import * as THREE from 'three';
import { createHall } from './hall.ts';
import type { Place } from './bus.ts';
import type { Ctx, MoodState, PlaceView } from './place.ts';
import { createShore } from './shore.ts';
import { createRoom } from './rooms/index.ts';

export interface Engine {
  go(place: Place): void;
  mood(m: MoodState): void;
  dispose(): void;
}
export interface Hooks {
  /** Where Jalraj's speech bubble goes, in CSS pixels; null hides it. */
  bubble(at: { x: number; y: number } | null): void;
  /** The scene's status line ("3 / 9"), or null; called only when it changes. */
  status(text: string | null): void;
  /** The GPU dropped the context (driver reset, too many apps): the app falls back to the 2D view. */
  lost(): void;
}

const MAX_FPS = 30; // ponytail: a fixed 30 fps cap halves GPU work and sea motion still looks smooth; raise for a 60 fps mode
const IDLE_FPS = 12; // after a while with no input, the water keeps moving but slower

export function startEngine(
  canvas: HTMLCanvasElement,
  base: Omit<Ctx, 'pointer' | 'idleFor' | 'setCursor'>,
  hooks: Hooks,
): Engine {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  // Always the screen's own sharpness (up to 2x): never a lower resolution, so nothing goes blurry.
  // Phones pay for that by drawing without shadows instead.
  const phone = matchMedia('(pointer: coarse)').matches;
  renderer.shadowMap.enabled = !phone;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  let lastInput = performance.now();
  const pointer = new THREE.Vector2();
  const ctx: Ctx = {
    ...base,
    pointer,
    idleFor: () => (performance.now() - lastInput) / 1000,
    setCursor: (c) => (canvas.style.cursor = c),
  };

  const makers: Record<'shore' | 'hall', (c: Ctx) => PlaceView> = {
    shore: createShore,
    hall: createHall,
  };
  const places: Partial<Record<'shore' | 'hall', PlaceView>> = {};
  let current: PlaceView | null = null;
  let away = false;
  const size = { w: 1, h: 1 };

  function fit(p: PlaceView) {
    p.camera.aspect = size.w / size.h;
    // tall phone screens: keep the same width of the scene in view rather than cropping its sides
    const baseFov = (p.camera.userData.baseFov as number | undefined) ?? p.camera.fov;
    p.camera.userData.baseFov = baseFov;
    const minAspect = (p.camera.userData.minAspect as number | undefined) ?? 1.2;
    if (p.camera.aspect < minAspect) {
      const h = Math.tan(THREE.MathUtils.degToRad(baseFov / 2)) * (minAspect / p.camera.aspect);
      p.camera.fov = Math.min(92, THREE.MathUtils.radToDeg(2 * Math.atan(h)));
    } else p.camera.fov = baseFov;
    p.camera.updateProjectionMatrix();
  }
  function resize() {
    const r = canvas.getBoundingClientRect();
    size.w = Math.max(1, r.width);
    size.h = Math.max(1, r.height);
    renderer.setSize(size.w, size.h, false);
    if (current) fit(current);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  let shownStatus: string | null = null;
  const setStatus = (s: string | null) => {
    if (s !== shownStatus) hooks.status((shownStatus = s));
  };

  // a room is built for one view and one set of items; it is rebuilt when either changes
  let room: { key: string; view: PlaceView } | null = null;
  function roomPlace() {
    const pick = ctx.room();
    if (!pick) return null;
    const key = JSON.stringify(pick) + '|' + JSON.stringify(ctx.items());
    if (room?.key !== key) {
      if (room) disposeScene(room.view.scene);
      room = { key, view: createRoom(ctx, pick) };
    }
    return room.view;
  }

  function go(name: Place) {
    const wasAway = away;
    away = name === 'away';
    if (name === 'away') {
      hooks.bubble(null);
      setStatus(null);
      return;
    }
    let p: PlaceView | null;
    if (name === 'room') p = roomPlace();
    else {
      p = places[name] ?? null;
      if (!p) {
        p = makers[name](ctx);
        places[name] = p;
      }
    }
    if (!p) return;
    // back from a list to the same place still re-enters it: the hall's camera has flown into a door
    // and must come back out
    if (p === current && !wasAway) return;
    if (p !== current) {
      current?.exit?.();
      current = p;
      fit(p);
    }
    p.enter?.();
  }

  // input: parallax follows the pointer anywhere; hover and click only reach the canvas where no panel covers it
  const ndc = (e: PointerEvent) =>
    new THREE.Vector2((e.clientX / size.w) * 2 - 1, -(e.clientY / size.h) * 2 + 1);
  const onMove = (e: PointerEvent) => {
    lastInput = performance.now();
    pointer.copy(ndc(e));
  };
  const onKey = () => (lastInput = performance.now());
  // a press that moves becomes a drag (a swipe on phones); one that stays put is a click
  let down: { x0: number; y0: number; x: number; y: number } | null = null;
  const onCanvasMove = (e: PointerEvent) => {
    if (down) {
      current?.drag?.(e.clientX - down.x, e.clientY - down.y);
      down.x = e.clientX;
      down.y = e.clientY;
    } else current?.pointer?.(ndc(e));
  };
  const onDown = (e: PointerEvent) => {
    down = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  const onUp = (e: PointerEvent) => {
    const moved = down ? Math.abs(e.clientX - down.x0) + Math.abs(e.clientY - down.y0) : 99;
    down = null;
    current?.release?.();
    if (moved > 8 || away) return;
    current?.pointer?.(ndc(e));
    current?.click?.(ndc(e));
  };
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('keydown', onKey);
  canvas.addEventListener('pointermove', onCanvasMove);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  const onWheel = (e: WheelEvent) => {
    lastInput = performance.now();
    current?.wheel?.(e.deltaY);
  };
  canvas.addEventListener('wheel', onWheel, { passive: true });
  const onLost = (e: Event) => {
    e.preventDefault();
    hooks.lost();
  };
  canvas.addEventListener('webglcontextlost', onLost);

  // the frame loop: capped, slower when idle, paused while a panel covers the world
  const bubbleAt = new THREE.Vector3();
  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const fps = (now - lastInput) / 1000 > 20 ? IDLE_FPS : MAX_FPS;
    if (now - last < 1000 / fps - 4 || away || !current) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    current.update(dt, now / 1000);
    renderer.render(current.scene, current.camera);
    if (current.bubble(bubbleAt) && bubbleAt.z < 1)
      hooks.bubble({ x: (bubbleAt.x * 0.5 + 0.5) * size.w, y: (-bubbleAt.y * 0.5 + 0.5) * size.h });
    else hooks.bubble(null);
    setStatus(current.status?.() ?? null);
  });

  return {
    go,
    mood: (m) => places.shore?.mood?.(m),
    dispose() {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      removeEventListener('pointermove', onMove);
      removeEventListener('keydown', onKey);
      canvas.removeEventListener('pointermove', onCanvasMove);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onLost);
      for (const p of Object.values(places)) if (p) disposeScene(p.scene);
      if (room) disposeScene(room.view.scene);
      renderer.dispose();
    },
  };
}

function disposeScene(scene: THREE.Scene) {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
  });
}
