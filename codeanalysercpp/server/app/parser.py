"""Разбор C++ на функции и извлечение числовых признаков.

Основной путь — tree-sitter (точные границы функций и вложенность циклов).
Если грамматика не установлена, включается regex-фолбэк: он грубее, но
сервер продолжает отвечать, а не падает.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterator

from .schemas import FunctionFeatures

LOOP_TYPES = frozenset({"for_statement", "while_statement", "do_statement", "for_range_loop"})
BRANCH_TYPES = frozenset(
    {"if_statement", "switch_statement", "conditional_expression", "case_statement"}
)
IO_NAMES = frozenset(
    {
        "printf",
        "fprintf",
        "sprintf",
        "scanf",
        "fscanf",
        "fopen",
        "fclose",
        "fread",
        "fwrite",
        "puts",
        "getline",
        "flush",
    }
)
ALLOC_NAMES = frozenset({"malloc", "calloc", "realloc", "free", "strdup"})
GROWING_CALLS = frozenset({"push_back", "emplace_back", "insert", "append", "push_front"})
HEAVY_TYPE_HINTS = (
    "vector",
    "string",
    "map",
    "unordered_map",
    "unordered_set",
    "set",
    "list",
    "deque",
    "array",
    "matrix",
    "queue",
)


@dataclass(slots=True)
class ParsedFunction:
    """Функция с признаками и вспомогательными сигналами для правил."""

    name: str
    start_line: int
    end_line: int
    features: FunctionFeatures
    signals: dict[str, int] = field(default_factory=dict)


@dataclass(slots=True)
class ParseResult:
    functions: list[ParsedFunction]
    parser: str


# --------------------------------------------------------------------------- #
# tree-sitter
# --------------------------------------------------------------------------- #

_ts_parser: Any | None = None
_ts_ready: bool | None = None


def _get_tree_sitter_parser() -> Any | None:
    """Ленивая инициализация парсера. None, если tree-sitter недоступен."""
    global _ts_parser, _ts_ready

    if _ts_ready is not None:
        return _ts_parser

    try:
        import tree_sitter_cpp
        from tree_sitter import Language, Parser

        _ts_parser = Parser(Language(tree_sitter_cpp.language()))
        _ts_ready = True
    except Exception:  # ImportError или несовместимость версий грамматики
        _ts_parser = None
        _ts_ready = False

    return _ts_parser


def _node_text(node: Any) -> str:
    return node.text.decode("utf-8", errors="replace")


def _short_call_name(raw: str) -> str:
    """std::vector<int>::push_back -> push_back, obj->run -> run."""
    name = raw.strip()
    for sep in ("::", "->", "."):
        if sep in name:
            name = name.rsplit(sep, 1)[-1]
    name = re.sub(r"<.*", "", name)
    return name.strip()


def _function_name(node: Any) -> str:
    """Ищет идентификатор внутри declarator функции."""
    declarator = node.child_by_field_name("declarator")
    stack = [declarator] if declarator is not None else []

    while stack:
        current = stack.pop(0)
        if current.type in {
            "identifier",
            "field_identifier",
            "qualified_identifier",
            "operator_name",
            "destructor_name",
        }:
            return _node_text(current)
        stack.extend(current.children)

    return "<anonymous>"


def _iter_functions(root: Any) -> Iterator[Any]:
    """Обходит дерево и отдаёт только function_definition."""
    stack = [root]
    while stack:
        node = stack.pop()
        if node.type == "function_definition":
            yield node
            # Вложенные лямбды не выделяем в отдельные функции:
            # их стоимость учитывается в теле внешней функции.
            continue
        stack.extend(node.children)


def _count_params(node: Any) -> tuple[int, int]:
    """Возвращает (число параметров, число тяжёлых параметров по значению)."""
    declarator = node.child_by_field_name("declarator")
    if declarator is None:
        return 0, 0

    stack = [declarator]
    params = heavy = 0

    while stack:
        current = stack.pop()
        if current.type == "parameter_list":
            for child in current.children:
                if child.type != "parameter_declaration":
                    continue
                params += 1
                text = _node_text(child)
                by_value = "&" not in text and "*" not in text
                if by_value and any(hint in text for hint in HEAVY_TYPE_HINTS):
                    heavy += 1
            continue
        stack.extend(current.children)

    return params, heavy


def _extract_features(node: Any, own_name: str) -> tuple[FunctionFeatures, dict[str, int]]:
    features = FunctionFeatures()
    signals: dict[str, int] = {
        "push_back_in_loop": 0,
        "io_in_loop": 0,
        "alloc_in_loop": 0,
        "size_call_in_loop_condition": 0,
        "string_concat_in_loop": 0,
    }
    distinct: set[str] = set()

    body = node.child_by_field_name("body")
    if body is None:
        return features, signals

    short_own = _short_call_name(own_name)

    # (узел, глубина циклов, глубина блоков)
    stack: list[tuple[Any, int, int]] = [(body, 0, 0)]

    while stack:
        current, loop_depth, block_depth = stack.pop()
        node_type = current.type

        if node_type in LOOP_TYPES:
            features.loop_count += 1
            loop_depth += 1
            features.max_loop_depth = max(features.max_loop_depth, loop_depth)

            condition = current.child_by_field_name("condition")
            if condition is not None and re.search(r"\.\s*(size|length|count)\s*\(", _node_text(condition)):
                signals["size_call_in_loop_condition"] += 1

        elif node_type in BRANCH_TYPES:
            features.branch_count += 1

        elif node_type == "compound_statement":
            block_depth += 1
            features.max_nesting = max(features.max_nesting, block_depth)

        elif node_type == "call_expression":
            features.call_count += 1
            fn = current.child_by_field_name("function")
            call_name = _short_call_name(_node_text(fn)) if fn is not None else ""
            if call_name:
                distinct.add(call_name)

            if call_name == short_own and short_own != "<anonymous>":
                features.is_recursive = 1
                features.recursive_calls += 1
            if call_name == "reserve":
                features.has_reserve = 1
            if call_name in ALLOC_NAMES:
                features.allocations += 1
            if call_name in IO_NAMES:
                features.io_calls += 1

            if loop_depth > 0:
                features.calls_in_loops += 1
                if call_name in GROWING_CALLS:
                    signals["push_back_in_loop"] += 1
                if call_name in IO_NAMES:
                    signals["io_in_loop"] += 1
                if call_name in ALLOC_NAMES:
                    signals["alloc_in_loop"] += 1

        elif node_type == "new_expression":
            features.allocations += 1
            if loop_depth > 0:
                signals["alloc_in_loop"] += 1

        elif node_type in {"pointer_expression", "field_expression"}:
            text = _node_text(current)
            if node_type == "pointer_expression" and text.startswith("*"):
                features.pointer_derefs += 1
            elif "->" in text:
                features.pointer_derefs += 1

        elif node_type == "qualified_identifier" and loop_depth > 0:
            # std::cout / std::cerr внутри цикла — потоковый ввод-вывод.
            text = _node_text(current)
            if any(stream in text for stream in ("cout", "cerr", "cin", "endl")):
                features.io_calls += 1
                signals["io_in_loop"] += 1

        elif node_type == "assignment_expression" and loop_depth > 0:
            if "+=" in _node_text(current)[:80]:
                signals["string_concat_in_loop"] += 1

        if node_type.endswith("_statement"):
            features.statements += 1

        for child in current.children:
            stack.append((child, loop_depth, block_depth))

    features.distinct_calls = len(distinct)
    features.params, features.by_value_heavy_params = _count_params(node)
    features.loc = node.end_point[0] - node.start_point[0] + 1

    return features, signals


def _parse_with_tree_sitter(code: str, ts_parser: Any) -> ParseResult:
    tree = ts_parser.parse(code.encode("utf-8"))
    functions: list[ParsedFunction] = []

    for node in _iter_functions(tree.root_node):
        name = _function_name(node)
        features, signals = _extract_features(node, name)
        functions.append(
            ParsedFunction(
                name=name,
                start_line=node.start_point[0] + 1,
                end_line=node.end_point[0] + 1,
                features=features,
                signals=signals,
            )
        )

    functions.sort(key=lambda f: f.start_line)
    return ParseResult(functions=functions, parser="tree-sitter")


# --------------------------------------------------------------------------- #
# Фолбэк без tree-sitter
# --------------------------------------------------------------------------- #

_HEADER_RE = re.compile(
    r"^[ \t]*(?:[A-Za-z_~][\w:<>,\s\*&]*?)\b(?P<name>[A-Za-z_~][\w]*)\s*\((?P<args>[^;{}]*)\)"
    r"[ \t]*(?:const)?[ \t]*(?:noexcept)?[ \t]*(?:override)?[ \t]*\{",
    re.MULTILINE,
)
_NOT_FUNCTIONS = frozenset(
    {"if", "for", "while", "switch", "catch", "do", "else", "return", "sizeof", "throw"}
)


def _match_block_end(code: str, brace_index: int) -> int:
    """Индекс закрывающей скобки для блока, начинающегося в brace_index."""
    depth = 0
    for i in range(brace_index, len(code)):
        char = code[i]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return i
    return len(code) - 1


def _fallback_features(body: str, name: str, args: str) -> tuple[FunctionFeatures, dict[str, int]]:
    features = FunctionFeatures()
    signals = {
        "push_back_in_loop": 0,
        "io_in_loop": 0,
        "alloc_in_loop": 0,
        "size_call_in_loop_condition": 0,
        "string_concat_in_loop": 0,
    }

    features.loc = body.count("\n") + 1
    features.statements = body.count(";")
    features.loop_count = len(re.findall(r"\b(for|while)\s*\(", body)) + len(
        re.findall(r"\bdo\b\s*\{", body)
    )
    features.branch_count = len(re.findall(r"\b(if|switch|case)\b", body))
    calls = re.findall(r"\b([A-Za-z_]\w*)\s*\(", body)
    ignored = _NOT_FUNCTIONS
    call_names = [_short_call_name(c) for c in calls if c not in ignored]
    features.call_count = len(call_names)
    features.distinct_calls = len(set(call_names))
    features.allocations = len(re.findall(r"\bnew\b|\bmalloc\s*\(|\bcalloc\s*\(", body))
    features.io_calls = len(re.findall(r"\bcout\b|\bcerr\b|\bprintf\s*\(|\bfopen\s*\(", body))
    features.pointer_derefs = body.count("->")
    features.recursive_calls = len(re.findall(rf"\b{re.escape(name)}\s*\(", body))
    features.is_recursive = 1 if features.recursive_calls else 0
    features.has_reserve = 1 if "reserve(" in body else 0

    args_clean = args.strip()
    if args_clean and args_clean != "void":
        params = [p for p in args_clean.split(",") if p.strip()]
        features.params = len(params)
        features.by_value_heavy_params = sum(
            1
            for p in params
            if "&" not in p and "*" not in p and any(h in p for h in HEAVY_TYPE_HINTS)
        )

    # Глубина циклов по вложенности скобок: запоминаем depth на строке с циклом.
    depth = 0
    loop_depths: list[int] = []
    max_loop_depth = 0
    for line in body.splitlines():
        opened = line.count("{")
        closed = line.count("}")
        if re.search(r"\b(for|while)\s*\(|\bdo\b", line):
            loop_depths.append(depth)
            max_loop_depth = max(max_loop_depth, len(loop_depths))
        depth += opened - closed
        while loop_depths and depth <= loop_depths[-1]:
            loop_depths.pop()
        features.max_nesting = max(features.max_nesting, depth)
    features.max_loop_depth = max_loop_depth

    if features.loop_count:
        features.calls_in_loops = max(0, features.call_count // 2)
        signals["push_back_in_loop"] = len(
            re.findall(r"\b(push_back|emplace_back|append|insert)\s*\(", body)
        )
        signals["io_in_loop"] = features.io_calls if max_loop_depth else 0
        signals["size_call_in_loop_condition"] = len(
            re.findall(r"(for|while)\s*\([^)]*\.\s*(size|length)\s*\(", body)
        )

    return features, signals


def _parse_with_regex(code: str) -> ParseResult:
    functions: list[ParsedFunction] = []

    for match in _HEADER_RE.finditer(code):
        name = match.group("name")
        if name in _NOT_FUNCTIONS:
            continue

        brace_index = code.index("{", match.end() - 1)
        end_index = _match_block_end(code, brace_index)
        body = code[brace_index : end_index + 1]

        start_line = code.count("\n", 0, match.start()) + 1
        end_line = code.count("\n", 0, end_index) + 1

        features, signals = _fallback_features(body, name, match.group("args"))
        features.loc = end_line - start_line + 1

        functions.append(
            ParsedFunction(
                name=name,
                start_line=start_line,
                end_line=end_line,
                features=features,
                signals=signals,
            )
        )

    functions.sort(key=lambda f: f.start_line)
    return ParseResult(functions=functions, parser="regex-fallback")


def parse_code(code: str) -> ParseResult:
    """Разбирает исходник и возвращает функции с признаками."""
    ts_parser = _get_tree_sitter_parser()
    if ts_parser is not None:
        try:
            return _parse_with_tree_sitter(code, ts_parser)
        except Exception:
            # Грамматика может споткнуться на нестандартном коде — не роняем запрос.
            pass
    return _parse_with_regex(code)
