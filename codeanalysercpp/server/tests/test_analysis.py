"""Тесты сервисного слоя. Запуск: python -m pytest server/tests -q (из корня репо)
или python server/tests/test_analysis.py без pytest."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.parser import parse_code  # noqa: E402
from app.service import AnalysisService  # noqa: E402

SAMPLE = """
#include <vector>
#include <iostream>

int add(int a, int b) {
    return a + b;
}

int fib(int n) {
    if (n < 2) {
        return n;
    }
    return fib(n - 1) + fib(n - 2);
}

void slow(std::vector<int> data) {
    std::vector<int> out;
    for (size_t i = 0; i < data.size(); ++i) {
        for (size_t j = 0; j < data.size(); ++j) {
            for (size_t k = 0; k < data.size(); ++k) {
                int* buf = new int[10];
                out.push_back(data[i] * data[j] * data[k]);
                std::cout << out.back() << std::endl;
                delete[] buf;
            }
        }
    }
}
"""


def test_parses_all_functions() -> None:
    result = parse_code(SAMPLE)
    names = {fn.name for fn in result.functions}
    assert {"add", "fib", "slow"} <= names, names


def test_trivial_function_is_cheap() -> None:
    reports = {r.name: r for r in AnalysisService().analyze(SAMPLE).functions}
    add = reports["add"]
    assert add.complexity_class == "O(1)"
    assert add.hotspot is False


def test_triple_loop_is_hotspot() -> None:
    reports = {r.name: r for r in AnalysisService().analyze(SAMPLE).functions}
    slow = reports["slow"]
    assert slow.features.max_loop_depth == 3
    assert slow.complexity_class == "O(n^3)+"
    assert slow.hotspot is True


def test_recursion_detected() -> None:
    reports = {r.name: r for r in AnalysisService().analyze(SAMPLE).functions}
    fib = reports["fib"]
    assert fib.features.is_recursive == 1
    # Два вызова fib в теле -> ветвящаяся рекурсия -> экспонента.
    assert fib.features.recursive_calls == 2
    assert fib.complexity_class == "O(2^n)"


def test_exponential_recursion_rule_fires() -> None:
    result = AnalysisService().analyze(SAMPLE)
    fired = {f.rule for f in result.findings if f.function == "fib"}
    assert "exponential-recursion" in fired, fired



def test_rules_fire_on_slow_function() -> None:
    result = AnalysisService().analyze(SAMPLE)
    fired = {f.rule for f in result.findings if f.function == "slow"}
    expected = {"deep-nested-loops", "allocation-in-loop", "io-in-loop", "pass-by-value"}
    assert expected <= fired, fired


def test_response_shape_matches_extension_contract() -> None:
    payload = AnalysisService().analyze(SAMPLE).to_dict()
    assert isinstance(payload["findings"], list)
    for finding in payload["findings"]:
        assert finding["severity"] in {"error", "warning", "info"}
        assert isinstance(finding["line"], int) and finding["line"] >= 1
        assert isinstance(finding["message"], str) and finding["message"]


def test_empty_code_is_safe() -> None:
    result = AnalysisService().analyze("")
    assert result.findings == []
    assert result.functions == []


if __name__ == "__main__":
    failures = 0
    for name, fn in sorted(globals().items()):
        if not name.startswith("test_") or not callable(fn):
            continue
        try:
            fn()
            print(f"PASS {name}")
        except AssertionError as exc:
            failures += 1
            print(f"FAIL {name}: {exc}")

    parser_used = parse_code(SAMPLE).parser
    print(f"\nparser: {parser_used}")
    for report in AnalysisService().analyze(SAMPLE).functions:
        print(f"  {report.name:<8} {report.complexity_class:<10} score={report.cost_score:6.1f}")

    sys.exit(1 if failures else 0)
