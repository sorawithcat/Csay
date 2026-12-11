[CmdletBinding()]
param(
    [string]$Prefix = (Join-Path $env:LOCALAPPDATA 'Csay'),
    [switch]$NoPath,
    [switch]$NoAssociation,
    [switch]$NoShortcut,
    [switch]$BackupExisting,
    [switch]$KeepIntegration,
    [string]$RestoreBackup,
    [switch]$SkipBackup,
    [string]$BackupDirectory,
    [string]$PreviousPrefix,
    [switch]$MigrateInstall,
    [switch]$MigrateBackups,
    [switch]$ConfigureBackups
)

$ErrorActionPreference = 'Stop'
$Source = [IO.Path]::GetFullPath($PSScriptRoot)
$Prefix = [IO.Path]::GetFullPath($Prefix)
. (Join-Path $Source 'tools\csay-backups.ps1')
. (Join-Path $Source 'tools\unity-project.ps1')
$NodeVersion = 'v24.19.0'
$NodeUrl = "https://nodejs.org/dist/$NodeVersion/node-$NodeVersion-win-x64.zip"

function Write-Step([string]$Text) {
    Write-Host "[Csay] $Text" -ForegroundColor Cyan
}

function Get-NodeVersion([string]$Exe) {
    try {
        $v = & $Exe --version 2>$null
        if ($LASTEXITCODE -eq 0 -and $v -match '^v(\d+\.\d+\.\d+)$') { return [version]$Matches[1] }
    } catch {
        return $null
    }
}

