// =============================================
// TEAM CHAT - shared widget
// Used by /admin/team-chat.html (all notes) and the deal view on the pipeline
// (notes tagged to that deal). Requires utils.js to be loaded first.
//
//   const chat = TeamChat.mount(containerEl, { jobId, showDealPicker, markRead, listHeight });
//   chat.destroy();
// =============================================
(function () {
  const PAGE_SIZE = 100;
  const POLL_MS = 30000;
  const MAX_FILES = 5;
  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const BUCKET = 'Uploads';
  const MAX_VOICE_SECONDS = 180;
  // Formats a browser can record, most widely playable first (mp4 plays on iPhone and everything else)
  const VOICE_TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  const VOICE_EXT = { 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg' };

  function injectStyles() {
    if (document.getElementById('team-chat-styles')) return;
    const style = document.createElement('style');
    style.id = 'team-chat-styles';
    style.textContent = `
      .tc-wrap { display: flex; flex-direction: column; gap: 12px; }
      .tc-list { overflow-y: auto; border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-bg-soft, #f8fafc); padding: 12px; }
      .tc-empty { color: var(--color-text-muted); font-size: 14px; text-align: center; padding: 24px 8px; }
      .tc-more { display: block; margin: 0 auto 12px; }
      .tc-msg { background: #fff; border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: 8px 12px; margin-bottom: 8px; }
      .tc-msg.tc-mine { border-left: 3px solid var(--color-primary); }
      .tc-msg.tc-mentions-me { background: #fffbeb; }
      .tc-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; font-size: 13px; }
      .tc-name { font-weight: 600; color: var(--color-text); }
      .tc-time { color: var(--color-text-muted); font-size: 12px; }
      .tc-deal { font-size: 12px; background: var(--color-bg-soft, #f1f5f9); border: 1px solid var(--color-border); border-radius: 999px; padding: 1px 8px; color: var(--color-primary); text-decoration: none; }
      .tc-reply-btn { margin-left: auto; background: none; border: none; cursor: pointer; color: var(--color-text-muted); font-size: 12px; padding: 0 4px; opacity: 0; transition: opacity .15s; }
      .tc-msg:hover .tc-reply-btn, .tc-reply-btn:focus { opacity: 1; }
      @media (hover: none) { .tc-reply-btn { opacity: 1; } }
      .tc-reply-btn:hover { color: var(--color-primary); }
      .tc-reply-btn + .tc-del { margin-left: 4px; }
      .tc-quote { margin-top: 6px; padding: 6px 10px; border-left: 3px solid var(--color-primary); background: var(--color-bg-soft, #f1f5f9); border-radius: 4px; font-size: 13px; line-height: 1.35; color: var(--color-text); cursor: pointer; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
      .tc-quote strong { color: var(--color-primary); font-weight: 600; margin-right: 6px; }
      .tc-quote:hover { background: #e8eef5; }
      .tc-msg.tc-flash { animation: tc-flash 1.6s ease-out; }
      @keyframes tc-flash { 0% { background: #fef9c3; } 100% { background: #fff; } }
      .tc-replybar { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-left: 3px solid var(--color-primary); background: var(--color-bg-soft, #f1f5f9); border-radius: 4px; font-size: 12px; color: var(--color-text-muted); }
      .tc-replybar span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .tc-replybar strong { color: var(--color-text); font-weight: 600; }
      .tc-replybar button { background: none; border: none; cursor: pointer; color: var(--color-text-muted); font-size: 16px; line-height: 1; }
      .tc-del { margin-left: auto; background: none; border: none; cursor: pointer; color: var(--color-text-muted); font-size: 16px; line-height: 1; padding: 0 4px; }
      .tc-del:hover { color: var(--color-danger); }
      .tc-body { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; margin-top: 4px; color: var(--color-text); }
      .tc-body a { color: var(--color-primary); }
      .tc-mention { color: var(--color-primary); font-weight: 600; }
      .tc-files { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
      .tc-file { font-size: 13px; border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: 3px 8px; color: var(--color-primary); text-decoration: none; background: #fff; }
      .tc-compose { position: relative; display: flex; flex-direction: column; gap: 8px; }
      .tc-input { width: 100%; min-height: 64px; resize: vertical; }
      .tc-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .tc-row .form-select { flex: 1 1 200px; max-width: 320px; }
      .tc-row .ss-wrap { flex: 1 1 240px; max-width: 360px; }
      .tc-row .form-select.tc-mention-pick { flex: 0 1 190px; max-width: 220px; }
      .tc-row .ss-list { top: auto; bottom: calc(100% + 2px); }
      .tc-voice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 6px; font-size: 12px; color: var(--color-text-muted); }
      .tc-voice audio { height: 36px; max-width: 100%; }
      .tc-chip.tc-chip-voice { border-radius: var(--radius-md); padding: 4px 6px 4px 10px; }
      .tc-rec { color: var(--color-danger); font-size: 13px; font-weight: 600; }
      .tc-hint { font-size: 12px; color: var(--color-text-muted); margin-right: auto; }
      .tc-pending { display: flex; flex-wrap: wrap; gap: 6px; }
      .tc-chip { font-size: 12px; border: 1px solid var(--color-border); border-radius: 999px; padding: 2px 4px 2px 10px; background: #fff; display: inline-flex; align-items: center; gap: 4px; }
      .tc-chip button { background: none; border: none; cursor: pointer; color: var(--color-text-muted); font-size: 14px; line-height: 1; }
      .tc-menu { position: absolute; left: 0; bottom: 100%; margin-bottom: 4px; background: #fff; border: 1px solid var(--color-border); border-radius: var(--radius-md); box-shadow: 0 4px 16px rgba(0,0,0,0.12); min-width: 200px; max-height: 200px; overflow-y: auto; z-index: 50; }
      .tc-menu-item { padding: 6px 12px; font-size: 14px; cursor: pointer; }
      .tc-menu-item.active, .tc-menu-item:hover { background: var(--color-bg-soft, #f1f5f9); }
    `;
    document.head.appendChild(style);
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function escRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return time;
    const opts = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('en-US', opts) + ', ' + time;
  }

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  // Longest names first so "@Ann Marie" wins over "@Ann"
  function mentionRegex(users) {
    const names = users.map(u => u.name).filter(Boolean).sort((a, b) => b.length - a.length);
    if (!names.length) return null;
    return new RegExp('@(' + names.map(escRegex).join('|') + ')(?![\\w])', 'gi');
  }

  // Which users are @mentioned in a piece of text
  function findMentions(text, users) {
    const re = mentionRegex(users);
    if (!re) return [];
    const found = new Set();
    let m;
    while ((m = re.exec(text)) !== null) {
      const user = users.find(u => u.name.toLowerCase() === m[1].toLowerCase());
      if (user) found.add(user.id);
    }
    return Array.from(found);
  }

  // Message text -> safe HTML. Everything is escaped; only links and @mentions get markup.
  function renderBody(text, users) {
    const re = mentionRegex(users);
    const highlight = part => {
      if (!re) return esc(part);
      let out = '', last = 0, m;
      re.lastIndex = 0;
      while ((m = re.exec(part)) !== null) {
        out += esc(part.slice(last, m.index)) + '<span class="tc-mention">' + esc(m[0]) + '</span>';
        last = m.index + m[0].length;
      }
      return out + esc(part.slice(last));
    };
    return String(text || '').split(/(https?:\/\/[^\s<>"']+)/g).map((part, i) => {
      if (i % 2 === 1) return '<a href="' + esc(part) + '" target="_blank" rel="noopener noreferrer">' + esc(part) + '</a>';
      return highlight(part);
    }).join('');
  }

  function fmtDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function isVoice(f) {
    return !!f && (f.kind === 'voice' || String(f.type || '').startsWith('audio/'));
  }

  function voiceMimeType() {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;
    for (const t of VOICE_TYPES) {
      try { if (MediaRecorder.isTypeSupported(t)) return t; } catch (e) { /* try the next one */ }
    }
    return '';  // recorder exists but reports no known type: let the browser pick
  }

  function snippet(text, max) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  function mount(container, options) {
    const opts = Object.assign({ jobId: null, showDealPicker: false, markRead: false, listHeight: '360px' }, options || {});
    injectStyles();

    const me = (typeof getCurrentUser === 'function' && getCurrentUser()) || {};
    let users = [];
    let jobsById = {};
    let messages = [];
    let limit = PAGE_SIZE;
    let hasMore = false;
    let signature = null;
    let pendingFiles = [];
    let sending = false;
    let replyTo = null;       // { id, user_name, snippet } while composing a reply
    let destroyed = false;
    let menuItems = [];
    let menuIndex = 0;
    let recorder = null;      // active MediaRecorder while a voice note is being recorded
    let recStream = null;
    let recChunks = [];
    let recStartedAt = 0;
    let recTimer = null;
    let recDiscard = false;
    const canRecord = voiceMimeType() !== null;

    container.innerHTML = `
      <div class="tc-wrap">
        <div class="tc-list" style="max-height:${esc(opts.listHeight)};min-height:120px;"><div class="tc-empty">Loading…</div></div>
        <div class="tc-compose">
          <div class="tc-menu" style="display:none;"></div>
          <div class="tc-replybar" style="display:none;"></div>
          <textarea class="form-input tc-input" placeholder="Write a note… Enter sends, Shift+Enter starts a new line"></textarea>
          <div class="tc-pending"></div>
          <div class="tc-row">
            ${opts.showDealPicker ? '<select class="form-select tc-job"><option value="">No deal</option></select>' : ''}
            <select class="form-select tc-mention-pick" title="Tag someone so they get a to-do"><option value="">@ Tag someone</option></select>
            <span class="tc-hint"></span>
            <span class="tc-rec" style="display:none;"></span>
            <button type="button" class="btn btn-secondary btn-sm tc-rec-cancel" style="display:none;">Cancel</button>
            ${canRecord ? '<button type="button" class="btn btn-secondary btn-sm tc-mic">🎤 Voice</button>' : ''}
            <input type="file" class="tc-file-input" multiple style="display:none;">
            <button type="button" class="btn btn-secondary btn-sm tc-attach">📎 Attach file</button>
            <button type="button" class="btn btn-primary btn-sm tc-send">Send</button>
          </div>
        </div>
      </div>`;

    const listEl = container.querySelector('.tc-list');
    const inputEl = container.querySelector('.tc-input');
    const replyBar = container.querySelector('.tc-replybar');
    const menuEl = container.querySelector('.tc-menu');
    const pendingEl = container.querySelector('.tc-pending');
    const fileInput = container.querySelector('.tc-file-input');
    const sendBtn = container.querySelector('.tc-send');
    const jobSel = container.querySelector('.tc-job');
    const micBtn = container.querySelector('.tc-mic');
    const mentionSel = container.querySelector('.tc-mention-pick');
    const recLabel = container.querySelector('.tc-rec');
    const recCancelBtn = container.querySelector('.tc-rec-cancel');

    // ---------- Loading ----------

    async function loadLookups() {
      const supabase = await app.waitForSupabase();
      // app_users can also show the caller's own memberships in other businesses, so pin it to this one
      let userQuery = supabase.from('app_users').select('id, name').eq('is_active', true).order('name');
      if (me.org_id) userQuery = userQuery.eq('org_id', me.org_id);
      const { data: userRows } = await userQuery;
      users = userRows || [];
      const others = users.filter(u => u.id !== me.id);
      mentionSel.innerHTML = '<option value="">@ Tag someone</option>'
        + (others.length > 1 ? '<option value="__all__">Everyone</option>' : '')
        + others.map(u => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
      mentionSel.style.display = others.length ? '' : 'none';
      if (!opts.jobId) {
        const { data: jobRows } = await supabase.from('jobs').select('id, name, customers(name)').order('name').limit(1000);
        (jobRows || []).forEach(j => { jobsById[j.id] = j; });
        if (jobSel) {
          jobSel.innerHTML = '<option value="">No deal</option>' + (jobRows || []).map(j => {
            const label = [j.name, j.customers?.name].filter(Boolean).join(' · ');
            return `<option value="${esc(j.id)}">${esc(label)}</option>`;
          }).join('');
          // Type-to-search instead of scrolling the whole list (same control the quote builder uses)
          if (typeof window.makeSearchable === 'function') {
            window.makeSearchable(jobSel, { placeholder: 'Tag a deal: type to search…' });
          }
        }
      }
    }

    async function loadMessages() {
      const supabase = await app.waitForSupabase();
      let query = supabase.from('chat_messages').select('*').order('created_at', { ascending: false }).limit(limit + 1);
      if (opts.jobId) query = query.eq('job_id', opts.jobId);
      const { data, error } = await query;
      if (error) throw error;
      const rows = data || [];
      hasMore = rows.length > limit;
      return rows.slice(0, limit).reverse();
    }

    async function refresh(forceBottom) {
      if (destroyed) return;
      try {
        const rows = await loadMessages();
        if (destroyed) return;
        const sig = rows.map(r => r.id).join(',') + '|' + hasMore;
        if (sig !== signature) {
          const atBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 40;
          const firstRender = signature === null;
          messages = rows;
          signature = sig;
          render();
          if (firstRender || forceBottom || atBottom) listEl.scrollTop = listEl.scrollHeight;
        }
        markRead();
      } catch (err) {
        console.error('Team chat load failed:', err);
        if (signature === null) {
          listEl.innerHTML = '<div class="tc-empty">Could not load team chat. If this is a new install, run database/08-team-chat.sql first.</div>';
        }
      }
    }

    async function markRead() {
      if (!opts.markRead || !me.id || document.hidden || !messages.length) return;
      try {
        const supabase = await app.waitForSupabase();
        await supabase.from('chat_reads').upsert(
          { user_id: me.id, last_read_at: messages[messages.length - 1].created_at },
          { onConflict: 'user_id' }
        );
        if (typeof window.refreshChatBadge === 'function') window.refreshChatBadge();
      } catch (err) {
        console.error('Team chat mark-read failed:', err);
      }
    }

    // ---------- Rendering ----------

    function render() {
      if (!messages.length) {
        listEl.innerHTML = `<div class="tc-empty">${opts.jobId ? 'No team notes on this deal yet.' : 'No notes yet. Start the conversation below.'}</div>`;
        return;
      }
      const canDeleteAny = typeof hasPermission === 'function' && hasPermission('can_delete');
      const canOpenDeals = typeof hasPermission === 'function' && hasPermission('can_view_pipeline');
      const html = messages.map(m => {
        const mine = me.id && m.user_id === me.id;
        const mentionsMe = me.id && Array.isArray(m.mentions) && m.mentions.includes(me.id);
        let dealTag = '';
        if (!opts.jobId && m.job_id) {
          const job = jobsById[m.job_id];
          const label = job ? [job.name, job.customers?.name].filter(Boolean).join(' · ') : 'Deal';
          dealTag = canOpenDeals
            ? `<a class="tc-deal" href="/admin/pipeline.html?deal=${esc(m.job_id)}" title="Open this deal">${esc(label)}</a>`
            : `<span class="tc-deal">${esc(label)}</span>`;
        }
        const attachments = Array.isArray(m.attachments) ? m.attachments : [];
        const voices = attachments.filter(isVoice);
        const files = attachments.filter(f => !isVoice(f));
        const voiceHtml = voices.map(f =>
          `<div class="tc-voice"><audio controls preload="none" src="${esc(f.url)}"></audio>` +
          `<span>${f.kind === 'voice' ? '🎤 Voice note' : '🎵 ' + esc(f.name || 'Audio')}${f.duration ? ' · ' + esc(fmtDuration(f.duration)) : ''}</span></div>`
        ).join('');
        const filesHtml = voiceHtml + (files.length ? '<div class="tc-files">' + files.map(f =>
          `<a class="tc-file" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" title="${esc(fmtSize(f.size))}">📎 ${esc(f.name || 'File')}</a>`
        ).join('') + '</div>' : '');
        const del = (mine || canDeleteAny)
          ? `<button type="button" class="tc-del" data-del="${esc(m.id)}" title="Delete note">×</button>` : '';
        const quote = m.reply_to && typeof m.reply_to === 'object'
          ? `<div class="tc-quote" data-goto="${esc(m.reply_to.id || '')}" title="Go to the original note"><strong>${esc(m.reply_to.user_name || 'Unknown')}</strong>${esc(m.reply_to.snippet || '')}</div>` : '';
        return `
          <div class="tc-msg${mine ? ' tc-mine' : ''}${mentionsMe ? ' tc-mentions-me' : ''}" data-msg="${esc(m.id)}">
            <div class="tc-head">
              <span class="tc-name">${esc(m.user_name || 'Unknown')}</span>
              <span class="tc-time">${esc(fmtTime(m.created_at))}</span>
              ${dealTag}<button type="button" class="tc-reply-btn" data-reply="${esc(m.id)}" title="Reply to this note">↩ Reply</button>${del}
            </div>
            ${quote}
            ${m.body ? `<div class="tc-body">${renderBody(m.body, users)}</div>` : ''}
            ${filesHtml}
          </div>`;
      }).join('');
      listEl.innerHTML = (hasMore ? '<button type="button" class="btn btn-secondary btn-sm tc-more">Load earlier notes</button>' : '') + html;
    }

    function renderPending() {
      pendingEl.innerHTML = pendingFiles.map((f, i) => f._voice
        ? `<span class="tc-chip tc-chip-voice">🎤 ${esc(fmtDuration(f._duration))} <audio controls preload="metadata" src="${esc(f._previewUrl)}" style="height:32px;max-width:220px;"></audio><button type="button" data-remove="${i}" title="Remove">×</button></span>`
        : `<span class="tc-chip">📎 ${esc(f.name)} (${esc(fmtSize(f.size))})<button type="button" data-remove="${i}" title="Remove">×</button></span>`
      ).join('');
    }

    function releasePreviews(files) {
      files.forEach(f => { if (f._previewUrl) { try { URL.revokeObjectURL(f._previewUrl); } catch (e) { /* ignore */ } } });
    }

    // ---------- Voice notes ----------

    function stopRecStream() {
      if (recStream) { recStream.getTracks().forEach(t => t.stop()); recStream = null; }
      clearInterval(recTimer);
      recTimer = null;
    }

    function setRecUi(on) {
      if (!micBtn) return;
      micBtn.textContent = on ? '■ Stop' : '🎤 Voice';
      micBtn.classList.toggle('btn-danger', on);
      micBtn.classList.toggle('btn-secondary', !on);
      recLabel.style.display = on ? '' : 'none';
      recCancelBtn.style.display = on ? '' : 'none';
      if (on) recLabel.textContent = '● Recording 0:00';
    }

    async function startRecording() {
      if (recorder) return;
      if (pendingFiles.length >= MAX_FILES) { showToast(`Up to ${MAX_FILES} files per note`, 'error'); return; }
      try {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        showToast('Microphone is blocked. Allow microphone access for this site to record a voice note.', 'error');
        return;
      }
      if (destroyed) { stopRecStream(); return; }
      const mime = voiceMimeType();
      try {
        recorder = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
        window.__teamChatRecording = true;   // keeps the page's live refresh from reloading mid-recording
      } catch (err) {
        stopRecStream();
        showToast('This browser cannot record voice notes', 'error');
        return;
      }
      recChunks = [];
      recDiscard = false;
      recStartedAt = Date.now();
      const active = recorder;
      active.addEventListener('dataavailable', e => { if (e.data && e.data.size) recChunks.push(e.data); });
      active.addEventListener('stop', () => {
        const seconds = (Date.now() - recStartedAt) / 1000;
        const type = (active.mimeType || mime || 'audio/webm').split(';')[0];
        const chunks = recChunks;
        recorder = null;
        window.__teamChatRecording = false;
        recChunks = [];
        stopRecStream();
        if (destroyed) return;
        setRecUi(false);
        if (recDiscard) return;
        const blob = new Blob(chunks, { type });
        if (!blob.size || seconds < 0.5) { showToast('Voice note was too short', 'error'); return; }
        const file = new File([blob], `Voice note.${VOICE_EXT[type] || 'webm'}`, { type });
        file._voice = true;
        file._duration = Math.max(1, Math.round(seconds));
        file._previewUrl = URL.createObjectURL(blob);
        pendingFiles.push(file);
        renderPending();
      });
      active.start();
      setRecUi(true);
      recTimer = setInterval(() => {
        const elapsed = (Date.now() - recStartedAt) / 1000;
        recLabel.textContent = '● Recording ' + fmtDuration(elapsed);
        if (elapsed >= MAX_VOICE_SECONDS) stopRecording(false);
      }, 250);
    }

    function stopRecording(discard) {
      if (!recorder) return;
      recDiscard = !!discard;
      try { recorder.stop(); } catch (e) { recorder = null; window.__teamChatRecording = false; stopRecStream(); setRecUi(false); }
    }

    // ---------- @mention menu ----------

    function mentionQuery() {
      const before = inputEl.value.slice(0, inputEl.selectionStart);
      const m = before.match(/(^|\s)@([^@\n]{0,40})$/);
      return m ? { query: m[2], start: before.length - m[2].length - 1 } : null;
    }

    function updateMenu() {
      const q = mentionQuery();
      menuItems = q ? users.filter(u => u.id !== me.id && u.name.toLowerCase().startsWith(q.query.toLowerCase())) : [];
      if (!menuItems.length) { menuEl.style.display = 'none'; return; }
      menuIndex = Math.min(menuIndex, menuItems.length - 1);
      menuEl.innerHTML = menuItems.map((u, i) =>
        `<div class="tc-menu-item${i === menuIndex ? ' active' : ''}" data-pick="${i}">@${esc(u.name)}</div>`
      ).join('');
      menuEl.style.display = '';
    }

    function pickMention(index) {
      const q = mentionQuery();
      const user = menuItems[index];
      if (!q || !user) return;
      const caret = inputEl.selectionStart;
      const insert = '@' + user.name + ' ';
      inputEl.value = inputEl.value.slice(0, q.start) + insert + inputEl.value.slice(caret);
      const pos = q.start + insert.length;
      inputEl.focus();
      inputEl.setSelectionRange(pos, pos);
      menuItems = [];
      menuEl.style.display = 'none';
    }

    // Tag from the dropdown: adds "@Name" to the note, exactly as if it had been typed
    function tagFromDropdown(value) {
      const picked = value === '__all__' ? users.filter(u => u.id !== me.id) : users.filter(u => u.id === value);
      const already = findMentions(inputEl.value, users);
      const tags = picked.filter(u => !already.includes(u.id)).map(u => '@' + u.name);
      if (tags.length) {
        const text = inputEl.value;
        inputEl.value = text + (text && !/\s$/.test(text) ? ' ' : '') + tags.join(' ') + ' ';
      }
      inputEl.focus();
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
    }

    // ---------- Sending ----------

    async function uploadFiles(supabase) {
      const uploaded = [];
      for (const file of pendingFiles) {
        const ext = file.name.includes('.') ? file.name.split('.').pop().replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) : '';
        // Files live in this business's own folder ("<org_id>/chat/..."); storage rules only allow writes there
        const path = orgStoragePath(`chat/${Date.now()}-${Math.random().toString(36).slice(2)}${ext ? '.' + ext : ''}`);
        const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
          contentType: file.type || 'application/octet-stream', upsert: false
        });
        if (error) {
          // Don't leave half an upload behind
          if (uploaded.length) { try { await supabase.storage.from(BUCKET).remove(uploaded.map(u => u.path)); } catch (e) { /* ignore */ } }
          throw new Error(`Could not upload ${file.name}: ${error.message}`);
        }
        const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
        const entry = { name: file.name, url: data.publicUrl, path, size: file.size, type: file.type || '' };
        if (file._voice) { entry.kind = 'voice'; entry.duration = file._duration; }
        uploaded.push(entry);
      }
      return uploaded;
    }

    // Secondary effects of a mention. Never allowed to break sending the note itself.
    async function notifyMentions(supabase, message) {
      if (!message.mentions || !message.mentions.length) return;
      try {
        // The to-do list is shared here, so the to-do is addressed to the person through its Owner field
        const rows = message.mentions.map(userId => ({
          title: `${message.user_name} mentioned you in Team Chat: "${snippet(message.body, 140)}"`,
          bucket: 'today',
          job_id: message.job_id || null,
          owner: (users.find(u => u.id === userId) || {}).name || null,
          source: 'chat'
        }));
        const { error } = await supabase.from('todos').insert(rows);
        if (error) console.error('Team chat to-do failed:', error);
      } catch (err) {
        console.error('Team chat to-do failed:', err);
      }
      // And an email to each person tagged (the /api fetch carries the sign-in token automatically)
      try {
        await fetch('/api/chat-mention-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message_id: message.id })
        });
      } catch (err) {
        console.error('Team chat mention email failed:', err);
      }
    }

    function setReply(id) {
      const m = messages.find(x => x.id === id);
      if (!m) return;
      const text = m.body || ((Array.isArray(m.attachments) && m.attachments.length) ? '📎 Attachment' : '');
      replyTo = { id: m.id, user_name: m.user_name || 'Unknown', snippet: snippet(text, 240) };
      renderReplyBar();
      inputEl.focus();
    }
    function clearReply() { replyTo = null; renderReplyBar(); }
    function renderReplyBar() {
      if (!replyTo) { replyBar.style.display = 'none'; replyBar.innerHTML = ''; return; }
      replyBar.style.display = 'flex';
      replyBar.innerHTML = `<span>Replying to <strong>${esc(replyTo.user_name)}</strong>: ${esc(replyTo.snippet)}</span><button type="button" class="tc-reply-cancel" title="Cancel reply">×</button>`;
    }

    async function send() {
      if (sending) return;
      if (recorder) { showToast('Stop the recording first, then send', 'error'); return; }
      const body = inputEl.value.trim();
      if (!body && !pendingFiles.length) return;
      if (!me.id) { showToast('Log in again to post a note', 'error'); return; }
      sending = true;
      sendBtn.disabled = true;
      sendBtn.textContent = 'Sending…';
      try {
        const supabase = await app.waitForSupabase();
        const attachments = await uploadFiles(supabase);
        const row = {
          user_id: me.id,
          user_name: me.name || 'Unknown',
          body,
          job_id: opts.jobId || (jobSel && jobSel.value) || null,
          attachments,
          mentions: findMentions(body, users).filter(id => id !== me.id)
        };
        if (replyTo) row.reply_to = replyTo;   // only sent when replying, so notes still work before the reply column exists
        const { data, error } = await supabase.from('chat_messages').insert(row).select().single();
        if (error) {
          if (attachments.length) { try { await supabase.storage.from(BUCKET).remove(attachments.map(a => a.path)); } catch (e) { /* ignore */ } }
          throw error;
        }
        inputEl.value = '';
        clearReply();
        releasePreviews(pendingFiles);
        pendingFiles = [];
        renderPending();
        if (jobSel) jobSel.value = '';
        await refresh(true);
        notifyMentions(supabase, data);
      } catch (err) {
        console.error('Team chat send failed:', err);
        showToast(err.message || 'Failed to send note', 'error');
      } finally {
        sending = false;
        sendBtn.disabled = false;
        sendBtn.textContent = 'Send';
      }
    }

    async function remove(id) {
      const message = messages.find(m => m.id === id);
      if (!message) return;
      if (!await confirm('Delete this note? This cannot be undone.', { title: 'Delete note', confirmText: 'Delete', danger: true })) return;
      try {
        const supabase = await app.waitForSupabase();
        const { error } = await supabase.from('chat_messages').delete().eq('id', id);
        if (error) throw error;
        const paths = (Array.isArray(message.attachments) ? message.attachments : []).map(a => a.path).filter(Boolean);
        if (paths.length) { try { await supabase.storage.from(BUCKET).remove(paths); } catch (e) { /* ignore */ } }
        await refresh();
      } catch (err) {
        console.error('Team chat delete failed:', err);
        showToast('Failed to delete note', 'error');
      }
    }

    // ---------- Events ----------

    listEl.addEventListener('click', e => {
      const del = e.target.closest('[data-del]');
      if (del) { remove(del.dataset.del); return; }
      const rb = e.target.closest('[data-reply]');
      if (rb) { setReply(rb.dataset.reply); return; }
      const q = e.target.closest('[data-goto]');
      if (q) {
        const target = listEl.querySelector('[data-msg="' + q.dataset.goto.replace(/"/g, '') + '"]');
        if (target) { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); target.classList.remove('tc-flash'); void target.offsetWidth; target.classList.add('tc-flash'); }
        else showToast('That note is further back. Load earlier notes to see it.', 'info');
        return;
      }
      if (e.target.closest('.tc-more')) { limit += PAGE_SIZE; refresh(); }
    });

    replyBar.addEventListener('click', e => { if (e.target.closest('.tc-reply-cancel')) clearReply(); });
    inputEl.addEventListener('input', () => { menuIndex = 0; updateMenu(); });
    inputEl.addEventListener('click', updateMenu);
    inputEl.addEventListener('blur', () => setTimeout(() => { menuEl.style.display = 'none'; }, 150));
    inputEl.addEventListener('keydown', e => {
      const menuOpen = menuEl.style.display !== 'none' && menuItems.length;
      if (menuOpen) {
        if (e.key === 'ArrowDown') { e.preventDefault(); menuIndex = (menuIndex + 1) % menuItems.length; updateMenu(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); menuIndex = (menuIndex - 1 + menuItems.length) % menuItems.length; updateMenu(); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(menuIndex); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); menuItems = []; menuEl.style.display = 'none'; return; }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    });
    menuEl.addEventListener('mousedown', e => {
      const item = e.target.closest('[data-pick]');
      if (item) { e.preventDefault(); pickMention(Number(item.dataset.pick)); }
    });

    container.querySelector('.tc-attach').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      for (const file of Array.from(fileInput.files)) {
        if (pendingFiles.length >= MAX_FILES) { showToast(`Up to ${MAX_FILES} files per note`, 'error'); break; }
        if (file.size > MAX_FILE_BYTES) { showToast(`${file.name} is over the 20 MB limit`, 'error'); continue; }
        pendingFiles.push(file);
      }
      fileInput.value = '';
      renderPending();
    });
    pendingEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-remove]');
      if (!btn) return;
      releasePreviews(pendingFiles.splice(Number(btn.dataset.remove), 1));
      renderPending();
    });
    if (micBtn) {
      micBtn.addEventListener('click', () => { if (recorder) stopRecording(false); else startRecording(); });
      recCancelBtn.addEventListener('click', () => stopRecording(true));
    }
    sendBtn.addEventListener('click', send);
    mentionSel.addEventListener('change', () => {
      if (mentionSel.value) tagFromDropdown(mentionSel.value);
      mentionSel.value = '';
    });

    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);

    loadLookups().catch(err => console.error('Team chat lookups failed:', err)).then(() => refresh());

    return {
      refresh,
      hasDraft: () => !!inputEl.value.trim() || pendingFiles.length > 0,
      destroy() {
        destroyed = true;
        if (recorder) stopRecording(true);
        stopRecStream();
        releasePreviews(pendingFiles);
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onVisible);
        container.innerHTML = '';
      }
    };
  }

  window.TeamChat = { mount, _test: { findMentions, renderBody, mentionRegex, fmtSize, snippet, fmtDuration, isVoice } };
})();
