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
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const cppServerClient_1 = require("./cppServerClient");
let diagnostics;
let client;
let complexityLens;
// Последний результат анализа по каждому файлу — источник данных для CodeLens/Hover.
const lastResults = new Map();
function activate(context) {
    diagnostics = vscode.languages.createDiagnosticCollection('codeanalysercpp');
    context.subscriptions.push(diagnostics);
    client = new cppServerClient_1.CppServerClient(getServerUrl());
    context.subscriptions.push(vscode.commands.registerCommand('codeanalysercpp.analyzeFile', () => analyzeActiveFile()));
    // Пункт в контекстном меню редактора
    context.subscriptions.push(vscode.commands.registerCommand('codeanalysercpp.analyzeFile.quickFix', () => analyzeActiveFile()));
    vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('codeanalysercpp.serverUrl')) {
            client = new cppServerClient_1.CppServerClient(getServerUrl());
        }
    });
    // CodeLens со сложностью над каждой функцией.
    complexityLens = new ComplexityCodeLensProvider();
    context.subscriptions.push(vscode.languages.registerCodeLensProvider([
        { language: 'cpp' },
        { language: 'c' },
        { language: 'cuda-cpp' }
    ], complexityLens));
    // Автоанализ по мере набора текста (с debounce), чтобы подсказывать в реальном времени.
    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
        if (isAnalyzable(e.document)) {
            scheduleAnalysis(e.document);
        }
    }));
    // Чистим кеш, когда документ закрывается.
    context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((doc) => {
        lastResults.delete(doc.uri.toString());
    }));
    const provider = new CodeLensViewProvider();
    vscode.window.registerTreeDataProvider('codeanalysercpp.dashboard', provider);
    // Если активный файл поддерживается — проанализируем сразу при старте.
    const active = vscode.window.activeTextEditor;
    if (active && isAnalyzable(active.document)) {
        void analyzeDocument(active.document, false);
    }
}
function getServerUrl() {
    const config = vscode.workspace.getConfiguration('codeanalysercpp');
    return config.get('serverUrl', 'http://localhost:5252');
}
const SUPPORTED_LANGUAGES = new Set(['cpp', 'c', 'cuda-cpp']);
function isAnalyzable(document) {
    return SUPPORTED_LANGUAGES.has(document.languageId);
}
// --- Debounce автоанализа -------------------------------------------------
const debounceTimers = new Map();
const DEBOUNCE_MS = 700;
function scheduleAnalysis(document) {
    const key = document.uri.toString();
    const existing = debounceTimers.get(key);
    if (existing) {
        clearTimeout(existing);
    }
    const timer = setTimeout(() => {
        debounceTimers.delete(key);
        void analyzeDocument(document, false);
    }, DEBOUNCE_MS);
    debounceTimers.set(key, timer);
}
// --- Анализ ---------------------------------------------------------------
async function analyzeActiveFile() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor to analyze.');
        return;
    }
    await analyzeDocument(editor.document, true);
}
/**
 * Отправляет документ на сервер и раскладывает результат по UI.
 * @param notify показывать ли всплывающие уведомления (для ручного запуска).
 */
async function analyzeDocument(document, notify) {
    const request = {
        filePath: document.uri.fsPath,
        languageId: document.languageId,
        code: document.getText()
    };
    const run = async () => {
        try {
            const response = await client.analyze(request);
            lastResults.set(document.uri.toString(), response);
            applyFindings(document, response.findings);
            complexityLens.refresh();
            if (notify) {
                if (response.findings.length === 0) {
                    vscode.window.showInformationMessage(`CodeAnalyserCPP: no issues found in ${response.summary.functionCount} function(s).`);
                }
                else {
                    vscode.window.showInformationMessage(`CodeAnalyserCPP: found ${response.findings.length} issue(s) across ${response.summary.functionCount} function(s).`);
                }
            }
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // При автоанализе не спамим ошибками — просто пишем в консоль.
            if (notify) {
                vscode.window.showErrorMessage(`CodeAnalyserCPP: analysis failed — ${message}`);
            }
            else {
                console.warn(`CodeAnalyserCPP auto-analysis failed: ${message}`);
            }
        }
    };
    if (notify) {
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'CodeAnalyserCPP: analyzing...',
            cancellable: false
        }, run);
    }
    else {
        await run();
    }
}
function applyFindings(document, findings) {
    const diagnosticEntries = [];
    for (const finding of findings) {
        const severity = finding.severity === 'error'
            ? vscode.DiagnosticSeverity.Error
            : finding.severity === 'warning'
                ? vscode.DiagnosticSeverity.Warning
                : vscode.DiagnosticSeverity.Information;
        // Строка 1-based из сервера -> позиция 0-based в VS Code
        const lineIndex = Math.max(0, finding.line - 1);
        const line = document.lineAt(Math.min(lineIndex, document.lineCount - 1));
        const range = new vscode.Range(line.range.start, line.range.end);
        const message = finding.function
            ? `${finding.message} (в функции ${finding.function})`
            : finding.message;
        const diagnostic = new vscode.Diagnostic(range, message, severity);
        diagnostic.source = 'CodeAnalyserCPP';
        if (finding.rule) {
            diagnostic.code = finding.rule;
        }
        diagnosticEntries.push(diagnostic);
    }
    diagnostics.set(document.uri, diagnosticEntries);
}
// --- CodeLens со сложностью ----------------------------------------------
class ComplexityCodeLensProvider {
    _onDidChangeCodeLenses = new vscode.EventEmitter();
    onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;
    refresh() {
        this._onDidChangeCodeLenses.fire();
    }
    provideCodeLenses(document) {
        const result = lastResults.get(document.uri.toString());
        if (!result) {
            return [];
        }
        const lenses = [];
        for (const fn of result.functions) {
            const lineIndex = Math.max(0, Math.min(fn.startLine - 1, document.lineCount - 1));
            const range = document.lineAt(lineIndex).range;
            lenses.push(new vscode.CodeLens(range, {
                title: formatComplexityTitle(fn),
                command: ''
            }));
        }
        return lenses;
    }
}
function formatComplexityTitle(fn) {
    const flame = fn.hotspot ? '🔥 ' : '';
    return `${flame}${fn.complexityClass} · cost ${fn.costScore}`;
}
// --- Боковая панель -------------------------------------------------------
class CodeLensViewProvider {
    _onDidChangeTreeData = new vscode.EventEmitter();
    onDidChangeTreeData = this._onDidChangeTreeData.event;
    refresh() {
        this._onDidChangeTreeData.fire();
    }
    getTreeItem(element) {
        return element;
    }
    getChildren(element) {
        if (!element) {
            return [
                createActionItem("🚀 Project analysis", "projectAnalysis", "codeanalysercpp.analyzeFile"),
                createInfoItem("⚡ Performance", "performance"),
                createInfoItem("🧠 AI Suggestions", "aiSuggestions")
            ];
        }
        return [];
    }
}
function createActionItem(label, contextValue, command) {
    const item = new vscode.TreeItem(label);
    item.contextValue = contextValue;
    item.command = {
        command,
        title: label,
        arguments: []
    };
    return item;
}
function createInfoItem(label, contextValue) {
    const item = new vscode.TreeItem(label);
    item.contextValue = contextValue;
    return item;
}
function deactivate() {
    for (const timer of debounceTimers.values()) {
        clearTimeout(timer);
    }
    debounceTimers.clear();
    lastResults.clear();
    if (diagnostics) {
        diagnostics.dispose();
    }
}
//# sourceMappingURL=extension.js.map