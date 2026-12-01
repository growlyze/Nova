# Deploying to a Hostinger VPS

Written for a single Hostinger VPS plan with Docker support. Not yet
build-verified locally (no Docker in the environment this was written in -
see `docs/CHANGELOG.md`) - treat as a first draft to review, not a proven
runbook, until it's been run once.

## One-time VPS setup

1. Provision a Hostinger VPS (Ubuntu recommended) and SSH in.
2. Install Docker: `curl -fsSL https://get.docker.com | sh` (Hostinger's VPS
   panel may also offer a "Docker" OS template that skips this step).
3. Clone the repo: `git clone <your-repo-url> nova && cd nova`.
4. Create `.env` on the server (do **not** commit this) with real values:
   `POSTGRES_PASSWORD`, `NOVA_APP_PASSWORD` (separate long random string - see
   step below, this is not the same credential as `POSTGRES_PASSWORD`),
   `JWT_SECRET` (long random string), `ANTHROPIC_API_KEY`, `APP_NAME`, and the
   `SMTP_*` vars if email sequences are in use.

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

The site serves on port 80 of the VPS (point your domain's A record at the
VPS IP). TLS isn't wired up yet - put Caddy, Nginx-with-certbot, or
Hostinger's own reverse proxy / Cloudflare in front once there's a domain.

## What's not done yet

- TLS/HTTPS termination
- Zero-downtime redeploy (this `up -d --build` briefly drops the `api`/`web`
  containers)
- Backups (Postgres volume is a single named Docker volume - snapshot it or
  add `pg_dump` to a cron job before relying on this for real data)
- A CI pipeline that builds and pushes images instead of building on the VPS
