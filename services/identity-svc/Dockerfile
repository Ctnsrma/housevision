# Build from the repo root:  docker build -f services/identity-svc/Dockerfile -t housevision/identity-svc .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/identity-svc && npm cache clean --force
USER node
WORKDIR /app/services/identity-svc
ENV PORT=4001
EXPOSE 4001
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
