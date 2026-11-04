# -*- coding: utf-8 -*-
"""服务入口：python serve.py --port 8055"""
import argparse
import sys

from valx import server


def main(argv=None):
    ap = argparse.ArgumentParser(description="估值智能体 HTTP 服务（零依赖）")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8055)
    args = ap.parse_args(argv)
    srv = server.serve(args.host, args.port)
    print("服务已启动：http://%s:%d" % (args.host, args.port))
    print("接口：GET /health /targets；POST /parse /valuation /batch；GET /valuation/{id} /diff/{id}")
    try:
        import time
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        srv.shutdown()
        print("已停止")
    return 0


if __name__ == "__main__":
    sys.exit(main())
