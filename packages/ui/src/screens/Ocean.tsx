/**
 * The sea behind the app and Heera swimming in it. One frame loop writes transforms straight
 * to the DOM (no React render per frame, no animation library). Stops when Heera sleeps (a
 * minute without input), when the app is hidden, and entirely when animations are off.
 */
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type Ref,
} from 'react';
import { heera, step, type Body, type World } from '../heera.ts';
import { useApp } from '../state.tsx';
import { cx, motionMs } from '../ui.tsx';

const W = 100; // Heera's box, px (the SVG viewBox is 140 x 90)
const H = 64;
const K = W / 140; // viewBox units to px

/** Nothing of the app is under this point: Heera shows at full strength there. */
function openWater(x: number, y: number) {
  const el = document.elementFromPoint(x, y);
  return !el || el.matches('html, body, #root, #root > *, [data-sea]');
}

export function Ocean() {
  const { prefs, platform } = useApp();
  const s = useSyncExternalStore(heera.on, heera.get);
  const [still, setStill] = useState(true);
  const [sleeping, setSleeping] = useState(false);
  const node = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const sea = useRef<HTMLDivElement>(null);
  const pupil = useRef<SVGGElement>(null);
  const zoom = useRef<SVGGElement>(null);
  const roam = useRef(prefs.roam);
  roam.current = prefs.roam;

  // Animations off (our switch, OS reduced motion, Android "remove animations"): a still picture.
  useEffect(() => {
    const check = () => setStill(!prefs.motion || motionMs('base') === 0);
    check();
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    mq.addEventListener('change', check);
    const mo = new MutationObserver(check);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      mq.removeEventListener('change', check);
      mo.disconnect();
    };
  }, [prefs.motion]);

  // still: park at the anchor (unlock screen) or in the bottom corner
  useEffect(() => {
    if (!still) return;
    const place = () => {
      const r = s.anchor?.getBoundingClientRect();
      const x = r ? r.left + r.width / 2 : innerWidth - 90;
      const y = r ? r.top + r.height / 2 : innerHeight - 80;
      node.current!.style.transform = `translate3d(${Math.round(x - W / 2)}px, ${Math.round(y - H / 2)}px, 0)`;
      node.current!.style.opacity = s.anchor || openWater(x, y) ? '1' : roam.current ? '0.22' : '0';
      bubble.current!.style.transform = `translate3d(${x}px, ${y - H / 2}px, 0)`;
    };
    place();
    const tm = setTimeout(place, 400); // after the screen transition
    addEventListener('resize', place);
    return () => {
      clearTimeout(tm);
      removeEventListener('resize', place);
    };
  }, [still, s.anchor]);

  // swimming
  useEffect(() => {
    if (still) return;
    const el = node.current!;
    const say = bubble.current!;
    let b: Body = {
      x: innerWidth * 0.75,
      y: innerHeight * 0.65,
      vx: -60,
      vy: 0,
      dir: Math.PI,
      spin: 0,
      rot: 0,
    };
    let raf = 0;
    let last = 0;
    let left = true;
    let probe = 0;
    let rectAt = 0;
    let homeAt = 0;
    let stroke = '';
    let anchorPt: { x: number; y: number } | null = null;
    let home: World['home'] = null;
    let gravity = { x: 0, y: 0 };
    let pointer = { x: 0, y: 0, at: 0, mouse: false };
    let goto = { x: 0, y: 0, until: 0 }; // a click: swim there for 2 s, then roam again
    let active = performance.now();
    const minFrame = platform.kind === 'android' ? 30 : 0; // ~30 fps on phones: battery

    const sleep = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      setSleeping(true);
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < minFrame) return;
      const dt = Math.min(now - last, 50) / 1000;
      last = now;
      const st = heera.get();
      if (!st.anchor && now - active > 60_000) return sleep();
      for (const k of heera.takeKicks()) {
        b.vx += k.vx;
        b.vy += k.vy;
        b.spin += k.spin;
      }
      if (!st.anchor) anchorPt = null;
      else if (!anchorPt || now - rectAt > 300) {
        const r = st.anchor.getBoundingClientRect();
        anchorPt = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        rectAt = now;
      }
      if (now - homeAt > 1000) {
        homeAt = now;
        const r = document.querySelector('[data-heera-home]')?.getBoundingClientRect();
        home =
          r && r.width > W && r.height > H
            ? { x: r.left + W / 2, y: r.top + H / 2, w: r.width - W, h: r.height - H }
            : null;
      }
      const mood = st.flash ?? st.base;
      let target = anchorPt;
      if (now < goto.until && mood !== 'think') {
        target = { x: goto.x + (b.x < goto.x ? -30 : 30), y: goto.y }; // head toward the click
      } else if (target && mood === 'think') {
        // the loader: laps around his spot while the password is checked
        const a = now / 550;
        target = { x: target.x + Math.cos(a) * 64, y: target.y + Math.sin(a) * 24 };
      } else if (
        !target &&
        pointer.mouse &&
        now - pointer.at > 2500 &&
        now - pointer.at < 9000 &&
        Math.hypot(pointer.x - b.x, pointer.y - b.y) < 320
      ) {
        // the mouse has rested nearby: come and have a look
        target = { x: pointer.x + (b.x < pointer.x ? -90 : 90), y: pointer.y };
      }
      b = step(
        b,
        dt,
        {
          w: innerWidth,
          h: innerHeight,
          target,
          home,
          gravity,
          speed: now < goto.until ? 170 : anchorPt ? 120 : 50,
        },
        Math.random,
      );
      if (b.vx < -10) left = true;
      else if (b.vx > 10) left = false;
      const pitch = Math.max(
        -28,
        Math.min(28, (Math.atan2(b.vy, Math.abs(b.vx) + 1) * 180) / Math.PI),
      );
      const bob = Math.sin(now / 650) * 3;
      // whole pixels: a fractional offset makes the browser resample him (blurry)
      el.style.transform = `translate3d(${Math.round(b.x - W / 2)}px, ${Math.round(b.y - H / 2 + bob)}px, 0) rotate(${(left ? -pitch : pitch) + b.rot}deg) scaleX(${left ? -1 : 1})`;
      const sp = Math.hypot(b.vx, b.vy);
      const next = mood === 'think' ? '0.4s' : sp > 140 ? '0.45s' : sp > 35 ? '0.9s' : '1.6s';
      if (next !== stroke) el.style.setProperty('--stroke', (stroke = next));
      if (pointer.at && pupil.current) {
        const gx = pointer.x - (b.x + (left ? -51 : 51) * K);
        const gy = pointer.y - (b.y - 9 * K);
        const d = Math.hypot(gx, gy) || 1;
        pupil.current.setAttribute(
          'transform',
          `translate(${((gx / d) * 1.8 * (left ? -1 : 1)).toFixed(2)} ${((gy / d) * 1.8).toFixed(2)})`,
        );
      }
      if (now - probe > 400) {
        probe = now;
        el.style.opacity = st.anchor || openWater(b.x, b.y) ? '1' : roam.current ? '0.22' : '0';
      }
      const hx = Math.max(110, Math.min(innerWidth - 110, b.x + (left ? -40 : 40) * K));
      say.style.transform = `translate3d(${Math.round(hx)}px, ${Math.round(Math.max(70, b.y - H / 2 + bob - 4))}px, 0)`;
    };
    const wake = () => {
      active = performance.now();
      if (raf || document.visibilityState !== 'visible') return;
      setSleeping(false);
      last = 0;
      raf = requestAnimationFrame(tick);
    };
    const onMove = (e: PointerEvent) => {
      pointer = {
        x: e.clientX,
        y: e.clientY,
        at: performance.now(),
        mouse: e.pointerType === 'mouse',
      };
      wake();
    };
    const onDown = (e: PointerEvent) => {
      onMove(e);
      goto = { x: e.clientX, y: e.clientY, until: performance.now() + 2000 };
    };
    const onKey = () => {
      wake();
      // watching the password: every key press, the lens zooms in on it
      if (heera.get().base === 'watch')
        zoom.current?.animate(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.3)' }, { transform: 'scale(1)' }],
          { duration: 260, easing: 'ease-out' },
        );
    };
    let prev: { x: number; y: number; z: number } | null = null;
    let shakeAt = 0;
    const onMotion = (e: DeviceMotionEvent) => {
      const g = e.accelerationIncludingGravity;
      if (g?.x == null || g.y == null || g.z == null) return;
      gravity = { x: -g.x * 5, y: 0 }; // tilt sideways: he drifts downhill
      const a = e.acceleration;
      const jolt =
        a?.x != null
          ? Math.hypot(a.x, a.y ?? 0, a.z ?? 0)
          : prev
            ? Math.hypot(g.x - prev.x, g.y - prev.y, g.z - prev.z)
            : 0;
      prev = { x: g.x, y: g.y, z: g.z };
      const now = performance.now();
      if (jolt < 14 || now - shakeAt < 1500) return;
      shakeAt = now;
      wake();
      heera.kick(
        (Math.random() - 0.5) * 900,
        (Math.random() - 0.5) * 700,
        (Math.random() < 0.5 ? -1 : 1) * 1100,
      );
      heera.flash('dizzy', 2400);
      heera.say('Arre arre, chakkar aa gaya! 😵‍💫', 2600);
      const c = sea.current?.classList;
      c?.remove('slosh');
      void sea.current?.offsetWidth; // restart the animation
      c?.add('slosh');
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') wake();
      else {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    addEventListener('pointermove', onMove, { passive: true });
    addEventListener('pointerdown', onDown, { passive: true, capture: true });
    addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
    if (platform.kind !== 'desktop') addEventListener('devicemotion', onMotion);
    wake();
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerdown', onDown, { capture: true });
      removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      removeEventListener('devicemotion', onMotion);
    };
  }, [still, platform]);

  const mood = sleeping ? 'sleep' : (s.flash ?? s.base);
  return (
    <>
      <Sea ref={sea} still={still} />
      <div
        ref={node}
        aria-hidden
        data-mood={mood}
        className={cx('heera', still && 'still')}
        data-testid="heera"
      >
        <HeeraSvg pupil={pupil} zoom={zoom} />
      </div>
      <div ref={bubble} aria-live="polite" className="heera-say">
        {prefs.talk && s.text && (
          <div key={s.text} className="heera-say-box animate-pop-in">
            {s.text}
          </div>
        )}
      </div>
      {s.shatter && !still && <Shatter key={s.shatter.id} x={s.shatter.x} y={s.shatter.y} />}
    </>
  );
}

