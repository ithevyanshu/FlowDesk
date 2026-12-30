# FlowDesk API for the pilot: the built app and what it needs to run, without the
# development tools. The container migrates and seeds its own database when it starts.
FROM node:26-alpine AS base
RUN npm install -g pnpm@10.2.0 --no-fund --no-audit
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/

FROM base AS build
RUN pnpm install --frozen-lockfile --filter api...
COPY apps/api apps/api
RUN pnpm --filter api build

FROM base AS packages
RUN pnpm install --frozen-lockfile --prod --filter api...

FROM node:26-alpine
WORKDIR /app/apps/api
COPY --from=packages /app/node_modules /app/node_modules
COPY --from=packages /app/apps/api /app/apps/api
COPY --from=build /app/apps/api/dist dist
COPY apps/api/drizzle drizzle
COPY docker/api-start.sh /usr/local/bin/api-start
# The app's own files stay root's: it can write attachments, and nothing else.
RUN mkdir -p /data/attachments && chown node:node /data/attachments
USER node
ENV NODE_ENV=production PORT=3000 STORAGE_ROOT=/data/attachments
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["sh", "/usr/local/bin/api-start"]
