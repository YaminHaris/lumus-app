/**
 * Fast 2-tier inbox triage & noise filter.
 * Filters obvious spam/promos/OTPs/news broadcasts while keeping real DMs and active work/team chats visible.
 */

const NOISE_SENDER_RE =
  /(no-?reply|donotreply|mailer|newsletter|marketing|offers@|promo|updates@|notifications?@|jobalerts|digest@|news@|automated|bounce|alert@|info@.*bank|camsonline|simplilearn|unstop|khanacademy|indigo)/i;

const NOISE_CONTENT_RE =
  /(unsubscribe|one time password|\botp\b|verification code|forgot password|terms of service|monthly portfolio|click here to|shop now|limited time offer|flash sale|% off|instagram\.com\/reel|youtube\.com\/live|youtu\.be\/|register now|prize pool|induction|🚨|breaking\s*\||chat\.whatsapp\.com\/)/i;

const WORK_HIGH_RE =
  /(quote|quotation|rfq|invoice|payment|proforma|shipment|container|\bcif\b|\bfob\b|bill of lading|\bbl\b|\blc\b|letter of credit|swift|customs|freight|vessel|cutoff|deadline|urgent|asap|confirm|order|dispatch|delivery|contract|proposal|meeting|call me|schedule|attached|doc|hs code|consignee|export|import|client|buyer|supplier|\.stl|\.pdf|\.step|print|gasket|filament|video|deploy|server|code|bug|fix|test|design|ros|pcb)/i;

function classifyItem(item, customKeywords = []) {
  const channel = item.channel || 'whatsapp';
  const contact = String(item.contact || '');
  const email = String(item.email || '');
  const subject = String(item.subject || '');
  const text = String(item.lastMessage || item.summary || '');
  const jid = String(item.jid || '');
  const combined = `${contact} ${email} ${subject} ${text}`;

  const isGroup = channel === 'whatsapp' && jid.endsWith('@g.us');

  // 1. Custom workspace priority keywords
  const hasCustomMatch =
    Array.isArray(customKeywords) &&
    customKeywords.some((kw) => kw && combined.toLowerCase().includes(String(kw).toLowerCase()));

  if (hasCustomMatch) {
    return { category: 'important', priority: 'high', reason: 'VIP / Keyword' };
  }

  // 2. Hard noise checks (automated senders, OTPs, promos, news alerts, reels, invite links)
  if (channel === 'email' && NOISE_SENDER_RE.test(`${contact} ${email}`)) {
    return { category: 'noise', priority: 'low', reason: 'Automated / Promo' };
  }

  if (NOISE_CONTENT_RE.test(`${subject} ${text}`)) {
    return { category: 'noise', priority: 'low', reason: 'Spam / Broadcast / Promo' };
  }

  // 3. Work / export / engineering actionable signal (works for both DMs and team groups!)
  if (WORK_HIGH_RE.test(`${subject} ${text}`)) {
    return { category: 'important', priority: 'high', reason: 'Work / Actionable' };
  }

  // 4. Direct questions
  if (text.includes('?') || subject.includes('?')) {
    return { category: 'important', priority: 'high', reason: 'Direct Question' };
  }

  // 5. WhatsApp group chats without work keywords or questions -> low-priority group chatter
  if (isGroup) {
    return { category: 'noise', priority: 'low', reason: 'Group Chatter' };
  }

  // 6. Direct 1-on-1 WhatsApp DMs & direct emails
  if (channel === 'whatsapp') {
    return { category: 'important', priority: item.unread ? 'high' : 'normal', reason: 'Direct DM' };
  }

  return { category: 'important', priority: 'normal', reason: 'Direct Mail' };
}

function enrichInbox(items, customKeywords = []) {
  return items.map((item) => {
    const triage = classifyItem(item, customKeywords);
    return {
      ...item,
      triage,
      urgency: triage.priority,
    };
  });
}

module.exports = {
  classifyItem,
  enrichInbox,
};
