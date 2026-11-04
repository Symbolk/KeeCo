FROM python:3.14-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    VAL_DATA_ROOT=/data

WORKDIR /app
COPY config.py ./
COPY valx ./valx
COPY run.py eval.py serve.py ./
COPY tests ./tests

# 零第三方依赖：无需 pip install；语料通过挂载提供
# docker run --rm -v /path/to/资料根目录:/data valx-agent
CMD ["python", "run.py"]
