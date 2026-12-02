# ---- build the front end ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY web ./web
RUN npm run build

# ---- runtime: zero npm dependencies, just Node ----
FROM node:22-alpine
ARG VERSION=dev
LABEL org.opencontainers.image.title="Bridgarr" \
      org.opencontainers.image.description="One app for your Plex media server: browse, request, invite friends, and manage the *arr apps" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}"
# su-exec lets the entrypoint drop from root to PUID:PGID after fixing the config folder's owner
RUN apk add --no-cache su-exec
WORKDIR /app
ENV NODE_ENV=production \
    BRIDGARR_CONFIG=/config/config.json \
    PORT=5150 \
    PUID=1000 \
    PGID=1000
COPY package.json ./
COPY server ./server
COPY --from=build /app/web/dist ./web/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
VOLUME /config
EXPOSE 5150
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:5150/api/auth/methods >/dev/null || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server/index.js"]
