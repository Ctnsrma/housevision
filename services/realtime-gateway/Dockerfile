# Build from the repo root:  docker build -f services/realtime-gateway/Dockerfile -t housevision/realtime-gateway .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/realtime-gateway && npm cache clean --force
USER node
WORKDIR /app/services/realtime-gateway
ENV PORT=4009
EXPOSE 4009
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
