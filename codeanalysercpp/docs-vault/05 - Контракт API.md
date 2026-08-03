---
tags: [api, контракт]
---

# 05 - Контракт API

Формат обмена данными между клиентом ([[03 - Компоненты - Frontend (VS Code Extension)]]) и сервером ([[04 - Компоненты - Backend]]). Это граница ответственности между фронтом и бэком — менять только по договорённости обеих сторон.

## Эндпоинт

```
POST /analyze
Content-Type: application/json
```

## Запрос (клиент → сервер)

Сейчас в `cppServerClient.ts` определён такой формат:

```json
{
  "filePath": "c:/project/src/main.ts",
  "languageId": "typescript",
  "code": "const x = 1;\n..."
}
```

| Поле         | Тип    | Описание                                  |
| ------------ | ------ | ----------------------------------------- |
| `filePath`   | string | Путь к анализируемому файлу               |
| `languageId` | string | Язык (например `typescript`, `python`)    |
| `code`       | string | Полный текст файла или выделенный фрагмент |

## Ответ (сервер → клиент)

Текущий формат (минимальный):

```json
{
  "findings": [
    {
      "severity": "warning",
      "line": 10,
      "message": "Вложенный цикл даёт O(n²), можно использовать хеш-таблицу."
    }
  ]
}
```

| Поле                | Тип    | Описание                            |
| ------------------- | ------ | ----------------------------------- |
| `findings`          | array  | Список замечаний                    |
| `findings[].severity` | string | `error` \| `warning` \| `info`    |
| `findings[].line`   | number | Номер строки (1-based)              |
| `findings[].message`| string | Текст замечания                     |

## Предлагаемое расширение контракта

Текущая модель не покрывает все фичи из [[01 - Идеи и фичи]]. Предлагается расширить `finding`:

```json
{
  "findings": [
    {
      "id": "uuid",
      "type": "complexity | optimization | shorten | clean-code | explain",
      "severity": "info",
      "range": { "startLine": 10, "startChar": 0, "endLine": 14, "endChar": 3 },
      "message": "Короткое описание для Hover/Diagnostic",
      "details": "Подробное объяснение (Markdown)",
      "complexity": { "time": "O(n^2)", "space": "O(1)" },
      "suggestedCode": "arr.reduce((a, b) => a + b, 0)",
      "visualization": {
        "format": "mermaid",
        "content": "graph TD; A-->B;"
      }
    }
  ]
}
```

| Поле            | Для какой фичи                                    |
| --------------- | ------------------------------------------------- |
| `type`          | разделение подсказок по типам                     |
| `range`         | точное выделение фрагмента (не только строка)     |
| `complexity`    | фича «сложность алгоритма» → [[CodeLens]], [[Hover]] |
| `suggestedCode` | фичи «оптимизация» и «сокращение» → [[Code Action]] |
| `visualization` | фича «визуализация» → [[Webview]]                 |
| `details`       | подробности для [[Hover]]                         |

## Ошибки

Сервер возвращает не-2xx статус + тело с описанием. Клиент уже обрабатывает это в `analyze` (бросает `Error` с текстом).

```json
{ "error": "Model returned invalid JSON" }
```

## Договорённости

- Версионировать контракт при изменениях (например, поле `version`).
- Клиент должен переживать неизвестные поля (не падать).
- Все новые поля — опциональные, чтобы не ломать существующее.
