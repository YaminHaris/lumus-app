const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { encryptSecret, decryptSecret, maskSecret, hashSessionToken } = require('./security');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'lumus.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    llm_provider TEXT NOT NULL DEFAULT 'agy',
    llm_model TEXT NOT NULL DEFAULT 'Gemini 4 Hydrogen (Low)',
    llm_base_url TEXT NOT NULL DEFAULT 'local-agy-cli',
    llm_api_key_enc TEXT NOT NULL DEFAULT '',
    email_status TEXT NOT NULL DEFAULT 'disconnected',
    email_auth_mode TEXT NOT NULL DEFAULT 'none',
    email_provider TEXT NOT NULL DEFAULT 'gmail',
    email_address TEXT NOT NULL DEFAULT '',
    email_password_enc TEXT NOT NULL DEFAULT '',
    email_imap_host TEXT NOT NULL DEFAULT 'imap.gmail.com',
    email_imap_port INTEGER NOT NULL DEFAULT 993,
    email_smtp_host TEXT NOT NULL DEFAULT 'smtp.gmail.com',
    email_smtp_port INTEGER NOT NULL DEFAULT 465,
    email_oauth_access_enc TEXT NOT NULL DEFAULT '',
    email_oauth_refresh_enc TEXT NOT NULL DEFAULT '',
    email_oauth_expiry_ms INTEGER NOT NULL DEFAULT 0,
    email_last_sync TEXT,
    email_count INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    proposed_action_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS inbox_items (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    channel TEXT NOT NULL,
    contact TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    jid TEXT NOT NULL DEFAULT '',
    unread INTEGER NOT NULL DEFAULT 0,
    timestamp_label TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    last_message TEXT NOT NULL DEFAULT '',
    media_type TEXT NOT NULL DEFAULT '',
    media_text TEXT NOT NULL DEFAULT '',
    messages_json TEXT NOT NULL DEFAULT '[]',
    updated_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS memories (
    user_id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    level TEXT NOT NULL DEFAULT 'INFO',
    category TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS approved_folders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    folder_path TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, folder_path),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS email_accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    auth_mode TEXT NOT NULL DEFAULT 'imap',
    provider TEXT NOT NULL DEFAULT 'gmail',
    address TEXT NOT NULL,
    password_enc TEXT NOT NULL DEFAULT '',
    imap_host TEXT NOT NULL DEFAULT 'imap.gmail.com',
    imap_port INTEGER NOT NULL DEFAULT 993,
    smtp_host TEXT NOT NULL DEFAULT 'smtp.gmail.com',
    smtp_port INTEGER NOT NULL DEFAULT 465,
    oauth_access_enc TEXT NOT NULL DEFAULT '',
    oauth_refresh_enc TEXT NOT NULL DEFAULT '',
    oauth_expiry_ms INTEGER NOT NULL DEFAULT 0,
    last_sync TEXT,
    email_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, address),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS whatsapp_profiles (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT 'Primary WhatsApp',
    phone TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_inbox_user_updated ON inbox_items(user_id, updated_ms DESC);
  CREATE INDEX IF NOT EXISTS idx_threads_user_updated ON threads(user_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id, id DESC);
`);

// Safe column migration for multi-account inbox tagging
try {
  db.exec("ALTER TABLE inbox_items ADD COLUMN account_id TEXT NOT NULL DEFAULT ''");
} catch {
  // column already exists
}

// Auto-clean legacy empty 'Synced chat' stubs from earlier builds on startup
try {
  db.exec("DELETE FROM inbox_items WHERE channel = 'whatsapp' AND last_message = 'Synced chat' AND (messages_json = '[]' OR messages_json = '')");
} catch {
  // ignore
}

const DEFAULT_MEMORY = `# Lumus Workspace Memory

## Company & Operations Rules
- Add key buyers, shipping lines, payment terms, tone preferences, and follow-up policies here.

## Learned Notes
`;

function logAudit(userId, category, message, level = 'INFO') {
  try {
    db.prepare(
      'INSERT INTO audit_logs (user_id, level, category, message, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(userId || null, level, category, String(message), new Date().toISOString());
  } catch {
    // ignore log failures
  }
}

function getAuditLogs(userId, role = 'member', limit = 60) {
  if (role === 'owner') {
    return db
      .prepare(
        'SELECT id, level, category, message, created_at AS time FROM audit_logs WHERE user_id = ? OR user_id IS NULL ORDER BY id DESC LIMIT ?'
      )
      .all(userId, limit);
  }
  return db
    .prepare(
      'SELECT id, level, category, message, created_at AS time FROM audit_logs WHERE user_id = ? ORDER BY id DESC LIMIT ?'
    )
    .all(userId, limit);
}

function countUsers() {
  return db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
}

function createWorkspaceAndUser({ workspaceName, name, email, passwordHash, role = 'owner', existingWorkspaceId = null }) {
  const now = new Date().toISOString();
  const wsId = existingWorkspaceId || `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const userId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (!existingWorkspaceId) {
    db.prepare('INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(
      wsId,
      workspaceName || 'Lumus Workspace',
      now
    );
  }

  db.prepare(
    'INSERT INTO users (id, workspace_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, wsId, email.toLowerCase().trim(), name.trim(), role, passwordHash, now);

  const defaultProvider = process.env.DEFAULT_LLM_PROVIDER || 'gemini';
  const defaultModel = process.env.DEFAULT_LLM_MODEL || (defaultProvider === 'agy' ? 'Gemini 4 Hydrogen (Low)' : 'gemini-2.5-flash');
  const defaultBaseUrl = defaultProvider === 'agy' ? 'local-agy-cli' : 'https://generativelanguage.googleapis.com';
  const defaultKey = process.env.DEFAULT_LLM_API_KEY || (defaultProvider === 'agy' ? 'agy' : '');

  db.prepare(
    'INSERT INTO user_settings (user_id, llm_provider, llm_model, llm_base_url, llm_api_key_enc) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, defaultProvider, defaultModel, defaultBaseUrl, encryptSecret(defaultKey));

  db.prepare('INSERT INTO memories (user_id, content, updated_at) VALUES (?, ?, ?)').run(userId, DEFAULT_MEMORY, now);

  const threadId = `t-${Date.now()}`;
  db.prepare('INSERT INTO threads (id, user_id, title, updated_at) VALUES (?, ?, ?, ?)').run(
    threadId,
    userId,
    'Live Ops Copilot',
    now
  );
  db.prepare(
    'INSERT INTO messages (id, thread_id, user_id, role, content, proposed_action_json, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)'
  ).run(
    `m-${Date.now()}`,
    threadId,
    userId,
    'assistant',
    'Encrypted workspace ready.\n\n1. Open **Setup & API** to link **WhatsApp (QR)** and **Sign in with Google (Gmail)**.\n2. Incoming voice notes, PDFs (invoices / Bills of Lading), and images are automatically extracted into your isolated inbox.\n3. Nothing is ever sent without clicking **Approve & Send Live**.',
    now
  );

  logAudit(userId, 'auth', `Account created (${email}, role: ${role})`);
  return getUserById(userId);
}

function getUserByEmail(email) {
  return db
    .prepare(
      `SELECT u.*, w.name AS workspace_name
       FROM users u JOIN workspaces w ON u.workspace_id = w.id
       WHERE u.email = ?`
    )
    .get(String(email || '').toLowerCase().trim());
}

function getUserById(userId) {
  return db
    .prepare(
      `SELECT u.*, w.name AS workspace_name
       FROM users u JOIN workspaces w ON u.workspace_id = w.id
       WHERE u.id = ?`
    )
    .get(userId);
}

function getFirstWorkspace() {
  return db.prepare('SELECT * FROM workspaces ORDER BY created_at ASC LIMIT 1').get();
}

function updateWorkspaceName(workspaceId, name) {
  db.prepare('UPDATE workspaces SET name = ? WHERE id = ?').run(name.trim(), workspaceId);
}

function createSession(userId, token, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  const now = new Date().toISOString();
  const expiresAt = Date.now() + ttlMs;
  const hashed = hashSessionToken(token);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    hashed,
    userId,
    expiresAt,
    now
  );
}

function getSessionUser(token) {
  if (!token) return null;
  const hashed = hashSessionToken(token);
  const row = db
    .prepare(
      `SELECT s.expires_at, u.*, w.name AS workspace_name
       FROM sessions s
       JOIN users u ON s.user_id = u.id
       JOIN workspaces w ON u.workspace_id = w.id
       WHERE s.token = ?`
    )
    .get(hashed);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(hashed);
    return null;
  }
  return row;
}

