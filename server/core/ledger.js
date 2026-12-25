import { RULES, DAILY_TOTAL_CAP, CAP_EXEMPT, TASKS } from '../../shared/policy.js';

/*
 * Katkı defteri. Puan hiçbir zaman doğrudan bir sayaçta tutulmaz;
 * her zaman defterdeki kayıtların toplamıdır. Böylece her puanın nereden geldiği izlenebilir,
 * kötüye kullanım tespit edildiğinde kayıt geri alınabilir (negatif kayıt).
 * Deftere yalnızca kayıt eklenir; değiştirme ve silmeyi veritabanı da reddeder (db/schema.js, LEDGER_TRIGGERS).
 *
 * Bir katkı sınırlara takılırsa yine de defterde görünür (puanı 0, nedeni yazılı):
 * öğrencinin yaptığı iş kaybolmaz, yalnızca puana dönüşmez.
 */

const DAY = 86400000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function pointsOf(data, userId) {
  let s = 0;
  for (const e of data.ledger) if (e.userId === userId) s += e.points;
  return Math.max(0, s);
}

/**
 * approvedBy, reason, eventId: etkinlik puanlarında puanı kimin, neden ve hangi etkinlik için onayladığı.
 * @returns {{entry: object, capped: string|null}|null} null: aynı katkı zaten kayıtlı
 */
export function award(data, { userId, rule, ref, pairWith = null, points: override, now, newId, approvedBy, reason, eventId }) {
  const r = RULES[rule];
  if (!r) throw new Error('Bilinmeyen kural: ' + rule);
  const mine = data.ledger.filter((e) => e.userId === userId);

  if (r.once && mine.some((e) => e.rule === rule && e.ref === ref)) return null;

  let points = override ?? r.points;
  let capped = null;

  if (pairWith && r.pairMax) {
    const since = now - r.pairWindowDays * DAY;
    const n = mine.filter((e) => e.rule === rule && e.pairWith === pairWith && e.at >= since && e.points > 0).length;
    if (n >= r.pairMax) { points = 0; capped = `Aynı kişiyle ${r.pairWindowDays} gün içindeki sınıra ulaşıldı.`; }
  }
  if (points > 0 && r.weeklyCount) {
    const n = mine.filter((e) => e.rule === rule && e.at >= now - 7 * DAY && e.points > 0).length;
    if (n >= r.weeklyCount) { points = 0; capped = 'Bu hafta için bu tür katkının puan sınırına ulaşıldı.'; }
  }
  const today = startOfDay(now);
  if (points > 0 && r.daily) {
    const used = mine.filter((e) => e.rule === rule && e.at >= today).reduce((a, e) => a + e.points, 0);
    const left = Math.max(0, r.daily - used);
    if (left < points) { points = left; capped = 'Bu tür katkı için günlük puan sınırına ulaşıldı.'; }
  }
  // Tek seferlik görevler (en fazla 30 puan) ve etkinlik puanları bu sınıra takılmaz; aksi hâlde sınırı
  // dolduran öğrencinin görevi "tamamlandı" görünür ama puansız kalırdı.
  if (points > 0 && !CAP_EXEMPT.includes(rule)) {
    const used = mine.filter((e) => e.at >= today && e.points > 0 && !CAP_EXEMPT.includes(e.rule)).reduce((a, e) => a + e.points, 0);
    const left = Math.max(0, DAILY_TOTAL_CAP - used);
    if (left < points) { points = left; capped = 'Günlük toplam puan sınırına ulaşıldı.'; }
  }

  const entry = { id: newId(), userId, rule, ref, points, pairWith, at: now, note: capped, ...(eventId ? { approvedBy, reason, eventId } : {}) };
  data.ledger.push(entry);
  return { entry, capped };
}

/** Tek seferlik başlangıç görevi. */
export function completeTask(data, { userId, taskId, now, newId }) {
  const t = TASKS.find((x) => x.id === taskId);
  if (!t) return null;
  return award(data, { userId, rule: 'task', ref: taskId, points: t.points, now, newId });
}
