# Stage 1: Build
FROM node:20-alpine AS builder
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: Production
FROM node:20-alpine AS runner
ENV NODE_ENV=production
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci --only=production
# Canonical renderer clips are PCM WAV; the app-facing MP3 is encoded here.
RUN apk add --no-cache ffmpeg
COPY --from=builder /usr/src/app/dist ./dist
COPY --from=builder /usr/src/app/catalog ./catalog
EXPOSE 3002
CMD ["node", "dist/server.js"]
