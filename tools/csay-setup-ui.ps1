[CmdletBinding()]
param([ValidateSet('Install', 'Unity')][string]$Mode = 'Install')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
. (Join-Path $PSScriptRoot 'unity-project.ps1')
. (Join-Path $PSScriptRoot 'windows-path-dialog.ps1')

$root = Split-Path -Parent $PSScriptRoot
$installer = Join-Path $root 'install.ps1'
$hasInstaller = Test-Path -LiteralPath $installer -PathType Leaf
$packageVersion = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$defaultInstall = Join-Path $env:LOCALAPPDATA 'Csay'
$lastProjectFile = Join-Path $env:LOCALAPPDATA 'CsaySetup\last-unity.txt'
$script:operation = $null
$script:installPath = $null
$ink = [Drawing.ColorTranslator]::FromHtml('#17312C')
$secondary = [Drawing.ColorTranslator]::FromHtml('#3E5D55')
$accent = [Drawing.ColorTranslator]::FromHtml('#17634F')

function Get-InstalledVersion([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath (Join-Path $Path 'bin\csay.cmd') -PathType Leaf)) { return }
    try {
        $version = (Get-Content -LiteralPath (Join-Path $Path 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
        if ($version) { return $version }
    } catch {
        # 启动器仍存在，覆盖前需要按已有安装处理。
    }
    '版本未知'
}

function Get-InstallLocations {
    $activeCli = Get-Command csay.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $locations = @()
    if ($activeCli) { $locations += Split-Path -Parent (Split-Path -Parent $activeCli.Source) }
    foreach ($entry in ([Environment]::GetEnvironmentVariable('Path', 'User') -split ';')) {
        if (-not $entry) { continue }
        $bin = [Environment]::ExpandEnvironmentVariables($entry.Trim('"'))
        if ((Split-Path -Leaf $bin) -ieq 'bin' -and (Test-Path -LiteralPath (Join-Path $bin 'csay.cmd') -PathType Leaf)) {
            $locations += Split-Path -Parent $bin
        }
    }
    try {
        $association = (Get-Item -LiteralPath 'HKCU:\Software\Classes\Csay.Source\shell\open\command').GetValue('')
        if ($association -match '^"([^"\r\n]+\\bin\\csay\.cmd)"') {
            $locations += Split-Path -Parent (Split-Path -Parent $Matches[1])
        }
    } catch [System.Management.Automation.ItemNotFoundException] {}
    @($locations + $defaultInstall | Where-Object { Get-InstalledVersion $_ } | Select-Object -Unique)
}

function Get-SelectedInstallPath {
    if (-not $script:installPath -or -not $script:installPath.Text.Trim()) { return }
    [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($script:installPath.Text.Trim()))
}

function Get-UnityCsayRoot {
    $selected = Get-SelectedInstallPath
    if ($selected -and (Get-InstalledVersion $selected) -eq $packageVersion) { return $selected }
    if ($Mode -eq 'Unity') { return $root }
}

function New-Label($Parent, [string]$Text, [int]$X, [int]$Y, [int]$Width, [int]$Height) {
    $label = [Windows.Forms.Label]::new()
    $label.Text = $Text
    $label.SetBounds($X, $Y, $Width, $Height)
    $label.Anchor = 'Top, Left, Right'
    $label.ForeColor = $secondary
    $Parent.Controls.Add($label)
    $label
}

function New-Button($Parent, [string]$Text, [int]$X, [int]$Y, [int]$Width) {
    $button = [Windows.Forms.Button]::new()
    $button.Text = $Text
    $button.SetBounds($X, $Y, $Width, 32)
    $button.Anchor = 'Top, Right'
    $Parent.Controls.Add($button)
    $button
}

function New-Action($Parent, [string]$Text) {
    $button = New-Button $Parent $Text 440 150 184
    $button.BackColor = $accent
    $button.ForeColor = [Drawing.Color]::White
    $button.FlatStyle = 'Flat'
    $button.FlatAppearance.BorderSize = 0
    $button
}

function Select-Folder($InputControl, [string]$Title) {
    try {
        $path = Select-CsayPath $Title $InputControl.Text.Trim() $window.Handle -Folder
        if ($path) { $InputControl.Text = $path }
    } catch {
        $status.Text = $_.Exception.Message
    }
}

$window = [Windows.Forms.Form]::new()
$window.Text = "Csay $packageVersion 安装与接入"
$window.StartPosition = 'CenterScreen'
$window.Icon = [Drawing.SystemIcons]::Application
$window.Font = [Drawing.Font]::new('Microsoft YaHei UI', 10)
$window.AutoScaleMode = 'Dpi'
$window.ClientSize = [Drawing.Size]::new(688, 484)
$window.MinimumSize = $window.Size
$window.BackColor = [Drawing.ColorTranslator]::FromHtml('#F5F8F7')

$title = New-Label $window 'Csay 安装与接入' 20 18 648 32
$title.ForeColor = $ink
$title.Font = [Drawing.Font]::new($window.Font.FontFamily, 17, [Drawing.FontStyle]::Bold)
$subtitle = New-Label $window "版本 $packageVersion" 22 54 644 22

$tabs = [Windows.Forms.TabControl]::new()
$tabs.SetBounds(20, 90, 648, 220)
$tabs.Anchor = 'Top, Left, Right'
$window.Controls.Add($tabs)

if ($hasInstaller) {
    $installPage = [Windows.Forms.TabPage]::new('安装或更新')
    $installPage.UseVisualStyleBackColor = $true
    $tabs.TabPages.Add($installPage)
    $null = New-Label $installPage '安装目录' 16 14 600 22
    $script:installPath = [Windows.Forms.ComboBox]::new()
    $script:installPath.SetBounds(16, 40, 508, 28)
    $script:installPath.Anchor = 'Top, Left, Right'
    $installPage.Controls.Add($script:installPath)
    $locations = @(Get-InstallLocations)
    if ($locations.Length) { $script:installPath.Items.AddRange([object[]]$locations) }
    $script:installPath.Text = if ($locations.Length) { $locations[0] } else { $defaultInstall }
    $installBrowse = New-Button $installPage '浏览…' 534 37 90
    $installInfo = New-Label $installPage '' 16 78 608 56
    $restoreAction = New-Button $installPage '恢复程序备份…' 16 150 156
    $restoreAction.Anchor = 'Top, Left'
    $installAction = New-Action $installPage '安装 Csay'
}

$unityPage = [Windows.Forms.TabPage]::new('Unity 工程')
$unityPage.UseVisualStyleBackColor = $true
$tabs.TabPages.Add($unityPage)
$null = New-Label $unityPage 'Unity 项目根目录' 16 14 600 22
$projectPath = [Windows.Forms.TextBox]::new()
$projectPath.SetBounds(16, 40, 508, 28)
$projectPath.Anchor = 'Top, Left, Right'
$unityPage.Controls.Add($projectPath)
if (Test-Path -LiteralPath $lastProjectFile -PathType Leaf) {
    $lastProject = [IO.File]::ReadAllText($lastProjectFile)
    if ($lastProject -and (Test-Path -LiteralPath $lastProject -PathType Container)) { $projectPath.Text = $lastProject }
}
$projectBrowse = New-Button $unityPage '浏览…' 534 37 90
$unityInfo = New-Label $unityPage '' 16 78 608 65
$restoreImporter = New-Button $unityPage '恢复导入器备份…' 16 150 168
$restoreImporter.Anchor = 'Top, Left'
$unityAction = New-Action $unityPage '接入 Unity'

$status = New-Label $window '操作记录' 20 320 648 22
$status.ForeColor = $ink
$progress = [Windows.Forms.ProgressBar]::new()
$progress.SetBounds(20, 346, 648, 8)
$progress.Anchor = 'Top, Left, Right'
$progress.Visible = $false
$window.Controls.Add($progress)
$log = [Windows.Forms.TextBox]::new()
$log.SetBounds(20, 360, 648, 104)
$log.Anchor = 'Top, Bottom, Left, Right'
$log.Multiline = $true
$log.ReadOnly = $true
$log.BackColor = [Drawing.Color]::White
$log.ScrollBars = 'Vertical'
$log.AccessibleName = '操作记录'
$window.Controls.Add($log)

function Update-SetupState {
    if ($script:operation) { return }
    if ($hasInstaller) {
        $installAction.Enabled = $false
        $restoreAction.Enabled = $false
        try {
            $selected = Get-SelectedInstallPath
            $installed = Get-InstalledVersion $selected
            if ($installed) {
                $installAction.Text = '覆盖安装 ' + $packageVersion
                $installInfo.Text = "已安装 Csay $installed。请先保存编辑内容。覆盖前会把旧程序文件备份到该目录的 backups。"
            } else {
                $installAction.Text = '安装 Csay ' + $packageVersion
                $installInfo.Text = '请选择空目录。安装后可从开始菜单打开 Csay 编辑器。'
            }
            $installAction.Enabled = [bool]$selected
            if ($selected) {
                $restoreAction.Enabled = Test-Path -LiteralPath (Join-Path $selected 'backups') -PathType Container
            }
        } catch {
            $installInfo.Text = '请输入有效的安装目录。'
        }
    }

    $unityAction.Enabled = $false
    $restoreImporter.Enabled = $false
    $unityAction.Text = '接入 Unity'
    try {
        $engine = Get-UnityCsayRoot
        if (-not $engine) {
            $unityInfo.Text = "请先在「安装或更新」中安装 Csay $packageVersion。"
            return
        }
        if (-not $projectPath.Text.Trim()) {
            $unityInfo.Text = '选择项目根目录后，将显示 Unity 版本和导入器状态。'
            return
        }
        $project = Get-CsayUnityProject ($projectPath.Text.Trim()) $engine
        $detail = switch ($project.Action) {
            'Install' { '尚未接入。将在 Assets/Editor 安装 Csay 导入器。' }
            'Update' { $unityAction.Text = '更新 Unity 导入器'; '已有不同的导入器。更新前会在项目 UserSettings 中备份旧文件。' }
            'Current' { $unityAction.Text = '更新 Csay 路径'; '导入器已是当前版本。可刷新此工程使用的 Csay 路径。' }
        }
        $unityInfo.Text = "Unity $($project.Version) · Csay $packageVersion`r`n$detail"
        $unityAction.Enabled = $true
        $settings = Join-Path $project.Path 'UserSettings'
        if (Test-Path -LiteralPath $settings -PathType Container) {
            $restoreImporter.Enabled = [bool](Get-ChildItem -LiteralPath $settings -Filter 'CsayImporter-*.cs.bak' -File | Select-Object -First 1)
        }
    } catch {
        $unityInfo.Text = $_.Exception.Message
    }
}

$worker = {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    try {
        if ($env:CSAY_SETUP_OPERATION -eq 'InstallCsay') {
            & $env:CSAY_SETUP_ENTRY -Prefix $env:CSAY_SETUP_TARGET -BackupExisting -KeepIntegration
        } elseif ($env:CSAY_SETUP_OPERATION -eq 'RestoreCsay') {
            & $env:CSAY_SETUP_ENTRY -Prefix $env:CSAY_SETUP_TARGET -RestoreBackup $env:CSAY_SETUP_BACKUP
        } elseif ($env:CSAY_SETUP_OPERATION -eq 'RestoreImporter') {
            & $env:CSAY_SETUP_ENTRY -ProjectPath $env:CSAY_SETUP_TARGET -RestoreBackup $env:CSAY_SETUP_BACKUP
        } else {
            & $env:CSAY_SETUP_ENTRY -ProjectPath $env:CSAY_SETUP_TARGET -UpdateImporter:($env:CSAY_SETUP_OPERATION -eq 'Update')
        }
        exit 0
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
}

function Start-SetupOperation([string]$Action, [string]$Entry, [string]$Target, [string]$Backup = '') {
    if ($script:operation) { return }
    $child = [Diagnostics.ProcessStartInfo]::new()
    $child.FileName = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($worker.ToString()))
    # Windows PowerShell 将 -EncodedCommand 的重定向错误流写成 CLIXML。
    $child.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -OutputFormat Text -Command &([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('$encoded'))))"
    $child.UseShellExecute = $false
    $child.CreateNoWindow = $true
    $child.RedirectStandardOutput = $true
    $child.RedirectStandardError = $true
    $child.StandardOutputEncoding = [Text.Encoding]::UTF8
    $child.StandardErrorEncoding = [Text.Encoding]::UTF8
    $child.EnvironmentVariables['CSAY_SETUP_OPERATION'] = $Action
    $child.EnvironmentVariables['CSAY_SETUP_ENTRY'] = $Entry
    $child.EnvironmentVariables['CSAY_SETUP_TARGET'] = $Target
    $child.EnvironmentVariables['CSAY_SETUP_BACKUP'] = $Backup
    try {
        $process = [Diagnostics.Process]::Start($child)
    } catch {
        $status.Text = '无法启动操作'
        $log.Text = $_.Exception.Message
        return
    }
    $script:operation = @{
        Process = $process; Action = $Action; Target = $Target
        Output = $process.StandardOutput.ReadLineAsync()
        ErrorOutput = $process.StandardError.ReadLineAsync()
    }
    $log.Clear()
    $log.AppendText($Target + [Environment]::NewLine)
    $status.Text = '正在处理…'
    $tabs.Enabled = $false
    $progress.Style = 'Marquee'
    $progress.Visible = $true
    $timer.Start()
}

