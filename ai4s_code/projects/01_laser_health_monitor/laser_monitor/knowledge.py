"""知识库加载：原因闭集、排查顺序、备件关联、故障模式覆盖。

对应开发文档 F-08 / F-09 与验收 R10。知识文件已随项目固定版本拷贝，
运行期不联网、不读发榜方包之外的路径。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from .config import CAUSE_CODES, KNOWLEDGE_DIR, REQUIRED_FAULT_TYPES, REQUIRED_SPARE_LINKS
from .io_utils import read_csv


@dataclass
class SpareLink:
    """一条"原因 → 部件/服务"关联（来自 knowledge/fault_spare_links.csv）。"""

    link_id: str
    cause_code: str
    spare_id: str
    applicable_if: str
    urgency: str
    recommendation: str


@dataclass
class ManualStep:
    """手册条目：功能原因、页码、症状、确认边界。"""

    manual_cause: str
    cause_name: str
    pages: str
    symptoms: str
    functional_label: str
    confirmation_boundary: str


@dataclass
class KnowledgeBase:
    """一次运行只加载一次的知识库视图。"""

    cause_names: dict[str, str] = field(default_factory=dict)
    spare_links: dict[str, list[SpareLink]] = field(default_factory=dict)
    spare_parts: dict[str, str] = field(default_factory=dict)
    manual_steps: list[ManualStep] = field(default_factory=list)
    manual_by_label: dict[str, list[ManualStep]] = field(default_factory=dict)
    fault_mode_count: int = 0

    # ---------- 加载 ----------

    @classmethod
    def load(cls, knowledge_dir: str | Path | None = None) -> "KnowledgeBase":
        root = Path(knowledge_dir) if knowledge_dir else KNOWLEDGE_DIR
        kb = cls()
        kb._load_taxonomy(root / "cause_taxonomy.csv")
        kb._load_manual(root / "manual_troubleshooting.csv")
        kb._load_spares(root / "fault_spare_links.csv", root / "spare_catalog.csv")
        kb._load_fault_modes(root / "fault_modes.csv")
        return kb

    def _load_taxonomy(self, path: Path) -> None:
        if not path.exists():
            # 兜底：至少保证闭集存在，让输出仍然合法
            self.cause_names = {code: code for code in CAUSE_CODES}
            return
        for row in read_csv(path):
            code = (row.get("code") or "").strip()
            if code in CAUSE_CODES:
                self.cause_names[code] = (row.get("canonical_name") or code).strip()
        for code in CAUSE_CODES:
            self.cause_names.setdefault(code, code)

    def _load_manual(self, path: Path) -> None:
        if not path.exists():
            return
        for row in read_csv(path):
            step = ManualStep(
                manual_cause=row.get("manual_cause", ""),
                cause_name=row.get("cause_name", ""),
                pages=row.get("pages", ""),
                symptoms=row.get("symptoms", ""),
                functional_label=(row.get("related_functional_label") or "").strip(),
                confirmation_boundary=row.get("confirmation_boundary", ""),
            )
            self.manual_steps.append(step)
            self.manual_by_label.setdefault(step.functional_label, []).append(step)

    def _load_spares(self, links_path: Path, catalog_path: Path) -> None:
        if catalog_path.exists():
            for row in read_csv(catalog_path):
                self.spare_parts[(row.get("spare_id") or "").strip()] = (
                    row.get("part_or_service") or ""
                ).strip()
        if not links_path.exists():
            return
        for row in read_csv(links_path):
            code = (row.get("cause_code") or "").strip()
            if code not in CAUSE_CODES:
                continue
            link = SpareLink(
                link_id=row.get("link_id", ""),
                cause_code=code,
                spare_id=(row.get("spare_id") or "").strip(),
                applicable_if=row.get("applicable_if", ""),
                urgency=row.get("urgency", ""),
                recommendation=row.get("recommendation", ""),
            )
            self.spare_links.setdefault(code, []).append(link)

    def _load_fault_modes(self, path: Path) -> None:
        if path.exists():
            self.fault_mode_count = len(read_csv(path))

    # ---------- 查询 ----------

    def name_of(self, code: str) -> str:
        return self.cause_names.get(code, code)

    def spares_for(self, code: str, limit: int = 3) -> list[dict]:
        """按原因取备件/服务建议；输出自带适用条件，不承诺库存与交期。"""
        out: list[dict] = []
        for link in self.spare_links.get(code, [])[:limit]:
            out.append(
                {
                    "cause_code": code,
                    "spare_id": link.spare_id,
                    "part_or_service": self.spare_parts.get(link.spare_id, ""),
                    "applicable_if": link.applicable_if,
                    "urgency": link.urgency,
                    "action": link.recommendation,
                }
            )
        return out

    def steps_for(self, code: str, limit: int = 2) -> list[str]:
        """取该原因对应的手册功能检查项，附带页码便于工程师回查。"""
        out: list[str] = []
        for step in self.manual_by_label.get(code, [])[:limit]:
            label = f"手册 p.{step.pages}：{step.cause_name}"
            if step.confirmation_boundary:
                label += f"（{step.confirmation_boundary}）"
            out.append(label)
        return out

    def coverage(self) -> dict:
        """知识覆盖自检（验收 R10：≥5 类故障、≥10 条关联）。"""
        links = sum(len(v) for v in self.spare_links.values())
        return {
            "fault_modes": self.fault_mode_count,
            "cause_types_with_spares": len(self.spare_links),
            "spare_links": links,
            "fault_types_ok": self.fault_mode_count >= REQUIRED_FAULT_TYPES,
            "spare_links_ok": links >= REQUIRED_SPARE_LINKS,
        }
