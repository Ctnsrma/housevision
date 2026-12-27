# Build from the repo root:  docker build -f services/billing-svc/Dockerfile -t housevision/billing-svc .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/billing-svc && npm cache clean --force
USER node
WORKDIR /app/services/billing-svc
ENV PORT=4011
EXPOSE 4011
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
