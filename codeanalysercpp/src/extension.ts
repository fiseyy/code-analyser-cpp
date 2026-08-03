import * as vscode from 'vscode';
import {
    CppServerClient,
    CppFinding,
    CppFunctionReport,
    CppAnalysisResponse
} from './cppServerClient';

let diagnostics: vscode.DiagnosticCollection;
let client: CppServerClient;
let complexityLens: ComplexityCodeLensProvider;

// Последний результат анализа по каждому файлу — источник данных для CodeLens/Hover.
const lastResults = new Map<string, CppAnalysisResponse>();

export function activate(context: vscode.ExtensionContext) {

    diagnostics = vscode.languages.createDiagnosticCollection('codeanalysercpp');
    context.subscriptions.push(diagnostics);

    client = new CppServerClient(getServerUrl());

    context.subscriptions.push(
        vscode.commands.registerCommand(
            'codeanalysercpp.analyzeFile',
            () => analyzeActiveFile()
        )
    );

    // Пункт в контекстном меню редактора
    context.subscriptions.push(
        vscode.commands.registerCommand(
            'codeanalysercpp.analyzeFile.quickFix',
            () => analyzeActiveFile()
        )
    );

    vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('codeanalysercpp.serverUrl')) {
            client = new CppServerClient(getServerUrl());
        }
    });

    // CodeLens со сложностью над каждой функцией.
    complexityLens = new ComplexityCodeLensProvider();
    context.subscriptions.push(
        vscode.languages.registerCodeLensProvider(
            [
                { language: 'cpp' },
                { language: 'c' },
                { language: 'cuda-cpp' }
            ],
            complexityLens
        )
    );

    // Автоанализ по мере набора текста (с debounce), чтобы подсказывать в реальном времени.
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument((e) => {
            if (isAnalyzable(e.document)) {
                scheduleAnalysis(e.document);
            }
        })
    );

    // Чистим кеш, когда документ закрывается.
    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument((doc) => {
            lastResults.delete(doc.uri.toString());
        })
    );

    const provider = new CodeLensViewProvider();
    vscode.window.registerTreeDataProvider(
        'codeanalysercpp.dashboard',
        provider
    );

    // Если активный файл поддерживается — проанализируем сразу при старте.
    const active = vscode.window.activeTextEditor;
    if (active && isAnalyzable(active.document)) {
        void analyzeDocument(active.document, false);
    }
}

function getServerUrl(): string {
    const config = vscode.workspace.getConfiguration('codeanalysercpp');
    return config.get<string>('serverUrl', 'http://localhost:5252');
}

const SUPPORTED_LANGUAGES = new Set(['cpp', 'c', 'cuda-cpp']);

function isAnalyzable(document: vscode.TextDocument): boolean {
    return SUPPORTED_LANGUAGES.has(document.languageId);
}

// --- Debounce автоанализа -------------------------------------------------

const debounceTimers = new Map<string, NodeJS.Timeout>();
const DEBOUNCE_MS = 700;

function scheduleAnalysis(document: vscode.TextDocument): void {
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

async function analyzeActiveFile(): Promise<void> {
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
async function analyzeDocument(
    document: vscode.TextDocument,
    notify: boolean
): Promise<void> {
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
                    vscode.window.showInformationMessage(
                        `CodeAnalyserCPP: no issues found in ${response.summary.functionCount} function(s).`
                    );
                } else {
                    vscode.window.showInformationMessage(
                        `CodeAnalyserCPP: found ${response.findings.length} issue(s) across ${response.summary.functionCount} function(s).`
                    );
                }
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);

            // При автоанализе не спамим ошибками — просто пишем в консоль.
            if (notify) {
                vscode.window.showErrorMessage(
                    `CodeAnalyserCPP: analysis failed — ${message}`
                );
            } else {
                console.warn(`CodeAnalyserCPP auto-analysis failed: ${message}`);
            }
        }
    };

    if (notify) {
        await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: 'CodeAnalyserCPP: analyzing...',
                cancellable: false
            },
            run
        );
    } else {
        await run();
    }
}

function applyFindings(
    document: vscode.TextDocument,
    findings: CppFinding[]
): void {
    const diagnosticEntries: vscode.Diagnostic[] = [];

    for (const finding of findings) {
        const severity: vscode.DiagnosticSeverity =
            finding.severity === 'error'
                ? vscode.DiagnosticSeverity.Error
                : finding.severity === 'warning'
                    ? vscode.DiagnosticSeverity.Warning
                    : vscode.DiagnosticSeverity.Information;

        // Строка 1-based из сервера -> позиция 0-based в VS Code
        const lineIndex = Math.max(0, finding.line - 1);
        const line = document.lineAt(Math.min(lineIndex, document.lineCount - 1));

        const range = new vscode.Range(
            line.range.start,
            line.range.end
        );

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

class ComplexityCodeLensProvider implements vscode.CodeLensProvider {

    private readonly _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
    readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

    refresh(): void {
        this._onDidChangeCodeLenses.fire();
    }

    provideCodeLenses(
        document: vscode.TextDocument
    ): vscode.CodeLens[] {
        const result = lastResults.get(document.uri.toString());
        if (!result) {
            return [];
        }

        const lenses: vscode.CodeLens[] = [];

        for (const fn of result.functions) {
            const lineIndex = Math.max(
                0,
                Math.min(fn.startLine - 1, document.lineCount - 1)
            );
            const range = document.lineAt(lineIndex).range;

            lenses.push(
                new vscode.CodeLens(range, {
                    title: formatComplexityTitle(fn),
                    command: ''
                })
            );
        }

        return lenses;
    }
}

function formatComplexityTitle(fn: CppFunctionReport): string {
    const flame = fn.hotspot ? '🔥 ' : '';
    return `${flame}${fn.complexityClass} · cost ${fn.costScore}`;
}

// --- Боковая панель -------------------------------------------------------

class CodeLensViewProvider
    implements vscode.TreeDataProvider<vscode.TreeItem> {

    private readonly _onDidChangeTreeData =
        new vscode.EventEmitter<vscode.TreeItem | undefined | void>();

    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(
        element: vscode.TreeItem
    ) {
        return element;
    }

    getChildren(element?: vscode.TreeItem): vscode.TreeItem[] {

        if (!element) {
            return [
                createActionItem(
                    "🚀 Project analysis",
                    "projectAnalysis",
                    "codeanalysercpp.analyzeFile"
                ),
                createInfoItem(
                    "⚡ Performance",
                    "performance"
                ),
                createInfoItem(
                    "🧠 AI Suggestions",
                    "aiSuggestions"
                )
            ];
        }

        return [];
    }
}

function createActionItem(
    label: string,
    contextValue: string,
    command: string
): vscode.TreeItem {
    const item = new vscode.TreeItem(label);
    item.contextValue = contextValue;
    item.command = {
        command,
        title: label,
        arguments: []
    };
    return item;
}

function createInfoItem(
    label: string,
    contextValue: string
): vscode.TreeItem {
    const item = new vscode.TreeItem(label);
    item.contextValue = contextValue;
    return item;
}

export function deactivate(): void {
    for (const timer of debounceTimers.values()) {
        clearTimeout(timer);
    }
    debounceTimers.clear();
    lastResults.clear();

    if (diagnostics) {
        diagnostics.dispose();
    }
}