const BUBBLES = Array.from({ length: 14 }, (_, i) => ({
  '--x': `${(i * 37 + 11) % 100}%`,
  '--s': `${6 + ((i * 7) % 14)}px`,
  '--d': `${9 + ((i * 5) % 9)}s`,
  '--delay': `${-((i * 1.7) % 12)}s`,
})) as CSSProperties[];

/** Water, light rays from the surface, rising bubbles, swaying weed and the sea floor. */
function Sea({ ref, still }: { ref: Ref<HTMLDivElement>; still: boolean }) {
  return (
    <div ref={ref} aria-hidden className={cx('sea', still && 'still')}>
      <div className="sea-body">
        <div className="sea-rays" />
        {BUBBLES.map((st, i) => (
          <span key={i} className="sea-bubble" style={st} />
        ))}
        <div className="sea-floor" />
        <svg className="sea-weed left-0" viewBox="0 0 160 200" preserveAspectRatio="xMinYMax meet">
          <path
            style={{ '--i': 0 } as CSSProperties}
            d="M20 200 C10 150 34 120 22 70 C16 45 28 25 24 8"
          />
          <path
            style={{ '--i': 1 } as CSSProperties}
            d="M44 200 C56 160 30 130 46 95 C54 75 44 55 50 40"
          />
          <path style={{ '--i': 2 } as CSSProperties} d="M70 200 C62 170 80 150 70 120" />
        </svg>
        <svg className="sea-weed right-0" viewBox="0 0 160 200" preserveAspectRatio="xMaxYMax meet">
          <path
            style={{ '--i': 1 } as CSSProperties}
            d="M150 200 C160 150 130 120 145 60 C150 40 140 20 146 6"
          />
          <path
            style={{ '--i': 2 } as CSSProperties}
            d="M120 200 C110 165 132 140 118 105 C112 90 122 75 116 60"
          />
          <path style={{ '--i': 0 } as CSSProperties} d="M96 200 C104 175 88 158 98 135" />
        </svg>
      </div>
    </div>
  );
}

