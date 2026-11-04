"""赛道 01 · 激光器健康监测与故障预测智能体。

离线、零第三方依赖（仅 Python 标准库）、逐分钟因果输出。

快速开始::

    python run_replay.py --data <参赛数据包>/data --out runs/predictions.jsonl --score

也可直接挂到发榜方回放器上::

    python <参赛数据包>/tools/replay.py --data <参赛数据包>/data \\
        --out runs/predictions.jsonl --model laser_monitor.model
"""

from .config import MODEL_VERSION, Params
from .model import Model

__all__ = ["Model", "Params", "MODEL_VERSION"]
__version__ = MODEL_VERSION
