# Build stage
FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS builder
WORKDIR /app

# Add build arguments
ARG VITE_API_URL
ARG VITE_ENCRYPTION_KEY
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_ENCRYPTION_KEY=$VITE_ENCRYPTION_KEY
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

# Production stage
FROM nginx:alpine
RUN apk add --no-cache curl
COPY --from=builder /app/dist /usr/share/nginx/html
# SPA routing, plus /api/health proxied to the API's own /health, so an uptime
# probe of the app address checks the API too and not just nginx (it got
# index.html before). Docker's DNS (127.0.0.11) resolves `server` per request: a
# recreated API container gets a new IP, and nginx must not keep the old one.
RUN echo "server { \
    listen 80; \
    resolver 127.0.0.11 valid=10s ipv6=off; \
    location = /api/health { \
        set \$api_upstream server; \
        proxy_pass http://\$api_upstream:3000/health; \
        proxy_connect_timeout 5s; \
        proxy_read_timeout 5s; \
    } \
    location / { \
        root /usr/share/nginx/html; \
        index index.html; \
        try_files \$uri \$uri/ /index.html; \
    } \
}" > /etc/nginx/conf.d/default.conf \
    && nginx -t

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]

