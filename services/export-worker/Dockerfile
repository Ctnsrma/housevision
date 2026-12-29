# Build from the repo root:  docker build -f services/export-worker/Dockerfile -t housevision/export-worker .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/export-worker && npm cache clean --force
# Files live on a volume mounted here (ADR-033); the service user must own it.
RUN mkdir -p /data/exports && chown node:node /data/exports
USER node
WORKDIR /app/services/export-worker
ENV PORT=4013 FILES_DIR=/data/exports
EXPOSE 4013
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
