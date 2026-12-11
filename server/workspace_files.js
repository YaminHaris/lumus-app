const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const PptxGenJS = require('pptxgenjs');
const { listApprovedFolders, logAudit } = require('./db');
const { extractPdfText, extractImageOcr } = require('./media');

const TEXT_EXTS = new Set(['.txt', '.md', '.csv', '.json', '.xml', '.html', '.log', '.tsv', '.yaml', '.yml']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const APP_ROOT = path.resolve(path.join(__dirname, '..'));
const APP_DATA_DIR = path.join(APP_ROOT, 'data');
const APP_ENV_FILE = path.join(APP_ROOT, '.env');

function isForbiddenServerPath(realPath) {
  if (realPath === APP_ENV_FILE || realPath === APP_DATA_DIR || realPath.startsWith(APP_DATA_DIR + path.sep)) {
    return true;
  }
  if (realPath === '/etc' || realPath.startsWith('/etc' + path.sep) || realPath === '/proc' || realPath.startsWith('/proc' + path.sep)) {
    return true;
  }
  return false;
}

/**
 * Strictly validates that targetPath is inside one of the user's approved folders.
 * Resolves symlinks via fs.realpathSync() and blocks sensitive server paths (.env, data/, /etc).
 */
function resolveApprovedPath(userId, targetPath) {
  const folders = listApprovedFolders(userId);
  if (!folders.length) {
    throw new Error('No approved local folders configured. Add a folder in Setup & API first.');
  }

  let candidate = String(targetPath || '').trim();
  if (!candidate) throw new Error('File path is required.');

  if (!path.isAbsolute(candidate)) {
    candidate = path.join(folders[0].path, candidate);
  }
  const normalized = path.resolve(candidate);

  // Resolve realpath (for existing files) or parent realpath (for new files) to stop symlink escapes
  let realTarget = normalized;
  if (fs.existsSync(normalized)) {
    if (fs.lstatSync(normalized).isSymbolicLink()) {
      logAudit(userId, 'security', `Blocked symlink file access: ${normalized}`, 'WARN');
      throw new Error('Access denied: symbolic links are not permitted.');
    }
    realTarget = fs.realpathSync(normalized);
  } else {
    const parent = path.dirname(normalized);
    if (fs.existsSync(parent)) {
      realTarget = path.join(fs.realpathSync(parent), path.basename(normalized));
    }
  }

  if (isForbiddenServerPath(realTarget)) {
    logAudit(userId, 'security', `Blocked access to protected system/app path: ${realTarget}`, 'WARN');
    throw new Error('Access denied: protected system or application path.');
  }

  const allowed = folders.some((f) => {
    try {
      const base = fs.existsSync(f.path) ? fs.realpathSync(f.path) : path.resolve(f.path);
      return realTarget === base || realTarget.startsWith(base + path.sep);
    } catch {
      return false;
    }
  });

  if (!allowed) {
    logAudit(userId, 'security', `Blocked out-of-sandbox file access attempt: ${realTarget}`, 'WARN');
    throw new Error(`Access denied: "${realTarget}" is outside your approved folders.`);
  }

  return realTarget;
}

function listApprovedFiles(userId, maxPerFolder = 40) {
  const folders = listApprovedFolders(userId);
  const results = [];

  for (const folder of folders) {
    if (!fs.existsSync(folder.path)) continue;
    try {
      const entries = fs.readdirSync(folder.path, { withFileTypes: true });
      let count = 0;
      for (const entry of entries) {
        if (count >= maxPerFolder) break;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(folder.path, entry.name);
        try {
          const stat = fs.statSync(full);
          results.push({
            folderId: folder.id,
            folderLabel: folder.label,
            name: entry.name,
            path: full,
            isDir: entry.isDirectory(),
            ext: path.extname(entry.name).toLowerCase(),
            sizeBytes: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          });
          count++;
        } catch {
          // skip unreadable entry
        }
      }
    } catch {
      // skip unreadable folder
    }
  }
  return results.sort((a, b) => (b.modifiedAt || '').localeCompare(a.modifiedAt || ''));
}

async function readWorkspaceFile(userId, targetPath) {
  const resolved = resolveApprovedPath(userId, targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`File not found: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    throw new Error('Target is a directory, not a file.');
  }

  const ext = path.extname(resolved).toLowerCase();
  if (ext === '.pdf') {
    const text = await extractPdfText(resolved);
    return { path: resolved, type: 'pdf', content: text || '(No extractable text in PDF)' };
  }

  if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(resolved);
    const out = [];
    wb.eachSheet((ws) => {
      out.push(`### Sheet: ${ws.name}`);
      let rowCount = 0;
      ws.eachRow((row) => {
        if (rowCount >= 100) return;
        const vals = row.values.slice(1).map((v) => (v && typeof v === 'object' ? v.text || v.result || JSON.stringify(v) : String(v ?? '')));
        out.push(vals.join(' | '));
        rowCount++;
      });
    });
    return { path: resolved, type: 'xlsx', content: out.join('\n').slice(0, 12000) };
  }

  if (IMAGE_EXTS.has(ext)) {
    const text = await extractImageOcr(resolved);
    return { path: resolved, type: 'image', content: text || '(No readable text detected in image)' };
  }

  if (TEXT_EXTS.has(ext)) {
    const content = fs.readFileSync(resolved, 'utf8').slice(0, 15000);
    return { path: resolved, type: 'text', content };
  }

  throw new Error(`Unsupported file type "${ext}". Supported: PDF, XLSX, CSV, MD, TXT, JSON, PNG/JPG.`);
}

