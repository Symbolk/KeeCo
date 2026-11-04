# D01 clean-container delivery (P20).
#
# Builder compatibility note (verified live against docker --context
# colima-super-entry, server 29.5.2, no buildx plugin): COPY --parents and
# RUN --mount are NOT usable here — the legacy build path flattens --parents
# and rejects --mount. This file therefore uses only plain, long-supported
# instructions: whole-tree COPYs keep the manifest list generic (a new
# workspace under apps/, packages/ or src/client is covered without editing
# this file), and .dockerignore is a whitelist so nothing outside the listed
# trees can enter the context at all. Trade-off: source edits re-run npm ci
# (weaker layer caching) — documented in docs/verification/P20.md.
#
# Secrets and operator state never enter the image: .dockerignore excludes
# config/, .env, keys, node_modules and local data; the build runs
# `npm run build` only — no `npm run setup`, so no config/local.yaml is ever
# created inside a layer. The runtime stage serves one port as the
# unprivileged `node` user with dist/, migrations and deploy/container.yaml.
FROM docker:29-cli@sha256:1a4c7cb63513f349bdad01fcc6e0f3f2f67d37b9da86f14dc0d4a0942eecda00 AS project-docker-cli
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false
# Optional build-only registry override; lockfile versions and integrity stay enforced.
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org
# Linux node-pty builds its native binding; toolchain stays in the builder stage.
COPY --from=project-docker-cli /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ARG DEBIAN_MIRROR=https://deb.debian.org
RUN sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json .npmrc ./
COPY tsconfig.json tsconfig.base.json ./
COPY vendor vendor
COPY apps apps
COPY packages packages
COPY src src
COPY scripts/prepare-terminal-runtime.mjs scripts/prepare-terminal-runtime.mjs
RUN npm ci
COPY public public
COPY migrations migrations
COPY migrations-sqlite migrations-sqlite
COPY deploy/container.yaml deploy/container.yaml
COPY deploy/Dockerfile deploy/Dockerfile
COPY deploy/project-runtime.Dockerfile deploy/project-runtime.Dockerfile
COPY .dockerignore .dockerignore
COPY scripts/release-manifest.mjs scripts/release-manifest.mjs
COPY release-manifest.json release-manifest.json
RUN node scripts/release-manifest.mjs --verify-source
# Build server + client, prune dev dependencies, then remove workspace
# symlinks that would dangle in the runtime stage: the runtime copies
# node_modules/apps/packages/dist/migrations/deploy but NOT src/ or vendor/,
# so a link like node_modules/@keeco/client -> ../../src/client must not
# ship. The walk never follows symlinks and keeps every link whose target
# exists inside the copied roots (verified again inside the running container
# during delivery).
# Keep the committed lockfile intact during pruning; the post-build source
# check below rejects any build step that rewrites a release input.
# Type-checking the client exceeds Node’s default heap in the Linux builder.
RUN NODE_OPTIONS=--max-old-space-size=4096 npm run build && npm prune --omit=dev --no-save && node -e "const fs=require('node:fs'),p=require('node:path');const base=process.cwd();const roots=['node_modules','apps','packages','dist','migrations','deploy','package.json','package-lock.json'].map((r)=>p.resolve(base,r));const allowed=(t)=>roots.some((r)=>t===r||t.startsWith(r+p.sep));const walk=(dir)=>{let entries;try{entries=fs.readdirSync(dir,{withFileTypes:true})}catch{return}for(const e of entries){const full=p.join(dir,e.name);if(e.isSymbolicLink()){let target;try{target=p.resolve(p.dirname(full),fs.readlinkSync(full))}catch{target=''}if(!target||!fs.existsSync(target)||!allowed(target)){fs.rmSync(full);console.log('removed link',full)}}else if(e.isDirectory()){walk(full)}}};walk(p.join(base,'node_modules'));walk(p.join(base,'apps'));walk(p.join(base,'packages'))"

RUN node scripts/release-manifest.mjs --verify-source && node scripts/release-manifest.mjs

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=project-docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
# node_modules keeps npm's workspace symlinks (@keeco/* -> packages/*);
# apps/ and packages/ are copied too, so every remaining link resolves
# inside /app (the src/client link is pruned by the build step above).
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps ./apps
COPY --from=build --chown=node:node /app/packages ./packages
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/migrations ./migrations
COPY --from=build --chown=node:node /app/migrations-sqlite ./migrations-sqlite
COPY --from=build --chown=node:node /app/deploy/container.yaml ./deploy/container.yaml
COPY --from=build --chown=node:node /app/release-manifest.json ./release-manifest.json
USER node
EXPOSE 4310
# /health/live is process truth; /health/ready reports database state and is
# expected to answer 503 (fail closed) when started without a database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4310/health/ready').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/index.js", "--config", "deploy/container.yaml"]
