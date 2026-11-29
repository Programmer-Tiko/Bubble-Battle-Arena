# Deployment (HTTPS server)

Local development and grading use plain `docker compose up` on `http://localhost:8080`. The deployed server runs the same containers with one extra file, `docker-compose.prod.yml`, which adds HTTPS on ports 80/443 with `nginx/nginx.prod.conf`.

## What the deployed server does differently

| | Local (`docker-compose.yml`) | Deployed (+ `docker-compose.prod.yml`) |
| --- | --- | --- |
| Address | `http://localhost:8080` | `https://<domain>` |
| HTTP | Serves the app | Port 80 (and 8080) only redirects to the same path on HTTPS |
| Certificate | none | Let's Encrypt via Certbot, mounted read-only from `/etc/letsencrypt` (never committed) |
| WebSocket | `ws://` | `wss://` (TLS ends at nginx) |
| Cookies | `COOKIE_SECURE=false` | `COOKIE_SECURE=true` (`Secure` flag) |
| Database password | local default | long random password in the server's `.env` (never committed) |

The database still has no published port.

## Setup (Ubuntu 24.04, 1 GB droplet or larger)

1. **Domain:** point a DNS name (e.g. a free DuckDNS subdomain) at the server's public IPv4 address.
2. **Swap** (building the images can need more than 1 GB of memory):
   ```bash
   fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
   echo '/swapfile none swap sw 0 0' >> /etc/fstab
   ```
3. **Docker and Certbot:**
   ```bash
   curl -fsSL https://get.docker.com | sh
   apt-get install -y certbot
   ```
4. **Firewall** (SSH, HTTP, HTTPS):
   ```bash
   ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
   ```
5. **Code:**
   ```bash
   git clone https://github.com/Programmer-Tiko/Bubble-Battle-Arena.git
   cd Bubble-Battle-Arena
   ```
6. **Certificate** (port 80 must be free, so run this before starting nginx). `--cert-name bubble` is the folder name `nginx.prod.conf` expects:
   ```bash
   certbot certonly --standalone -d <domain> --cert-name bubble --agree-tos --register-unsafely-without-email
   ```
7. **Secrets** in `.env` (only on the server):
   ```bash
   printf 'POSTGRES_PASSWORD=%s\nALLOWED_ORIGINS=https://%s\nCOOKIE_SECURE=true\n' "$(openssl rand -hex 24)" "<domain>" > .env
   chmod 600 .env
   ```
8. **Start:**
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   docker compose ps
   ```

## Updating to the latest `main`

```bash
cd Bubble-Battle-Arena
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

## Notes

- Let's Encrypt certificates last 90 days, which covers the project. To renew: stop nginx (`docker compose stop nginx`), run `certbot renew`, then start it again.
- `restart: unless-stopped` brings every container back after a crash or a server reboot.
- Delete the droplet after the presentation to stop billing.