function deleteSession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(hashSessionToken(token));
}

function getUserSettings(userId) {
  const row = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
  if (!row) return null;
  return {
    llm: {
      provider: row.llm_provider,
      model: row.llm_model,
      baseUrl: row.llm_base_url,
      apiKey: decryptSecret(row.llm_api_key_enc),
    },
    email: {
      status: row.email_status,
      authMode: row.email_auth_mode,
      provider: row.email_provider,
      address: row.email_address,
      password: decryptSecret(row.email_password_enc),
      imapHost: row.email_imap_host,
      imapPort: row.email_imap_port,
      smtpHost: row.email_smtp_host,
      smtpPort: row.email_smtp_port,
      lastSync: row.email_last_sync,
      emailCount: row.email_count,
      googleOAuth: {
        accessToken: decryptSecret(row.email_oauth_access_enc),
        refreshToken: decryptSecret(row.email_oauth_refresh_enc),
        expiryMs: row.email_oauth_expiry_ms || 0,
      },
    },
  };
}

function saveUserLlmSettings(userId, { provider, model, baseUrl, apiKey }) {
  const current = getUserSettings(userId);
  const nextProvider = provider || current.llm.provider;
  const nextModel = model !== undefined ? model.trim() : current.llm.model;
  const nextBaseUrl = baseUrl !== undefined ? baseUrl.trim() : current.llm.baseUrl;
  let nextKey = current.llm.apiKey;
  if (typeof apiKey === 'string' && apiKey.trim() !== '') {
    nextKey = apiKey.trim();
  } else if ((nextProvider === 'agy' || nextProvider === 'ollama') && !nextKey) {
    nextKey = nextProvider;
  }
  db.prepare(
    `UPDATE user_settings
     SET llm_provider = ?, llm_model = ?, llm_base_url = ?, llm_api_key_enc = ?
     WHERE user_id = ?`
  ).run(nextProvider, nextModel, nextBaseUrl, encryptSecret(nextKey), userId);
}

