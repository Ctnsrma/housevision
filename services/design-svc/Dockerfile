# Build from the repo root:  docker build -f services/design-svc/Dockerfile -t housevision/design-svc .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/design-svc && npm cache clean --force
USER node
WORKDIR /app/services/design-svc
ENV PORT=4004
EXPOSE 4004
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
