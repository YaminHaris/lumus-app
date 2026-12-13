const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const pino = require('pino');
const {
  logAudit,
  upsertInboxItem,
  clearInboxChannel,
  deleteInboxItem,
  getInboxItems,
  getUserSettings,
  listWhatsAppProfiles,
  upsertWhatsAppProfile,
  deleteWhatsAppProfile,
} = require('./db');
const { extractPdfText, extractImageOcr, transcribeAudio } = require('./media');

const AUTH_BASE_DIR = path.join(__dirname, '..', 'data', 'wa-auth');
const MEDIA_BASE_DIR = path.join(__dirname, '..', 'data', 'media');

// Per-(userId, profileId) isolated Baileys session registry: Map<sessionKey, SessionCtx>
const sessions = new Map();

function sanitizeId(v) {
  return String(v || 'default').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
}

function sessionKey(userId, profileId = 'default') {
  return `${userId}::${sanitizeId(profileId)}`;
}

function getAuthDir(userId, profileId = 'default') {
  const safeUser = sanitizeId(userId);
  const safeProf = sanitizeId(profileId);
  return safeProf === 'default'
    ? path.join(AUTH_BASE_DIR, safeUser)
    : path.join(AUTH_BASE_DIR, `${safeUser}__${safeProf}`);
}

function getMediaDir(userId) {
  const safeId = sanitizeId(userId);
  return path.join(MEDIA_BASE_DIR, safeId);
}

// Anti-ban outbound safety limits (per WhatsApp account)
const WA_MAX_PER_MIN = Math.max(1, Number(process.env.WA_MAX_PER_MIN || 8));
const WA_MAX_PER_HOUR = Math.max(5, Number(process.env.WA_MAX_PER_HOUR || 60));
const WA_MIN_DELAY_MS = Math.max(500, Number(process.env.WA_MIN_DELAY_MS || 2500));
const WA_JITTER_MS = Math.max(0, Number(process.env.WA_JITTER_MS || 2000));

function getSessionCtx(userId, profileId = 'default', label = null) {
  const prof = sanitizeId(profileId);
  const key = sessionKey(userId, prof);
  if (!sessions.has(key)) {
    const existingChats = new Map();
    for (const item of getInboxItems(userId, 150)) {
      if (item.channel === 'whatsapp') {
        const itemProf = item.accountId || 'default';
        if (itemProf === prof) existingChats.set(item.jid || item.id, item);
      }
    }
    const dbProfiles = listWhatsAppProfiles(userId);
    const dbMatch = dbProfiles.find((p) => p.id === prof);
    sessions.set(key, {
      userId,
      profileId: prof,
      label: label || dbMatch?.label || (prof === 'default' ? 'Primary WhatsApp' : prof),
      sock: null,
      downloadMedia: null,
      starting: false,
      reconnectAttempts: 0,
      reconnectTimer: null,
      sendTimestamps: [],
      lastSentAt: 0,
      sendQueue: Promise.resolve(),
      mediaDownloadsCount: 0,
      rawMediaMsgs: new Map(),
      contactNames: new Map(),
      lidToJid: new Map(),
      chats: existingChats,
      state: {
        id: prof,
        label: label || dbMatch?.label || (prof === 'default' ? 'Primary WhatsApp' : prof),
        status: 'disconnected',
        phone: dbMatch?.phone || null,
        name: dbMatch?.name || null,
        qrDataUrl: null,
        qrUpdatedAt: null,
        lastError: null,
        lastSync: null,
        lastDisconnectedAt: null,
        reconnectAttempts: 0,
      },
    });
  } else if (label) {
    const c = sessions.get(key);
    c.label = label;
    c.state.label = label;
  }
  return sessions.get(key);
}

function findSessionForSend(userId, jidOrContact, profileId = null) {
  if (profileId) return getSessionCtx(userId, profileId);
  // Check all connected sessions for this user to see which one owns this contact/JID
  const userSessions = [];
  for (const [k, ctx] of sessions.entries()) {
    if (k.startsWith(`${userId}::`)) userSessions.push(ctx);
  }
  for (const ctx of userSessions) {
    if (ctx.state.status === 'connected' && resolveJid(ctx, jidOrContact) && ctx.chats.has(resolveJid(ctx, jidOrContact))) {
      return ctx;
    }
  }
  const connected = userSessions.find((c) => c.state.status === 'connected');
  return connected || getSessionCtx(userId, 'default');
}

function enqueueOutboundSend(ctx, fn) {
  const run = ctx.sendQueue.then(async () => {
    const now = Date.now();
    // Prune timestamps older than 1 hour
    ctx.sendTimestamps = ctx.sendTimestamps.filter((t) => now - t < 60 * 60 * 1000);
    const lastMinCount = ctx.sendTimestamps.filter((t) => now - t < 60 * 1000).length;
    if (lastMinCount >= WA_MAX_PER_MIN) {
      logAudit(ctx.userId, 'whatsapp', `Blocked outbound send: per-minute safety cap (${WA_MAX_PER_MIN}/min) reached`, 'WARN');
      throw new Error(`WhatsApp anti-ban safety limit reached (${WA_MAX_PER_MIN} messages/min). Please wait a minute before sending more.`);
    }
    if (ctx.sendTimestamps.length >= WA_MAX_PER_HOUR) {
      logAudit(ctx.userId, 'whatsapp', `Blocked outbound send: hourly safety cap (${WA_MAX_PER_HOUR}/hr) reached`, 'WARN');
      throw new Error(`WhatsApp anti-ban hourly safety limit reached (${WA_MAX_PER_HOUR} messages/hr) to protect your business number.`);
    }

    // Human-paced spacing + randomized jitter between consecutive sends
    if (ctx.lastSentAt > 0) {
      const targetGap = WA_MIN_DELAY_MS + Math.floor(Math.random() * WA_JITTER_MS);
      const elapsed = Date.now() - ctx.lastSentAt;
      if (elapsed < targetGap) {
        await new Promise((r) => setTimeout(r, targetGap - elapsed));
      }
    }

    const res = await fn();
    const sentAt = Date.now();
    ctx.lastSentAt = sentAt;
    ctx.sendTimestamps.push(sentAt);
    return res;
  });
  // Keep queue chain alive even if a send fails
  ctx.sendQueue = run.catch(() => {});
  return run;
}

