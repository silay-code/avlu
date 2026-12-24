// Belediye ulaşım servisi anahtarını doğrular: bir rota ve bir durak sorgusu (toplam 2 istek; hız sınırının çok altında).
// Kullanım (anahtar dosyaya yazılmaz, ortam değişkeninden okunur):
//   PowerShell:  $env:AVLU_DENIZLI_API_KEY="anahtar"; npm run denizli-dene
//   macOS/Linux: AVLU_DENIZLI_API_KEY=anahtar npm run denizli-dene
// İsteğe bağlı: --durak=532 (belediyenin durak numarası), --nereye=37.7765,29.0864 (varış; varsayılan şehir merkezi).
import { createDenizliProvider } from '../server/providers/denizli.js';

const key = process.env.AVLU_DENIZLI_API_KEY;
if (!key) {
  console.error('AVLU_DENIZLI_API_KEY tanımlı değil. Anahtarı Denizli Büyükşehir Belediyesi Ulaşım Dairesi\'nden iste: https://ulasim.denizli.bel.tr/iletisim');
  process.exit(1);
}
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const campus = [37.73916, 29.101268];                       // Kınıklı Kampüsü
const to = arg('nereye', '37.7765,29.0864').split(',').map(Number); // Delikliçınar (şehir merkezi)
const stop = arg('durak', '532');

const p = createDenizliProvider({ key });
let ok = true;
console.log('1/2 Rota: Kınıklı Kampüsü -> şehir merkezi, şimdi');
try {
  const r = await p.plan({ from: { at: campus, name: 'Kampüs' }, to: { at: to, name: 'Merkez' }, at: Date.now() });
  console.log(`   ${r.options.length} seçenek.`);
  for (const o of r.options) console.log(`   - ${o.minutes} dk, ${o.transfers} aktarma: ${o.legs.filter((l) => l.kind === 'ride').map((l) => l.short).join(' > ') || 'yürüyüş'}`);
  if (!r.options.length) console.log('   Uyarı: seçenek dönmedi. Saat geç olabilir ya da yanıt biçimi belgeden farklı olabilir.');
} catch (e) { ok = false; console.error(`   HATA: ${e.message}`); }

console.log(`2/2 Durak ${stop}: canlı kalkışlar`);
try {
  const d = await p.live(stop);
  if (!d) console.log('   Durak numarası geçersiz.');
  else if (!d.length) console.log('   Şu an yaklaşan otobüs yok (gece olabilir).');
  else for (const g of d) console.log(`   - ${g.short} ${g.headsign}: ${g.next.map((n) => `${n.inMin} dk`).join(', ')}`);
} catch (e) { ok = false; console.error(`   HATA: ${e.message}`); }

console.log(ok
  ? '\nAnahtar çalışıyor. Sunucuyu aynı ortam değişkeniyle başlatınca Ulaşım sekmesi belediyenin sefer saatlerini ve canlı kalkışları kullanır.'
  : '\nEn az bir sorgu başarısız. 401/403 ise anahtarı, 429 ise birkaç dakika bekleyip yeniden dene; yanıt biçimi farklıysa server/providers/denizli.js güncellenmeli.');
process.exit(ok ? 0 : 1);
