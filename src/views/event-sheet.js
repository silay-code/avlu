import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, can } from '../lib/session.js';
import { dayLabel, time, until, ago } from '../lib/format.js';
import { sheet, toast, errorToast, lockPanel, confirmAction, reportBox, mapButton } from '../ui/components.js';
import { posterComposite } from '../ui/poster.js';
import { openLogin } from '../ui/login.js';
import { downloadIcs } from '../lib/ics.js';
import { ownerBox, studentBox } from '../ui/attendance.js';

function posterOf(ev) {
  const poster = posterComposite(ev, 420);
  poster.classList.add('sheet-poster');
  poster.setAttribute('role', 'img');
  poster.setAttribute('aria-label', `${ev.title} afişi`);
  return poster;
}
const icsButton = (ev) => h('button.btn.btn-quiet', { type: 'button', onClick: () => { downloadIcs(ev); toast('Takvim dosyası indirildi. Açınca etkinlik takvimine eklenir; 1 saat önce hatırlatır.'); } }, 'Takvimime ekle');

/** Şehir etkinliği (belediyenin programından): katılım, yoklama ve konuşma yok; kaynağa ya da bilete gönderir. */
function openCityEvent(ev, { onClose } = {}) {
  const s = sheet({ title: ev.title, ink: ev.art.ink, label: `${ev.category} · Denizli`, onClose });
  fill(s.body,
    h('div.event-sheet', posterOf(ev),
      h('dl.event-facts',
        h('div', h('dt', 'Ne zaman'), h('dd', `${dayLabel(ev.startsAt)}, ${time(ev.startsAt)}`, h('span.when-rel', ev.startsAt <= Date.now() ? ' (başladı)' : ` (${until(ev.startsAt)})`))),
        h('div', h('dt', 'Nerede'), h('dd', ev.place)),
        h('div', h('dt', 'Düzenleyen'), h('dd', ev.org)),
        ev.age ? h('div', h('dt', 'Yaş'), h('dd', `${ev.age} yaş ve üzeri`)) : null)),
    h('div.event-actions',
      h('a.btn.btn-ink', { href: ev.url, target: '_blank', rel: 'noopener' }, ev.ticket ? 'Bilet al ↗' : 'Programı gör ↗', h('span.sr-only', ' (yeni sekmede açılır)')),
      icsButton(ev)));
  return s;
}

