// Procedural canvas textures (no downloads): wood planks, tiles, stone, carpet, concrete.
import * as THREE from 'three';
import type { FloorMaterial } from '../model/types';

const cache = new Map<string, THREE.Texture>();

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function canvas(size = 1024) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return { c, ctx: c.getContext('2d')! };
}

function finish(c: HTMLCanvasElement, metres: number): THREE.Texture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / metres, 1 / metres);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const WOODS: Record<string, [number, number, number]> = { oak: [33, 42, 62], walnut: [25, 38, 36], ash: [38, 30, 76] };

function planks(kind: 'oak' | 'walnut' | 'ash'): THREE.Texture {
  const { c, ctx } = canvas(1024);
  const r = rng(kind.length * 977);
  const [h, s, l] = WOODS[kind];
  const metres = 2.4;
  const pw = 1024 / (metres / 0.18); // 18 cm planks
  ctx.fillStyle = `hsl(${h} ${s}% ${l}%)`;
  ctx.fillRect(0, 0, 1024, 1024);
  for (let x = 0, col = 0; x < 1024; x += pw, col++) {
    let y = -r() * 600;
    while (y < 1024) {
      const len = 1024 / (metres / (0.9 + r() * 1.3));
      const dl = (r() - 0.5) * 9, dh = (r() - 0.5) * 5;
      ctx.fillStyle = `hsl(${h + dh} ${s}% ${l + dl}%)`;
      ctx.fillRect(x, y, pw, len);
      // grain
      ctx.strokeStyle = `hsla(${h} ${s}% ${l - 12}% / 0.18)`;
      ctx.lineWidth = 1;
      for (let k = 0; k < 7; k++) {
        const gx = x + 3 + r() * (pw - 6);
        ctx.beginPath();
        ctx.moveTo(gx, y);
        ctx.bezierCurveTo(gx + (r() - 0.5) * 6, y + len * 0.3, gx + (r() - 0.5) * 6, y + len * 0.7, gx + (r() - 0.5) * 4, y + len);
        ctx.stroke();
      }
      ctx.fillStyle = `hsla(${h} ${s}% ${l - 22}% / 0.55)`;
      ctx.fillRect(x, y, pw, 2);
      y += len;
    }
    ctx.fillStyle = `hsla(${h} ${s}% ${l - 25}% / 0.6)`;
    ctx.fillRect(x, 0, 2, 1024);
    void col;
  }
  return finish(c, metres);
}

function tiles(color: string, grout: string, tileM: number, metres: number, jitter = 4): THREE.Texture {
  const { c, ctx } = canvas(1024);
  const r = rng(Math.round(tileM * 1000));
  ctx.fillStyle = grout;
  ctx.fillRect(0, 0, 1024, 1024);
  const n = Math.round(metres / tileM);
  const ts = 1024 / n;
  const base = new THREE.Color(color);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const k = base.clone().offsetHSL(0, 0, (r() - 0.5) * jitter / 100);
    ctx.fillStyle = `#${k.getHexString()}`;
    ctx.fillRect(i * ts + 2, j * ts + 2, ts - 4, ts - 4);
  }
  return finish(c, metres);
}

function noise(color: string, amount: number, metres: number, speck = 0.6): THREE.Texture {
  const { c, ctx } = canvas(512);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 512, 512);
  const img = ctx.getImageData(0, 0, 512, 512);
  const r = rng(color.length * 31 + amount);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = (r() - 0.5) * amount * (r() < speck ? 1 : 0.3);
    img.data[i] += v; img.data[i + 1] += v; img.data[i + 2] += v;
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, metres);
}

export function floorTexture(m: FloorMaterial): THREE.Texture {
  let t = cache.get(m);
  if (t) return t;
  switch (m) {
    case 'oak': case 'walnut': case 'ash': t = planks(m); break;
    case 'tile': t = tiles('#e9ecee', '#b9c0c6', 0.3, 1.8); break;
    case 'stone': t = tiles('#cfc8bd', '#a59d91', 0.6, 2.4, 7); break;
    case 'carpet': t = noise('#8d8a84', 26, 1); break;
    case 'concrete': t = noise('#a3a5a6', 18, 2); break;
  }
  cache.set(m, t!);
  return t!;
}

let glow: THREE.Texture | null = null;
export function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const { c, ctx } = canvas(128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glow = new THREE.CanvasTexture(c);
  glow.colorSpace = THREE.SRGBColorSpace;
  return glow;
}
