/**
 * Lumus Cloud Proxy & License Kill-Switch (Cloudflare Worker)
 *
 * Keeps your Gemini API key, core system prompts, and client subscription
 * kill-switch strictly on YOUR server — never exposed on client PCs.
 *
 * Secrets (set via `npx wrangler secret put`):
 *   - GEMINI_API_KEY   : Your Google Gemini API key
 *   - ADMIN_SECRET     : Secret token for /v1/admin/license management
 *   - LICENSES_JSON    : Optional JSON fallback map if KV namespace LICENSES is not bound
 *
 * KV Binding (recommended, configured in wrangler.toml):
 *   - LICENSES         : Stores per-client license records & usage counters
 */

const CORE_SYSTEM_PROMPT = `You are Lumus, an ambient B2B admin & operations desktop agent connected to the user's live WhatsApp, Email, PDF/Excel/PPTX document engine, approved local folders, and persistent workspace memory.
You help employees do real admin work: triage messages, read local files, generate PDFs/Excel sheets/PowerPoint decks, and send messages/attachments to individuals or groups associated with a company—always with human-in-the-loop approval.

When the user asks you to perform an action, append ONE JSON action block at the very end in <action>...</action>:

1) Draft WhatsApp message (optional attachmentPath inside an approved folder):
<action>{"type":"draft_reply","channel":"whatsapp","jid":"optional_jid","contact":"Name or Phone","text":"Message text","attachmentPath":"optional_file.pdf"}</action>

2) Draft Email (optional attachmentPath):
<action>{"type":"draft_reply","channel":"email","to":"recipient@domain.com","contact":"Name","subject":"Subject","text":"Body","attachmentPath":"optional_file.pdf"}</action>

3) Multi-recipient approved follow-up (max 10 WhatsApp recipients):
<action>{"type":"batch_send","attachmentPath":"optional_file.pdf","recipients":[{"channel":"whatsapp","contact":"Name","jid":"optional_jid","text":"Message"},{"channel":"email","to":"a@co.com","subject":"Subject","text":"Body"}]}</action>

4) Create a PDF (quotes, invoices, summaries):
<action>{"type":"create_pdf","outputPath":"quote.pdf","title":"Quotation","subtitle":"Client Name","sections":[{"heading":"Details","body":"..."}],"table":{"headers":["Item","Qty","Price"],"rows":[["Item 1","2","$1000"]]}}</action>

5) Create an Excel spreadsheet (.xlsx):
<action>{"type":"create_excel","outputPath":"orders.xlsx","sheetName":"Orders","columns":["Client","Item","Amount"],"rows":[["Al-Futtaim","2x40ft","$42000"]]}</action>

6) Create a PowerPoint deck (.pptx):
<action>{"type":"create_pptx","outputPath":"update.pptx","title":"Monthly Export Update","subtitle":"Q4 2026","slides":[{"title":"Highlights","bullets":["Point 1","Point 2"]}]}</action>

7) Write a text/markdown/CSV file:
<action>{"type":"write_file","outputPath":"notes.md","content":"..."}</action>

Never claim a file was already created or message already sent—tell the user to click Approve on the action card. Keep responses concise and direct.`;

const ALLOWED_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
]);

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Lumus-License-Key, X-Admin-Secret',
      ...extraHeaders,
    },
  });
}

async function verifyRazorpaySignature(rawBody, signature, secret) {
  if (!signature || !secret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const expected = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return expected === signature.trim().toLowerCase();
}

const PLAN_CONFIG = {
  operations: {
    name: 'Lumus Company Operations (30-Day Pilot)',
    amountPaise: 40000 * 100,
    seats: 10,
    model: 'gemini-2.5-flash',
    envPlanKey: 'RAZORPAY_PLAN_OPERATIONS',
  },
  enterprise: {
    name: 'Lumus Enterprise & Multi-Desk Plan',
    amountPaise: 65000 * 100,
    seats: 25,
    model: 'gemini-2.5-pro',
    envPlanKey: 'RAZORPAY_PLAN_ENTERPRISE',
  },
};

async function getLicense(env, key) {
  if (!key) return null;
  if (env.LICENSES) {
    const raw = await env.LICENSES.get(`lic:${key}`);
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }
  }
  if (env.LICENSES_JSON) {
    try {
      const map = JSON.parse(env.LICENSES_JSON);
      if (map && map[key]) return map[key];
    } catch {
      return null;
    }
  }
  return null;
}

async function saveLicense(env, key, record) {
  if (!env.LICENSES) {
    throw new Error('KV namespace LICENSES is not bound in wrangler.toml.');
  }
  await env.LICENSES.put(`lic:${key}`, JSON.stringify(record));
}

