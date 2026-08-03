import * as vscode from 'vscode';


export function activate(
    context: vscode.ExtensionContext
) {

    const provider =
        new CodeLensViewProvider();


    vscode.window.registerTreeDataProvider(
        'codeanalysercpp.dashboard',
        provider
    );

}


class CodeLensViewProvider 
implements vscode.TreeDataProvider<vscode.TreeItem> {


    getTreeItem(
        element: vscode.TreeItem
    ) {
        return element;
    }


    getChildren() {

        return [
            new vscode.TreeItem(
                "🚀 Project analysis"
            ),

            new vscode.TreeItem(
                "⚡ Performance"
            ),

            new vscode.TreeItem(
                "🧠 AI Suggestions"
            )
        ];
    }

}