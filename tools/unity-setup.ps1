[CmdletBinding()]
param([Parameter(Position = 0)][string]$ProjectPath, [switch]$UpdateImporter, [string]$RestoreBackup, [switch]$SkipBackup)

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
if ($LASTEXITCODE -ne 0 -or $cliVersion -notmatch '^Csay (\d+\.\d+\.\d+)$' -or [version]$Matches[1] -lt [version]'0.3.0') {
    throw "Unity 接入需要能运行的 Csay 0.3.0 或更新版本：$cli"
}

$hasUgui = $false
foreach ($file in @('Packages\manifest.json', 'Packages\packages-lock.json')) {
    $path = Join-Path $project $file
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        $dependencies = (Get-Content -LiteralPath $path -Raw | ConvertFrom-Json).dependencies
        if ($null -ne $dependencies -and $dependencies.PSObject.Properties['com.unity.ugui']) { $hasUgui = $true }
    }
}
if (-not $hasUgui -and -not (Test-Path -LiteralPath (Join-Path $project 'Packages\com.unity.ugui\package.json') -PathType Leaf)) {
    Write-Warning '工程清单中未确认 Unity UI（uGUI）。生成脚本前，请在 Unity Package Manager 确认它已启用。'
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