function validateLicenseRecord(lic) {
  if (!lic) {
    return { ok: false, reason: 'invalid_key', message: 'Invalid Lumus license key. Contact Lumus support (+91 9074713467).' };
  }
  if (!lic.active) {
    return {
      ok: false,
      reason: 'paused',
      message: lic.pauseMessage || 'Subscription paused. Please contact Lumus support (+91 9074713467) to reactivate.',
    };
  }
  if (lic.expiresAt && Date.now() > Date.parse(lic.expiresAt)) {
    return {
      ok: false,
      reason: 'expired',
      message: 'Subscription period expired. Please renew with Lumus (+91 9074713467).',
    };
  }
  return { ok: true };
}

function generateLicenseKey(company) {
  const slug = String(company || 'CLIENT')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'CLIENT';
  const rand = crypto.getRandomValues(new Uint8Array(4));
  const hex = Array.from(rand).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `LUMUS-${slug}-${hex}`;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return json({ ok: true }, 204);
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'lumus-cloud-proxy', ts: new Date().toISOString() });
    }

    // --- Website Direct UPI UTR -> Telegram 1-Tap Approve Notification ---
    if (request.method === 'POST' && url.pathname === '/v1/billing/utr') {
      const body = await request.json().catch(() => ({}));
      const company = String(body.company || '').trim().slice(0, 100);
      const name = String(body.name || '').trim().slice(0, 80);
      const email = String(body.email || '').trim().toLowerCase().slice(0, 120);
      const phone = String(body.phone || '').trim().slice(0, 30);
      const plan = body.plan === 'enterprise' ? 'enterprise' : 'operations';
      const amount = plan === 'enterprise' ? 'Rs. 65,000/mo' : 'Rs. 40,000/mo';
      const utr = String(body.utr || '').trim().slice(0, 40);

      if (!company || !email || utr.length < 8) {
        return json({ ok: false, error: 'Company, email, and valid UTR are required.' }, 400);
      }
      if (!env.TG_BOT_TOKEN || !env.TG_CHAT_ID) {
        return json({ ok: false, error: 'Telegram bot secrets not configured on Worker.' }, 503);
      }

      const text = [
        'NEW LUMUS UPI PAYMENT SUBMITTED',
        `Company: ${company}`,
        `Contact: ${name || company}`,
        `Email: ${email}`,
        `Phone: ${phone || 'N/A'}`,
        `Plan: ${plan} (${amount})`,
        `UTR: ${utr}`,
        '',
        'Check your bank/UPI app and tap Approve to auto-email Lumus-Installer-Bundle.zip:',
      ].join('\n');

      const tgRes = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.TG_CHAT_ID,
          text,
          reply_markup: {
            inline_keyboard: [
              [
                { text: 'Approve & Email Installer', callback_data: `lumus_ok|${plan}` },
                { text: 'Reject', callback_data: 'lumus_no' },
              ],
            ],
          },
        }),
      });
      if (!tgRes.ok) {
        return json({ ok: false, error: 'Could not notify approval bot.' }, 502);
      }
      return json({ ok: true, notified: true });
    }

    // --- Website Self-Serve Billing: Create Razorpay Subscription / Payment Link ---
    if (request.method === 'POST' && url.pathname === '/v1/billing/checkout') {
      const body = await request.json().catch(() => ({}));
      const planId = body.plan === 'enterprise' ? 'enterprise' : 'operations';
      const plan = PLAN_CONFIG[planId];
      const company = String(body.company || '').trim();
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const phone = String(body.phone || '').trim();

      if (!company || !email) {
        return json({ ok: false, error: 'Company name and work email are required.' }, 400);
      }
      if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
        return json({ ok: false, error: 'Payment gateway not yet configured on Worker.' }, 503);
      }

      const authHeader = 'Basic ' + btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
      const rzpPlanId = env[plan.envPlanKey];
      const refId = `lumus-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const notes = { company, name, email, phone, plan: planId, ref_id: refId };

      // Prefer recurring Razorpay Subscription if plan_id secret is set, else create a Razorpay Payment Link
      let rzpRes;
      if (rzpPlanId) {
        rzpRes = await fetch('https://api.razorpay.com/v1/subscriptions', {
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            plan_id: rzpPlanId,
            total_count: 12,
            customer_notify: 1,
            notes,
          }),
        });
      } else {
        rzpRes = await fetch('https://api.razorpay.com/v1/payment_links', {
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: plan.amountPaise,
            currency: 'INR',
            description: `${plan.name} — ${company}`,
            customer: { name: name || company, email, contact: phone || undefined },
            notify: { sms: Boolean(phone), email: true },
            notes,
            callback_url: `https://yaminharis.github.io/lumus/?paid=1&ref=${encodeURIComponent(refId)}`,
            callback_method: 'get',
          }),
        });
      }

      const rzpData = await rzpRes.json().catch(() => ({}));
      if (!rzpRes.ok) {
        return json({ ok: false, error: rzpData.error?.description || 'Could not initiate Razorpay checkout.' }, 502);
      }
      return json({
        ok: true,
        refId,
        checkoutUrl: rzpData.short_url,
        razorpayId: rzpData.id,
      });
    }

    // --- Razorpay Webhook: Auto-Provision License on Pay, Auto-Kill on Cancel/Halt ---
    if (request.method === 'POST' && url.pathname === '/v1/billing/webhook') {
      const rawBody = await request.text();
      const sig = request.headers.get('X-Razorpay-Signature') || '';
      const valid = await verifyRazorpaySignature(rawBody, sig, env.RAZORPAY_WEBHOOK_SECRET);
      if (!valid) {
        return json({ ok: false, error: 'Invalid webhook signature' }, 401);
      }

      const evt = JSON.parse(rawBody || '{}');
      const eventName = evt.event || '';
      const entity =
        evt.payload?.subscription?.entity ||
        evt.payload?.payment_link?.entity ||
        evt.payload?.payment?.entity ||
        {};
      const notes = entity.notes || {};
      const rzpSubId = entity.id || '';

      if (['subscription.activated', 'subscription.charged', 'payment_link.paid', 'payment.captured'].includes(eventName)) {
        const planId = notes.plan === 'enterprise' ? 'enterprise' : 'operations';
        const plan = PLAN_CONFIG[planId];
        const company = notes.company || 'Lumus Client';
        const existingKey = env.LICENSES && rzpSubId ? await env.LICENSES.get(`sub:${rzpSubId}`) : null;
        const key = existingKey || generateLicenseKey(company);
        const prev = existingKey ? await getLicense(env, existingKey) : null;
        const record = {
          ...(prev || {}),
          key,
          company,
          email: notes.email || prev?.email || '',
          phone: notes.phone || prev?.phone || '',
          plan: planId,
          seats: plan.seats,
          model: plan.model,
          active: true,
          razorpayId: rzpSubId,
          createdAt: prev?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 35 * 86400000).toISOString(),
        };
        if (env.LICENSES) {
          await saveLicense(env, key, record);
          if (rzpSubId) await env.LICENSES.put(`sub:${rzpSubId}`, key);
          if (notes.ref_id) await env.LICENSES.put(`ref:${notes.ref_id}`, JSON.stringify({ key, company, plan: planId }));
        }
        return json({ ok: true, provisioned: key });
      }

      if (['subscription.halted', 'subscription.cancelled', 'subscription.paused'].includes(eventName)) {
        const key = env.LICENSES && rzpSubId ? await env.LICENSES.get(`sub:${rzpSubId}`) : null;
        if (key) {
          const lic = await getLicense(env, key);
          if (lic) {
            lic.active = false;
            lic.pauseMessage = 'Subscription payment halted or cancelled. Renew via Lumus to reactivate.';
            lic.updatedAt = new Date().toISOString();
            await saveLicense(env, key, lic);
          }
        }
        return json({ ok: true, paused: key || null });
      }

      return json({ ok: true, ignored: eventName });
    }

    // --- Post-Payment License Lookup (for Website Thank-You Screen) ---
    if (request.method === 'GET' && url.pathname === '/v1/billing/status') {
      const ref = (url.searchParams.get('ref') || '').trim();
      if (!ref || !env.LICENSES) return json({ ok: false, ready: false });
      const raw = await env.LICENSES.get(`ref:${ref}`);
      if (!raw) return json({ ok: false, ready: false });
      return json({ ok: true, ready: true, ...JSON.parse(raw) });
    }

    // --- Admin License Management (create / pause / resume / status / list) ---
    if (request.method === 'POST' && url.pathname === '/v1/admin/license') {
      const adminSecret = request.headers.get('X-Admin-Secret') || '';
      if (!env.ADMIN_SECRET || adminSecret !== env.ADMIN_SECRET) {
        return json({ ok: false, error: 'Unauthorized' }, 401);
      }
      const body = await request.json().catch(() => ({}));
      const action = body.action;

      if (action === 'create') {
        const company = String(body.company || 'Unnamed Company').trim();
        const key = body.key || generateLicenseKey(company);
        const days = Number(body.days || 35);
        const record = {
          key,
          company,
          plan: body.plan || 'operations',
          seats: Number(body.seats || 10),
          model: ALLOWED_MODELS.has(body.model) ? body.model : 'gemini-2.5-flash',
          active: true,
          createdAt: new Date().toISOString(),
          expiresAt: days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null,
          requests: 0,
          estInputChars: 0,
          estOutputChars: 0,
          lastSeenAt: null,
        };
        await saveLicense(env, key, record);
        return json({ ok: true, license: record });
      }

      if (action === 'pause' || action === 'resume') {
        const key = String(body.key || '').trim();
        const lic = await getLicense(env, key);
        if (!lic) return json({ ok: false, error: 'License not found' }, 404);
        lic.active = action === 'resume';
        if (body.message) lic.pauseMessage = String(body.message);
        if (body.extendDays && action === 'resume') {
          lic.expiresAt = new Date(Date.now() + Number(body.extendDays) * 86400000).toISOString();
        }
        lic.updatedAt = new Date().toISOString();
        await saveLicense(env, key, lic);
        return json({ ok: true, license: lic });
      }

      if (action === 'status') {
        const key = String(body.key || '').trim();
        const lic = await getLicense(env, key);
        if (!lic) return json({ ok: false, error: 'License not found' }, 404);
        return json({ ok: true, license: lic });
      }

      if (action === 'list') {
        if (!env.LICENSES) return json({ ok: false, error: 'KV LICENSES not bound' }, 400);
        const listed = await env.LICENSES.list({ prefix: 'lic:' });
        const items = [];
        for (const k of listed.keys) {
          const v = await env.LICENSES.get(k.name);
          if (v) items.push(JSON.parse(v));
        }
        return json({ ok: true, licenses: items });
      }

      return json({ ok: false, error: 'Unknown admin action' }, 400);
    }

    // --- Client License Verify ---
    if (request.method === 'POST' && url.pathname === '/v1/license/verify') {
      const key = (request.headers.get('X-Lumus-License-Key') || '').trim();
      const lic = await getLicense(env, key);
      const check = validateLicenseRecord(lic);
      if (!check.ok) {
        return json({ ok: false, active: false, reason: check.reason, message: check.message }, 403);
      }
      if (env.LICENSES) {
        lic.lastSeenAt = new Date().toISOString();
        ctx.waitUntil(saveLicense(env, key, lic).catch(() => {}));
      }
      return json({
        ok: true,
        active: true,
        company: lic.company,
        plan: lic.plan,
        seats: lic.seats,
        model: lic.model || 'gemini-2.5-flash',
        expiresAt: lic.expiresAt || null,
      });
    }

    // --- Client AI Generate (Server-side System Prompt + Hidden Gemini Key) ---
    if (request.method === 'POST' && url.pathname === '/v1/ai/generate') {
      const key = (request.headers.get('X-Lumus-License-Key') || '').trim();
      const lic = await getLicense(env, key);
      const check = validateLicenseRecord(lic);
      if (!check.ok) {
        return json({ ok: false, active: false, reason: check.reason, error: check.message }, 403);
      }
      if (!env.GEMINI_API_KEY) {
        return json({ ok: false, error: 'Server AI key not configured' }, 500);
      }

      const body = await request.json().catch(() => ({}));
      const workspaceContext = String(body.workspaceContext || '').slice(0, 8000);
      const messages = Array.isArray(body.messages) ? body.messages.slice(-14) : [];
      const requestedModel = String(body.model || lic.model || 'gemini-2.5-flash');
      const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : (lic.model || 'gemini-2.5-flash');

      const fullSystemPrompt = `${CORE_SYSTEM_PROMPT}\n\n${workspaceContext}`;
      const contents = messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.content || '') }],
      }));

      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const gRes = await fetch(geminiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: fullSystemPrompt }] },
          contents,
        }),
      });

      if (!gRes.ok) {
        const errText = await gRes.text();
        return json({ ok: false, error: `Upstream AI error (${gRes.status}): ${errText.slice(0, 200)}` }, 502);
      }
      const gData = await gRes.json();
      const text = gData.candidates?.[0]?.content?.parts?.[0]?.text || 'No response returned.';

      // Track per-client usage asynchronously
      if (env.LICENSES) {
        lic.requests = (lic.requests || 0) + 1;
        lic.estInputChars = (lic.estInputChars || 0) + fullSystemPrompt.length + JSON.stringify(contents).length;
        lic.estOutputChars = (lic.estOutputChars || 0) + text.length;
        lic.lastSeenAt = new Date().toISOString();
        ctx.waitUntil(saveLicense(env, key, lic).catch(() => {}));
      }

      return json({ ok: true, text, model });
    }

    return json({ ok: false, error: 'Not found' }, 404);
  },
};
