# Self-hosting Quizby

Quizby is one Node.js server that serves the editor and the API, and stores everything in a SQLite database plus a folder of uploaded images. Pick one of three ways to run it:

| Way | Good for |
| --- | --- |
| [Docker Compose](#docker-compose) | Most servers. One container, data in a Docker volume |
| [Node.js directly](#nodejs-without-docker) | A server where you already run Node apps |
| [Cloudflare Workers](#cloudflare-workers) | No server of your own; needs the Workers Paid plan |

Whichever you choose: there is **no public sign-up**. The first admin is created on the first start, and admins create the other accounts.

## Docker Compose

Requires Docker with the Compose plugin.

```bash
git clone https://github.com/jonasster/quizby.git
cd quizby
cp .env.example .env
docker compose up -d --build   # builds the image from this folder
docker compose ps              # wait for "healthy"
docker compose logs app        # shows the admin password if you left ADMIN_PASSWORD empty
```

Once a release is published, `docker compose pull && docker compose up -d` runs the published image (`ghcr.io/jonasster/quizby`, amd64 and arm64) instead of building it.

The app listens on http://127.0.0.1:3101. Settings are in `.env`:

| Setting | Meaning |
| --- | --- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The first admin, created when the database is empty. An empty password gives a random one, printed once in the log. Change it in the app afterwards |
| `COOKIE_SECURE` | `true` once the site is served over HTTPS |
| `BIND_ADDRESS`, `HOST_PORT` | Where the container is published. The default only allows connections from the same machine |
| `QUIZBY_VERSION` | Which published release to run, e.g. `0.1.0`. Empty means `latest`. See the [changelog](../CHANGELOG.md) |

### HTTPS

Put a reverse proxy in front and set `COOKIE_SECURE=true`. With [Caddy](https://caddyserver.com), which gets certificates by itself:

```
quizzes.example.org {
    reverse_proxy 127.0.0.1:3101
}
```

Allow request bodies of at least 25 MB in your proxy: images and imported Moodle XML files can be up to 20 MB (for nginx: `client_max_body_size 25m;`).

A tunnel (for example Cloudflare Tunnel) works too, and needs no open ports on your server.

### Update

Back up first (see below), then:

```bash
git pull
docker compose up -d --build   # or, for a published release: docker compose pull && docker compose up -d
```

The site is unavailable for the few seconds the container restarts. Database changes are applied on start.

### Backups

Everything is in the `quizby-data` volume: `quizby.sqlite` and the `media/` folder. Back up while the app runs with SQLite's own backup, then copy the media:

```bash
docker compose exec app node -e "new (require('better-sqlite3'))('data/quizby.sqlite').backup('data/backup.sqlite').then(()=>console.log('ok'))"
docker compose cp app:/app/apps/server/data/backup.sqlite ./backup.sqlite
docker compose cp app:/app/apps/server/data/media ./media-backup
```

To restore: stop the container, put the database (renamed to `quizby.sqlite`) and `media/` back into the volume, delete any `-wal` and `-shm` files, and start it again.

To keep the data in a folder on the host instead of a volume, replace the volume line in `docker-compose.yml` with a bind mount such as `./data:/app/apps/server/data`, and create the folder first as a user with uid 1000 (the container runs as that user).

## Node.js without Docker

Requires Node 22 or later and pnpm 10 (`corepack enable`).

```bash
git clone https://github.com/jonasster/quizby.git
cd quizby
pnpm install
cp apps/server/.env.example apps/server/.env   # edit it: see the comments in the file
pnpm build
pnpm start
```

The server listens on `HOST` and `PORT` from `apps/server/.env` (default 127.0.0.1:3101), serves the built editor, and stores its data in `DATA_DIR` (default `apps/server/data`). Run it under a process manager such as systemd, and put a reverse proxy with HTTPS in front as above.

## Cloudflare Workers

The same server runs as a Cloudflare Worker, with the database in D1 and images in R2. Cloudflare's free plan allows too little CPU time per request for sign-in and export, so this needs the Workers Paid plan.

1. Create the D1 database and the R2 bucket named in `apps/server/wrangler.jsonc` (or change the names there), and add your domain under `routes`:
   ```bash
   cd apps/server
   pnpm exec wrangler d1 create quizby --jurisdiction eu
   pnpm exec wrangler r2 bucket create quizby-media --jurisdiction eu
   ```
2. Set the admin account as secrets: `pnpm exec wrangler secret put ADMIN_EMAIL`, and the same for `ADMIN_PASSWORD`.
3. From the repository root: `pnpm deploy:cf`

Try it locally first with `pnpm dev:cf` (it reads the secrets from `apps/server/.dev.vars`, e.g. `ADMIN_EMAIL=admin@example.local` and `ADMIN_PASSWORD=…` on two lines).

## Limits

- **Uploads:** images and imported files up to 20 MB each.
- **Sign-in throttling:** 10 failed attempts for one email, or 30 from one address, block sign-in for 15 minutes. The address comes from Cloudflare (on Workers, or behind a Cloudflare proxy or tunnel); without it only the per-email limit applies.
