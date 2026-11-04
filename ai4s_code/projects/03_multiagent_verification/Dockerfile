# 赛道 03 · 多智能体可信研判与证据链溯源
# 纯标准库、离线可运行；镜像内不含样例标注以外的任何外部依赖。
FROM python:3.14-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    LANG=C.UTF-8

WORKDIR /app

# 只复制代码与测试，样例集通过 -v 只读挂载，避免镜像体积与数据泄漏
COPY veri_chain/ ./veri_chain/
COPY run.py eval.py serve.py ./
COPY tests/ ./tests/

# 样例集通过 -v 只读挂载到 /data，避免把数据打进镜像
EXPOSE 8000

CMD ["python", "run.py", "--topics-root", "/data", "--out", "/tmp/out"]