function cleanPhoneFromJid(jid) {
  return String(jid || '').split('@')[0].split(':')[0];
}

function isPlaceholderName(name, jid) {
  if (!name) return true;
  const clean = String(name).trim();
  if (!clean) return true;
  const digitsOnly = clean.replace(/[\s+\-()]/g, '');
  if (/^\d{7,}$/.test(digitsOnly)) return true;
  return clean === cleanPhoneFromJid(jid);
}

function normalizePhoneJid(phoneOrJid) {
  if (!phoneOrJid) return null;
  const s = String(phoneOrJid).trim();
  if (s.endsWith('@s.whatsapp.net')) return s.replace(/:\d+@/, '@');
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 10 && digits.length <= 15) return `${digits}@s.whatsapp.net`;
  return null;
}

function canonicalizeJid(ctx, jid, altJid = null) {
  if (!jid) return null;
  const cleanJid = String(jid).replace(/:\d+@/, '@');
  const cleanAlt = altJid ? String(altJid).replace(/:\d+@/, '@') : null;

  if (cleanJid.endsWith('@lid')) {
    if (cleanAlt && cleanAlt.endsWith('@s.whatsapp.net')) {
      ctx.lidToJid.set(cleanJid, cleanAlt);
      return cleanAlt;
    }
    if (ctx.lidToJid.has(cleanJid)) {
      return ctx.lidToJid.get(cleanJid);
    }
  } else if (cleanJid.endsWith('@s.whatsapp.net') && cleanAlt && cleanAlt.endsWith('@lid')) {
    ctx.lidToJid.set(cleanAlt, cleanJid);
  }
  return cleanJid;
}

function resolveDisplayName(ctx, jid, fallbackPushName = '') {
  const mapped = ctx.contactNames.get(jid);
  if (mapped && !isPlaceholderName(mapped, jid)) return mapped;
  if (fallbackPushName && !isPlaceholderName(fallbackPushName, jid)) return fallbackPushName;
  const clean = cleanPhoneFromJid(jid);
  if (jid && jid.endsWith('@s.whatsapp.net') && /^\d{10,15}$/.test(clean)) return `+${clean}`;
  return clean;
}

function registerContacts(ctx, contacts) {
  if (!Array.isArray(contacts) || contacts.length === 0) return;
  for (const c of contacts) {
    if (!c) continue;
    const rawId = c.id ? String(c.id).replace(/:\d+@/, '@') : null;
    const rawLid = c.lid ? String(c.lid).replace(/:\d+@/, '@') : null;
    const phoneJid = normalizePhoneJid(c.phoneNumber || (rawId && rawId.endsWith('@s.whatsapp.net') ? rawId : null));
    const bestName = (c.name || c.verifiedName || c.notify || '').trim();

    if (rawLid && phoneJid) {
      ctx.lidToJid.set(rawLid, phoneJid);
    }
    if (rawId && rawId.endsWith('@lid') && phoneJid) {
      ctx.lidToJid.set(rawId, phoneJid);
    }

    if (bestName && !isPlaceholderName(bestName, rawId || phoneJid || '')) {
      for (const k of [rawId, rawLid, phoneJid]) {
        if (!k) continue;
        // Prefer saved address-book c.name over notify
        if (c.name || !ctx.contactNames.has(k)) {
          ctx.contactNames.set(k, bestName);
        }
      }
    }

    // Merge any existing @lid chat into its canonical phone JID chat
    const lidKey = rawLid || (rawId && rawId.endsWith('@lid') ? rawId : null);
    if (lidKey && phoneJid && ctx.chats.has(lidKey) && lidKey !== phoneJid) {
      const lidChat = ctx.chats.get(lidKey);
      const target = ctx.chats.get(phoneJid);
      if (target) {
        const seen = new Set(target.messages.map((m) => m.id));
        for (const m of lidChat.messages || []) {
          if (!seen.has(m.id)) target.messages.push(m);
        }
        target.messages.sort((a, b) => (a.tsMs || 0) - (b.tsMs || 0));
        if (target.messages.length > 200) target.messages = target.messages.slice(-200);
        if ((lidChat.updatedMs || 0) > (target.updatedMs || 0) && lidChat.lastMessage !== 'Synced chat') {
          target.lastMessage = lidChat.lastMessage;
          target.summary = lidChat.summary;
          target.timestamp = lidChat.timestamp;
          target.updatedMs = lidChat.updatedMs;
        }
        if (bestName && isPlaceholderName(target.contact, phoneJid)) target.contact = bestName;
        const oldDbId = lidChat.id;
        ctx.chats.delete(lidKey);
        if (oldDbId && oldDbId !== target.id) deleteInboxItem(ctx.userId, oldDbId);
        upsertInboxItem(ctx.userId, target);
      } else {
        const oldDbId = lidChat.id;
        lidChat.id = ctx.profileId === 'default' ? phoneJid : `${ctx.profileId}::${phoneJid}`;
        lidChat.jid = phoneJid;
        if (bestName) lidChat.contact = bestName;
        ctx.chats.delete(lidKey);
        if (oldDbId && oldDbId !== lidChat.id) deleteInboxItem(ctx.userId, oldDbId);
        ctx.chats.set(phoneJid, lidChat);
        upsertInboxItem(ctx.userId, lidChat);
      }
    }

    // Retroactively update display name on existing chat
    for (const k of [phoneJid, rawId, rawLid]) {
      if (k && bestName && ctx.chats.has(k)) {
        const ch = ctx.chats.get(k);
        if (c.name || isPlaceholderName(ch.contact, k)) {
          ch.contact = bestName;
          upsertInboxItem(ctx.userId, ch);
        }
      }
    }
  }
}

