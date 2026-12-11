function Get-CsayProgramLayout {
    [pscustomobject]@{
        Directories = @('src', 'tools', 'docs', 'editors', 'selfhost', 'tests')
        Files = @('package.json', 'README.md', 'tsconfig.json', '编辑器.bat', '接入Unity.bat')
    }
}

function Get-CsayInstallSettings([string]$InstallPath) {
    $settings = Join-Path $InstallPath 'csay-install.json'
    if (Test-Path -LiteralPath $settings -PathType Leaf) {
        return Get-Content -LiteralPath $settings -Raw -Encoding UTF8 | ConvertFrom-Json
    }
}

function Get-CsayProgramBackupDirectory([string]$InstallPath) {
    $saved = Get-CsayInstallSettings $InstallPath
    if ($saved.backupDirectory) { return [IO.Path]::GetFullPath($saved.backupDirectory) }
    Join-Path $InstallPath 'backups'
}

function Set-CsayProgramBackupDirectory([string]$InstallPath, [string]$Directory, [switch]$Uninstalled) {
    $settings = Join-Path $InstallPath 'csay-install.json'
    $temporary = $settings + '.' + [Guid]::NewGuid().ToString('N')
    try {
        $settingsData = @{ backupDirectory = $Directory }
        if ($Uninstalled) { $settingsData.uninstalled = $true }
        $json = ConvertTo-Json -InputObject $settingsData -Compress
        [IO.File]::WriteAllText($temporary, $json)
        if ([IO.File]::Exists($settings)) { [IO.File]::Replace($temporary, $settings, [NullString]::Value) }
        else { [IO.File]::Move($temporary, $settings) }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
}

function Get-CsayBackupItems([string]$Target, [ValidateSet('Program', 'Unity')][string]$Kind, [string]$BackupDirectory) {
    if (-not $Target) { return }
    $selected = Get-Item -LiteralPath $Target -Force -ErrorAction SilentlyContinue
    if (-not $selected -or -not $selected.PSIsContainer -or
        ($selected.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }

    $directory = if ($Kind -eq 'Unity') { Join-Path $selected.FullName 'UserSettings' }
        elseif ($BackupDirectory) { $BackupDirectory }
        else { Get-CsayProgramBackupDirectory $selected.FullName }
    $container = Get-Item -LiteralPath $directory -Force -ErrorAction SilentlyContinue
    if (-not $container -or -not $container.PSIsContainer -or
        ($container.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }

    Get-ChildItem -LiteralPath $container.FullName -Force | Where-Object {
        if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
        if ($Kind -eq 'Program') {
            $_.PSIsContainer -and ($_.Name -match '^\d{8}-\d{6}-\d{3}(?:-\d+)?$' -or
                (Test-Path -LiteralPath (Join-Path $_.FullName 'bin\csay.cmd') -PathType Leaf))
        } else {
            -not $_.PSIsContainer -and $_.Name -like 'CsayImporter-*.cs.bak'
        }
    }
}

function Assert-CsayBackupTree([string]$Path) {
    $root = Get-Item -LiteralPath $Path -Force
    if ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "目录是链接：$Path" }
    foreach ($entry in Get-ChildItem -LiteralPath $Path -Force) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "备份中包含链接，已跳过：$($entry.FullName)"
        }
        if ($entry.PSIsContainer) { Assert-CsayBackupTree $entry.FullName }
    }
}

function Copy-CsayProgramBackups([string]$InstallPath, [string]$From, [string]$To) {
    $fromPath = $From.TrimEnd('\') + '\'
    $toPath = $To.TrimEnd('\') + '\'
    if ($fromPath -ieq $toPath) { return }
    if ($fromPath.StartsWith($toPath, [StringComparison]::OrdinalIgnoreCase) -or
        $toPath.StartsWith($fromPath, [StringComparison]::OrdinalIgnoreCase)) {
        throw '迁移时，新旧备份目录不能互相包含。'
    }
    $items = @(Get-CsayBackupItems $InstallPath 'Program' $From)
    if (-not $items.Count) { return }
    New-Item -ItemType Directory -Path $To -Force | Out-Null
    foreach ($item in $items) {
        Assert-CsayBackupTree $item.FullName
        $destination = Join-Path $To $item.Name
        $suffix = 1
        while (Test-Path -LiteralPath $destination) {
            $destination = Join-Path $To ($item.Name + '-' + $suffix)
            $suffix++
        }
        $temporary = Join-Path $To ('.csay-copy-' + [Guid]::NewGuid().ToString('N'))
        try {
            Copy-Item -LiteralPath $item.FullName -Destination $temporary -Recurse
            [IO.Directory]::Move($temporary, $destination)
        } finally {
            if (Test-Path -LiteralPath $temporary -PathType Container) {
                Remove-Item -LiteralPath $temporary -Recurse -Force
            }
        }
        Write-Host "已迁移备份：$destination"
    }
}

function Clear-CsayBackups([string]$Target, [ValidateSet('Program', 'Unity')][string]$Kind, [string[]]$Names, [string]$BackupDirectory) {
    $backups = @(Get-CsayBackupItems $Target $Kind $BackupDirectory | Where-Object { $_.Name -in $Names })
    if (-not $backups.Count) { throw '未找到本次确认的备份，请检查所选目录后重试。' }

    $removed = 0
    $failures = @()
    foreach ($backup in $backups) {
        try {
            if ($backup.PSIsContainer) {
                Assert-CsayBackupTree $backup.FullName
                Remove-Item -LiteralPath $backup.FullName -Recurse -Force -ErrorAction Stop
            } else {
                Remove-Item -LiteralPath $backup.FullName -Force -ErrorAction Stop
            }
            $removed++
        } catch {
            $failures += $_.Exception.Message
        }
    }
    Write-Host "已清理 $removed 份备份。"
    if ($failures.Count) { throw ($failures -join [Environment]::NewLine) }
}
