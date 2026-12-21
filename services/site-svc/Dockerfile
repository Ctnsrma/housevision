# Build from the repo root:  docker build -f services/site-svc/Dockerfile -t housevision/site-svc .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/site-svc && npm cache clean --force
USER node
WORKDIR /app/services/site-svc
ENV PORT=4003
EXPOSE 4003
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