function saveUserEmailSettings(userId, em) {
  db.prepare(
    `UPDATE user_settings
     SET email_status = ?, email_auth_mode = ?, email_provider = ?, email_address = ?,
         email_password_enc = ?, email_imap_host = ?, email_imap_port = ?,
         email_smtp_host = ?, email_smtp_port = ?,
         email_oauth_access_enc = ?, email_oauth_refresh_enc = ?, email_oauth_expiry_ms = ?,
         email_last_sync = ?, email_count = ?
     WHERE user_id = ?`
  ).run(
    em.status || 'disconnected',
    em.authMode || 'none',
    em.provider || 'gmail',
    em.address || '',
    encryptSecret(em.password || ''),
    em.imapHost || 'imap.gmail.com',
    Number(em.imapPort || 993),
    em.smtpHost || 'smtp.gmail.com',
    Number(em.smtpPort || 465),
    encryptSecret(em.googleOAuth?.accessToken || ''),
    encryptSecret(em.googleOAuth?.refreshToken || ''),
    Number(em.googleOAuth?.expiryMs || 0),
    em.lastSync || null,
    Number(em.emailCount || 0),
    userId
  );
}

function getMemory(userId) {
  const row = db.prepare('SELECT content FROM memories WHERE user_id = ?').get(userId);
  return row ? row.content : DEFAULT_MEMORY;
}

function saveMemory(userId, content) {
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO memories (user_id, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at'
  ).run(userId, String(content || ''), now);
  logAudit(userId, 'memory', 'Workspace memory updated');
}

