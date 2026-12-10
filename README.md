# Lumus v1.0 — Ambient B2B Ops Workspace

Encrypted multi-user desktop & mobile PWA copilot for WhatsApp, Gmail, PDF invoices/Bills of Lading, image OCR, and multilingual voice notes.

## Quick Start (Local — Node 24)
```bash
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
cd /home/yamin/Development/lumus-app
npm start
```
Open **`http://localhost:4173`**, create your Owner account, and link WhatsApp (QR) + Sign in with Google.

## Production Deployment (VPS with Automatic HTTPS)
1. Point a domain (e.g. `app.lumus.in`) to your VPS IP.
2. Copy `.env.example` → `.env` and fill in `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DEFAULT_LLM_PROVIDER=gemini`, `DEFAULT_LLM_MODEL=gemini-2.0-flash`, and `DEFAULT_LLM_API_KEY`.
3. Add `https://app.lumus.in/api/email/oauth/google/callback` to your Google Cloud OAuth Authorized Redirect URIs.
4. Launch:
```bash
LUMUS_DOMAIN=app.lumus.in docker compose up -d --build
```

## Security Architecture
- **Auth:** Salted `scrypt` password hashing (`timingSafeEqual`), HTTP-only `SameSite=Lax` session cookies, per-IP rate limiting, strict auth middleware on all `/api/*` routes.
- **Encryption at rest:** All API keys, Gmail OAuth tokens, and IMAP passwords are encrypted with **AES-256-GCM** (`LUMUS_MASTER_KEY` in `.env`, `chmod 600`) inside SQLite WAL (`data/lumus.db`).
- **Multi-user isolation:** Every employee has isolated WhatsApp Baileys sessions (`data/wa-auth/<userId>`), Gmail tokens, inbox items, threads, and memory.
- **Human-in-the-loop:** Lumus never sends a WhatsApp message or email without an explicit **Approve & Send Live** click.