function formatTime(ts) {
  if (!ts) return 'Just now';
  const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
  try {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Recent';
  }
}

function unwrapMessageContent(rawMsg) {
  let m = rawMsg?.message;
  if (!m) return null;
  for (let i = 0; i < 5; i++) {
    if (m.deviceSentMessage?.message) m = m.deviceSentMessage.message;
    else if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else break;
  }
  return m;
}

function extractText(msg) {
  const m = unwrapMessageContent(msg);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    m.templateButtonReplyMessage?.selectedDisplayText ||
    (m.imageMessage ? '[Image]' : '') ||
    (m.audioMessage ? '[Voice note]' : '') ||
    (m.videoMessage ? '[Video]' : '') ||
    (m.documentMessage ? `[Document: ${m.documentMessage.fileName || 'file'}]` : '') ||
    (m.stickerMessage ? '[Sticker]' : '') ||
    (m.locationMessage ? '[Location]' : '') ||
    (m.contactMessage ? `[Contact: ${m.contactMessage.displayName || 'vCard'}]` : '') ||
    ''
  ).trim();
}

async function processMediaAttachment(ctx, msg, jid, msgId, senderPrefix) {
  const m = unwrapMessageContent(msg);
  if (!ctx.downloadMedia || !m) return;
  const isVoice = Boolean(m.audioMessage);
  const isPdf = Boolean(
    m.documentMessage &&
      (String(m.documentMessage.mimetype || '').includes('pdf') ||
        String(m.documentMessage.fileName || '').toLowerCase().endsWith('.pdf'))
  );
  const isImage = Boolean(m.imageMessage);
  const isVideo = Boolean(m.videoMessage);

  if (!isVoice && !isPdf && !isImage && !isVideo) return;
  // Skip very large videos (>25MB) to keep sync fast
  if (isVideo && Number(m.videoMessage?.fileLength || 0) > 25 * 1024 * 1024) return;

  try {
    const mediaDir = getMediaDir(ctx.userId);
    fs.mkdirSync(mediaDir, { recursive: true });
    const wrappedForDownload = m === msg.message ? msg : { ...msg, message: m };
    const buf = await ctx.downloadMedia(wrappedForDownload, 'buffer', {});
    if (!buf || buf.length === 0) return;

    const safeMsgId = String(msgId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
    let mediaType = '';
    let mediaFile = '';
    let fileName = '';
    let extractedLabel = '';
    let mediaText = '';

    if (isVoice) {
      mediaFile = `${safeMsgId}.ogg`;
      mediaType = 'voice';
      fileName = 'Voice Note.ogg';
      const p = path.join(mediaDir, mediaFile);
      fs.writeFileSync(p, buf);

      // Save playable audio file to SQLite IMMEDIATELY so <audio> player shows up in <1s
      const chatImmediate = ctx.chats.get(jid);
      if (chatImmediate) {
        const entryImmediate = chatImmediate.messages.find((x) => x.id === msgId);
        if (entryImmediate) {
          entryImmediate.mediaType = 'voice';
          entryImmediate.mediaFile = mediaFile;
          entryImmediate.fileName = fileName;
          entryImmediate.transcript = 'Transcribing voice note…';
          entryImmediate.text = '';
        }
        chatImmediate.mediaType = 'voice';
        upsertInboxItem(ctx.userId, chatImmediate);
      }

      logAudit(ctx.userId, 'media', `Saved voice note (${mediaFile}); transcribing…`);
      const userLlmKey = getUserSettings(ctx.userId)?.llm?.apiKey || '';
      const res = await transcribeAudio(p, userLlmKey);
      if (res?.text) {
        mediaText = res.text;
        extractedLabel = `[Voice (${res.language}): "${res.text}"]`;
        const chatAfter = ctx.chats.get(jid);
        if (chatAfter) {
          const entryAfter = chatAfter.messages.find((x) => x.id === msgId);
          if (entryAfter) {
            entryAfter.transcript = res.text;
            entryAfter.language = res.language || '';
            entryAfter.text = '';
          }
          const fromMe = Boolean(msg.key?.fromMe);
          const formatted = fromMe ? `You: ${extractedLabel}` : `${senderPrefix}${extractedLabel}`;
          chatAfter.mediaType = 'voice';
          chatAfter.mediaText = mediaText;
          chatAfter.lastMessage = formatted;
          chatAfter.summary = formatted.slice(0, 140);
          upsertInboxItem(ctx.userId, chatAfter);
        }
        logAudit(ctx.userId, 'media', `Transcribed voice note (${res.language}): "${res.text.slice(0, 80)}"`);
      } else {
        const chatAfter = ctx.chats.get(jid);
        if (chatAfter) {
          const entryAfter = chatAfter.messages.find((x) => x.id === msgId);
          if (entryAfter) entryAfter.transcript = '(No speech detected)';
          upsertInboxItem(ctx.userId, chatAfter);
        }
      }
      return;
    } else if (isPdf) {
      mediaFile = `${safeMsgId}.pdf`;
      mediaType = 'pdf';
      fileName = m.documentMessage.fileName || 'document.pdf';
      const p = path.join(mediaDir, mediaFile);
      fs.writeFileSync(p, buf);
      logAudit(ctx.userId, 'media', `Extracting PDF text from ${fileName}…`);
      const text = await extractPdfText(p);
      if (text) {
        mediaText = text;
        extractedLabel = `[PDF: ${fileName}] ${text.slice(0, 260)}`;
      } else {
        extractedLabel = `[PDF: ${fileName}]`;
      }
    } else if (isImage) {
      mediaFile = `${safeMsgId}.jpg`;
      mediaType = 'image';
      fileName = 'image.jpg';
      const p = path.join(mediaDir, mediaFile);
      fs.writeFileSync(p, buf);
      const text = await extractImageOcr(p);
      const caption = m.imageMessage.caption ? `${m.imageMessage.caption}` : '';
      if (text) {
        mediaText = text;
      }
      // Keep the visible bubble clean (caption only, never raw OCR gibberish)
      extractedLabel = caption || '';
    } else if (isVideo) {
      mediaFile = `${safeMsgId}.mp4`;
      mediaType = 'video';
      fileName = 'video.mp4';
      const p = path.join(mediaDir, mediaFile);
      fs.writeFileSync(p, buf);
      extractedLabel = m.videoMessage?.caption ? `${m.videoMessage.caption}` : '';
    }

    if (!mediaFile) return;

    const chat = ctx.chats.get(jid);
    if (chat) {
      const fromMe = Boolean(msg.key?.fromMe);
      const labelToShow = extractedLabel;
      const previewSummary = extractedLabel || `[${mediaType === 'image' ? 'Image' : mediaType.toUpperCase()}]`;
      const formatted = fromMe ? `You: ${previewSummary}` : `${senderPrefix}${previewSummary}`;
      const entry = chat.messages.find((x) => x.id === msgId);
      if (entry) {
        entry.text = labelToShow;
        entry.mediaType = mediaType;
        entry.mediaFile = mediaFile;
        entry.fileName = fileName;
      }
      chat.mediaType = mediaType;
      chat.mediaText = mediaText;
      chat.lastMessage = formatted;
      chat.summary = formatted.slice(0, 140);
      upsertInboxItem(ctx.userId, chat);
      logAudit(ctx.userId, 'media', `Saved ${mediaType} (${mediaFile}) from ${chat.contact}`);
    }
  } catch (err) {
    logAudit(ctx.userId, 'media', `Media extraction failed: ${err.message}`, 'ERROR');
  }
}

function upsertMessage(ctx, msg) {
  const rawJid = msg?.key?.remoteJid;
  if (!rawJid || rawJid === 'status@broadcast' || rawJid.endsWith('@newsletter')) return;
  const jid = canonicalizeJid(ctx, rawJid, msg?.key?.remoteJidAlt);
  const text = extractText(msg);
  if (!text) return;

  const fromMe = Boolean(msg.key?.fromMe);
  const ts = msg.messageTimestamp || Math.floor(Date.now() / 1000);
  const tsMs = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
  const pushName = !fromMe ? (msg.pushName || '') : '';
  if (pushName && !jid.endsWith('@g.us') && !ctx.contactNames.has(jid)) {
    ctx.contactNames.set(jid, pushName);
  }
  const senderPrefix = jid.endsWith('@g.us') && !fromMe && pushName ? `${pushName}: ` : '';

  const existing = ctx.chats.get(jid) || {
    id: ctx.profileId === 'default' ? jid : `${ctx.profileId}::${jid}`,
    jid,
    channel: 'whatsapp',
    accountId: ctx.profileId,
    contact: resolveDisplayName(ctx, jid, jid.endsWith('@g.us') ? '' : pushName),
    unread: !fromMe,
    timestamp: formatTime(ts),
    summary: text.slice(0, 120),
    lastMessage: fromMe ? `You: ${text}` : `${senderPrefix}${text}`,
    mediaType: '',
    mediaText: '',
    messages: [],
    updatedMs: tsMs,
  };

  const betterName = resolveDisplayName(ctx, jid, jid.endsWith('@g.us') ? '' : pushName);
  if (!isPlaceholderName(betterName, jid) && isPlaceholderName(existing.contact, jid)) {
    existing.contact = betterName;
  }

  if (existing.lastMessage === 'Synced chat' || tsMs >= (existing.updatedMs || 0)) {
    existing.unread = !fromMe;
    existing.timestamp = formatTime(ts);
    existing.lastMessage = fromMe ? `You: ${text}` : `${senderPrefix}${text}`;
    existing.summary = existing.lastMessage.slice(0, 120);
    existing.updatedMs = Math.max(tsMs, existing.updatedMs || 0);
  }

  const msgId = msg.key?.id || `m-${tsMs}`;
  if (!existing.messages.some((m) => m.id === msgId)) {
    existing.messages.push({
      id: msgId,
      fromMe,
      sender: fromMe ? 'You' : msg.pushName || existing.contact,
      text,
      timestamp: formatTime(ts),
      tsMs,
    });
    existing.messages.sort((a, b) => (a.tsMs || 0) - (b.tsMs || 0));
    if (existing.messages.length > 200) existing.messages = existing.messages.slice(-200);
  }

  ctx.chats.set(jid, existing);
  ctx.state.lastSync = new Date().toISOString();
  upsertInboxItem(ctx.userId, existing);

  if (jid.endsWith('@g.us') && ctx.sock && existing.contact === cleanPhoneFromJid(jid)) {
    ctx.sock
      .groupMetadata(jid)
      .then((meta) => {
        if (meta?.subject && ctx.chats.has(jid)) {
          ctx.chats.get(jid).contact = meta.subject;
          upsertInboxItem(ctx.userId, ctx.chats.get(jid));
        }
      })
      .catch(() => {});
  }

  const unwrapped = unwrapMessageContent(msg);
  const hasMedia = Boolean(unwrapped && (unwrapped.audioMessage || unwrapped.documentMessage || unwrapped.imageMessage || unwrapped.videoMessage));
  if (hasMedia) {
    // Store raw Baileys media descriptor for on-demand hydration when user opens older chats
    if (ctx.rawMediaMsgs.size > 2000) {
      const oldestKey = ctx.rawMediaMsgs.keys().next().value;
      if (oldestKey) ctx.rawMediaMsgs.delete(oldestKey);
    }
    ctx.rawMediaMsgs.set(msgId, { msg, jid, msgId, senderPrefix });

    // Pre-download recent 30-day media (up to 60 items per boot) + all live messages
    const isLiveNow = Date.now() - tsMs < 10 * 60 * 1000;
    const isRecentMonth = Date.now() - tsMs < 30 * 24 * 60 * 60 * 1000;
    if (ctx.sock && (isLiveNow || (isRecentMonth && ctx.mediaDownloadsCount < 60))) {
      if (!isLiveNow) ctx.mediaDownloadsCount += 1;
      processMediaAttachment(ctx, msg, jid, msgId, senderPrefix).catch(() => {});
    }
  }
}

async function startWhatsApp(userId, profileId = 'default', label = null) {
  const prof = sanitizeId(profileId);
  const ctx = getSessionCtx(userId, prof, label);
  if (ctx.starting) return getWhatsAppStatus(userId, prof);
  if (ctx.sock && (ctx.state.status === 'connected' || ctx.state.status === 'qr_ready')) {
    return getWhatsAppStatus(userId, prof);
  }

  ctx.starting = true;
  ctx.state.status = 'connecting';
  ctx.state.lastError = null;
  upsertWhatsAppProfile(userId, { id: prof, label: ctx.label });

  try {
    const baileys = await import('@whiskeysockets/baileys');
    const makeWASocket = baileys.makeWASocket || baileys.default;
    const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage } = baileys;
    ctx.downloadMedia = downloadMediaMessage;

    const authDir = getAuthDir(userId, prof);
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const sock = makeWASocket({
      auth: state,
      version,
      logger: pino({ level: 'silent' }),
      browser: ['Lumus Desktop', 'Chrome', '1.0.0'],
      syncFullHistory: true,
      markOnlineOnConnect: false,
    });
    ctx.sock = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          ctx.state.qrDataUrl = await QRCode.toDataURL(qr, {
            width: 260,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' },
          });
          ctx.state.qrUpdatedAt = new Date().toISOString();
          ctx.state.status = 'qr_ready';
          logAudit(userId, 'whatsapp', 'Live QR code ready to scan');
        } catch (e) {
          ctx.state.lastError = `QR render error: ${e.message}`;
        }
      }

      if (connection === 'open') {
        if (ctx.reconnectTimer) {
          clearTimeout(ctx.reconnectTimer);
          ctx.reconnectTimer = null;
        }
        ctx.reconnectAttempts = 0;
        ctx.state.status = 'connected';
        ctx.state.qrDataUrl = null;
        ctx.state.phone = cleanPhoneFromJid(sock?.user?.id);
        ctx.state.name = sock?.user?.name || null;
        ctx.state.lastSync = new Date().toISOString();
        ctx.state.lastError = null;
        ctx.state.reconnectAttempts = 0;
        upsertWhatsAppProfile(userId, { id: prof, label: ctx.label, phone: ctx.state.phone || '', name: ctx.state.name || '' });
        logAudit(userId, 'whatsapp', `[${ctx.label}] Connected as +${ctx.state.phone} (${ctx.chats.size} cached chats)`);

        sock
          .groupFetchAllParticipating()
          .then((groups) => {
            let resolved = 0;
            for (const [gjid, meta] of Object.entries(groups || {})) {
              if (meta?.subject && ctx.chats.has(gjid)) {
                ctx.chats.get(gjid).contact = meta.subject;
                upsertInboxItem(userId, ctx.chats.get(gjid));
                resolved++;
              }
            }
            if (resolved > 0) logAudit(userId, 'whatsapp', `Resolved ${resolved} group names`);
          })
          .catch(() => {});
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        const replaced = statusCode === DisconnectReason.connectionReplaced;
        ctx.sock = null;
        ctx.starting = false;
        ctx.state.lastDisconnectedAt = new Date().toISOString();
        if (ctx.reconnectTimer) {
          clearTimeout(ctx.reconnectTimer);
          ctx.reconnectTimer = null;
        }

        if (loggedOut) {
          ctx.reconnectAttempts = 0;
          ctx.state = {
            status: 'disconnected',
            phone: null,
            name: null,
            qrDataUrl: null,
            qrUpdatedAt: null,
            lastError: 'Logged out from phone',
            lastSync: null,
            lastDisconnectedAt: new Date().toISOString(),
            reconnectAttempts: 0,
          };
          ctx.chats.clear();
          clearInboxChannel(userId, 'whatsapp', prof);
          fs.rmSync(authDir, { recursive: true, force: true });
          logAudit(userId, 'whatsapp', `[${ctx.label}] Logged out from phone; cleared auth & inbox`, 'WARN');
        } else if (replaced) {
          ctx.reconnectAttempts = 0;
          ctx.state.status = 'disconnected';
          ctx.state.reconnectAttempts = 0;
          ctx.state.lastError = 'WhatsApp session replaced by another device — reconnect in Setup if needed.';
          logAudit(userId, 'whatsapp', `[${ctx.label}] Connection replaced by another session; paused auto-reconnect`, 'WARN');
        } else {
          ctx.reconnectAttempts += 1;
          ctx.state.reconnectAttempts = ctx.reconnectAttempts;
          ctx.state.status = 'connecting';
          const baseDelay = Math.min(60000, 3000 * Math.pow(2, Math.min(ctx.reconnectAttempts - 1, 4)));
          const jitter = Math.floor(Math.random() * 1500);
          const delayMs = baseDelay + jitter;
          ctx.state.lastError = `${lastDisconnect?.error?.message || 'Disconnected'} — auto-reconnecting in ${Math.round(delayMs / 1000)}s (attempt #${ctx.reconnectAttempts})`;
          logAudit(userId, 'whatsapp', `[${ctx.label}] Disconnected (code ${statusCode || 'unknown'}); backoff reconnect #${ctx.reconnectAttempts} in ${delayMs}ms`, 'WARN');
          ctx.reconnectTimer = setTimeout(() => {
            ctx.reconnectTimer = null;
            startWhatsApp(userId, prof).catch(() => {});
          }, delayMs);
        }
      }
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      registerContacts(ctx, contacts);
    });

    sock.ev.on('contacts.update', (contacts) => {
      registerContacts(ctx, contacts);
    });

    sock.ev.on('messaging-history.set', ({ messages, chats, contacts }) => {
      // 1. Register all contacts & @lid -> @s.whatsapp.net mappings FIRST so names resolve immediately
      registerContacts(ctx, contacts);

      // 2. Register chat names / LIDs and extract embedded chat.messages from Baileys v7 history payload
      let embeddedCount = 0;
      if (Array.isArray(chats)) {
        for (const c of chats) {
          if (!c.id || c.id === 'status@broadcast' || c.id.endsWith('@newsletter')) continue;
          const canon = canonicalizeJid(ctx, c.id, c.pnJid || c.lidJid);
          const chatName = (c.name || c.notify || '').trim();
          if (chatName && !isPlaceholderName(chatName, canon)) {
            ctx.contactNames.set(canon, chatName);
          }
          if (Array.isArray(c.messages)) {
            for (const entry of c.messages) {
              const rawMsg = entry?.message || entry;
              if (rawMsg && rawMsg.key) {
                upsertMessage(ctx, rawMsg);
                embeddedCount++;
              }
            }
          }
        }
      }

      // 3. Process top-level history messages
      if (Array.isArray(messages)) {
        for (const m of messages) upsertMessage(ctx, m);
      }

      // 4. Refresh display names on all synced chats
      if (Array.isArray(chats)) {
        for (const c of chats) {
          if (!c.id || c.id === 'status@broadcast' || c.id.endsWith('@newsletter')) continue;
          const canon = canonicalizeJid(ctx, c.id, c.pnJid || c.lidJid);
          if (ctx.chats.has(canon)) {
            const ch = ctx.chats.get(canon);
            const better = resolveDisplayName(ctx, canon, c.name || c.notify || '');
            if (!isPlaceholderName(better, canon)) {
              ch.contact = better;
            }
            if (c.unreadCount && c.unreadCount > 0) ch.unread = true;
            upsertInboxItem(userId, ch);
          }
        }
      }

      logAudit(
        userId,
        'whatsapp',
        `History synced (${contacts?.length || 0} contacts, ${chats?.length || 0} chats, ${(messages?.length || 0) + embeddedCount} messages)`
      );
    });

    sock.ev.on('messages.upsert', ({ messages }) => {
      if (!Array.isArray(messages)) return;
      for (const m of messages) upsertMessage(ctx, m);
    });
  } catch (err) {
    ctx.state.status = 'disconnected';
    ctx.state.lastError = err.message;
    logAudit(userId, 'whatsapp', `Start failed: ${err.message}`, 'ERROR');
  } finally {
    ctx.starting = false;
  }

  return getWhatsAppStatus(userId, prof);
}

