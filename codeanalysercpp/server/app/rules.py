"""Правила-подсказки по оптимизации.

Правила детерминированные и объяснимые: это то, что пользователь увидит
как конкретный совет. ML-часть отвечает на вопрос «насколько дорого»,
а правила — на вопрос «что именно сделать».
"""

from __future__ import annotations

from .parser import ParsedFunction
from .schemas import Finding


def _finding(rule: str, severity: str, line: int, message: str, function: str) -> Finding:
    return Finding(severity=severity, line=line, message=message, rule=rule, function=function)


def check_function(fn: ParsedFunction, complexity: str, cost_score: float) -> list[Finding]:
    """Возвращает замечания по одной функции."""
    out: list[Finding] = []
    line = fn.start_line
    features = fn.features
    signals = fn.signals

    if features.max_loop_depth >= 3:
        out.append(
            _finding(
                "deep-nested-loops",
                "warning",
                line,
                f"Вложенность циклов {features.max_loop_depth} → оценка {complexity}. "
                "Стоит вынести инвариантные вычисления из внутренних циклов "
                "или заменить поиск на хеш-таблицу.",
                fn.name,
            )
        )
    elif features.max_loop_depth == 2:
        out.append(
            _finding(
                "nested-loops",
                "info",
                line,
                f"Двойной цикл → оценка {complexity}. Проверьте, нельзя ли свести "
                "внутренний поиск к O(1) через unordered_map/unordered_set.",
                fn.name,
            )
        )

    if signals.get("push_back_in_loop") and not features.has_reserve:
        out.append(
            _finding(
                "missing-reserve",
                "info",
                line,
                "Контейнер растёт в цикле без reserve(): будут повторные "
                "реаллокации и копирования. Вызовите reserve(n) до цикла.",
                fn.name,
            )
        )

    if signals.get("alloc_in_loop"):
        out.append(
            _finding(
                "allocation-in-loop",
                "warning",
                line,
                "Выделение памяти внутри цикла. Аллокатор — частый источник "
                "задержек: переиспользуйте буфер, объявленный вне цикла.",
                fn.name,
            )
        )

    if signals.get("io_in_loop"):
        out.append(
            _finding(
                "io-in-loop",
                "warning",
                line,
                "Ввод-вывод внутри цикла. Накапливайте результат в буфер и "
                "пишите одним вызовом; для cout отключите sync_with_stdio.",
                fn.name,
            )
        )

    if signals.get("size_call_in_loop_condition"):
        out.append(
            _finding(
                "size-in-loop-condition",
                "info",
                line,
                "size()/length() в условии цикла вызывается на каждой итерации. "
                "Сохраните длину в локальную переменную до цикла.",
                fn.name,
            )
        )

    if signals.get("string_concat_in_loop"):
        out.append(
            _finding(
                "concat-in-loop",
                "info",
                line,
                "Конкатенация в цикле (+=) может давать квадратичное копирование. "
                "Используйте reserve() или ostringstream.",
                fn.name,
            )
        )

    if features.by_value_heavy_params:
        out.append(
            _finding(
                "pass-by-value",
                "info",
                line,
                f"{features.by_value_heavy_params} тяжёлых параметра передаются по значению. "
                "Передавайте как const& , чтобы избежать копий.",
                fn.name,
            )
        )

    if features.is_recursive and complexity == "O(2^n)":
        out.append(
            _finding(
                "exponential-recursion",
                "warning",
                line,
                "Рекурсия с ветвлением без мемоизации растёт экспоненциально. "
                "Добавьте кеш результатов или перепишите итеративно.",
                fn.name,
            )
        )

    if features.loc > 120:
        out.append(
            _finding(
                "long-function",
                "info",
                line,
                f"Функция занимает {features.loc} строк: компилятору сложнее её "
                "инлайнить и оптимизировать. Разбейте на части.",
                fn.name,
            )
        )

    return out
