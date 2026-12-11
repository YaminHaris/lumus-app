const path = require('path');
const PptxGenJS = require('pptxgenjs');

async function buildDeckMl() {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9'; // 10.0 x 5.625 in
  pptx.author = 'Al Yamin Bin Haris — Lumus';
  pptx.title = 'Lumus — AI ഓപ്പറേഷൻസ് വർക്ക്‌സ്‌പേസ്';

  const ASSETS = path.join(__dirname, 'assets');
  const LOGO = path.join(ASSETS, 'lumus_logo.png');
  const OUT = path.join(__dirname, 'Lumus_Deck_Malayalam.pptx');

  const FONT = 'Noto Sans Malayalam';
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
    slide.addText(kicker, {
      x: 0.55, y: 0.22, w: 8.3, h: 0.24,
      fontSize: 9.5, bold: true, color: ACCENT, fontFace: FONT, margin: 0,
    });
    slide.addText(title, {
      x: 0.55, y: 0.46, w: 8.3, h: 0.54,
      fontSize: 16.5, bold: true, color: TEXT, fontFace: FONT, margin: 0,
    });
    slide.addShape(pptx.ShapeType.rect, { x: 0.55, y: 1.06, w: 8.9, h: 0.012, fill: { color: BORDER } });
  }

  function addFooter(slide, pageNum) {
    slide.addText('LUMUS  ·  AI ഓപ്പറേഷൻസ് വർക്ക്‌സ്‌പേസ്', {
      x: 0.55, y: 5.26, w: 6, h: 0.22, fontSize: 8.5, color: MUTED, fontFace: FONT, margin: 0,
    });
    slide.addText(`${pageNum} / 9`, {
      x: 8.55, y: 5.26, w: 0.9, h: 0.22, fontSize: 8.5, color: MUTED, align: 'right', fontFace: FONT, margin: 0,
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

    s.addText('എക്സ്പോർട്ട് & B2B കമ്പനികൾക്കുള്ള\nAI ഓപ്പറേഷൻസ് വർക്ക്‌സ്‌പേസ്', {
      x: 0.65, y: 1.62, w: 8.7, h: 1.40,
      fontSize: 29, bold: true, color: TEXT, fontFace: FONT, lineSpacing: 40, margin: 0,
    });
    s.addText(
      'WhatsApp, Gmail, വോയ്‌സ് നോട്ടുകൾ, PDF, Excel, ക്ലയന്റ് ഫോളോ-അപ്പുകൾ എന്നിവയെല്ലാം\nഒരൊറ്റ സുരക്ഷിത ഡെസ്ക്ടോപ്പ് & മൊബൈൽ ആപ്പിൽ — നിങ്ങളുടെ അനുമതിയോടെ മാത്രം മെസ്സേജുകൾ അയക്കുന്നു.',
      { x: 0.65, y: 3.16, w: 8.5, h: 0.85, fontSize: 12.5, color: MUTED, fontFace: FONT, lineSpacing: 21, margin: 0 }
    );
    s.addShape(pptx.ShapeType.rect, { x: 0.65, y: 4.22, w: 8.7, h: 0.015, fill: { color: BORDER } });
    s.addText(
      'Al Yamin Bin Haris  ·  NIT Rourkela  ·  Former Robotics Software Intern, ISRO (HSFC)\nSoftware Lead, Tiburon AUV  ·  +91 9074713467  ·  alyaminbinharis@gmail.com',
      { x: 0.65, y: 4.42, w: 8.7, h: 0.55, fontSize: 10, color: MUTED, fontFace: 'Arial', lineSpacing: 16, margin: 0 }
    );
  }

  // SLIDE 2 — THE PROBLEM
  {
    const s = pptx.addSlide();
    addHeader(s, 'പ്രധാന വെല്ലുവിളികൾ', 'പല ആപ്പുകളിലായി സമയം നഷ്ടപ്പെടുന്നു');
    const cards = [
      {
        num: '01',
        title: 'പ്രധാന അന്വേഷണങ്ങൾ നഷ്ടപ്പെടുന്നു',
        body: 'ബയർമാരുടെ RFQ-കളും, CIF/FOB ക്വോട്ടുകളും, കപ്പൽ കട്ട്-ഓഫുകളും WhatsApp ഗ്രൂപ്പുകളിലും സ്പാം മെയിലുകളിലും മുങ്ങിപ്പോകുന്നു.',
      },
      {
        num: '02',
        title: 'ദിവസവും 2+ മണിക്കൂർ അഡ്മിൻ ജോലി',
        body: 'ഒരു ക്വോട്ട് തയ്യാറാക്കി അയക്കാൻ തന്നെ സ്റ്റാഫ് WhatsApp, Gmail, Excel, PDF എന്നിവയ്ക്കിടയിൽ മാറിമാറി നോക്കേണ്ടി വരുന്നു.',
      },
      {
        num: '03',
        title: 'വോയ്‌സ് നോട്ടുകളും ഡോക്യുമെന്റുകളും',
        body: 'മലയാളത്തിലും ഇംഗ്ലീഷിലും ഹിന്ദിയിലും വരുന്ന വോയ്‌സ് നോട്ടുകളും PDF Bill of Lading-ഉം കമ്പനി റെക്കോർഡുകളിൽ സേവ് ആകുന്നില്ല.',
      },
      {
        num: '04',
        title: 'സാധാരണ AI ചാറ്റ്ബോട്ടുകൾ പോരാ',
        body: 'ChatGPT-യും Grok-ഉം കമ്പനിയുടെ WhatsApp-ഉം Gmail-ഉം ഓഫീസ് കമ്പ്യൂട്ടറിലെ ഫയലുകളും കാണാൻ കഴിയില്ല.',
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
      s.addText(c.num, { x: x + 0.24, y: y + 0.16, w: 0.6, h: 0.24, fontSize: 11, bold: true, color: ACCENT, fontFace: 'Arial', margin: 0 });
      s.addText(c.title, { x: x + 0.24, y: y + 0.42, w: 3.82, h: 0.34, fontSize: 12.5, bold: true, color: TEXT, fontFace: FONT, margin: 0 });
      s.addText(c.body, { x: x + 0.24, y: y + 0.80, w: 3.82, h: 0.78, fontSize: 9.8, color: MUTED, fontFace: FONT, lineSpacing: 14.5, valign: 'top', margin: 0 });
    });
    addFooter(s, 2);
  }

  // SLIDE 3 — THE SOLUTION (LIVE SCREENSHOT 02)
  {
    const s = pptx.addSlide();
    addHeader(s, 'പ്രൊഡക്റ്റ് ഓവർവ്യൂ', 'ദൈനംദിന ജോലികൾക്കായി ഒരൊറ്റ കമാൻഡ് സെന്റർ');
    addFramedScreenshot(s, '02_workspace_overview.png');

    const bullets = [
      { title: 'ഓട്ടോമാറ്റിക് സ്പാം ഫിൽട്ടർ', desc: 'പ്രൊമോഷനുകളും OTP-കളും ഗ്രൂപ്പ് ചാറ്റുകളും മാറ്റി പ്രധാന ബയർ മെസ്സേജുകൾ മാത്രം മുന്നിൽ കാണിക്കുന്നു.' },
      { title: '100% മനുഷ്യ നിയന്ത്രണം', desc: 'Lumus ക്വോട്ടുകളും മറുപടികളും തയ്യാറാക്കും — ജീവനക്കാരൻ Approve അമർത്തിയാൽ മാത്രമേ അയക്കൂ.' },
      { title: 'വേഗതയേറിയ AI എഞ്ചിൻ', desc: 'Gemini 2.5 Flash (അല്ലെങ്കിൽ Pro / Claude) ഉപയോഗിച്ച് 2 സെക്കൻഡിനുള്ളിൽ മറുപടികൾ തയ്യാറാക്കുന്നു.' },
    ];
    bullets.forEach((b, i) => {
      const y = 1.24 + i * 1.24;
      s.addShape(pptx.ShapeType.roundRect, {
        x: 6.40, y, w: 3.05, h: 1.12, rectRadius: 0.10,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(b.title, { x: 6.56, y: y + 0.12, w: 2.74, h: 0.26, fontSize: 10.5, bold: true, color: ACCENT, fontFace: FONT, margin: 0 });
      s.addText(b.desc, { x: 6.56, y: y + 0.42, w: 2.74, h: 0.64, fontSize: 9.0, color: MUTED, fontFace: FONT, lineSpacing: 13, valign: 'top', margin: 0 });
    });
    addFooter(s, 3);
  }

  // SLIDE 4 — THREAD VIEW & MULTIMODAL INBOX (LIVE SCREENSHOT 03)
  {
    const s = pptx.addSlide();
    addHeader(s, 'ഒറ്റ സ്ക്രീനിൽ എല്ലാം', 'WhatsApp & Gmail ചരിത്രം, ഫയലുകൾ, നേരിട്ടുള്ള മറുപടികൾ');
    addFramedScreenshot(s, '03_thread_view_wa.png');

    const bullets = [
      { title: 'Thread View പാനൽ', desc: 'ഓരോ ബയറുടെയും മുഴുവൻ WhatsApp ചാറ്റുകളും Gmail ഇമെയിലുകളും ആപ്പ് മാറാതെ തന്നെ വായിക്കാം.' },
      { title: 'ഇമേജ്, PDF & വോയ്‌സ് നോട്ട്', desc: 'ചിത്രങ്ങളും PDF-കളും നേരിട്ട് തുറക്കാം; വോയ്‌സ് നോട്ടുകൾ കേൾക്കാനും മലയാളം/ഇംഗ്ലീഷ് ടെക്സ്റ്റായി വായിക്കാനും കഴിയും.' },
      { title: 'ഫയലുകളോടെ മറുപടി അയക്കാം', desc: 'അറ്റാച്ച്‌മെന്റുകളോടെ നേരിട്ട് മറുപടി അയക്കാം, അല്ലെങ്കിൽ "Draft with Lumus" വഴി AI സഹായം തേടാം.' },
    ];
    bullets.forEach((b, i) => {
      const y = 1.24 + i * 1.24;
      s.addShape(pptx.ShapeType.roundRect, {
        x: 6.40, y, w: 3.05, h: 1.12, rectRadius: 0.10,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(b.title, { x: 6.56, y: y + 0.12, w: 2.74, h: 0.26, fontSize: 10.5, bold: true, color: GREEN, fontFace: FONT, margin: 0 });
      s.addText(b.desc, { x: 6.56, y: y + 0.42, w: 2.74, h: 0.64, fontSize: 9.0, color: MUTED, fontFace: FONT, lineSpacing: 13, valign: 'top', margin: 0 });
    });
    addFooter(s, 4);
  }

  // SLIDE 5 — REAL ADMIN EXECUTION
  {
    const s = pptx.addSlide();
    addHeader(s, 'ചാറ്റ്ബോട്ടിനപ്പുറം', 'നിങ്ങൾ തിരഞ്ഞെടുക്കുന്ന കമ്പ്യൂട്ടർ ഫോൾഡറുകളിൽ നേരിട്ട് പ്രവർത്തിക്കുന്നു');
    const cols = [
      {
        title: '1. കമ്പനി ഫയലുകൾ വായിക്കുന്നു',
        color: ACCENT,
        items: [
          'നിങ്ങൾ അനുവദിക്കുന്ന ഫോൾഡറുകൾ മാത്രം (Windows, Mac, Linux)',
          'Excel (.xlsx) റേറ്റ് കാർഡുകൾ, PDF ബില്ലുകൾ, ഇൻവോയ്‌സുകൾ വായിക്കുന്നു',
          'അനുവാദമില്ലാത്ത മറ്റ് ഫോൾഡറുകളിലേക്ക് പ്രവേശനമില്ല',
        ],
      },
      {
        title: '2. ഡോക്യുമെന്റുകൾ നിർമ്മിക്കുന്നു',
        color: GREEN,
        items: [
          'കമ്പനിയുടെ പ്രൊഫഷണൽ PDF ക്വോട്ടുകളും ഇൻവോയ്‌സുകളും',
          'അപ്ഡേറ്റ് ചെയ്ത Excel (.xlsx) ഓർഡർ ട്രാക്കറുകൾ',
          'ക്ലയന്റുകൾക്കും മീറ്റിംഗുകൾക്കുമുള്ള PowerPoint (.pptx) സ്ലൈഡുകൾ',
        ],
      },
      {
        title: '3. കൃത്യമായ ആളുകളിലേക്ക് അയക്കുന്നു',
        color: PURPLE,
        items: [
          'WhatsApp, Gmail വഴി ഒരു കമ്പനിയിലെ ബന്ധപ്പെട്ടവരെ കണ്ടെത്തുന്നു',
          'തയ്യാറാക്കിയ PDF / Excel ഫയലുകൾ തനിയെ അറ്റാച്ച് ചെയ്യുന്നു',
          'നിങ്ങളുടെ Approve ക്ലിക്കിന് ശേഷം ഒന്നിച്ച് അയക്കുന്നു',
        ],
      },
    ];
    cols.forEach((c, i) => {
      const x = 0.55 + i * 3.05;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: 1.28, w: 2.80, h: 3.62, rectRadius: 0.12,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(c.title, { x: x + 0.18, y: 1.46, w: 2.44, h: 0.36, fontSize: 11.2, bold: true, color: c.color, fontFace: FONT, margin: 0 });
      s.addShape(pptx.ShapeType.rect, { x: x + 0.18, y: 1.88, w: 2.44, h: 0.012, fill: { color: BORDER } });
      s.addText(
        c.items.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
        { x: x + 0.18, y: 2.04, w: 2.44, h: 2.70, fontSize: 9.5, color: TEXT, fontFace: FONT, paraSpaceAfter: 11, lineSpacing: 14.5, valign: 'top', margin: 0 }
      );
    });
    addFooter(s, 5);
  }

  // SLIDE 6 — 60-SECOND ONBOARDING (LIVE SCREENSHOT 04)
  {
    const s = pptx.addSlide();
    addHeader(s, 'ലളിതമായ സെറ്റപ്പ്', '60 സെക്കൻഡിൽ ഓഫീസ് PC-യിലും ഫോണിലും ഇൻസ്റ്റാൾ ചെയ്യാം');
    addFramedScreenshot(s, '04_setup_onboarding.png');

    s.addShape(pptx.ShapeType.roundRect, {
      x: 6.40, y: 1.24, w: 3.05, h: 3.60, rectRadius: 0.12,
      fill: { color: CARD }, line: { color: BORDER, width: 1 },
    });
    s.addText('4 ലളിതമായ ഘട്ടങ്ങൾ', { x: 6.56, y: 1.44, w: 2.72, h: 0.30, fontSize: 12, bold: true, color: ACCENT, fontFace: FONT, margin: 0 });
    const steps = [
      '1. Windows ഓഫീസ് PC-യിൽ 1-ക്ലിക്ക് ഇൻസ്റ്റാളർ വഴി തുറക്കുക.',
      '2. WhatsApp QR സ്കാൻ ചെയ്യുക — പഴയ ചാറ്റുകൾ തനിയെ ലോഡ് ആകും.',
      '3. "Sign in with Google" വഴി കമ്പനി Gmail ബന്ധിപ്പിക്കുക.',
      '4. "Choose Folder…" വഴി Quotes / Shipments ഫോൾഡറുകൾ തിരഞ്ഞെടുക്കുക.',
    ];
    s.addText(
      steps.map((t) => ({ text: t, options: { breakLine: true } })),
      { x: 6.56, y: 1.88, w: 2.72, h: 2.80, fontSize: 9.6, color: TEXT, fontFace: FONT, paraSpaceAfter: 12, lineSpacing: 14, valign: 'top', margin: 0 }
    );
    addFooter(s, 6);
  }

  // SLIDE 7 — SECURITY & AUDITABILITY (LIVE SCREENSHOT 05)
  {
    const s = pptx.addSlide();
    addHeader(s, 'സുരക്ഷയും നിയന്ത്രണവും', 'AES-256 എൻക്രിപ്ഷനും സമ്പൂർണ്ണ ഓഡിറ്റ് ലോഗും');
    addFramedScreenshot(s, '05_memory_audit_logs.png');

    s.addShape(pptx.ShapeType.roundRect, {
      x: 6.40, y: 1.24, w: 3.05, h: 3.60, rectRadius: 0.12,
      fill: { color: CARD }, line: { color: BORDER, width: 1 },
    });
    s.addText('സുരക്ഷാ സംവിധാനങ്ങൾ', { x: 6.56, y: 1.44, w: 2.72, h: 0.30, fontSize: 12, bold: true, color: GREEN, fontFace: FONT, margin: 0 });
    const secPoints = [
      'കമ്പനി ഫയലുകളും ഡാറ്റയും നിങ്ങളുടെ സ്വന്തം ഓഫീസ് PC-യിൽ തന്നെ.',
      'API കീകളും ടോക്കണുകളും AES-256-GCM വഴി എൻക്രിപ്റ്റ് ചെയ്യുന്നു.',
      'ഓരോ ജീവനക്കാരനും പ്രത്യേകം WhatsApp / Gmail സുരക്ഷാ അക്കൗണ്ട്.',
      'അനുവദിച്ച ഫോൾഡറിന് പുറത്തുള്ള ഫയലുകൾ വായിക്കുന്നത് തടയുന്നു.',
      'അയക്കുന്ന എല്ലാ മെസ്സേജുകളുടെയും ഫയലുകളുടെയും പൂർണ്ണ ഓഡിറ്റ് ലോഗ്.',
    ];
    s.addText(
      secPoints.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
      { x: 6.56, y: 1.84, w: 2.72, h: 2.90, fontSize: 9.0, color: TEXT, fontFace: FONT, paraSpaceAfter: 8, lineSpacing: 13, valign: 'top', margin: 0 }
    );
    addFooter(s, 7);
  }

  // SLIDE 8 — ROI & PRICING
  {
    const s = pptx.addSlide();
    addHeader(s, 'വിലനിർണ്ണയം', 'കമ്പനികൾക്ക് ലാഭകരമായ പൈലറ്റ് & ഗ്രോത്ത് പ്ലാനുകൾ');
    const tiers = [
      {
        name: '30-ദിവസത്തെ പൈലറ്റ് പ്ലാൻ',
        price: '₹15,000 / മാസം',
        sub: '5 ജീവനക്കാർ വരെ  ·  സമ്പൂർണ്ണ സെറ്റപ്പ്',
        accent: ACCENT,
        points: [
          'ഓഫീസ് Windows PC-യിൽ നേരിട്ടുള്ള ഇൻസ്റ്റാളേഷൻ',
          'WhatsApp + Gmail + വോയ്‌സ് നോട്ട് + PDF/Excel/PPTX എഞ്ചിൻ',
          'Gemini 2.5 Flash AI (അല്ലെങ്കിൽ കമ്പനിയുടെ സ്വന്തം API Key)',
          'കമ്പനിയുടെ നിയമങ്ങൾക്കനുസരിച്ചുള്ള ഫൗണ്ടർ ഓൺബോർഡിംഗ്',
        ],
      },
      {
        name: 'കമ്പനി ഗ്രോത്ത് പ്ലാൻ',
        price: '₹25,000 / മാസം',
        sub: '15 ജീവനക്കാർ വരെ  ·  മുൻഗണനാ സപ്പോർട്ട്',
        accent: GREEN,
        points: [
          'പൈലറ്റ് ഫീച്ചറുകൾക്കൊപ്പം Gemini 2.5 Pro / Claude Sonnet',
          'പ്രത്യേക ബാക്കപ്പുകളും മുഴുവൻ ടീമിനുമുള്ള സെറ്റപ്പും',
          'കമ്പനിയുടെ Excel / Tally ടെംപ്ലേറ്റുകളുമായുള്ള സംയോജനം',
          'പ്രതിദിന റിപ്പോർട്ടുകളും സമ്പൂർണ്ണ കംപ്ലയൻസ് ലോഗുകളും',
        ],
      },
    ];
    tiers.forEach((t, i) => {
      const x = 0.55 + i * 4.60;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: 1.28, w: 4.30, h: 3.66, rectRadius: 0.14,
        fill: { color: CARD }, line: { color: t.accent, width: 1.5 },
      });
      s.addText(t.name, { x: x + 0.28, y: 1.46, w: 3.74, h: 0.30, fontSize: 13.5, bold: true, color: TEXT, fontFace: FONT, margin: 0 });
      s.addText(t.price, { x: x + 0.28, y: 1.82, w: 3.74, h: 0.44, fontSize: 22, bold: true, color: t.accent, fontFace: FONT, margin: 0 });
      s.addText(t.sub, { x: x + 0.28, y: 2.32, w: 3.74, h: 0.24, fontSize: 10, color: MUTED, fontFace: FONT, margin: 0 });
      s.addShape(pptx.ShapeType.rect, { x: x + 0.28, y: 2.64, w: 3.74, h: 0.012, fill: { color: BORDER } });
      s.addText(
        t.points.map((p) => ({ text: p, options: { bullet: true, breakLine: true } })),
        { x: x + 0.28, y: 2.80, w: 3.74, h: 2.00, fontSize: 9.8, color: TEXT, fontFace: FONT, paraSpaceAfter: 9, lineSpacing: 14, valign: 'top', margin: 0 }
      );
    });
    addFooter(s, 8);
  }

  // SLIDE 9 — 30-DAY PILOT ROADMAP + FOUNDER CREDENTIALS
  {
    const s = pptx.addSlide();
    addHeader(s, 'അടുത്ത ഘട്ടം', '30-ദിവസത്തെ പൈലറ്റ് പ്ലാനും ബന്ധപ്പെടാനുള്ള വിവരങ്ങളും');
    const phases = [
      { wk: 'ആഴ്ച 1', title: 'സെറ്റപ്പും ക്രമീകരണവും', desc: 'ഓഫീസ് PC-യിൽ ഇൻസ്റ്റാൾ ചെയ്ത് 5 സ്റ്റാഫിന്റെ WhatsApp, Gmail, ഫോൾഡറുകൾ എന്നിവ ലിങ്ക് ചെയ്യുന്നു.' },
      { wk: 'ആഴ്ച 2–3', title: 'തത്സമയ പ്രവർത്തനം', desc: 'ബയർ മെസ്സേജുകളുടെ ഫിൽട്ടറിംഗ്, വോയ്‌സ് നോട്ട് വിവർത്തനം, PDF ക്വോട്ട് നിർമ്മാണം & ഫോളോ-അപ്പുകൾ.' },
      { wk: 'ആഴ്ച 4', title: 'ഫലപ്രാപ്തി അവലോകനം', desc: 'ലാഭിച്ച സമയവും പ്രവർത്തന വേഗതയും മാനേജ്‌മെന്റുമായി വിലയിരുത്തി കമ്പനിയിലുടനീളം വ്യാപിപ്പിക്കുന്നു.' },
    ];
    phases.forEach((p, i) => {
      const x = 0.55 + i * 3.05;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: 1.28, w: 2.80, h: 2.35, rectRadius: 0.12,
        fill: { color: CARD }, line: { color: BORDER, width: 1 },
      });
      s.addText(p.wk, { x: x + 0.20, y: 1.46, w: 2.40, h: 0.24, fontSize: 10, bold: true, color: ACCENT, fontFace: FONT, margin: 0 });
      s.addText(p.title, { x: x + 0.20, y: 1.76, w: 2.40, h: 0.30, fontSize: 12, bold: true, color: TEXT, fontFace: FONT, margin: 0 });
      s.addText(p.desc, { x: x + 0.20, y: 2.14, w: 2.40, h: 1.38, fontSize: 9.5, color: MUTED, fontFace: FONT, lineSpacing: 14.5, valign: 'top', margin: 0 });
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
  console.log('ML_DECK_BUILT:', OUT);
}

buildDeckMl().catch((e) => {
  console.error(e);
  process.exit(1);
});
