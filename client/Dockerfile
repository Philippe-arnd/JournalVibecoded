# Build stage
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
WORKDIR /app

# Add build arguments
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
# OpenLens (public capture key, baked into the browser bundle at build time)
ARG VITE_OPENLENS_HOST
ARG VITE_OPENLENS_KEY
ENV VITE_OPENLENS_HOST=$VITE_OPENLENS_HOST
ENV VITE_OPENLENS_KEY=$VITE_OPENLENS_KEY
# Where this version's source code is, if it is a modified one (AGPL-3.0, client/src/source.js)
ARG VITE_SOURCE_URL
ENV VITE_SOURCE_URL=$VITE_SOURCE_URL

COPY package*.json ./
RUN npm install --legacy-peer-deps
COPY . .
# The deployed commit names the OpenLens release (client/vite.config.js). Declared
# after npm install: a new commit must not invalidate the dependency layer.
ARG SOURCE_COMMIT
ENV SOURCE_COMMIT=$SOURCE_COMMIT
RUN npm run build
# Source maps (vite.config.js builds them 'hidden'): out of the served directory,
# with the release they belong to (the same 7 characters as __APP_RELEASE__) and
# the OpenLens host; openlens-sourcemaps.sh uploads them when the container starts.
RUN mkdir -p /sourcemaps \
    && find dist -name '*.map' -exec mv {} /sourcemaps/ \; \
    && printf '%.7s' "$SOURCE_COMMIT" > /sourcemaps/RELEASE \
    && printf '%s' "$VITE_OPENLENS_HOST" > /sourcemaps/HOST
# nginx has no Brotli module: the compressed copies are made here, once, at the best level.
RUN node compress.mjs dist/assets
RUN node csp.mjs security-headers.conf > /security-headers.conf

# Live dictation: the engine and its language packs. Their own stage: downloaded again only when
# they change, once for all platforms.
FROM --platform=$BUILDPLATFORM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS speech
COPY speech /speech
RUN node /speech/fetch.mjs /packs

# Production stage
FROM nginx:1.31.11-alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
# Upgrade base packages: a scan found busybox and zlib fixes the base image lacked.
RUN apk upgrade --no-cache && apk add --no-cache curl
COPY --from=builder /app/dist /usr/share/nginx/html
# The folder is SPEECH_VERSION in src/speech/packs.js.
COPY --from=speech /packs /usr/share/nginx/html/speech/tinyasr-10
COPY --from=builder /sourcemaps /openlens-sourcemaps
COPY openlens-sourcemaps.sh /docker-entrypoint.d/40-openlens-sourcemaps.sh
RUN chmod 755 /docker-entrypoint.d/40-openlens-sourcemaps.sh
# Server config (SPA routing, /api/health proxy, caching, security headers): nginx.conf.
# PORT: many platforms set it. API_ADDRESS: host:port of the API on the private network.
ENV PORT=80 API_ADDRESS=journal-api:3000 NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
# Only these are replaced in the template: nginx's own $variables stay.
ENV NGINX_ENVSUBST_FILTER="^(PORT|API_ADDRESS|NGINX_LOCAL_RESOLVERS)$"
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=builder /security-headers.conf /etc/nginx/snippets/security-headers.conf
RUN /docker-entrypoint.sh nginx -t
# Keeps serving for a few seconds after the stop signal (rolling updates): drain-entrypoint.sh.
COPY drain-entrypoint.sh /drain-entrypoint.sh
RUN chmod 755 /drain-entrypoint.sh

EXPOSE 80
STOPSIGNAL SIGTERM
ENTRYPOINT ["/drain-entrypoint.sh"]

