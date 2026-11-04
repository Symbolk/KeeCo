"""赛道 04 一键跑通：自然语言指令 → 计划 → 自主执行 → 报告。

用法::

    python run.py                                   # 默认指令，进程内 Mock 复刻
    python run.py --instruction "统计待反馈预警数量"
    python run.py --instruction "巡检 2026-08-30 的摄像头，找防鼠板缺失和门长时间开启"
    python run.py --max-cameras 6 --frames-per-camera 12
    python run.py --base-url http://127.0.0.1:8002 --strict   # 接真实 Mock 镜像
    python run.py --inject-faults                   # 演示 token 失效 / 超时恢复
"""

from __future__ import annotations

import argparse
from datetime import datetime

from mr_agent import config, console, planner, platform
from mr_agent.frames import FrameIndex
from mr_agent.memory import Memory
from mr_agent.orchestrator import Orchestrator, build_client
from mr_agent.roi import ROIStore
from mr_agent.vision import FeatureCache, VisionTools

DEFAULT_INSTRUCTION = "巡检今日摄像头，找出防鼠板缺失和门长时间开启，证据充分就生成预警并写回平台"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="市场监管业务平台自主执行智能体")
    ap.add_argument("--instruction", default=DEFAULT_INSTRUCTION)
    ap.add_argument("--task-id", default="")
    ap.add_argument("--base-url", default="", help="真实 Mock 地址；留空则用进程内复刻")
    ap.add_argument("--strict", action="store_true", help="严格签名模式（真实平台建议开启）")
    ap.add_argument("--max-cameras", type=int, default=config.MAX_CAMERAS_PER_TASK)
    ap.add_argument("--frames-per-camera", type=int, default=24)
    ap.add_argument("--backend", choices=["auto", "pillow", "stdlib"], default="auto")
    ap.add_argument("--inject-faults", action="store_true", help="注入 token 失效与超时")
    ap.add_argument("--data-root", default="")
    ap.add_argument("--no-cache", action="store_true")
    args = ap.parse_args(argv)

    task_id = args.task_id or f"task-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
    plan = planner.build_plan(args.instruction)
    index = FrameIndex(args.data_root or None, use_cache=not args.no_cache).build()

    faults = None
    if args.inject_faults and not args.base_url:
        faults = platform.FaultInjector()
    client, mock = build_client(args.base_url or None, strict=args.strict, faults=faults)
    if faults:
        faults.arm_timeout("/api/facility/camera/management/page", 1)
        faults.arm_revoke("/api/earlyWarn/earlyWarning/event/list", 1)

    vision = VisionTools(roi_store=ROIStore(), cache=FeatureCache(), backend=args.backend)
    orch = Orchestrator(args.instruction, client, plan, index=index, vision=vision,
                        memory=Memory(), max_cameras=args.max_cameras,
                        frames_per_camera=args.frames_per_camera)

    print(f"[计划] {args.instruction}")
    for n in plan["nodes"]:
        print(f"  {n['id']:>3} {n['name']}  ← {','.join(n['deps']) or '-'}")
    print(f"[数据] 帧 {index.count()} / 相机 {len(index.cameras())}；"
          f"解码后端 {vision.summary()['decode_backend']}")

    result = orch.run(task_id)

    print(f"\n[执行] 轮次 {result['rounds']} / {config.MAX_ROUNDS}，"
          f"扫描相机 {result['cameras_scanned']}，判定帧 {result['frames_judged']}")
    print(f"[违规] {len(result['events'])} 条；写回动作 {len(result['actions'])} 条")
    for e in result["events"][:5]:
        print(f"  - {e['scene']} {e['camera']} {e['start_time']}~{e['end_time']} "
              f"{e['duration_s']}s conf={e['confidence']} frames={len(e['frames'])}")
    if result["handoff"]:
        print(f"[转人工] {result['handoff_reason']}")
    v = result["vision"]
    print(f"[时延] 单段最大 {v['latency_ms_max']}ms（预算 {v['latency_budget_ms']}ms）"
          f"{'✓' if v['latency_ok'] else '✗'}；UNKNOWN 占比 {v['unknown_ratio']}；"
          f"解码均值 {v.get('decode_ms_avg', 0)}ms；特征缓存命中 {v['cache']['hit_rate']}")
    print(f"[审计] {result['audit']['file']}（{result['audit']['steps']} 步）")
    console.write(result)
    print(f"[输出] out/{task_id}.json / out/{task_id}.html")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
