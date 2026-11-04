FROM python:3.12-slim

# 零第三方依赖：镜像内只放代码、模型与知识库，构建后即可断网运行
WORKDIR /app
COPY steel_diag ./steel_diag
COPY serve.py train.py diagnose.py ./
COPY models ./models
COPY knowledge ./knowledge

EXPOSE 8080
CMD ["python", "serve.py", "8080"]
