import { h, fill } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { session, refreshSession, can } from '../lib/session.js';
import { dayLabel, time, until, ago } from '../lib/format.js';
import { sheet, toast, errorToast, lockPanel, confirmAction, reportBox, mapButton } from '../ui/components.js';
import { posterComposite } from '../ui/poster.js';
import { openLogin } from '../ui/login.js';
import { downloadIcs } from '../lib/ics.js';

/** Etkinlik ayrıntısı: ana sayfa ve Etkinlikler aynı paneli kullanır. */
export function openEvent(evIn, { onClose, onChange } = {}) {
  let ev = evIn;
  const s = sheet({ title: ev.title, ink: ev.art?.ink || 'pink', label: ev.category, onClose });
  const render = () => {
    s.setTitle(ev.title);
    const now = Date.now();
    const live = ev.startsAt <= now && ev.endsAt >= now;
    const ended = ev.endsAt < now;
    const poster = posterComposite(ev, 420);
    poster.classList.add('sheet-poster');
    poster.setAttribute('role', 'img');
    poster.setAttribute('aria-label', `${ev.title} afişi`);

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
            toast(going ? 'Katılımını geri aldın.' : 'Katılacağını bildirdin. Etkinlikte yoklama koduyla katılımını doğrulayabilirsin.');
            onChange?.(ev); render();
          } catch (err) { errorToast(err); btn.disabled = false; }
        },
      }, full ? 'Yer kalmadı' : going ? 'Katılmayacağım' : 'Katılacağım'));
    }

    // Takvime ekle: giriş gerektirmez, dosya tarayıcıda üretilir.
    if (!ended) actions.append(h('button.btn.btn-quiet', { type: 'button', onClick: () => { downloadIcs(ev); toast('Takvim dosyası indirildi. Açınca etkinlik takvimine eklenir; 1 saat önce hatırlatır.'); } }, 'Takvimime ekle'));

    let checkin = null;
    if (ev.mine?.checkedIn) {
      checkin = h('p.checkin-done', h('span.stamp-inline', { 'aria-hidden': 'true' }, '✓'), 'Bu etkinliğe katılımın doğrulandı.');
    } else if (session.me && ev.checkinOpen && can('events.checkin') && !(ev.proposed && ev.canManage)) {
      // Öneren öğrenci kendi etkinliğinde kodu gösterir, kod girmez (sunucu da puan vermez).
      const input = h('input.input', { id: 'checkin-code', name: 'code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', inputmode: 'text', maxlength: '8', placeholder: 'Ör. 7KQ2MX', style: { textTransform: 'uppercase' } });
      const err = h('p.form-error', { role: 'alert' });
      checkin = h('form.checkin', {
        onSubmit: async (e) => {
          e.preventDefault();
          err.textContent = '';
          const btn = e.currentTarget.querySelector('button');
          btn.disabled = true;
          try {
            const r = await api.post(`/api/events/${ev.id}/checkin`, { code: input.value });
            ev = r.event;
            toast('Etkinliğe katıldın.', { award: r.award });
            await refreshSession();
            onChange?.(ev); render();
          } catch (ex) { err.textContent = ex.message; btn.disabled = false; input.focus(); }
        },
      },
        h('div.field', h('label', { for: 'checkin-code' }, 'Yoklama kodu'),
          h('p.hint', 'Görevlinin ekranındaki 6 karakterli kodu gir. Kod 5 dakikada bir değişir. Doğrulanan her katılım 20 puan.'),
          h('div.checkin-row', input, h('button.btn.btn-c', { type: 'submit' }, 'Doğrula'))),
        err);
    }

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
      ev.canManage && !ended ? organizerBox() : null,
      checkin,
      talk,
      h('p.fine.points-note', 'Katılacağını bildirmek puan kazandırmaz. Puan, etkinlikte yoklama koduyla doğrulanan katılımdan gelir; her etkinlik için bir kez.'),
      // Öğrencinin önerdiği etkinlik kurallara aykırıysa şikâyet edilebilir (kulüp ve okul etkinlikleri edilmez).
      ev.proposed && session.me && !ev.canManage ? reportBox('event', ev.id) : null,
    );
  };
  /* ---------- Görevli ekranı ---------- */
  let codeTimer = null;
  let codeState = null; // panel yeniden çizilince son bilinen kod korunur, kutu boşa düşmez
  const stopCode = () => { clearInterval(codeTimer); codeTimer = null; };
  const organizerBox = () => {
    const codeEl = h('p.code-big', { 'aria-live': 'polite' }, codeState?.code || '······');
    const left = h('p.code-left');
    const count = h('p.fine', codeState ? `${codeState.checkedIn} kişinin katılımı doğrulandı.` : '');
    const err = h('p.form-error', { role: 'alert' });
    const box = h('section.organizer', { 'aria-label': 'Görevli: yoklama kodu' },
      h('p.organizer-label', `Görevli: ${ev.org}`),
      h('h3.sub-title', 'Yoklama kodu'),
      codeEl, left, count, err,
      h('div.offer-actions', h('button.btn.btn-ink', { type: 'button', onClick: () => project() }, 'Ekrana yansıt')),
      h('p.fine', 'Kodu yalnızca bu etkinliği düzenleyen kulübün görevlileri görür. Etkinlikteki ekrana yansıt; katılımcılar kendi telefonlarından girer.'));
    const pull = async () => {
      try {
        const st = await api.get(`/api/events/${ev.id}/code`);
        st.offset = st.now - Date.now(); // sunucu ile tarayıcı saati arasındaki fark
        codeState = st;
        if (!box.isConnected) return;
        codeEl.textContent = st.code;
        count.textContent = `${st.checkedIn} kişinin katılımı doğrulandı.`;
        err.textContent = '';
        paint();
      } catch (e) { err.textContent = e.message; stopCode(); }
    };
    const paint = () => {
      if (!box.isConnected) return stopCode();
      const state = codeState;
      if (!state) return;
      const ms = state.changesAt - (Date.now() + state.offset);
      if (ms <= 0) { pull(); return; }
      const sec = Math.ceil(ms / 1000);
      left.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} sonra değişir`;
      document.querySelectorAll('.projector .code-big').forEach((n) => (n.textContent = state.code));
      document.querySelectorAll('.projector .code-left').forEach((n) => (n.textContent = left.textContent));
    };
    const project = () => {
      const close = () => { ov.remove(); s.dlg.removeEventListener('keydown', onKey, true); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
      const ov = h('div.projector', { role: 'dialog', 'aria-label': 'Yoklama kodu, ekrana yansıtılmış' },
        h('p.projector-title', ev.title),
        h('p.projector-hint', 'Avlu\'da etkinliği aç ve bu kodu gir'),
        h('p.code-big', codeState?.code || ''),
        h('p.code-left', left.textContent),
        h('button.btn.btn-quiet.projector-close', { type: 'button', onClick: close }, 'Kapat'));
      s.dlg.append(ov);
      s.dlg.addEventListener('keydown', onKey, true);
      ov.requestFullscreen?.().catch(() => {});
      ov.querySelector('button').focus();
    };
    stopCode();
    pull();
    codeTimer = setInterval(paint, 1000);
    requestAnimationFrame(paint);
    return box;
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
