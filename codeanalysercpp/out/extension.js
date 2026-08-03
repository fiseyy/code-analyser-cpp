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
    const provider = new CodeLensViewProvider();
    vscode.window.registerTreeDataProvider('codeanalysercpp.dashboard', provider);
}
function getServerUrl() {
    const config = vscode.workspace.getConfiguration('codeanalysercpp');
    return config.get('serverUrl', 'http://localhost:5252');
}
async function analyzeActiveFile() {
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
    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'CodeAnalyserCPP: analyzing...',
        cancellable: false
    }, async () => {
        try {
            const response = await client.analyze(request);
            applyFindings(document, response.findings);
            if (response.findings.length === 0) {
                vscode.window.showInformationMessage('CodeAnalyserCPP: no issues found.');
            }
            else {
                vscode.window.showInformationMessage(`CodeAnalyserCPP: found ${response.findings.length} issue(s).`);
            }
        }
        catch (error) {
            const message = error instanceof Error
                ? error.message
                : String(error);
            vscode.window.showErrorMessage(`CodeAnalyserCPP: analysis failed — ${message}`);
        }
    });
}
function applyFindings(document, findings) {
    const diagnosticEntries = [];
    for (const finding of findings) {
        // Валидация: line должен быть конечным числом (1-based)
        if (!Number.isFinite(finding.line)) {
            continue;
        }
        const severity = finding.severity === 'error'
            ? vscode.DiagnosticSeverity.Error
            : finding.severity === 'warning'
                ? vscode.DiagnosticSeverity.Warning
                : vscode.DiagnosticSeverity.Information;
        // Строка 1-based из сервера -> позиция 0-based в VS Code
        const lineIndex = Math.max(0, Math.floor(finding.line) - 1);
        const line = document.lineAt(Math.min(lineIndex, document.lineCount - 1));
        const range = new vscode.Range(line.range.start, line.range.end);
        const diagnostic = new vscode.Diagnostic(range, finding.message, severity);
        diagnostic.source = 'CodeAnalyserCPP';
        diagnosticEntries.push(diagnostic);
    }
    diagnostics.set(document.uri, diagnosticEntries);
}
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
    if (diagnostics) {
        diagnostics.dispose();
    }
}
//# sourceMappingURL=extension.js.map