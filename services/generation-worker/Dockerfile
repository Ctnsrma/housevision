# Build from the repo root:  docker build -f services/generation-worker/Dockerfile -t housevision/generation-worker .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/generation-worker && npm cache clean --force
USER node
WORKDIR /app/services/generation-worker
ENV PORT=4005
EXPOSE 4005
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
