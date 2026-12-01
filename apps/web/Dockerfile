# Build context must be the repo root (npm workspaces): docker build -f apps/web/Dockerfile .
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/config/package.json packages/config/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY packages/config packages/config
COPY apps/web apps/web
RUN npm run build -w @nova/config && npm run build -w @nova/web

FROM nginx:alpine AS runtime
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
