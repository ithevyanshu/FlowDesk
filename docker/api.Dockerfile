# FlowDesk API for the pilot. Keeps the dev tools (drizzle-kit, tsx) so the
# container can migrate and seed its own database when it starts.
FROM node:26-alpine
RUN npm install -g pnpm@10.2.0 --no-fund --no-audit
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter api...
COPY apps/api apps/api
RUN pnpm --filter api build
WORKDIR /app/apps/api
COPY docker/api-start.sh /usr/local/bin/api-start
ENV NODE_ENV=production PORT=3000 STORAGE_ROOT=/data/attachments
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["sh", "/usr/local/bin/api-start"]
