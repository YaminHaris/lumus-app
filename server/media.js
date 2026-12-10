const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const TRANSCRIBE_SCRIPT = path.join(__dirname, 'transcribe.py');
const WHISPER_PYTHON = '/home/yamin/Development/jarvis/.venv/bin/python';

function extractPdfText(pdfPath) {
  return new Promise((resolve) => {
    execFile('pdftotext', ['-layout', pdfPath, '-'], { timeout: 25000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      const cleaned = String(stdout || '')
        .replace(/\s+/g, ' ')
        .trim();
      resolve(cleaned ? cleaned.slice(0, 1500) : null);
    });
  });
}

function extractImageOcr(imagePath) {
  return new Promise((resolve) => {
    execFile('tesseract', [imagePath, 'stdout', '--psm', '6'], { timeout: 25000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      const cleaned = String(stdout || '')
        .replace(/\s+/g, ' ')
        .trim();
      resolve(cleaned && cleaned.length >= 4 ? cleaned.slice(0, 1200) : null);
    });
  });
}

function transcribeAudio(audioPath) {
  return new Promise((resolve) => {
    const pyBin = fs.existsSync(WHISPER_PYTHON) ? WHISPER_PYTHON : 'python3';
    execFile(pyBin, [TRANSCRIBE_SCRIPT, audioPath], { timeout: 90000 }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        const parsed = JSON.parse((stdout || '').trim());
        if (parsed.ok && parsed.text) return resolve(parsed);
      } catch {
        // ignore
      }
      resolve(null);
    });
  });
}

module.exports = {
  extractPdfText,
  extractImageOcr,
  transcribeAudio,
};
