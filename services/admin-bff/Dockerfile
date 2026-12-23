# Build from the repo root:  docker build -f services/admin-bff/Dockerfile -t housevision/admin-bff .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY . .
RUN npm ci --omit=dev --workspace=@housevision/admin-bff && npm cache clean --force
USER node
WORKDIR /app/services/admin-bff
ENV PORT=4007
EXPOSE 4007
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:$PORT/healthz || exit 1
CMD ["node", "--import", "tsx", "src/main.ts"]