async function waitForQR(userId, timeoutMs = 15000, profileId = 'default', label = null) {
  const prof = sanitizeId(profileId);
  await startWhatsApp(userId, prof, label);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ctx = getSessionCtx(userId, prof);
    if (ctx.state.status === 'qr_ready' && ctx.state.qrDataUrl) return getWhatsAppStatus(userId, prof);
    if (ctx.state.status === 'connected') return getWhatsAppStatus(userId, prof);
    if (ctx.state.status === 'disconnected' && ctx.state.lastError) return getWhatsAppStatus(userId, prof);
    await new Promise((r) => setTimeout(r, 300));
  }
  return getWhatsAppStatus(userId, prof);
}

async function disconnectWhatsApp(userId, profileId = 'default') {
  const prof = sanitizeId(profileId);
  const ctx = getSessionCtx(userId, prof);
  if (ctx.reconnectTimer) {
    clearTimeout(ctx.reconnectTimer);
    ctx.reconnectTimer = null;
  }
  ctx.reconnectAttempts = 0;
  try {
    if (ctx.sock) {
      await ctx.sock.logout().catch(() => {});
      ctx.sock.end?.();
    }
  } finally {
    ctx.sock = null;
    ctx.starting = false;
    ctx.chats.clear();
    clearInboxChannel(userId, 'whatsapp', prof);
    fs.rmSync(getAuthDir(userId, prof), { recursive: true, force: true });
    if (prof !== 'default') {
      deleteWhatsAppProfile(userId, prof);
      sessions.delete(sessionKey(userId, prof));
    } else {
      ctx.state = {
        id: 'default',
        label: ctx.label,
        status: 'disconnected',
        phone: null,
        name: null,
        qrDataUrl: null,
        qrUpdatedAt: null,
        lastError: null,
        lastSync: null,
        lastDisconnectedAt: null,
        reconnectAttempts: 0,
      };
    }
    logAudit(userId, 'whatsapp', `[${ctx.label}] Disconnected and unlinked WhatsApp session`);
  }
  return getWhatsAppStatus(userId);
}

