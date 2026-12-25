# syntax=docker/dockerfile:1
# Image produksi BE Andon (P12).
#   docker build -t andon-backend .                      aplikasi
#   docker build -t andon-migrate --target migrate .     migrasi dan seeder acuan
#
# Migrasi dijalankan sebagai langkah rilis tersendiri, SEBELUM aplikasi baru
# menyala, dengan koneksi direct:
#   docker run --rm -e DATABASE_URL_DIRECT=… andon-migrate

FROM node:22-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS migrate
RUN npm ci --ignore-scripts
COPY . .
USER node
CMD ["npm", "run", "db:migrate:prod"]

FROM base AS app
ENV NODE_ENV=production
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.js ./
COPY src ./src
COPY docs/openapi.yaml ./docs/openapi.yaml
USER node
EXPOSE 3000
# /health, bukan /ready: container tidak perlu dimulai ulang hanya karena basis data sedang putus
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# node langsung, bukan npm: SIGTERM harus sampai ke server.js agar berhenti rapi
CMD ["node", "server.js"]