function Read-OperationLog($Operation, [string]$Key, $Reader) {
    while ($Operation[$Key] -and $Operation[$Key].IsCompleted) {
        $line = $Operation[$Key].GetAwaiter().GetResult()
        if ($null -eq $line) { $Operation[$Key] = $null; return }
        $log.AppendText($line + [Environment]::NewLine)
        $Operation[$Key] = $Reader.ReadLineAsync()
    }
}

$timer = [Windows.Forms.Timer]::new()
$timer.Interval = 125
$timer.Add_Tick({
    $op = $script:operation
    if (-not $op) { return }
    Read-OperationLog $op 'Output' $op.Process.StandardOutput
    Read-OperationLog $op 'ErrorOutput' $op.Process.StandardError
    if (-not $op.Process.HasExited -or $op.Output -or $op.ErrorOutput) { return }
    $timer.Stop()
    $success = $op.Process.ExitCode -eq 0
    $op.Process.Dispose()
    $script:operation = $null
    $tabs.Enabled = $true
    $progress.Visible = $false
    if ($success) {
        if ($op.Action -eq 'InstallCsay') {
            $status.Text = '操作完成。可继续接入 Unity 工程。'
        } elseif ($op.Action -eq 'RestoreCsay') {
            $status.Text = '程序文件已恢复。'
        } elseif ($op.Action -eq 'RestoreImporter') {
            $status.Text = '导入器已恢复。回到 Unity 等待脚本编译。'
        } else {
            $status.Text = '接入完成。回到 Unity 等待脚本编译。'
            try {
                [IO.Directory]::CreateDirectory((Split-Path -Parent $lastProjectFile)) | Out-Null
                [IO.File]::WriteAllText($lastProjectFile, $op.Target)
            } catch {
                $log.AppendText('未能保存最近工程：' + $_.Exception.Message + [Environment]::NewLine)
            }
        }
    } else {
        $status.Text = '操作失败。请查看下方记录。'
    }
    Update-SetupState
})

