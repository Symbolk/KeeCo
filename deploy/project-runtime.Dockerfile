# Build: docker build -t keeco-project-runtime:local - < deploy/project-runtime.Dockerfile
FROM node:24-trixie-slim@sha256:a6155384446670e9719bdc4fd0ebe4d4b29fb32a8d6aa523da3547a6cfbcf22c
# Repository review reads attributes from the selected commit via --attr-source.
RUN apt-get update && apt-get install -y --no-install-recommends git python3 make g++ \
    && dpkg --compare-versions "$(git version | cut -d ' ' -f 3)" ge 2.43 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
