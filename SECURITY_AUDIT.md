# Security Audit Report — `lumus-app`

**Date:** 2026-12-10
**Scope:** `/home/yamin/Development/lumus-app` (`server/`, `web/`, `Dockerfile`, `docker-compose.yml`, `Caddyfile`, `desktop/tauri.conf.json`)

## Critical Findings
1. **Open Self-Registration + Arbitrary Server Folder Access (`server/index.js:172-206`, `server/index.js:278-288`):** Public `/api/auth/register` adds anyone to the company workspace, and `POST /api/folders` allows approving arbitrary server paths (e.g. `.env`, `data/lumus.db`, `data/wa-auth/`). **Fix:** Disable open registration after owner creation (invite-only/admin creation) and lock `POST /api/folders` to a per-user root (or disable host paths in server mode).
2. **Same-Origin Stored XSS via Email Attachment Proxy (`server/index.js:558-573`):** `GET /api/email/message/:msgId/attachment/:attId` trusts `req.query.mime` with `Content-Disposition: inline`, enabling same-origin HTML/JS execution bypassing CSP. **Fix:** Strict MIME allowlist (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `audio/ogg`), force `attachment` + `application/octet-stream` for all others, and send `Content-Security-Policy: default-src 'none'; sandbox`.
3. **Indirect Prompt Injection (`server/llm.js:37-60`, `web/app.js:238-242`):** Untrusted inbox text is concatenated into `SYSTEM_PROMPT`, `<memory>` auto-executes silently without approval, `batch_send` UI hides per-recipient `rec.attachmentPath`, and `agy` CLI runs in server mode. **Fix:** Separate untrusted inbox data into delimited user context, require approval for `<memory>`, render every `rec.attachmentPath`, and disable `agy` CLI in production.

## High Findings
4. **Symlink Escape in `resolveApprovedPath` (`server/workspace_files.js:16-42`):** Use `fs.realpathSync()` and reject symlinks.
5. **SSRF via `llm.baseUrl` / `imapHost` / `smtpHost` (`server/llm.js`, `server/email.js`):** Block private/loopback/link-local IPs and enforce HTTPS/standard mail ports.
6. **Email Header Injection (CRLF) in `sendGmailOAuth` (`server/google_oauth.js:182-209`):** Strip `[\r\n]` from `to`, `subject`, `fileMime`, `fileName`.
7. **OAuth Callback Session Mismatch & CSRF (`server/index.js:358-411`):** Require `requireAuth` + `req.user.id === entry.userId` on callback, use `PUBLIC_BASE_URL` instead of `req.get('host')`, and verify `Origin`/CSRF header on state-changing routes.
8. **Attribute-Context XSS & Regex HTML Sanitizer (`web/app.js:57-62`, `server/google_oauth.js:350-356`, `desktop/tauri.conf.json:22`):** Escape `"` and `'` in `escapeHtml()`, use DOMPurify/sanitize-html, remove `allow-popups-to-escape-sandbox`, set Tauri CSP.
9. **Ephemeral Master Key in Docker & Plaintext Cache (`server/security.js:12-32`):** Fail fast in production if `LUMUS_MASTER_KEY` is missing/invalid; remove legacy `server/store.js`, `server/memory.js`, and stale plaintext JSON files in `data/`.

## Medium & Low Findings
10. Hash session tokens with SHA-256 in SQLite, add session expiry sweep, wrap `decodeURIComponent` in `try/catch`, cap password length (128 chars), and use async `crypto.scrypt`.
11. Add per-email rate limiting alongside per-IP throttling.
12. Scope 25 MB JSON limit strictly to `/api/inbox/:id/reply` (keep global limit at 1 MB) and enforce server-side upload/download size & type caps.
13. Harden `Dockerfile` (read-only code owned by `root`, `HEALTHCHECK`), `docker-compose.yml` (`cap_drop: [ALL]`, `no-new-privileges:true`, `read_only: true`), and `Caddyfile` (HSTS, `max_size`).
14. Remove hardcoded personal phone (`+919074713467` in `web/index.html:133`), pass Gemini API key via `x-goog-api-key` header instead of URL query string, persist refreshed Google OAuth tokens back to SQLite, and restrict system-wide audit logs to `owner`.
