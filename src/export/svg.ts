// SVG export: renders the same PlanLayers component into a detached node and
// wraps it with a print stylesheet, a title block, dimensions and a scale bar.
import { h, render } from 'preact';
import type { PlanDoc } from '../model/types';
import { PlanLayers } from '../editor2d/PlanLayers';
import { docBounds } from '../editor2d/viewport';
import { areas } from '../editor2d/derived';
import type { LayerId } from '../state/store';

export const PRINT_CSS = `
.plan-print text{font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
.room{fill:var(--room-tint);fill-opacity:.12;stroke:#9aa0a6;stroke-width:.6px;vector-effect:non-scaling-stroke}
.room-oak,.room-living,.room-bedroom,.room-office,.room-dining{}
.poche{fill:#2b2d31;stroke:#111;stroke-width:.8px;vector-effect:non-scaling-stroke}
.furn path{vector-effect:non-scaling-stroke;stroke-width:.7px;stroke:#5b5f66}
.fs-body{fill:#fff}.fs-soft{fill:#eef0f2}.fs-line{fill:none}.fs-dash{fill:none;stroke-dasharray:3 2}.fs-glass{fill:#e3f1f6}.fs-dark{fill:#9aa0a6}
.door-arc{fill:none;stroke:#555;stroke-width:.6px;stroke-dasharray:3 2;vector-effect:non-scaling-stroke}
.door-leaf{fill:none;stroke:#222;stroke-width:1.4px;vector-effect:non-scaling-stroke}
.jamb,.opening-line{fill:none;stroke:#222;stroke-width:.8px;vector-effect:non-scaling-stroke}
.opening-line{stroke-dasharray:4 2}
.window-glass{fill:#d6ecf5}.window-frame{fill:none;stroke:#222;stroke-width:.7px;vector-effect:non-scaling-stroke}
.slide-panel{fill:#fff;stroke:#222;stroke-width:.7px;vector-effect:non-scaling-stroke}
.dim-line,.dim-ext,.dim-tick{fill:none;stroke:#333;stroke-width:.6px;vector-effect:non-scaling-stroke}
.dim-tick{stroke-width:1.1px}.dim-text{fill:#222}
.room-name{fill:#111;font-weight:600}.room-area{fill:#555}
.text-label{fill:#222}
.dev-bg{fill:#fff;stroke:#555;stroke-width:.7px;vector-effect:non-scaling-stroke}.dev-glow{display:none}
.dev-icon{fill:none;stroke:#333;stroke-width:1px;vector-effect:non-scaling-stroke;stroke-linecap:round;stroke-linejoin:round}
.dev-badge{fill:#333}.dev-badge-text{fill:#fff;font-weight:700}
.led-glow{fill:none;stroke-width:6px;vector-effect:non-scaling-stroke}.led-line{fill:none;stroke:#333;stroke-width:1px;vector-effect:non-scaling-stroke}
.scan-floor,.scan-wall,.scan-furn{fill:none;stroke:#c026d3;stroke-width:.6px;stroke-dasharray:3 2;vector-effect:non-scaling-stroke}
`;

export interface SvgExportOpts {
  /** Drawing scale denominator: 50 → 1:50 on paper at 96 dpi. */
  scale?: number;
  layers: Record<LayerId, { visible: boolean }>;
  dimensions?: boolean;
  title?: boolean;
  background?: string;
  margin?: number; // px
}

export function planToSvg(doc: PlanDoc, opts: SvgExportOpts): { svg: string; width: number; height: number } {
  const scale = opts.scale ?? 50;
  const ppm = (96 / 0.0254) / scale; // px per metre on paper
  const b = docBounds(doc) ?? { minX: 0, minZ: 0, maxX: 5, maxZ: 5 };
  const margin = opts.margin ?? 70;
  const titleH = opts.title === false ? 0 : 64;
  const w = Math.ceil((b.maxX - b.minX) * ppm + margin * 2);
  const hgt = Math.ceil((b.maxZ - b.minZ) * ppm + margin * 2 + titleH);
  const host = document.createElement('div');
  render(h('svg', {}, h(PlanLayers, { doc, opts: { ppm, print: true, layers: { ...opts.layers, scan: { visible: false } } as any, autoDim: opts.dimensions !== false } })), host);
  const inner = host.querySelector('svg')!.innerHTML;
  render(null, host);
  const a = areas(doc);
  const barM = [1, 2, 5].find((m) => m * ppm > 120) ?? 5;
  const title = opts.title === false ? '' : `
  <g transform="translate(${margin} ${hgt - 40})" font-family="Inter,system-ui,sans-serif">
    <text font-size="16" font-weight="700" fill="#111">${esc(doc.meta.name)}</text>
    <text y="20" font-size="11" fill="#444">Interior area (inside walls): ${a.interior.toFixed(1)} m²  ·  Gross area (to wall centrelines): ${a.gross.toFixed(1)} m²  ·  Scale 1:${scale}</text>
    <g transform="translate(${w - margin * 2 - barM * ppm - 40} -6)">
      <path d="M0 0V8H${barM * ppm}V0 M${(barM * ppm) / 2} 4V8" fill="none" stroke="#111" stroke-width="1"/>
      <rect x="0" y="4" width="${(barM * ppm) / 2}" height="4" fill="#111"/>
      <text x="${barM * ppm + 6}" y="9" font-size="11" fill="#111">${barM} m</text>
    </g>
  </g>`;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}">
<title>${esc(doc.meta.name)}</title>
<style>${PRINT_CSS}</style>
<rect width="100%" height="100%" fill="${opts.background ?? '#ffffff'}"/>
<g transform="translate(${margin} ${margin}) scale(${ppm}) translate(${-b.minX} ${-b.minZ})">${inner}</g>${title}
</svg>`;
  return { svg, width: w, height: hgt };
}

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

/** Small thumbnail for the project list (SVG data URL, no title, no dims). */
export function planThumbnail(doc: PlanDoc): string {
  if (!doc.walls.length && !doc.rooms.length) return '';
  const b = docBounds(doc)!;
  const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ, 1);
  const scale = (span * 96) / 0.0254 / 260; // ~260 px wide
  const layers = Object.fromEntries(['walls', 'rooms', 'openings', 'furniture', 'devices', 'labels', 'underlay', 'scan'].map((k) => [k, { visible: k !== 'devices' && k !== 'labels' && k !== 'underlay' && k !== 'scan' }])) as any;
  const { svg } = planToSvg({ ...doc, underlay: undefined }, { scale, layers, dimensions: false, title: false, margin: 10, background: '#f4f1ec' });
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
