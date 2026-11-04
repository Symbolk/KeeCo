# 赛道 06 离线镜像：运行期无网络、单次、无状态；仅标准库，无 pip 依赖。
FROM python:3.12-slim AS builder
WORKDIR /app
COPY . /app
RUN python -c "import compileall,sys; sys.exit(0 if compileall.compile_dir('qa', quiet=1) else 1)"

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app
COPY --from=builder /app /app
ENTRYPOINT ["python", "run.py"]
CMD ["--root", "/data/opc_train/space_v34/publish"]