if ($hasInstaller) {
    $script:installPath.Add_TextChanged({ Update-SetupState })
    $installBrowse.Add_Click({ Select-Folder $script:installPath '选择 Csay 安装目录' })
    $installAction.Add_Click({ Start-SetupOperation 'InstallCsay' $installer (Get-SelectedInstallPath) })
    $restoreAction.Add_Click({
        $target = Get-SelectedInstallPath
        try {
            $backup = Select-CsayPath '选择要恢复的 Csay 程序备份目录' (Join-Path $target 'backups') $window.Handle -Folder
        } catch {
            $status.Text = $_.Exception.Message
            return
        }
        if (-not $backup) { return }
        $answer = [Windows.Forms.MessageBox]::Show($window, "将从以下备份恢复程序文件。当前程序文件会另存为新备份。`r`n`r`n$backup", '恢复 Csay', 'OKCancel', 'Question')
        if ($answer -eq 'OK') { Start-SetupOperation 'RestoreCsay' $installer $target $backup }
    })
}
$projectPath.Add_TextChanged({ Update-SetupState })
$projectBrowse.Add_Click({ Select-Folder $projectPath '选择含 Assets 和 ProjectSettings 的 Unity 项目根目录' })
$restoreImporter.Add_Click({
    try {
        $engine = Get-UnityCsayRoot
        $project = Get-CsayUnityProject ($projectPath.Text.Trim()) $engine
        $backupTypes = @{ 'Csay 导入器备份' = 'CsayImporter-*.cs.bak' }
        $backup = Select-CsayPath '选择要恢复的 Unity 导入器备份' (Join-Path $project.Path 'UserSettings') $window.Handle -FileTypes $backupTypes
        if (-not $backup) { return }
        $answer = [Windows.Forms.MessageBox]::Show($window, "将恢复以下导入器，当前导入器会另存为新备份。`r`n`r`n$backup", '恢复 Unity 导入器', 'OKCancel', 'Question')
        if ($answer -eq 'OK') { Start-SetupOperation 'RestoreImporter' (Join-Path $engine 'tools\unity-setup.ps1') $project.Path $backup }
    } catch {
        $status.Text = $_.Exception.Message
    }
})
$unityAction.Add_Click({
    try {
        $engine = Get-UnityCsayRoot
        $project = Get-CsayUnityProject ($projectPath.Text.Trim()) $engine
        Start-SetupOperation $project.Action (Join-Path $engine 'tools\unity-setup.ps1') $project.Path
    } catch {
        $status.Text = $_.Exception.Message
    }
})
$tabs.Add_SelectedIndexChanged({
    $window.AcceptButton = if ($tabs.SelectedTab -eq $unityPage) { $unityAction } else { $installAction }
})
$window.Add_FormClosing({
    param($sender, $event)
    if ($script:operation) { $event.Cancel = $true; $status.Text = '操作进行中，完成后可关闭窗口。' }
})
if ($Mode -eq 'Unity' -or -not $hasInstaller) { $tabs.SelectedTab = $unityPage }
$window.AcceptButton = if ($tabs.SelectedTab -eq $unityPage) { $unityAction } else { $installAction }
Update-SetupState
try {
    $null = $window.ShowDialog()
} finally {
    $timer.Dispose()
    $window.Dispose()
}
