const { execFile } = require('child_process');
const path = require('path');
const { getMemory, appendMemory, logAudit } = require('./db');

const SYSTEM_PROMPT = `You are Lumus, an ambient operations copilot connected to the user's live WhatsApp, Email, PDF/image/voice extractions, and persistent workspace memory.
You help triage messages, summarize threads, read extracted PDFs/voice notes, remember key facts, and draft replies with strict human-in-the-loop safety.

When the user asks you to send or draft a WhatsApp message, append ONE JSON action block at the end:
<action>{"type":"draft_reply","channel":"whatsapp","jid":"optional_jid_if_known","contact":"Exact Contact Name or Phone","text":"Exact message text"}</action>

When the user asks you to send or draft an Email, append ONE JSON action block at the end:
<action>{"type":"draft_reply","channel":"email","to":"recipient@domain.com","contact":"Recipient Name","subject":"Email Subject","text":"Exact email body"}</action>

When the user shares a durable preference, client fact, or rule to remember, you may also append:
<memory>Short factual note to remember</memory>

Never claim a message/email was already sent—tell the user to click Approve & Send Live on the preview card. Keep responses concise and direct.`;

function extractDirectives(userId, text) {
  let cleanText = text;
  let proposedAction = null;

  const memMatch = cleanText.match(/<memory>([\s\S]*?)<\/memory>/);
  if (memMatch) {
    const note = memMatch[1].trim();
    if (note) appendMemory(userId, note);
    cleanText = cleanText.replace(/<memory>[\s\S]*?<\/memory>/g, '').trim();
  }

  const actionMatch = cleanText.match(/<action>([\s\S]*?)<\/action>/);
  if (actionMatch) {
    cleanText = cleanText.replace(/<action>[\s\S]*?<\/action>/, '').trim();
    try {
      const parsed = JSON.parse(actionMatch[1]);
      proposedAction = { ...parsed, status: 'pending', id: `act-${Date.now()}` };
    } catch {
      proposedAction = null;
    }
  }

  return { cleanText: cleanText.trim(), proposedAction };
}

async function callOpenAICompatible(llm, messages) {
  const baseUrl = (
    llm.baseUrl ||
    (llm.provider === 'ollama' ? 'http://localhost:11434/v1' : 'https://api.openai.com/v1')
  ).replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (llm.apiKey) headers.Authorization = `Bearer ${llm.apiKey}`;

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: llm.model || (llm.provider === 'ollama' ? 'qwen2.5:7b' : 'gpt-4o-mini'),
      messages,
      temperature: 0.3,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`LLM API error (${res.status}): ${errText.slice(0, 240)}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || 'No response returned.';
}

async function callAnthropic(llm, systemPrompt, userMessages) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': llm.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: llm.model || 'claude-3-5-sonnet-latest',
      max_tokens: 1024,
      system: systemPrompt,
      messages: userMessages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic API error (${res.status}): ${errText.slice(0, 240)}`);
  }
  const data = await res.json();
  return data.content?.[0]?.text || 'No response returned.';
}

async function callGemini(llm, systemPrompt, userMessages) {
  const model = llm.model || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(llm.apiKey)}`;
  const contents = userMessages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 240)}`);
  }
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || 'No response returned.';
}

function callAgy(llm, systemPrompt, userMessages) {
  return new Promise((resolve, reject) => {
    const agyBin = process.env.AGY_BIN || path.join(process.env.HOME || '/home/yamin', '.local', 'bin', 'agy');
    const model = llm.model || 'Gemini 4 Hydrogen (Low)';
    const transcript = userMessages
      .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
      .join('\n\n');
    const prompt = `${systemPrompt}\n\n--- CONVERSATION ---\n${transcript}\n\nRespond to the latest User message concisely. Do not run shell commands or tools.`;

    execFile(
      agyBin,
      ['-p', prompt, '--model', model],
      { timeout: 60000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`agy CLI error: ${(stderr || err.message).slice(0, 240)}`));
        resolve((stdout || '').trim() || 'No response returned.');
      }
    );
  });
}

async function generateReply(user, settings, waStatus, enrichedInbox, threadMessages) {
  const memoryText = getMemory(user.id).slice(0, 2500);
  const importantItems = (enrichedInbox || []).filter((i) => i.triage?.category !== 'noise');
  const noiseCount = (enrichedInbox || []).length - importantItems.length;

  const inboxText =
    importantItems.length > 0
      ? importantItems
          .slice(0, 20)
          .map((i) => {
            const mediaNote = i.mediaText ? ` | Extracted ${i.mediaType}: ${i.mediaText.slice(0, 300)}` : '';
            return i.channel === 'email'
              ? `- [EMAIL | ${i.triage?.reason || 'Mail'}] ${i.contact} <${i.email}> | Subject: ${i.subject} (unread: ${i.unread}, ${i.timestamp})`
              : `- [WHATSAPP | ${i.triage?.reason || 'DM'}] ${i.contact} (jid: ${i.jid}, unread: ${i.unread}, ${i.timestamp}): ${i.lastMessage}${mediaNote}`;
          })
          .join('\n')
      : `(No important WhatsApp chats or emails synced yet. ${noiseCount > 0 ? `${noiseCount} spam/noise items auto-filtered.` : ''})`;

  const contextBlock = [
    `Workspace: ${user.workspace_name} | User: ${user.name} (${user.email}, ${user.role})`,
    `WhatsApp: ${waStatus.status}${waStatus.phone ? ` (+${waStatus.phone}, ${waStatus.chatCount} chats)` : ''}`,
    `Email: ${settings.email.status}${settings.email.address ? ` (${settings.email.address})` : ''}`,
    `\n--- WORKSPACE MEMORY ---\n${memoryText}`,
    `\n--- LIVE UNIFIED INBOX ---\n${inboxText}`,
  ].join('\n');

  const fullSystem = `${SYSTEM_PROMPT}\n\n${contextBlock}`;
  const history = threadMessages.slice(-10).map((m) => ({ role: m.role, content: m.content }));

  if (settings.llm.provider !== 'ollama' && settings.llm.provider !== 'agy' && !settings.llm.apiKey) {
    throw new Error(`No API key set for ${settings.llm.provider}. Add a key in Setup & API.`);
  }

  const t0 = Date.now();
  let raw;
  if (settings.llm.provider === 'agy') {
    raw = await callAgy(settings.llm, fullSystem, history);
  } else if (settings.llm.provider === 'anthropic') {
    raw = await callAnthropic(settings.llm, fullSystem, history);
  } else if (settings.llm.provider === 'gemini') {
    raw = await callGemini(settings.llm, fullSystem, history);
  } else {
    raw = await callOpenAICompatible(settings.llm, [{ role: 'system', content: fullSystem }, ...history]);
  }

  logAudit(user.id, 'llm', `${settings.llm.provider}/${settings.llm.model} responded in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return extractDirectives(user.id, raw);
}

module.exports = {
  generateReply,
};
