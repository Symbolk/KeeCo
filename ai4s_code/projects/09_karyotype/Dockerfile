# 赛道 09 · 染色体核型分析辅助
# 纯标准库、离线可运行；镜像内不含样例以外的任何外部依赖。
FROM python:3.14-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    LANG=C.UTF-8

WORKDIR /app

# 只复制代码与测试；样例切片可通过 -v 挂载到 /data
COPY src/ ./src/
COPY fixtures/ ./fixtures/
COPY config.py run.py eval.py serve.py export_sdpc.py export_cells.py ./
COPY tests/ ./tests/

# 生成合成切片与真值
RUN python fixtures/_build.py

EXPOSE 8089

CMD ["python", "serve.py"]
