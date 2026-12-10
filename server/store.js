const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'workspace.json');

const DEFAULT_STATE = {
  workspace: {
    name: 'Lumus Live Workspace',
    role: 'Ambient Ops Copilot',
  },
  llm: {
    provider: 'agy',
    model: 'Gemini 4 Hydrogen (Low)',
    baseUrl: 'local-agy-cli',
    apiKey: 'agy',
  },
  connections: {
    email: {
      status: 'disconnected',
      authMode: 'none', // none | google_oauth | imap
      provider: 'gmail',
      address: '',
      password: '',
      imapHost: 'imap.gmail.com',
      imapPort: 993,
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      lastSync: null,
      emailCount: 0,
      googleOAuth: {
        clientId: '',
        clientSecret: '',
        accessToken: '',
        refreshToken: '',
        expiryMs: 0,
      },
    },
  },
  threads: [
    {
      id: 't-live-ops',
      title: 'Live WhatsApp, Email & Ops Copilot',
      workspace: 'Live Ops',
      updatedAt: new Date().toISOString(),
      messages: [
        {
          id: 'm-1',
          role: 'assistant',
          content:
            'Live engine ready (**Baileys WhatsApp** + **Real IMAP/SMTP Email** + **Persistent Memory & Activity Logs** + **`agy` / Gemini API**).\n\n1. Open **Setup & API** to link WhatsApp (QR) or verify your Email (Gmail App Password / Zoho / Outlook / Custom IMAP).\n2. Open **Memory & Logs** in the top bar anytime to inspect live sync events or edit persistent workspace memory.',
          timestamp: new Date().toISOString(),
          proposedAction: null,
        },
      ],
    },
  ],
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadState() {
  ensureDir();
  if (!fs.existsSync(STATE_FILE)) {
    saveState(DEFAULT_STATE);
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    parsed.connections = parsed.connections || {};
    parsed.connections.email = { ...DEFAULT_STATE.connections.email, ...(parsed.connections.email || {}) };
    return parsed;
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }
}

function saveState(state) {
  ensureDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function maskKey(key) {
  if (!key) return '';
  if (key === 'agy') return 'agy-cli';
  if (key === 'ollama') return 'local-ollama';
  if (key.length < 8) return '••••••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function getPublicState(state, waStatus, liveInbox) {
  const em = state.connections.email || {};
  return {
    workspace: state.workspace,
    llm: {
      provider: state.llm.provider,
      model: state.llm.model,
      baseUrl: state.llm.baseUrl,
      hasKey: Boolean(state.llm.apiKey) || state.llm.provider === 'ollama' || state.llm.provider === 'agy',
      maskedKey: maskKey(state.llm.apiKey),
    },
    connections: {
      whatsapp: waStatus,
      email: {
        status: em.status || 'disconnected',
        authMode: em.authMode || 'none',
        provider: em.provider || 'gmail',
        address: em.address || '',
        imapHost: em.imapHost || '',
        smtpHost: em.smtpHost || '',
        lastSync: em.lastSync || null,
        emailCount: em.emailCount || 0,
        hasPassword: Boolean(em.password),
        hasGoogleOAuthConfig: Boolean(
          (em.googleOAuth?.clientId || process.env.GOOGLE_CLIENT_ID) &&
            (em.googleOAuth?.clientSecret || process.env.GOOGLE_CLIENT_SECRET)
        ),
        googleClientId: em.googleOAuth?.clientId || '',
      },
    },
    inbox: liveInbox || [],
    threads: state.threads,
  };
}

module.exports = {
  loadState,
  saveState,
  getPublicState,
};
