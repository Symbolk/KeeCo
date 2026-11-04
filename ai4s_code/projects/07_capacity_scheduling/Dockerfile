# 赛道 07 容器镜像：零第三方依赖，多阶段构建
# 构建：docker build -t sched07 .
# 默认：跑通一键链路 + 评测   docker run --rm sched07
# 服务：docker run --rm -p 8077:8077 sched07 serve

# ---------- 构建阶段：仅做语法编译检查，剔除 __pycache__ ----------
FROM python:3.12-slim AS builder
WORKDIR /app
COPY . /app
RUN python -m compileall -q config.py run.py eval.py serve.py src tests \
    && find /app -name "__pycache__" -type d -prune -exec rm -rf {} +

# ---------- 运行阶段：只带必要文件 ----------
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    LANG=C.UTF-8
WORKDIR /app
COPY --from=builder /app /app
RUN useradd -m -u 10001 runner && chown -R runner:runner /app
USER runner

ENTRYPOINT ["sh", "-c"]
CMD ["python run.py && python eval.py"]
