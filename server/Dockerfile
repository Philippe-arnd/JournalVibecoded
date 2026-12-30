# Build stage
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --legacy-peer-deps
COPY . .
RUN npm run build
# No db:generate here: boot applies every file in drizzle/, so a migration must be written and
# reviewed in a PR (PR Validation fails when schema.ts and drizzle/ differ).

# Production stage
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
# Pull Alpine security fixes (e.g. openssl) published after the pinned base
# image digest; Renovate bumps the digest, this covers the gap in between.
RUN apk upgrade --no-cache && apk add --no-cache curl
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps
# npm/npx are only needed to install deps above, never at runtime (the CMD
# below calls the local binaries directly instead of going through `npm
# run`). Removing them drops the base image's bundled npm and its own
# vulnerable transitive deps (tar, undici, ip-address, brace-expansion) from
# the final image entirely.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src/templates ./src/templates
COPY --from=builder /app/drizzle ./drizzle

# Nothing is written to disk at runtime.
USER node

EXPOSE 3000
# Check the settings, run migrations, backfill account.issuer (better-auth 1.7 sign-in requirement,
# see src/scripts/backfill-account-issuer.ts), apply RLS, move stored content to server-side
# encryption (migrate-encryption.ts), make the first account if asked, then start the server.
# `exec` makes node PID 1, so it gets the SIGTERM of a deploy and can drain (src/server.ts);
# under `sh -c` the signal stopped at the shell and node was SIGKILLed 10s later.
# --max-semi-space-size=2 (MB): V8 otherwise keeps a large young generation it does not need at this
# traffic, which was most of the memory of the process.
CMD ["sh", "-c", "node dist/scripts/check-config.js && node dist/scripts/migrate.js && node dist/scripts/backfill-account-issuer.js && node dist/scripts/apply-rls-prod.js && node dist/scripts/migrate-encryption.js && node dist/scripts/first-user.js && exec node --max-semi-space-size=2 dist/server.js"]
