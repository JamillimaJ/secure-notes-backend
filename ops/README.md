# Backend Operations & Deployment (`backend/ops`)

This folder contains the self-contained Docker, MongoDB 7, Nginx, and VPS deployment scripts for the Secure Notes backend API.
It is configured to coexist safely alongside existing services on `15.252.79.109` (such as `abltravel-staging` on port `5000`) without port, container, or Nginx collisions.

## Architecture & Resource Guardrails

| Component | Configuration | Notes |
| :--- | :--- | :--- |
| **MongoDB 7 Container** | `secure-notes-prod-mongo-1` | `--wiredTigerCacheSizeGB 0.25`, `mem_limit: 400m`, least-privilege `readWrite` app user |
| **API Container** | `secure-notes-prod-api-1` | Multi-stage TypeScript build, non-root `app` user, `mem_limit: 256m`, bound to `127.0.0.1:5050` |
| **Nginx Virtual Host** | `/etc/nginx/sites-available/secure-notes-api` | Dedicated `server_name` (non-default), proxies to `127.0.0.1:5050` |
| **Mongoose Driver** | Standard `mongodb://` URI | Connects to Docker MongoDB 7 seamlessly via Mongoose (`MONGODB_URI` in `.env.api`) |

## Local Development with Docker MongoDB

Start a local MongoDB 7 instance on `127.0.0.1:27017`:

```bash
docker compose -f ops/docker-compose.local.yml up -d
cp .env.example .env
npm run seed
npm run dev
```

## VPS Deployment Commands

1. Copy [deploy.conf.example](file:///mnt/e/CODES/interview-task/backend/ops/deploy.conf.example) to `ops/deploy.conf` (gitignored) and set `SERVER_IP`, `SSH_HOST`, `SSH_KEY`, `API_DOMAIN`, `SSL_EMAIL`, and `CORS_ORIGIN`.
2. Run pre-flight server inspection:
   ```bash
   bash ops/deploy.sh check
   ```
3. Commit and push changes to `origin/main` (enforced by the Git Main Guard; pass `--force` to override), then build and deploy MongoDB 7 + Express API containers:
   ```bash
   bash ops/deploy.sh deploy
   ```
4. Configure dedicated Nginx virtual host and Let's Encrypt HTTPS:
   ```bash
   bash ops/deploy.sh setup-ssl
   ```
5. Seed demo data and verify indexes against the live container:
   ```bash
   bash ops/deploy.sh seed
   bash ops/deploy.sh verify-indexes
   ```
6. Check health or follow logs:
   ```bash
   bash ops/deploy.sh status
   bash ops/deploy.sh logs api 100
   ```