function resolveJid(ctx, target) {
  if (!target) return null;
  const raw = String(target).trim();
  if (raw.includes('@')) {
    const [left, right] = raw.split('@');
    return `${left.replace(/^\+/, '')}@${right}`;
  }

  const lower = raw.toLowerCase();
  for (const chat of ctx.chats.values()) {
    if (
      chat.contact.toLowerCase() === lower ||
      chat.contact.toLowerCase().includes(lower) ||
      cleanPhoneFromJid(chat.jid) === raw.replace(/\D/g, '')
    ) {
      return chat.jid;
    }
  }

  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 10) return `${digits}@s.whatsapp.net`;
  return null;
}

async function ensureConnected(userId, ctx, timeoutMs = 12000) {
  if (ctx.sock && ctx.state.status === 'connected') return;

  const hasCreds = fs.existsSync(path.join(getAuthDir(userId, ctx.profileId), 'creds.json'));
  const inProgress = ctx.starting || ctx.state.status === 'connecting' || ctx.state.status === 'reconnecting';
  if (!hasCreds && !inProgress) {
    throw new Error('WhatsApp is not connected. Scan the QR code in Setup first.');
  }

  if (!inProgress && hasCreds) {
    startWhatsApp(userId, ctx.profileId).catch(() => {});
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (ctx.sock && ctx.state.status === 'connected') return;
    if (ctx.state.status === 'qr_ready' || ctx.state.lastError === 'Logged out from phone') {
      throw new Error('WhatsApp session requires QR scan in Setup.');
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('WhatsApp is reconnecting — please retry in a few seconds.');
}

async function sendWithRetry(userId, ctx, jid, payload) {
  return enqueueOutboundSend(ctx, async () => {
    let lastErr;
    for (let attempt = 0; attempt < 2; attempt++) {
      await ensureConnected(userId, ctx);
      try {
        return await ctx.sock.sendMessage(jid, payload);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err || '').toLowerCase();
        const transient =
          !ctx.sock ||
          ctx.state.status !== 'connected' ||
          msg.includes('connection') ||
          msg.includes('closed') ||
          msg.includes('timeout') ||
          msg.includes('econnreset') ||
          msg.includes('stream');
        if (!transient || attempt === 1) throw err;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    throw lastErr;
  });
}

async function sendWhatsAppMessage(userId, jidOrContact, text, profileId = null) {
  const ctx = findSessionForSend(userId, jidOrContact, profileId);
  await ensureConnected(userId, ctx);
  const jid = resolveJid(ctx, jidOrContact);
  if (!jid) {
    throw new Error(`Could not resolve WhatsApp contact "${jidOrContact}".`);
  }
  await sendWithRetry(userId, ctx, jid, { text });

  const existing = ctx.chats.get(jid) || {
    id: jid,
    jid,
    channel: 'whatsapp',
    contact: cleanPhoneFromJid(jid),
    unread: false,
    timestamp: 'Just now',
    summary: `You: ${text}`,
    lastMessage: `You: ${text}`,
    mediaType: '',
    mediaText: '',
    messages: [],
    updatedMs: Date.now(),
  };
  existing.unread = false;
  existing.lastMessage = `You: ${text}`;
  existing.summary = existing.lastMessage.slice(0, 120);
  existing.timestamp = 'Just now';
  existing.updatedMs = Date.now();
  existing.messages.push({ id: `sent-${Date.now()}`, fromMe: true, sender: 'You', text, timestamp: 'Just now' });
  ctx.chats.set(jid, existing);
  upsertInboxItem(userId, existing);

  logAudit(userId, 'whatsapp', `Sent message to ${existing.contact} (${jid})`);
  return { ok: true, jid };
}

const { resolveApprovedPath } = require('./workspace_files');

const MIME_MAP = {
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

async function sendWhatsAppFile(userId, jidOrContact, filePath, caption = '', profileId = null) {
  const ctx = findSessionForSend(userId, jidOrContact, profileId);
  await ensureConnected(userId, ctx);
  const jid = resolveJid(ctx, jidOrContact);
  if (!jid) {
    throw new Error(`Could not resolve WhatsApp contact "${jidOrContact}".`);
  }
  const resolved = resolveApprovedPath(userId, filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Attachment not found: ${resolved}`);
  }
  const ext = path.extname(resolved).toLowerCase();
  const fileName = path.basename(resolved);
  const mimetype = MIME_MAP[ext] || 'application/octet-stream';

  await sendWithRetry(userId, ctx, jid, {
    document: fs.readFileSync(resolved),
    fileName,
    mimetype,
    caption: caption || undefined,
  });

  logAudit(userId, 'whatsapp', `Sent file "${fileName}" to ${jid}`);
  return { ok: true, jid, fileName };
}

async function sendWhatsAppMediaBuffer(userId, jidOrContact, { buffer, fileName, mimeType, caption = '' }, profileId = null) {
  const ctx = findSessionForSend(userId, jidOrContact, profileId);
  await ensureConnected(userId, ctx);
  const jid = resolveJid(ctx, jidOrContact);
  if (!jid) throw new Error(`Could not resolve WhatsApp contact "${jidOrContact}".`);

  const isImg = String(mimeType || '').startsWith('image/');
  const payload = isImg
    ? { image: buffer, caption: caption || undefined }
    : { document: buffer, fileName: fileName || 'attachment', mimetype: mimeType || 'application/octet-stream', caption: caption || undefined };

  await sendWithRetry(userId, ctx, jid, payload);

  // Save sent media locally so it renders immediately in Thread View
  const safeId = `sent-${Date.now()}`;
  const ext = path.extname(fileName || '') || (isImg ? '.jpg' : '.bin');
  const savedName = `${safeId}${ext}`;
  const mediaDir = getMediaDir(userId);
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(path.join(mediaDir, savedName), buffer);

  const existing = ctx.chats.get(jid);
  if (existing) {
    const label = caption || (isImg ? '' : `[File: ${fileName}]`);
    existing.unread = false;
    existing.lastMessage = `You: ${caption || `[${isImg ? 'Image' : fileName}]`}`;
    existing.summary = existing.lastMessage.slice(0, 120);
    existing.timestamp = 'Just now';
    existing.updatedMs = Date.now();
    existing.messages.push({
      id: safeId,
      fromMe: true,
      sender: 'You',
      text: label,
      mediaType: isImg ? 'image' : ext.toLowerCase() === '.pdf' ? 'pdf' : 'file',
      mediaFile: savedName,
      fileName: fileName || savedName,
      timestamp: 'Just now',
    });
    upsertInboxItem(userId, existing);
  }
  logAudit(userId, 'whatsapp', `Sent ${isImg ? 'image' : 'file'} "${fileName}" to ${jid}`);
  return { ok: true, jid, fileName };
}

function getWhatsAppStatus(userId, activeProfileId = null) {
  const dbProfiles = listWhatsAppProfiles(userId);
  const profileIds = new Set(['default', ...dbProfiles.map((p) => p.id)]);
  for (const k of sessions.keys()) {
    if (k.startsWith(`${userId}::`)) profileIds.add(k.split('::')[1]);
  }
  const profiles = [];
  for (const pid of profileIds) {
    const c = getSessionCtx(userId, pid);
    profiles.push({
      ...c.state,
      id: pid,
      label: c.label,
      mode: 'live-baileys',
      chatCount: c.chats.size,
    });
  }
  const target =
    (activeProfileId && profiles.find((p) => p.id === sanitizeId(activeProfileId))) ||
    profiles.find((p) => p.status === 'qr_ready') ||
    profiles.find((p) => p.status === 'connected') ||
    profiles[0];
  const connectedCount = profiles.filter((p) => p.status === 'connected').length;
  const totalChats = profiles.reduce((s, p) => s + (p.chatCount || 0), 0);
  return {
    ...target,
    connectedCount,
    chatCount: totalChats,
    profiles,
  };
}

function restoreSavedSessions(userIds) {
  for (const uid of userIds) {
    const dbProfiles = listWhatsAppProfiles(uid);
    const ids = new Set(['default', ...dbProfiles.map((p) => p.id)]);
    for (const pid of ids) {
      if (fs.existsSync(path.join(getAuthDir(uid, pid), 'creds.json'))) {
        startWhatsApp(uid, pid).catch(() => {});
      }
    }
  }
}

async function hydrateChatMedia(userId, jid, profileId = 'default', maxNow = 15) {
  const ctx = getSessionCtx(userId, profileId || 'default');
  if (!ctx.sock || !jid) return 0;
  const chat = ctx.chats.get(jid);
  if (!chat || !Array.isArray(chat.messages)) return 0;

  const missing = [];
  // Hydrate newest missing media first so visible bottom messages load immediately
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const m = chat.messages[i];
    if (!m.mediaFile && ctx.rawMediaMsgs.has(m.id)) {
      missing.push(ctx.rawMediaMsgs.get(m.id));
      if (missing.length >= maxNow) break;
    }
  }
  if (missing.length === 0) return 0;

  // Download up to 4 concurrently
  let done = 0;
  for (let i = 0; i < missing.length; i += 4) {
    const batch = missing.slice(i, i + 4);
    await Promise.all(
      batch.map(async (item) => {
        try {
          await processMediaAttachment(ctx, item.msg, item.jid, item.msgId, item.senderPrefix);
          done++;
        } catch {
          // ignore individual media download expiry
        }
      })
    );
  }
  return done;
}

module.exports = {
  startWhatsApp,
  waitForQR,
  disconnectWhatsApp,
  sendWhatsAppMessage,
  sendWhatsAppFile,
  sendWhatsAppMediaBuffer,
  getWhatsAppStatus,
  restoreSavedSessions,
  hydrateChatMedia,
};
