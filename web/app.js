let appState = null;
let activeThreadId = null;
let waPollTimer = null;
let inboxFilter = 'important'; // 'important' | 'all'
let authMode = 'login'; // 'login' | 'register'
let hasAnyUser = true;
let activeInspectorItem = null;
let activeEmailHistory = [];
let inspectorPendingFile = null; // { name, mimeType, base64 }

const el = (id) => document.getElementById(id);

async function api(path, method = 'GET', body = null) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const data = await res.json();
  if (res.status === 402 || data.licensePaused) {
    showLicensePausedOverlay(data.error);
    throw new Error(data.error || 'Subscription paused.');
  }
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    showAuthScreen();
    throw new Error('Session expired. Please sign in.');
  }
  if (!res.ok) {
    if (data.state) {
      appState = data.state;
      render();
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function showLicensePausedOverlay(message) {
  stopWaPolling();
  let ov = document.getElementById('lumusLicenseOverlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'lumusLicenseOverlay';
    ov.style.cssText =
      'position:fixed;inset:0;z-index:99999;background:rgba(7,9,14,0.96);display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,sans-serif;color:#f8fafc;';
    ov.innerHTML = `<div style="max-width:440px;width:100%;background:#111827;border:1px solid #38bdf8;border-radius:16px;padding:28px;text-align:center;">
      <div style="font-size:12px;letter-spacing:2px;color:#38bdf8;font-weight:700;margin-bottom:8px;">LUMUS LICENSE</div>
      <h2 style="margin:0 0 12px;font-size:20px;">Subscription Paused</h2>
      <p id="lumusLicenseMsg" style="margin:0 0 20px;color:#94a3b8;font-size:14px;line-height:1.5;"></p>
      <div style="font-size:13px;color:#cbd5e1;margin-bottom:20px;">Support: <strong>+91 9074713467</strong> &middot; alyaminbinharis@gmail.com</div>
      <button onclick="window.location.reload()" style="background:#38bdf8;color:#07090e;border:none;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer;">Retry Verification</button>
    </div>`;
    document.body.appendChild(ov);
  }
  const msgEl = document.getElementById('lumusLicenseMsg');
  if (msgEl) msgEl.textContent = message || 'Your Lumus subscription is currently paused. Please contact Lumus support to reactivate.';
}

function showAuthScreen(mode = null) {
  stopWaPolling();
  el('appShell').classList.add('hidden');
  el('authScreen').classList.remove('hidden');
  setAuthMode(mode || (hasAnyUser ? 'login' : 'register'));
}

function showAppShell() {
  el('authScreen').classList.add('hidden');
  el('appShell').classList.remove('hidden');
}

function setAuthMode(mode) {
  authMode = mode;
  el('authTabLogin').classList.toggle('active', mode === 'login');
  el('authTabRegister').classList.toggle('active', mode === 'register');
  el('authNameWrap').classList.toggle('hidden', mode !== 'register');
  el('authWsWrap').classList.toggle('hidden', mode !== 'register' || hasAnyUser);
  el('authSubmitBtn').textContent = mode === 'register' ? 'Create Encrypted Workspace' : 'Sign In';
  el('authError').classList.add('hidden');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function linkifyText(str) {
  const escaped = escapeHtml(str);
  return escaped.replace(
    /(https?:\/\/[^\s<>"']+)/g,
    (url) => `<a class="inline-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
  );
}

function renderConnections() {
  const { whatsapp, email } = appState.connections;
  const waDot = el('waDot');
  const waText = el('waStatusText');
  const modalWaBadge = el('modalWaBadge');
  const waProfiles = Array.isArray(whatsapp.profiles) ? whatsapp.profiles : [whatsapp];
  const connectedWa = waProfiles.filter((p) => p.status === 'connected');
  const qrWa = waProfiles.find((p) => p.status === 'qr_ready' && p.qrDataUrl);

  waDot.className = 'dot';
  if (qrWa) {
    waDot.classList.add('pending');
    waText.textContent = connectedWa.length > 0 ? `${connectedWa.length} Live · Scan QR` : 'Scan QR';
    modalWaBadge.textContent = `QR Ready (${qrWa.label || qrWa.id})`;
    modalWaBadge.className = 'mono-badge';
    el('waQrImg').src = qrWa.qrDataUrl;
    el('waQrArea').classList.remove('hidden');
  } else if (connectedWa.length > 0) {
    waDot.classList.add('connected');
    waText.textContent = connectedWa.length > 1
      ? `${connectedWa.length} WhatsApp Live`
      : (connectedWa[0].phone ? `+${connectedWa[0].phone}` : 'Connected');
    modalWaBadge.textContent = `${connectedWa.length} Live · ${whatsapp.chatCount || 0} chats`;
    modalWaBadge.className = 'mono-badge ok';
    el('waQrArea').classList.add('hidden');
    stopWaPolling();
  } else if (whatsapp.status === 'connecting') {
    waDot.classList.add('pending');
    waText.textContent = 'Connecting…';
    modalWaBadge.textContent = 'Connecting…';
    modalWaBadge.className = 'mono-badge';
  } else {
    waText.textContent = 'Not linked';
    modalWaBadge.textContent = whatsapp.lastError ? `Error: ${whatsapp.lastError.slice(0, 28)}` : 'Disconnected';
    modalWaBadge.className = 'mono-badge';
    el('waQrArea').classList.add('hidden');
  }

  const primaryWa = waProfiles.find((p) => p.id === 'default') || whatsapp;
  el('waDisconnectBtn').classList.toggle('hidden', primaryWa.status !== 'connected');
  el('waGenQrBtn').classList.toggle('hidden', primaryWa.status === 'connected');

  const waListEl = el('waProfilesList');
  if (waListEl) {
    const visibleProfs = waProfiles.filter((p) => p.status === 'connected' || p.status === 'qr_ready' || p.id !== 'default');
    if (visibleProfs.length === 0) {
      waListEl.innerHTML = '<div class="muted small" style="padding:4px 6px;">No WhatsApp profiles linked yet.</div>';
    } else {
      waListEl.innerHTML = visibleProfs
        .map((p) => {
          const phoneLbl = p.phone ? `+${p.phone}` : p.status;
          return `<div class="account-row">
            <div><strong>${escapeHtml(p.label || p.id)}</strong> <span class="muted">(${escapeHtml(phoneLbl)} · ${p.chatCount || 0} chats)</span></div>
            <button type="button" class="glass-btn danger small wa-remove-btn" data-wa-id="${escapeHtml(p.id)}" style="padding:3px 8px;font-size:11px;">Unlink</button>
          </div>`;
        })
        .join('');
      waListEl.querySelectorAll('.wa-remove-btn').forEach((b) => {
        b.onclick = async () => {
          const data = await api('/api/whatsapp/disconnect', 'POST', { profileId: b.dataset.waId });
          appState = data.state;
          render();
        };
      });
    }
  }

  const emailDot = el('emailDot');
  const emailText = el('emailStatusText');
  const modalEmailBadge = el('modalEmailBadge');
  const emailAccounts = Array.isArray(email.accounts) ? email.accounts : [];

  emailDot.className = 'dot';
  if (emailAccounts.length > 0 || email.status === 'connected') {
    emailDot.classList.add('connected');
    emailText.textContent = emailAccounts.length > 1
      ? `${emailAccounts.length} Emails Live`
      : (email.address || 'Connected');
    modalEmailBadge.textContent = `${Math.max(1, emailAccounts.length)} Live (${email.emailCount || 0} synced)`;
    modalEmailBadge.className = 'mono-badge ok';
    el('emailDisconnectBtn').classList.remove('hidden');
    el('emailSyncBtn').classList.remove('hidden');
  } else {
    emailText.textContent = 'Not linked';
    modalEmailBadge.textContent = 'Disconnected';
    modalEmailBadge.className = 'mono-badge';
    el('emailDisconnectBtn').classList.add('hidden');
    el('emailSyncBtn').classList.add('hidden');
  }

  const emListEl = el('emailAccountsList');
  if (emListEl) {
    if (emailAccounts.length === 0) {
      emListEl.innerHTML = '<div class="muted small" style="padding:4px 6px;">No email accounts connected yet.</div>';
    } else {
      emListEl.innerHTML = emailAccounts
        .map((a) => `<div class="account-row">
          <div><strong>${escapeHtml(a.address)}</strong> <span class="muted">(${escapeHtml(a.provider || a.authMode)} · ${a.emailCount || 0} emails)</span></div>
          <button type="button" class="glass-btn danger small em-remove-btn" data-em-id="${escapeHtml(a.id)}" style="padding:3px 8px;font-size:11px;">Remove</button>
        </div>`)
        .join('');
      emListEl.querySelectorAll('.em-remove-btn').forEach((b) => {
        b.onclick = async () => {
          const data = await api('/api/email/disconnect', 'POST', { accountId: b.dataset.emId });
          appState = data.state;
          render();
        };
      });
    }
  }
}

function renderSidebar() {
  el('workspaceNameLabel').textContent = appState.workspace.name;
  if (appState.user && el('userBadge')) {
    el('userBadge').textContent = `${appState.user.name} · ${appState.user.role}`;
  }

  const threadList = el('threadList');
  threadList.innerHTML = '';
  appState.threads.forEach((t) => {
    const btn = document.createElement('button');
    btn.className = `thread-item ${t.id === activeThreadId ? 'active' : ''}`;
    btn.innerHTML = `<div class="thread-title">${escapeHtml(t.title)}</div>`;
    btn.onclick = () => {
      activeThreadId = t.id;
      closeMobileSidebar();
      render();
    };
    threadList.appendChild(btn);
  });

  const inboxList = el('inboxList');
  inboxList.innerHTML = '';
  const allItems = appState.inbox || [];
  const visibleItems =
    inboxFilter === 'important'
      ? allItems.filter((i) => i.triage?.category !== 'noise')
      : allItems;
  const hiddenNoiseCount = allItems.length - allItems.filter((i) => i.triage?.category !== 'noise').length;

  el('filterImportantBtn').classList.toggle('active', inboxFilter === 'important');
  el('filterAllBtn').classList.toggle('active', inboxFilter === 'all');
  el('filterAllBtn').textContent = hiddenNoiseCount > 0 ? `All (+${hiddenNoiseCount})` : 'All';

  if (visibleItems.length === 0) {
    inboxList.innerHTML = `<div class="muted small" style="padding:8px 6px;">${
      allItems.length > 0
        ? `No important items right now (${hiddenNoiseCount} spam/noise items filtered).`
        : 'No cached chats or emails yet. Incoming WhatsApp messages & synced emails persist to disk here.'
    }</div>`;
    return;
  }

  visibleItems.forEach((item) => {
    const btn = document.createElement('button');
    const isNoise = item.triage?.category === 'noise';
    btn.className = `inbox-item ${isNoise ? 'noise' : ''}`;
    const chanLabel = item.channel === 'email' ? 'MAIL' : 'WA';
    const reason = item.triage?.reason || (isNoise ? 'Filtered' : 'Work');
    btn.innerHTML = `
      <div class="inbox-top">
        <span class="inbox-contact">${escapeHtml(item.contact)}</span>
        <span class="inbox-tag ${item.urgency === 'high' ? 'high' : ''}">${chanLabel} · ${escapeHtml(item.timestamp || '')}</span>
      </div>
      <div class="inbox-reason">${escapeHtml(reason)}</div>
      <div class="inbox-summary">${escapeHtml(item.lastMessage || item.summary || '')}</div>
    `;
    btn.onclick = () => {
      openInspector(item);
      closeMobileSidebar();
    };
    inboxList.appendChild(btn);
  });
}

function renderMessages() {
  const thread = appState.threads.find((t) => t.id === activeThreadId) || appState.threads[0];
  if (!thread) return;
  activeThreadId = thread.id;

  el('activeThreadTitle').textContent = thread.title;
  const { llm } = appState;
  const badge = el('modelBadge');
  badge.textContent = llm.hasKey ? `${llm.provider} · ${llm.model}` : 'No API Key';
  badge.className = `mono-badge ${llm.hasKey ? 'ok' : ''}`;

  const stream = el('messageStream');
  stream.innerHTML = '';

  thread.messages.forEach((msg) => {
    const card = document.createElement('div');
    card.className = `msg-card ${msg.role}`;

    let actionHtml = '';
    if (msg.proposedAction) {
      const a = msg.proposedAction;
      const statusBadge =
        a.status === 'sent'
          ? '<span class="mono-badge ok">Sent Live</span>'
          : a.status === 'executed'
          ? '<span class="mono-badge ok">Created</span>'
          : a.status === 'rejected'
          ? '<span class="mono-badge">Discarded</span>'
          : '<span class="mono-badge">Pending Approval</span>';

      let headerLabel = '';
      let previewText = '';
      if (['create_pdf', 'create_excel', 'create_pptx', 'write_file'].includes(a.type)) {
        headerLabel = `${a.type.replace('_', ' ').toUpperCase()} → ${a.outputPath || 'file'}`;
        previewText = a.createdPath
          ? `Saved at: ${a.createdPath}`
          : a.title
          ? `${a.title}${a.subtitle ? ' — ' + a.subtitle : ''}`
          : (a.content || JSON.stringify(a, null, 2)).slice(0, 260);
      } else if (a.type === 'batch_send') {
        headerLabel = `BATCH SEND (${(a.recipients || []).length} recipients)${a.attachmentPath ? ` · 📎 ${a.attachmentPath}` : ''}`;
        previewText = (a.recipients || [])
          .map((r) => {
            const attTag = r.attachmentPath ? ` [📎 ${r.attachmentPath}]` : '';
            return `[${(r.channel || 'wa').toUpperCase()}] ${r.to || r.contact}${attTag}: ${r.text}`;
          })
          .join('\n');
      } else {
        const targetLabel = a.channel === 'email' ? `${a.to || a.contact} (${a.subject || 'No Subject'})` : a.contact || a.jid || '';
        headerLabel = `Proposed ${(a.channel || 'whatsapp').toUpperCase()} → ${targetLabel}${a.attachmentPath ? ` · 📎 ${a.attachmentPath}` : ''}`;
        previewText = a.text || '';
      }

      const approveBtnLabel = ['create_pdf', 'create_excel', 'create_pptx', 'write_file'].includes(a.type)
        ? 'Approve & Create File'
        : 'Approve & Send Live';

      actionHtml = `
        <div class="action-card">
          <div class="action-head">
            <span>${escapeHtml(headerLabel)}</span>
            ${statusBadge}
          </div>
          <div class="action-preview">${escapeHtml(previewText)}</div>
          ${
            a.status === 'pending'
              ? `<div class="action-buttons">
                  <button class="glass-btn accent" data-approve="${msg.id}">${approveBtnLabel}</button>
                  <button class="glass-btn danger" data-reject="${msg.id}">Discard</button>
                </div>`
              : ''
          }
        </div>
      `;
    }

    card.innerHTML = `
      <div class="msg-role">${msg.role === 'user' ? 'You' : 'Lumus'}</div>
      <div class="msg-body">${linkifyText(msg.content)}</div>
      ${actionHtml}
    `;

    card.querySelectorAll('[data-approve]').forEach((b) => {
      b.onclick = () => handleActionDecision(thread.id, msg.id, 'approve');
    });
    card.querySelectorAll('[data-reject]').forEach((b) => {
      b.onclick = () => handleActionDecision(thread.id, msg.id, 'reject');
    });

    stream.appendChild(card);
  });

  stream.scrollTop = stream.scrollHeight;
}

function populateSetupModal() {
  const { llm, workspace, connections } = appState;
  el('wsNameInput').value = workspace.name || '';
  el('providerSelect').value = llm.provider || 'agy';
  el('modelInput').value = llm.model || '';
  el('baseUrlInput').value = llm.baseUrl || '';
  el('apiKeyInput').value = '';
  el('modalKeyBadge').textContent = llm.hasKey ? llm.maskedKey : 'No Key';
  el('modalKeyBadge').className = `mono-badge ${llm.hasKey ? 'ok' : ''}`;

  const em = connections.email || {};
  el('emailProviderSelect').value = em.provider || 'zoho';
  el('emailInput').value = em.address || '';
  el('emailPassInput').value = '';
  el('emailImapInput').value = em.imapHost || '';

  const folders = appState.approvedFolders || [];
  el('modalFolderBadge').textContent = `${folders.length} Folder${folders.length === 1 ? '' : 's'}`;
  el('modalFolderBadge').className = `mono-badge ${folders.length > 0 ? 'ok' : ''}`;
  const flist = el('approvedFoldersList');
  flist.innerHTML = '';
  if (folders.length === 0) {
    flist.innerHTML = '<div class="muted">No folders approved yet. Add a folder below.</div>';
  } else {
    folders.forEach((f) => {
      const row = document.createElement('div');
      row.className = 'log-row';
      row.style.justifyContent = 'space-between';
      row.innerHTML = `<span><strong>${escapeHtml(f.label)}</strong> · <span class="muted">${escapeHtml(f.path)}</span></span><button class="pill-btn" data-rm-folder="${f.id}">Revoke</button>`;
      row.querySelector('[data-rm-folder]').onclick = async () => {
        const data = await api(`/api/folders/${f.id}`, 'DELETE');
        appState = data.state;
        populateSetupModal();
      };
      flist.appendChild(row);
    });
  }
}

function render() {
  if (!appState) return;
  renderConnections();
  renderSidebar();
  renderMessages();
}

function startWaPolling() {
  if (waPollTimer) return;
  waPollTimer = setInterval(async () => {
    try {
      const data = await api('/api/whatsapp/status');
      appState = data.state;
      render();
    } catch {
      // ignore
    }
  }, 2500);
}

function stopWaPolling() {
  if (waPollTimer) {
    clearInterval(waPollTimer);
    waPollTimer = null;
  }
}

async function openMemoryModal() {
  el('memoryModal').classList.remove('hidden');
  await Promise.all([loadMemoryView(), loadLogsView()]);
}

async function loadMemoryView() {
  const data = await api('/api/memory');
  el('memoryTextarea').value = data.memory || '';
}

async function loadLogsView() {
  const data = await api('/api/logs');
  const box = el('logsContainer');
  box.innerHTML = '';
  if (!data.logs || data.logs.length === 0) {
    box.innerHTML = '<div class="muted">No activity logged yet.</div>';
    return;
  }
  data.logs.forEach((row) => {
    const div = document.createElement('div');
    div.className = `log-row ${row.level === 'ERROR' ? 'log-err' : ''}`;
    const shortTime = row.time ? row.time.slice(11, 19) : '';
    div.innerHTML = `<span class="log-time">${escapeHtml(shortTime)}</span><span class="log-cat">[${escapeHtml(row.category)}]</span><span>${escapeHtml(row.message)}</span>`;
    box.appendChild(div);
  });
}

async function handleActionDecision(threadId, messageId, decision) {
  try {
    const data = await api('/api/actions/approve', 'POST', { threadId, messageId, decision });
    appState = data.state;
    render();
  } catch (err) {
    alert(err.message);
  }
}

async function sendMessage(text) {
  const content = text.trim();
  if (!content) return;
  const sendBtn = el('sendBtn');
  const input = el('composerInput');
  const composer = el('composerForm');
  const stream = el('messageStream');

  // Immediately clear input, show optimistic user bubble + animated thinking indicator
  input.value = '';
  input.disabled = true;
  sendBtn.disabled = true;
  sendBtn.textContent = 'Running…';
  composer.classList.add('running');

  const tempUser = document.createElement('div');
  tempUser.className = 'msg-card user';
  tempUser.innerHTML = `<div class="msg-role">You</div><div class="msg-body">${escapeHtml(content)}</div>`;
  stream.appendChild(tempUser);

  const startedAt = Date.now();
  const tempThink = document.createElement('div');
  tempThink.className = 'msg-card assistant thinking';
  tempThink.innerHTML = `
    <div class="msg-role">Lumus</div>
    <div class="thinking-row">
      <span class="pulse-dot"></span>
      <span id="thinkingTimer">Thinking &amp; checking workspace context… 0.0s</span>
    </div>
  `;
  stream.appendChild(tempThink);
  stream.scrollTop = stream.scrollHeight;

  const timerId = setInterval(() => {
    const tEl = el('thinkingTimer');
    if (tEl) {
      const sec = ((Date.now() - startedAt) / 1000).toFixed(1);
      tEl.textContent = `Thinking & checking workspace context… ${sec}s`;
    }
  }, 100);

  try {
    const data = await api(`/api/threads/${activeThreadId}/messages`, 'POST', { content });
    appState = data.state;
    render();
  } catch (err) {
    tempThink.remove();
    alert(err.message);
  } finally {
    clearInterval(timerId);
    input.disabled = false;
    sendBtn.disabled = false;
    sendBtn.textContent = 'Run ↵';
    composer.classList.remove('running');
    input.focus();
  }
}

function clearInspectorAttachment() {
  inspectorPendingFile = null;
  el('inspectorFileInput').value = '';
  el('inspectorFilePill').classList.add('hidden');
  el('inspectorFileName').textContent = '';
}

function closeInspector() {
  activeInspectorItem = null;
  clearInspectorAttachment();
  el('inspectorBackBtn').classList.add('hidden');
  el('inspectorPanel').classList.add('hidden');
  el('appShell').classList.remove('with-inspector');
}

function renderEmailListInInspector(item, emails) {
  el('inspectorBackBtn').classList.add('hidden');
  const body = el('inspectorBody');
  body.innerHTML = '';
  if (!emails || emails.length === 0) {
    body.innerHTML = '<div class="muted small">No emails found for this contact.</div>';
    return;
  }
  emails.forEach((em) => {
    const card = document.createElement('button');
    card.className = 'email-list-card';
    card.innerHTML = `
      <div class="email-subject">${escapeHtml(em.subject || '(No Subject)')}</div>
      <div class="wa-bubble-meta">${escapeHtml(em.date || '')}</div>
      <div class="inbox-summary">${escapeHtml(em.snippet || '')}</div>
    `;
    card.onclick = () => openFullEmailInInspector(item, em);
    body.appendChild(card);
  });
}

async function openFullEmailInInspector(item, em) {
  const backBtn = el('inspectorBackBtn');
  backBtn.classList.remove('hidden');
  backBtn.onclick = () => renderEmailListInInspector(item, activeEmailHistory);

  const body = el('inspectorBody');
  body.innerHTML = '<div class="thinking-row"><span class="pulse-dot"></span><span>Loading full email…</span></div>';
  try {
    let full = em;
    if (!em.body && !em.bodyHtml) {
      const data = await api(`/api/email/message/${encodeURIComponent(em.id)}`);
      full = data.message;
    }
    const atts = full.attachments || [];
    const attHtml = atts
      .map((a) => {
        const url = `/api/email/message/${encodeURIComponent(full.id)}/attachment/${encodeURIComponent(a.attachmentId)}?mime=${encodeURIComponent(a.mimeType)}&name=${encodeURIComponent(a.filename)}`;
        if (String(a.mimeType || '').startsWith('image/')) {
          return `<a href="${url}" target="_blank" rel="noopener"><img class="wa-media-img" src="${url}" alt="${escapeHtml(a.filename)}" /></a>`;
        }
        if (String(a.mimeType || '').includes('pdf') || String(a.filename || '').toLowerCase().endsWith('.pdf')) {
          return `<a class="media-pdf-card" href="${url}" target="_blank" rel="noopener"><span>📄 ${escapeHtml(a.filename)}</span><span class="mono-badge">Open Full</span></a><iframe class="media-pdf-frame" src="${url}" title="${escapeHtml(a.filename)}"></iframe>`;
        }
        return `<a class="media-pdf-card" href="${url}" target="_blank" rel="noopener"><span>📎 ${escapeHtml(a.filename)}</span><span class="mono-badge">Download</span></a>`;
      })
      .join('');

    body.innerHTML = `
      <div class="email-full-view">
        <div class="email-meta-box">
          <div class="email-subject" style="font-size:14.5px; margin-bottom:2px;">${escapeHtml(full.subject)}</div>
          <div class="wa-bubble-meta">From: ${escapeHtml(full.from || item.email)}</div>
          <div class="wa-bubble-meta">Date: ${escapeHtml(full.date || '')}</div>
        </div>
        <div id="emailContentMount"></div>
        ${attHtml ? `<div class="attachments-list">${attHtml}</div>` : ''}
      </div>
    `;

    const mount = el('emailContentMount');
    if (full.bodyHtml) {
      const iframe = document.createElement('iframe');
      iframe.className = 'email-html-frame';
      iframe.setAttribute('sandbox', 'allow-popups');
      iframe.srcdoc = `<!DOCTYPE html><html><head><base target="_blank"><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13.5px;line-height:1.55;color:#0f172a;margin:14px;overflow-wrap:anywhere;}img{max-width:100%;height:auto;border-radius:6px;}a{color:#0284c7;}</style></head><body>${full.bodyHtml}</body></html>`;
      mount.appendChild(iframe);
    } else {
      const plainDiv = document.createElement('div');
      plainDiv.className = 'email-full-body';
      plainDiv.innerHTML = linkifyText(full.body || '');
      mount.appendChild(plainDiv);
    }

    el('inspectorReplyBtn').onclick = () => {
      el('composerInput').value = `Draft an email reply to ${item.email} (Subject: Re: ${full.subject}) addressing their latest email.`;
      el('composerInput').focus();
    };
  } catch (err) {
    body.innerHTML = `<div class="auth-error">${escapeHtml(err.message)}</div>`;
  }
}

async function openInspector(item) {
  activeInspectorItem = item;
  el('inspectorPanel').classList.remove('hidden');
  el('appShell').classList.add('with-inspector');
  el('inspectorTitle').textContent = item.contact || 'Conversation';
  el('inspectorSub').textContent =
    item.channel === 'email' ? `Gmail · ${item.email || ''}` : `WhatsApp · ${item.jid || ''}`;

  clearInspectorAttachment();
  el('inspectorReplyInput').value = '';
  el('inspectorReplyStatus').textContent = '';
  const subjInput = el('inspectorSubjectInput');
  if (item.channel === 'email') {
    subjInput.classList.remove('hidden');
    subjInput.value = item.subject ? (item.subject.startsWith('Re:') ? item.subject : `Re: ${item.subject}`) : '';
    el('inspectorReplyInput').placeholder = `Reply via Gmail to ${item.contact}…`;
  } else {
    subjInput.classList.add('hidden');
    subjInput.value = '';
    el('inspectorReplyInput').placeholder = `Message ${item.contact} on WhatsApp…`;
  }

  const body = el('inspectorBody');
  body.innerHTML = '<div class="thinking-row"><span class="pulse-dot"></span><span>Loading history…</span></div>';

  el('inspectorReplyBtn').onclick = () => {
    if (item.channel === 'email') {
      el('composerInput').value = `Draft an email reply to ${item.email} (Subject: Re: ${item.subject || ''})`;
    } else {
      el('composerInput').value = `Draft a WhatsApp reply to ${item.contact} (${item.jid}) regarding: "${item.lastMessage}"`;
    }
    el('composerInput').focus();
  };

  try {
    const data = await api(`/api/inbox/${encodeURIComponent(item.id)}/history`);
    if (data.channel === 'whatsapp') {
      body.innerHTML = '';
      const msgs = data.messages || [];
      if (msgs.length === 0) {
        body.innerHTML = `<div class="wa-bubble"><div class="wa-bubble-meta">${escapeHtml(item.timestamp || '')}</div>${escapeHtml(item.lastMessage || 'No message history synced yet.')}</div>`;
      } else {
        msgs.forEach((m) => {
          const div = document.createElement('div');
          div.className = `wa-bubble ${m.fromMe ? 'me' : ''}`;
          let mediaHtml = '';
          if (m.mediaFile) {
            const url = `/api/media/${encodeURIComponent(m.mediaFile)}`;
            if (m.mediaType === 'image') {
              mediaHtml = `<a href="${url}" target="_blank" rel="noopener"><img class="wa-media-img" src="${url}" alt="WhatsApp Image" /></a>`;
            } else if (m.mediaType === 'video') {
              mediaHtml = `<video class="wa-media-img" controls preload="metadata" src="${url}" style="max-height:280px;border-radius:10px;background:#000;"></video>`;
            } else if (m.mediaType === 'pdf') {
              mediaHtml = `<a class="media-pdf-card" href="${url}" target="_blank" rel="noopener"><span>📄 ${escapeHtml(m.fileName || 'Document.pdf')}</span><span class="mono-badge">Open Full</span></a><iframe class="media-pdf-frame" src="${url}" title="PDF Preview"></iframe>`;
            } else if (m.mediaType === 'voice') {
              const langTag = m.language ? ` (${m.language})` : '';
              const trText = m.transcript || '';
              mediaHtml = `
                <audio class="wa-audio" controls preload="metadata" src="${url}"></audio>
                ${
                  trText
                    ? `<div class="voice-transcript"><span class="voice-transcript-label">🎙 Transcript${escapeHtml(langTag)}</span>${escapeHtml(trText)}</div>`
                    : ''
                }
              `;
            }
          }
          const bodyHtml = m.text ? `<div>${linkifyText(m.text)}</div>` : '';
          div.innerHTML = `<div class="wa-bubble-meta">${escapeHtml(m.sender || (m.fromMe ? 'You' : item.contact))} · ${escapeHtml(m.timestamp || '')}</div>${bodyHtml}${mediaHtml}`;
          body.appendChild(div);
        });
        body.scrollTop = body.scrollHeight;
      }
    } else {
      activeEmailHistory = data.emails || [];
      renderEmailListInInspector(item, activeEmailHistory);
    }
  } catch (err) {
    body.innerHTML = `<div class="auth-error">${escapeHtml(err.message)}</div>`;
  }
}

function openSetupModal() {
  populateSetupModal();
  el('setupModal').classList.remove('hidden');
}

function closeSetupModal() {
  el('setupModal').classList.add('hidden');
}

function closeMobileSidebar() {
  el('sidebar').classList.remove('open');
  el('sidebarBackdrop').classList.add('hidden');
}

function wireEvents() {
  el('authTabLogin').onclick = () => setAuthMode('login');
  el('authTabRegister').onclick = () => setAuthMode('register');

  el('authForm').onsubmit = async (e) => {
    e.preventDefault();
    const errBox = el('authError');
    errBox.classList.add('hidden');
    const btn = el('authSubmitBtn');
    btn.disabled = true;
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        authMode === 'register'
          ? {
              workspaceName: el('authWorkspaceInput').value.trim(),
              name: el('authNameInput').value.trim(),
              email: el('authEmailInput').value.trim(),
              password: el('authPasswordInput').value,
            }
          : {
              email: el('authEmailInput').value.trim(),
              password: el('authPasswordInput').value,
            };
      const data = await api(endpoint, 'POST', payload);
      appState = data.state;
      activeThreadId = appState.threads[0]?.id || null;
      hasAnyUser = true;
      showAppShell();
      render();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  };

  el('logoutBtn').onclick = async () => {
    await api('/api/auth/logout', 'POST');
    appState = null;
    showAuthScreen('login');
  };

  el('openSetupBtn').onclick = openSetupModal;
  el('closeSetupBtn').onclick = closeSetupModal;
  el('closeInspectorBtn').onclick = closeInspector;

  el('inspectorAttachBtn').onclick = () => el('inspectorFileInput').click();
  el('inspectorClearFileBtn').onclick = clearInspectorAttachment;

  el('inspectorFileInput').onchange = () => {
    const file = el('inspectorFileInput').files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      el('inspectorReplyStatus').textContent = 'File too large (max 15 MB).';
      clearInspectorAttachment();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      inspectorPendingFile = {
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64,
      };
      el('inspectorFileName').textContent = `📎 ${file.name}`;
      el('inspectorFilePill').classList.remove('hidden');
      el('inspectorReplyStatus').textContent = '';
    };
    reader.readAsDataURL(file);
  };

  async function sendDirectInspectorReply() {
    if (!activeInspectorItem) return;
    const text = el('inspectorReplyInput').value.trim();
    const subject = el('inspectorSubjectInput').value.trim();
    if (!text && !inspectorPendingFile) return;

    const btn = el('inspectorSendBtn');
    const st = el('inspectorReplyStatus');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    st.textContent = '';
    try {
      const data = await api(`/api/inbox/${encodeURIComponent(activeInspectorItem.id)}/reply`, 'POST', {
        text,
        subject,
        attachment: inspectorPendingFile,
      });
      appState = data.state;
      el('inspectorReplyInput').value = '';
      clearInspectorAttachment();
      st.textContent = 'Sent!';
      renderSidebar();
      // Refresh thread view immediately so sent message/image appears
      const updatedItem = (appState.inbox || []).find((i) => i.id === activeInspectorItem.id) || activeInspectorItem;
      await openInspector(updatedItem);
      el('inspectorReplyStatus').textContent = 'Sent!';
      setTimeout(() => {
        if (el('inspectorReplyStatus').textContent === 'Sent!') el('inspectorReplyStatus').textContent = '';
      }, 2500);
    } catch (err) {
      st.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send';
    }
  }

  el('inspectorSendBtn').onclick = sendDirectInspectorReply;
  el('inspectorReplyInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && activeInspectorItem?.channel === 'whatsapp') {
      e.preventDefault();
      sendDirectInspectorReply();
    }
  });
  el('openMemoryBtn').onclick = openMemoryModal;
  el('closeMemoryBtn').onclick = () => el('memoryModal').classList.add('hidden');
  el('refreshLogsBtn').onclick = loadLogsView;

  el('filterImportantBtn').onclick = () => {
    inboxFilter = 'important';
    renderSidebar();
  };
  el('filterAllBtn').onclick = () => {
    inboxFilter = 'all';
    renderSidebar();
  };

  el('saveMemoryBtn').onclick = async () => {
    await api('/api/memory', 'POST', { memory: el('memoryTextarea').value });
    el('memoryFeedback').textContent = 'Memory saved to data/memory.md';
    setTimeout(() => {
      el('memoryFeedback').textContent = '';
    }, 2000);
    await loadLogsView();
  };

  document.querySelectorAll('[data-open-setup]').forEach((b) => {
    b.onclick = openSetupModal;
  });

  el('menuToggleBtn').onclick = () => {
    el('sidebar').classList.add('open');
    el('sidebarBackdrop').classList.remove('hidden');
  };
  el('sidebarBackdrop').onclick = closeMobileSidebar;

  el('newThreadBtn').onclick = async () => {
    const data = await api('/api/threads', 'POST', { title: 'New Ops Thread' });
    appState = data.state;
    activeThreadId = data.thread.id;
    render();
  };

  el('composerForm').onsubmit = (e) => {
    e.preventDefault();
    sendMessage(el('composerInput').value);
  };

  const composerInput = el('composerInput');
  const autoResizeComposer = () => {
    composerInput.style.height = 'auto';
    composerInput.style.height = Math.min(composerInput.scrollHeight, 150) + 'px';
  };
  composerInput.addEventListener('input', autoResizeComposer);
  composerInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(composerInput.value);
      composerInput.style.height = 'auto';
    }
  });

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.onclick = () => {
      sendMessage(chip.dataset.prompt);
    };
  });

  el('providerSelect').onchange = () => {
    const p = el('providerSelect').value;
    if (p === 'agy') {
      el('modelInput').value = 'Gemini 4 Hydrogen (Low)';
      el('baseUrlInput').value = 'local-agy-cli';
    } else if (p === 'ollama') {
      el('modelInput').value = 'qwen2.5:7b';
      el('baseUrlInput').value = 'http://localhost:11434/v1';
    } else if (p === 'openai') {
      el('modelInput').value = 'gpt-4o-mini';
      el('baseUrlInput').value = 'https://api.openai.com/v1';
    } else if (p === 'anthropic') {
      el('modelInput').value = 'claude-3-5-sonnet-latest';
      el('baseUrlInput').value = 'https://api.anthropic.com';
    } else if (p === 'gemini') {
      el('modelInput').value = 'gemini-2.5-flash';
      el('baseUrlInput').value = 'https://generativelanguage.googleapis.com';
    }
  };

  el('emailProviderSelect').onchange = () => {
    const p = el('emailProviderSelect').value;
    if (p === 'gmail') el('emailImapInput').value = 'imap.gmail.com';
    else if (p === 'zoho') el('emailImapInput').value = 'imap.zoho.in';
    else if (p === 'outlook') el('emailImapInput').value = 'outlook.office365.com';
    else el('emailImapInput').value = '';
  };

  // Password visibility toggle buttons (Login, IMAP Password, API Key)
  document.querySelectorAll('.pw-toggle').forEach((btn) => {
    btn.onclick = () => {
      const target = el(btn.dataset.pwTarget);
      if (!target) return;
      const showing = target.type === 'text';
      target.type = showing ? 'password' : 'text';
      btn.textContent = showing ? 'Show' : 'Hide';
    };
  });

  async function requestWaQr(newProfile = false) {
    const btn = newProfile ? el('waAddProfileBtn') : el('waGenQrBtn');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Generating live QR…';
    try {
      const label = el('waProfileLabelInput')?.value.trim() || (newProfile ? 'Secondary WhatsApp' : 'Primary WhatsApp');
      const data = await api('/api/whatsapp/qr', 'POST', { newProfile, label });
      appState = data.state;
      if (el('waProfileLabelInput')) el('waProfileLabelInput').value = '';
      if (data.qrDataUrl) {
        el('waQrImg').src = data.qrDataUrl;
        el('waQrArea').classList.remove('hidden');
        startWaPolling();
      }
      render();
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  el('waGenQrBtn').onclick = () => requestWaQr(false);
  if (el('waAddProfileBtn')) el('waAddProfileBtn').onclick = () => requestWaQr(true);

  el('waDisconnectBtn').onclick = async () => {
    const data = await api('/api/whatsapp/disconnect', 'POST', { profileId: 'default' });
    appState = data.state;
    render();
  };

  el('googleSignInBtn').onclick = () => {
    const hasCfg = appState?.connections?.email?.hasGoogleOAuthConfig;
    if (!hasCfg) {
      el('emailFeedback').textContent = 'Google Sign-In is not configured on this installation. Use "Add Work Email" below or contact Lumus support.';
      return;
    }
    window.location.href = '/api/email/oauth/google/start';
  };

  el('emailConnectBtn').onclick = async () => {
    const btn = el('emailConnectBtn');
    const fb = el('emailFeedback');
    btn.disabled = true;
    fb.textContent = 'Verifying IMAP login…';
    try {
      const data = await api('/api/email/connect', 'POST', {
        provider: el('emailProviderSelect').value,
        address: el('emailInput').value.trim(),
        password: el('emailPassInput').value.trim(),
        imapHost: el('emailImapInput').value.trim() || undefined,
      });
      appState = data.state;
      fb.textContent = `Connected! Synced ${data.synced} emails.`;
      render();
    } catch (err) {
      fb.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  };

  el('emailSyncBtn').onclick = async () => {
    const fb = el('emailFeedback');
    fb.textContent = 'Syncing…';
    try {
      const data = await api('/api/email/sync', 'POST');
      appState = data.state;
      fb.textContent = `Synced ${data.synced} emails.`;
      render();
    } catch (err) {
      fb.textContent = err.message;
    }
  };

  el('emailDisconnectBtn').onclick = async () => {
    const data = await api('/api/email/disconnect', 'POST');
    appState = data.state;
    el('emailFeedback').textContent = 'Disconnected.';
    render();
  };

  el('browseFolderBtn').onclick = async () => {
    const btn = el('browseFolderBtn');
    const fb = el('folderFeedback');
    btn.disabled = true;
    btn.textContent = 'Opening File Manager…';
    fb.textContent = 'Select a folder in the popup window and click Open.';
    try {
      const data = await api('/api/folders/browse', 'POST');
      appState = data.state;
      if (data.cancelled) {
        fb.textContent = 'Selection cancelled.';
      } else {
        fb.textContent = `Approved: ${data.path}`;
        populateSetupModal();
      }
    } catch (err) {
      fb.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Choose Folder…';
    }
  };

  el('addFolderBtn').onclick = async () => {
    const fb = el('folderFeedback');
    const p = el('folderPathInput').value.trim();
    const label = el('folderLabelInput').value.trim();
    if (!p) {
      fb.textContent = 'Enter a folder path first.';
      return;
    }
    try {
      const data = await api('/api/folders', 'POST', { path: p, label });
      appState = data.state;
      el('folderPathInput').value = '';
      el('folderLabelInput').value = '';
      fb.textContent = 'Folder approved!';
      populateSetupModal();
    } catch (err) {
      fb.textContent = err.message;
    }
  };

  el('llmForm').onsubmit = async (e) => {
    e.preventDefault();
    const data = await api('/api/settings/llm', 'POST', {
      workspaceName: el('wsNameInput').value,
      provider: el('providerSelect').value,
      model: el('modelInput').value,
      baseUrl: el('baseUrlInput').value,
      apiKey: el('apiKeyInput').value,
    });
    appState = data.state;
    populateSetupModal();
    el('saveFeedback').textContent = 'Saved!';
    setTimeout(() => {
      el('saveFeedback').textContent = '';
    }, 2000);
    render();
  };
}

async function init() {
  wireEvents();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  const status = await api('/api/auth/status');
  hasAnyUser = Boolean(status.hasAnyUser);

  if (!status.authenticated) {
    showAuthScreen(hasAnyUser ? 'login' : 'register');
    return;
  }

  appState = await api('/api/state');
  activeThreadId = appState.threads[0]?.id || null;
  showAppShell();
  render();

  const params = new URLSearchParams(window.location.search);
  if (params.get('email_connected') === '1') {
    window.history.replaceState({}, '', '/');
  } else if (params.get('email_error')) {
    openSetupModal();
    el('emailFeedback').textContent = `Google Sign-In error: ${params.get('email_error')}`;
    window.history.replaceState({}, '', '/');
  }

  // Periodically refresh live WhatsApp + Email inbox (and live WhatsApp Thread View if open)
  setInterval(async () => {
    if (!appState) return;
    try {
      const fresh = await api('/api/state');
      appState = fresh;
      renderConnections();
      renderSidebar();
      if (activeInspectorItem && activeInspectorItem.channel === 'whatsapp') {
        const updated = (appState.inbox || []).find((i) => i.id === activeInspectorItem.id);
        if (updated && JSON.stringify(updated.messages) !== JSON.stringify(activeInspectorItem.messages)) {
          activeInspectorItem = updated;
          const data = await api(`/api/inbox/${encodeURIComponent(updated.id)}/history`);
          if (data.channel === 'whatsapp' && activeInspectorItem?.id === updated.id) {
            const body = el('inspectorBody');
            const wasAtBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 60;
            body.innerHTML = '';
            (data.messages || []).forEach((m) => {
              const div = document.createElement('div');
              div.className = `wa-bubble ${m.fromMe ? 'me' : ''}`;
              let mediaHtml = '';
              if (m.mediaFile) {
                const url = `/api/media/${encodeURIComponent(m.mediaFile)}`;
                if (m.mediaType === 'image') {
                  mediaHtml = `<a href="${url}" target="_blank" rel="noopener"><img class="wa-media-img" src="${url}" alt="WhatsApp Image" /></a>`;
                } else if (m.mediaType === 'video') {
                  mediaHtml = `<video class="wa-media-img" controls preload="metadata" src="${url}" style="max-height:280px;border-radius:10px;background:#000;"></video>`;
                } else if (m.mediaType === 'pdf') {
                  mediaHtml = `<a class="media-pdf-card" href="${url}" target="_blank" rel="noopener"><span>📄 ${escapeHtml(m.fileName || 'Document.pdf')}</span><span class="mono-badge">Open Full</span></a><iframe class="media-pdf-frame" src="${url}" title="PDF Preview"></iframe>`;
                } else if (m.mediaType === 'voice') {
                  const langTag = m.language ? ` (${m.language})` : '';
                  const trText = m.transcript || '';
                  mediaHtml = `<audio class="wa-audio" controls preload="metadata" src="${url}"></audio>${trText ? `<div class="voice-transcript"><span class="voice-transcript-label">🎙 Transcript${escapeHtml(langTag)}</span>${escapeHtml(trText)}</div>` : ''}`;
                }
              }
              const bodyHtml = m.text ? `<div>${linkifyText(m.text)}</div>` : '';
              div.innerHTML = `<div class="wa-bubble-meta">${escapeHtml(m.sender || (m.fromMe ? 'You' : updated.contact))} · ${escapeHtml(m.timestamp || '')}</div>${bodyHtml}${mediaHtml}`;
              body.appendChild(div);
            });
            if (wasAtBottom) body.scrollTop = body.scrollHeight;
          }
        }
      }
    } catch {
      // ignore
    }
  }, 5000);
}

init();
