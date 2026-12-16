const { existsSync, readFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const vscode = require('vscode');
const { LanguageClient, TransportKind } = require('vscode-languageclient/node');

let client;

async function activate(context) {
  const data = process.env.LOCALAPPDATA || join(homedir(), '.local', 'share');
  const defaultRoot = join(data, 'Csay');
  let config;
  try { config = JSON.parse(readFileSync(join(defaultRoot, 'editor', 'external-editors.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') {
      vscode.window.showErrorMessage(`Csay 外部编辑器配置读取失败：${error.message}`);
      return;
    }
    config = {};
  }
  const root = config.root || defaultRoot;
  const bundled = join(root, 'node', 'node.exe');
  const command = config.node || (existsSync(bundled) ? bundled : 'node');
  const server = join(root, 'tools', '语言服务.mjs');
  if (!existsSync(server)) {
    vscode.window.showWarningMessage('找不到 Csay 语言服务。请在 Csay 设置 → 外部编辑器中登记安装位置。');
    return;
  }
  const watchers = ['**/*.csay', '**/Csay中文别名.json'].map(pattern => vscode.workspace.createFileSystemWatcher(pattern));
  context.subscriptions.push(...watchers);
  client = new LanguageClient('csay', 'Csay', { command, args: ['--experimental-strip-types', server], transport: TransportKind.stdio }, {
    documentSelector: [{ scheme: 'file', language: 'csay' }, { scheme: 'file', pattern: '**/*.csayproj' }],
    synchronize: { fileEvents: watchers },
  });
  await client.start();
}

function deactivate() { return client?.stop(); }

module.exports = { activate, deactivate };
