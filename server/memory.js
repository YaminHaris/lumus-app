const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const LOG_FILE = path.join(DATA_DIR, 'activity.log');
const MEMORY_FILE = path.join(DATA_DIR, 'memory.md');
const INBOX_FILE = path.join(DATA_DIR, 'inbox_cache.json');

const DEFAULT_MEMORY = `# Lumus Workspace Memory

## Company & Context
- Workspace initialized. Add key clients, tone preferences, pricing rules, or follow-up policies here.

## Learned Notes
`;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function logActivity(category, message, level = 'INFO') {
  ensureDir();
  const entry = {
    time: new Date().toISOString(),
    level,
    category,
    message: String(message),
  };
  try {
    fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n', 'utf8');
  } catch {
    // ignore disk log errors
  }
  return entry;
}

function getRecentLogs(limit = 50) {
  ensureDir();
  if (!fs.existsSync(LOG_FILE)) return [];
  try {
    const lines = fs
      .readFileSync(LOG_FILE, 'utf8')
      .split('\n')
      .filter(Boolean);
    return lines
      .slice(-limit)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { time: '', level: 'INFO', category: 'raw', message: line };
        }
      })
      .reverse();
  } catch {
    return [];
  }
}

function loadMemory() {
  ensureDir();
  if (!fs.existsSync(MEMORY_FILE)) {
    fs.writeFileSync(MEMORY_FILE, DEFAULT_MEMORY, 'utf8');
    return DEFAULT_MEMORY;
  }
  try {
    return fs.readFileSync(MEMORY_FILE, 'utf8');
  } catch {
    return DEFAULT_MEMORY;
  }
}

function saveMemory(content) {
  ensureDir();
  fs.writeFileSync(MEMORY_FILE, String(content || ''), 'utf8');
  logActivity('memory', 'Workspace memory updated');
}

function appendMemory(note) {
  const current = loadMemory().trimEnd();
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const updated = `${current}\n- [${stamp}] ${String(note).trim()}\n`;
  saveMemory(updated);
  return updated;
}

function loadInboxCache() {
  ensureDir();
  if (!fs.existsSync(INBOX_FILE)) return { whatsapp: {}, email: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(INBOX_FILE, 'utf8'));
    return {
      whatsapp: parsed.whatsapp || {},
      email: parsed.email || {},
    };
  } catch {
    return { whatsapp: {}, email: {} };
  }
}

function saveInboxChannel(channel, recordsObj) {
  ensureDir();
  const current = loadInboxCache();
  current[channel] = recordsObj;
  fs.writeFileSync(INBOX_FILE, JSON.stringify(current, null, 2), 'utf8');
}

module.exports = {
  logActivity,
  getRecentLogs,
  loadMemory,
  saveMemory,
  appendMemory,
  loadInboxCache,
  saveInboxChannel,
};
