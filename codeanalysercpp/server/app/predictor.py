"""Оценка стоимости функции: класс сложности и cost_score.

Здесь два взаимозаменяемых предиктора с одним интерфейсом:

* HeuristicPredictor — работает сразу, без данных и без обучения;
* OnnxPredictor      — подхватывается автоматически, если рядом лежит
                       обученная модель (config.MODEL_PATH).

Такой разделённый интерфейс — главная причина, почему ML можно
подключать последним: сервер и расширение уже работают на эвристиках,
а замена предиктора не меняет контракт API.
"""

from __future__ import annotations

from typing import Protocol

from .config import HOTSPOT_THRESHOLD, MODEL_PATH
from .schemas import FunctionFeatures

# Классы сложности упорядочены по «тяжести» — индекс используется как метка
# класса при обучении классификатора.
COMPLEXITY_CLASSES = ("O(1)", "O(log n)", "O(n)", "O(n log n)", "O(n^2)", "O(n^3)+", "O(2^n)")


class CostPredictor(Protocol):
    """Единый интерфейс для эвристик и для ML-модели."""

    name: str

    def predict(self, features: FunctionFeatures) -> tuple[str, float]:
        """Возвращает (класс сложности, cost_score от 0 до 100)."""
        ...


def _complexity_from_features(features: FunctionFeatures) -> str:
    # Два и более рекурсивных вызова в теле = ветвящееся дерево вызовов:
    # fib, backtracking, наивный обход подмножеств — это экспонента.
    # Один вызов (хвостовая рекурсия, бинарный поиск) растёт логарифмически.
    if features.recursive_calls >= 2 and features.loop_count == 0:
        return "O(2^n)"

    if features.recursive_calls >= 1 and features.max_loop_depth >= 1:
        # Рекурсия, внутри которой есть цикл: merge sort и подобное.
        return "O(n log n)"

    depth = features.max_loop_depth

    if depth >= 3:
        return "O(n^3)+"
    if depth == 2:
        return "O(n^2)"
    if depth == 1:
        # Вызов сортировки внутри цикла или сортировка в теле — n log n.
        return "O(n log n)" if features.calls_in_loops > 0 and features.distinct_calls > 3 else "O(n)"
    if features.is_recursive:
        return "O(log n)"
    return "O(1)"


class HeuristicPredictor:
    """Взвешенная сумма признаков. Служит baseline и генератором слабых метк."""

    name = "heuristic-v1"

    # Веса подобраны руками: экспоненциальный рост от глубины циклов,
    # линейные надбавки за аллокации, ввод-вывод и размер функции.
    WEIGHTS = {
        "loop_depth": 18.0,
        "calls_in_loops": 1.5,
        "allocations": 2.0,
        "io_calls": 1.2,
        "branch_count": 0.4,
        "loc": 0.08,
        "recursion": 10.0,
        "recursive_branching": 14.0,
        "heavy_params": 3.0,
        "pointer_derefs": 0.15,
    }

    def predict(self, features: FunctionFeatures) -> tuple[str, float]:
        w = self.WEIGHTS

        score = 0.0
        score += w["loop_depth"] * (features.max_loop_depth ** 1.5)
        score += w["calls_in_loops"] * min(features.calls_in_loops, 20)
        score += w["allocations"] * min(features.allocations, 10)
        score += w["io_calls"] * min(features.io_calls, 15)
        score += w["branch_count"] * min(features.branch_count, 20)
        score += w["loc"] * min(features.loc, 400)
        score += w["recursion"] * features.is_recursive
        # Ветвящаяся рекурсия без мемоизации дороже обычной: считаем отдельно.
        if features.recursive_calls >= 2:
            score += w["recursive_branching"] * min(features.recursive_calls, 4)
        score += w["heavy_params"] * features.by_value_heavy_params
        score += w["pointer_derefs"] * min(features.pointer_derefs, 40)

        if features.has_reserve:
            score -= 3.0

        score = max(0.0, min(100.0, score))
        return _complexity_from_features(features), score


class OnnxPredictor:
    """Инференс обученной модели через onnxruntime.

    Ожидаемый выход модели: две головы — вероятности класса сложности и
    регрессия cost_score. Если формат другой, поднимаем исключение при
    загрузке, и сервис остаётся на эвристиках.
    """

    name = "onnx"

    def __init__(self, model_path) -> None:
        import numpy as np  # noqa: PLC0415 — импорт только при наличии модели
        import onnxruntime as ort  # noqa: PLC0415

        self._np = np
        self._session = ort.InferenceSession(
            str(model_path), providers=["CPUExecutionProvider"]
        )
        self._input_name = self._session.get_inputs()[0].name
        self._fallback = HeuristicPredictor()

    def predict(self, features: FunctionFeatures) -> tuple[str, float]:
        vector = self._np.array([features.as_vector()], dtype=self._np.float32)

        try:
            outputs = self._session.run(None, {self._input_name: vector})
        except Exception:
            return self._fallback.predict(features)

        class_index = int(self._np.argmax(outputs[0][0]))
        complexity = COMPLEXITY_CLASSES[min(class_index, len(COMPLEXITY_CLASSES) - 1)]

        if len(outputs) > 1:
            score = float(self._np.ravel(outputs[1])[0])
        else:
            _, score = self._fallback.predict(features)

        return complexity, max(0.0, min(100.0, score))


def load_predictor() -> CostPredictor:
    """Отдаёт ONNX-предиктор, если модель есть и загружается, иначе эвристики."""
    if MODEL_PATH.exists():
        try:
            return OnnxPredictor(MODEL_PATH)
        except Exception:
            # Нет onnxruntime или битая модель — молча продолжаем на baseline.
            pass
    return HeuristicPredictor()


def is_hotspot(score: float) -> bool:
    return score >= HOTSPOT_THRESHOLD
