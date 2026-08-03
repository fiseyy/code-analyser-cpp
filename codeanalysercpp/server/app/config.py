"""Конфигурация сервера. Значения переопределяются переменными окружения."""

from __future__ import annotations

import os
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent.parent

# Инструмент локальный, поэтому по умолчанию слушаем только loopback.
# Аутентификации у сервера нет — выставлять его на 0.0.0.0 небезопасно.
HOST: str = os.getenv("CA_HOST", "127.0.0.1")
PORT: int = int(os.getenv("CA_PORT", "5252"))

# Защита от присланных гигантских файлов.
MAX_CODE_BYTES: int = int(os.getenv("CA_MAX_CODE_BYTES", str(2 * 1024 * 1024)))

# Путь к обученной модели (ONNX). Если файла нет — работает baseline-предиктор.
MODEL_PATH: Path = Path(os.getenv("CA_MODEL_PATH", str(SERVER_DIR / "models" / "cost_model.onnx")))

# Складывать фичи разобранных функций в JSONL для последующего обучения.
COLLECT_DATASET: bool = os.getenv("CA_COLLECT_DATASET", "0") == "1"
DATASET_PATH: Path = Path(os.getenv("CA_DATASET_PATH", str(SERVER_DIR / "data" / "features.jsonl")))

# Порог cost_score, выше которого функция помечается как горячая.
HOTSPOT_THRESHOLD: float = float(os.getenv("CA_HOTSPOT_THRESHOLD", "40"))

SUPPORTED_LANGUAGES = frozenset({"cpp", "c", "cuda-cpp"})
