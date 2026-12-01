# Nova (temporary codename)

A HubSpot-alternative CRM with an agentic AI assistant and a mini-app integration
model. "Nova" is a placeholder product name - see `docs/ARCHITECTURE.md` →
"Renaming the product" for how to change it later without touching code.

Full background, stack decisions, and the reasoning behind them: **`docs/ARCHITECTURE.md`**.
Running log of what's been built: **`docs/CHANGELOG.md`**.
What's next: **`docs/ROADMAP.md`**.

## Stack

- **API**: Node.js + TypeScript, Fastify, Prisma, PostgreSQL (+ pgvector)
- **Web**: React + TypeScript + Vite
- **AI assistant**: Anthropic Claude (`@anthropic-ai/sdk`, tool-calling against the same internal service layer the REST API uses)
- **Monorepo**: npm workspaces (`apps/api`, `apps/web`, `packages/config`, `packages/db`)

## Getting started

```bash
cp .env.example .env            # fill in JWT_SECRET and (optionally) ANTHROPIC_API_KEY
npm install
docker compose up -d            # starts Postgres with pgvector
npm run db:migrate               # creates tables
psql "$DATABASE_URL" -f packages/db/sql/enable-rls.sql   # enables row-level security (one-time)
npm run dev:api                  # http://localhost:4000
npm run dev:web                  # http://localhost:5173
```

Open http://localhost:5173, create a workspace, and try the "Ask the assistant" box
(needs `ANTHROPIC_API_KEY` set in `.env`).

## Repo layout

```
apps/
  api/      Fastify backend - auth, CRM object/property/record/association
            services, AI assistant tool-calling
  web/      React frontend
packages/
  config/   Branding + env config - the ONE place that defines the product name
  db/       Prisma schema, generated client, RLS SQL
docs/
  ARCHITECTURE.md   why these decisions were made
  CHANGELOG.md      dated log of what changed, for sharing with reviewers
  ROADMAP.md        what's built vs. not yet
```