function writeTextFile(userId, { outputPath, content }) {
  const resolved = resolveApprovedPath(userId, outputPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, String(content || ''), 'utf8');
  logAudit(userId, 'files', `Wrote text file: ${resolved}`);
  return { ok: true, path: resolved };
}

function createPdfDocument(userId, { outputPath, title, subtitle, sections = [], table = null }) {
  return new Promise((resolve, reject) => {
    try {
      const target = String(outputPath || '').endsWith('.pdf') ? outputPath : `${outputPath || 'document'}.pdf`;
      const resolved = resolveApprovedPath(userId, target);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });

      const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const stream = fs.createWriteStream(resolved);
      doc.pipe(stream);

      // Clean corporate header bar
      doc.rect(0, 0, doc.page.width, 82).fill('#0f172a');
      doc.fillColor('#ffffff').fontSize(20).font('Helvetica-Bold').text(title || 'Document', 50, 24);
      if (subtitle) {
        doc.fillColor('#94a3b8').fontSize(10.5).font('Helvetica').text(subtitle, 50, 50);
      }
      doc.fillColor('#38bdf8').fontSize(9).text(`Generated by Lumus · ${new Date().toISOString().slice(0, 10)}`, 50, 66);

      doc.moveDown(2.5);
      doc.fillColor('#0f172a');

      for (const sec of sections) {
        if (sec.heading) {
          doc.font('Helvetica-Bold').fontSize(12.5).fillColor('#0f172a').text(sec.heading);
          doc.moveDown(0.3);
        }
        if (sec.body) {
          doc.font('Helvetica').fontSize(10.5).fillColor('#334155').text(String(sec.body), { lineGap: 3 });
          doc.moveDown(0.9);
        }
      }

      if (table && Array.isArray(table.headers) && Array.isArray(table.rows)) {
        doc.moveDown(0.5);
        const startX = 50;
        const colW = (doc.page.width - 100) / Math.max(1, table.headers.length);
        let y = doc.y;

        doc.rect(startX, y, doc.page.width - 100, 22).fill('#e2e8f0');
        doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5);
        table.headers.forEach((h, i) => {
          doc.text(String(h), startX + i * colW + 6, y + 6, { width: colW - 10 });
        });
        y += 24;

        doc.font('Helvetica').fontSize(9.5).fillColor('#1e293b');
        for (const row of table.rows) {
          if (y > doc.page.height - 80) {
            doc.addPage();
            y = 50;
          }
          row.forEach((cell, i) => {
            doc.text(String(cell ?? ''), startX + i * colW + 6, y + 4, { width: colW - 10 });
          });
          y += 20;
          doc.moveTo(startX, y).lineTo(doc.page.width - 50, y).strokeColor('#e2e8f0').stroke();
        }
      }

      doc.end();
      stream.on('finish', () => {
        logAudit(userId, 'files', `Created PDF: ${resolved}`);
        resolve({ ok: true, path: resolved });
      });
      stream.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}

