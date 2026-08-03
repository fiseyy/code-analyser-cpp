---
tags: [компоненты, frontend, vscode]
---

# 03 - Компоненты - Frontend (VS Code Extension)

Клиентская часть — само расширение VS Code на TypeScript. Отвечает за сбор кода, отправку на сервер и отрисовку подсказок в редакторе. Общая картина — в [[02 - Архитектура]].

## Текущие файлы

- `src/extension.ts` — точка входа: `activate` / `deactivate`, регистрация команд, диагностики, tree view.
- `src/cppServerClient.ts` — клиент к серверу: интерфейсы запроса/ответа, метод `analyze`, обработка ошибок.
- `package.json` — манифест расширения: команды, меню, настройки, вклад в UI.
- `tsconfig.json` — конфигурация TypeScript (`strict: true`).

## Ключевые механизмы VS Code API

### [[Diagnostics]]
Подчёркивание проблем прямо в коде (волнистая линия) + запись в панель Problems.
- Класс: `DiagnosticCollection`, `Diagnostic`.
- Уже частично реализовано в `extension.ts` (функция `applyFindings`).
- Используется для фичи «чистый код» → [[01 - Идеи и фичи]].

### [[CodeLens]]
Кликабельные подсказки-строки над кодом (например, над функцией).
- Провайдер: `CodeLensProvider`.
- Используется для «сложности алгоритма» и «оптимизации».
- Ещё не реализовано.

### [[Hover]]
Всплывающая подсказка при наведении курсора на код.
- Провайдер: `HoverProvider`.
- Используется для подробностей по сложности/замечанию.
- Ещё не реализовано.

### [[Code Action]]
Лампочка «quick fix» — применить предложенное улучшение одним кликом.
- Провайдер: `CodeActionProvider`.
- Используется для «сократить код» и «оптимальный вариант».
- Ещё не реализовано.

### [[Webview]]
HTML/CSS/JS панель внутри VS Code для визуализации.
- API: `WebviewPanel` / `WebviewView`.
- Используется для «визуализации работы кода» (Mermaid / D3.js).
- Ещё не реализовано.

### TreeView (боковая панель)
Панель расширения в activity bar.
- Провайдер: `TreeDataProvider`.
- Уже частично реализовано (`CodeLensViewProvider` в `extension.ts`).

## Что нужно изучить фронтендеру

TypeScript / JS:
- Типы, интерфейсы, generics, union-типы.
- `async/await`, `Promise`, `try/catch`.
- `fetch`, работа с JSON.
- Методы массивов: `map`, `filter`, `reduce`.
- Модули `import/export`.

VS Code Extension API:
- Жизненный цикл (`activate` / `deactivate`).
- Регистрация команд.
- `DiagnosticCollection`, `CodeLensProvider`, `HoverProvider`, `CodeActionProvider`.
- `Webview` (тут пригодятся HTML/CSS/JS).
- Событие `onDidChangeTextDocument` + debounce для анализа в реальном времени.

Полезные ссылки:
- Туториал «Your First Extension».
- Репозиторий `vscode-extension-samples`.

## Задачи фронтендера

Список задач и распределение ролей — в [[06 - Роли и задачи]] и [[07 - Roadmap]].
