FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src/ src/
COPY public/ public/
COPY index.html tsconfig.json vite.config.ts ./
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && mkdir -p /app/data && chown node:node /app/data
COPY --from=build /app/dist/ dist/
COPY --from=build /app/node_modules/jose/ node_modules/jose/
COPY --from=build /app/node_modules/undici/ node_modules/undici/
COPY --from=build /app/node_modules/croner/ node_modules/croner/
COPY server/ server/
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3210 DATA_DIR=/app/data
EXPOSE 3210
CMD ["node", "server/index.mjs"]
