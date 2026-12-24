const tz = undefined; // tarayıcının saat dilimi
const D = 86400000;

const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function dayLabel(t, now = Date.now()) {
  const diff = Math.round((dayStart(t) - dayStart(now)) / D);
  if (diff === 0) return 'Bugün';
  if (diff === 1) return 'Yarın';
  if (diff === -1) return 'Dün';
  return new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(t);
}
export const shortDay = (t) => new Intl.DateTimeFormat('tr-TR', { weekday: 'short', timeZone: tz }).format(t);
export const dayNum = (t) => new Date(t).getDate();
export const monthShort = (t) => new Intl.DateTimeFormat('tr-TR', { month: 'short', timeZone: tz }).format(t);
export const time = (t) => new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(t);
export const dateShort = (t) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: tz }).format(t);

export function ago(t, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'az önce';
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`;
  if (s < 86400) return `${Math.floor(s / 3600)} saat önce`;
  const d = Math.floor(s / 86400);
  if (d < 7) return `${d} gün önce`;
  return dateShort(t);
}

export function until(t, now = Date.now()) {
  const s = (t - now) / 1000;
  if (s <= 0) return 'şimdi';
  if (s < 3600) return `${Math.ceil(s / 60)} dk sonra`;
  if (s < 86400) return `${Math.round(s / 3600)} saat sonra`;
  return `${Math.round(s / 86400)} gün sonra`;
}

export const sameDay = (a, b) => dayStart(a) === dayStart(b);

export const nf = new Intl.NumberFormat('tr-TR');
