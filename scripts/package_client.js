const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');
const JavaScriptObfuscator = require('javascript-obfuscator');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const STAGE_DIR = path.join(DIST_DIR, 'lumus-client');
const OUT_ZIP = path.join(DIST_DIR, 'Lumus-Installer-Bundle.zip');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const externalDeps = Object.keys(pkg.dependencies || {});

function obfuscateCode(code, isBrowser = false) {
  const res = JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false,
    selfDefending: false,
    simplify: true,
    splitStrings: true,
    splitStringsChunkLength: 10,
    stringArray: true,
    stringArrayCallsTransform: true,
    stringArrayEncoding: ['base64'],
    stringArrayIndexShift: true,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayThreshold: 0.75,
    target: isBrowser ? 'browser' : 'node',
  });
  return res.getObfuscatedCode();
}

async function buildClientBundle() {
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(STAGE_DIR, 'server'), { recursive: true });
  fs.mkdirSync(path.join(STAGE_DIR, 'web'), { recursive: true });

  // 1. Bundle all server/*.js into a single minified CommonJS file (externalizing node_modules)
  // Bake Lumus's Google OAuth desktop credentials from local .env into the obfuscated bundle so clients get 1-click Google Sign-In
  const localEnv = {};
  const localEnvPath = path.join(ROOT, '.env');
  if (fs.existsSync(localEnvPath)) {
    for (const line of fs.readFileSync(localEnvPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) localEnv[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  const defineMap = {};
  if (localEnv.GOOGLE_CLIENT_ID) {
    defineMap['process.env.LUMUS_DEFAULT_GOOGLE_CLIENT_ID'] = JSON.stringify(localEnv.GOOGLE_CLIENT_ID);
  }
  if (localEnv.GOOGLE_CLIENT_SECRET) {
    defineMap['process.env.LUMUS_DEFAULT_GOOGLE_CLIENT_SECRET'] = JSON.stringify(localEnv.GOOGLE_CLIENT_SECRET);
  }

  console.log('[1/4] Bundling & obfuscating server runtime...');
  const serverOut = path.join(STAGE_DIR, 'server', 'app.bundle.js');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server', 'index.js')],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    minify: true,
    define: defineMap,
    external: [...externalDeps, 'node:*'],
    outfile: serverOut,
  });
  const serverCode = fs.readFileSync(serverOut, 'utf8');
  fs.writeFileSync(serverOut, obfuscateCode(serverCode, false), 'utf8');

  // Copy optional helper script (transcribe.py) if present
  const transcribeSrc = path.join(ROOT, 'server', 'transcribe.py');
  if (fs.existsSync(transcribeSrc)) {
    fs.copyFileSync(transcribeSrc, path.join(STAGE_DIR, 'server', 'transcribe.py'));
  }

  // 2. Minify & obfuscate frontend web/app.js + minify web/styles.css + copy static web assets
  console.log('[2/4] Bundling & obfuscating web frontend...');
  for (const file of fs.readdirSync(path.join(ROOT, 'web'))) {
    const src = path.join(ROOT, 'web', file);
    const dst = path.join(STAGE_DIR, 'web', file);
    if (file === 'app.js') {
      const built = await esbuild.build({
        entryPoints: [src],
        bundle: false,
        minify: true,
        write: false,
        target: 'es2020',
      });
      fs.writeFileSync(dst, obfuscateCode(built.outputFiles[0].text, true), 'utf8');
    } else if (file === 'styles.css') {
      await esbuild.build({
        entryPoints: [src],
        bundle: false,
        minify: true,
        outfile: dst,
      });
    } else {
      fs.cpSync(src, dst, { recursive: true });
    }
  }

  // 3. Copy installers, .env.example, README.md, package-lock.json, and client package.json
  console.log('[3/4] Copying installers and production manifest...');
  for (const item of ['.env.example', 'README.md', 'package-lock.json', 'installers']) {
    const src = path.join(ROOT, item);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(STAGE_DIR, item), { recursive: true });
    }
  }

  const clientPkg = {
    name: 'lumus-workspace',
    version: pkg.version || '1.0.0',
    private: true,
    main: 'server/app.bundle.js',
    scripts: {
      start: 'node server/app.bundle.js',
    },
    dependencies: pkg.dependencies || {},
  };
  fs.writeFileSync(path.join(STAGE_DIR, 'package.json'), JSON.stringify(clientPkg, null, 2) + '\n', 'utf8');

  // 4. Zip into dist/Lumus-Installer-Bundle.zip
  console.log('[4/4] Creating Lumus-Installer-Bundle.zip...');
  if (fs.existsSync(OUT_ZIP)) fs.unlinkSync(OUT_ZIP);
  execFileSync('zip', ['-rq', OUT_ZIP, 'lumus-client'], { cwd: DIST_DIR });
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });

  const sizeKb = Math.round(fs.statSync(OUT_ZIP).size / 1024);
  console.log(`CLIENT_BUNDLE_READY: ${OUT_ZIP} (${sizeKb} KB)`);
}

buildClientBundle().catch((err) => {
  console.error('PACKAGE_FAILED:', err);
  process.exit(1);
});