function appendMemory(userId, note) {
  const current = getMemory(userId).trimEnd();
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const updated = `${current}\n- [${stamp}] ${String(note).trim()}\n`;
  saveMemory(userId, updated);
  return updated;
}

function listThreads(userId) {
  const threads = db
    .prepare('SELECT id, title, updated_at AS updatedAt FROM threads WHERE user_id = ? ORDER BY updated_at DESC LIMIT 40')
    .all(userId);

  const msgStmt = db.prepare(
    'SELECT id, role, content, proposed_action_json, created_at AS timestamp FROM messages WHERE thread_id = ? AND user_id = ? ORDER BY created_at ASC'
  );

  return threads.map((t) => ({
    ...t,
    messages: msgStmt.all(t.id, userId).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
      proposedAction: m.proposed_action_json ? JSON.parse(m.proposed_action_json) : null,
    })),
  }));
}

function createThread(userId, title = 'New Ops Thread') {
  const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  const now = new Date().toISOString();
  db.prepare('INSERT INTO threads (id, user_id, title, updated_at) VALUES (?, ?, ?, ?)').run(id, userId, title, now);
  return { id, title, updatedAt: now, messages: [] };
}

function getThread(userId, threadId) {
  const t = db.prepare('SELECT id, title, updated_at AS updatedAt FROM threads WHERE id = ? AND user_id = ?').get(threadId, userId);
  if (!t) return null;
  const msgs = db
    .prepare('SELECT id, role, content, proposed_action_json, created_at AS timestamp FROM messages WHERE thread_id = ? AND user_id = ? ORDER BY created_at ASC')
    .all(threadId, userId)
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
      proposedAction: m.proposed_action_json ? JSON.parse(m.proposed_action_json) : null,
    }));
  return { ...t, messages: msgs };
}

function addMessage(userId, threadId, { role, content, proposedAction = null }) {
  const id = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO messages (id, thread_id, user_id, role, content, proposed_action_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, threadId, userId, role, content, proposedAction ? JSON.stringify(proposedAction) : null, now);
  db.prepare('UPDATE threads SET updated_at = ? WHERE id = ? AND user_id = ?').run(now, threadId, userId);
  return { id, role, content, timestamp: now, proposedAction };
}

function updateThreadTitle(userId, threadId, title) {
  db.prepare('UPDATE threads SET title = ? WHERE id = ? AND user_id = ?').run(title, threadId, userId);
}

function getMessage(userId, threadId, messageId) {
  const m = db
    .prepare('SELECT id, role, content, proposed_action_json, created_at AS timestamp FROM messages WHERE id = ? AND thread_id = ? AND user_id = ?')
    .get(messageId, threadId, userId);
  if (!m) return null;
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    timestamp: m.timestamp,
    proposedAction: m.proposed_action_json ? JSON.parse(m.proposed_action_json) : null,
  };
}

function updateMessageAction(userId, threadId, messageId, proposedAction) {
  db.prepare('UPDATE messages SET proposed_action_json = ? WHERE id = ? AND thread_id = ? AND user_id = ?').run(
    JSON.stringify(proposedAction),
    messageId,
    threadId,
    userId
  );
}

function upsertInboxItem(userId, item) {
  db.prepare(
    `INSERT INTO inbox_items
     (user_id, id, channel, contact, email, subject, jid, unread, timestamp_label, summary, last_message, media_type, media_text, messages_json, updated_ms, account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET
       contact = excluded.contact,
       email = excluded.email,
       subject = excluded.subject,
       jid = excluded.jid,
       unread = excluded.unread,
       timestamp_label = excluded.timestamp_label,
       summary = excluded.summary,
       last_message = excluded.last_message,
       media_type = excluded.media_type,
       media_text = excluded.media_text,
       messages_json = excluded.messages_json,
       updated_ms = excluded.updated_ms,
       account_id = excluded.account_id`
  ).run(
    userId,
    item.id,
    item.channel,
    item.contact || 'Unknown',
    item.email || '',
    item.subject || '',
    item.jid || '',
    item.unread ? 1 : 0,
    item.timestamp || '',
    item.summary || '',
    item.lastMessage || '',
    item.mediaType || '',
    item.mediaText || '',
    JSON.stringify(item.messages || []),
    Number(item.updatedMs || Date.now()),
    item.accountId || ''
  );
}

