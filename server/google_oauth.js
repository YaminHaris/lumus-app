const { logAudit, upsertInboxItem, clearInboxChannel } = require('./db');

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
].join(' ');

function getGoogleClientId() {
  return (process.env.GOOGLE_CLIENT_ID || process.env.LUMUS_DEFAULT_GOOGLE_CLIENT_ID || '').trim();
}

function getGoogleClientSecret() {
  return (process.env.GOOGLE_CLIENT_SECRET || process.env.LUMUS_DEFAULT_GOOGLE_CLIENT_SECRET || '').trim();
}

function hasGoogleOAuthConfig() {
  return Boolean(getGoogleClientId() && getGoogleClientSecret());
}

function getGoogleAuthUrl(redirectUri, stateToken) {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('Google Sign-In is not configured on this server. Use Company Email (IMAP) or contact Lumus support.');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'select_account consent',
    state: stateToken || '',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeCodeForTokens(code, redirectUri) {
  const clientId = getGoogleClientId();
  const clientSecret = getGoogleClientSecret();
  if (!clientId || !clientSecret) {
    throw new Error('Missing server Google OAuth credentials.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Token exchange failed');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiryMs: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000,
  };
}

async function getValidAccessToken(tokens) {
  if (tokens?.accessToken && tokens?.expiryMs && Date.now() < tokens.expiryMs) {
    return tokens.accessToken;
  }
  const clientId = getGoogleClientId();
  const clientSecret = getGoogleClientSecret();
  if (!tokens?.refreshToken || !clientId || !clientSecret) {
    throw new Error('Google session expired. Click Sign in with Google again.');
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: tokens.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Token refresh failed');
  tokens.accessToken = data.access_token;
  tokens.expiryMs = Date.now() + (Number(data.expires_in || 3600) - 60) * 1000;
  return tokens.accessToken;
}

async function fetchGoogleUserEmail(accessToken) {
  const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json();
  if (!res.ok || !data.email) throw new Error('Could not read Google account email.');
  return data.email;
}

function parseFromHeader(rawFrom) {
  const s = String(rawFrom || '');
  const m = s.match(/^(.*?)\s*<([^>]+)>/);
  if (m) return { name: m[1].replace(/^"|"$/g, '').trim() || m[2], email: m[2].trim() };
  return { name: s.trim() || 'Unknown Sender', email: s.trim() };
}

function formatTime(ms) {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Recent';
  }
}

async function syncGmailOAuth(userId, tokens, limit = 15, accountId = '') {
  const accessToken = await getValidAccessToken(tokens);
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${limit}&labelIds=INBOX`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const listData = await listRes.json();
  if (!listRes.ok) throw new Error(listData.error?.message || 'Failed to list Gmail messages');

  const ids = (listData.messages || []).map((m) => m.id);
  const fetched = [];

  for (const id of ids) {
    const msgRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!msgRes.ok) continue;
    const msg = await msgRes.json();
    const headers = msg.payload?.headers || [];
    const getH = (name) => headers.find((h) => h.name.toLowerCase() === name)?.value || '';
    const from = parseFromHeader(getH('from'));
    const subject = getH('subject') || '(No Subject)';
    const internalMs = Number(msg.internalDate) || Date.now();
    const unread = Array.isArray(msg.labelIds) && msg.labelIds.includes('UNREAD');
    const snippet = (msg.snippet || '').trim();

    fetched.push({
      id: `em-${id}`,
      channel: 'email',
      contact: from.name,
      email: from.email,
      subject,
      jid: '',
      unread,
      timestamp: formatTime(internalMs),
      summary: `${subject} — ${snippet.slice(0, 80)}`,
      lastMessage: `${subject}: ${snippet}`,
      mediaType: '',
      mediaText: '',
      messages: [],
      updatedMs: internalMs,
    });
  }

  clearInboxChannel(userId, 'email', accountId || null);
  for (const item of fetched) {
    if (accountId) {
      item.accountId = accountId;
      item.id = `${accountId}::${item.id}`;
    }
    upsertInboxItem(userId, item);
  }
  logAudit(userId, 'email', `Synced ${fetched.length} Gmail messages via Google OAuth`);
  return fetched;
}

const fs = require('fs');
const path = require('path');
const { resolveApprovedPath } = require('./workspace_files');

function stripHeaderCRLF(val) {
  return String(val || '').replace(/[\r\n]+/g, ' ').trim();
}

async function sendGmailOAuth(
  userId,
  tokens,
  { to, subject, text, attachmentPath = null, attachmentBuffer = null, attachmentName = null, attachmentMime = null }
) {
  const accessToken = await getValidAccessToken(tokens);
  const safeTo = stripHeaderCRLF(to);
  const safeSubject = stripHeaderCRLF(subject || 'Follow-up');
  let rawEmail;

  let fileB64 = null;
  let fileName = stripHeaderCRLF(attachmentName || 'attachment').replace(/["\\;]/g, '');
  let fileMime = stripHeaderCRLF(attachmentMime || 'application/octet-stream').split(';')[0];

  if (attachmentBuffer) {
    fileB64 = attachmentBuffer.toString('base64');
  } else if (attachmentPath) {
    const resolved = resolveApprovedPath(userId, attachmentPath);
    if (!fs.existsSync(resolved)) throw new Error(`Attachment not found: ${resolved}`);
    fileName = stripHeaderCRLF(path.basename(resolved)).replace(/["\\;]/g, '');
    fileB64 = fs.readFileSync(resolved).toString('base64');
  }

  if (fileB64) {
    const boundary = `lumus_boundary_${Date.now()}`;
    rawEmail = [
      `To: ${safeTo}`,
      `Subject: ${safeSubject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      String(text || ''),
      '',
      `--${boundary}`,
      `Content-Type: ${fileMime}; name="${fileName}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${fileName}"`,
      '',
      fileB64,
      `--${boundary}--`,
    ].join('\r\n');
  } else {
    rawEmail = [
      `To: ${safeTo}`,
      `Subject: ${safeSubject}`,
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      String(text || ''),
    ].join('\r\n');
  }

  const encoded = Buffer.from(rawEmail)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: encoded }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Gmail API send failed');
  logAudit(userId, 'email', `Sent Gmail to ${to}${fileB64 ? ` (attached: ${fileName})` : ''}`);
  return { ok: true, id: data.id };
}

