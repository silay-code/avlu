import { createHash } from 'node:crypto';
import { MemoryStore } from '../server/core/memory-store.js';
import { seed } from '../server/seed.js';
import { createService } from '../server/core/service.js';
import { codeAt } from '../shared/checkin.js';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/** Örnek veriyle yeni bir servis. Saat elle ilerletilebilir. */
export function fresh(start = Date.now()) {
  let t = start;
  const store = new MemoryStore(() => seed(start, sha256));
  const svc = createService(store, { sha256, now: () => t });
  return { svc, data: store.data, now: () => t, advance: (ms) => (t += ms) };
}

/** Ekranda o an görünen giriş ya da çıkış kodu (testte anahtara doğrudan erişerek). */
export const codeFor = (data, eventId, t, kind = 'giris') => codeAt(data.events.find((e) => e.id === eventId).checkinSecret, kind, t, sha256);
