const path = require('path');
const PptxGenJS = require('pptxgenjs');

async function buildDeck() {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9'; // 10.0 x 5.625 in
  pptx.author = 'Al Yamin Bin Haris — Lumus';
  pptx.title = 'Lumus — Business Operations Pitch for Export & B2B Teams';

  const ASSETS = path.join(__dirname, 'assets');
  const LOGO = path.join(ASSETS, 'lumus_logo.png');
  const OUT = path.join(__dirname, 'Lumus_Business_Deck.pptx');

  const BG = '07090E';
  const CARD = '111827';
  const BORDER = '1E293B';
  const TEXT = 'F8FAFC';
  const MUTED = '94A3B8';
  const ACCENT = '38BDF8';
  const GREEN = '34D399';
  const PURPLE = 'A78BFA';

  function addHeader(slide, kicker, title) {
    slide.background = { color: BG };
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.06, fill: { color: ACCENT } });
    slide.addImage({ path: LOGO, x: 9.05, y: 0.24, w: 0.42, h: 0.42 });
    slide.addText(kicker.toUpperCase(), {
      x: 0.55, y: 0.24, w: 8.3, h: 0.24,
      fontSize: 9.5, bold: true, color: ACCENT, fontFace: 'Arial', charSpacing: 2, margin: 0,
    });
    slide.addText(title, {
      x: 0.55, y: 0.50, w: 8.3, h: 0.48,
      fontSize: 21, bold: true, color: TEXT, fontFace: 'Arial', margin: 0,
    });
    slide.addShape(pptx.ShapeType.rect, { x: 0.55, y: 1.04, w: 8.9, h: 0.012, fill: { color: BORDER } });
  }

  function addFooter(slide, pageNum) {
    slide.addText('LUMUS  ·  Faster Quotes. Zero Missed Orders.', {
      x: 0.55, y: 5.26, w: 6, h: 0.22, fontSize: 8.5, color: MUTED, fontFace: 'Arial', margin: 0,
    });
    slide.addText(`${pageNum} / 9`, {
      x: 8.55, y: 5.26, w: 0.9, h: 0.22, fontSize: 8.5, color: MUTED, align: 'right', fontFace: 'Arial', margin: 0,
    });
  }

  function addFramedScreenshot(slide, fileName) {
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.50, y: 1.24, w: 5.70, h: 3.60, rectRadius: 0.08,
      fill: { color: '0B1120' }, line: { color: BORDER, width: 1.2 },
    });
    slide.addImage({
      path: path.join(ASSETS, fileName),
      x: 0.55, y: 1.29, w: 5.60, h: 3.50,
    });
  }

  // SLIDE 1 — COVER
  {
    const s = pptx.addSlide();
    s.background = { color: BG };
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.08, fill: { color: ACCENT } });

    s.addImage({ path: LOGO, x: 0.65, y: 0.72, w: 0.64, h: 0.64 });
    s.addText('LUMUS', {
      x: 1.42, y: 0.84, w: 2.5, h: 0.40,
      fontSize: 20, bold: true, color: TEXT, fontFace: 'Arial', charSpacing: 2, margin: 0,
    });

    s.addText('Never Lose an Export or B2B Order\nto Slow Follow-Ups', {
      x: 0.65, y: 1.62, w: 8.7, h: 1.40,
      fontSize: 33, bold: true, color: TEXT, fontFace: 'Arial', lineSpacing: 42, margin: 0,
    });
    s.addText(
      'Lumus brings your team\'s WhatsApp, email, voice notes, and price sheets into one place —\nturning buyer inquiries into ready-to-send quotes in 2 minutes, with your team\'s approval.',
      { x: 0.65, y: 3.16, w: 8.6, h: 0.80, fontSize: 13.8, color: MUTED, fontFace: 'Arial', lineSpacing: 22, margin: 0 }
    );
    s.addShape(pptx.ShapeType.rect, { x: 0.65, y: 4.22, w: 8.7, h: 0.015, fill: { color: BORDER } });
    s.addText(
      'Presented by Al Yamin Bin Haris  ·  Founder, Lumus  ·  NIT Rourkela  ·  Former Intern, ISRO (HSFC)\n+91 9074713467  ·  alyaminbinharis@gmail.com',
      { x: 0.65, y: 4.42, w: 8.7, h: 0.55, fontSize: 10, color: MUTED, fontFace: 'Arial', lineSpacing: 16, margin: 0 }
    );
  }

  // SLIDE 2 — THE BUSINESS PROBLEM
  {
    const s = pptx.addSlide();
    addHeader(s, 'Where Money Leaks Today', 'Export & B2B Teams Lose Deals Before They Even Reply');
    const cards = [
      {
        num: '01',
        title: 'Slow Quotes Lose Orders',
        body: 'In B2B, the first supplier to send a clean quote wins. Looking up rate cards and formatting PDFs takes 30–60 minutes per inquiry.',
      },
      {
        num: '02',
        title: 'Inquiries Buried in Noise',
        body: 'Urgent RFQs, vessel cutoffs, and buyer questions get lost inside busy WhatsApp groups, OTPs, and cluttered email inboxes.',
      },
      {
        num: '03',
        title: 'Staff Leave, History Walks Out',
        body: 'When a sales executive is on leave or quits, buyer chats, voice notes, and promised prices are stuck on their personal phone.',
      },
      {
        num: '04',
        title: '2+ Hours/Day Wasted Per Staff',
        body: 'Experienced staff spend half their day copying numbers from Excel into emails and PDFs instead of closing new buyers.',
      },
    ];
    cards.forEach((c, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 0.55 + col * 4.60;
      const y = 1.28 + row * 1.90;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y, w: 4.30, h: 1.66, rectRadius: 0.12,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(c.num, { x: x + 0.24, y: y + 0.18, w: 0.6, h: 0.24, fontSize: 11, bold: true, color: ACCENT, fontFace: 'Arial', margin: 0 });
      s.addText(c.title, { x: x + 0.24, y: y + 0.46, w: 3.82, h: 0.30, fontSize: 14, bold: true, color: TEXT, fontFace: 'Arial', margin: 0 });
      s.addText(c.body, { x: x + 0.24, y: y + 0.84, w: 3.82, h: 0.72, fontSize: 10.5, color: MUTED, fontFace: 'Arial', lineSpacing: 15, valign: 'top', margin: 0 });
    });
    addFooter(s, 2);
  }

  // SLIDE 3 — THE SOLUTION (LIVE SCREENSHOT 02)
  {
    const s = pptx.addSlide();
    addHeader(s, 'How Lumus Helps', 'From Buyer Inquiry to Branded Quote in 2 Minutes');
    addFramedScreenshot(s, '02_workspace_overview.png');

    const bullets = [
      { title: 'Real Buyers at the Top', desc: 'Automatically pushes urgent buyer RFQs and shipment emails to the top while hiding spam and promos.' },
      { title: '2-Minute Quote Drafting', desc: 'Checks your latest price sheets and past quotes, then prepares a ready-to-send reply and PDF.' },
      { title: '100% Staff Approval', desc: 'Nothing is ever sent automatically — your staff or manager reviews and clicks Approve first.' },
    ];
    bullets.forEach((b, i) => {
      const y = 1.24 + i * 1.24;
      s.addShape(pptx.ShapeType.roundRect, {
        x: 6.40, y, w: 3.05, h: 1.12, rectRadius: 0.10,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(b.title, { x: 6.58, y: y + 0.14, w: 2.70, h: 0.26, fontSize: 11.5, bold: true, color: ACCENT, fontFace: 'Arial', margin: 0 });
      s.addText(b.desc, { x: 6.58, y: y + 0.44, w: 2.70, h: 0.60, fontSize: 9.8, color: MUTED, fontFace: 'Arial', lineSpacing: 13.5, valign: 'top', margin: 0 });
    });
    addFooter(s, 3);
  }

  // SLIDE 4 — ONE COMPANY MEMORY (LIVE SCREENSHOT 03)
  {
    const s = pptx.addSlide();
    addHeader(s, 'Full Team Visibility', 'Every Buyer\'s Complete History — Even When Staff Are Away');
    addFramedScreenshot(s, '03_thread_view_wa.png');

    const bullets = [
      { title: 'WhatsApp + Email Together', desc: 'See every chat, email, and attachment for a buyer in one screen — no jumping between phone and PC.' },
      { title: 'Voice Notes Made Searchable', desc: 'Malayalam, Hindi, and English voice notes are transcribed into clear text so no instruction is missed.' },
      { title: 'Instant Deal Handover', desc: 'If an executive is on leave, any manager can pick up the buyer conversation in 10 seconds.' },
    ];
    bullets.forEach((b, i) => {
      const y = 1.24 + i * 1.24;
      s.addShape(pptx.ShapeType.roundRect, {
        x: 6.40, y, w: 3.05, h: 1.12, rectRadius: 0.10,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(b.title, { x: 6.58, y: y + 0.14, w: 2.70, h: 0.26, fontSize: 11.5, bold: true, color: GREEN, fontFace: 'Arial', margin: 0 });
      s.addText(b.desc, { x: 6.58, y: y + 0.44, w: 2.70, h: 0.60, fontSize: 9.8, color: MUTED, fontFace: 'Arial', lineSpacing: 13.5, valign: 'top', margin: 0 });
    });
    addFooter(s, 4);
  }

  // SLIDE 5 — DAILY WORKFLOW
  {
    const s = pptx.addSlide();
    addHeader(s, 'Zero Disruption', 'Works With Your Existing Price Lists, Quotes & Folders');
    const cols = [
      {
        title: '1. Reads Your Files',
        color: ACCENT,
        items: [
          'Uses the exact Excel rate cards and past invoices you already have',
          'Reads buyer POs, Bills of Lading, and packing lists',
          'Only accesses the specific folders management approves',
        ],
      },
      {
        title: '2. Prepares Deliverables',
        color: GREEN,
        items: [
          'Creates branded PDF quotes and proforma invoices in seconds',
          'Updates Excel shipment and order trackers automatically',
          'Drafts clean product and buyer summary presentations',
        ],
      },
      {
        title: '3. Sends With Approval',
        color: PURPLE,
        items: [
          'Matches the right buyer across WhatsApp and Email',
          'Attaches the finished PDF or Excel sheet automatically',
          'Waits for your team\'s 1-click approval before sending',
        ],
      },
    ];
    cols.forEach((c, i) => {
      const x = 0.55 + i * 3.05;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: 1.28, w: 2.80, h: 3.62, rectRadius: 0.12,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(c.title, { x: x + 0.20, y: 1.48, w: 2.40, h: 0.34, fontSize: 13, bold: true, color: c.color, fontFace: 'Arial', margin: 0 });
      s.addShape(pptx.ShapeType.rect, { x: x + 0.20, y: 1.88, w: 2.40, h: 0.012, fill: { color: BORDER } });
      s.addText(
        c.items.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
        { x: x + 0.20, y: 2.04, w: 2.40, h: 2.68, fontSize: 10.5, color: TEXT, fontFace: 'Arial', paraSpaceAfter: 12, lineSpacing: 15, valign: 'top', margin: 0 }
      );
    });
    addFooter(s, 5);
  }

  // SLIDE 6 — 60-SECOND ONBOARDING (LIVE SCREENSHOT 04)
  {
    const s = pptx.addSlide();
    addHeader(s, 'Zero IT Headache', 'Up and Running in 60 Seconds on Your Office PC');
    addFramedScreenshot(s, '04_setup_onboarding.png');

    s.addShape(pptx.ShapeType.roundRect, {
      x: 6.40, y: 1.24, w: 3.05, h: 3.60, rectRadius: 0.12,
      fill: { color: CARD }, line: { color: BORDER, width: 1 },
    });
    s.addText('No Complex Setup', { x: 6.60, y: 1.44, w: 2.65, h: 0.30, fontSize: 13.5, bold: true, color: ACCENT, fontFace: 'Arial', margin: 0 });
    const steps = [
      '1. Install on your Windows office PC, Mac, or staff phones.',
      '2. Scan WhatsApp QR once to sync active buyer chats.',
      '3. Sign in to company email (Google, Zoho, or Outlook).',
      '4. Select your Quotes & Shipments folders — done.',
    ];
    s.addText(
      steps.map((t) => ({ text: t, options: { breakLine: true } })),
      { x: 6.60, y: 1.88, w: 2.65, h: 2.80, fontSize: 10.5, color: TEXT, fontFace: 'Arial', paraSpaceAfter: 14, lineSpacing: 15, valign: 'top', margin: 0 }
    );
    addFooter(s, 6);
  }

  // SLIDE 7 — OWNER CONTROL & PRIVACY (LIVE SCREENSHOT 05)
  {
    const s = pptx.addSlide();
    addHeader(s, 'Owner Peace of Mind', 'Your Data Stays Yours. Every Deal Is Accountable.');
    addFramedScreenshot(s, '05_memory_audit_logs.png');

    s.addShape(pptx.ShapeType.roundRect, {
      x: 6.40, y: 1.24, w: 3.05, h: 3.60, rectRadius: 0.12,
      fill: { color: CARD }, line: { color: BORDER, width: 1 },
    });
    s.addText('Built for Business Trust', { x: 6.60, y: 1.44, w: 2.65, h: 0.30, fontSize: 13.5, bold: true, color: GREEN, fontFace: 'Arial', margin: 0 });
    const secPoints = [
      'Private to your office: buyer lists and margins are never shared or used to train public AI.',
      'Full accountability: timestamped record of every inquiry, drafted quote, and sent message.',
      'WhatsApp number safety: built-in pacing prevents sudden blocks or bans.',
      'Strict folder boundaries: staff and AI cannot see files outside approved folders.',
    ];
    s.addText(
      secPoints.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
      { x: 6.60, y: 1.86, w: 2.65, h: 2.85, fontSize: 9.8, color: TEXT, fontFace: 'Arial', paraSpaceAfter: 10, lineSpacing: 13.5, valign: 'top', margin: 0 }
    );
    addFooter(s, 7);
  }

  // SLIDE 8 — ROI & PRICING
  {
    const s = pptx.addSlide();
    addHeader(s, 'Simple Pricing & ROI', 'Pays for Itself in the First Week');

    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 1.18, w: 8.90, h: 0.44, rectRadius: 0.08,
      fill: { color: '0C2438' }, line: { color: ACCENT, width: 1 },
    });
    s.addText(
      'ROI:  2 hrs saved/day across 5 staff = ₹40,000+/mo in staff time  +  1 saved order = ₹1,00,000–₹5,00,000+ revenue.',
      { x: 0.72, y: 1.24, w: 8.56, h: 0.32, fontSize: 10.2, bold: true, color: TEXT, fontFace: 'Arial', valign: 'middle', margin: 0 }
    );

    const tiers = [
      {
        name: 'Growth Operations (30-Day Pilot)',
        price: '₹40,000 / mo',
        sub: 'Up to 10 staff  ·  ₹25,000 setup fee waived for founding pilots',
        accent: ACCENT,
        points: [
          'Installed on your office PC or private company workspace',
          'WhatsApp + Email + Voice Notes + Branded PDF/Excel quotes',
          '2 custom quote templates matched to your current format',
          'Founder-led staff onboarding & priority WhatsApp support',
        ],
      },
      {
        name: 'Enterprise & Multi-Desk',
        price: '₹65,000 / mo',
        sub: 'Up to 25 staff  ·  Daily Owner Digest & Dedicated Support',
        accent: GREEN,
        points: [
          'Everything in Growth Operations for larger or multi-branch teams',
          'Daily morning summary for the MD / Owner (hot buyers & pending quotes)',
          'Custom Tally / ERP & accounting workflow integration',
          'Dedicated backup, uptime monitoring & full audit reports',
        ],
      },
    ];
    tiers.forEach((t, i) => {
      const x = 0.55 + i * 4.60;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: 1.74, w: 4.30, h: 3.32, rectRadius: 0.14,
        fill: { color: CARD }, line: { color: t.accent, width: 1.5 },
      });
      s.addText(t.name, { x: x + 0.26, y: 1.90, w: 3.78, h: 0.28, fontSize: 13.5, bold: true, color: TEXT, fontFace: 'Arial', margin: 0 });
      s.addText(t.price, { x: x + 0.26, y: 2.22, w: 3.78, h: 0.42, fontSize: 23, bold: true, color: t.accent, fontFace: 'Arial', margin: 0 });
      s.addText(t.sub, { x: x + 0.26, y: 2.68, w: 3.78, h: 0.24, fontSize: 9.5, color: MUTED, fontFace: 'Arial', margin: 0 });
      s.addShape(pptx.ShapeType.rect, { x: x + 0.26, y: 2.98, w: 3.78, h: 0.012, fill: { color: BORDER } });
      s.addText(
        t.points.map((p) => ({ text: p, options: { bullet: true, breakLine: true } })),
        { x: x + 0.26, y: 3.12, w: 3.78, h: 1.84, fontSize: 9.8, color: TEXT, fontFace: 'Arial', paraSpaceAfter: 8, lineSpacing: 13.5, valign: 'top', margin: 0 }
      );
    });
    addFooter(s, 8);
  }

  // SLIDE 9 — 30-DAY PILOT ROADMAP + FOUNDER CONTACT
  {
    const s = pptx.addSlide();
    addHeader(s, 'Next Steps', 'Start With a Low-Risk 30-Day Pilot');
    const phases = [
      { wk: 'WEEK 1', title: 'Setup & Quote Match', desc: 'We install on your office PC, onboard 5 staff, connect WhatsApp & Email, and match your exact PDF quote format.' },
      { wk: 'WEEKS 2–3', title: 'Live Buyer Operations', desc: 'Your team uses Lumus daily to handle buyer voice notes, prepare quotes in 2 minutes, and follow up on time.' },
      { wk: 'WEEK 4', title: 'Measure the Results', desc: 'We review hours saved and quote response speed with you — continue only if the ROI is clear.' },
    ];
    phases.forEach((p, i) => {
      const x = 0.55 + i * 3.05;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: 1.28, w: 2.80, h: 2.35, rectRadius: 0.12,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(p.wk, { x: x + 0.22, y: 1.46, w: 2.36, h: 0.24, fontSize: 10.5, bold: true, color: ACCENT, fontFace: 'Arial', margin: 0 });
      s.addText(p.title, { x: x + 0.22, y: 1.76, w: 2.36, h: 0.30, fontSize: 14, bold: true, color: TEXT, fontFace: 'Arial', margin: 0 });
      s.addText(p.desc, { x: x + 0.22, y: 2.16, w: 2.36, h: 1.35, fontSize: 10.2, color: MUTED, fontFace: 'Arial', lineSpacing: 15, valign: 'top', margin: 0 });
    });

    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 3.84, w: 8.90, h: 1.16, rectRadius: 0.12,
      fill: { color: '0C2438' }, line: { color: ACCENT, width: 1 },
    });
    s.addImage({ path: LOGO, x: 0.80, y: 4.10, w: 0.62, h: 0.62 });
    s.addText('Al Yamin Bin Haris — Founder, Lumus', {
      x: 1.60, y: 3.98, w: 7.60, h: 0.28, fontSize: 13, bold: true, color: TEXT, fontFace: 'Arial', margin: 0,
    });
    s.addText(
      'NIT Rourkela  ·  Former Intern, ISRO (HSFC)\n+91 9074713467  ·  alyaminbinharis@gmail.com',
      { x: 1.60, y: 4.30, w: 7.60, h: 0.55, fontSize: 10.5, color: MUTED, lineSpacing: 16, fontFace: 'Arial', margin: 0 }
    );
    addFooter(s, 9);
  }

  await pptx.writeFile({ fileName: OUT });
  console.log('DECK_BUILT:', OUT);
}

buildDeck().catch((e) => {
  console.error(e);
  process.exit(1);
});
