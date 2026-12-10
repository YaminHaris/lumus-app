const fs = require('fs');
const path = require('path');
const express = require('express');

// Load .env before importing modules that read process.env
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const {
  getMasterKey,
  hashPassword,
  verifyPassword,
  generateToken,
  parseCookies,
  securityHeaders,
  authRateLimit,
} = require('./security');
const {
  db,
  logAudit,
  getAuditLogs,
  countUsers,
  createWorkspaceAndUser,
  getUserByEmail,
  getUserById,
  getFirstWorkspace,
  updateWorkspaceName,
  createSession,
  getSessionUser,
  deleteSession,
  getUserSettings,
  saveUserLlmSettings,
  saveUserEmailSettings,
  getMemory,
  saveMemory,
  listThreads,
  createThread,
  getThread,
  addMessage,
  updateThreadTitle,
  getMessage,
  updateMessageAction,
  clearInboxChannel,
  getInboxItems,
  buildPublicState,
} = require('./db');
const { enrichInbox } = require('./triage');
const { generateReply } = require('./llm');
const {
  waitForQR,
  disconnectWhatsApp,
  sendWhatsAppMessage,
  getWhatsAppStatus,
  restoreSavedSessions,
} = require('./whatsapp');
const { resolveMailConfig, syncEmailsImap, sendEmailSmtp } = require('./email');
const {
  getGoogleAuthUrl,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  syncGmailOAuth,
  sendGmailOAuth,
} = require('./google_oauth');

// Ensure master encryption key exists on startup
getMasterKey();

const app = express();
const PORT = process.env.PORT || 4173;
const COOKIE_NAME = 'lumus_session';

// Short-lived CSRF state tokens for Google OAuth callbacks: Map<state, { userId, expiresAt }>
const oauthStates = new Map();

app.set('trust proxy', 1);
app.use(securityHeaders);
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'web')));

