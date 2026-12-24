import { createEngine } from './vector-engine.js';

// Vektör karolar bu iş parçacığında indirilir, çözülür ve OffscreenCanvas'a çizilir; ana iş parçacığı
// yalnızca hazır görüntüyü yerleştirir. OffscreenCanvas 2B yoksa ana tarafa haber verilir.
let ok = false;
try { ok = typeof OffscreenCanvas === 'function' && !!new OffscreenCanvas(1, 1).getContext('2d'); } catch { ok = false; }
if (!ok) self.postMessage({ type: 'nooffscreen' });
else {
  const handle = createEngine((m, transfer) => self.postMessage(m, transfer || []), {
    makeCanvas: (size) => new OffscreenCanvas(size, size),
    finish: (c) => c.transferToImageBitmap(),
  });
  self.onmessage = (e) => handle(e.data);
  self.postMessage({ type: 'alive' });
}
