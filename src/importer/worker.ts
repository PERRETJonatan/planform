/// <reference lib="webworker" />
// Scan import worker: keeps GLB parsing and geometry work off the UI thread.
import { importScanBuffer } from './pipeline';

self.onmessage = async (e: MessageEvent<{ buffer: ArrayBuffer; fileName: string }>) => {
  try {
    const res = await importScanBuffer(e.data.buffer, e.data.fileName);
    (self as unknown as Worker).postMessage({ ok: true, ...res }, res.rawGlb ? [res.rawGlb] : []);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, message: (err as Error)?.message ?? String(err) });
  }
};
