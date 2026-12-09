/**
 * Heera, the vault's sea turtle: a small physics body that swims around the screen, and the
 * bus the app uses to make him react. Ocean.tsx runs the frame loop and writes transforms (no
 * animation library). Nothing here ever sees vault data.
 */

export type Mood = 'idle' | 'watch' | 'think' | 'no' | 'happy' | 'hide' | 'sleep' | 'dizzy';

export interface Body {
  x: number; // centre, px
  y: number;
  vx: number; // px/s
  vy: number;
  dir: number; // heading he wants while roaming, rad
  spin: number; // deg/s, from shakes and celebrations
  rot: number; // deg, spin so far (settles back upright)
}

export interface World {
  w: number;
  h: number;
  /** Swim to this point and stay (unlock screen, loader orbit). */
  target: { x: number; y: number } | null;
  /** Roaming leans toward this area (the home screen aquarium). */
  home: { x: number; y: number; w: number; h: number } | null;
  /** px/s², from tilting the phone. */
  gravity: { x: number; y: number };
  speed: number; // cruise speed, px/s
}

const EDGE = 70; // px from a screen edge where he starts turning back
/** How fast velocity relaxes toward what he wants (1/s). Lower = more glide after a kick. */
const GRIP = 1.2;

/** Smallest signed difference a - b, in (-180, 180]. */
export const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

function turnToward(a: number, b: number, max: number) {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + Math.max(-max, Math.min(max, d));
}

/** One physics step. Pure: same inputs, same output (rand is the only noise). */
export function step(b: Body, dt: number, w: World, rand: () => number): Body {
  let ax = w.gravity.x;
  let ay = w.gravity.y;
  let dir = b.dir;
  if (w.target) {
    // arrive: full speed far away, easing to a stop on the spot
    const dx = w.target.x - b.x;
    const dy = w.target.y - b.y;
    const d = Math.hypot(dx, dy) || 1;
    const want = Math.min(w.speed * 3, d * 2.5);
    ax += ((dx / d) * want - b.vx) * 3;
    ay += ((dy / d) * want - b.vy) * 3;
    dir = Math.atan2(b.vy, b.vx);
  } else {
    dir += (rand() - 0.5) * 2.4 * dt; // wander
    const home = w.home;
    const away =
      home && (b.x < home.x || b.x > home.x + home.w || b.y < home.y || b.y > home.y + home.h);
    const near = b.x < EDGE || b.x > w.w - EDGE || b.y < EDGE || b.y > w.h - EDGE;
    if (away)
      dir = turnToward(
        dir,
        Math.atan2(home.y + home.h / 2 - b.y, home.x + home.w / 2 - b.x),
        0.8 * dt,
      );
    if (near) dir = turnToward(dir, Math.atan2(w.h / 2 - b.y, w.w / 2 - b.x), 2.5 * dt);
    // turtles cruise mostly sideways: vertical intent is halved
    ax += (Math.cos(dir) * w.speed - b.vx) * GRIP;
    ay += (Math.sin(dir) * w.speed * 0.5 - b.vy) * GRIP;
  }
  let vx = b.vx + ax * dt;
  let vy = b.vy + ay * dt;
  let x = b.x + vx * dt;
  let y = b.y + vy * dt;
  // the screen is the tank: bounce softly off its glass
  if (x < 0 || x > w.w) {
    x = Math.max(0, Math.min(w.w, x));
    vx = -vx * 0.4;
  }
  if (y < 0 || y > w.h) {
    y = Math.max(0, Math.min(w.h, y));
    vy = -vy * 0.4;
  }
  const spin = b.spin * Math.exp(-1.6 * dt);
  let rot = b.rot + spin * dt;
  if (Math.abs(spin) < 40) rot -= wrapDeg(rot) * Math.min(1, 4 * dt); // come back upright
  return { x, y, vx, vy, dir, spin, rot };
}

// ------------------------------------------------------------------ the bus

