# -*- coding: utf-8 -*-
"""F-01 资料接入：扫描标的目录、分类文件、记录可解析状态与异常。"""
import os

import config


class TargetFiles(object):
    def __init__(self, name, path):
        self.name = name
        self.path = path
        self.basic = []        # 1-基础资料
        self.financial = []    # 2-财务数据
        self.historical = []   # 3-历史估值底稿
        self.other = []
        self.skipped = []      # 临时文件/不支持格式
        self.issues = []

    @property
    def target_id(self):
        return self.name

    def all_files(self):
        return self.basic + self.financial + self.historical + self.other

    def rel(self, path):
        return os.path.relpath(path, os.path.dirname(self.path))


def _is_temp(name):
    return name.startswith("~$") or name.startswith(".") or name.lower() in ("thumbs.db",)


def classify(dirname):
    if "基础资料" in dirname:
        return "basic"
    if "财务数据" in dirname:
        return "financial"
    if "历史" in dirname:
        return "historical"
    return "other"


def scan_target(path):
    name = os.path.basename(path.rstrip("\\/"))
    tf = TargetFiles(name, path)
    for dirpath, _dirnames, filenames in os.walk(path):
        bucket = classify(os.path.basename(dirpath)) if dirpath != path else "other"
        for fn in sorted(filenames):
            full = os.path.join(dirpath, fn)
            if _is_temp(fn):
                tf.skipped.append((full, "临时文件/锁文件"))
                continue
            ext = os.path.splitext(fn)[1].lower()
            if ext in (".docx", ".xlsx", ".xlsm"):
                getattr(tf, bucket if bucket != "other" else "other").append(full)
            elif ext == ".doc":
                tf.skipped.append((full, "旧版 .doc 需转换后解析"))
            else:
                tf.skipped.append((full, "不支持的格式 %s" % ext))
    if not tf.financial:
        tf.issues.append("缺少 2-财务数据")
    if not tf.basic:
        tf.issues.append("缺少 1-基础资料")
    if not tf.historical:
        tf.issues.append("缺少 3-历史估值底稿（无法做差异分析）")
    return tf


def discover(data_root=None):
    root = data_root or config.DATA_ROOT
    if not os.path.isdir(root):
        raise IOError("数据根目录不存在: %s" % root)
    out = []
    for name in sorted(os.listdir(root)):
        p = os.path.join(root, name)
        if os.path.isdir(p) and name.startswith("标的"):
            out.append(scan_target(p))
    return out


def summary(targets):
    return {
        "targets": len(targets),
        "files": sum(len(t.all_files()) for t in targets),
        "skipped": sum(len(t.skipped) for t in targets),
        "missing_financial": [t.name for t in targets if not t.financial],
        "missing_historical": [t.name for t in targets if not t.historical],
    }