function Resolve-CsayNode([switch]$PortableOnly) {
    $nodeExe = $null
    $selectedNodeVersion = $null
    $minNodeVersion = [version]'22.6.0'
    $sysNode = if (-not $PortableOnly) { Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 }
    if ($null -ne $sysNode) {
        $systemVersion = Get-NodeVersion $sysNode.Source
        if ($null -ne $systemVersion -and $systemVersion -ge $minNodeVersion) {
            $nodeExe = $sysNode.Source
            $selectedNodeVersion = $systemVersion
            Write-Step "使用系统 Node：$nodeExe"
        }
    }

    if ($null -eq $nodeExe) {
        $nodeDir = Join-Path $Prefix 'node'
        $nodeExe = Join-Path $nodeDir 'node.exe'
        if (Test-Path -LiteralPath $nodeExe -PathType Leaf) { $selectedNodeVersion = Get-NodeVersion $nodeExe }
        if ($null -eq $selectedNodeVersion -or $selectedNodeVersion -lt $minNodeVersion) {
            Write-Step "未找到可用的 Node.js，正在下载便携版 Node $NodeVersion ..."
            $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
            $tmp = Join-Path $tempRoot ('csay-node-' + [Guid]::NewGuid().ToString('N'))
            [IO.Directory]::CreateDirectory($tmp) | Out-Null
            $zip = Join-Path $tmp 'node.zip'
            $extracted = Join-Path $tmp 'files'
            try {
                try { Invoke-WebRequest -Uri $NodeUrl -OutFile $zip -UseBasicParsing }
                catch { throw "Node 下载失败：$($_.Exception.Message)。也可先安装 Node.js 22.6 或更新版本。" }
                Expand-Archive -LiteralPath $zip -DestinationPath $extracted
                $found = Get-ChildItem -LiteralPath $extracted -Filter node.exe -Recurse | Select-Object -First 1
                if ($null -eq $found) { throw 'Node 压缩包中没有 node.exe' }
                New-Item -ItemType Directory -Force -Path $nodeDir | Out-Null
                Copy-Item -LiteralPath $found.FullName -Destination $nodeExe -Force
                Copy-Item -LiteralPath (Join-Path $found.Directory.FullName 'node_modules') -Destination $nodeDir -Recurse -Force -ErrorAction SilentlyContinue
            } finally {
                $resolvedTemp = (Get-Item -LiteralPath $tmp -Force).FullName
                if ((Split-Path -Parent $resolvedTemp).TrimEnd('\') -ieq $tempRoot.TrimEnd('\')) {
                    try {
                        Assert-CsayBackupTree $resolvedTemp
                        Remove-Item -LiteralPath $resolvedTemp -Recurse -Force
                    } catch { Write-Warning "无法清理 Node 下载的临时目录：$resolvedTemp" }
                }
            }
            $selectedNodeVersion = [version]$NodeVersion.Substring(1)
        }
        Write-Step "已安装便携版 Node：$nodeExe"
    }
    [pscustomobject]@{ Path = $nodeExe; Version = $selectedNodeVersion }
}

$layout = Get-CsayProgramLayout
$directories = $layout.Directories
$files = $layout.Files
$programItems = $directories + $files + @('bin')
$existing = Test-Path -LiteralPath (Join-Path $Prefix 'bin\csay.cmd') -PathType Leaf
$retained = -not $existing -and (Get-CsayInstallSettings $Prefix).uninstalled -eq $true
$temporaryRollback = Join-Path $Prefix ('.csay-rollback-' + [Guid]::NewGuid().ToString('N'))
$oldPrefix = if ($PreviousPrefix) { [IO.Path]::GetFullPath($PreviousPrefix) }
$switching = $oldPrefix -and ($oldPrefix.TrimEnd('\') -ine $Prefix.TrimEnd('\'))
if ($MigrateInstall -and (-not $switching -or $existing -or
        -not (Test-Path -LiteralPath (Join-Path $oldPrefix 'bin\csay.cmd') -PathType Leaf))) {
    throw '请选择已有的 Csay 安装作为迁移来源，并选择新的空目录作为目标。'
}
$previousBackupOwner = if ($existing -or -not $switching) { $Prefix } else { $oldPrefix }
$previousBackups = Get-CsayProgramBackupDirectory $previousBackupOwner
$backups = if ($BackupDirectory) { [IO.Path]::GetFullPath($BackupDirectory) } else { Get-CsayProgramBackupDirectory $Prefix }

function Assert-ProgramBackupDirectory {
    $directoryPath = $backups.TrimEnd('\')
    $prefixPath = $Prefix.TrimEnd('\')
    if ($prefixPath -ieq $directoryPath -or $prefixPath.StartsWith($directoryPath + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw '备份目录必须与安装目录分开，可使用安装目录下的 backups。'
    }
    foreach ($item in ($programItems + @('node'))) {
        $managed = Join-Path $Prefix $item
        if ($managed -ieq $directoryPath -or $directoryPath.StartsWith($managed + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw "备份目录与程序文件重叠：$backups"
        }
    }
    $directory = Get-Item -LiteralPath $backups -Force -ErrorAction SilentlyContinue
    if ($directory -and (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
        throw "请选择可写的普通文件夹作为备份目录：$backups"
    }
}

function Backup-ProgramFiles([string]$From = $Prefix, [switch]$Temporary) {
    $backup = if ($Temporary) { $temporaryRollback } else { Join-Path $backups (Get-Date -Format 'yyyyMMdd-HHmmss-fff') }
    New-Item -ItemType Directory -Path $backup | Out-Null
    if (-not $Temporary) { Write-Step "正在备份现有程序：$backup" }
    foreach ($name in $programItems) {
        $previous = Join-Path $From $name
        if (Test-Path -LiteralPath $previous) {
            Assert-CsayBackupTree $previous
            Copy-Item -LiteralPath $previous -Destination $backup -Recurse
        }
    }
    if (-not $Temporary) { Write-Step "备份已完成：$backup" }
    return $backup
}

function Remove-TemporaryRollback([string]$Backup) {
    if ($Backup -ne $temporaryRollback -or -not (Test-Path -LiteralPath $Backup -PathType Container)) { return }
    $resolved = (Get-Item -LiteralPath $Backup -Force).FullName
    if ((Split-Path -Parent $resolved).TrimEnd('\') -ine $Prefix.TrimEnd('\')) { return }
    try {
        Assert-CsayBackupTree $resolved
        Remove-Item -LiteralPath $resolved -Recurse -Force
    } catch { Write-Warning "暂时无法移除安装恢复文件：$resolved" }
}

function Copy-CsayExamples([string]$From, [string]$To) {
    if (-not (Test-Path -LiteralPath $From -PathType Container)) { return }
    $target = Get-Item -LiteralPath $To -Force -ErrorAction SilentlyContinue
    if ($target -and (-not $target.PSIsContainer -or ($target.Attributes -band [IO.FileAttributes]::ReparsePoint))) { return }
    if (-not $target) { [IO.Directory]::CreateDirectory($To) | Out-Null }
    foreach ($item in Get-ChildItem -LiteralPath $From -Force) {
        $path = Join-Path $To $item.Name
        if ($item.PSIsContainer) { Copy-CsayExamples $item.FullName $path }
        elseif (-not (Test-Path -LiteralPath $path)) { [IO.File]::Copy($item.FullName, $path) }
    }
}

function Restore-ProgramFiles([string]$Backup) {
    foreach ($name in $programItems) {
        $target = Join-Path $Prefix $name
        $saved = Join-Path $Backup $name
        if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        if (Test-Path -LiteralPath $saved) { Copy-Item -LiteralPath $saved -Destination $Prefix -Recurse }
    }
}

function Undo-ProgramChange([string]$Backup, $Failure) {
    try {
        Restore-ProgramFiles $Backup
    } catch {
        throw "操作失败：$($Failure.Exception.Message)。自动恢复失败：$($_.Exception.Message)。备份目录：$Backup"
    }
    Write-Step "已恢复操作前的程序文件：$Backup"
    Remove-TemporaryRollback $Backup
    throw $Failure
}

Write-Step "安装目录：$Prefix"
$prefixItem = Get-Item -LiteralPath $Prefix -Force -ErrorAction SilentlyContinue
if ($prefixItem -and (-not $prefixItem.PSIsContainer -or ($prefixItem.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    throw "请选择普通文件夹作为安装目录：$Prefix"
}
if ($retained -and ($programItems | Where-Object { Test-Path -LiteralPath (Join-Path $Prefix $_) })) {
    throw '上次卸载后还存在同名程序文件。请选择其他目录，或先检查这些文件。'
}
if (-not $ConfigureBackups -and (Find-CsayUnityAssetsAncestor $Prefix)) {
    throw '不能将 Csay Windows 工具安装在 Unity 的 Assets 下。请选择工程外的安装目录，或在 Unity Package Manager 安装 Csay Unity 包。'
}
if (-not $ConfigureBackups -and -not $RestoreBackup -and (Find-CsayUnityAssetsAncestor $Source)) {
    throw '安装包当前位于 Unity 的 Assets 下。请把解压得到的工具包目录移出 Assets，再运行安装程序。'
}
Assert-ProgramBackupDirectory

if ($ConfigureBackups) {
    if (-not $existing) { throw '请先安装 Csay，再单独应用备份目录。' }
    if ($MigrateBackups) { Copy-CsayProgramBackups $Prefix $previousBackups $backups }
    New-Item -ItemType Directory -Path $backups -Force | Out-Null
    Set-CsayProgramBackupDirectory $Prefix $backups
    Write-Step "备份目录：$backups"
    return
}

if ($RestoreBackup) {
    if (-not $existing -and -not $retained -and (Test-Path -LiteralPath $Prefix) -and
        (-not (Test-Path -LiteralPath $Prefix -PathType Container) -or
            (Get-ChildItem -LiteralPath $Prefix -Force | Select-Object -First 1))) {
        throw '请选择已有的 Csay 安装或空目录作为恢复目标。'
    }
    $selectedBackup = (Get-Item -LiteralPath $RestoreBackup -Force).FullName
    if ((Split-Path -Parent $selectedBackup).TrimEnd('\') -ine $backups.TrimEnd('\') -or
        -not (Test-Path -LiteralPath (Join-Path $selectedBackup 'bin\csay.cmd') -PathType Leaf)) {
        throw '请选择当前备份目录中的一份完整程序备份。'
    }
    Assert-CsayBackupTree $selectedBackup
    $savedLauncher = Join-Path $selectedBackup 'bin\csay.cmd'
    $portableNode = Join-Path $Prefix 'node\node.exe'
    if ((Select-String -LiteralPath $savedLauncher -SimpleMatch '%~dp0..\node\node.exe' -Quiet) -and
        -not (Test-Path -LiteralPath $portableNode -PathType Leaf)) {
        $null = Resolve-CsayNode -PortableOnly
    }
    New-Item -ItemType Directory -Path $Prefix -Force | Out-Null
    $current = if ($existing) { Backup-ProgramFiles -Temporary:$SkipBackup }
    try {
        Restore-ProgramFiles $selectedBackup
    } catch {
        if ($current) { Undo-ProgramChange $current $_ }
        throw
    }
    Remove-TemporaryRollback $current
    Write-Step "已恢复程序文件：$selectedBackup"
    return
}

$required = @('src\cli.ts', 'tools\tcc\tcc.exe', 'tools\editor-workspace.mjs', 'tools\csay-setup-ui.ps1', 'tools\csay-backups.ps1', 'tools\unity-project.ps1', 'tools\windows-path-dialog.ps1', 'selfhost\编译器.csay', 'editors\Unity\CsayImporter.cs')
foreach ($rel in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $Source $rel))) {
        throw "安装包不完整：缺少 $rel"
    }
}

# 复制编译器、文档与工具。node_modules 不需要，项目没有运行时依赖。
if ($KeepIntegration -and $existing) {
    $NoPath = $true
    $NoAssociation = $true
    $NoShortcut = $true
} elseif ($KeepIntegration -and $MigrateInstall) {
    $oldBin = Join-Path $oldPrefix 'bin'
    $oldPathEntries = [Environment]::GetEnvironmentVariable('Path', 'User') -split ';' | ForEach-Object {
        [Environment]::ExpandEnvironmentVariables($_.Trim('"')).TrimEnd('\')
    }
    $NoPath = $NoPath -or ($oldPathEntries -notcontains $oldBin)
    $association = Get-Item -LiteralPath 'HKCU:\Software\Classes\Csay.Source\shell\open\command' -ErrorAction SilentlyContinue
    $oldLaunchers = @((Join-Path $oldBin 'csay.cmd'), (Join-Path $oldBin 'csay-editor.cmd')) |
        ForEach-Object { "`"$_`" `"%1`"" }
    $extension = Get-Item -LiteralPath 'HKCU:\Software\Classes\.csay' -ErrorAction SilentlyContinue
    $NoAssociation = $NoAssociation -or -not $extension -or $extension.GetValue('') -ne 'Csay.Source' -or
        -not $association -or $association.GetValue('') -notin $oldLaunchers
    $shortcutPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Csay 编辑器.lnk'
    if (-not $NoShortcut -and (Test-Path -LiteralPath $shortcutPath -PathType Leaf)) {
        $shell = New-Object -ComObject WScript.Shell
        $NoShortcut = $shell.CreateShortcut($shortcutPath).TargetPath -ine (Join-Path $oldBin 'csay-editor.cmd')
    } else {
        $NoShortcut = $true
    }
}
if (-not $existing -and -not $retained -and (Test-Path -LiteralPath $Prefix -PathType Container) -and
    (Get-ChildItem -LiteralPath $Prefix -Force | Select-Object -First 1)) {
    throw '所选目录不是已有 Csay 安装，并且含有其他文件。请选择空目录或原 Csay 安装目录。'
}
if ($Source.TrimEnd('\') -eq $Prefix.TrimEnd('\')) { throw '请把 Csay 安装到解压目录之外。' }
if ($MigrateInstall -and (($Prefix.TrimEnd('\') + '\').StartsWith($oldPrefix.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -or
    ($oldPrefix.TrimEnd('\') + '\').StartsWith($Prefix.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase))) {
    throw '请选择与原安装目录互不包含的新目录。'
}
foreach ($item in $directories) {
    $from = (Join-Path $Source $item) + '\'
    $to = (Join-Path $Prefix $item) + '\'
    if (($Prefix + '\').StartsWith($from, [StringComparison]::OrdinalIgnoreCase) -or
        ($Source + '\').StartsWith($to, [StringComparison]::OrdinalIgnoreCase)) {
        throw "安装目录与源文件目录重叠：$Prefix"
    }
}
# 旧版启动器可能依赖便携 Node，迁移后恢复旧版本也能继续使用它。
if ($MigrateInstall -and (Test-Path -LiteralPath (Join-Path $oldPrefix 'node\node.exe') -PathType Leaf)) {
    New-Item -ItemType Directory -Path $Prefix -Force | Out-Null
    $oldNode = Join-Path $oldPrefix 'node'
    $newNode = Join-Path $Prefix 'node'
    Assert-CsayBackupTree $oldNode
    Copy-Item -LiteralPath $oldNode -Destination $newNode -Recurse
}
# 优先使用支持 TypeScript 的系统 Node。
$runtime = Resolve-CsayNode
$nodeExe = $runtime.Path
$selectedNodeVersion = $runtime.Version
$nodeOptions = ''
if (($selectedNodeVersion.Major -eq 22 -and $selectedNodeVersion.Minor -lt 18) -or
    ($selectedNodeVersion.Major -eq 23 -and $selectedNodeVersion.Minor -lt 6)) {
    $nodeOptions = 'set "NODE_OPTIONS=--experimental-strip-types %NODE_OPTIONS%"'
}

New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
# 启动器
$bin = Join-Path $Prefix 'bin'
$launcher = Join-Path $bin 'csay.cmd'
$editorLauncher = Join-Path $bin 'csay-editor.cmd'
$nodeCommand = 'node'
if ([IO.Path]::GetFullPath($nodeExe) -ieq (Join-Path $Prefix 'node\node.exe')) {
    $nodeCommand = '"%~dp0..\node\node.exe"'
}
if ($MigrateBackups) { Copy-CsayProgramBackups $previousBackupOwner $previousBackups $backups }
if ($BackupExisting -and $MigrateInstall) { $null = Backup-ProgramFiles $oldPrefix }
if (-not $existing) { Set-CsayProgramBackupDirectory $Prefix $backups -Uninstalled }
$backup = Backup-ProgramFiles -Temporary:(-not ($existing -and $BackupExisting))
try {
    Write-Step '正在复制程序文件'
    foreach ($item in $directories) {
        $from = Join-Path $Source $item
        if (-not (Test-Path -LiteralPath $from)) { continue }
        $to = Join-Path $Prefix $item
        if (Test-Path -LiteralPath $to) { Remove-Item -LiteralPath $to -Recurse -Force }
        Copy-Item -LiteralPath $from -Destination $to -Recurse -Force
    }
    foreach ($file in $files) {
        $from = Join-Path $Source $file
        if (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination $Prefix -Force }
    }
    Copy-CsayExamples (Join-Path $Source 'examples') (Join-Path $Prefix 'examples')
    $installedManifest = Join-Path $Prefix 'package.json'
    $manifest = [IO.File]::ReadAllText($installedManifest) | ConvertFrom-Json
    if (-not $manifest.PSObject.Properties['name']) {
        $manifest | Add-Member -NotePropertyName 'name' -NotePropertyValue 'csay'
        [IO.File]::WriteAllText($installedManifest, ($manifest | ConvertTo-Json -Depth 16) + "`n")
    }
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    $launcherText = @"
@echo off
setlocal
chcp 65001 >nul
$nodeOptions
$nodeCommand "%~dp0..\src\cli.ts" %*
exit /b %errorlevel%
"@
    Set-Content -LiteralPath $launcher -Value $launcherText -Encoding ASCII
    $editorText = @"
@echo off
setlocal
chcp 65001 >nul
$nodeOptions
$nodeCommand "%~dp0..\tools\editor.mjs" %*
exit /b %errorlevel%
"@
    Set-Content -LiteralPath $editorLauncher -Value $editorText -Encoding ASCII
    New-Item -ItemType Directory -Path $backups -Force | Out-Null
    Set-CsayProgramBackupDirectory $Prefix $backups
} catch {
    if ($backup) { Undo-ProgramChange $backup $_ }
    throw
}
Remove-TemporaryRollback $backup

# 用户 PATH
if (-not $NoPath) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @()
    if ($userPath) { $parts = $userPath.Split(';') | Where-Object { $_ -ne '' } }
    if ($switching) {
        $oldBin = Join-Path $oldPrefix 'bin'
        $updated = @()
        $inserted = $false
        foreach ($part in $parts) {
            $expanded = [Environment]::ExpandEnvironmentVariables($part.Trim('"')).TrimEnd('\')
            if ($expanded -ieq $bin.TrimEnd('\')) { continue }
            if ($expanded -ieq $oldBin.TrimEnd('\') -and -not $inserted) {
                $updated += $bin
                $inserted = $true
            }
            if (-not ($MigrateInstall -and $expanded -ieq $oldBin.TrimEnd('\'))) { $updated += $part }
        }
        if (-not $inserted) { $updated += $bin }
        [Environment]::SetEnvironmentVariable('Path', ($updated -join ';'), 'User')
        Write-Step "已切换用户 PATH 中的 Csay 入口：$bin"
    } elseif ($parts -notcontains $bin) {
        $newPath = (@($parts) + $bin) -join ';'
        [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        Write-Step "已把 $bin 加入用户 PATH（新开终端生效）"
    }
}

# .csay 文件关联
if (-not $NoAssociation) {
    $classes = 'HKCU:\Software\Classes'
    New-Item -Path (Join-Path $classes '.csay') -Force | Out-Null
    Set-ItemProperty -Path (Join-Path $classes '.csay') -Name '(default)' -Value 'Csay.Source'
    $prog = Join-Path $classes 'Csay.Source'
    New-Item -Path $prog -Force | Out-Null
    Set-ItemProperty -Path $prog -Name '(default)' -Value 'Csay 源文件'
    $cmd = Join-Path $prog 'shell\open\command'
    New-Item -Path $cmd -Force | Out-Null
    Set-ItemProperty -Path $cmd -Name '(default)' -Value "`"$editorLauncher`" `"%1`""
    $icon = Join-Path $prog 'DefaultIcon'
    New-Item -Path $icon -Force | Out-Null
    Set-ItemProperty -Path $icon -Name '(default)' -Value "$launcher,0"
    Write-Step "已关联 .csay 文件"
}

# 开始菜单快捷方式
if (-not $NoShortcut) {
    try {
        $shell = New-Object -ComObject WScript.Shell
        $lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Csay 编辑器.lnk'
        $shortcut = $shell.CreateShortcut($lnk)
        $shortcut.TargetPath = $editorLauncher
        $documents = [Environment]::GetFolderPath('MyDocuments')
        $shortcut.WorkingDirectory = if ([IO.Directory]::Exists($documents)) { $documents } else { $Prefix }
        $shortcut.Description = 'Csay 语言编辑器'
        $shortcut.Save()
        Write-Step "已创建开始菜单快捷方式"
    } catch {
        Write-Warning "开始菜单快捷方式创建失败，不影响使用：$_"
    }
}

Write-Host ''
Write-Step '安装完成。'
Write-Host "  csay 你的程序.csay       编译并运行"
Write-Host "  csay-editor              打开编辑器"
Write-Host "  文档：$Prefix\docs\手册"
Write-Host "  如需卸载：运行安装包中的 卸载Csay.bat"