function setSessionCookie(res, token, req) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === 'true';
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${7 * 24 * 60 * 60}`,
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

function getAuthenticatedUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  const user = getSessionUser(token);
  if (user) user._sessionToken = token;
  return user;
}

function requireAuth(req, res, next) {
  const user = getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ ok: false, error: 'Authentication required' });
  }
  req.user = user;
  next();
}

function buildSnapshot(user) {
  const freshUser = getUserById(user.id) || user;
  const settings = getUserSettings(user.id);
  const waStatus = getWhatsAppStatus(user.id);
  const rawInbox = getInboxItems(user.id, 50);
  const enrichedInbox = enrichInbox(rawInbox);
  const threads = listThreads(user.id);
  return buildPublicState(freshUser, settings, waStatus, enrichedInbox, threads);
}

// --- Public Health & Auth Routes ---

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'lumus-app',
    version: '1.0.0',
    node: process.version,
    encryptedAtRest: true,
    time: new Date().toISOString(),
  });
});

app.get('/api/auth/status', (req, res) => {
  const user = getAuthenticatedUser(req);
  res.json({
    ok: true,
    authenticated: Boolean(user),
    hasAnyUser: countUsers() > 0,
    user: user ? { id: user.id, name: user.name, email: user.email, role: user.role, workspace: user.workspace_name } : null,
  });
});

app.post('/api/auth/register', authRateLimit, (req, res) => {
  const { name, email, password, workspaceName } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  const cleanPass = String(password || '');

  if (!cleanName || cleanName.length < 2) {
    return res.status(400).json({ ok: false, error: 'Name must be at least 2 characters.' });
  }
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return res.status(400).json({ ok: false, error: 'Valid email address is required.' });
  }
  if (cleanPass.length < 8) {
    return res.status(400).json({ ok: false, error: 'Password must be at least 8 characters.' });
  }
  if (getUserByEmail(cleanEmail)) {
    return res.status(409).json({ ok: false, error: 'An account with this email already exists.' });
  }

  const existingWs = getFirstWorkspace();
  const isFirst = !existingWs;
  const user = createWorkspaceAndUser({
    workspaceName: String(workspaceName || '').trim() || 'Lumus Company Workspace',
    name: cleanName,
    email: cleanEmail,
    passwordHash: hashPassword(cleanPass),
    role: isFirst ? 'owner' : 'member',
    existingWorkspaceId: isFirst ? null : existingWs.id,
  });

  const token = generateToken(32);
  createSession(user.id, token);
  setSessionCookie(res, token, req);
  res.json({ ok: true, state: buildSnapshot(user) });
});

app.post('/api/auth/login', authRateLimit, (req, res) => {
  const { email, password } = req.body || {};
  const user = getUserByEmail(String(email || '').trim().toLowerCase());
  if (!user || !verifyPassword(String(password || ''), user.password_hash)) {
    return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
  }

  const token = generateToken(32);
  createSession(user.id, token);
  setSessionCookie(res, token, req);
  logAudit(user.id, 'auth', `Logged in (${user.email})`);
  res.json({ ok: true, state: buildSnapshot(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const user = getAuthenticatedUser(req);
  if (user?._sessionToken) {
    deleteSession(user._sessionToken);
    logAudit(user.id, 'auth', 'Logged out');
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

// --- Protected Authenticated Routes ---

app.get('/api/state', requireAuth, (req, res) => {
  res.json(buildSnapshot(req.user));
});

app.get('/api/logs', requireAuth, (req, res) => {
  res.json({ ok: true, logs: getAuditLogs(req.user.id, 60) });
});

app.get('/api/memory', requireAuth, (req, res) => {
  res.json({ ok: true, memory: getMemory(req.user.id) });
});

app.post('/api/memory', requireAuth, (req, res) => {
  const content = String((req.body && req.body.memory) || '');
  saveMemory(req.user.id, content);
  res.json({ ok: true, memory: getMemory(req.user.id) });
});

app.post('/api/settings/llm', requireAuth, (req, res) => {
  const { provider, model, baseUrl, apiKey, workspaceName } = req.body || {};
  if (workspaceName && typeof workspaceName === 'string' && workspaceName.trim() && req.user.role === 'owner') {
    updateWorkspaceName(req.user.workspace_id, workspaceName.trim());
  }
  saveUserLlmSettings(req.user.id, { provider, model, baseUrl, apiKey });
  logAudit(req.user.id, 'settings', `LLM backend updated (${provider || 'unchanged'}/${model || 'unchanged'})`);
  res.json({ ok: true, state: buildSnapshot(req.user) });
});

// --- Per-User WhatsApp Routes ---

app.post('/api/whatsapp/qr', requireAuth, async (req, res) => {
  try {
    const waStatus = await waitForQR(req.user.id, 15000);
    res.json({
      ok: true,
      qrDataUrl: waStatus.qrDataUrl,
      status: waStatus.status,
      error: waStatus.lastError,
      state: buildSnapshot(req.user),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/whatsapp/status', requireAuth, (req, res) => {
  res.json({ ok: true, whatsapp: getWhatsAppStatus(req.user.id), state: buildSnapshot(req.user) });
});

app.post('/api/whatsapp/disconnect', requireAuth, async (req, res) => {
  await disconnectWhatsApp(req.user.id);
  res.json({ ok: true, state: buildSnapshot(req.user) });
});

// --- Per-User Email (Google OAuth + IMAP Fallback) ---

app.get('/api/email/oauth/google/start', requireAuth, (req, res) => {
  try {
    const stateToken = generateToken(24);
    oauthStates.set(stateToken, { userId: req.user.id, expiresAt: Date.now() + 10 * 60 * 1000 });
    const redirectUri = `${req.protocol}://${req.get('host')}/api/email/oauth/google/callback`;
    const url = getGoogleAuthUrl(redirectUri, stateToken);
    res.redirect(url);
  } catch (err) {
    res.redirect(`/?email_error=${encodeURIComponent(err.message)}`);
  }
});

