# Stage 1: Build
FROM node:24-alpine AS build

WORKDIR /app

# Copy configuration files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Install pnpm from npm at the exact version of "packageManager" in
# package.json, the one source of truth, so pnpm never switches versions in
# the image. A switch fails on Alpine from pnpm 12 on: its bins are
# shebang-less placeholders until its install script swaps in the native
# binary, a switching pnpm 10.28 spawns them directly, and musl, unlike glibc,
# does not fall back to /bin/sh (spawnSync ... ENOEXEC). A "+sha..." suffix
# is dropped; npm verifies the tarball against its registry integrity.
RUN npm install -g "$(node -p "const pm = require('./package.json').packageManager ?? ''; if (!/^pnpm@\\d/.test(pm)) throw new Error('package.json packageManager must pin pnpm, got: ' + pm); pm.split('+')[0]")"

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code
COPY . .

# Build the application
RUN pnpm build

# Stage 2: Serve
FROM nginx:stable-alpine

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

# busybox wget; 127.0.0.1 because nginx listens on IPv4 only and localhost may resolve to ::1
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD wget -q --spider http://127.0.0.1/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
