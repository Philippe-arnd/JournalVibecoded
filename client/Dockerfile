# Build stage
FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS builder
WORKDIR /app

# Add build arguments
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL
# OpenLens (public capture key, baked into the browser bundle at build time)
ARG VITE_OPENLENS_HOST
ARG VITE_OPENLENS_KEY
ENV VITE_OPENLENS_HOST=$VITE_OPENLENS_HOST
ENV VITE_OPENLENS_KEY=$VITE_OPENLENS_KEY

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

# Production stage
FROM nginx:alpine
# Upgrade base packages: Coolify's scan found busybox and zlib fixes the base image lacked.
RUN apk upgrade --no-cache && apk add --no-cache curl
COPY --from=builder /app/dist /usr/share/nginx/html
COPY --from=builder /sourcemaps /openlens-sourcemaps
COPY openlens-sourcemaps.sh /docker-entrypoint.d/40-openlens-sourcemaps.sh
RUN chmod 755 /docker-entrypoint.d/40-openlens-sourcemaps.sh
# Server config (SPA routing, /api/health proxy, caching, security headers): nginx.conf.
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/snippets/security-headers.conf
RUN nginx -t
# Keeps serving for a few seconds after the stop signal (rolling updates): drain-entrypoint.sh.
COPY drain-entrypoint.sh /drain-entrypoint.sh
RUN chmod 755 /drain-entrypoint.sh

EXPOSE 80
STOPSIGNAL SIGTERM
ENTRYPOINT ["/drain-entrypoint.sh"]

