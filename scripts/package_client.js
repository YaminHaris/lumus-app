const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const STAGE_DIR = path.join(DIST_DIR, 'lumus-client');
const OUT_ZIP = path.join(DIST_DIR, 'Lumus-Installer-Bundle.zip');

const INCLUDE_ITEMS = [
  'package.json',
  'package-lock.json',
  '.env.example',
  'README.md',
  'server',
  'web',
  'installers',
];

fs.rmSync(STAGE_DIR, { recursive: true, force: true });
fs.mkdirSync(STAGE_DIR, { recursive: true });

for (const item of INCLUDE_ITEMS) {
  const src = path.join(ROOT, item);
  const dst = path.join(STAGE_DIR, item);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dst, { recursive: true });
  }
}

if (fs.existsSync(OUT_ZIP)) fs.unlinkSync(OUT_ZIP);
execFileSync('zip', ['-rq', OUT_ZIP, 'lumus-client'], { cwd: DIST_DIR });
fs.rmSync(STAGE_DIR, { recursive: true, force: true });

const sizeKb = Math.round(fs.statSync(OUT_ZIP).size / 1024);
console.log(`CLIENT_BUNDLE_READY: ${OUT_ZIP} (${sizeKb} KB)`);
