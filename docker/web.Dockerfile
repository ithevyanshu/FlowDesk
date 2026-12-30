# FlowDesk web app for the pilot: the built React app, served by nginx, which
# also passes /api to the API so the browser sees one origin.
FROM node:26-alpine AS build
RUN npm install -g pnpm@10.2.0 --no-fund --no-audit
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter web...
COPY apps/web apps/web
RUN pnpm --filter web build

FROM nginx:1.27-alpine
COPY docker/nginx/ /etc/nginx/flowdesk/
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
# Runs as nginx, not root: its pid and temporary files go where that user can write, and conf.d
# too, for the settings the image fills in when HTTPS is on.
RUN sed -i -e '/^user /d' -e 's#^pid .*#pid /tmp/nginx.pid;#' /etc/nginx/nginx.conf \
  && chown -R nginx:nginx /var/cache/nginx /etc/nginx/conf.d
USER nginx
EXPOSE 8080 8443
