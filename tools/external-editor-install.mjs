import { execFile, spawn } from 'node:child_process'
import { constants, accessSync, statSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const windows = process.platform === 'win32'
const run = promisify(execFile)
const codeEditors = [
  ['code', 'VS Code', 'Code.exe', ['Microsoft VS Code']],
  ['code-insiders', 'VS Code Insiders', 'Code - Insiders.exe', ['Microsoft VS Code Insiders']],
  ['cursor', 'Cursor', 'Cursor.exe', ['Cursor', 'cursor']],
  ['trae', 'Trae', 'Trae.exe', ['Trae']],
  ['trae-cn', 'Trae CN', 'Trae CN.exe', ['Trae CN']],
  ['windsurf', 'Windsurf', 'Windsurf.exe', ['Windsurf']],
  ['codium', 'VSCodium', 'VSCodium.exe', ['VSCodium']],
]

function isFile(path) {
  return statSync(path, { throwIfNoEntry: false })?.isFile()
}

function isExecutable(path) {
  try { accessSync(path, constants.X_OK); return isFile(path) }
  catch { return false }
}

const pathFolders = () => (process.env.PATH || '').split(delimiter).map(path => path.replace(/^"|"$/g, '')).filter(isAbsolute)

async function registryInstallFolders() {
  const script = String.raw`
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $keys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
      'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
    $folders = Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue | Where-Object {
      $_.DisplayName -match '^(Microsoft Visual Studio Code|Cursor|Trae|Windsurf|VSCodium)\b'
    } | ForEach-Object { $_.InstallLocation }
    ConvertTo-Json -InputObject @($folders)
  `
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 8000 })
  return JSON.parse(stdout).filter(path => typeof path === 'string' && isAbsolute(path))
}

async function findCodeEditors() {
  const folders = pathFolders()
  const roots = new Set()
  if (windows) {
    for (const folder of folders) {
      let parent = folder
      for (let level = 0; level <= 3; level++) {
        roots.add(parent)
        parent = dirname(parent)
      }
    }
    for (const folder of await registryInstallFolders().catch(() => [])) roots.add(folder)
  }
  const defaultFolders = [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
  return codeEditors.flatMap(([id, name, binary, installNames]) => {
    if (!windows) {
      const exe = folders.map(folder => join(folder, id)).find(isExecutable)
      return exe ? [{ id, name, key: 'vscode', exe, args: [] }] : []
    }
    const defaults = defaultFolders.flatMap(folder => installNames.map(name => join(folder, name)))
    for (const root of [...roots, ...defaults]) {
      const exe = join(root, binary)
      const cli = join(root, 'resources', 'app', 'out', 'cli.js')
      if (isFile(exe) && isFile(cli)) return [{ id, name, key: 'vscode', exe, args: [cli] }]
    }
    return []
  })
}

async function findVisualStudio() {
  const installerRoot = process.env['ProgramFiles(x86)'] || process.env.ProgramFiles
  if (!windows || !installerRoot) return []
  const vswhere = join(installerRoot, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  if (!isFile(vswhere)) return []
  const { stdout } = await run(vswhere, ['-prerelease', '-format', 'json', '-utf8'], { windowsHide: true, timeout: 8000 })
  return JSON.parse(stdout).flatMap(instance => {
    const [major, minor] = instance.installationVersion.split('.').map(Number)
    const legacy = major === 16 || (major === 15 && minor >= 8)
    if (!legacy && !(major === 18 || (major === 17 && minor >= 14))) return []
    const exe = join(instance.installationPath, 'Common7', 'IDE', 'VSIXInstaller.exe')
    if (!isFile(exe)) return []
    const local = process.env.LOCALAPPDATA
    const extensionRoots = [
      local && join(local, 'Microsoft', 'VisualStudio', `${major}.0_${instance.instanceId}`, 'Extensions'),
      join(dirname(exe), 'Extensions'),
    ].filter(Boolean)
    return [{ id: `visualstudio-${instance.instanceId}`, name: instance.displayName, version: instance.installationVersion,
      key: legacy ? 'visualstudio-legacy' : 'visualstudio', exe, args: [`/instanceIds:${instance.instanceId}`], extensionRoots }]
  })
}

export async function findExternalEditors() {
  const [code, visualStudio] = await Promise.all([findCodeEditors(), findVisualStudio()])
  return [...code, ...visualStudio]
}

function runCodeEditor(editor, args, timeout) {
  const env = windows ? { ...process.env, ELECTRON_RUN_AS_NODE: '1', VSCODE_DEV: '' } : process.env
  return run(editor.exe, [...editor.args, ...args], { windowsHide: true, timeout, maxBuffer: 1024 * 1024, env })
}

async function codeEditorExtension(editor) {
  const { stdout } = await runCodeEditor(editor, ['--list-extensions', '--show-versions'], 8000)
  const versions = new Map()
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^(csay\.csay(?:-language)?)@(.+)$/i.exec(line.trim())
    if (match) versions.set(match[1].toLowerCase(), match[2])
  }
  const version = versions.get('csay.csay-language')
  if (version) return { state: 'installed', version }
  const legacy = versions.get('csay.csay')
  return legacy ? { state: 'legacy', version: legacy } : { state: 'missing' }
}

async function visualStudioExtension(editor) {
  const expected = editor.key === 'visualstudio-legacy' ? 'csay.visualstudio.legacy' : 'csay.visualstudio'
  for (const root of editor.extensionRoots) {
    let entries
    try { entries = await readdir(root, { recursive: true, withFileTypes: true }) }
    catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }
    const manifests = entries.filter(entry => entry.isFile() && entry.name.toLowerCase() === 'extension.vsixmanifest')
    const identities = await Promise.all(manifests.map(async entry => {
      let xml
      try { xml = await readFile(join(entry.parentPath, entry.name), 'utf8') }
      catch (error) {
        if (error.code === 'ENOENT') return undefined
        throw error
      }
      const identity = /<Identity\b[^>]*>/i.exec(xml)?.[0]
      const id = identity && /\bId\s*=\s*["']([^"']+)["']/i.exec(identity)?.[1]
      if (id?.toLowerCase() !== expected) return undefined
      return { state: 'installed', version: /\bVersion\s*=\s*["']([^"']+)["']/i.exec(identity)?.[1] }
    }))
    const installed = identities.find(Boolean)
    if (installed) return installed
  }
  return { state: 'missing' }
}

export async function readExternalEditorExtension(editor) {
  try {
    return await (editor.key === 'vscode' ? codeEditorExtension(editor) : visualStudioExtension(editor))
  } catch (error) {
    return { state: 'unknown', error: error.stderr?.trim() || error.message }
  }
}

export async function installExternalEditor(editor, vsix) {
  if (editor.key !== 'vscode') {
    // 安装器显示原生确认窗口，由用户完成安装。
    await new Promise((resolve, reject) => {
      const child = spawn(editor.exe, [...editor.args, vsix], { detached: true, stdio: 'ignore' })
      child.once('error', reject)
      child.once('spawn', () => { child.unref(); resolve() })
    })
    return { launched: true }
  }
  try {
    await runCodeEditor(editor, ['--install-extension', vsix], 90000)
    const extension = await codeEditorExtension(editor)
    if (extension.state !== 'installed') {
      throw new Error('扩展列表中找不到 Csay 语言支持。')
    }
    return { installed: true, extension }
  } catch (error) {
    throw new Error(error.stderr?.trim() || error.stdout?.trim() || error.message, { cause: error })
  }
}
