function Get-CsayUnityProject([string]$ProjectPath, [string]$CsayRoot) {
    if (-not $ProjectPath -or -not (Test-Path -LiteralPath $ProjectPath -PathType Container)) {
        throw '请选择 Unity 项目根目录。'
    }
    $path = (Get-Item -LiteralPath $ProjectPath).FullName
    $assets = Join-Path $path 'Assets'
    $versionFile = Join-Path $path 'ProjectSettings\ProjectVersion.txt'
    if (-not (Test-Path -LiteralPath $assets -PathType Container) -or -not (Test-Path -LiteralPath $versionFile -PathType Leaf)) {
        throw '请选择同时包含 Assets 和 ProjectSettings 的 Unity 项目根目录。'
    }
    $version = Select-String -LiteralPath $versionFile -Pattern '^m_EditorVersion:\s*(\S+)' | Select-Object -First 1
    if (-not $version) { throw "无法读取 Unity 版本：$versionFile" }

    if (Find-CsayUnityAssetsAncestor $CsayRoot) {
        throw '请把 Csay Windows 工具包移出 Unity 的 Assets，再运行接入工具。工程内的 .csay 源码保留在 Assets 下。'
    }

    $incoming = Join-Path $CsayRoot 'editors\Unity\CsayImporter.cs'
    if (-not (Test-Path -LiteralPath $incoming -PathType Leaf)) { throw "找不到 Unity 导入器：$incoming" }
    $target = Join-Path $assets 'Editor\CsayImporter.cs'
    $hasLegacyImporter = Test-Path -LiteralPath $target -PathType Leaf
    $manifest = Join-Path $path 'Packages\manifest.json'
    $embedded = Join-Path $path 'Packages\com.sorawithcat.csay\package.json'
    $package = Test-Path -LiteralPath $embedded -PathType Leaf
    if (-not $package -and (Test-Path -LiteralPath $manifest -PathType Leaf)) {
        $projectManifest = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json
        $package = [bool]$projectManifest.dependencies.'com.sorawithcat.csay'
    }
    $action = 'Install'
    if ($package) {
        $action = 'Package'
    } elseif ($hasLegacyImporter) {
        $existing = [IO.File]::ReadAllText($target).Replace("`r`n", "`n")
        $replacement = [IO.File]::ReadAllText($incoming).Replace("`r`n", "`n")
        $action = if ($existing -ceq $replacement) { 'Current' } else { 'Update' }
    }
    [pscustomobject]@{
        Path = $path
        Version = $version.Matches[0].Groups[1].Value
        Importer = $incoming
        Target = $target
        Action = $action
        HasLegacyImporter = $hasLegacyImporter
    }
}

function Find-CsayUnityAssetsAncestor([string]$Path) {
    $directory = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Path))
    while ($directory.Parent) {
        if ($directory.Name -ieq 'Assets' -and
            (Test-Path -LiteralPath (Join-Path $directory.Parent.FullName 'ProjectSettings\ProjectVersion.txt') -PathType Leaf)) {
            return $directory.FullName
        }
        $directory = $directory.Parent
    }
}

function Set-CsayUnityHotReload([string]$Project, [string]$CsayRoot, [switch]$Remove) {
    $assets = Join-Path $Project 'Assets'
    $settings = Join-Path $Project 'UserSettings'
    $backupRoot = Join-Path $settings 'CsayHotReloadBackups'
    $source = Join-Path $CsayRoot 'editors\Unity\UPM~\Runtime'
    $target = Join-Path $assets 'CsayHotReload'
    foreach ($path in @($assets, $settings, $target, $backupRoot)) {
        if (-not (Test-Path -LiteralPath $path)) { continue }
        $directory = Get-Item -LiteralPath $path -Force
        if (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "热重载运行时目录不可用：$path"
        }
    }
    $existing = Test-Path -LiteralPath $target -PathType Container
    if ($Remove -and -not $existing) {
        Write-Host '此工程没有单独安装的 Csay 热重载运行时。'
        return
    }
    $files = @(Get-ChildItem -LiteralPath $source -File)
    if ($files.Count -eq 0) { throw "找不到 Csay 热重载运行时：$source" }

    if ($existing) {
        $installed = @(Get-ChildItem -LiteralPath $target -Force)
        $manifest = 'Csay.Unity.HotReload.asmdef.meta'
        $sourceGuid = Select-String -LiteralPath (Join-Path $source $manifest) -Pattern '^guid: ([0-9a-f]{32})$'
        $targetManifest = Join-Path $target $manifest
        if (-not $sourceGuid -or -not (Test-Path -LiteralPath $targetManifest -PathType Leaf) -or
            -not (Select-String -LiteralPath $targetManifest -Pattern ('^' + [regex]::Escape($sourceGuid.Line) + '$')) -or
            @($installed | Where-Object { $_.PSIsContainer -or $_.Name -notin $files.Name -or
                ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) }).Count -gt 0) {
            throw "无法确认此目录只包含 Csay 热重载运行时，已保留原内容：$target"
        }
        if (-not $Remove -and $installed.Count -eq $files.Count) {
            $changed = $files | Where-Object {
                [IO.File]::ReadAllText($_.FullName).Replace("`r`n", "`n") -cne
                    [IO.File]::ReadAllText((Join-Path $target $_.Name)).Replace("`r`n", "`n")
            } | Select-Object -First 1
            if (-not $changed) {
                Write-Host "Csay 热重载运行时已是当前版本：$target"
                return
            }
        }
        if (Test-Path -LiteralPath (Join-Path $Project 'Temp\UnityLockfile')) {
            throw '请先关闭此 Unity 工程，再更新或移除热重载运行时。'
        }
    }

    $operation = [guid]::NewGuid().ToString('N')
    $staging = Join-Path $settings "CsayHotReload-stage-$operation"
    $backup = Join-Path $backupRoot $operation
    $backupMeta = $Remove -and [IO.File]::Exists("$target.meta")
    try {
        if (-not $Remove) {
            [IO.Directory]::CreateDirectory($staging) | Out-Null
            foreach ($file in $files) { [IO.File]::Copy($file.FullName, (Join-Path $staging $file.Name)) }
        }
        if ($existing) {
            [IO.Directory]::CreateDirectory($backupRoot) | Out-Null
            [IO.Directory]::Move($target, $backup)
        }
        if ($backupMeta) { [IO.File]::Move("$target.meta", "$backup.meta") }
        if (-not $Remove) { [IO.Directory]::Move($staging, $target) }
    } catch {
        if ([IO.Directory]::Exists($backup) -and -not [IO.Directory]::Exists($target)) {
            [IO.Directory]::Move($backup, $target)
        }
        if ($backupMeta -and [IO.File]::Exists("$backup.meta") -and -not [IO.File]::Exists("$target.meta")) {
            [IO.File]::Move("$backup.meta", "$target.meta")
        }
        throw
    } finally {
        if ([IO.Directory]::Exists($staging)) {
            foreach ($file in $files) { [IO.File]::Delete((Join-Path $staging $file.Name)) }
            [IO.Directory]::Delete($staging)
        }
    }
    if ($existing) { Write-Host "旧运行时已备份到：$backup" }
    if ($Remove) { Write-Host '已移除单独安装的 Csay 热重载运行时。' }
    else { Write-Host "Csay 热重载运行时已安装：$target" }
}
