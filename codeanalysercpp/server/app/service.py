"""Сервисный слой: код на входе → findings и отчёты по функциям на выходе.

Слой намеренно не знает про HTTP: его можно вызывать из тестов, из CLI
и из скрипта генерации датасета.
"""

from __future__ import annotations

from . import dataset, rules
from .parser import parse_code
from .predictor import CostPredictor, is_hotspot, load_predictor
from .schemas import AnalysisResult, Finding, FunctionReport


class AnalysisService:
    """Держит загруженный предиктор и прогоняет пайплайн анализа."""

    def __init__(self, predictor: CostPredictor | None = None) -> None:
        self._predictor = predictor or load_predictor()

    @property
    def predictor_name(self) -> str:
        return self._predictor.name

    def analyze(self, code: str, file_path: str = "", language_id: str = "") -> AnalysisResult:
        parsed = parse_code(code)

        findings: list[Finding] = []
        reports: list[FunctionReport] = []
        predictions: list[tuple[str, float]] = []

        for fn in parsed.functions:
            complexity, score = self._predictor.predict(fn.features)
            predictions.append((complexity, score))

            reports.append(
                FunctionReport(
                    name=fn.name,
                    start_line=fn.start_line,
                    end_line=fn.end_line,
                    complexity_class=complexity,
                    cost_score=score,
                    hotspot=is_hotspot(score),
                    features=fn.features,
                )
            )
            findings.extend(rules.check_function(fn, complexity, score))

        dataset.record(parsed.functions, predictions, file_path, language_id)

        findings.sort(key=lambda f: (f.line, f.rule))
        reports.sort(key=lambda r: r.cost_score, reverse=True)

        return AnalysisResult(findings=findings, functions=reports, parser=parsed.parser)
