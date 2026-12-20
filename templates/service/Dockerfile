# Build from the repo root:  docker build -f services/__NAME__/Dockerfile -t housevision/__NAME__ .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/__NAME__ && npm cache clean --force
USER node
WORKDIR /app/services/__NAME__
ENV PORT=__PORT__
EXPOSE __PORT__
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
