let appState = null;
let activeThreadId = null;
let waPollTimer = null;
let inboxFilter = 'important'; // 'important' | 'all'
let authMode = 'login'; // 'login' | 'register'
let hasAnyUser = true;

const el = (id) => document.getElementById(id);

async function api(path, method = 'GET', body = null) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const data = await res.json();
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
    .replace(/>/g, '&gt;');
}

function renderConnections() {
  const { whatsapp, email } = appState.connections;
  const waDot = el('waDot');
  const waText = el('waStatusText');
  const modalWaBadge = el('modalWaBadge');

  waDot.className = 'dot';
  if (whatsapp.status === 'connected') {
    waDot.classList.add('connected');
    waText.textContent = whatsapp.phone ? `+${whatsapp.phone}` : 'Connected';
    modalWaBadge.textContent = `Live (+${whatsapp.phone || 'Linked'}) · ${whatsapp.chatCount || 0} chats`;
    modalWaBadge.className = 'mono-badge ok';
    el('waDisconnectBtn').classList.remove('hidden');
    el('waGenQrBtn').classList.add('hidden');
    el('waQrArea').classList.add('hidden');
    stopWaPolling();
  } else if (whatsapp.status === 'qr_ready') {
    waDot.classList.add('pending');
    waText.textContent = 'Scan QR';
    modalWaBadge.textContent = 'QR Ready — Scan Now';
    modalWaBadge.className = 'mono-badge';
    el('waDisconnectBtn').classList.add('hidden');
    el('waGenQrBtn').classList.remove('hidden');
    if (whatsapp.qrDataUrl) {
      el('waQrImg').src = whatsapp.qrDataUrl;
      el('waQrArea').classList.remove('hidden');
    }
  } else if (whatsapp.status === 'connecting') {
    waDot.classList.add('pending');
    waText.textContent = 'Connecting…';
    modalWaBadge.textContent = 'Connecting…';
    modalWaBadge.className = 'mono-badge';
    el('waDisconnectBtn').classList.add('hidden');
  } else {
    waText.textContent = 'Not linked';
    modalWaBadge.textContent = whatsapp.lastError ? `Error: ${whatsapp.lastError.slice(0, 28)}` : 'Disconnected';
    modalWaBadge.className = 'mono-badge';
    el('waDisconnectBtn').classList.add('hidden');
    el('waGenQrBtn').classList.remove('hidden');
    el('waQrArea').classList.add('hidden');
  }

  const emailDot = el('emailDot');
  const emailText = el('emailStatusText');
  const modalEmailBadge = el('modalEmailBadge');

  emailDot.className = 'dot';
  if (email.status === 'connected') {
    emailDot.classList.add('connected');
    emailText.textContent = email.address || 'Connected';
    modalEmailBadge.textContent = `Live (${email.emailCount || 0} synced)`;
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
      if (item.channel === 'email') {
        el('composerInput').value = `Draft an email reply to ${item.email} (Subject: Re: ${item.subject || ''})`;
      } else {
        el('composerInput').value = `Draft a WhatsApp reply to ${item.contact} (${item.jid}) regarding: "${item.lastMessage}"`;
      }
      el('composerInput').focus();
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
          : a.status === 'rejected'
          ? '<span class="mono-badge">Discarded</span>'
          : '<span class="mono-badge">Pending Approval</span>';

      const targetLabel = a.channel === 'email' ? `${a.to || a.contact} (${a.subject || 'No Subject'})` : a.contact || a.jid || '';
      actionHtml = `
        <div class="action-card">
          <div class="action-head">
            <span>Proposed ${escapeHtml((a.channel || 'whatsapp').toUpperCase())} → ${escapeHtml(targetLabel)}</span>
            ${statusBadge}
          </div>
          <div class="action-preview">${escapeHtml(a.text)}</div>
          ${
            a.status === 'pending'
              ? `<div class="action-buttons">
                  <button class="glass-btn accent" data-approve="${msg.id}">Approve &amp; Send Live</button>
                  <button class="glass-btn danger" data-reject="${msg.id}">Discard</button>
                </div>`
              : ''
          }
        </div>
      `;
    }

    card.innerHTML = `
      <div class="msg-role">${msg.role === 'user' ? 'You' : 'Lumus'}</div>
      <div class="msg-body">${escapeHtml(msg.content)}</div>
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
  sendBtn.disabled = true;
  sendBtn.textContent = '…';
  try {
    const data = await api(`/api/threads/${activeThreadId}/messages`, 'POST', { content });
    appState = data.state;
    el('composerInput').value = '';
    render();
  } catch (err) {
    alert(err.message);
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = 'Run ↵';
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

  el('composerInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(el('composerInput').value);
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
      el('modelInput').value = 'gemini-2.0-flash';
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

  el('waGenQrBtn').onclick = async () => {
    const btn = el('waGenQrBtn');
    btn.disabled = true;
    btn.textContent = 'Generating live QR…';
    try {
      const data = await api('/api/whatsapp/qr', 'POST');
      appState = data.state;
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
      btn.textContent = 'Generate Live WhatsApp QR';
    }
  };

  el('waDisconnectBtn').onclick = async () => {
    const data = await api('/api/whatsapp/disconnect', 'POST');
    appState = data.state;
    render();
  };

  el('googleSignInBtn').onclick = () => {
    const hasCfg = appState?.connections?.email?.hasGoogleOAuthConfig;
    if (!hasCfg) {
      el('emailFeedback').textContent = 'Google Sign-In needs your one-time developer key in lumus-app/.env (see .env.example).';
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

  // Periodically refresh live WhatsApp + Email inbox when authenticated
  setInterval(async () => {
    if (!appState) return;
    try {
      const fresh = await api('/api/state');
      appState = fresh;
      renderConnections();
      renderSidebar();
    } catch {
      // ignore
    }
  }, 5000);
}

init();
