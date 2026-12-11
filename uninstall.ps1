[CmdletBinding()]
param(
    [string]$Prefix
)

$ErrorActionPreference = 'Stop'
if (-not $Prefix) {
    $lastInstall = Join-Path $env:LOCALAPPDATA 'CsaySetup\last-install.txt'
    if (Test-Path -LiteralPath $lastInstall -PathType Leaf) {
        $recorded = [IO.File]::ReadAllText($lastInstall).Trim()
        if ($recorded -and (Test-Path -LiteralPath (Join-Path $recorded 'bin\csay.cmd') -PathType Leaf)) {
            $Prefix = $recorded
        }
    }
    if (-not $Prefix) { $Prefix = Join-Path $env:LOCALAPPDATA 'Csay' }
}
$Prefix = [IO.Path]::GetFullPath($Prefix)
. (Join-Path $PSScriptRoot 'tools\csay-backups.ps1')
$bin = Join-Path $Prefix 'bin'
$manifest = Join-Path $Prefix 'package.json'
if (-not (Test-Path -LiteralPath (Join-Path $bin 'csay.cmd') -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $Prefix 'src\cli.ts') -PathType Leaf) -or
    -not (Test-Path -LiteralPath $manifest -PathType Leaf) -or
    (Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).name -ne 'csay') {
    throw "没有找到 Csay 安装：$Prefix"
}

Write-Host "[Csay] 卸载：$Prefix" -ForegroundColor Cyan
$root = Get-Item -LiteralPath $Prefix -Force
if (-not $root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "请选择 Csay 的实际安装目录：$Prefix"
}
$layout = Get-CsayProgramLayout
$backups = Get-CsayProgramBackupDirectory $Prefix
$programNames = $layout.Directories + $layout.Files + @('bin')
$portableNode = Join-Path $Prefix 'node\node.exe'
if (Test-Path -LiteralPath $portableNode -PathType Leaf) {
    $portableBackup = Get-CsayBackupItems $Prefix 'Program' $backups | Where-Object {
        $launcher = Join-Path $_.FullName 'bin\csay.cmd'
        (Test-Path -LiteralPath $launcher -PathType Leaf) -and
            (Select-String -LiteralPath $launcher -SimpleMatch '%~dp0..\node\node.exe' -Quiet)
    } | Select-Object -First 1
    if (-not $portableBackup) { $programNames += 'node' }
}
$programItems = @($programNames | ForEach-Object {
    Get-Item -LiteralPath (Join-Path $Prefix $_) -Force -ErrorAction SilentlyContinue
})
foreach ($item in $programItems) {
    if ((Split-Path -Parent $item.FullName).TrimEnd('\') -ine $Prefix.TrimEnd('\')) {
        throw "程序路径不在安装目录中：$($item.FullName)"
    }
    Assert-CsayBackupTree $item.FullName
}

$staging = Join-Path $Prefix ('.csay-uninstall-' + [Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($staging) | Out-Null
$moved = @()
try {
    foreach ($item in $programItems) {
        $destination = Join-Path $staging $item.Name
        Move-Item -LiteralPath $item.FullName -Destination $destination
        $moved += $item.Name
    }
    Set-CsayProgramBackupDirectory $Prefix $backups -Uninstalled
} catch {
    foreach ($name in $moved) {
        Move-Item -LiteralPath (Join-Path $staging $name) -Destination (Join-Path $Prefix $name)
    }
    [IO.Directory]::Delete($staging)
    throw
}
try {
    $resolvedStaging = (Get-Item -LiteralPath $staging -Force).FullName
    if ((Split-Path -Parent $resolvedStaging).TrimEnd('\') -ine $Prefix.TrimEnd('\')) { throw '卸载暂存目录位置不正确。' }
    Assert-CsayBackupTree $resolvedStaging
    Remove-Item -LiteralPath $resolvedStaging -Recurse -Force
} catch {
    Write-Warning "程序入口已移除。请关闭正在使用的 Csay 程序后清理：$staging"
}

# 用户 PATH
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath) {
    $parts = @($userPath.Split(';') | Where-Object {
        [Environment]::ExpandEnvironmentVariables($_.Trim('"')).TrimEnd('\') -ine $bin.TrimEnd('\')
    })
    $cleanPath = $parts -join ';'
    if ($cleanPath -cne $userPath) { [Environment]::SetEnvironmentVariable('Path', $cleanPath, 'User') }
}

# 文件关联只删除 Csay 自己的项
$classes = 'HKCU:\Software\Classes'
$handler = Get-Item -LiteralPath (Join-Path $classes 'Csay.Source\shell\open\command') -ErrorAction SilentlyContinue
$launchers = @((Join-Path $bin 'csay.cmd'), (Join-Path $bin 'csay-editor.cmd')) |
    ForEach-Object { "`"$_`" `"%1`"" }
if ($handler -and $handler.GetValue('') -in $launchers) {
    $extension = Get-Item -LiteralPath (Join-Path $classes '.csay') -ErrorAction SilentlyContinue
    if ($extension -and $extension.GetValue('') -eq 'Csay.Source') { Remove-Item -LiteralPath $extension.PSPath -Recurse -Force }
    Remove-Item -LiteralPath (Join-Path $classes 'Csay.Source') -Recurse -Force
}

# 开始菜单
$lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Csay 编辑器.lnk'
if (Test-Path -LiteralPath $lnk -PathType Leaf) {
    $shell = New-Object -ComObject WScript.Shell
    if ($shell.CreateShortcut($lnk).TargetPath -ieq (Join-Path $bin 'csay-editor.cmd')) {
        Remove-Item -LiteralPath $lnk -Force
    }
}

Write-Host "[Csay] 已卸载。已打开的终端可能需要重新启动。" -ForegroundColor Green
Write-Host "已保留安装目录中的示例、时间线及其他个人文件：$Prefix"
