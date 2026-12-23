import { useEffect, useState } from 'preact/hooks';
import { screen, prefs, setPrefs } from '../state/store';
import { Editor } from './Shell';
import { Dialogs } from './Dialogs';
import { Icon } from './icons';
import { handleFiles, openFilePicker } from '../app/files';
import { listProjects, deleteProject, type ProjectSummary } from '../persistence/idb';
import { newBlankProject, newSampleProject, openProject } from '../persistence/project';

export function App() {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e)) { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); } };
    const over = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) handleFiles(e.dataTransfer.files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    const sample = () => newSampleProject();
    const open = () => openFilePicker();
    window.addEventListener('planform:sample', sample);
    window.addEventListener('planform:open', open);
    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over); window.removeEventListener('drop', drop);
      window.removeEventListener('planform:sample', sample); window.removeEventListener('planform:open', open);
    };
  }, []);
  return (
    <>
      {screen.value === 'start' ? <StartScreen /> : <Editor />}
      {dragging && (
        <div class="drop-overlay" aria-hidden="true">
          <div><Icon name="upload" size={40} /><p>Drop to import</p><small>.glb / .gltf / Polycam .zip · .json plan · .png / .jpg underlay</small></div>
        </div>
      )}
      <Dialogs />
    </>
  );
}

function StartScreen() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const refresh = () => listProjects().then(setProjects).catch(() => setProjects([]));
  useEffect(() => { refresh(); }, []);
  const p = prefs.value;
  return (
    <div class="start">
      <header class="start-head">
        <div class="brand big"><span class="logo"><Icon name="room" size={20} /></span><span class="brand-name">Planform</span></div>
        <button class="icon-btn" onClick={() => { const t = p.theme === 'dark' ? 'light' : 'dark'; setPrefs({ theme: t }); document.documentElement.dataset.theme = t; }} aria-label="Toggle theme" title="Toggle theme"><Icon name={p.theme === 'dark' ? 'sun' : 'moon'} /></button>
      </header>
      <section class="hero">
        <button class="dropzone" onClick={openFilePicker} aria-label="Import a 3D scan or plan file">
          <Icon name="scan" size={44} />
          <h1>Drop a 3D scan (.glb) here, or start drawing</h1>
          <p>Polycam or RoomPlan-based scanner exports (.glb, .gltf, .zip) become an editable floor plan — rooms, walls, doors, windows and furniture. Everything stays on this device.</p>
          <span class="btn primary">Choose a file…</span>
        </button>
        <div class="hero-actions">
          <button class="card-btn" onClick={newSampleProject}>
            <Icon name="sparkle" size={22} /><b>Load sample apartment</b><span>A furnished 2-bedroom flat with lights and sensors</span>
          </button>
          <button class="card-btn" onClick={newBlankProject}>
            <Icon name="plus" size={22} /><b>Blank plan</b><span>Draw walls and rooms by hand, or trace an image</span>
          </button>
        </div>
      </section>
      <section class="projects" aria-label="Recent projects">
        <h2>Recent projects</h2>
        {projects === null ? <p class="muted">Loading…</p> : projects.length === 0 ? (
          <p class="muted">No projects yet. Your work is saved automatically in this browser.</p>
        ) : (
          <ul class="project-grid">
            {projects.map((pr) => (
              <li key={pr.id} class="project-card">
                <button class="project-open" onClick={() => openProject(pr.id)} aria-label={`Open ${pr.name}`}>
                  <div class="thumb">{pr.thumb ? <img src={pr.thumb} alt="" /> : <Icon name="room" size={32} />}</div>
                  <div class="meta"><b>{pr.name}</b><span>{pr.rooms} rooms · {new Date(pr.updatedAt).toLocaleString()}</span></div>
                </button>
                <button class="icon-btn danger" aria-label={`Delete ${pr.name}`} title="Delete project"
                  onClick={async () => { if (confirm(`Delete "${pr.name}"? This cannot be undone.`)) { await deleteProject(pr.id); refresh(); } }}>
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <footer class="start-foot muted small">No account, no cloud: plans are stored in this browser (IndexedDB). Export JSON to keep a copy.</footer>
    </div>
  );
}
