#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
APP_DIR="$(pwd)"

echo "============================================"
echo "  Lumus - Linux Desktop Installer"
echo "============================================"

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 24 ]; then
  echo "[ERROR] Node.js 24+ is required (found: $(node -v 2>/dev/null || echo none))."
  exit 1
fi

echo "[1/3] Installing dependencies..."
npm ci --omit=dev

if [ ! -f "$APP_DIR/.env" ]; then
  echo "[2/3] Generating encrypted .env..."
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

echo "[3/3] Creating Start Script & Desktop App Entry..."
cat > "$APP_DIR/installers/linux/start-lumus.sh" <<EOF
#!/usr/bin/env bash
cd "$APP_DIR"
export NODE_ENV=production
if ! curl -fsS http://127.0.0.1:4173/api/health >/dev/null 2>&1; then
  nohup node server/index.js >/tmp/lumus.log 2>&1 &
  sleep 2
fi
if command -v google-chrome >/dev/null 2>&1; then
  google-chrome --app=http://localhost:4173 >/dev/null 2>&1 &
elif command -v chromium-browser >/dev/null 2>&1; then
  chromium-browser --app=http://localhost:4173 >/dev/null 2>&1 &
else
  xdg-open http://localhost:4173 >/dev/null 2>&1 &
fi
EOF
chmod +x "$APP_DIR/installers/linux/start-lumus.sh"

mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/lumus.desktop" <<EOF
[Desktop Entry]
Name=Lumus
Comment=Ambient AI Operations Workspace
Exec=$APP_DIR/installers/linux/start-lumus.sh
Terminal=false
Type=Application
Categories=Office;Utility;
EOF

echo "Done! You can now launch Lumus from your Applications menu or run $APP_DIR/installers/linux/start-lumus.sh"
