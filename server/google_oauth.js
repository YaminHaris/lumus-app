const { logAudit, upsertInboxItem, clearInboxChannel } = require('./db');

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
].join(' ');

function getGoogleAuthUrl(redirectUri, stateToken) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) {
    throw new Error('Google Sign-In is not configured on this server (.env GOOGLE_CLIENT_ID missing).');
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
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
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
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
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

async function syncGmailOAuth(userId, tokens, limit = 15) {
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

  clearInboxChannel(userId, 'email');
  for (const item of fetched) upsertInboxItem(userId, item);
  logAudit(userId, 'email', `Synced ${fetched.length} Gmail messages via Google OAuth`);
  return fetched;
}

async function sendGmailOAuth(userId, tokens, { to, subject, text }) {
  const accessToken = await getValidAccessToken(tokens);
  const rawEmail = [
    `To: ${to}`,
    `Subject: ${subject || 'Follow-up'}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    String(text || ''),
  ].join('\r\n');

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
  logAudit(userId, 'email', `Sent Gmail to ${to}`);
  return { ok: true, id: data.id };
}

module.exports = {
  getGoogleAuthUrl,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  syncGmailOAuth,
  sendGmailOAuth,
};
