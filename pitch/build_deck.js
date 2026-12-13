const path = require('path');
const PptxGenJS = require('pptxgenjs');

async function buildDeck() {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9'; // 10.0 x 5.625 in
  pptx.author = 'Al Yamin Bin Haris — Lumus';
  pptx.title = 'Lumus — AI Operations Workspace for Export & B2B Teams';

  const ASSETS = path.join(__dirname, 'assets');
  const LOGO = path.join(ASSETS, 'lumus_logo.png');
  const OUT = path.join(__dirname, 'Lumus_Executive_Deck.pptx');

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
    slide.addText('LUMUS  ·  AI Operations Workspace', {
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

    s.addText('The AI Operations Workspace\nfor Export & B2B Teams', {
      x: 0.65, y: 1.62, w: 8.7, h: 1.40,
      fontSize: 34, bold: true, color: TEXT, fontFace: 'Arial', lineSpacing: 42, margin: 0,
    });
    s.addText(
      'One secure desktop & mobile workspace unifying WhatsApp, Gmail, voice notes,\nPDFs, Excel sheets, and client follow-ups — with human-in-the-loop approval.',
      { x: 0.65, y: 3.16, w: 8.4, h: 0.80, fontSize: 14, color: MUTED, fontFace: 'Arial', lineSpacing: 22, margin: 0 }
    );
    s.addShape(pptx.ShapeType.rect, { x: 0.65, y: 4.22, w: 8.7, h: 0.015, fill: { color: BORDER } });
    s.addText(
      'Built by Al Yamin Bin Haris  ·  NIT Rourkela  ·  Former Robotics Software Intern, ISRO (HSFC)\nSoftware Lead, Tiburon AUV  ·  +91 9074713467  ·  alyaminbinharis@gmail.com',
      { x: 0.65, y: 4.42, w: 8.7, h: 0.55, fontSize: 10, color: MUTED, fontFace: 'Arial', lineSpacing: 16, margin: 0 }
    );
  }

  // SLIDE 2 — THE PROBLEM
  {
    const s = pptx.addSlide();
    addHeader(s, 'The Operational Bottleneck', 'Export & B2B Teams Lose Lakhs in Tool Fragmentation');
    const cards = [
      {
        num: '01',
        title: 'Buried Buyer Inquiries',
        body: 'Urgent RFQs, CIF/FOB quotes, and vessel cutoffs get buried inside noisy WhatsApp groups, OTPs, and cluttered Gmail inboxes.',
      },
      {
        num: '02',
        title: '2+ Hours/Day of Manual Admin',
        body: 'Staff constantly switch between WhatsApp Web, Gmail, Excel price sheets, and PDF tools just to prepare and send a single quote.',
      },
      {
        num: '03',
        title: 'Unsearchable Voice Notes & Docs',
        body: 'Buyers and freight desks send multilingual voice notes and PDF Bills of Lading that never get indexed into company records.',
      },
      {
        num: '04',
        title: 'Generic AI Chatbots Fall Short',
        body: 'ChatGPT and Grok live in an isolated browser tab — completely blind to company WhatsApp, Gmail, and local Excel/PDF folders.',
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
    addHeader(s, 'Product Walkthrough', 'One Unified Command Center for Daily Operations');
    addFramedScreenshot(s, '02_workspace_overview.png');

    const bullets = [
      { title: 'Smart Spam & Noise Triage', desc: 'Auto-filters promos, OTPs, and group noise so buyer RFQs and LC/BL emails stay on top.' },
      { title: 'Human-in-the-Loop Safety', desc: 'Lumus drafts quotes, PDFs, and sends — nothing goes out until an employee clicks Approve.' },
      { title: 'Sub-2-Second AI Engine', desc: 'Powered by Gemini 2.5 Flash (or Pro / Claude / OpenAI) at a fraction of legacy seat costs.' },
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

  // SLIDE 4 — THREAD VIEW & MULTIMODAL INBOX (LIVE SCREENSHOT 03)
  {
    const s = pptx.addSlide();
    addHeader(s, 'Zero Context Switching', 'Full WhatsApp & Gmail History, Media & Direct Replies');
    addFramedScreenshot(s, '03_thread_view_wa.png');

    const bullets = [
      { title: 'All-in-One Thread View', desc: 'Inspect full WhatsApp history or drill into every Gmail email per buyer — without switching apps.' },
      { title: 'Inline Media & Voice Notes', desc: 'Renders images, inline PDFs, and playable voice notes with English / Malayalam / Hindi transcripts.' },
      { title: 'Direct Reply + Attachments', desc: 'Reply manually with file attachments or click "Draft with Lumus" whenever AI help is needed.' },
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

  // SLIDE 5 — REAL ADMIN EXECUTION
  {
    const s = pptx.addSlide();
    addHeader(s, 'Beyond Chatbots', 'Admin Execution Inside Approved Local Folders');
    const cols = [
      {
        title: '1. Read Company Files',
        color: ACCENT,
        items: [
          'Pick exact folders via native OS File Manager (Windows, Mac, Linux)',
          'Reads Excel (.xlsx) rate cards, PDF Bills of Lading, invoices & CSVs',
          'Strict sandbox blocks all access outside approved folders',
        ],
      },
      {
        title: '2. Generate Deliverables',
        color: GREEN,
        items: [
          'Formatted corporate PDF quotes & invoices (PDFKit)',
          'Structured Excel (.xlsx) shipment & order trackers (ExcelJS)',
          'Clean PowerPoint (.pptx) client & review decks',
        ],
      },
      {
        title: '3. Safe Multi-Channel Delivery',
        color: PURPLE,
        items: [
          'Maps contacts across WhatsApp, Gmail & Company Memory',
          'Attaches generated PDF, Excel, or PPTX automatically',
          'Rate-limited, 1-click human-approved quote & follow-up delivery',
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
    addHeader(s, 'Zero IT Friction', '60-Second Employee Onboarding on Laptop & Phone');
    addFramedScreenshot(s, '04_setup_onboarding.png');

    s.addShape(pptx.ShapeType.roundRect, {
      x: 6.40, y: 1.24, w: 3.05, h: 3.60, rectRadius: 0.12,
      fill: { color: CARD }, line: { color: BORDER, width: 1 },
    });
    s.addText('4-Step Setup', { x: 6.60, y: 1.44, w: 2.65, h: 0.30, fontSize: 13.5, bold: true, color: ACCENT, fontFace: 'Arial', margin: 0 });
    const steps = [
      '1. Install on your Windows office PC or as a Desktop/Mobile app.',
      '2. Scan WhatsApp QR once to sync recent chat history.',
      '3. Click "Sign in with Google" (or link Zoho / Outlook IMAP).',
      '4. Click "Choose Folder…" to approve Quotes & Shipments folders.',
    ];
    s.addText(
      steps.map((t) => ({ text: t, options: { breakLine: true } })),
      { x: 6.60, y: 1.88, w: 2.65, h: 2.80, fontSize: 10.5, color: TEXT, fontFace: 'Arial', paraSpaceAfter: 14, lineSpacing: 15, valign: 'top', margin: 0 }
    );
    addFooter(s, 6);
  }

  // SLIDE 7 — SECURITY & AUDITABILITY (LIVE SCREENSHOT 05)
  {
    const s = pptx.addSlide();
    addHeader(s, 'Security & Governance', 'Encrypted Multi-User Isolation & Full Audit Trail');
    addFramedScreenshot(s, '05_memory_audit_logs.png');

    s.addShape(pptx.ShapeType.roundRect, {
      x: 6.40, y: 1.24, w: 3.05, h: 3.60, rectRadius: 0.12,
      fill: { color: CARD }, line: { color: BORDER, width: 1 },
    });
    s.addText('Audited Controls', { x: 6.60, y: 1.44, w: 2.65, h: 0.30, fontSize: 13.5, bold: true, color: GREEN, fontFace: 'Arial', margin: 0 });
    const secPoints = [
      'AES-256-GCM encrypted keys & tokens in SQLite WAL.',
      'Per-seat isolated WhatsApp/Gmail + SHA-256 hashed sessions.',
      'Anti-ban WhatsApp rate guard + exponential auto-reconnect.',
      'Realpath + symlink guard blocks all out-of-folder reads.',
      'Full timestamped audit log of every sync & sent message.',
    ];
    s.addText(
      secPoints.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
      { x: 6.60, y: 1.86, w: 2.65, h: 2.85, fontSize: 9.8, color: TEXT, fontFace: 'Arial', paraSpaceAfter: 9, lineSpacing: 13.5, valign: 'top', margin: 0 }
    );
    addFooter(s, 7);
  }

  // SLIDE 8 — ROI & PRICING
  {
    const s = pptx.addSlide();
    addHeader(s, 'Commercial Model', 'High-ROI Pricing Built for Export & B2B Teams');

    // ROI callout banner
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.55, y: 1.18, w: 8.90, h: 0.44, rectRadius: 0.08,
      fill: { color: '0C2438' }, line: { color: ACCENT, width: 1 },
    });
    s.addText(
      'ROI:  1 missed export order or 2 hrs/day across 5 staff = ₹1,00,000+/mo lost.  Lumus pays for itself in Week 1.',
      { x: 0.72, y: 1.24, w: 8.56, h: 0.32, fontSize: 10.5, bold: true, color: TEXT, fontFace: 'Arial', valign: 'middle', margin: 0 }
    );

    const tiers = [
      {
        name: 'Company Operations (30-Day Pilot)',
        price: '₹40,000 / mo',
        sub: 'Up to 10 seats  ·  ₹25,000 setup waived for founding pilots',
        accent: ACCENT,
        points: [
          'On-prem Windows PC install or isolated HTTPS workspace',
          'Per-seat WhatsApp + Gmail + Voice Notes + PDF/Excel/PPTX',
          'Gemini 2.5 Flash AI included (or BYOK) + anti-ban rate guard',
          'Founder onboarding, 2 standard quote templates & direct SLA',
        ],
      },
      {
        name: 'Enterprise & Multi-Desk Plan',
        price: '₹65,000 / mo',
        sub: 'Up to 25 seats  ·  Priority SLA & Dedicated Support',
        accent: GREEN,
        points: [
          'Everything in Operations + Gemini 2.5 Pro / Claude Sonnet tier',
          'Dedicated deployment, auto-reconnect health & daily backups',
          'Custom Tally / ERP workflows (scoped via one-time setup fee)',
          'Daily leadership digest & full compliance audit logs',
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

  // SLIDE 9 — 30-DAY PILOT ROADMAP + FOUNDER CREDENTIALS
  {
    const s = pptx.addSlide();
    addHeader(s, 'Next Steps', '30-Day Pilot Rollout & Founder Contact');
    const phases = [
      { wk: 'WEEK 1', title: 'Setup & Calibration', desc: 'Install on office PC, onboard 5 export staff, link WhatsApp & Gmail, approve local folders, and load buyer rules.' },
      { wk: 'WEEKS 2–3', title: 'Live Operations', desc: 'Daily buyer triage, voice-note transcription, PDF quote generation, and approved WhatsApp + Gmail follow-ups.' },
      { wk: 'WEEK 4', title: 'ROI & Scale Review', desc: 'Review hours saved, response speed, and audit logs with leadership — decide on full company rollout.' },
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
      'NIT Rourkela  ·  Former Robotics Software Intern, ISRO (HSFC)  ·  Software Lead, Tiburon AUV\n+91 9074713467  ·  alyaminbinharis@gmail.com  ·  github.com/YaminHaris',
      { x: 1.60, y: 4.30, w: 7.60, h: 0.55, fontSize: 10.2, color: MUTED, lineSpacing: 16, fontFace: 'Arial', margin: 0 }
    );
    addFooter(s, 9);
  }

  await pptx.writeFile({ fileName: OUT });
  console.log('DECK_REBUILT:', OUT);
}

buildDeck().catch((e) => {
  console.error(e);
  process.exit(1);
});
