import type { PlanDoc } from '../model/types';
import { ROOM_TYPES } from '../model/types';
import { toLegacy } from '../model/legacy';
import { planToSvg } from './svg';
import { download, safeName } from './download';
import { areaSummary } from '../geometry/rooms';
import { prefs, view3dApi, toast } from '../state/store';

export function exportPlanformJson(d: PlanDoc) {
  download(new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' }), `${safeName(d.meta.name)}.planform.json`);
}

export function exportLegacyJson(d: PlanDoc) {
  download(new Blob([JSON.stringify(toLegacy(d))], { type: 'application/json' }), `${safeName(d.meta.name)}.compact.json`);
}

export function exportSvg(d: PlanDoc, scale = 50, dims = true) {
  const { svg } = planToSvg(d, { scale, layers: prefs.value.layers, dimensions: dims });
  download(new Blob([svg], { type: 'image/svg+xml' }), `${safeName(d.meta.name)}.svg`);
}

export async function planPngBlob(d: PlanDoc, mult: number, dims = true): Promise<Blob> {
  const { svg, width, height } = planToSvg(d, { scale: 50, layers: prefs.value.layers, dimensions: dims });
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Could not rasterise the plan')); img.src = url; });
    const max = 16384;
    const k = Math.min(mult, max / width, max / height);
    const c = document.createElement('canvas');
    c.width = Math.round(width * k);
    c.height = Math.round(height * k);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportPng2d(d: PlanDoc, mult: number) {
  download(await planPngBlob(d, mult), `${safeName(d.meta.name)}-plan@${mult}x.png`);
}

export async function exportPng3d(d: PlanDoc, mult: number) {
  const api = view3dApi.value;
  if (!api) { toast('Open the 3D view first (Split or 3D mode)', 'error'); return; }
  const b = await api.snapshot(mult);
  if (b) download(b, `${safeName(d.meta.name)}-3d@${mult}x.png`);
}

export async function exportGlb(d: PlanDoc) {
  const api = view3dApi.value;
  if (!api) { toast('Open the 3D view first (Split or 3D mode)', 'error'); return; }
  download(await api.exportGlb(), `${safeName(d.meta.name)}.glb`);
}

export function roomScheduleCsv(d: PlanDoc): string {
  const a = areaSummary(d);
  const rows = [['Name', 'Type', 'Interior area (m2)', 'Perimeter (m)']];
  for (const r of d.rooms) {
    const x = a.perRoom.find((p) => p.id === r.id)!;
    rows.push([r.name, ROOM_TYPES.find((t) => t.id === r.type)?.label ?? r.type, x.interior.toFixed(2), x.perimeter.toFixed(2)]);
  }
  rows.push([]);
  rows.push(['Total interior area (inside walls)', '', a.interior.toFixed(2), '']);
  rows.push(['Gross area (to wall centrelines)', '', a.gross.toFixed(2), '']);
  const q = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return rows.map((r) => r.map(q).join(',')).join('\r\n');
}

export function exportCsv(d: PlanDoc) {
  download(new Blob(['﻿' + roomScheduleCsv(d)], { type: 'text/csv' }), `${safeName(d.meta.name)}-rooms.csv`);
}
