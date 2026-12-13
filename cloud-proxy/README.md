# Lumus Cloud Proxy & License Kill-Switch

Deploy in 2 minutes on Cloudflare's free tier (100,000 requests/day free):

```bash
cd /home/yamin/Development/lumus-app/cloud-proxy
npx wrangler login
npx wrangler kv namespace create LICENSES
# Paste the returned id into wrangler.toml under [[kv_namespaces]]

npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put ADMIN_SECRET
npx wrangler deploy
```

### Manage Client Licenses (Instant Kill-Switch)
```bash
export LUMUS_PROXY_URL="https://lumus-cloud-proxy.<your-subdomain>.workers.dev"
export LUMUS_ADMIN_SECRET="<your-admin-secret>"

# Create a client license key (10 seats, 35-day pilot)
./manage_licenses.sh create "Bismi Cashew" 10 operations 35

# Instant kill-switch if they stop paying
./manage_licenses.sh pause LUMUS-BISMI-XXXXXXXX

# Re-enable after payment (+30 days)
./manage_licenses.sh resume LUMUS-BISMI-XXXXXXXX 30

# Check usage & token volume across all clients
./manage_licenses.sh list
```
