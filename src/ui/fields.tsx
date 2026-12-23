import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

let fieldSeq = 0;
const useId = (prefix: string) => {
  const r = useRef<string | undefined>(undefined);
  if (!r.current) r.current = `${prefix}-${++fieldSeq}`;
  return r.current;
};

/** Numeric field that commits on Enter / blur. Arrow keys step (Shift ×10). */
export function NumField(props: {
  label: string; value: number; onCommit: (v: number) => void; step?: number; min?: number; max?: number;
  unit?: string; digits?: number; id?: string; disabled?: boolean; title?: string;
}) {
  const { label, value, onCommit, step = 0.01, min = -Infinity, max = Infinity, unit, digits = 2 } = props;
  const id = props.id ?? useId('nf');
  const [text, setText] = useState(value.toFixed(digits));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value.toFixed(digits)); }, [value, digits]);
  const commit = (raw: string) => {
    const v = parseFloat(raw.replace(',', '.'));
    if (!Number.isFinite(v)) { setText(value.toFixed(digits)); return; }
    const c = Math.max(min, Math.min(max, v));
    if (Math.abs(c - value) > 1e-9) onCommit(c);
    setText(c.toFixed(digits));
  };
  return (
    <label class="field" for={id} title={props.title}>
      <span class="field-label">{label}</span>
      <span class="field-input">
        <input
          id={id} type="text" inputMode="decimal" value={text} disabled={props.disabled}
          onFocus={(e) => { focused.current = true; (e.target as HTMLInputElement).select(); }}
          onBlur={(e) => { focused.current = false; commit((e.target as HTMLInputElement).value); }}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { commit((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).blur(); }
            else if (e.key === 'Escape') { setText(value.toFixed(digits)); (e.target as HTMLInputElement).blur(); }
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const cur = parseFloat(text) || 0;
              const nv = Math.max(min, Math.min(max, cur + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)));
              setText(nv.toFixed(digits));
              onCommit(nv);
            }
          }}
        />
        {unit && <span class="field-unit">{unit}</span>}
      </span>
    </label>
  );
}

export function TextField(props: { label: string; value: string; onCommit: (v: string) => void; id?: string; placeholder?: string }) {
  const id = props.id ?? useId('tf');
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  return (
    <label class="field wide" for={id}>
      <span class="field-label">{props.label}</span>
      <input
        id={id} type="text" value={text} placeholder={props.placeholder}
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
        onBlur={() => text !== props.value && props.onCommit(text)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setText(props.value); (e.target as HTMLInputElement).blur(); } }}
      />
    </label>
  );
}

export function SelectField<T extends string>(props: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; id?: string }) {
  const id = props.id ?? useId('sf');
  return (
    <label class="field wide" for={id}>
      <span class="field-label">{props.label}</span>
      <select id={id} value={props.value} onChange={(e) => props.onChange((e.target as HTMLSelectElement).value as T)} onKeyDown={(e) => e.stopPropagation()}>
        {props.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function ColorField(props: { label: string; value: string; onChange: (v: string) => void; id?: string }) {
  const id = props.id ?? useId('cf');
  return (
    <label class="field" for={id}>
      <span class="field-label">{props.label}</span>
      <span class="field-input color">
        <input id={id} type="color" value={props.value} onChange={(e) => props.onChange((e.target as HTMLInputElement).value)} />
        <code>{props.value}</code>
      </span>
    </label>
  );
}

export function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void; id?: string; hint?: string }) {
  const id = props.id ?? useId('tg');
  return (
    <label class="toggle" for={id} title={props.hint}>
      <input id={id} type="checkbox" role="switch" checked={props.checked} onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)} />
      <span class="toggle-track" aria-hidden="true"><span class="toggle-thumb" /></span>
      <span>{props.label}</span>
    </label>
  );
}

export function Section({ title, children, actions }: { title: string; children: ComponentChildren; actions?: ComponentChildren }) {
  return (
    <section class="insp-section">
      <header><h3>{title}</h3>{actions}</header>
      <div class="insp-body">{children}</div>
    </section>
  );
}

export function Segmented<T extends string>(props: { value: T; options: { id: T; label: string; icon?: ComponentChildren; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div class="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button key={o.id} role="radio" aria-checked={props.value === o.id} class={props.value === o.id ? 'on' : ''} title={o.title ?? o.label} onClick={() => props.onChange(o.id)}>
          {o.icon}{o.label && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  );
}
