import { effect } from '@preact/signals';
import type { PlanDoc } from '../model/types';
import { doc, loadDoc, projectId, screen, toast, rawScanUrl, dialog, busy } from '../state/store';
import { saveProject, loadProject, getBlob, putBlob } from './idb';
import { planThumbnail } from '../export/svg';
import { emptyDoc, uid } from '../model/ops';
import { sampleApartment } from '../model/sample';
import { loadPlan, PlanValidationError } from '../model/schema';
import { fitToDoc } from '../editor2d/viewport';
import { download } from '../export/download';

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let lastSaved: PlanDoc | null = null;
export const saveState = { pending: false };

/** Debounced autosave of the current document to IndexedDB. */
export function startAutosave() {
  effect(() => {
    const d = doc.value;
    const id = projectId.value;
    if (!id || d === lastSaved) return;
    clearTimeout(saveTimer);
    saveState.pending = true;
    saveTimer = setTimeout(() => flushSave(), 900);
  });
  window.addEventListener('beforeunload', () => { void flushSave(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flushSave(); });
}

export async function flushSave() {
  const id = projectId.value;
  const d = doc.value;
  if (!id || d === lastSaved) return;
  clearTimeout(saveTimer);
  lastSaved = d;
  try {
    await saveProject({ id, name: d.meta.name, updatedAt: Date.now(), doc: d, thumb: planThumbnail(d) });
  } catch (e) {
    console.warn('autosave failed', e);
  }
  saveState.pending = false;
}

export async function openDocAsProject(d: PlanDoc, opts: { scanBlob?: Blob } = {}) {
  await flushSave();
  const id = uid('p');
  projectId.value = id;
  lastSaved = null;
  setRawScan(null);
  if (opts.scanBlob) {
    await putBlob(`scan:${id}`, opts.scanBlob).catch(() => undefined);
    setRawScan(opts.scanBlob);
  }
  loadDoc(d);
  screen.value = 'editor';
  requestAnimationFrame(() => fitToDoc(d));
  await flushSave();
}

export async function openProject(id: string) {
  await flushSave();
  const rec = await loadProject(id);
  if (!rec) { toast('Project not found', 'error'); return; }
  let d: PlanDoc;
  try { d = loadPlan(rec.doc); } catch (e) { showError(e, 'This saved project could not be opened'); return; }
  projectId.value = id;
  lastSaved = rec.doc;
  loadDoc(d);
  setRawScan(null);
  getBlob(`scan:${id}`).then((b) => b && setRawScan(b)).catch(() => undefined);
  screen.value = 'editor';
  requestAnimationFrame(() => fitToDoc(d));
}

export const newBlankProject = () => openDocAsProject(emptyDoc('Untitled plan'));
export const newSampleProject = () => openDocAsProject(sampleApartment());

function setRawScan(b: Blob | null) {
  if (rawScanUrl.value) URL.revokeObjectURL(rawScanUrl.value);
  rawScanUrl.value = b ? URL.createObjectURL(b) : null;
}

export function saveAsFile() {
  const d = doc.value;
  const name = (d.meta.name || 'plan').replace(/[^\w\- ]+/g, '').trim() || 'plan';
  download(new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' }), `${name}.planform.json`);
}

export function showError(e: unknown, title = 'Something went wrong') {
  busy.value = null;
  if (e instanceof PlanValidationError) dialog.value = { kind: 'error', title, message: e.message, details: e.details };
  else dialog.value = { kind: 'error', title, message: e instanceof Error ? e.message : String(e) };
}
