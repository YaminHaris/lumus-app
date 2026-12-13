const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const { logAudit, upsertInboxItem, clearInboxChannel } = require('./db');
const { isPrivateHost } = require('./security');

const ALLOWED_MAIL_PORTS = new Set([993, 465, 587]);

function assertSafeMailHost(host, port) {
  if (!host || isPrivateHost(host)) {
    throw new Error('Blocked unsafe mail host (private/loopback addresses are not permitted).');
  }
  if (!ALLOWED_MAIL_PORTS.has(Number(port))) {
    throw new Error('Only standard encrypted mail ports (993, 465, 587) are permitted.');
  }
}

const PRESETS = {
  gmail: { imapHost: 'imap.gmail.com', imapPort: 993, smtpHost: 'smtp.gmail.com', smtpPort: 465, smtpSecure: true },
  zoho: { imapHost: 'imap.zoho.in', imapPort: 993, smtpHost: 'smtp.zoho.in', smtpPort: 465, smtpSecure: true },
  outlook: { imapHost: 'outlook.office365.com', imapPort: 993, smtpHost: 'smtp.office365.com', smtpPort: 587, smtpSecure: false },
};

function resolveMailConfig(cfg) {
  const preset = PRESETS[cfg.provider] || {};
  return {
    provider: cfg.provider || 'zoho',
    address: String(cfg.address || '').trim(),
    password: String(cfg.password || '').trim(),
    imapHost: String(cfg.imapHost || preset.imapHost || '').trim(),
    imapPort: Number(cfg.imapPort || preset.imapPort || 993),
    smtpHost: String(cfg.smtpHost || preset.smtpHost || '').trim(),
    smtpPort: Number(cfg.smtpPort || preset.smtpPort || 465),
    smtpSecure:
      cfg.smtpSecure !== undefined
        ? Boolean(cfg.smtpSecure)
        : preset.smtpSecure !== undefined
        ? preset.smtpSecure
        : Number(cfg.smtpPort || preset.smtpPort || 465) === 465,
  };
}

function formatTime(dateVal) {
  try {
    return new Date(dateVal).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Recent';
  }
}

async function syncEmailsImap(userId, rawCfg, limit = 15, accountId = '') {
  const cfg = resolveMailConfig(rawCfg);
  if (!cfg.address || !cfg.password) {
    throw new Error('Email address and password are required.');
  }
  if (!cfg.imapHost) {
    throw new Error('IMAP host is required.');
  }
  assertSafeMailHost(cfg.imapHost, cfg.imapPort);

  const client = new ImapFlow({
    host: cfg.imapHost,
    port: cfg.imapPort,
    secure: cfg.imapPort === 993,
    auth: { user: cfg.address, pass: cfg.password },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    const fetched = [];
    try {
      const total = client.mailbox.exists || 0;
      if (total > 0) {
        const startSeq = Math.max(1, total - limit + 1);
        for await (const msg of client.fetch(`${startSeq}:${total}`, { envelope: true, flags: true, uid: true })) {
          const fromObj = msg.envelope?.from?.[0];
          const senderName = fromObj?.name || fromObj?.address || 'Unknown Sender';
          const senderEmail = fromObj?.address || '';
          const subject = msg.envelope?.subject || '(No Subject)';
          const date = msg.envelope?.date ? new Date(msg.envelope.date) : new Date();
          const unread = !msg.flags?.has('\\Seen');

          const item = {
            id: `em-${msg.uid}`,
            channel: 'email',
            contact: senderName,
            email: senderEmail,
            subject,
            jid: '',
            unread,
            timestamp: formatTime(date),
            summary: `${subject} — ${senderEmail}`,
            lastMessage: `Subject: ${subject} (From: ${senderEmail})`,
            mediaType: '',
            mediaText: '',
            messages: [],
            updatedMs: date.getTime(),
          };
          fetched.push(item);
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();

    clearInboxChannel(userId, 'email', accountId || null);
    for (const item of fetched) {
      if (accountId) {
        item.accountId = accountId;
        item.id = `${accountId}::${item.id}`;
      }
      upsertInboxItem(userId, item);
    }
    logAudit(userId, 'email', `Synced ${fetched.length} emails via IMAP (${cfg.address})`);
    return fetched;
  } catch (err) {
    try {
      client.close();
    } catch {
      // ignore
    }
    const cleanMsg = err.responseText || err.message || 'IMAP login failed';
    logAudit(userId, 'email', `IMAP sync failed: ${cleanMsg}`, 'ERROR');
    throw new Error(`Email login/sync failed: ${cleanMsg}`);
  }
}

const fs = require('fs');
const path = require('path');
const { resolveApprovedPath } = require('./workspace_files');

async function sendEmailSmtp(
  userId,
  rawCfg,
  { to, subject, text, attachmentPath = null, attachmentBuffer = null, attachmentName = null }
) {
  const cfg = resolveMailConfig(rawCfg);
  if (!cfg.address || !cfg.password || !cfg.smtpHost) {
    throw new Error('Email is not connected.');
  }
  if (!to || !String(to).includes('@')) {
    throw new Error(`Invalid recipient email: "${to}"`);
  }
  assertSafeMailHost(cfg.smtpHost, cfg.smtpPort);

  const mailOptions = {
    from: cfg.address,
    to: String(to).trim(),
    subject: subject || 'Follow-up',
    text: String(text || ''),
  };

  if (attachmentBuffer) {
    mailOptions.attachments = [{ filename: attachmentName || 'attachment', content: attachmentBuffer }];
  } else if (attachmentPath) {
    const resolved = resolveApprovedPath(userId, attachmentPath);
    if (!fs.existsSync(resolved)) throw new Error(`Attachment not found: ${resolved}`);
    mailOptions.attachments = [{ filename: path.basename(resolved), path: resolved }];
  }

  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    auth: { user: cfg.address, pass: cfg.password },
  });

  const info = await transporter.sendMail(mailOptions);

  logAudit(userId, 'email', `Sent email via SMTP to ${to}${attachmentBuffer || attachmentPath ? ` (attached: ${attachmentName || path.basename(attachmentPath)})` : ''}`);
  return { ok: true, messageId: info.messageId };
}

module.exports = {
  PRESETS,
  resolveMailConfig,
  syncEmailsImap,
  sendEmailSmtp,
};