function clearInboxChannel(userId, channel, accountId = null) {
  if (accountId) {
    db.prepare('DELETE FROM inbox_items WHERE user_id = ? AND channel = ? AND account_id = ?').run(userId, channel, accountId);
  } else {
    db.prepare('DELETE FROM inbox_items WHERE user_id = ? AND channel = ?').run(userId, channel);
  }
}

function deleteInboxItem(userId, itemId) {
  db.prepare('DELETE FROM inbox_items WHERE user_id = ? AND id = ?').run(userId, itemId);
}

function getInboxItems(userId, limit = 50) {
  return db
    .prepare('SELECT * FROM inbox_items WHERE user_id = ? ORDER BY updated_ms DESC LIMIT ?')
    .all(userId, limit)
    .map((r) => ({
      id: r.id,
      channel: r.channel,
      accountId: r.account_id || '',
      contact: r.contact,
      email: r.email,
      subject: r.subject,
      jid: r.jid,
      unread: Boolean(r.unread),
      timestamp: r.timestamp_label,
      summary: r.summary,
      lastMessage: r.last_message,
      mediaType: r.media_type,
      mediaText: r.media_text,
      messages: JSON.parse(r.messages_json || '[]'),
      updatedMs: r.updated_ms,
    }));
}

function listApprovedFolders(userId) {
  return db
    .prepare('SELECT id, folder_path AS path, label, created_at AS createdAt FROM approved_folders WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId);
}

function addApprovedFolder(userId, folderPath, label) {
  const resolved = path.resolve(String(folderPath || '').trim());
  const id = `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanLabel = String(label || path.basename(resolved) || resolved).trim();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT OR IGNORE INTO approved_folders (id, user_id, folder_path, label, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, userId, resolved, cleanLabel, now);
  logAudit(userId, 'files', `Approved local folder: ${resolved}`);
  return listApprovedFolders(userId);
}

function removeApprovedFolder(userId, folderId) {
  const row = db.prepare('SELECT folder_path FROM approved_folders WHERE id = ? AND user_id = ?').get(folderId, userId);
  db.prepare('DELETE FROM approved_folders WHERE id = ? AND user_id = ?').run(folderId, userId);
  if (row) logAudit(userId, 'files', `Revoked folder access: ${row.folder_path}`);
  return listApprovedFolders(userId);
}

function listWorkspaceMembers(workspaceId) {
  return db
    .prepare('SELECT id, name, email, role, created_at AS createdAt FROM users WHERE workspace_id = ? ORDER BY created_at ASC')
    .all(workspaceId);
}

// --- Multi-Email Accounts ---

function hydrateEmailAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    label: row.label || row.address,
    authMode: row.auth_mode || 'imap',
    provider: row.provider || 'gmail',
    address: row.address,
    password: decryptSecret(row.password_enc),
    imapHost: row.imap_host,
    imapPort: row.imap_port,
    smtpHost: row.smtp_host,
    smtpPort: row.smtp_port,
    googleOAuth: {
      accessToken: decryptSecret(row.oauth_access_enc),
      refreshToken: decryptSecret(row.oauth_refresh_enc),
      expiryMs: row.oauth_expiry_ms || 0,
    },
    lastSync: row.last_sync,
    emailCount: row.email_count || 0,
    createdAt: row.created_at,
  };
}

function listEmailAccounts(userId) {
  let rows = db.prepare('SELECT * FROM email_accounts WHERE user_id = ? ORDER BY created_at ASC').all(userId);
  // One-time auto-migration from legacy single-email user_settings
  if (rows.length === 0) {
    const legacy = getUserSettings(userId).email;
    if (legacy && legacy.status === 'connected' && legacy.address) {
      upsertEmailAccount(userId, {
        label: legacy.address,
        authMode: legacy.authMode,
        provider: legacy.provider,
        address: legacy.address,
        password: legacy.password,
        imapHost: legacy.imapHost,
        imapPort: legacy.imapPort,
        smtpHost: legacy.smtpHost,
        smtpPort: legacy.smtpPort,
        googleOAuth: legacy.googleOAuth,
        lastSync: legacy.lastSync,
        emailCount: legacy.emailCount,
      });
      rows = db.prepare('SELECT * FROM email_accounts WHERE user_id = ? ORDER BY created_at ASC').all(userId);
    }
  }
  return rows.map(hydrateEmailAccount);
}

function getEmailAccount(userId, accountId) {
  if (!accountId) return listEmailAccounts(userId)[0] || null;
  const row = db.prepare('SELECT * FROM email_accounts WHERE user_id = ? AND id = ?').get(userId, accountId);
  return hydrateEmailAccount(row) || listEmailAccounts(userId)[0] || null;
}

function upsertEmailAccount(userId, acct) {
  const addr = String(acct.address || '').trim().toLowerCase();
  if (!addr) throw new Error('Email address is required.');
  const existing = db.prepare('SELECT * FROM email_accounts WHERE user_id = ? AND address = ?').get(userId, addr);
  const id = existing ? existing.id : (acct.id || `em-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const now = new Date().toISOString();
  const prevPass = existing ? decryptSecret(existing.password_enc) : '';
  const prevAccess = existing ? decryptSecret(existing.oauth_access_enc) : '';
  const prevRefresh = existing ? decryptSecret(existing.oauth_refresh_enc) : '';

  const passEnc = encryptSecret(acct.password !== undefined ? acct.password : prevPass);
  const accEnc = encryptSecret(acct.googleOAuth?.accessToken || prevAccess);
  const refEnc = encryptSecret(acct.googleOAuth?.refreshToken || prevRefresh);
  const expMs = acct.googleOAuth?.expiryMs || existing?.oauth_expiry_ms || 0;

  db.prepare(`
    INSERT INTO email_accounts (
      id, user_id, label, auth_mode, provider, address, password_enc,
      imap_host, imap_port, smtp_host, smtp_port,
      oauth_access_enc, oauth_refresh_enc, oauth_expiry_ms,
      last_sync, email_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, address) DO UPDATE SET
      label = excluded.label,
      auth_mode = excluded.auth_mode,
      provider = excluded.provider,
      password_enc = excluded.password_enc,
      imap_host = excluded.imap_host,
      imap_port = excluded.imap_port,
      smtp_host = excluded.smtp_host,
      smtp_port = excluded.smtp_port,
      oauth_access_enc = excluded.oauth_access_enc,
      oauth_refresh_enc = excluded.oauth_refresh_enc,
      oauth_expiry_ms = excluded.oauth_expiry_ms,
      last_sync = excluded.last_sync,
      email_count = excluded.email_count
  `).run(
    id,
    userId,
    acct.label || addr,
    acct.authMode || existing?.auth_mode || 'imap',
    acct.provider || existing?.provider || 'gmail',
    addr,
    passEnc,
    acct.imapHost || existing?.imap_host || 'imap.gmail.com',
    Number(acct.imapPort || existing?.imap_port || 993),
    acct.smtpHost || existing?.smtp_host || 'smtp.gmail.com',
    Number(acct.smtpPort || existing?.smtp_port || 465),
    accEnc,
    refEnc,
    expMs,
    acct.lastSync || existing?.last_sync || now,
    acct.emailCount !== undefined ? acct.emailCount : (existing?.email_count || 0),
    existing?.created_at || now
  );
  return getEmailAccount(userId, id);
}

function deleteEmailAccount(userId, accountId) {
  if (accountId) {
    db.prepare('DELETE FROM email_accounts WHERE user_id = ? AND id = ?').run(userId, accountId);
    db.prepare('DELETE FROM inbox_items WHERE user_id = ? AND channel = ? AND account_id = ?').run(userId, 'email', accountId);
  } else {
    db.prepare('DELETE FROM email_accounts WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM inbox_items WHERE user_id = ? AND channel = ?').run(userId, 'email');
  }
}

// --- Multi-WhatsApp Profiles ---

function listWhatsAppProfiles(userId) {
  return db
    .prepare('SELECT id, label, phone, name, created_at AS createdAt FROM whatsapp_profiles WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId);
}

function upsertWhatsAppProfile(userId, { id = 'default', label = 'Primary WhatsApp', phone = '', name = '' }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO whatsapp_profiles (id, user_id, label, phone, name, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      label = COALESCE(NULLIF(excluded.label, ''), whatsapp_profiles.label),
      phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE whatsapp_profiles.phone END,
      name = CASE WHEN excluded.name != '' THEN excluded.name ELSE whatsapp_profiles.name END
  `).run(id, userId, label || 'Primary WhatsApp', phone || '', name || '', now);
  return listWhatsAppProfiles(userId);
}

function deleteWhatsAppProfile(userId, profileId) {
  db.prepare('DELETE FROM whatsapp_profiles WHERE user_id = ? AND id = ?').run(userId, profileId);
  db.prepare('DELETE FROM inbox_items WHERE user_id = ? AND channel = ? AND account_id = ?').run(userId, 'whatsapp', profileId);
}

function buildPublicState(user, settings, waStatus, enrichedInbox, threads) {
  const em = settings.email;
  const emailAccounts = listEmailAccounts(user.id).map((a) => ({
    id: a.id,
    label: a.label,
    address: a.address,
    provider: a.provider,
    authMode: a.authMode,
    imapHost: a.imapHost,
    lastSync: a.lastSync,
    emailCount: a.emailCount,
  }));
  const totalEmails = emailAccounts.reduce((s, a) => s + (a.emailCount || 0), 0);
  const primaryEmail = emailAccounts[0] || null;
  const hasGoogleOAuth = Boolean(
    (process.env.GOOGLE_CLIENT_ID || process.env.LUMUS_DEFAULT_GOOGLE_CLIENT_ID) &&
    (process.env.GOOGLE_CLIENT_SECRET || process.env.LUMUS_DEFAULT_GOOGLE_CLIENT_SECRET)
  );
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
    workspace: {
      id: user.workspace_id,
      name: user.workspace_name,
      members: listWorkspaceMembers(user.workspace_id),
    },
    security: {
      encryptedAtRest: true,
      authenticated: true,
      storage: 'SQLite (WAL + AES-256-GCM)',
    },
    llm: {
      provider: settings.llm.provider,
      model: settings.llm.model,
      baseUrl: settings.llm.baseUrl,
      hasKey: Boolean(settings.llm.apiKey) || settings.llm.provider === 'ollama' || settings.llm.provider === 'agy' || Boolean(process.env.LUMUS_PROXY_URL),
      maskedKey: maskSecret(settings.llm.apiKey),
    },
    connections: {
      whatsapp: waStatus,
      email: {
        status: emailAccounts.length > 0 ? 'connected' : em.status,
        authMode: primaryEmail?.authMode || em.authMode,
        provider: primaryEmail?.provider || em.provider,
        address: primaryEmail?.address || em.address,
        imapHost: primaryEmail?.imapHost || em.imapHost,
        lastSync: primaryEmail?.lastSync || em.lastSync,
        emailCount: emailAccounts.length > 0 ? totalEmails : em.emailCount,
        accounts: emailAccounts,
        hasGoogleOAuthConfig: hasGoogleOAuth,
      },
    },
    approvedFolders: listApprovedFolders(user.id),
    inbox: enrichedInbox,
    threads,
  };
}

module.exports = {
  db,
  DB_PATH,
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
  appendMemory,
  listThreads,
  createThread,
  getThread,
  addMessage,
  updateThreadTitle,
  getMessage,
  updateMessageAction,
  upsertInboxItem,
  clearInboxChannel,
  deleteInboxItem,
  getInboxItems,
  listApprovedFolders,
  addApprovedFolder,
  removeApprovedFolder,
  listEmailAccounts,
  getEmailAccount,
  upsertEmailAccount,
  deleteEmailAccount,
  listWhatsAppProfiles,
  upsertWhatsAppProfile,
  deleteWhatsAppProfile,
  buildPublicState,
};