app.get('/api/email/oauth/google/callback', async (req, res) => {
  const { code, state: stateToken, error: errParam } = req.query;
  if (errParam || !code || !stateToken) {
    return res.redirect(`/?email_error=${encodeURIComponent(errParam || 'Cancelled')}`);
  }
  const entry = oauthStates.get(String(stateToken));
  oauthStates.delete(String(stateToken));
  if (!entry || entry.expiresAt < Date.now()) {
    return res.redirect(`/?email_error=${encodeURIComponent('OAuth session expired. Please try again.')}`);
  }

  try {
    const userId = entry.userId;
    const redirectUri = `${req.protocol}://${req.get('host')}/api/email/oauth/google/callback`;
    const tokens = await exchangeCodeForTokens(String(code), redirectUri);
    const emailAddr = await fetchGoogleUserEmail(tokens.accessToken);
    const current = getUserSettings(userId).email;

    const mergedTokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken || current.googleOAuth.refreshToken || '',
      expiryMs: tokens.expiryMs,
    };

    const fetched = await syncGmailOAuth(userId, mergedTokens, 15);
    saveUserEmailSettings(userId, {
      ...current,
      status: 'connected',
      authMode: 'google_oauth',
      provider: 'gmail',
      address: emailAddr,
      googleOAuth: mergedTokens,
      lastSync: new Date().toISOString(),
      emailCount: fetched.length,
    });
    logAudit(userId, 'email', `Connected ${emailAddr} via Sign in with Google`);
    res.redirect('/?email_connected=1');
  } catch (err) {
    logAudit(entry.userId, 'email', `Google OAuth callback error: ${err.message}`, 'ERROR');
    res.redirect(`/?email_error=${encodeURIComponent(err.message)}`);
  }
});

app.post('/api/email/connect', requireAuth, async (req, res) => {
  const current = getUserSettings(req.user.id).email;
  const body = req.body || {};
  const nextCfg = resolveMailConfig({
    provider: body.provider || current.provider || 'zoho',
    address: body.address || current.address,
    password: body.password || current.password,
    imapHost: body.imapHost,
    imapPort: body.imapPort,
    smtpHost: body.smtpHost,
    smtpPort: body.smtpPort,
  });

  try {
    const fetched = await syncEmailsImap(req.user.id, nextCfg, 15);
    saveUserEmailSettings(req.user.id, {
      ...current,
      ...nextCfg,
      status: 'connected',
      authMode: 'imap',
      lastSync: new Date().toISOString(),
      emailCount: fetched.length,
    });
    res.json({ ok: true, synced: fetched.length, state: buildSnapshot(req.user) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message, state: buildSnapshot(req.user) });
  }
});

app.post('/api/email/sync', requireAuth, async (req, res) => {
  const em = getUserSettings(req.user.id).email;
  if (em.status !== 'connected') {
    return res.status(400).json({ ok: false, error: 'Email is not connected.' });
  }
  try {
    const fetched =
      em.authMode === 'google_oauth'
        ? await syncGmailOAuth(req.user.id, em.googleOAuth, 15)
        : await syncEmailsImap(req.user.id, em, 15);
    saveUserEmailSettings(req.user.id, {
      ...em,
      lastSync: new Date().toISOString(),
      emailCount: fetched.length,
    });
    res.json({ ok: true, synced: fetched.length, state: buildSnapshot(req.user) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message, state: buildSnapshot(req.user) });
  }
});

app.post('/api/email/disconnect', requireAuth, (req, res) => {
  saveUserEmailSettings(req.user.id, {
    status: 'disconnected',
    authMode: 'none',
    provider: 'gmail',
    address: '',
    password: '',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    googleOAuth: { accessToken: '', refreshToken: '', expiryMs: 0 },
    lastSync: null,
    emailCount: 0,
  });
  clearInboxChannel(req.user.id, 'email');
  logAudit(req.user.id, 'email', 'Disconnected email account');
  res.json({ ok: true, state: buildSnapshot(req.user) });
});

// --- Threads, Messages & Human-in-the-Loop Actions ---

