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
