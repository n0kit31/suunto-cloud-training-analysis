# Private data

- This repository is public. Never commit or upload keys, tokens, authorization
  headers, `config.json`, or anything from `.local/`. This also applies to
  documentation, tests, logs, and Docker images.
- Keep FIT and GPX files, databases, reports, and `TRAINING*.md` out of Git.
- Use placeholders or synthetic data. Files in `docs/examples/` may contain only
  aggregate metrics and charts: no identifiers, GPS coordinates, or full reports.
- Preserve existing configuration and tokens. Do not copy credentials.
- Before committing, check staged files for secrets without printing their
  values. Do not bypass the ignore rules with `git add -f`.
- Keep the Git identity that is already configured.

# Code

- `suunto_cloud/`: CLI, synchronization, and analysis. `web/server/`: web server
  and worker. `web/client/`: interface. `web/shared/`: code shared by both.
- `analysis/fit.mjs`, `analysis/metrics.mjs`, and `analysis/packet.mjs` stay
  independent of network access, credentials, and file storage.
- Run `npm test` for offline tests and `npm run check` in `web/` for types.
  `npm run test:compose` also rebuilds the local images.
- After adding or removing tests, run `node scripts/update-test-badge.mjs`.

# Docker

- Image stages: `app` (CLI), `web`, `worker`, and `test`. Configuration and data
  are mounted at runtime and never copied into an image.
- Set `SUUNTO_UID` and `SUUNTO_GID` with `id -u` and `id -g` when working with
  existing files. Publish ports only on the host loopback.
- Never run `docker compose run worker` next to a running app: it starts a second
  worker and breaks the first one's socket.
- Do not claim a successful build without verifying it.