/** Jalraj the shark, side view facing right, cartoon style with ink outlines. Moods are CSS
 *  on [data-mood] (styles.css; the class names are still "heera"). The gold tag on his collar
 *  has a keyhole: he is the vault. */
function HeeraSvg({ pupil, zoom }: { pupil: Ref<SVGGElement>; zoom: Ref<SVGGElement> }) {
  const ink = '#0b2530';
  const line = { stroke: ink, strokeWidth: 2.2, strokeLinejoin: 'round' } as const;
  const body =
    'M136 44 C134 26 116 18 92 18 C66 18 44 30 26 39 L26 51 C44 60 70 64 94 63 C118 62 132 56 136 44z';
  return (
    <svg viewBox="0 0 140 90">
      <defs>
        <linearGradient id="jal-skin" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3d6b93" />
          <stop offset="1" stopColor="#7aa7cc" />
        </linearGradient>
      </defs>
      {/* behind the body: tail, fins, far pectoral */}
      <path
        className="h-tail"
        d="M30 41 Q16 26 4 14 Q8 34 14 46 Q6 58 6 72 Q20 60 30 51z"
        fill="url(#jal-skin)"
        {...line}
      />
      <path d="M94 20 Q84 7 66 2 Q72 12 70 22z" fill="#3d6b93" {...line} />
      <path d="M47 30 Q42 21 34 19 Q38 26 37 34z" fill="#3d6b93" {...line} />
      <path
        className="h-fl back far"
        d="M104 58 Q102 70 94 76 Q94 66 96 58z"
        fill="#2c5577"
        {...line}
      />
      <path d={body} fill="url(#jal-skin)" />
      <path
        d="M135 47 C130 57 116 62 94 63 C70 64 46 58 28 50 C54 55 78 55 100 52 C116 50 128 48 135 47z"
        fill="#eef6fb"
      />
      <path d={body} fill="none" {...line} />
      <path
        d="M118 26 Q104 20 88 21"
        stroke="#fff"
        strokeOpacity="0.4"
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M112 37 q-3 8 0 15 M107 37 q-3 8 0 16 M102 37 q-3 8 0 16"
        stroke={ink}
        strokeWidth="1.5"
        fill="none"
        strokeLinecap="round"
        opacity="0.5"
      />
      {/* collar and the keyhole tag */}
      <path
        d="M96 19 Q90 40 96 62"
        stroke={ink}
        strokeWidth="6"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M96 19 Q90 40 96 62"
        stroke="#c63f32"
        strokeWidth="3.4"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="96" cy="68" r="5.6" fill="#fbbf24" stroke={ink} strokeWidth="1.6" />
      <circle cx="96" cy="66.6" r="1.5" fill="#92400e" />
      <path d="M95.2 67.4 h1.6 l.5 3 h-2.6z" fill="#92400e" />
      <path
        className="h-spark"
        d="M92 64 l2 -2"
        stroke="#fff"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <ellipse cx="114" cy="46" rx="4" ry="2.3" fill="#f9a8d4" opacity="0.7" />
      <path
        d="M119 51.6 l1.6 2.6 l1.6 -2.3z M125 51.2 l1.6 2.4 l1.6 -2.5z"
        fill="#fff"
        stroke={ink}
        strokeWidth="0.8"
      />
      <path
        d="M115 50 Q124 55 133 48"
        stroke={ink}
        strokeWidth="1.8"
        fill="none"
        strokeLinecap="round"
      />
      <g className="h-eye">
        <ellipse cx="120" cy="35" rx="5.5" ry="6.2" fill="#fff" stroke={ink} strokeWidth="1.4" />
        <g ref={pupil}>
          <circle cx="121" cy="36" r="3.2" fill={ink} />
          <circle cx="122.3" cy="34.6" r="1.1" fill="#fff" />
        </g>
      </g>
      <path
        className="h-eye-happy"
        d="M115 37 q5 -6 10 0"
        stroke={ink}
        strokeWidth="2.4"
        fill="none"
        strokeLinecap="round"
      />
      <path
        className="h-eye-shut"
        d="M115 36 q5 4 10 0"
        stroke={ink}
        strokeWidth="2.4"
        fill="none"
        strokeLinecap="round"
      />
      <path
        className="h-eye-dizzy"
        d="M116 31 l8 8 M124 31 l-8 8"
        stroke={ink}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* near fins; on "hide" the pectoral goes up over his eyes (h-cover) */}
      <path
        className="h-fl back near"
        d="M66 60 Q60 70 52 72 Q56 64 56 59z"
        fill="url(#jal-skin)"
        {...line}
      />
      <path
        className="h-fl back near h-pec"
        d="M88 60 Q80 75 66 82 Q71 69 75 61z"
        fill="url(#jal-skin)"
        {...line}
      />
      <path
        className="h-cover"
        d="M96 56 Q102 36 126 26 Q132 32 124 40 Q112 46 104 58z"
        fill="url(#jal-skin)"
        {...line}
      />
      {/* Detective Jalraj: one giant magnified eye scanning the password box, a suspicious
          eyebrow, and the lens zooms in at every key press (Ocean.tsx) */}
      <g className="h-glass">
        <g ref={zoom} className="h-zoom">
          <path d="M128 42 l9 13" stroke={ink} strokeWidth="6.5" strokeLinecap="round" />
          <path d="M128 42 l9 13" stroke="#b45309" strokeWidth="3.6" strokeLinecap="round" />
          <circle cx="121" cy="34" r="11" fill="#e0f2fe" />
          <ellipse cx="121" cy="34" rx="8.6" ry="9.4" fill="#fff" stroke={ink} strokeWidth="1.4" />
          <g className="h-bigpupil">
            <circle cx="122" cy="35" r="5.4" fill={ink} />
            <circle cx="124.2" cy="32.6" r="1.8" fill="#fff" />
          </g>
          <circle cx="121" cy="34" r="11" fill="none" stroke={ink} strokeWidth="4.6" />
          <circle cx="121" cy="34" r="11" fill="none" stroke="#fbbf24" strokeWidth="2.2" />
          <path
            d="M113.5 29 q2.5 -4.5 7 -5.5"
            stroke="#fff"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
            opacity="0.85"
          />
        </g>
        <path
          className="h-brow"
          d="M112 19 q9 -6 18 -1"
          stroke={ink}
          strokeWidth="3"
          fill="none"
          strokeLinecap="round"
        />
      </g>
      <g className="h-zz" fill="#e0f2fe" fontWeight="700" fontFamily="system-ui, sans-serif">
        <text x="118" y="14" fontSize="11">
          z
        </text>
        <text x="127" y="6" fontSize="14">
          Z
        </text>
      </g>
    </svg>
  );
}

