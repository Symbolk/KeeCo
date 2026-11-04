"""赛道 02 · 钢铁设备故障预测与根因诊断智能体。

纯标准库实现（仅依赖 Python 3.10+），离线可复现。

快速开始::

    python train.py --data <钢铁设备数据集_开发集.xlsx> --out models --report reports/train.json
    python diagnose.py --data <钢铁设备数据集_开发集.xlsx> --models models \
        --out reports/predictions.jsonl --summary reports/summary.json --eval
"""

from .config import MODEL_VERSION, Params
from .diagnose import diagnose
from .knowledge import KnowledgeBase
from .model import DeviceModel, load_all, load_model

__all__ = [
    "MODEL_VERSION",
    "Params",
    "DeviceModel",
    "KnowledgeBase",
    "diagnose",
    "load_model",
    "load_all",
]
__version__ = MODEL_VERSION
