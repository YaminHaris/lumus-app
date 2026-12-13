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

function isReadableOcr(text) {
  if (!text || text.length < 12) return false;
  const alnum = (text.match(/[a-zA-Z0-9]/g) || []).length;
  const ratio = alnum / text.length;
  const realWords = (text.match(/\b[a-zA-Z]{3,}\b/g) || []).length;
  return ratio >= 0.55 && realWords >= 3;
}

function extractImageOcr(imagePath) {
  return new Promise((resolve) => {
    execFile('tesseract', [imagePath, 'stdout', '--psm', '6'], { timeout: 25000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      const cleaned = String(stdout || '')
        .replace(/\s+/g, ' ')
        .trim();
      resolve(isReadableOcr(cleaned) ? cleaned.slice(0, 1200) : null);
    });
  });
}

async function transcribeWithGemini(audioPath, apiKey) {
  const key = String(apiKey || process.env.DEFAULT_LLM_API_KEY || '').trim();
  if (!key) return null;
  try {
    const buf = fs.readFileSync(audioPath);
    if (!buf || buf.length === 0 || buf.length > 10 * 1024 * 1024) return null;
    const b64 = buf.toString('base64');
    const ext = path.extname(audioPath).toLowerCase();
    const mimeType = ext === '.mp3' ? 'audio/mpeg' : ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : 'audio/ogg';
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribe this WhatsApp voice note accurately in its spoken language (English, Malayalam, or Hindi). If it is in Malayalam, write clear Manglish or Malayalam as spoken. Return ONLY the transcript text with no extra commentary.',
              },
              { inlineData: { mimeType, data: b64 } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    if (!text) return null;
    return { ok: true, text, language: 'auto' };
  } catch {
    return null;
  }
}

async function transcribeAudio(audioPath, apiKey = '') {
  // 1. Prefer Gemini 2.5 Flash multimodal API (zero Python/Whisper required — works on all Windows PCs)
  const geminiRes = await transcribeWithGemini(audioPath, apiKey);
  if (geminiRes && geminiRes.text) return geminiRes;

  // 2. Local Whisper fallback (Linux/dev)
  return new Promise((resolve) => {
    const pyBin = fs.existsSync(WHISPER_PYTHON)
      ? WHISPER_PYTHON
      : process.platform === 'win32'
      ? 'python'
      : 'python3';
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
