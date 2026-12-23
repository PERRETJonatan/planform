import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CATALOG, CATEGORIES, customCatalog, type CatalogItem } from './catalog';
import { thumbnail, cachedThumb, dropThumb } from './thumbs';
import { addCustomModel, removeCustomModel, customVersion } from './custom';
import { furnitureToPlace, tool, toast } from '../state/store';
import { setTool } from '../ui/Shell';
import { showError } from '../persistence/project';
import { Icon } from '../ui/icons';

function Thumb({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(() => cachedThumb(id));
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (url) return;
    let alive = true;
    // render only once scrolled into view
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); thumbnail(id).then((u) => alive && setUrl(u)); }
    });
    io.observe(el.current!);
    return () => { alive = false; io.disconnect(); };
  }, [id]);
  return <div class="lib-thumb" ref={el}>{url ? <img src={url} alt="" draggable={false} /> : <span class="spinner" aria-hidden="true" />}</div>;
}

function Item({ it, onRemove }: { it: CatalogItem; onRemove?: () => void }) {
  const active = tool.value === 'furniture' && furnitureToPlace.value === it.id;
  const dims = `${Math.round(it.size.w * 100)}×${Math.round(it.size.d * 100)} cm`;
  return (
    <div class="lib-item-wrap">
      <button
        class={`lib-item${active ? ' on' : ''}`} draggable title={`${it.name} — ${dims}. Click to place, or drag onto the plan.`}
        aria-pressed={active}
        onClick={() => { furnitureToPlace.value = it.id; setTool('furniture'); }}
        onDragStart={(e) => { e.dataTransfer?.setData('application/x-planform-item', it.id); e.dataTransfer!.effectAllowed = 'copy'; }}
      >
        <Thumb id={it.id} />
        <span>{it.name}</span>
        <small class="muted">{dims}</small>
      </button>
      {onRemove && <button class="icon-btn danger lib-remove" aria-label={`Remove ${it.name}`} title="Remove from library" onClick={onRemove}><Icon name="trash" size={14} /></button>}
    </div>
  );
}

export function LibraryPanel() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('All');
  void customVersion.value; // re-render when custom items change
  const custom = customCatalog();
  const all = useMemo(() => [...CATALOG, ...custom], [custom.length, customVersion.value]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = (it: CatalogItem) =>
    (cat === 'All' || (cat === 'My models' ? !!it.custom : it.category === cat)) &&
    words.every((w) => [it.name, it.category, it.id, ...it.tags].join(' ').toLowerCase().includes(w));
  const shown = all.filter(match);
  const groups: [string, CatalogItem[]][] = [];
  if (shown.some((i) => i.custom)) groups.push(['My models', shown.filter((i) => i.custom)]);
  for (const c of CATEGORIES) {
    const list = shown.filter((i) => !i.custom && i.category === c);
    if (list.length) groups.push([c, list]);
  }
  const upload = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.glb';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      try {
        const id = await addCustomModel(f);
        toast(`Added ${f.name} to your models`, 'success');
        furnitureToPlace.value = id;
        setTool('furniture');
      } catch (e) { showError(e, 'Could not add the model'); }
    };
    inp.click();
  };
  return (
    <div class="library">
      <div class="lib-search">
        <input type="search" placeholder="Search furniture…" aria-label="Search furniture" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <div class="lib-chips" role="tablist" aria-label="Categories">
          {['All', ...CATEGORIES, ...(custom.length ? ['My models'] : [])].map((c) => (
            <button key={c} role="tab" aria-selected={cat === c} class={`chip${cat === c ? ' on' : ''}`} onClick={() => setCat(c)}>{c}</button>
          ))}
        </div>
      </div>
      {groups.map(([name, list]) => (
        <section class="lib-cat" key={name}>
          <h3>{name}</h3>
          <div class="lib-grid">
            {list.map((it) => <Item key={it.id} it={it} onRemove={it.custom ? () => { dropThumb(it.id); void removeCustomModel(it.id); } : undefined} />)}
          </div>
        </section>
      ))}
      {!groups.length && <p class="muted lib-empty">Nothing matches “{q}”.</p>}
      <div class="lib-footer">
        <button class="btn" onClick={upload}><Icon name="upload" size={15} />Add your own model (.glb)</button>
        <p class="muted">Custom models stay in this browser and are scaled to the size you give them.</p>
      </div>
    </div>
  );
}
