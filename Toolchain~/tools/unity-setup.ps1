[CmdletBinding()]
param(
    [Parameter(Position = 0)][string]$ProjectPath,
    [switch]$UpdateImporter,
    [string]$RestoreBackup,
    [switch]$SkipBackup,
    [switch]$RemoveLegacyImporter,
    [switch]$InstallHotReload,
    [switch]$RemoveHotReload
)

$ErrorActionPreference = 'Stop'
$CsayRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'unity-project.ps1')

if (-not $ProjectPath) {
    . (Join-Path $PSScriptRoot 'windows-path-dialog.ps1')
    $ProjectPath = Select-CsayPath '选择含 Assets 和 ProjectSettings 的 Unity 项目根目录' -Folder
    if (-not $ProjectPath) { return }
}

$projectInfo = Get-CsayUnityProject $ProjectPath $CsayRoot
$project = $projectInfo.Path
$unityVersion = $projectInfo.Version
$target = $projectInfo.Target
$settings = Join-Path $project 'UserSettings'

if ($InstallHotReload -or $RemoveHotReload) {
    if (($InstallHotReload -and $RemoveHotReload) -or $UpdateImporter -or $RestoreBackup -or $RemoveLegacyImporter -or $SkipBackup) {
        throw '请单独运行热重载运行时的安装或移除命令。'
    }
    if ($InstallHotReload -and $projectInfo.Action -eq 'Package') {
        Write-Host '此工程使用 Csay Unity 包，请使用包内的热重载运行时。'
        return
    }
    Set-CsayUnityHotReload $project $CsayRoot -Remove:$RemoveHotReload
    return
}

if ($RemoveLegacyImporter) {
    if ($projectInfo.Action -ne 'Package') { throw '请先为这个工程安装 Csay Unity 包。' }
    if (-not $projectInfo.HasLegacyImporter) {
        Write-Host '此项目的旧导入器已移除。'
        return
    }
    if (Test-Path -LiteralPath (Join-Path $project 'Temp\UnityLockfile')) {
        throw '请关闭此 Unity 工程后再移除旧导入器，或在 Unity 中选择「Csay → 迁移到 Package Manager」。'
    }
    $source = [IO.File]::ReadAllText($target)
    if (-not ($source.Contains('class CsayAssetPostprocessor : AssetPostprocessor') -and
        $source.Contains('class CsayEditor') -and $source.Contains('UserSettings/CsayCli.txt'))) {
        throw "无法识别此 Csay 导入器：$target"
    }
    $folder = Join-Path $settings ('CsayUpmBackups\' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    [IO.Directory]::CreateDirectory($folder) | Out-Null
    $backup = Join-Path $folder 'CsayImporter.cs'
    $hasMeta = [IO.File]::Exists("$target.meta")
    [IO.File]::Copy($target, $backup)
    if ($hasMeta) { [IO.File]::Copy("$target.meta", "$backup.meta") }
    try {
        [IO.File]::Delete($target)
        if ($hasMeta) { [IO.File]::Delete("$target.meta") }
    } catch {
        if (-not [IO.File]::Exists($target)) { [IO.File]::Copy($backup, $target) }
        if ($hasMeta -and -not [IO.File]::Exists("$target.meta")) { [IO.File]::Copy("$backup.meta", "$target.meta") }
        throw
    }
    Write-Host "旧导入器及其元数据已备份到：$folder"
    Write-Host '重新打开工程后由 Package Manager 中的 Csay 接管。'
    return
}

if ($projectInfo.Action -eq 'Package') {
    throw '此工程由 Unity Package Manager 管理 Csay。请在 Unity 中安装、更新或迁移导入器。'
}

function Backup-Importer {
    $backup = Join-Path $settings ('CsayImporter-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '.cs.bak')
    [IO.File]::Copy($target, $backup)
    Write-Host "原导入器已备份：$backup"
    return $backup
}

if ($RestoreBackup) {
    $selectedBackup = Get-Item -LiteralPath $RestoreBackup
    if ($selectedBackup.PSIsContainer -or (Split-Path -Parent $selectedBackup.FullName) -ine $settings -or
        $selectedBackup.Name -notlike 'CsayImporter-*.cs.bak') {
        throw '请选择该工程 UserSettings 内的 Csay 导入器备份。'
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    $previous = if (-not $SkipBackup -and (Test-Path -LiteralPath $target -PathType Leaf)) { Backup-Importer }
    try {
        [IO.File]::WriteAllText((Join-Path $settings 'CsayGenerate.pending'), '')
        [IO.File]::Copy($selectedBackup.FullName, $target, $true)
    } catch {
        if ($previous) { [IO.File]::Copy($previous, $target, $true) }
        throw
    }
    Write-Host "已恢复 Unity 导入器：$($selectedBackup.FullName)"
    return
}

if ($projectInfo.Action -eq 'Update' -and -not $UpdateImporter) {
    throw "工程里已有不同版本的导入器。核对后可运行 接入Unity.bat `"$project`" -UpdateImporter：$target"
}

$cli = Join-Path $CsayRoot 'bin\csay.cmd'
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) { $cli = Join-Path $CsayRoot 'csay.bat' }
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
    $command = Get-Command csay -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $command) { throw '找不到 Csay 命令。请从 Csay 源码目录或安装目录运行接入工具。' }
    $cli = $command.Source
}
$cliVersion = (& $cli --version | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $cliVersion -notmatch '^Csay (\d+\.\d+\.\d+)$' -or [version]$Matches[1] -lt [version]'0.5.0') {
    throw "此 Unity 导入器需要能运行的 Csay 0.5.0 或更新版本：$cli"
}

New-Item -ItemType Directory -Path $settings -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $settings 'CsayCli.txt'), $cli)
if ($projectInfo.Action -ne 'Current') {
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    $upgrading = $projectInfo.Action -eq 'Update'
    if ($upgrading -and -not $SkipBackup) { $null = Backup-Importer }
    [IO.File]::WriteAllText((Join-Path $settings 'CsayGenerate.pending'), '')
    [IO.File]::Copy($projectInfo.Importer, $target, $upgrading)
}

Write-Host "已接入 Unity $unityVersion（$cliVersion）：$project"
Write-Host '在 Assets 下保存 .csay 文件即可在同目录生成脚本。编译后可以直接拖放 .csay。'
