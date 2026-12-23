// Minimal stroke icon set (24×24), drawn for Planform.
const P: Record<string, string> = {
  select: 'M5 3l13 8-6 1.5L9 19z',
  wall: 'M3 7h18v4H3zM3 15h18v4H3z M8 7v4 M16 7v4 M12 15v4',
  room: 'M4 4h16v16H4z M4 12h7v8',
  door: 'M5 21V5a2 2 0 0 1 2-2h8v18 M5 21h14 M12 12h.01 M15 3a10 10 0 0 1 4 8',
  window: 'M4 4h16v16H4z M12 4v16 M4 12h16',
  opening: 'M3 20V6 M21 20V6 M3 6h4 M17 6h4 M9 6h6',
  furniture: 'M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3 M2 13a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v5H2z M5 18v2 M19 18v2',
  device: 'M9 18h6 M10 21h4 M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z',
  measure: 'M3 17L17 3l4 4L7 21z M7 13l2 2 M10 10l2 2 M13 7l2 2',
  text: 'M5 6V4h14v2 M12 4v16 M9 20h6',
  undo: 'M9 14L4 9l5-5 M4 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5 M20 9H9a5 5 0 0 0 0 10h3',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 19h16',
  upload: 'M12 15V3 M7 8l5-5 5 5 M4 19h16',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  layers: 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5 M3 17.5l9 5 9-5',
  library: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  inspector: 'M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M20 18h0 M16 4v4 M10 10v4 M18 16v4',
  split: 'M3 4h18v16H3z M12 4v16',
  plan2d: 'M3 4h18v16H3z M3 12h9 M12 4v16',
  cube: 'M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10',
  plus: 'M12 5v14 M5 12h14',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  copy: 'M8 8h12v12H8z M4 16V4h12',
  flip: 'M12 3v18 M8 7L3 12l5 5z M16 7l5 5-5 5z',
  group: 'M3 3h7v7H3z M14 3h7v7h-7z M8.5 14h7v7h-7z M6.5 10v2.5h11V10',
  ungroup: 'M3 3h7v7H3z M14 14h7v7h-7z',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 17h.01',
  close: 'M6 6l12 12 M18 6L6 18',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M3 3l18 18 M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4 M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4',
  unlock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 7.8-1.2',
  camera: 'M3 8h3l2-3h8l2 3h3v12H3z M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  sensor: 'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z M8.5 8.5a5 5 0 0 0 0 7 M15.5 8.5a5 5 0 0 1 0 7 M5.6 5.6a9 9 0 0 0 0 12.8 M18.4 5.6a9 9 0 0 1 0 12.8',
  speaker: 'M6 3h12v18H6z M12 7h.01 M12 11a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  lockDev: 'M6 10h12v11H6z M9 10V7a3 3 0 0 1 6 0v3 M12 14v3',
  switch: 'M7 3h10v18H7z M10 7h4v6h-4z',
  plug: 'M9 2v6 M15 2v6 M6 8h12v4a6 6 0 0 1-12 0z M12 18v4',
  led: 'M3 17c3-6 6 0 9-5s6 1 9-5 M5 14v.01 M10 11v.01 M15 10v.01 M19 7v.01',
  lamp: 'M8 2h8l3 8H5z M12 10v9 M8 22h8',
  ceiling: 'M12 2v5 M5 13a7 7 0 0 1 14 0z M10 17a2 2 0 0 0 4 0',
  custom: 'M12 2l3 7h7l-5.5 4.5 2 7.5-6.5-4.5L5.5 21l2-7.5L2 9h7z',
  fit: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-5-5 M11 8v6 M8 11h6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-5-5 M8 11h6',
  home: 'M3 11l9-8 9 8 M5 9v12h14V9',
  rotate: 'M21 12a9 9 0 1 1-3-6.7L21 8 M21 3v5h-5',
  image: 'M3 4h18v16H3z M3 16l5-5 5 5 3-3 5 5 M15.5 8.5h.01',
  scan: 'M3 7V3h4 M17 3h4v4 M21 17v4h-4 M7 21H3v-4 M7 12h10',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  check: 'M4 12l5 5L20 6',
  alert: 'M12 3l10 18H2z M12 10v4 M12 17.5h.01',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 11v6 M12 7.5h.01',
  walk: 'M13 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M10 22l2-7 3 3v4 M8 10l3-3 3 1 2 4 M11 7l-1 6',
  orbit: 'M12 21a9 3.5 0 1 0 0-7 9 3.5 0 0 0 0 7z M12 3v14 M9 6l3-3 3 3',
  top: 'M3 3h18v18H3z M12 8v8 M8 12h8',
  iso: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5',
  align: 'M4 4v16 M8 7h12v4H8z M8 14h7v4H8z',
  file: 'M6 2h8l5 5v15H6z M14 2v5h5',
  folder: 'M3 6h6l2 2h10v12H3z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 3v4 M17 5h4',
};

export function Icon({ name, size = 18, class: cls }: { name: string; size?: number; class?: string }) {
  return (
    <svg class={`icon ${cls ?? ''}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={P[name] ?? P.custom} />
    </svg>
  );
}

export const DEVICE_ICON: Record<string, string> = {
  ceiling_light: 'ceiling', lamp: 'lamp', led_strip: 'led', sensor: 'sensor', camera: 'camera', speaker: 'speaker',
  lock: 'lockDev', switch: 'switch', plug: 'plug', custom: 'custom',
};

export const iconPath = (name: string) => P[name] ?? P.custom;
