import {
  undo, redo, selection, select, tool, dialog, setPrefs, doc, apply, numericEntry, keysDown, screen,
} from '../state/store';
import { keys, preview, finishChain, cancelGesture, gestureActive, rotateGhost } from '../editor2d/interaction';
import { setTool, TOOLS } from './Shell';
import { deleteSelection, duplicateSelection, groupSelection } from './Inspector';
import { translateSelection } from '../model/ops';
import { fitToDoc } from '../editor2d/viewport';
import { saveAsFile } from '../persistence/project';
import type { SelItem } from '../model/types';

const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};

export function installKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ') keys.space = !isTyping(e);
    if (e.key === 'Alt') { keys.alt = true; e.preventDefault(); }
    if (e.key === 'Shift') keys.shift = true;
    keysDown.add(e.code);
    if (screen.value !== 'editor' || isTyping(e)) return;
    if (dialog.value) { if (e.key === 'Escape') dialog.value = null; return; }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicateSelection(); return; }
    if (mod && k === 'g') { e.preventDefault(); groupSelection(); return; }
    if (mod && k === 's') { e.preventDefault(); saveAsFile(); return; }
    if (mod && k === 'a') { e.preventDefault(); selectAll(); return; }
    if (mod) return;
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k) && (window as any).__pfWalk) return; // walk mode owns WASD
    if (e.key === '?') { dialog.value = { kind: 'shortcuts' }; return; }
    if (e.key === 'Escape') {
      if (numericEntry.value) { numericEntry.value = null; return; }
      if (preview.value.chain?.length) { finishChain(); return; }
      if (gestureActive()) { cancelGesture(); return; }
      if (preview.value.measure) { preview.value = { ...preview.value, measure: undefined }; return; }
      if (tool.value !== 'select') { setTool('select'); return; }
      select([]);
      return;
    }
    if (e.key === 'Enter') { finishChain(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
    if (e.key === 'Home') { fitToDoc(doc.value); return; }
    if (e.key.startsWith('Arrow')) { nudge(e); return; }
    // typed length: with one wall selected, or while drawing a wall
    if (/^[0-9.,]$/.test(e.key)) {
      const sel = selection.value;
      if (tool.value === 'select' && sel.length === 1 && sel[0].kind === 'wall') {
        e.preventDefault();
        numericEntry.value = { label: 'Wall length', value: e.key, mode: 'wall' };
        return;
      }
      if ((tool.value === 'wall' || tool.value === 'room') && preview.value.chain?.length) {
        e.preventDefault();
        numericEntry.value = { label: 'Segment length', value: e.key, mode: 'chain' };
        return;
      }
      if (e.key === '1') setPrefs({ viewMode: '2d' });
      if (e.key === '2') setPrefs({ viewMode: 'split' });
      if (e.key === '3') setPrefs({ viewMode: '3d' });
      return;
    }
    if (k === 'q' || k === 'e') {
      const step = ((k === 'e' ? -15 : 15) * Math.PI) / 180;
      if (tool.value === 'furniture') { rotateGhost(step); return; }
      const furn = selection.value.filter((s) => s.kind === 'furniture');
      if (furn.length) apply('Rotate', (d) => { for (const s of furn) { const f = d.furniture.find((x) => x.id === s.id); if (f) f.rotationY += step; } });
      return;
    }
    if (e.repeat) return;
    const t = TOOLS.find((x) => x.key.toLowerCase() === k);
    if (t) { setTool(t.id); return; }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ') keys.space = false;
    if (e.key === 'Alt') keys.alt = false;
    if (e.key === 'Shift') keys.shift = false;
    keysDown.delete(e.code);
  });
  window.addEventListener('blur', () => { keys.space = keys.alt = keys.shift = false; keysDown.clear(); });
}

let lastNudge = 0;
function nudge(e: KeyboardEvent) {
  const sel = selection.value;
  if (!sel.length) return;
  e.preventDefault();
  const s = e.shiftKey ? 0.1 : 0.01;
  const delta: [number, number] = e.key === 'ArrowLeft' ? [-s, 0] : e.key === 'ArrowRight' ? [s, 0] : e.key === 'ArrowUp' ? [0, -s] : [0, s];
  const now = performance.now();
  void lastNudge;
  lastNudge = now;
  const base = doc.value;
  apply('Nudge', (d) => translateSelection(d, base, sel, delta));
}

function selectAll() {
  const d = doc.value;
  const all: SelItem[] = [
    ...d.walls.map((x) => ({ kind: 'wall' as const, id: x.id })),
    ...d.furniture.map((x) => ({ kind: 'furniture' as const, id: x.id })),
    ...d.devices.map((x) => ({ kind: 'device' as const, id: x.id })),
    ...d.labels.map((x) => ({ kind: 'label' as const, id: x.id })),
    ...d.openings.map((x) => ({ kind: 'opening' as const, id: x.id })),
  ];
  select(all);
}
