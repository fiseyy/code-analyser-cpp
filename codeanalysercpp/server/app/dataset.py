"""Сбор датасета для обучения модели.

Каждый разобранный файл может дописывать признаки функций в JSONL.
Это самый дешёвый способ получить обучающие данные: пользователи и мы сами
прогоняем реальный код через /analyze, а фичи копятся в одном файле.

Метки:
* weak_* — слабые метки от эвристик (нужны для начального обучения);
* реальные замеры времени добавляются отдельным столбцом позже, когда
  появится профилировщик (см. tools/label_from_profile.py в планах).

Включается переменной окружения CA_COLLECT_DATASET=1. По умолчанию выключен,
чтобы локальный инструмент ничего не писал на диск без ведома пользователя.
"""

from __future__ import annotations

import hashlib
import json
import threading
from typing import Any

from .config import COLLECT_DATASET, DATASET_PATH
from .parser import ParsedFunction

_lock = threading.Lock()


def _anonymize(value: str) -> str:
    """Путь к файлу заменяем на хеш: датасет не должен раскрывать структуру ФС."""
    if not value:
        return ""
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:16]


def record(
    functions: list[ParsedFunction],
    predictions: list[tuple[str, float]],
    file_path: str,
    language_id: str,
) -> None:
    """Дописывает строки в JSONL. Ошибки записи не должны ломать ответ API."""
    if not COLLECT_DATASET or not functions:
        return

    rows: list[dict[str, Any]] = []
    for fn, (complexity, score) in zip(functions, predictions):
        row: dict[str, Any] = {
            "file_id": _anonymize(file_path),
            "language_id": language_id,
            "function": fn.name,
            "start_line": fn.start_line,
            "end_line": fn.end_line,
            "weak_complexity": complexity,
            "weak_cost_score": round(score, 3),
            "measured_ms": None,  # заполняется профилировщиком позже
        }
        row.update(fn.features.to_dict())
        row.update({f"signal_{k}": v for k, v in fn.signals.items()})
        rows.append(row)

    try:
        with _lock:
            DATASET_PATH.parent.mkdir(parents=True, exist_ok=True)
            with DATASET_PATH.open("a", encoding="utf-8") as handle:
                for row in rows:
                    handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    except OSError:
        # Диск переполнен или нет прав — молча пропускаем, анализ важнее.
        pass
