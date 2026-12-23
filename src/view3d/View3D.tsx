import { useEffect, useRef, useState } from 'preact/hooks';
import { effect, signal } from '@preact/signals';
import { doc, prefs, setPrefs, selection, select, view3dApi, rawScanUrl, keysDown, apply } from '../state/store';
import { Viewer, type CameraMode } from './Viewer';
import { Segmented, Toggle } from '../ui/fields';
import { isLightKind } from '../model/types';

const walking = signal(false);

type Label = { id: string; x: number; y: number; name: string; area: string; visible: boolean };

export function View3D() {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [labels, setLabels] = useState<Label[]>([]);
  const [mode, setMode] = useState<CameraMode>('iso');
  const [error, setError] = useState<string | null>(null);
  const p = prefs.value;

  useEffect(() => {
    const el = host.current!;
    let v: Viewer;
    try { v = new Viewer(el); } catch (e) { setError('WebGL is not available in this browser.'); return; }
    viewer.current = v;
    v.onLabels = setLabels;
    const ro = new ResizeObserver(() => v.resize(el.clientWidth, el.clientHeight));
    ro.observe(el);
    v.resize(el.clientWidth, el.clientHeight);

    // live, debounced sync with the document (selection is applied immediately)
    let timer = 0;
    let first = true;
    const stopDoc = effect(() => {
      const d = doc.value, pr = prefs.value, url = rawScanUrl.value, walk = walking.value;
      const run = () => v.update(d, {
        style: pr.style3d, wallHeight: walk ? 2.6 : pr.wallHeight3d, ceilings: pr.ceilings || walk, timeOfDay: pr.timeOfDay,
        furnitureMode: pr.furnitureMode, rawScanUrl: url, theme: pr.theme,
      }, selection.peek());
      clearTimeout(timer);
      if (first) { first = false; run(); } else timer = window.setTimeout(run, 60);
    });
    const stopSel = effect(() => { v.setSelection(selection.value); });

    view3dApi.value = { snapshot: (m) => v.snapshot(m), exportGlb: () => v.exportGlb(), focus: (s) => v.focus(s) };

    // walk-mode loop: WASD/arrow keys move, drag looks around
    let raf = 0, last = performance.now();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      if (!v.walk.active) return;
      const f = (keysDown.has('KeyW') || keysDown.has('ArrowUp') ? 1 : 0) - (keysDown.has('KeyS') || keysDown.has('ArrowDown') ? 1 : 0);
      const r = (keysDown.has('KeyD') || keysDown.has('ArrowRight') ? 1 : 0) - (keysDown.has('KeyA') || keysDown.has('ArrowLeft') ? 1 : 0);
      if (f || r) v.walkStep(f, r, dt);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      clearTimeout(timer); stopDoc(); stopSel(); ro.disconnect(); cancelAnimationFrame(raf);
      (window as any).__pfWalk = false;
      walking.value = false;
      view3dApi.value = null;
      v.dispose();
      viewer.current = null;
    };
  }, []);

  const setCam = (m: CameraMode) => {
    setMode(m);
    (window as any).__pfWalk = m === 'walk';
    walking.value = m === 'walk';
    viewer.current?.setCamera(m);
  };

  // pointer: click selects (or toggles a light); drag in walk mode looks around
  const down = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    down.current = { x: e.clientX, y: e.clientY, moved: false };
    if (mode === 'walk') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = down.current, v = viewer.current;
    if (!d || !v) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.moved = true;
    if (mode === 'walk' && e.buttons) {
      v.walk.yaw -= e.movementX * 0.004;
      v.walk.pitch = Math.max(-1.2, Math.min(1.2, v.walk.pitch - e.movementY * 0.004));
      v.applyWalk();
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = down.current, v = viewer.current;
    down.current = null;
    if (!d || d.moved || !v) return;
    const hit = v.pick(e.clientX, e.clientY);
    if (!hit) { if (!e.shiftKey) select([]); return; }
    if (hit.kind === 'device') {
      const dev = doc.value.devices.find((x) => x.id === hit.id);
      if (dev && isLightKind(dev.kind) && !e.shiftKey) {
        const on = dev.on === false;
        apply(on ? 'Turn light on' : 'Turn light off', (dd) => {
          const ids = dev.groupId ? dd.devices.filter((x) => x.groupId === dev.groupId).map((x) => x.id) : [dev.id];
          for (const x of dd.devices) if (ids.includes(x.id)) x.on = on;
        });
      }
    }
    select([hit], e.shiftKey);
  };

  if (error) return <div class="loading">{error}</div>;
  const holo = p.style3d === 'hologram';
  const full = p.wallHeight3d >= 2.4;
  return (
    <div class={`view3d${holo ? ' holo' : ''}`}>
      <div ref={host} style="position:absolute;inset:0" tabIndex={0} aria-label="3D preview"
        onPointerDown={onPointerDown as any} onPointerMove={onPointerMove as any} onPointerUp={onPointerUp as any} />
      <div class="labels3d" aria-hidden="true">
        {labels.filter((l) => l.visible).map((l) => (
          <div key={l.id} class="label3d" style={{ left: `${l.x}px`, top: `${l.y}px` }}>{l.name}<small>{l.area}</small></div>
        ))}
      </div>
      <div class="view3d-toolbar">
        <Segmented label="3D style" value={p.style3d} onChange={(s) => setPrefs({ style3d: s })}
          options={[{ id: 'model', label: 'Model' }, { id: 'hologram', label: 'Hologram' }]} />
        <Segmented label="Camera" value={mode === 'orbit' ? 'iso' : mode} onChange={(m) => setCam(m as CameraMode)}
          options={[{ id: 'iso', label: 'Iso' }, { id: 'top', label: 'Top' }, { id: 'walk', label: 'Walk' }]} />
      </div>
      {mode !== 'walk' && <div class="view3d-panel">
        <label class="field">
          <span class="range-row"><span>Wall height</span><span>{full ? 'Full' : `${p.wallHeight3d.toFixed(2)} m`}</span></span>
          <input type="range" min={0.3} max={2.4} step={0.05} value={p.wallHeight3d} aria-label="Wall height"
            onInput={(e) => setPrefs({ wallHeight3d: +(e.target as HTMLInputElement).value })} />
        </label>
        {!holo && (
          <label class="field">
            <span class="range-row"><span>Time of day</span><span>{fmtHour(p.timeOfDay)}</span></span>
            <input type="range" min={5} max={21} step={0.25} value={p.timeOfDay} aria-label="Time of day"
              onInput={(e) => setPrefs({ timeOfDay: +(e.target as HTMLInputElement).value })} />
          </label>
        )}
        {!holo && <Toggle label="Ceilings (full height)" checked={p.ceilings} onChange={(c) => setPrefs({ ceilings: c, ...(c ? { wallHeight3d: 2.4 } : {}) })} />}
      </div>}
      {mode === 'walk' && <div class="walk-hint">WASD / arrows to move · drag to look · pick Iso to leave</div>}
    </div>
  );
}

const fmtHour = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
