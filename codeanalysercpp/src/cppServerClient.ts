import * as vscode from 'vscode';

/**
 * Контракт обмена с локальным сервером анализа.
 * Формат синхронизирован с server/app/schemas.py (метод to_dict).
 *
 * Пример ответа сервера:
 * {
 *   "findings": [
 *       { "severity": "warning", "line": 10, "message": "...", "rule": "...", "function": "..." }
 *   ],
 *   "functions": [
 *       {
 *           "name": "foo", "startLine": 3, "endLine": 20,
 *           "complexityClass": "O(n^2)", "costScore": 42.0, "hotspot": true,
 *           "features": { "loc": 18, ... }
 *       }
 *   ],
 *   "summary": {
 *       "functionCount": 1, "findingCount": 1, "hotspots": ["foo"], "parser": "regex"
 *   }
 * }
 */
export interface CppFinding {
    severity: 'error' | 'warning' | 'info';
    line: number;
    message: string;
    /** Идентификатор эвристики, сработавшей на функции. Может отсутствовать. */
    rule?: string;
    /** Имя функции, к которой относится замечание. Может отсутствовать. */
    function?: string;
}

/** Числовые признаки функции, посчитанные парсером сервера. */
export interface CppFunctionFeatures {
    [name: string]: number;
}

/** Отчёт по одной функции: оценка сложности и стоимости. */
export interface CppFunctionReport {
    name: string;
    startLine: number;
    endLine: number;
    complexityClass: string;
    costScore: number;
    hotspot: boolean;
    features: CppFunctionFeatures;
}

/** Сводка по файлу. */
export interface CppAnalysisSummary {
    functionCount: number;
    findingCount: number;
    hotspots: string[];
    parser: string;
}

export interface CppAnalysisResponse {
    findings: CppFinding[];
    functions: CppFunctionReport[];
    summary: CppAnalysisSummary;
}

export interface CppAnalyzeRequest {
    filePath: string;
    languageId: string;
    code: string;
}

export interface CppHealthResponse {
    status: string;
    predictor: string;
}

/**
 * Клиент для взаимодействия с локальным сервером анализа.
 */
export class CppServerClient {

    private readonly baseUrl: string;

    constructor(serverUrl: string) {
        // Нормализуем: убираем хвостовой слэш один раз в конструкторе.
        this.baseUrl = vscode.Uri.parse(serverUrl).toString().replace(/\/+$/, '');
    }

    /**
     * Отправляет содержимое файла на сервер и возвращает результат анализа.
     * @throws Error если сервер недоступен или вернул ошибку.
     */
    public async analyze(request: CppAnalyzeRequest): Promise<CppAnalysisResponse> {
        const response = await fetch(`${this.baseUrl}/analyze`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(request)
        });

        if (!response.ok) {
            const text = await response.text();
            throw new Error(`Server responded with ${response.status}: ${text}`);
        }

        const data = (await response.json()) as Partial<CppAnalysisResponse>;

        if (!data || !Array.isArray(data.findings)) {
            throw new Error('Invalid response format from server: missing "findings" array');
        }

        // Сервер может не прислать functions/summary (неподдерживаемый язык) —
        // подставляем безопасные значения по умолчанию, чтобы UI не падал.
        return {
            findings: data.findings,
            functions: Array.isArray(data.functions) ? data.functions : [],
            summary: data.summary ?? {
                functionCount: 0,
                findingCount: data.findings.length,
                hotspots: [],
                parser: 'unknown'
            }
        };
    }

    /**
     * Проверяет доступность сервера и возвращает имя активного предиктора.
     * @throws Error если сервер недоступен.
     */
    public async health(): Promise<CppHealthResponse> {
        const response = await fetch(`${this.baseUrl}/health`, { method: 'GET' });

        if (!response.ok) {
            throw new Error(`Health check failed with ${response.status}`);
        }

        return (await response.json()) as CppHealthResponse;
    }
}
