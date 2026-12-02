# Deploying to a Hostinger VPS

## Shared-VPS / Traefik model

This deployment runs on a Hostinger VPS that **already hosts other tenants'
apps** (n8n and roughly a dozen unrelated projects), all sitting behind one
pre-existing Traefik instance that owns host ports 80/443
(`/docker/n8n/docker-compose.yml`, container `n8n-traefik-1`). Nova does
**not** get its own ports, its own reverse proxy, or its own TLS setup -
`docker-compose.prod.yml` joins the external `traefik-public` Docker network
that Traefik already watches, and only the `web` service carries Traefik
labels (nginx inside it proxies `/api/` and `/public/` to the internal `api`
service - see `apps/web/nginx.conf` - so `api` is never exposed directly).
This is the same pattern every other project on that VPS uses to get its own
subdomain without touching anyone else's config.

Two things follow from sharing infrastructure like this:

- **Never edit `/docker/n8n/docker-compose.yml` or restart the `n8n-traefik-1`
  container** to deploy or redeploy Nova. Traefik discovers new/changed
  containers via the Docker socket automatically - a plain
  `docker compose up -d` for Nova's own stack is always enough.
- **The box is memory-constrained** (shared across ~15 projects - check
  current headroom with `free -h` before a first deploy or a resource-heavy
  change). `docker-compose.prod.yml` sets a conservative `mem_limit` on every
  Nova service for exactly this reason - raise those only if Nova is
  consistently OOM-killed, and watch `docker stats` on other tenants'
  containers after raising them.
- `mytlschallenge` in the Traefik labels is that specific existing Traefik
  instance's certificate resolver name, not a generic default - if this ever
  moves to its own dedicated VPS, replace the whole label block with a
  self-contained reverse proxy + ACME setup instead of reusing that name.

For a fully dedicated VPS (no other tenants) this model is unnecessary
complexity - just expose `web` on host port 80/443 directly and run your own
Caddy/Traefik/nginx-with-certbot in front.

## One-time VPS setup

1. Provision a Hostinger VPS (Ubuntu recommended) and SSH in.
2. Install Docker: `curl -fsSL https://get.docker.com | sh` (Hostinger's VPS
   panel may also offer a "Docker" OS template that skips this step). Skip
   this if Docker is already present, as on a VPS that already runs other
   containerized apps.
3. Clone the repo: `git clone <your-repo-url> nova && cd nova`.
4. Create `.env` on the server (do **not** commit this) with real values:
   `POSTGRES_PASSWORD`, `NOVA_APP_PASSWORD` (separate long random string - see
   step below, this is not the same credential as `POSTGRES_PASSWORD`),
   `JWT_SECRET` (long random string), `ENCRYPTION_KEY` (32 random bytes,
   base64 - `openssl rand -base64 32`), `ANTHROPIC_API_KEY`, `APP_NAME`,
   `APP_URL` and `APP_DOMAIN` (the public hostname, e.g. `crm.example.com` -
   see `.env.example`), and the `SMTP_*` vars if email sequences are in use.
   On a shared VPS using the Traefik model above, confirm the external
   `traefik-public` Docker network already exists (`docker network ls`)
   before the first `up -d --build`.

## Deploy / redeploy

```bash
docker compose -f docker-compose.prod.yml --env-file .env up -d --build
```

First run only, apply migrations, row-level security, and the restricted
application role against the running Postgres container, **in this order**:

```bash
docker compose -f docker-compose.prod.yml exec api sh -c \
  "cd packages/db && npx prisma migrate deploy"
docker compose -f docker-compose.prod.yml exec postgres psql -U nova -d nova \
  -f /dev/stdin < packages/db/sql/enable-rls.sql
docker compose -f docker-compose.prod.yml exec postgres psql -U nova -d nova \
  -f /dev/stdin < packages/db/sql/create-app-role.sql
docker compose -f docker-compose.prod.yml exec postgres psql -U nova -d nova \
  -f /dev/stdin < packages/db/sql/bearer-lookup-functions.sql
```

The last file must run **after** `create-app-role.sql` (it grants execute on
two lookup functions to the `nova_app` role, which has to already exist) -
see `docs/ARCHITECTURE.md` -> "Integration platform" for why these two
narrow RLS-bypass functions exist at all.

Before running that last command, edit the password in
`create-app-role.sql` (it ships with a dev-only placeholder,
`nova_app_dev_only_change_me`) to match `NOVA_APP_PASSWORD` in `.env` - the
two must be the same string. **This step is not optional**: the role
`POSTGRES_USER` creates (`nova`) is a Postgres superuser, and superusers
unconditionally bypass row-level security regardless of any policy - without
this step every tenant-isolation guarantee in `docs/ARCHITECTURE.md` is
silently void even though the policies exist and look correct. This was
caught by a failing integration test the first time this stack ran against a
real database - see `docs/CHANGELOG.md` 2026-11-20.

Point `APP_DOMAIN`'s DNS A record at the VPS's IP. TLS is handled by the
existing shared Traefik instance's `mytlschallenge` resolver (see "Shared-VPS
/ Traefik model" above) - nothing further to configure for a cert on a
dedicated VPS using this same Traefik pattern; for a standalone VPS, put
Caddy, Nginx-with-certbot, or Hostinger's own reverse proxy / Cloudflare in
front instead.

## Automated deploys (GitHub Actions)

`.github/workflows/deploy.yml` runs the exact sequence above over SSH on
every push to `main` (also triggerable manually - "Run workflow" in the
Actions tab): `git reset --hard origin/main` in `/opt/nova/app`, rebuild,
`up -d`, then all four database steps. Re-running the database steps on
every deploy is safe - `create-app-role.sql`'s `CREATE ROLE` is guarded by
`IF NOT EXISTS` (so the placeholder password it ships with is harmless after
the first deploy - it's never reached once the role already exists),
`enable-rls.sql` drops each policy before recreating it, and
`bearer-lookup-functions.sql` uses `CREATE OR REPLACE FUNCTION`.

One-time setup this workflow needs: a repository secret named
`DEPLOY_SSH_KEY` holding the private half of the keypair whose public half
was added to the VPS's `~/.ssh/authorized_keys` (see "One-time VPS setup"
above) - GitHub repo -> Settings -> Secrets and variables -> Actions -> New
repository secret, or `gh secret set DEPLOY_SSH_KEY < path/to/private_key`.
Never commit this key.

## What's not done yet

- Zero-downtime redeploy (this `up -d --build` briefly drops the `api`/`web`
  containers)
- Backups (Postgres volume is a single named Docker volume - snapshot it or
  add `pg_dump` to a cron job before relying on this for real data)
- Pushing pre-built images from CI instead of building directly on the VPS
  on every deploy (acceptable for now - see "Automated deploys" above - but
  worth revisiting if VPS build time/memory pressure becomes a problem)
