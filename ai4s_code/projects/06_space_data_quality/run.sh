#!/bin/sh
# 容器 / 主机统一入口：run.sh --root /data/opc_train/space_v34/publish
set -e
exec python "$(dirname "$0")/run.py" "$@"
