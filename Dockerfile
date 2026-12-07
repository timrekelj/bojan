# Stage 1: build TypeScript
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# tsconfig.test.json and test/ are needed because `npm run build` also typechecks the tests
COPY tsconfig.json tsconfig.test.json ./
COPY src ./src
COPY test ./test
RUN npm run build

# Stage 2: runtime — @resvg/resvg-js ships prebuilt musl binaries (no compiler needed),
# but it renders chart text with system fonts, so install fontconfig + DejaVu
FROM node:26-alpine
RUN apk add --no-cache fontconfig ttf-dejavu
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data && chown -R node:node /app
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/index.js"]
