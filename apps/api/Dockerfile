# Build context must be the repo root (npm workspaces): docker build -f apps/api/Dockerfile .
#
# openssl is installed explicitly below in both stages. node:22-slim (Debian
# slim) doesn't ship it, so `prisma generate` warns ("failed to detect the
# libssl/openssl version... defaulting to openssl-1.1.x") - verified this
# defaulted engine still connects and queries fine against the real local
# Postgres container (see docs/CHANGELOG.md 2026-11-20), so this isn't fixing
# an observed failure. It's removing a dependency on that undocumented
# fallback behavior, which is the kind of thing that can differ on a
# different Debian point release or Prisma version without warning.
FROM node:22-slim AS base
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/config/package.json packages/config/package.json
COPY packages/db/package.json packages/db/package.json
COPY apps/api/package.json apps/api/package.json
RUN npm ci

FROM base AS build
COPY packages/config packages/config
COPY packages/db packages/db
COPY apps/api apps/api
RUN npm run build -w @nova/config \
 && npm run generate -w @nova/db \
 && npm run build -w @nova/db \
 && npm run build -w @nova/api

# Not yet pruned to production-only dependencies (keeps the Prisma CLI, tsx,
# etc. in the image) - correct and simple for now, worth optimizing once image
# size/build time actually matters. See docs/ROADMAP.md.
FROM node:22-slim AS runtime
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/config ./packages/config
COPY --from=build /app/packages/db ./packages/db
COPY --from=build /app/apps/api ./apps/api
EXPOSE 4000
CMD ["node", "apps/api/dist/index.js"]
