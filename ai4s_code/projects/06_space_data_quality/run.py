# -*- coding: utf-8 -*-
"""赛道 06 入口：只评价官方公开包。

  python run.py --root /data/opc_train/space_v34/publish
  python run.py --root <publish> --out /tmp/space_publish_eval.json

设备上如果该目录存在，可以不写 --root。
退出码：0 门槛通过 / 2 门槛未达。
"""
import sys

import eval_publish


if __name__ == "__main__":
    sys.exit(eval_publish.main())
