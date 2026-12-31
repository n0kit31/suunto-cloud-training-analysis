# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS node-dependencies

WORKDIR /dependencies
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund


FROM node:24-bookworm-slim AS runtime

LABEL org.opencontainers.image.title="Suunto Cloud Training Analysis" \
      org.opencontainers.image.version="1.19.0" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"

COPY --from=node-dependencies /usr/local/LICENSE /usr/local/share/doc/node/LICENSE

WORKDIR /app/suunto-cloud
COPY --from=node-dependencies /dependencies/node_modules ./node_modules
COPY suunto_cloud ./suunto_cloud
COPY --chmod=644 sync.mjs LICENSE THIRD_PARTY_NOTICES.md package.json package-lock.json ./

RUN chmod -R a+rX suunto_cloud \
    && mkdir -p .local /app/reports /app/visualizations \
    && chown 1000:1000 .local /app/reports /app/visualizations \
    && chmod 0700 .local /app/reports /app/visualizations

USER 1000:1000
RUN node -e "require('./suunto_cloud/fit/export_gpx.cjs').loadParser()" \
    && node suunto_cloud/cli.mjs --help

ENTRYPOINT ["node", "suunto_cloud/cli.mjs"]
CMD ["--help"]


FROM node:24-bookworm-slim AS web-build
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web/tsconfig.json ./
COPY web/client ./client
COPY web/server ./server
COPY web/shared ./shared
COPY suunto_cloud/reporting/axes.* /build/suunto_cloud/reporting/
COPY suunto_cloud/storage/vault.d.mts /build/suunto_cloud/storage/
RUN chmod -R a+rX package.json server shared \
    && npm run check && npm run build \
    && npm prune --omit=dev --ignore-scripts --no-audit --no-fund


FROM node:24-bookworm-slim AS web
WORKDIR /app/web
COPY --from=web-build /build/web/package.json ./
COPY --from=web-build /build/web/node_modules ./node_modules
COPY --from=web-build /build/web/server ./server
COPY --from=web-build /build/web/shared ./shared
COPY --from=web-build /build/web/dist ./dist
COPY --from=node-dependencies /dependencies/node_modules /app/node_modules
COPY suunto_cloud/fit/*.cjs /app/suunto_cloud/fit/
COPY suunto_cloud/reporting/axes.mjs /app/suunto_cloud/reporting/
COPY LICENSE THIRD_PARTY_NOTICES.md ./
RUN chmod -R a+rX /app/suunto_cloud
ENV NODE_ENV=production SUUNTO_WEB_DIST=/app/web/dist
USER 1000:1000
ENTRYPOINT ["sh", "-c", "umask 077 && exec node server/main.ts"]


FROM runtime AS worker
USER root
COPY web/package.json ./web/
COPY web/server ./web/server
COPY web/shared ./web/shared
RUN chmod -R a+rX web
ENV NODE_ENV=production
USER 1000:1000
ENTRYPOINT ["sh", "-c", "umask 077 && exec node web/server/worker.ts"]


FROM runtime AS test
COPY tests ./tests
COPY web/server ./web/server
COPY web/shared ./web/shared
COPY web/client/src/route-position.ts ./web/client/src/route-position.ts
COPY scripts/update-test-badge.mjs ./scripts/update-test-badge.mjs
COPY docs/badges/tests.svg ./docs/badges/tests.svg
RUN --network=none node scripts/update-test-badge.mjs --check


FROM runtime AS app
