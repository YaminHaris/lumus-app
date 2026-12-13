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
  csrfOriginGuard,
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
  listApprovedFolders,
  addApprovedFolder,
  removeApprovedFolder,
  listEmailAccounts,
  getEmailAccount,
  upsertEmailAccount,
  deleteEmailAccount,
  buildPublicState,
} = require('./db');
const { enrichInbox } = require('./triage');
const { generateReply } = require('./llm');
const { startLicenseWatcher, getLicenseState, requireActiveLicense } = require('./license');
const {
  listApprovedFiles,
  readWorkspaceFile,
  writeTextFile,
  createPdfDocument,
  createExcelWorkbook,
  createPptxDeck,
} = require('./workspace_files');
const { pickFolderNative } = require('./folder_picker');
const {
  waitForQR,
  disconnectWhatsApp,
  sendWhatsAppMessage,
  sendWhatsAppFile,
  sendWhatsAppMediaBuffer,
  getWhatsAppStatus,
  restoreSavedSessions,
  hydrateChatMedia,
} = require('./whatsapp');
const { resolveMailConfig, syncEmailsImap, sendEmailSmtp } = require('./email');
const {
  getGoogleAuthUrl,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  syncGmailOAuth,
  sendGmailOAuth,
  fetchGmailContactHistory,
  fetchGmailFullMessage,
  fetchGmailAttachment,
} = require('./google_oauth');

// Ensure master encryption key exists on startup & begin license watcher
getMasterKey();
startLicenseWatcher();

const app = express();
const PORT = process.env.PORT || 4173;
const COOKIE_NAME = 'lumus_session';

// Short-lived CSRF state tokens for Google OAuth callbacks: Map<state, { userId, expiresAt }>
const oauthStates = new Map();

app.set('trust proxy', 1);
app.use(securityHeaders);
app.use(csrfOriginGuard);
app.use((req, res, next) => {
  const limit = req.path.endsWith('/reply') ? '20mb' : '1mb';
  express.json({ limit })(req, res, next);
});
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

