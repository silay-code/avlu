/*
 * Etkinliği takvime ekleme: iCalendar (RFC 5545) dosyası tarayıcıda üretilir ve indirilir.
 * Google Takvim, Apple Takvim ve Outlook açar. Saatler UTC yazılır; takvim uygulaması yerel saate çevirir.
 * Dosyada 1 saat önce çalan bir hatırlatma (VALARM) vardır.
 */
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** 75 baytı aşan satırlar katlanır (UTF-8 karakter ortasından bölünmeden). */
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (out.length ? 74 : 75)) { out.push(cur); cur = ''; }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function eventIcs(ev, { url, now = Date.now() } = {}) {
  const desc = [ev.summary, `Düzenleyen: ${ev.org}`, url ? `Avlu: ${url}` : null].filter(Boolean).join('\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Avlu//Kampus etkinlikleri//TR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${ev.id}@avlu`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(ev.startsAt)}`,
    `DTEND:${stamp(ev.endsAt)}`,
    `SUMMARY:${esc(ev.title)}`,
    `LOCATION:${esc(ev.place)}`,
    `DESCRIPTION:${esc(desc)}`,
    url ? `URL:${url}` : null,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT1H', `DESCRIPTION:${esc(ev.title)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean).map(fold).join('\r\n') + '\r\n';
}

export function downloadIcs(ev) {
  const url = `${location.origin}/etkinlikler/${ev.slug}`;
  const blob = new Blob([eventIcs(ev, { url })], { type: 'text/calendar;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href; a.download = `${ev.slug || 'etkinlik'}.ics`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
