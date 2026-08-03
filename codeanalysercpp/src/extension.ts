import * as vscode from 'vscode';
import { CppServerClient, CppFinding } from './cppServerClient';

let diagnostics: vscode.DiagnosticCollection;
let client: CppServerClient;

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

    const provider = new CodeLensViewProvider();
    vscode.window.registerTreeDataProvider(
        'codeanalysercpp.dashboard',
        provider
    );
}

function getServerUrl(): string {
    const config = vscode.workspace.getConfiguration('codeanalysercpp');
    return config.get<string>('serverUrl', 'http://localhost:5252');
}

async function analyzeActiveFile(): Promise<void> {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
        vscode.window.showWarningMessage('No active editor to analyze.');
        return;
    }

    const document = editor.document;

    const request = {
        filePath: document.uri.fsPath,
        languageId: document.languageId,
        code: document.getText()
    };

    diagnostics.set(document.uri, []);

    await vscode.window.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: 'CodeAnalyserCPP: analyzing...',
            cancellable: false
        },
        async () => {
            try {
                const response = await client.analyze(request);
                applyFindings(document, response.findings);

                if (response.findings.length === 0) {
                    vscode.window.showInformationMessage(
                        'CodeAnalyserCPP: no issues found.'
                    );
                } else {
                    vscode.window.showInformationMessage(
                        `CodeAnalyserCPP: found ${response.findings.length} issue(s).`
                    );
                }
            } catch (error) {
                const message = error instanceof Error
                    ? error.message
                    : String(error);

                vscode.window.showErrorMessage(
                    `CodeAnalyserCPP: analysis failed — ${message}`
                );
            }
        }
    );
}

function applyFindings(
    document: vscode.TextDocument,
    findings: CppFinding[]
): void {
    const diagnosticEntries: vscode.Diagnostic[] = [];

    for (const finding of findings) {
        // Валидация: line должен быть конечным числом (1-based)
        if (!Number.isFinite(finding.line)) {
            continue;
        }

        const severity: vscode.DiagnosticSeverity = 
            finding.severity === 'error'
                ? vscode.DiagnosticSeverity.Error
                : finding.severity === 'warning'
                    ? vscode.DiagnosticSeverity.Warning
                    : vscode.DiagnosticSeverity.Information;

        // Строка 1-based из сервера -> позиция 0-based в VS Code
        const lineIndex = Math.max(0, Math.floor(finding.line) - 1);
        const line = document.lineAt(Math.min(lineIndex, document.lineCount - 1));

        const range = new vscode.Range(
            line.range.start,
            line.range.end
        );

        const diagnostic = new vscode.Diagnostic(
            range,
            finding.message,
            severity
        );
        diagnostic.source = 'CodeAnalyserCPP';

        diagnosticEntries.push(diagnostic);
    }

    diagnostics.set(document.uri, diagnosticEntries);
}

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
    if (diagnostics) {
        diagnostics.dispose();
    }
}