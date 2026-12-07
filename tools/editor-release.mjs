import { execFile } from 'node:child_process'
import { createWriteStream, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const repository = 'sorawithcat/Csay'
const releaseRoot = 'https://github.com/' + repository + '/releases'
const releaseApi = 'https://api.github.com/repos/' + repository + '/releases/latest'
const versionPattern = /^\d+\.\d+\.\d+$/
const runFile = promisify(execFile)
let activeInstall

export function supportsEditorRelease(root) {
  return process.platform === 'win32' && existsSync(join(root, 'bin', 'csay.cmd'))
}

function newerVersion(candidate, installed) {
  const baseline = installed.split('.').map(Number)
  const parts = candidate.split('.').map(Number)
  const position = parts.findIndex((part, index) => part !== baseline[index])
  return position >= 0 && parts[position] > baseline[position]
}

export async function checkEditorRelease(root, version) {
  if (!supportsEditorRelease(root)) return { supported: false, version }
  const response = await fetch(releaseApi, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Csay-Editor' },
    signal: AbortSignal.timeout(15_000),
  })
  if (response.status === 404) return { supported: true, version, latest: null }
  if (!response.ok) throw new Error('GitHub Releases 返回 HTTP ' + response.status)
  const release = await response.json()
  const candidate = /^Csay-(\d+\.\d+\.\d+)-win64$/.exec(release.tag_name)?.[1]
  if (!candidate || release.draft || release.prerelease) throw new Error('最新 Release 的版本格式有误。')
  const assetName = 'Csay-' + candidate + '-win64.zip'
  const assetUrl = releaseRoot + '/download/' + release.tag_name + '/' + assetName
  const asset = release.assets.find((item) => item.name === assetName && item.state === 'uploaded' && item.browser_download_url === assetUrl)
  if (!asset || !Number.isSafeInteger(asset.size) || asset.size < 1) throw new Error('最新 Release 缺少 Windows 安装包。')
  const latest = newerVersion(candidate, version) ? {
    version: candidate, notes: releaseRoot + '/tag/' + release.tag_name, assetUrl, size: asset.size,
  } : null
  return { supported: true, version, latest }
}

function lockPath(root) {
  return join(root, '.csay-updating')
}

export function editorReleaseInstalling(root) {
  const marker = lockPath(root)
  let owner
  try {
    owner = Number(readFileSync(marker, 'utf8'))
    if (!Number.isSafeInteger(owner) || owner < 1) return Date.now() - statSync(marker).mtimeMs < 30_000
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  try { process.kill(owner, 0); return true } catch (error) {
    if (error.code === 'ESRCH') return false
    if (error.code === 'EPERM') return true
    throw error
  }
}

function lockInstallation(root) {
  const marker = lockPath(root)
  if (existsSync(marker) && !editorReleaseInstalling(root)) rmSync(marker, { force: true })
  writeFileSync(marker, String(process.pid), { flag: 'wx' })
}

async function installRelease(root, expectedVersion, backup) {
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const { latest } = await checkEditorRelease(root, version)
  if (!latest || latest.version !== expectedVersion) throw new Error('可安装的版本已变化，请重新检查更新。')
  const staging = await mkdtemp(join(tmpdir(), 'Csay-update-'))
  let locked = false
  try {
    const zip = join(staging, 'package.zip')
    const extracted = join(staging, 'package')
    const response = await fetch(latest.assetUrl, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok || !response.body) throw new Error('下载安装包失败，HTTP ' + response.status)
    await pipeline(response.body, createWriteStream(zip))
    if ((await stat(zip)).size !== latest.size) throw new Error('安装包下载不完整。')

    const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const expand = 'Expand-Archive -LiteralPath $env:CSAY_RELEASE_ZIP -DestinationPath $env:CSAY_RELEASE_STAGE -ErrorAction Stop'
    await runFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', expand], {
      windowsHide: true, env: { ...process.env, CSAY_RELEASE_ZIP: zip, CSAY_RELEASE_STAGE: extracted },
    })
    const pkg = JSON.parse(await readFile(join(extracted, 'package.json'), 'utf8'))
    if (pkg.name !== 'csay' || pkg.version !== latest.version) throw new Error('安装包内的程序版本与 Release 不一致。')

    lockInstallation(root)
    locked = true
    const installed = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
    if (!newerVersion(pkg.version, installed)) throw new Error('当前安装已经是同版本或更高版本。')
    const install = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'Stop'
& $env:CSAY_RELEASE_INSTALLER -Prefix $env:CSAY_RELEASE_TARGET -KeepIntegration -BackupExisting:($env:CSAY_RELEASE_BACKUP -eq '1')`
    try {
      await runFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-Command', install], {
        cwd: staging, windowsHide: true, encoding: 'utf8',
        env: { ...process.env, CSAY_RELEASE_INSTALLER: join(extracted, 'install.ps1'),
          CSAY_RELEASE_TARGET: root, CSAY_RELEASE_BACKUP: backup ? '1' : '0' },
      })
    } catch (error) {
      throw new Error('覆盖安装失败。' + (error.stderr?.trim() || error.message))
    }
    const updated = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
    if (updated !== pkg.version) throw new Error('覆盖安装后未检测到目标版本。')
    return { version: updated }
  } finally {
    if (locked) rmSync(lockPath(root), { force: true })
    await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch((error) => {
      console.error('清理 Csay 更新临时目录失败：' + error.message)
    })
  }
}

export function installEditorRelease(root, version, backup) {
  if (!supportsEditorRelease(root) || typeof version !== 'string' || !versionPattern.test(version)) {
    throw new Error('当前安装无法执行在线更新。')
  }
  if (activeInstall) throw new Error('已有在线更新正在进行。')
  activeInstall = installRelease(root, version, backup).finally(() => { activeInstall = null })
  return activeInstall
}

export async function waitForEditorRelease() {
  await activeInstall?.catch(() => {})
}