async function createExcelWorkbook(userId, { outputPath, sheetName = 'Sheet1', columns = [], rows = [] }) {
  const target = String(outputPath || '').endsWith('.xlsx') ? outputPath : `${outputPath || 'spreadsheet'}.xlsx`;
  const resolved = resolveApprovedPath(userId, target);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName || 'Sheet1');

  if (Array.isArray(columns) && columns.length > 0) {
    ws.columns = columns.map((c) =>
      typeof c === 'string'
        ? { header: c, key: c, width: Math.max(16, c.length + 6) }
        : { header: c.header || c.key, key: c.key || c.header, width: c.width || 18 }
    );
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  }

  for (const r of rows) {
    ws.addRow(r);
  }

  await wb.xlsx.writeFile(resolved);
  logAudit(userId, 'files', `Created Excel workbook: ${resolved}`);
  return { ok: true, path: resolved };
}

async function createPptxDeck(userId, { outputPath, title = 'Presentation', subtitle = '', slides = [] }) {
  const target = String(outputPath || '').endsWith('.pptx') ? outputPath : `${outputPath || 'deck'}.pptx`;
  const resolved = resolveApprovedPath(userId, target);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';

  // Cover slide
  const cover = pptx.addSlide();
  cover.background = { color: '0F172A' };
  cover.addText(title, { x: 0.7, y: 1.8, w: 8.6, h: 1.2, fontSize: 34, bold: true, color: 'F8FAFC' });
  if (subtitle) {
    cover.addText(subtitle, { x: 0.7, y: 3.1, w: 8.6, h: 0.8, fontSize: 16, color: '94A3B8' });
  }
  cover.addText(`Prepared via Lumus · ${new Date().toISOString().slice(0, 10)}`, {
    x: 0.7,
    y: 4.8,
    w: 8.6,
    h: 0.4,
    fontSize: 11,
    color: '38BDF8',
  });

  // Content slides
  for (const s of slides) {
    const sl = pptx.addSlide();
    sl.background = { color: '0B1120' };
    sl.addText(s.title || 'Overview', { x: 0.6, y: 0.45, w: 8.8, h: 0.65, fontSize: 24, bold: true, color: 'F8FAFC' });
    if (Array.isArray(s.bullets) && s.bullets.length > 0) {
      sl.addText(
        s.bullets.map((b) => ({ text: String(b), options: { bullet: true, breakLine: true } })),
        { x: 0.7, y: 1.35, w: 8.6, h: 3.8, fontSize: 15, color: 'E2E8F0', paraSpaceAfter: 10 }
      );
    } else if (s.body) {
      sl.addText(String(s.body), { x: 0.7, y: 1.35, w: 8.6, h: 3.8, fontSize: 15, color: 'E2E8F0' });
    }
  }

  await pptx.writeFile({ fileName: resolved });
  logAudit(userId, 'files', `Created PowerPoint deck: ${resolved}`);
  return { ok: true, path: resolved };
}

module.exports = {
  resolveApprovedPath,
  listApprovedFiles,
  readWorkspaceFile,
  writeTextFile,
  createPdfDocument,
  createExcelWorkbook,
  createPptxDeck,
};
