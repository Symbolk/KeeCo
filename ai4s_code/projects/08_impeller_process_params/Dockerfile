FROM python:3.12-slim

WORKDIR /app
COPY . /app

# 无第三方依赖，仅需 Python 标准库
EXPOSE 8088

CMD ["python", "run.py"]
