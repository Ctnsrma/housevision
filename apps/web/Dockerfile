# Build from the repo root:  docker build -f apps/web/Dockerfile -t housevision/web .
FROM node:22-alpine AS build
WORKDIR /app
COPY . .
RUN npm ci --workspace=@housevision/web --include-workspace-root=false && npm run build -w @housevision/web

FROM nginx:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
