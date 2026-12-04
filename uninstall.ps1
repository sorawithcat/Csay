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
$bin = Join-Path $Prefix 'bin'
$manifest = Join-Path $Prefix 'package.json'
if (-not (Test-Path -LiteralPath (Join-Path $bin 'csay.cmd') -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $Prefix 'src\cli.ts') -PathType Leaf) -or
    -not (Test-Path -LiteralPath $manifest -PathType Leaf) -or
    (Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).name -ne 'csay') {
    throw "没有找到 Csay 安装：$Prefix"
}

Write-Host "[Csay] 卸载：$Prefix" -ForegroundColor Cyan

# 用户 PATH
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath) {
    $parts = $userPath.Split(';') | Where-Object { $_ -ne '' -and $_ -ne $bin }
    [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
}

# 文件关联只删除 Csay 自己的项
$classes = 'HKCU:\Software\Classes'
$handler = Get-Item -LiteralPath (Join-Path $classes 'Csay.Source\shell\open\command') -ErrorAction SilentlyContinue
$launcher = Join-Path $bin 'csay.cmd'
if ($handler -and $handler.GetValue('') -ieq "`"$launcher`" `"%1`"") {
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

if (Test-Path -LiteralPath $Prefix) {
    Remove-Item -LiteralPath $Prefix -Recurse -Force
}
Write-Host "[Csay] 已卸载。已打开的终端可能需要重新启动。" -ForegroundColor Green
