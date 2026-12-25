/*
 * API rotaları. Hem Node sunucusu hem de tarayıcı önizlemesi bu tabloyu kullanır,
 * böylece iki ortamda da aynı kurallar çalışır.
 * Her işleyici: (svc, actor, { params, query, body, ctx }) => yanıt
 * ctx: yalnızca sunucunun bildiği istek bilgisi (yoklamada cihaz çerezi ve ağ adresi); istemci belirleyemez.
 */
export const routes = [
  ['GET', '/api/rules', (s) => s.rules()],
  ['GET', '/api/pulse', (s, a) => s.pulse(a)],
  ['GET', '/api/access', (s, a) => s.access(a)],
  ['GET', '/api/me', (s, a) => s.me(a)],
  // Oturum yoksa 401 yerine null: ziyaretçi için hata değil, olağan durum.
  ['GET', '/api/session', (s, a) => ({ me: a ? s.me(a) : null })],
  ['PUT', '/api/me/profile', (s, a, { body }) => s.updateProfile(a, body)],
  ['PUT', '/api/me/follows', (s, a, { body }) => s.setFollows(a, body?.categories)],
  // KVKK: verinin dışa aktarılması (oturum çerezi temizleme ve hesap silme index.js içinde).
  ['GET', '/api/me/export', (s, a) => s.exportData(a)],
  // Yetkili: görevlendirme.
  ['GET', '/api/admin/users', (s, a, { query }) => s.adminOverview(a, query)],
  ['POST', '/api/admin/users/:id/roles', (s, a, { params, body }) => s.adminSetRoles(a, params.id, body)],
  // Bildirimler: liste, okunmamış sayısı (üst çubuk bunu dakikada bir sorar), okundu işareti.
  ['GET', '/api/notifications', (s, a) => s.notifications(a)],
  ['GET', '/api/notifications/unread', (s, a) => s.unreadCount(a)],
  ['POST', '/api/notifications/read', (s, a, { body }) => s.markNotificationsRead(a, body?.ids)],

  ['GET', '/api/events', (s, a, { query }) => s.listEvents(a, { category: query.category, past: query.past === '1' })],
  ['GET', '/api/events/sehir', (s) => s.cityEvents()], // ':id' satırından önce durmalı
  ['GET', '/api/events/:id', (s, a, { params }) => s.getEvent(a, params.id)],
  ['POST', '/api/events/:id/rsvp', (s, a, { params, body }) => s.rsvp(a, params.id, body?.going !== false)],
  // Yoklama. Öğrenci: kişisel QR ve ekrandaki kod. Etkinlik sahibi: kodlar, QR okutma, sonuçlar.
  ['GET', '/api/me/qr', (s, a) => s.myQr(a)],
  ['POST', '/api/events/:id/checkin', (s, a, { params, body, ctx }) => s.checkin(a, params.id, body, ctx)],
  ['GET', '/api/events/:id/code', (s, a, { params }) => s.eventCode(a, params.id)],
  ['POST', '/api/events/:id/scan', (s, a, { params, body }) => s.scanAttendee(a, params.id, body)],
  ['GET', '/api/events/:id/attendance', (s, a, { params }) => s.attendance(a, params.id)],
  ['POST', '/api/events/:id/attendance/approve-rest', (s, a, { params }) => s.approveRestAttendance(a, params.id)], // ':row' satırından önce durmalı
  ['POST', '/api/events/:id/attendance/finalize', (s, a, { params }) => s.finalizeAttendance(a, params.id)],
  ['POST', '/api/events/:id/attendance/:row', (s, a, { params, body }) => s.decideAttendance(a, params.id, params.row, body)],
  ['GET', '/api/events/:id/messages', (s, a, { params }) => s.eventMessages(a, params.id)],
  ['POST', '/api/events/:id/messages', (s, a, { params, body }) => s.postEventMessage(a, params.id, body)],
  ['POST', '/api/event-messages/:id/delete', (s, a, { params }) => s.deleteEventMessage(a, params.id)],
  // Öğrenci etkinliği önerisi: moderatör onayından sonra takvime girer.
  ['POST', '/api/event-proposals', (s, a, { body }) => s.proposeEvent(a, body)],
  ['GET', '/api/event-proposals/mine', (s, a) => s.myEventProposals(a)],
  ['GET', '/api/mod/events', (s, a) => s.modEvents(a)],
  ['POST', '/api/mod/event-proposals/:id', (s, a, { params, body }) => s.decideEventProposal(a, params.id, body)],

  ['GET', '/api/announcements', (s, a, { query }) => s.listAnnouncements(a, { category: query.category, importance: query.importance })],
  // Okulun sitesindeki duyurular (önbellekli; kaynak ve bağlantıyla).
  ['GET', '/api/announcements/okul', (s, a) => s.schoolAnnouncements(a)],
  ['GET', '/api/announcements/okul/:slug', (s, a, { params }) => s.schoolAnnouncement(a, params.slug)],
  // Duyuru yönetimi (rol: duyuru_yayinci).
  ['POST', '/api/announcements', (s, a, { body }) => s.createAnnouncement(a, body)],
  ['PUT', '/api/announcements/:id', (s, a, { params, body }) => s.updateAnnouncement(a, params.id, body)],
  ['POST', '/api/announcements/:id/remove', (s, a, { params }) => s.removeAnnouncement(a, params.id)],

  ['GET', '/api/listings', (s, a, { query }) => s.listListings(a, { category: query.category })],
  ['GET', '/api/listings/:id', (s, a, { params }) => s.getListing(a, params.id)],
  ['POST', '/api/listings', (s, a, { body }) => s.createListing(a, body || {})],
  ['POST', '/api/listings/:id/offers', (s, a, { params, body }) => s.makeOffer(a, params.id, body?.message)],
  ['POST', '/api/listings/:id/remove', (s, a, { params }) => s.removeListing(a, params.id)],
  ['PUT', '/api/listings/:id', (s, a, { params, body }) => s.updateListing(a, params.id, body)],
  ['POST', '/api/offers/:id/accept', (s, a, { params }) => s.acceptOffer(a, params.id)],
  ['POST', '/api/offers/:id/decline', (s, a, { params }) => s.declineOffer(a, params.id)],
  ['POST', '/api/offers/:id/withdraw', (s, a, { params }) => s.withdrawOffer(a, params.id)],
  ['POST', '/api/offers/:id/cancel', (s, a, { params }) => s.cancelSwap(a, params.id)],
  ['POST', '/api/offers/:id/confirm', (s, a, { params }) => s.confirmSwap(a, params.id)],
  // Takas mesajları: yalnızca kabul edilmiş takasın iki tarafı.
  ['GET', '/api/offers/:id/messages', (s, a, { params }) => s.swapMessages(a, params.id)],
  ['POST', '/api/offers/:id/messages', (s, a, { params, body }) => s.postSwapMessage(a, params.id, body?.body)],

  ['GET', '/api/posts', (s, a, { query }) => s.listPosts(a, { type: query.type, course: query.course })],
  ['GET', '/api/posts/:id', (s, a, { params }) => s.getPost(a, params.id)],
  ['POST', '/api/posts', (s, a, { body }) => s.createPost(a, body || {})],
  ['POST', '/api/posts/:id/responses', (s, a, { params, body }) => s.respond(a, params.id, body?.body)],
  ['POST', '/api/posts/:id/resolve', (s, a, { params, body }) => s.resolve(a, params.id, body?.responseId || null)],
  ['POST', '/api/posts/:id/useful', (s, a, { params }) => s.markUseful(a, params.id)],
  ['PUT', '/api/posts/:id', (s, a, { params, body }) => s.updatePost(a, params.id, body)],
  ['POST', '/api/posts/:id/delete', (s, a, { params }) => s.deletePost(a, params.id)],
  ['POST', '/api/responses/:id/delete', (s, a, { params }) => s.deleteResponse(a, params.id)],

  ['GET', '/api/civar/map', (s) => s.mapData()],
  ['GET', '/api/civar/kampus', (s, a, { query }) => s.campusData(query.y)],
  ['GET', '/api/civar/places', (s, a, { query }) => s.listPlaces(a, { cat: query.cat, q: query.q })],
  ['GET', '/api/civar/places/:id', (s, a, { params }) => s.getPlace(a, params.id)],
  ['POST', '/api/civar/places/:id/price', (s, a, { params, body }) => s.reportPrice(a, params.id, body?.level)],
  ['POST', '/api/civar/places/:id/fix', (s, a, { params, body }) => s.reportFix(a, params.id, body)],
  ['POST', '/api/civar/tips', (s, a, { body }) => s.addTip(a, body)],
  ['POST', '/api/civar/tips/:id/useful', (s, a, { params }) => s.markTipUseful(a, params.id)],
  ['POST', '/api/civar/tips/:id/delete', (s, a, { params }) => s.deleteTip(a, params.id)],
  ['POST', '/api/civar/suggestions', (s, a, { body }) => s.suggest(a, body)],
  ['POST', '/api/civar/places/:id/delete', (s, a, { params }) => s.deletePlace(a, params.id)],
  ['GET', '/api/civar/suggestions/mine', (s, a) => s.mySuggestions(a)],
  // Konum içerebildiği için rota isteği POST gövdesiyle gelir; adres çubuğunda ve sunucu kayıtlarında görünmez.
  ['POST', '/api/civar/plan', (s, a, { body }) => s.planTrip(a, body)],
  ['POST', '/api/civar/nearby', (s, a, { body }) => s.nearby(a, body || {})],
  ['GET', '/api/civar/stops/:id', (s, a, { params }) => s.stopInfo(a, params.id)],
  ['GET', '/api/civar/routes', (s) => s.routesInfo()],
  // Belediyenin herkese açık CBS servisi (sunucuda önbellekli): duraklar, hat güzergâhları, kart dolum noktaları.
  ['GET', '/api/civar/belediye', (s) => s.cbsOverview()],
  ['GET', '/api/civar/belediye/hat/:no', (s, a, { params }) => s.cbsLine(params.no)],
  ['GET', '/api/civar/belediye/durak/:id', (s, a, { params }) => s.cbsStop(a, params.id)],
  ['GET', '/api/mod/civar', (s, a) => s.modCivar(a)],
  ['POST', '/api/mod/suggestions/:id', (s, a, { params, body }) => s.decideSuggestion(a, params.id, body)],
  ['POST', '/api/mod/fixes/:id', (s, a, { params, body }) => s.decideFix(a, params.id, body)],

  ['POST', '/api/reports', (s, a, { body }) => s.createReport(a, body)],
  ['GET', '/api/mod/reports', (s, a) => s.modQueue(a)],
  ['POST', '/api/mod/reports/:type/:id', (s, a, { params, body }) => s.modResolve(a, params.type, params.id, body?.action)],
  ['GET', '/api/mod/audit', (s, a) => s.modAudit(a)],
  // Uyarı, geçici askı ve itiraz.
  ['POST', '/api/mod/sanctions', (s, a, { body }) => s.sanction(a, body)],
  ['POST', '/api/mod/appeals/:id', (s, a, { params, body }) => s.decideAppeal(a, params.id, body)],
  ['POST', '/api/me/sanctions/:id/appeal', (s, a, { params, body }) => s.appealSanction(a, params.id, body)],
].map(([method, path, handler]) => {
  const keys = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  return { method, path, re, keys, handler };
});

export function match(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (!m) continue;
    // Bozuk yüzde kodlaması ("/api/listings/%E0") URIError fırlatır; sunucu hatası yerine "yok" sayılır.
    try { return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) }; }
    catch { return null; }
  }
  return null;
}
