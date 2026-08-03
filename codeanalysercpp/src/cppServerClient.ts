import * as vscode from 'vscode';

/**
 * Результат анализа, возвращаемый C++ сервером.
 * Формат ответа сервера ожидается следующим:
 *
 * {
 *   "findings": [
 *       {
 *           "severity": "error" | "warning" | "info",
 *           "line": 10,
 *           "message": "Описание проблемы"
 *       }
 *   ]
 * }
 */
export interface CppFinding {
    severity: 'error' | 'warning' | 'info';
    line: number;
    message: string;
}

export interface CppAnalysisResponse {
    findings: CppFinding[];
}

export interface CppAnalyzeRequest {
    filePath: string;
    languageId: string;
    code: string;
}

/**
 * Клиент для взаимодействия с локальным C++ сервером анализа.
 */
export class CppServerClient {

    private readonly uri: vscode.Uri;

    constructor(serverUrl: string) {
        this.uri = vscode.Uri.parse(serverUrl);
    }

    /**
     * Отправляет содержимое файла на сервер и возвращает замечания.
     * @throws Error если сервер недоступен или вернул ошибку.
     */
    public async analyze(request: CppAnalyzeRequest): Promise<CppAnalysisResponse> {
        const url = `${this.uri.toString().replace(/\/$/, '')}/analyze`;

        const response = await fetch(url, {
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

        const data = (await response.json()) as CppAnalysisResponse;

        if (!data || !Array.isArray(data.findings)) {
            throw new Error('Invalid response format from server: missing "findings" array');
        }

        return data;
    }
}