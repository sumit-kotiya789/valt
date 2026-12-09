/**
 * Jalraj's 3D world behind the app: the shore while the vault is locked, his house once it is open.
 * The engine (and three.js with it) loads on first mount, so the 2D app never pays for it.
 * Falls back to the 2D ocean if WebGL fails or the GPU drops the context.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { heera } from '../heera.ts';
import { useApp } from '../state.tsx';
import { Ocean } from '../screens/Ocean.tsx';
import { worldBus, type Place } from './bus.ts';
import type { Engine } from './engine.ts';

export function World() {
  const { session, locked, prefs, rev } = useApp();
  const canvas = useRef<HTMLCanvasElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const mood = useSyncExternalStore(heera.on, heera.get);
  const bus = useSyncExternalStore(worldBus.on, worldBus.get);

  const open = !!session && !locked && !session.vault.locked && !session.vault.needsNewPassword;
  const place: Place = !open ? 'shore' : bus.place === 'shore' ? 'hall' : bus.place;

  // the vault's tags, most used first: they walk the hall as creature friends
  const vault = open ? session.vault : null;
  const tags = useMemo(() => {
    if (!vault) return [];
    const n = new Map<string, number>();
    for (const it of Object.values(vault.index.items))
      if (!it.deletedAt) for (const t of it.tags) n.set(t, (n.get(t) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    // rev: the vault mutates in place
  }, [vault, rev]);
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const talk = useRef(prefs.talk);
  talk.current = prefs.talk;

  useEffect(() => {
    let dead = false;
    // the signs are drawn once onto canvases: wait (briefly) for their fonts, or they come out in a fallback face
    const fonts = Promise.all([
      document.fonts.load('700 72px Cinzel'),
      document.fonts.load('800 58px "Nunito Variable"'),
    ]);
    Promise.all([
      import('./engine.ts'),
      Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]),
    ])
      .then(([{ startEngine }]) => {
        if (dead || !canvas.current) return;
        engine.current = startEngine(
          canvas.current,
          {
            say: (text, ms) => talk.current && heera.say(text, ms),
            pick: (p) => worldBus.pick(p),
            tags: () => tagsRef.current,
            room: () => worldBus.get().room,
            items: () => worldBus.get().items,
            open: (id) => worldBus.open(id),
            reduceMotion: () =>
              matchMedia('(prefers-reduced-motion: reduce)').matches || !prefs.motion,
          },
          {
            bubble(at) {
              const el = bubble.current;
              if (!el) return;
              el.style.visibility = at ? 'visible' : 'hidden';
              if (at)
                el.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) translate(-50%, -100%)`;
            },
            status: setStatus,
            lost: () => setFailed(true),
          },
        );
        setReady(true);
      })
      .catch(() => setFailed(true));
    return () => {
      dead = true;
      engine.current?.dispose();
      engine.current = null;
    };
    // the engine lives as long as the world is shown; prefs are read through refs
  }, []);

  useEffect(() => {
    if (ready) engine.current?.go(place);
  }, [ready, place, bus.room, bus.items]);
  useEffect(() => {
    if (ready) engine.current?.mood({ base: mood.base, flash: mood.flash, typed: mood.typed });
  }, [ready, mood]);

  if (failed) return <Ocean />;
  return (
    <div className="world" aria-hidden>
      <canvas ref={canvas} />
      <div ref={bubble} className="world-bubble" style={{ visibility: 'hidden' }}>
        {prefs.talk && mood.text ? <span>{mood.text}</span> : null}
      </div>
      {status && <div className="world-status">{status}</div>}
    </div>
  );
}