function clearSessionCookie(res, req) {
  const isHttps = req && (req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === 'true');
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${isHttps ? '; Secure' : ''}`
  );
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
  return requireActiveLicense(req, res, next);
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
  if (cleanPass.length < 8 || cleanPass.length > 128) {
    return res.status(400).json({ ok: false, error: 'Password must be between 8 and 128 characters.' });
  }
  if (getUserByEmail(cleanEmail)) {
    return res.status(409).json({ ok: false, error: 'An account with this email already exists.' });
  }

  const existingWs = getFirstWorkspace();
  const isFirst = !existingWs;
  if (!isFirst && process.env.ALLOW_OPEN_REGISTRATION !== 'true') {
    return res.status(403).json({
      ok: false,
      error: 'Workspace registration is closed. Ask your workspace Owner to add your account.',
    });
  }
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

app.post('/api/admin/users', requireAuth, (req, res) => {
  if (req.user.role !== 'owner') {
    return res.status(403).json({ ok: false, error: 'Only the workspace Owner can add team members.' });
  }
  const { name, email, password } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  const cleanPass = String(password || '');
  if (!cleanName || cleanName.length < 2 || !cleanEmail.includes('@') || cleanPass.length < 8 || cleanPass.length > 128) {
    return res.status(400).json({ ok: false, error: 'Valid name, email, and 8-128 char password required.' });
  }
  if (getUserByEmail(cleanEmail)) {
    return res.status(409).json({ ok: false, error: 'Account already exists.' });
  }
  const member = createWorkspaceAndUser({
    workspaceName: req.user.workspace_name,
    name: cleanName,
    email: cleanEmail,
    passwordHash: hashPassword(cleanPass),
    role: 'member',
    existingWorkspaceId: req.user.workspace_id,
  });
  res.json({ ok: true, member: { id: member.id, name: member.name, email: member.email, role: member.role } });
});

app.post('/api/auth/login', authRateLimit, (req, res) => {
  const { email, password } = req.body || {};
  const cleanPass = String(password || '');
  if (cleanPass.length > 128) {
    return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
  }
  const user = getUserByEmail(String(email || '').trim().toLowerCase());
  if (!user || !verifyPassword(cleanPass, user.password_hash)) {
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
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

// --- Protected Authenticated Routes ---

app.get('/api/state', requireAuth, (req, res) => {
  res.json(buildSnapshot(req.user));
});

app.get('/api/logs', requireAuth, (req, res) => {
  res.json({ ok: true, logs: getAuditLogs(req.user.id, req.user.role, 60) });
});

app.get('/api/memory', requireAuth, (req, res) => {
  res.json({ ok: true, memory: getMemory(req.user.id) });
});

app.post('/api/memory', requireAuth, (req, res) => {
  const content = String((req.body && req.body.memory) || '');
  saveMemory(req.user.id, content);
  res.json({ ok: true, memory: getMemory(req.user.id) });
});

// --- Approved Local Folders & Admin Document Endpoints ---

app.get('/api/files', requireAuth, (req, res) => {
  res.json({
    ok: true,
    folders: listApprovedFolders(req.user.id),
    files: listApprovedFiles(req.user.id, 40),
  });
});

const APP_ROOT_DIR = path.resolve(path.join(__dirname, '..'));
const APP_DATA_ROOT = path.join(APP_ROOT_DIR, 'data');

function validateApprovedFolderCandidate(userId, rawPath) {
  const resolved = fs.realpathSync(path.resolve(rawPath));
  if (!fs.statSync(resolved).isDirectory()) {
    throw new Error(`Not a valid folder: ${resolved}`);
  }
  if (
    resolved === APP_ROOT_DIR ||
    resolved === APP_DATA_ROOT ||
    resolved.startsWith(APP_DATA_ROOT + path.sep) ||
    resolved === '/etc' ||
    resolved.startsWith('/etc' + path.sep) ||
    resolved === '/'
  ) {
    throw new Error('Access denied: cannot approve protected system or Lumus application directories.');
  }
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_HOST_FOLDERS !== 'true') {
    const safeUser = String(userId).replace(/[^a-zA-Z0-9_-]/g, '');
    const userRoot = path.join(APP_DATA_ROOT, 'user_files', safeUser);
    fs.mkdirSync(userRoot, { recursive: true });
    const realRoot = fs.realpathSync(userRoot);
    if (resolved !== realRoot && !resolved.startsWith(realRoot + path.sep)) {
      throw new Error('In server mode, approved folders must stay inside your assigned workspace directory.');
    }
  }
  return resolved;
}

app.post('/api/folders/browse', requireAuth, async (req, res) => {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_HOST_FOLDERS !== 'true') {
    return res.status(403).json({ ok: false, error: 'Native OS folder picker is only available in Desktop mode.' });
  }
  try {
    const picked = await pickFolderNative();
    if (!picked) {
      return res.json({ ok: true, cancelled: true, state: buildSnapshot(req.user) });
    }
    const safePath = validateApprovedFolderCandidate(req.user.id, picked);
    addApprovedFolder(req.user.id, safePath, path.basename(safePath));
    res.json({ ok: true, cancelled: false, path: safePath, state: buildSnapshot(req.user), files: listApprovedFiles(req.user.id, 40) });
  } catch (err) {
    const code = err.message.startsWith('Access denied') ? 403 : 400;
    res.status(code).json({ ok: false, error: err.message });
  }
});

app.post('/api/folders', requireAuth, (req, res) => {
  const folderPath = String((req.body && req.body.path) || '').trim();
  const label = String((req.body && req.body.label) || '').trim();
  if (!folderPath) return res.status(400).json({ ok: false, error: 'Folder path is required.' });
  try {
    if (!fs.existsSync(path.resolve(folderPath))) {
      return res.status(400).json({ ok: false, error: `Folder does not exist on disk: ${folderPath}` });
    }
    const safePath = validateApprovedFolderCandidate(req.user.id, folderPath);
    addApprovedFolder(req.user.id, safePath, label);
    res.json({ ok: true, state: buildSnapshot(req.user), files: listApprovedFiles(req.user.id, 40) });
  } catch (err) {
    const code = err.message.startsWith('Access denied') || err.message.includes('server mode') ? 403 : 400;
    res.status(code).json({ ok: false, error: err.message });
  }
});

app.delete('/api/folders/:id', requireAuth, (req, res) => {
  removeApprovedFolder(req.user.id, req.params.id);
  res.json({ ok: true, state: buildSnapshot(req.user), files: listApprovedFiles(req.user.id, 40) });
});

app.post('/api/files/read', requireAuth, async (req, res) => {
  try {
    const result = await readWorkspaceFile(req.user.id, req.body?.path);
    res.json({ ok: true, ...result });
  } catch (err) {
    const code = err.message.startsWith('Access denied') ? 403 : 400;
    res.status(code).json({ ok: false, error: err.message });
  }
});

app.post('/api/files/create', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    let result;
    if (body.type === 'pdf') result = await createPdfDocument(req.user.id, body);
    else if (body.type === 'excel') result = await createExcelWorkbook(req.user.id, body);
    else if (body.type === 'pptx') result = await createPptxDeck(req.user.id, body);
    else result = writeTextFile(req.user.id, body);
    res.json({ ok: true, ...result, files: listApprovedFiles(req.user.id, 40) });
  } catch (err) {
    const code = err.message.startsWith('Access denied') ? 403 : 400;
    res.status(code).json({ ok: false, error: err.message });
  }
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
    const body = req.body || {};
    const profileId = body.newProfile
      ? `wa-${Date.now().toString(36)}`
      : (body.profileId || 'default');
    const label = body.label ? String(body.label).trim().slice(0, 40) : null;
    const waStatus = await waitForQR(req.user.id, 15000, profileId, label);
    res.json({
      ok: true,
      profileId: waStatus.id || profileId,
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
  const pid = req.query?.profileId ? String(req.query.profileId) : null;
  res.json({ ok: true, whatsapp: getWhatsAppStatus(req.user.id, pid), state: buildSnapshot(req.user) });
});

app.post('/api/whatsapp/disconnect', requireAuth, async (req, res) => {
  const profileId = req.body?.profileId || 'default';
  await disconnectWhatsApp(req.user.id, profileId);
  res.json({ ok: true, state: buildSnapshot(req.user) });
});

// --- Per-User Multi-Email (Google OAuth + IMAP Fallback) ---

function getGoogleRedirectUri(req) {
  const base = (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  return `${base}/api/email/oauth/google/callback`;
}

app.get('/api/email/oauth/google/start', requireAuth, (req, res) => {
  try {
    const stateToken = generateToken(24);
    oauthStates.set(stateToken, { userId: req.user.id, expiresAt: Date.now() + 10 * 60 * 1000 });
    const url = getGoogleAuthUrl(getGoogleRedirectUri(req), stateToken);
    res.redirect(url);
  } catch (err) {
    res.redirect(`/?email_error=${encodeURIComponent(err.message)}`);
  }
});

app.get('/api/email/oauth/google/callback', requireAuth, async (req, res) => {
  const { code, state: stateToken, error: errParam } = req.query;
  if (errParam || !code || !stateToken) {
    return res.redirect(`/?email_error=${encodeURIComponent(errParam || 'Cancelled')}`);
  }
  const entry = oauthStates.get(String(stateToken));
  oauthStates.delete(String(stateToken));
  if (!entry || entry.expiresAt < Date.now() || entry.userId !== req.user.id) {
    return res.redirect(`/?email_error=${encodeURIComponent('OAuth session mismatch or expired. Please try again.')}`);
  }

  try {
    const userId = req.user.id;
    const tokens = await exchangeCodeForTokens(String(code), getGoogleRedirectUri(req));
    const emailAddr = await fetchGoogleUserEmail(tokens.accessToken);
    const existingAcct = listEmailAccounts(userId).find((a) => a.address.toLowerCase() === emailAddr.toLowerCase());

    const mergedTokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken || existingAcct?.googleOAuth?.refreshToken || '',
      expiryMs: tokens.expiryMs,
    };

    const acct = upsertEmailAccount(userId, {
      label: emailAddr,
      authMode: 'google_oauth',
      provider: 'gmail',
      address: emailAddr,
      googleOAuth: mergedTokens,
      lastSync: new Date().toISOString(),
    });
    const fetched = await syncGmailOAuth(userId, mergedTokens, 15, acct.id);
    upsertEmailAccount(userId, { ...acct, lastSync: new Date().toISOString(), emailCount: fetched.length });

    // Keep legacy user_settings synced with primary account
    const current = getUserSettings(userId).email;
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
    provider: body.provider || 'zoho',
    address: body.address,
    password: body.password,
    imapHost: body.imapHost,
    imapPort: body.imapPort,
    smtpHost: body.smtpHost,
    smtpPort: body.smtpPort,
  });

  try {
    const acct = upsertEmailAccount(req.user.id, {
      ...nextCfg,
      label: body.label || nextCfg.address,
      authMode: 'imap',
      lastSync: new Date().toISOString(),
    });
    const fetched = await syncEmailsImap(req.user.id, nextCfg, 15, acct.id);
    upsertEmailAccount(req.user.id, { ...acct, lastSync: new Date().toISOString(), emailCount: fetched.length });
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
  const targetId = req.body?.accountId || null;
  const accounts = targetId ? [getEmailAccount(req.user.id, targetId)].filter(Boolean) : listEmailAccounts(req.user.id);
  if (accounts.length === 0) {
    return res.status(400).json({ ok: false, error: 'No email accounts connected.' });
  }
  try {
    let totalSynced = 0;
    for (const acct of accounts) {
      const fetched =
        acct.authMode === 'google_oauth'
          ? await syncGmailOAuth(req.user.id, acct.googleOAuth, 15, acct.id)
          : await syncEmailsImap(req.user.id, acct, 15, acct.id);
      upsertEmailAccount(req.user.id, { ...acct, lastSync: new Date().toISOString(), emailCount: fetched.length });
      totalSynced += fetched.length;
    }
    res.json({ ok: true, synced: totalSynced, state: buildSnapshot(req.user) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message, state: buildSnapshot(req.user) });
  }
});

app.post('/api/email/disconnect', requireAuth, (req, res) => {
  const accountId = req.body?.accountId || null;
  deleteEmailAccount(req.user.id, accountId);
  const remaining = listEmailAccounts(req.user.id);
  if (remaining.length === 0) {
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
  }
  logAudit(req.user.id, 'email', accountId ? `Disconnected email account ${accountId}` : 'Disconnected all email accounts');
  res.json({ ok: true, state: buildSnapshot(req.user) });
});

// --- Inbox Inspector (Full WhatsApp & Gmail History + Full Email Reader) ---

app.get('/api/inbox/:id/history', requireAuth, async (req, res) => {
  const itemId = decodeURIComponent(req.params.id);
  const items = getInboxItems(req.user.id, 100);
  const item = items.find((i) => i.id === itemId);
  if (!item) return res.status(404).json({ ok: false, error: 'Inbox item not found' });

  if (item.channel === 'whatsapp') {
    // On-demand download of older images, videos, PDFs & voice notes in this chat (max 4s wait so UI stays snappy)
    try {
      await Promise.race([
        hydrateChatMedia(req.user.id, item.jid, item.accountId || 'default', 15),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    } catch {
      // ignore
    }
    const freshItem = getInboxItems(req.user.id, 150).find((i) => i.id === itemId) || item;
    const safeUser = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
    const mediaDir = path.join(__dirname, '..', 'data', 'media', safeUser);
    const hydratedMsgs = (freshItem.messages || []).map((m) => {
      if (m.mediaFile) return m;
      const safeId = String(m.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!safeId) return m;
      for (const [ext, mType] of [
        ['.pdf', 'pdf'],
        ['.jpg', 'image'],
        ['.png', 'image'],
        ['.mp4', 'video'],
        ['.ogg', 'voice'],
      ]) {
        const candidate = `${safeId}${ext}`;
        if (fs.existsSync(path.join(mediaDir, candidate))) {
          return { ...m, mediaFile: candidate, mediaType: mType, fileName: m.fileName || candidate };
        }
      }
      return m;
    });
    return res.json({
      ok: true,
      channel: 'whatsapp',
      item,
      messages: hydratedMsgs,
    });
  }

  // Email channel
  const em = getUserSettings(req.user.id).email;
  try {
    if (em.authMode === 'google_oauth' && em.status === 'connected') {
      const emails = await fetchGmailContactHistory(req.user.id, em.googleOAuth, item.email, 15);
      return res.json({ ok: true, channel: 'email', item, emails });
    }
    // IMAP fallback: return cached emails matching this sender
    const matching = items
      .filter((i) => i.channel === 'email' && i.email === item.email)
      .map((i) => ({
        id: i.id.replace(/^em-/, ''),
        subject: i.subject,
        from: `${i.contact} <${i.email}>`,
        to: em.address,
        date: i.timestamp,
        snippet: i.summary,
        body: i.lastMessage,
        unread: i.unread,
      }));
    return res.json({ ok: true, channel: 'email', item, emails: matching });
  } catch (err) {
    return res.status(502).json({ ok: false, error: err.message });
  }
});

app.get('/api/email/message/:msgId', requireAuth, async (req, res) => {
  const em = getUserSettings(req.user.id).email;
  if (em.authMode !== 'google_oauth' || em.status !== 'connected') {
    return res.status(400).json({ ok: false, error: 'Full email reader requires Sign in with Google.' });
  }
  try {
    const full = await fetchGmailFullMessage(req.user.id, em.googleOAuth, req.params.msgId);
    res.json({ ok: true, message: full });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

const SAFE_INLINE_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'audio/ogg', 'video/mp4']);

app.get('/api/email/message/:msgId/attachment/:attId', requireAuth, async (req, res) => {
  const em = getUserSettings(req.user.id).email;
  if (em.authMode !== 'google_oauth' || em.status !== 'connected') {
    return res.status(400).send('Gmail not connected');
  }
  try {
    const buf = await fetchGmailAttachment(em.googleOAuth, req.params.msgId, req.params.attId);
    const requestedMime = String(req.query.mime || '').split(';')[0].trim().toLowerCase();
    const isSafeInline = SAFE_INLINE_MIMES.has(requestedMime);
    const filename = path.basename(String(req.query.name || 'attachment')).replace(/["\\;\r\n]/g, '');
    res.setHeader('Content-Type', isSafeInline ? requestedMime : 'application/octet-stream');
    res.setHeader('Content-Disposition', `${isSafeInline ? 'inline' : 'attachment'}; filename="${filename}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(buf);
  } catch (err) {
    res.status(502).send(err.message);
  }
});

