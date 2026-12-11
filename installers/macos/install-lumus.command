#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
APP_DIR="$(pwd)"

echo "============================================"
echo "  Lumus - macOS On-Premises Installer"
echo "============================================"

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 24 ]; then
  if command -v brew >/dev/null 2>&1; then
    echo "[1/4] Installing Node.js 24+ via Homebrew..."
    brew install node
  else
    echo "[ERROR] Node.js 24+ is required. Install from https://nodejs.org/ and re-run."
    exit 1
  fi
else
  echo "[1/4] Node.js $(node -v) detected."
fi

echo "[2/4] Installing dependencies..."
npm ci --omit=dev

if [ ! -f "$APP_DIR/.env" ]; then
  echo "[3/4] Generating encrypted .env..."
  MASTER_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  cat > "$APP_DIR/.env" <<EOF
NODE_ENV=production
PORT=4173
ALLOW_HOST_FOLDERS=true
LUMUS_MASTER_KEY=$MASTER_KEY
DEFAULT_LLM_PROVIDER=gemini
DEFAULT_LLM_MODEL=gemini-2.5-flash
DEFAULT_LLM_API_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
EOF
  chmod 600 "$APP_DIR/.env"
fi

echo "[4/4] Creating Desktop launcher (Lumus.command)..."
cat > "$HOME/Desktop/Lumus.command" <<EOF
#!/usr/bin/env bash
cd "$APP_DIR"
export NODE_ENV=production
if ! lsof -i :4173 >/dev/null 2>&1; then
  nohup node server/index.js >/tmp/lumus.log 2>&1 &
  sleep 2
fi
open "http://localhost:4173"
EOF
chmod +x "$HOME/Desktop/Lumus.command"

echo "Done! Double-click Lumus.command on your Desktop to launch."
"$HOME/Desktop/Lumus.command"
