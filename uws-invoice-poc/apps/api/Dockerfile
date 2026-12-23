FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY apps/api apps/api
COPY apps/gate-web/package.json apps/gate-web/
COPY packages packages
RUN npm ci --omit=dev -w @uws/api -w @uws/domain
WORKDIR /app/apps/api
CMD ["npm","start"]