app.post('/api/threads', requireAuth, (req, res) => {
  const title = (req.body && req.body.title) || 'New Ops Thread';
  const thread = createThread(req.user.id, title);
  res.json({ ok: true, thread, state: buildSnapshot(req.user) });
});

app.post('/api/threads/:id/messages', requireAuth, async (req, res) => {
  const thread = getThread(req.user.id, req.params.id);
  if (!thread) return res.status(404).json({ ok: false, error: 'Thread not found' });

  const content = (req.body && req.body.content ? String(req.body.content) : '').trim();
  if (!content) return res.status(400).json({ ok: false, error: 'Empty message' });

  addMessage(req.user.id, thread.id, { role: 'user', content });
  if (thread.title === 'New Ops Thread') {
    updateThreadTitle(req.user.id, thread.id, content.slice(0, 42) + (content.length > 42 ? '…' : ''));
  }

  try {
    const freshThread = getThread(req.user.id, thread.id);
    const settings = getUserSettings(req.user.id);
    const waStatus = getWhatsAppStatus(req.user.id);
    const enrichedInbox = enrichInbox(getInboxItems(req.user.id, 50));

    const { cleanText, proposedAction } = await generateReply(
      req.user,
      settings,
      waStatus,
      enrichedInbox,
      freshThread.messages
    );
    addMessage(req.user.id, thread.id, { role: 'assistant', content: cleanText, proposedAction });
    res.json({ ok: true, state: buildSnapshot(req.user) });
  } catch (err) {
    logAudit(req.user.id, 'llm', `Error: ${err.message}`, 'ERROR');
    addMessage(req.user.id, thread.id, { role: 'assistant', content: `LLM Error: ${err.message}` });
    res.status(502).json({ ok: false, error: err.message, state: buildSnapshot(req.user) });
  }
});

app.post('/api/actions/approve', requireAuth, async (req, res) => {
  const { threadId, messageId, decision } = req.body || {};
  const msg = getMessage(req.user.id, threadId, messageId);
  if (!msg || !msg.proposedAction) {
    return res.status(404).json({ ok: false, error: 'Action not found' });
  }

  const action = { ...msg.proposedAction };
  if (decision === 'reject') {
    action.status = 'rejected';
    action.resolvedAt = new Date().toISOString();
    updateMessageAction(req.user.id, threadId, messageId, action);
    logAudit(req.user.id, 'action', `Discarded proposed ${action.channel} reply`);
    return res.json({ ok: true, state: buildSnapshot(req.user) });
  }

  try {
    if (action.channel === 'email') {
      const em = getUserSettings(req.user.id).email;
      const mailPayload = {
        to: action.to || action.contact,
        subject: action.subject || 'Follow-up',
        text: action.text,
      };
      if (em.authMode === 'google_oauth') {
        await sendGmailOAuth(req.user.id, em.googleOAuth, mailPayload);
      } else {
        await sendEmailSmtp(req.user.id, em, mailPayload);
      }
    } else {
      const target = action.jid || action.contact;
      const result = await sendWhatsAppMessage(req.user.id, target, action.text);
      action.jid = result.jid;
    }
    action.status = 'sent';
    action.resolvedAt = new Date().toISOString();
    updateMessageAction(req.user.id, threadId, messageId, action);
    res.json({ ok: true, state: buildSnapshot(req.user) });
  } catch (err) {
    logAudit(req.user.id, 'action', `Send failed: ${err.message}`, 'ERROR');
    res.status(400).json({ ok: false, error: err.message, state: buildSnapshot(req.user) });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  logAudit(null, 'system', `Lumus v1.0 started on port ${PORT} (Node ${process.version}, SQLite WAL + AES-256-GCM)`);
  console.log(`Lumus v1.0 running at http://localhost:${PORT} (Node ${process.version})`);

  const allUserIds = db.prepare('SELECT id FROM users').all().map((r) => r.id);
  restoreSavedSessions(allUserIds);
});
