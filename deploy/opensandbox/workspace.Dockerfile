FROM opensandbox/execd:release-1.1.1 AS runtime
FROM python:3.12-slim
COPY --from=runtime /execd /opt/opensandbox/execd
COPY --from=runtime /bootstrap.sh /opt/opensandbox/bootstrap.sh
COPY --from=runtime /opt/opensandbox/ /opt/opensandbox/
RUN mkdir -p /workspace && touch /opt/opensandbox/.env && chmod 755 /opt/opensandbox/*
ENV PYTHONDONTWRITEBYTECODE=1