/** Etkinlik ayrıntısı: ana sayfa ve Etkinlikler aynı paneli kullanır. */
export function openEvent(evIn, { onClose, onChange } = {}) {
  if (evIn.city) return openCityEvent(evIn, { onClose });
  let ev = evIn;
  let owner = null; // etkinlik sahibinin yoklama kutusu (kod sayacı çalışır)
  const s = sheet({ title: ev.title, ink: ev.art?.ink || 'pink', label: ev.category, onClose: () => { owner?.stop(); onClose?.(); } });
  const render = () => {
    s.setTitle(ev.title);
    const now = Date.now();
    const live = ev.startsAt <= now && ev.endsAt >= now;
    const ended = ev.endsAt < now;
    const poster = posterOf(ev);
    const actions = h('div.event-actions');
    if (ended) {
      actions.append(h('p.fine', 'Bu etkinlik sona erdi.'));
    } else if (!session.me) {
      actions.append(lockPanel('events.rsvp', { onLogin: () => openLogin({ reason: 'Katılacağını bildirmek için giriş yap.', then: () => openEvent(ev, { onClose, onChange }) }) }));
    } else {
      const going = ev.mine?.going;
      const full = ev.seatsLeft === 0 && !going;
      actions.append(h('button.btn', {
        type: 'button', class: going ? 'btn-quiet' : 'btn-ink', disabled: full,
        onClick: async (e) => {
          const btn = e.currentTarget; // await'ten sonra e.currentTarget null olur
          btn.disabled = true;
          try {
            ev = await api.post(`/api/events/${ev.id}/rsvp`, { going: !going });
            toast(going ? 'Katılımını geri aldın.' : 'Katılacağını bildirdin. Puan için etkinlikte yoklama vermeyi unutma.');
            onChange?.(ev); render();
          } catch (err) { errorToast(err); btn.disabled = false; }
        },
      }, full ? 'Yer kalmadı' : going ? 'Katılmayacağım' : 'Katılacağım'));
    }

    // Takvime ekle: giriş gerektirmez, dosya tarayıcıda üretilir.
    if (!ended) actions.append(icsButton(ev));

    owner?.stop();
    owner = ev.canManage ? ownerBox(ev, s.dlg) : null;
    const checkin = studentBox(ev, { onDone: (next) => { ev = next; onChange?.(ev); render(); } });

    fill(s.body, 
      h('div.event-sheet',
        poster,
        h('dl.event-facts',
          h('div', h('dt', 'Ne zaman'), h('dd', `${dayLabel(ev.startsAt)}, ${time(ev.startsAt)} ile ${time(ev.endsAt)} arası`, live ? h('span.live-tag', 'Şu an sürüyor') : h('span.when-rel', ended ? ' (sona erdi)' : ` (${until(ev.startsAt)})`))),
          h('div', h('dt', 'Nerede'), h('dd.event-where', h('span', ev.place), mapButton(ev))),
          h('div', h('dt', 'Düzenleyen'), h('dd', ev.org, ev.proposed && ev.proposer ? h('span.when-rel', ` (öğrenci önerisi: ${ev.proposer.name})`) : null)),
          h('div', h('dt', 'Katılım'), h('dd', `${ev.going} kişi katılacağını bildirdi`, ev.capacity ? `, ${ev.seatsLeft} yer kaldı` : ''))),
        h('p.prose.event-summary', ev.summary || '')),
      actions,
      owner?.el,
      checkin,
      talk,
      h('p.fine.points-note', `Katılacağını bildirmek puan kazandırmaz. Etkinlikte yoklama verirsen ${session.rules.rules.event_checkin.points} puan${ev.attendance.size === 'buyuk' ? `, hem girişte hem çıkışta verirsen ${session.rules.rules.event_full.points} puan daha` : ''} kazanırsın. Puan, etkinlik sahibi sonuçları kesinleştirince işlenir.`),
      // Öğrencinin önerdiği etkinlik kurallara aykırıysa şikâyet edilebilir (kulüp ve okul etkinlikleri edilmez).
      ev.proposed && session.me && !ev.canManage ? reportBox('event', ev.id) : null,
    );
  };
  /* ---------- Konuşma ---------- */
  // Panel her çizildiğinde aynı düğüm yeniden eklenir; yazılmakta olan mesaj kaybolmaz.
  const KIND_HINT = {
    mesaj: 'Etkinlikle ilgili aklındakini yaz.',
    soru: 'Düzenleyenlere sor; görevlinin yanıtı işaretli görünür.',
    birlikte: 'Tek gitmek istemiyorsan yol arkadaşı ara. Buluşma yeri ve saati önerebilirsin; telefon numarası paylaşma.',
  };
  const talk = h('section.event-talk', { 'aria-label': 'Etkinlik hakkında konuşma' });
  let talkState = null;
  let replyingTo = null; // yanıt formu açık olan mesaj: { id, root, name, draft }
  let mainForm = null;   // yeni konu formu bir kez kurulur; yanıt açılıp kapanınca yazılan kaybolmaz
  const kinds = () => session.rules?.catalog?.EVENT_MESSAGE_KINDS || { mesaj: 'Mesaj', soru: 'Soru', birlikte: 'Birlikte gidelim' };
  const canWrite = () => talkState?.open && can('events.discuss');
  const loadTalk = async () => {
    try { talkState = await api.get(`/api/events/${ev.id}/messages`); renderTalk(); } catch (e) { errorToast(e); }
  };
  const sendMessage = async (payload) => {
    talkState = await api.post(`/api/events/${ev.id}/messages`, payload);
  };

  const messageItem = (m, isReply) => {
    if (m.removed) return h('div.talk-msg.is-removed', h('p.fine', 'Bu mesaj kaldırıldı.'));
    return h('div.talk-msg', { id: `talk-${m.id}` },
      h('p.response-author', `${m.author.name}, ${m.author.dept}`, h('span', ago(m.createdAt)),
        m.kind !== 'mesaj' ? h('b.tag', { dataset: { kind: m.kind } }, kinds()[m.kind]) : null,
        m.byOrganizer ? h('b.tag.tag-ink', 'Düzenleyen') : m.going ? h('b.tag', 'Katılacak') : null),
      isReply && m.replyToName ? h('p.talk-replyto', `Yanıt: ${m.replyToName}`) : null,
      h('p.response-body', m.body),
      h('div.talk-actions',
        canWrite() ? h('button.text-link', { type: 'button', 'aria-expanded': String(replyingTo?.id === m.id), onClick: () => openReply(m) }, 'Yanıtla') : null,
        m.isMine ? confirmAction({
          label: 'Mesajımı sil', question: 'Mesajın konuşmadan kaldırılacak. Bu geri alınamaz.', confirmLabel: 'Sil',
          onConfirm: async () => {
            try { talkState = await api.post(`/api/event-messages/${m.id}/delete`); toast('Mesajın silindi.'); renderTalk(); } catch (e) { errorToast(e); renderTalk(); }
          },
        }) : session.me ? reportBox('event_message', m.id, { corner: true }) : null));
  };

  const renderTalk = () => {
    if (!talkState) return;
    const { messages, open, count } = talkState;
    // Kök mesajlar sırayla, yanıtları kendi altlarında.
    const roots = messages.filter((m) => !m.replyTo);
    fill(talk,
      h('h3.sub-title', count ? `Konuşma: ${count} mesaj` : 'Konuşma'),
      roots.length ? null : h('p.fine', open ? 'Henüz kimse yazmadı. Tek gitmek istemiyorsan ya da sormak istediğin bir şey varsa ilk mesajı sen yaz.' : 'Bu etkinliğin altında mesaj yok.'),
      roots.length ? h('ol.response-list', roots.map((m) => {
        const replies = messages.filter((r) => r.replyTo === m.id);
        const formHere = replyingTo?.root === m.id;
        return h('li.response.talk-thread', { class: m.byOrganizer ? 'is-organizer' : '' },
          messageItem(m, false),
          replies.length || formHere ? h('ol.talk-replies', { 'aria-label': 'Yanıtlar' },
            replies.map((r) => h('li', { class: r.byOrganizer ? 'is-organizer' : '' }, messageItem(r, true))),
            formHere ? h('li', replyForm()) : null) : null);
      })) : null,
      !open ? (roots.length ? h('p.fine', 'Etkinlik sona erdi; konuşma artık yalnızca okunabilir.') : null)
        : !can('events.discuss') ? lockPanel('events.discuss', { onLogin: () => openLogin({ reason: 'Etkinliğin altına yazmak için giriş yap.', then: () => openEvent(ev, { onClose, onChange }) }) })
        : (mainForm ||= composeTalk()),
    );
  };

  const focusReplyButton = (id) => talk.querySelector(`#talk-${id} .talk-actions .text-link`)?.focus();
  const openReply = (m) => {
    const closing = replyingTo?.id === m.id;
    replyingTo = closing ? null : { id: m.id, root: m.replyTo || m.id, name: m.author.name, draft: '' };
    renderTalk();
    if (closing) focusReplyButton(m.id); else talk.querySelector('#talk-reply')?.focus();
  };

  const replyForm = () => {
    const target = replyingTo;
    const ta = h('textarea.textarea', {
      id: 'talk-reply', required: true, minlength: '2', maxlength: '500', rows: '2',
      onInput: (e) => { target.draft = e.target.value; },
    });
    ta.value = target.draft;
    const err = h('p.form-error', { role: 'alert' });
    const send = h('button.btn.btn-ink', { type: 'submit' }, 'Yanıtla');
    const cancel = () => { replyingTo = null; renderTalk(); focusReplyButton(target.id); };
    return h('form.form.talk-reply-form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = ''; send.disabled = true;
        try {
          await sendMessage({ body: ta.value, replyTo: target.id });
          replyingTo = null;
          toast('Yanıtın gönderildi.');
          renderTalk();
        } catch (ex) { err.textContent = ex.message; send.disabled = false; }
      },
      // Esc yalnızca yanıt formunu kapatır, paneli değil.
      onKeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } },
    },
      h('div.field', h('label', { for: 'talk-reply' }, `Yanıtın (${target.name})`), ta),
      err,
      h('div.confirm-actions', send, h('button.btn.btn-quiet', { type: 'button', onClick: cancel }, 'Vazgeç')));
  };

  const composeTalk = () => {
    const ta = h('textarea.textarea', { id: 'talk-body', required: true, minlength: '2', maxlength: '500', rows: '3' });
    const hint = h('p.hint', { id: 'talk-hint' }, KIND_HINT.mesaj);
    const err = h('p.form-error', { role: 'alert' });
    const send = h('button.btn.btn-ink', { type: 'submit' }, 'Gönder');
    const form = h('form.form.event-talk-form', {
      onSubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        const kind = form.querySelector('input[name="talk-kind"]:checked')?.value || 'mesaj';
        send.disabled = true;
        try {
          await sendMessage({ kind, body: ta.value });
          mainForm = null; // gönderilince boş bir form
          toast('Mesajın etkinliğin altında.');
          renderTalk();
          talk.querySelector('.response-list > li:last-child')?.scrollIntoView({ block: 'nearest' });
        } catch (ex) { err.textContent = ex.message; send.disabled = false; }
      },
    },
      h('fieldset.talk-kinds', h('legend.label', 'Yeni konu aç'),
        Object.entries(kinds()).map(([k, v]) => h('label.check', h('input', {
          type: 'radio', name: 'talk-kind', value: k, checked: k === 'mesaj',
          onChange: () => { hint.textContent = KIND_HINT[k] || ''; },
        }), h('span', v)))),
      h('div.field', h('label', { for: 'talk-body' }, 'Mesajın'), hint, ta),
      err, send);
    ta.setAttribute('aria-describedby', 'talk-hint');
    return form;
  };

  const refresh = async () => {
    try { ev = await api.get(`/api/events/${ev.id}`); render(); } catch (e) { errorToast(e); }
  };
  render();
  loadTalk();
  if (session.me) refresh();
  return s;
}
