# -*- coding: utf-8 -*-
"""OpenAI 兼容网关。地址、密钥和模型名只从 llm.json 或环境变量读取。"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path

CONFIG_PATH = Path(__file__).resolve().parent / "llm.json"

_CACHE: dict | None = None


def load_config() -> dict:
    global _CACHE
    if _CACHE is not None:
        return _CACHE
    if not CONFIG_PATH.is_file():
        raise FileNotFoundError(f"缺少模型配置：{CONFIG_PATH}")
    data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    data["url"] = os.environ.get("AGENT_LLM_URL", data.get("url", "")).rstrip("/")
    data["api_key"] = os.environ.get("AGENT_LLM_API_KEY", data.get("api_key", ""))
    data["model_name"] = os.environ.get("AGENT_LLM_MODEL", data.get("model_name", ""))
    missing = [key for key in ("url", "api_key", "model_name") if not data.get(key)]
    if missing:
        raise ValueError("模型配置缺少：" + "、".join(missing))
    _CACHE = data
    return data


def compact(obj, limit: int = 5000) -> str:
    text = obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False, indent=2)
    if len(text) <= limit:
        return text
    return text[:limit] + "\n…(已截断，数值以本地结果文件为准)"


def chat(messages: list[dict], *, temperature: float | None = None) -> str:
    cfg = load_config()
    payload = {
        "model": cfg["model_name"],
        "messages": messages,
        "temperature": cfg.get("temperature", 0.2) if temperature is None else temperature,
        "max_tokens": int(cfg.get("max_tokens", 900)),
    }
    request = urllib.request.Request(
        cfg["url"] + "/chat/completions",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": "Bearer " + cfg["api_key"],
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=float(cfg.get("timeout_s", 120))) as response:
            body = response.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:800]
        raise RuntimeError(f"模型网关返回 {exc.code}：{detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"模型网关连不上：{exc.reason}") from exc
    data = json.loads(body)
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("模型网关没有返回 choices：" + body[:400])
    message = choices[0].get("message") or {}
    content = message.get("content") or choices[0].get("text") or ""
    if isinstance(content, list):
        content = "".join(
            part.get("text", "") if isinstance(part, dict) else str(part) for part in content
        )
    return str(content).strip()