/** Rays from the impact to the screen edge, as wedge polygons (with the corners they pass). */
function wedges(x: number, y: number, w: number, h: number, n: number) {
  const hit = (a: number) => {
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const t = Math.min(
      dx > 0 ? (w - x) / dx : dx < 0 ? -x / dx : Infinity,
      dy > 0 ? (h - y) / dy : dy < 0 ? -y / dy : Infinity,
    );
    return [x + dx * t, y + dy * t] as const;
  };
  const corners = [
    [w, h],
    [0, h],
    [0, 0],
    [w, 0],
  ].map(([cx, cy]) => ({ p: [cx!, cy!] as const, a: Math.atan2(cy! - y, cx! - x) }));
  const angles = Array.from(
    { length: n },
    (_, i) => (i / n) * Math.PI * 2 + (Math.random() - 0.5) * (Math.PI / n),
  );
  return angles.map((a1, i) => {
    const a2 = i === n - 1 ? angles[0]! + Math.PI * 2 : angles[i + 1]!;
    const rel = (a: number) => (((a - a1) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const inside = corners
      .filter((c) => rel(c.a) > 0 && rel(c.a) < a2 - a1)
      .sort((p, q) => rel(p.a) - rel(q.a))
      .map((c) => c.p);
    return [[x, y] as const, hit(a1), ...inside, hit(a2)];
  });
}

/** The lock: cracks spread from the button, then the glass falls away under gravity. Only a
 *  glass layer breaks; the screen itself is never copied (it may show secrets). */
function Shatter({ x, y }: { x: number; y: number }) {
  const [fall, setFall] = useState(false);
  const [geo] = useState(() => {
    const w = innerWidth;
    const h = innerHeight;
    return wedges(x, y, w, h, 13).map((poly) => {
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
      const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      return {
        poly,
        cx,
        cy,
        dx: (cx - x) * 0.35 + (Math.random() - 0.5) * 80,
        r: (Math.random() - 0.5) * 70,
        delay: (Math.hypot(cx - x, cy - y) / Math.max(w, h)) * 160,
        h,
      };
    });
  });
  useEffect(() => {
    const a = setTimeout(() => setFall(true), 220);
    const b = setTimeout(() => heera.shattered(), 1500);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60]">
      {geo.map((g, i) => (
        <div
          key={i}
          className="shard"
          style={{
            clipPath: `polygon(${g.poly.map(([px, py]) => `${px}px ${py}px`).join(',')})`,
            transformOrigin: `${g.cx}px ${g.cy}px`,
            transitionDelay: `${g.delay}ms, ${g.delay + 600}ms`,
            ...(fall && {
              transform: `translate(${g.dx}px, ${g.h * 1.15}px) rotate(${g.r}deg)`,
              opacity: 0,
            }),
          }}
        />
      ))}
      <svg
        className={cx('cracks', fall && 'opacity-0')}
        style={{ transformOrigin: `${x}px ${y}px` }}
        width="100%"
        height="100%"
      >
        {geo.map((g, i) => (
          <line key={i} x1={x} y1={y} x2={g.poly[1]![0]} y2={g.poly[1]![1]} />
        ))}
        <circle cx={x} cy={y} r="26" fill="none" />
        <circle cx={x} cy={y} r="58" fill="none" strokeDasharray="14 10" />
      </svg>
    </div>
  );
}
