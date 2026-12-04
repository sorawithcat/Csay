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

    $incoming = Join-Path $CsayRoot 'editors\Unity\CsayImporter.cs'
    if (-not (Test-Path -LiteralPath $incoming -PathType Leaf)) { throw "找不到 Unity 导入器：$incoming" }
    $target = Join-Path $assets 'Editor\CsayImporter.cs'
    $action = 'Install'
    if (Test-Path -LiteralPath $target -PathType Leaf) {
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
    }
}