// Serve per-user downloaded WhatsApp media (images, PDFs, voice notes) securely
app.get('/api/media/:file', requireAuth, (req, res) => {
  const safeUser = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
  const safeFile = path.basename(String(req.params.file || '')).replace(/["\\;\r\n]/g, '');
  const fullPath = path.join(__dirname, '..', 'data', 'media', safeUser, safeFile);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).send('Media file not found');
  }
  const ext = path.extname(safeFile).toLowerCase();
  const mime =
    ext === '.pdf'
      ? 'application/pdf'
      : ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.png'
      ? 'image/png'
      : ext === '.ogg'
      ? 'audio/ogg'
      : ext === '.mp4'
      ? 'video/mp4'
      : 'application/octet-stream';
  const isSafeInline = SAFE_INLINE_MIMES.has(mime);
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `${isSafeInline ? 'inline' : 'attachment'}; filename="${safeFile}"`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.sendFile(fullPath);
});

// Direct manual reply from Thread View (WhatsApp or Gmail, with optional file attachment)
app.post('/api/inbox/:id/reply', requireAuth, async (req, res) => {
  const itemId = decodeURIComponent(req.params.id);
  const items = getInboxItems(req.user.id, 100);
  const item = items.find((i) => i.id === itemId);
  if (!item) return res.status(404).json({ ok: false, error: 'Conversation not found' });

  const { text = '', subject = '', attachment = null } = req.body || {};
  const cleanText = String(text || '').trim();
  const hasAtt = Boolean(attachment && attachment.base64 && attachment.name);
  if (!cleanText && !hasAtt) {
    return res.status(400).json({ ok: false, error: 'Enter a message or attach a file.' });
  }

  const attBuf = hasAtt ? Buffer.from(String(attachment.base64), 'base64') : null;

  try {
    if (item.channel === 'whatsapp') {
      const target = item.jid || item.contact;
      const profId = item.accountId || null;
      if (attBuf) {
        await sendWhatsAppMediaBuffer(req.user.id, target, {
          buffer: attBuf,
          fileName: path.basename(String(attachment.name)),
          mimeType: String(attachment.mimeType || 'application/octet-stream'),
          caption: cleanText,
        }, profId);
      } else {
        await sendWhatsAppMessage(req.user.id, target, cleanText, profId);
      }
      return res.json({ ok: true, state: buildSnapshot(req.user) });
    }

    // Email channel (route through the specific email account that received this item)
    const em = getEmailAccount(req.user.id, item.accountId) || getUserSettings(req.user.id).email;
    const mailPayload = {
      to: item.email,
      subject: String(subject || `Re: ${item.subject || ''}`).trim() || 'Follow-up',
      text: cleanText,
      attachmentBuffer: attBuf,
      attachmentName: hasAtt ? path.basename(String(attachment.name)) : null,
      attachmentMime: hasAtt ? String(attachment.mimeType || 'application/octet-stream') : null,
    };
    if (em.authMode === 'google_oauth') {
      await sendGmailOAuth(req.user.id, em.googleOAuth, mailPayload);
    } else {
      await sendEmailSmtp(req.user.id, em, mailPayload);
    }
    return res.json({ ok: true, state: buildSnapshot(req.user) });
  } catch (err) {
    logAudit(req.user.id, 'action', `Direct reply failed: ${err.message}`, 'ERROR');
    return res.status(400).json({ ok: false, error: err.message });
  }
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
    if (action.type === 'create_pdf') {
      const r = await createPdfDocument(req.user.id, action);
      action.createdPath = r.path;
      action.status = 'executed';
    } else if (action.type === 'create_excel') {
      const r = await createExcelWorkbook(req.user.id, action);
      action.createdPath = r.path;
      action.status = 'executed';
    } else if (action.type === 'create_pptx') {
      const r = await createPptxDeck(req.user.id, action);
      action.createdPath = r.path;
      action.status = 'executed';
    } else if (action.type === 'write_file') {
      const r = writeTextFile(req.user.id, action);
      action.createdPath = r.path;
      action.status = 'executed';
    } else if (action.type === 'batch_send' && Array.isArray(action.recipients)) {
      const em = getUserSettings(req.user.id).email;
      const waRecipients = action.recipients.filter((r) => r.channel !== 'email');
      const MAX_WA_BATCH = Math.max(1, Number(process.env.WA_MAX_BATCH_RECIPIENTS || 10));
      if (waRecipients.length > MAX_WA_BATCH) {
        return res.status(400).json({
          error: `WhatsApp anti-ban guard: max ${MAX_WA_BATCH} WhatsApp recipients per approval (got ${waRecipients.length}). Split into smaller follow-up batches.`,
        });
      }
      for (const rec of action.recipients) {
        const att = rec.attachmentPath || action.attachmentPath || null;
        if (rec.channel === 'email') {
          const mailPayload = { to: rec.to || rec.contact, subject: rec.subject || 'Follow-up', text: rec.text, attachmentPath: att };
          if (em.authMode === 'google_oauth') await sendGmailOAuth(req.user.id, em.googleOAuth, mailPayload);
          else await sendEmailSmtp(req.user.id, em, mailPayload);
        } else {
          const target = rec.jid || rec.contact;
          if (att) await sendWhatsAppFile(req.user.id, target, att, rec.text);
          else await sendWhatsAppMessage(req.user.id, target, rec.text);
        }
      }
      action.status = 'sent';
    } else if (action.channel === 'email') {
      const em = getUserSettings(req.user.id).email;
      const mailPayload = {
        to: action.to || action.contact,
        subject: action.subject || 'Follow-up',
        text: action.text,
        attachmentPath: action.attachmentPath || null,
      };
      if (em.authMode === 'google_oauth') {
        await sendGmailOAuth(req.user.id, em.googleOAuth, mailPayload);
      } else {
        await sendEmailSmtp(req.user.id, em, mailPayload);
      }
      action.status = 'sent';
    } else {
      const target = action.jid || action.contact;
      if (action.attachmentPath) {
        const result = await sendWhatsAppFile(req.user.id, target, action.attachmentPath, action.text);
        action.jid = result.jid;
      } else {
        const result = await sendWhatsAppMessage(req.user.id, target, action.text);
        action.jid = result.jid;
      }
      action.status = 'sent';
    }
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