function decodeBase64Url(str) {
  if (!str) return '';
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64, 'base64').toString('utf8');
}

function normalizeEmailText(raw) {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF\u034F]/g, '')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripHtml(html) {
  const text = String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return normalizeEmailText(text);
}

function extractGmailBody(payload) {
  if (!payload) return '';
  if (payload.body?.data) {
    const raw = decodeBase64Url(payload.body.data);
    return payload.mimeType === 'text/html' ? stripHtml(raw) : normalizeEmailText(raw);
  }
  const parts = payload.parts || [];
  // Prefer text/plain
  for (const p of parts) {
    if (p.mimeType === 'text/plain' && p.body?.data) {
      return normalizeEmailText(decodeBase64Url(p.body.data));
    }
  }
  // Recurse into multipart children
  for (const p of parts) {
    if (p.parts) {
      const nested = extractGmailBody(p);
      if (nested) return nested;
    }
  }
  // Fallback to text/html
  for (const p of parts) {
    if (p.mimeType === 'text/html' && p.body?.data) {
      return stripHtml(decodeBase64Url(p.body.data));
    }
  }
  return '';
}

async function fetchGmailContactHistory(userId, tokens, contactEmail, limit = 15) {
  const accessToken = await getValidAccessToken(tokens);
  const cleanEmail = String(contactEmail || '').trim();
  const q = cleanEmail ? `from:${cleanEmail} OR to:${cleanEmail}` : 'in:inbox';
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${limit}&q=${encodeURIComponent(q)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const listData = await listRes.json();
  if (!listRes.ok) throw new Error(listData.error?.message || 'Failed to fetch Gmail history');

  const ids = (listData.messages || []).map((m) => m.id);
  const out = [];
  for (const id of ids) {
    const msgRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!msgRes.ok) continue;
    const msg = await msgRes.json();
    const headers = msg.payload?.headers || [];
    const getH = (name) => headers.find((h) => h.name.toLowerCase() === name)?.value || '';
    const internalMs = Number(msg.internalDate) || Date.now();
    out.push({
      id: msg.id,
      subject: getH('subject') || '(No Subject)',
      from: getH('from'),
      to: getH('to'),
      date: getH('date') || new Date(internalMs).toLocaleString(),
      snippet: (msg.snippet || '').trim(),
      unread: Array.isArray(msg.labelIds) && msg.labelIds.includes('UNREAD'),
      timestampMs: internalMs,
    });
  }
  return out.sort((a, b) => b.timestampMs - a.timestampMs);
}

function extractGmailAttachments(payload, acc = []) {
  if (!payload) return acc;
  const mime = String(payload.mimeType || '');
  if (payload.body?.attachmentId && (payload.filename || mime.startsWith('image/') || mime === 'application/pdf')) {
    const ext = mime.includes('pdf') ? '.pdf' : mime.includes('png') ? '.png' : mime.includes('jpeg') ? '.jpg' : '';
    acc.push({
      attachmentId: payload.body.attachmentId,
      filename: payload.filename || `attachment-${acc.length + 1}${ext}`,
      mimeType: mime || 'application/octet-stream',
      size: payload.body.size || 0,
    });
  }
  for (const p of payload.parts || []) {
    extractGmailAttachments(p, acc);
  }
  return acc;
}

function sanitizeEmailHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:')
    .trim();
}

function extractGmailHtml(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return sanitizeEmailHtml(decodeBase64Url(payload.body.data));
  }
  for (const p of payload.parts || []) {
    if (p.mimeType === 'text/html' && p.body?.data) {
      return sanitizeEmailHtml(decodeBase64Url(p.body.data));
    }
    if (p.parts) {
      const nested = extractGmailHtml(p);
      if (nested) return nested;
    }
  }
  return '';
}

async function fetchGmailFullMessage(userId, tokens, messageId) {
  const accessToken = await getValidAccessToken(tokens);
  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const msg = await res.json();
  if (!res.ok) throw new Error(msg.error?.message || 'Failed to load full email');
  const headers = msg.payload?.headers || [];
  const getH = (name) => headers.find((h) => h.name.toLowerCase() === name)?.value || '';
  const body = extractGmailBody(msg.payload) || msg.snippet || '(Empty message body)';
  const bodyHtml = extractGmailHtml(msg.payload);
  const attachments = extractGmailAttachments(msg.payload, []);
  return {
    id: msg.id,
    subject: getH('subject') || '(No Subject)',
    from: getH('from'),
    to: getH('to'),
    date: getH('date'),
    body,
    bodyHtml,
    attachments,
  };
}

async function fetchGmailAttachment(tokens, messageId, attachmentId) {
  const accessToken = await getValidAccessToken(tokens);
  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await res.json();
  if (!res.ok || !data.data) throw new Error(data.error?.message || 'Failed to download Gmail attachment');
  const b64 = data.data.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64, 'base64');
}

module.exports = {
  getGoogleAuthUrl,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  syncGmailOAuth,
  sendGmailOAuth,
  fetchGmailContactHistory,
  fetchGmailFullMessage,
  fetchGmailAttachment,
};