export interface HeeraState {
  base: Mood; // set by the screen (watching the password, thinking while unlocking...)
  flash: Mood | null; // a short reaction on top
  text: string; // speech bubble, '' = none
  anchor: HTMLElement | null; // swim here and stay
  shatter: { x: number; y: number; id: number } | null;
  typed: number; // how many characters of the password are typed (Jalraj's chains tighten with each)
}

type Kick = { vx: number; vy: number; spin: number };
let state: HeeraState = {
  base: 'idle',
  flash: null,
  text: '',
  anchor: null,
  shatter: null,
  typed: 0,
};
const subs = new Set<() => void>();
let kicks: Kick[] = [];
const timers: Record<'flash' | 'text', ReturnType<typeof setTimeout> | undefined> = {
  flash: undefined,
  text: undefined,
};
const set = (p: Partial<HeeraState>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

const ROASTS = [
  'Galat. Ye chaabi kisi aur peti ki hai.',
  'Naa. Dobara soch.',
  'Phir galat? Daant dikhaun? 🦈',
  'Ek aur galti, aur main kinare pe aa jaunga.',
  'Caps Lock dekho... ya dimaag ka lock?',
  'Yeh toh pados wale ka password lag raha hai.',
  'Peti has rahi hai. Dobara try karo.',
  'Arre, chaabi ulti laga di kya?',
  'Paani garam ho raha hai. Soch ke likho.',
];
let lastRoast = -1;
/** He starts watching the password through his magnifying glass. */
const PEEKS = [
  'Haan, likh. Main gin raha hoon.',
  'Ek-ek akshar gin raha hoon.',
  'Zanjeer aur kas rahi hai... soch le.',
  'Dhire likh. Main padh nahi raha. Sach mein. 👀',
];

export const heera = {
  get: () => state,
  on(fn: () => void) {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
  /** The mood a screen holds until it sets another. */
  base(m: Mood) {
    if (state.base === m) return;
    // the first key of a fresh password (not the retry after a roast, which keeps its line)
    if (m === 'watch' && state.base === 'idle' && !state.text)
      heera.say(PEEKS[Math.floor(Math.random() * PEEKS.length)]!, 2600);
    set({ base: m });
  },
  /** A reaction for `ms`, then back to the base mood. */
  flash(m: Mood, ms: number) {
    clearTimeout(timers.flash);
    set({ flash: m });
    timers.flash = setTimeout(() => set({ flash: null }), ms);
  },
  say(text: string, ms = 3200) {
    clearTimeout(timers.text);
    set({ text });
    timers.text = setTimeout(() => set({ text: '' }), ms);
  },
  anchor(el: HTMLElement | null) {
    if (state.anchor !== el) set({ anchor: el });
  },
  /** The password field's length (never its text): the 3D guard's chains tighten as it grows. */
  typing(n: number) {
    if (state.typed !== n) set({ typed: n });
  },
  kick(vx: number, vy: number, spin = 0) {
    kicks.push({ vx, vy, spin });
  },
  takeKicks(): Kick[] {
    const k = kicks;
    kicks = [];
    return k;
  },
  /** Glass breaks from this point (the lock button). */
  shatter(x: number, y: number) {
    set({ shatter: { x, y, id: Date.now() } });
  },
  shattered() {
    set({ shatter: null });
  },
  /** A wrong password: shake the head and roast (with real advice from the third miss). */
  roast(misses: number) {
    let i = Math.floor(Math.random() * ROASTS.length);
    if (i === lastRoast) i = (i + 1) % ROASTS.length;
    lastRoast = i;
    heera.flash('no', 1400);
    heera.say(
      misses >= 3
        ? 'Bas! Teesri baar. Caps Lock dekho, ya "recovery key" use karo. 🔑'
        : ROASTS[i]!,
      4200,
    );
  },
  celebrate(text?: string) {
    heera.flash('happy', 1600);
    heera.kick(0, -140, 540);
    if (text) heera.say(text, 2800);
  },
};
