// Main-thread side of scan import: runs the worker, then opens the result.
import ImportWorker from './worker?worker&inline';
import { busy, dialog, toast } from '../state/store';
import { openDocAsProject } from '../persistence/project';
import { loadPlan } from '../model/schema';
import type { PipelineResult } from './pipeline';

function inWorker(buffer: ArrayBuffer, fileName: string): Promise<PipelineResult> {
  return new Promise((resolve, reject) => {
    let w: Worker;
    try { w = new ImportWorker(); } catch (e) { reject(e); return; }
    w.onmessage = (e) => {
      w.terminate();
      if (e.data.ok) resolve(e.data as PipelineResult);
      else reject(Object.assign(new Error(e.data.message), { fromWorker: true }));
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'The import worker failed.')); };
    w.postMessage({ buffer, fileName }, [buffer]);
  });
}

export async function runScanImport(f: File): Promise<void> {
  busy.value = `Reading ${f.name}…`;
  try {
    const buffer = await f.arrayBuffer();
    let res: PipelineResult;
    try {
      res = await inWorker(buffer.slice(0), f.name);
    } catch (e) {
      if ((e as any).fromWorker) throw e;
      // workers unavailable (e.g. some file:// setups): do it here
      const { importScanBuffer } = await import('./pipeline');
      res = await importScanBuffer(buffer, f.name);
    }
    const doc = loadPlan(res.doc); // validate like any other plan
    const isGlb = f.name.toLowerCase().endsWith('.glb');
    const scanBlob = res.rawGlb ? new Blob([res.rawGlb], { type: 'model/gltf-binary' }) : isGlb ? f : undefined;
    await openDocAsProject(doc, { scanBlob });
    dialog.value = { kind: 'importReport', report: res.report };
    toast(`Imported ${f.name}`, 'success');
  } finally {
    busy.value = null;
  }
}
