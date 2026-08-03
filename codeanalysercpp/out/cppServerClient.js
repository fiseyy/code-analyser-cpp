"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.CppServerClient = void 0;
const vscode = __importStar(require("vscode"));
/**
 * Клиент для взаимодействия с локальным сервером анализа.
 */
class CppServerClient {
    baseUrl;
    constructor(serverUrl) {
        // Нормализуем: убираем хвостовой слэш один раз в конструкторе.
        this.baseUrl = vscode.Uri.parse(serverUrl).toString().replace(/\/+$/, '');
    }
    /**
     * Отправляет содержимое файла на сервер и возвращает результат анализа.
     * @throws Error если сервер недоступен или вернул ошибку.
     */
    async analyze(request) {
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
        const data = (await response.json());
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
    async health() {
        const response = await fetch(`${this.baseUrl}/health`, { method: 'GET' });
        if (!response.ok) {
            throw new Error(`Health check failed with ${response.status}`);
        }
        return (await response.json());
    }
}
exports.CppServerClient = CppServerClient;
//# sourceMappingURL=cppServerClient.js.map