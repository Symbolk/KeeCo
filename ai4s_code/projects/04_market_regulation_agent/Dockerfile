FROM python:3.14-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /app
COPY mr_agent ./mr_agent
COPY run.py eval.py serve.py ./
COPY data ./data
COPY tests ./tests

# 无第三方依赖：不需要 pip install
# 语料通过挂载提供，例如：-v /path/to/extracted:/data
CMD ["python", "run.py", "--data-root", "/data"]
