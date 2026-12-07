FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates postgresql-client tar \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci

COPY . .

ENV NODE_ENV=production

# These three exist only so `next build` can run. ARG and inline variables are
# not part of the runtime environment, so the public placeholder secret is never
# baked into the image. The real values come from .env at runtime, and the app
# refuses to start without a strong BETTER_AUTH_SECRET.
ARG BUILD_DATABASE_URL=postgresql://build:build@localhost:5432/build
ARG BUILD_AUTH_SECRET=build-only-secret-override-at-runtime-32ch
ARG BUILD_AUTH_URL=http://localhost:3001
RUN DATABASE_URL="$BUILD_DATABASE_URL" BETTER_AUTH_SECRET="$BUILD_AUTH_SECRET" BETTER_AUTH_URL="$BUILD_AUTH_URL" npx prisma generate \
  && DATABASE_URL="$BUILD_DATABASE_URL" BETTER_AUTH_SECRET="$BUILD_AUTH_SECRET" BETTER_AUTH_URL="$BUILD_AUTH_URL" npm run build

# Run as the unprivileged "node" user (uid 1000). It must be able to write the
# Next.js cache and the data folders; bind-mounted host folders need to be
# writable by uid 1000 as well (see README).
RUN mkdir -p /data/attachments /data/backups /offhost-backups \
  && chown -R node:node /data /offhost-backups /app/.next
USER node

EXPOSE 3000

CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
