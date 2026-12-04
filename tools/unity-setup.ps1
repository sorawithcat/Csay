[CmdletBinding()]
param([Parameter(Position = 0)][string]$ProjectPath, [switch]$UpdateImporter)

$ErrorActionPreference = 'Stop'
$CsayRoot = Split-Path -Parent $PSScriptRoot

if (-not $ProjectPath) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    try {
        $dialog.Description = '选择 Unity 项目目录（包含 Assets 和 ProjectSettings）'
        $dialog.ShowNewFolderButton = $false
        if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { return }
        $ProjectPath = $dialog.SelectedPath
    } finally {
        $dialog.Dispose()
    }
}

$project = (Get-Item -LiteralPath $ProjectPath).FullName
$assets = Join-Path $project 'Assets'
$versionFile = Join-Path $project 'ProjectSettings\ProjectVersion.txt'
if (-not (Test-Path -LiteralPath $assets -PathType Container) -or -not (Test-Path -LiteralPath $versionFile -PathType Leaf)) {
    throw "请选择 Unity 项目根目录：$project"
}
$versionLine = Get-Content -LiteralPath $versionFile | Select-String '^m_EditorVersion:\s*(\S+)' | Select-Object -First 1
if (-not $versionLine) { throw "无法读取 Unity 版本：$versionFile" }
$unityVersion = $versionLine.Matches[0].Groups[1].Value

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

$importer = Join-Path $CsayRoot 'editors\Unity\CsayImporter.cs'
if (-not (Test-Path -LiteralPath $importer -PathType Leaf)) { throw "找不到 Unity 导入器：$importer" }
$target = Join-Path $assets 'Editor\CsayImporter.cs'
$isNew = -not (Test-Path -LiteralPath $target)
$copyImporter = $isNew
if (-not $isNew) {
    $current = [IO.File]::ReadAllText($target).Replace("`r`n", "`n")
    $incoming = [IO.File]::ReadAllText($importer).Replace("`r`n", "`n")
    if ($current -cne $incoming) {
        if (-not $UpdateImporter) { throw "工程里已有不同版本的导入器。核对后可运行 接入Unity.bat `"$project`" -UpdateImporter：$target" }
        $copyImporter = $true
    }
}

$settings = Join-Path $project 'UserSettings'
New-Item -ItemType Directory -Path $settings -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $settings 'CsayCli.txt'), $cli)
if ($copyImporter) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    if (-not $isNew) {
        $backup = Join-Path $settings ('CsayImporter-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '.cs.bak')
        [IO.File]::Copy($target, $backup)
        Write-Host "旧导入器已备份：$backup"
    }
    [IO.File]::WriteAllText((Join-Path $settings 'CsayGenerate.pending'), '')
    [IO.File]::Copy($importer, $target, -not $isNew)
}

Write-Host "已接入 Unity $unityVersion（$cliVersion）：$project"
Write-Host '在 Assets 下保存 .csay 文件即可在同目录生成脚本。编译后可以直接拖放 .csay。'
