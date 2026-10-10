# Build: docker build -t keeco-project-runtime:local - < deploy/project-runtime.Dockerfile
FROM node:24-bookworm-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553
RUN apt-get update && apt-get install -y --no-install-recommends git python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
