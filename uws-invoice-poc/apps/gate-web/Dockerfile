FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY apps/gate-web apps/gate-web
COPY apps/api/package.json apps/api/
COPY packages packages
RUN npm ci -w @uws/gate-web -w @uws/domain && npm run build -w @uws/gate-web
FROM nginx:alpine
COPY apps/gate-web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/gate-web/dist /usr/share/nginx/html
