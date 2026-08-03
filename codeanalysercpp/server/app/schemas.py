"""Контракт обмена между расширением и сервером.

Формат ответа обратно совместим с src/cppServerClient.ts: поле findings
остаётся тем же, дополнительные поля расширение может игнорировать.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

Severity = Literal["error", "warning", "info"]


@dataclass(slots=True)
class Finding:
    """Одно замечание, привязанное к строке файла (1-based)."""

    severity: Severity
    line: int
    message: str
    rule: str = ""
    function: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class FunctionFeatures:
    """Числовые признаки функции — вход для эвристик и для будущей модели.

    Порядок полей = порядок значений в as_vector(); менять его нельзя без
    переобучения модели, поэтому новые признаки добавляем только в конец.
    """

    loc: int = 0
    statements: int = 0
    max_loop_depth: int = 0
    loop_count: int = 0
    branch_count: int = 0
    call_count: int = 0
    distinct_calls: int = 0
    calls_in_loops: int = 0
    allocations: int = 0
    io_calls: int = 0
    pointer_derefs: int = 0
    params: int = 0
    by_value_heavy_params: int = 0
    is_recursive: int = 0
    has_reserve: int = 0
    max_nesting: int = 0
    recursive_calls: int = 0

    FEATURE_NAMES = (
        "loc",
        "statements",
        "max_loop_depth",
        "loop_count",
        "branch_count",
        "call_count",
        "distinct_calls",
        "calls_in_loops",
        "allocations",
        "io_calls",
        "pointer_derefs",
        "params",
        "by_value_heavy_params",
        "is_recursive",
        "has_reserve",
        "max_nesting",
        "recursive_calls",
    )

    def as_vector(self) -> list[float]:
        return [float(getattr(self, name)) for name in self.FEATURE_NAMES]

    def to_dict(self) -> dict[str, Any]:
        return {name: getattr(self, name) for name in self.FEATURE_NAMES}


@dataclass(slots=True)
class FunctionReport:
    """Итог по одной функции, который уходит в UI расширения."""

    name: str
    start_line: int
    end_line: int
    complexity_class: str
    cost_score: float
    hotspot: bool
    features: FunctionFeatures = field(default_factory=FunctionFeatures)

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "startLine": self.start_line,
            "endLine": self.end_line,
            "complexityClass": self.complexity_class,
            "costScore": round(self.cost_score, 2),
            "hotspot": self.hotspot,
            "features": self.features.to_dict(),
        }


@dataclass(slots=True)
class AnalysisResult:
    findings: list[Finding] = field(default_factory=list)
    functions: list[FunctionReport] = field(default_factory=list)
    parser: str = "unknown"

    def to_dict(self) -> dict[str, Any]:
        return {
            "findings": [f.to_dict() for f in self.findings],
            "functions": [f.to_dict() for f in self.functions],
            "summary": {
                "functionCount": len(self.functions),
                "findingCount": len(self.findings),
                "hotspots": [f.name for f in self.functions if f.hotspot],
                "parser": self.parser,
            },
        }
