import { h } from '../lib/dom.js';
import { sectionHead, link } from '../ui/components.js';

/*
 * KVKK aydınlatma metni (6698 sayılı Kanun, md. 10). TASLAKTIR: içerik Avlu'nun gerçekte ne sakladığına göre
 * yazıldı (docs/MIMARI.md bölüm 4 ve 8.7), ama yayından önce okulun hukuk birimince gözden geçirilmeli;
 * veri sorumlusunun unvanı ve başvuru adresi okulunkiyle değiştirilmeli.
 * Kayıt formundaki onay kutusu ve giriş paneli bu sayfaya bağlanır.
 */
const SECTIONS = [
  ['Veri sorumlusu',
    h('p', 'Avlu\'yu yayımlayan üniversite (bundan sonra "okul"). Bu prototipte okulun unvanı ve iletişim bilgisi henüz yazılmadı; yayından önce eklenecek.')],
  ['Hangi verileri işliyoruz?',
    h('ul',
      h('li', h('b', 'Kimlik ve iletişim: '), 'ad, soyad, okul e-postası.'),
      h('li', h('b', 'Öğrencilik bilgisi: '), 'öğrenci numarası, bölüm, sınıf.'),
      h('li', h('b', 'Hesap güvenliği: '), 'şifren yalnızca geri çevrilemeyen bir özet (scrypt) olarak saklanır; şifrenin kendisi saklanmaz. Oturum anahtarı tarayıcında bir çerezde tutulur.'),
      h('li', h('b', 'Platformdaki katkıların: '), 'katıldığın etkinlikler ve yoklamalar, puan kayıtları, ilanlar, teklifler, takas mesajları, sorular, cevaplar, notlar, şikâyetler ve moderasyon kararları, ilgi alanların ve takip ettiğin duyuru kategorileri.'),
      h('li', h('b', 'Konum: '), 'yalnızca Civar\'da "Konumumu kullan" dersen tarayıcıdan alınır, o anki hesaplama için kullanılır ve hiçbir yerde saklanmaz.'))],
  ['Ne için işliyoruz?',
    h('ul',
      h('li', 'Hesabını açmak ve öğrenci olduğunu bir okul yetkilisinin doğrulayabilmesi için (kayıt onayı).'),
      h('li', 'Etkinlik katılımı, puan, takas, yardımlaşma ve duyuru özelliklerini sunmak için.'),
      h('li', 'Kötüye kullanımı önlemek: puan sınırları, şikâyetlerin incelenmesi, uyarı ve askı kararları.'),
      h('li', 'Sana bildirim göndermek (ör. teklifin kabul edildi, kaydın onaylandı).'))],
  ['Kimler görür?',
    h('ul',
      h('li', 'Diğer öğrenciler yalnızca adını, bölümünü, puanını ve herkese açık katkılarını görür. E-postan ve öğrenci numaran gösterilmez.'),
      h('li', 'İletişim bilgin yalnızca kabul edilmiş bir takasın iki tarafına açılır.'),
      h('li', 'Kayıt onayı için okulun görevlendirdiği yetkililer (ör. Öğrenci İşleri) ad, e-posta, öğrenci numarası ve bölümünü görür.'),
      h('li', 'Moderatörler yalnızca şikâyet edilen içeriği ve onunla ilgili kayıtları görür.'))],
  ['Üçüncü taraf hizmetler',
    h('p', 'Civar\'daki harita ve rotalar için tarayıcın doğrudan şu ortak hizmetlere istek gönderir: harita karoları (OpenFreeMap), yürüme süresi ve rotası (FOSSGIS OSRM, routing.openstreetmap.de), adres araması (Photon). Bu isteklerde senin hesap bilgin gitmez; ancak konumunu paylaştıysan yürüme süreleri için o konumun koordinatı ve aradığın adres metni bu hizmetlere iletilir, tarayıcının IP adresi de her internet isteğinde olduğu gibi onlara görünür. Okul hesabıyla girişte okulun kimlik sağlayıcısı kullanılır.'),
    h('p', 'Bunların dışında verilerin kimseye aktarılmaz, satılmaz, reklam için kullanılmaz.')],
  ['Hukuki sebep',
    h('p', 'Kişisel verilerin, 6698 sayılı Kanun\'un 5. maddesinin 2. fıkrasındaki sebeplere (ör. hizmetin sunulması için zorunlu olması, veri sorumlusunun meşru menfaati) dayanılarak işlenir. Hangi sebebin hangi veri için geçerli olduğu okulun hukuk birimince belirlenecektir.')],
  ['Ne kadar saklanır?',
    h('p', 'Hesabın açık kaldıkça. Hesabını sildiğinde kişisel kaydın, oturumların, bildirimlerin, katılım kayıtların ve puan defterin silinir. Yazdığın gönderi, cevap ve mesajlar konuşmaların anlamı bozulmasın diye kalır, ama adın yerine "Silinmiş hesap" yazar.')],
  ['Hakların (KVKK md. 11)',
    h('p', 'Verilerinin işlenip işlenmediğini öğrenme, bilgi isteme, düzeltilmesini ya da silinmesini isteme, aktarıldığı kişileri bilme, itiraz etme ve zarar gördüysen giderilmesini isteme hakkın var.'),
    h('ul',
      h('li', h('b', 'Verilerimi indir: '), 'katkı kartında, bütün kayıtların tek bir dosya olarak.'),
      h('li', h('b', 'Hesabımı sil: '), 'katkı kartında, onay yazarak.'),
      h('li', 'Diğer istekler için okulun veri sorumlusu başvuru adresine yazabilirsin (yayından önce eklenecek).'))],
];

export async function mount(root) {
  const el = h('div.wrap.kvkk-view',
    sectionHead({ domain: 'avlu', title: 'Aydınlatma metni', lead: 'Avlu hangi kişisel verilerini neden saklıyor, kimler görüyor ve hakların neler.' }),
    h('p.kvkk-draft', { role: 'note' }, h('b', 'Taslak. '), 'Bu metin Avlu\'nun gerçekte ne sakladığına göre yazıldı, ama okulun hukuk birimince henüz onaylanmadı.'),
    ...SECTIONS.map(([title, ...body]) => h('section.kvkk-sec', h('h2.kvkk-h', title), ...body)),
    h('p.fine', 'Son güncelleme: 17 Aralık 2026.'),
    link('/', { class: 'btn btn-quiet' }, 'Ana sayfaya dön'));
  root.append(el);
  return { destroy() {} };
}
