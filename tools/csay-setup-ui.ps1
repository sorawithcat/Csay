[CmdletBinding()]
param([ValidateSet('Install', 'Unity')][string]$Mode = 'Install')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
. (Join-Path $PSScriptRoot 'unity-project.ps1')
. (Join-Path $PSScriptRoot 'windows-path-dialog.ps1')
$backupScript = Join-Path $PSScriptRoot 'csay-backups.ps1'
. $backupScript

$root = Split-Path -Parent $PSScriptRoot
$installer = Join-Path $root 'install.ps1'
$hasInstaller = Test-Path -LiteralPath $installer -PathType Leaf
$packageVersion = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$defaultInstall = Join-Path $env:LOCALAPPDATA 'Csay'
$lastProjectFile = Join-Path $env:LOCALAPPDATA 'CsaySetup\last-unity.txt'
$lastInstallFile = Join-Path $env:LOCALAPPDATA 'CsaySetup\last-install.txt'
$script:operation = $null
$script:installPath = $null
$script:detectedInstall = ''
$script:suggestedBackup = ''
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
    if (Test-Path -LiteralPath $lastInstallFile -PathType Leaf) {
        $locations += [IO.File]::ReadAllText($lastInstallFile).Trim()
    }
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

function Get-SetupDirectories {
    $target = Get-SelectedInstallPath
    if (-not $target -or -not $installControls.BackupPath.Text.Trim()) { return }
    $directory = [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($installControls.BackupPath.Text.Trim()))
    $installed = Get-InstalledVersion $target
    $owner = if ($installed -or -not $script:detectedInstall) { $target } else { $script:detectedInstall }
    $previousBackup = Get-CsayProgramBackupDirectory $owner
    $canMove = -not $installed -and [bool]$script:detectedInstall
    $backupChanged = $previousBackup.TrimEnd('\') -ine $directory.TrimEnd('\')
    @{
        Target = $target
        Installed = $installed
        Retained = -not $installed -and (Get-CsayInstallSettings $target).uninstalled -eq $true
        BackupDirectory = $directory
        PreviousPrefix = $script:detectedInstall
        CanMigrateInstall = $canMove
        BackupChanged = $backupChanged
        MigrateInstall = $canMove -and $installControls.MoveInstall.Checked
        MigrateBackups = $backupChanged -and $installControls.MoveBackups.Checked
    }
}

function Suggest-SetupBackupDirectory {
    if ($installControls.BackupPath.Text -and $installControls.BackupPath.Text -ine $script:suggestedBackup) { return }
    $target = Get-SelectedInstallPath
    if (-not $target) { return }
    $suggestion = Get-CsayProgramBackupDirectory $target
    if ($script:detectedInstall -and -not (Get-InstalledVersion $target)) {
        $previous = Get-CsayProgramBackupDirectory $script:detectedInstall
        if ($previous -ine (Join-Path $script:detectedInstall 'backups')) { $suggestion = $previous }
    }
    $script:suggestedBackup = $suggestion
    $installControls.BackupPath.Text = $suggestion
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

function New-SetupButton([string]$Text, [int]$Width) {
    $button = [Windows.Forms.Button]::new()
    $button.Text = $Text
    $button.MinimumSize = [Drawing.Size]::new($Width, 32)
    $button.AutoSize = $true
    $button.AutoSizeMode = 'GrowAndShrink'
    $button.Margin = [Windows.Forms.Padding]::new(0)
    $button
}

function New-SetupPage([string]$Title, [string]$PathLabel, $PathInput, [string]$RestoreLabel, [string]$ActionLabel, [switch]$Program) {
    $page = [Windows.Forms.TabPage]::new($Title)
    $page.UseVisualStyleBackColor = $true
    $page.AutoScroll = $true

    $layout = [Windows.Forms.TableLayoutPanel]::new()
    $layout.Dock = 'Top'
    $layout.AutoSize = $true
    $layout.AutoSizeMode = 'GrowAndShrink'
    $layout.Padding = [Windows.Forms.Padding]::new(16, 14, 16, 12)
    $layout.ColumnCount = 2
    $layout.RowCount = if ($Program) { 6 } else { 5 }
    $null = $layout.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('Percent', 100))
    $null = $layout.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('AutoSize'))
    $null = $layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize'))
    if ($Program) { $null = $layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize')) }
    $null = $layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize'))
    $null = $layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize'))
    $null = $layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize'))
    $null = $layout.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize'))

    $label = [Windows.Forms.Label]::new()
    $label.Text = $PathLabel
    $label.ForeColor = $secondary
    $label.AutoSize = $true
    $label.Margin = [Windows.Forms.Padding]::new(0, 0, 0, 6)
    $layout.Controls.Add($label, 0, 0)
    $layout.SetColumnSpan($label, 2)

    $PathInput.Anchor = 'Left, Right'
    $PathInput.Margin = [Windows.Forms.Padding]::new(0, 0, 10, 0)
    $layout.Controls.Add($PathInput, 0, 1)
    $browse = New-SetupButton '浏览…' 90
    $layout.Controls.Add($browse, 1, 1)

    $directories = @{}
    $infoRow = 2
    if ($Program) {
        $options = [Windows.Forms.TableLayoutPanel]::new()
        $options.Dock = 'Fill'
        $options.AutoSize = $true
        $options.AutoSizeMode = 'GrowAndShrink'
        $options.ColumnCount = 2
        $options.Margin = [Windows.Forms.Padding]::new(0, 8, 0, 0)
        $null = $options.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('Percent', 100))
        $null = $options.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('AutoSize'))
        $backupLabel = [Windows.Forms.Label]::new()
        $backupLabel.Text = '备份目录'
        $backupLabel.AutoSize = $true
        $backupLabel.ForeColor = $secondary
        $backupLabel.Margin = [Windows.Forms.Padding]::new(0)
        $options.Controls.Add($backupLabel, 0, 0)
        $backupPath = [Windows.Forms.TextBox]::new()
        $backupPath.Anchor = 'Left, Right'
        $backupPath.Margin = [Windows.Forms.Padding]::new(0, 0, 10, 0)
        $backupPath.AccessibleName = '备份目录'
        $options.Controls.Add($backupPath, 0, 1)
        $backupBrowse = New-SetupButton '浏览…' 90
        $options.Controls.Add($backupBrowse, 1, 1)
        $choices = [Windows.Forms.FlowLayoutPanel]::new()
        $choices.AutoSize = $true
        $choices.AutoSizeMode = 'GrowAndShrink'
        $choices.Dock = 'Fill'
        $choices.WrapContents = $false
        $choices.Margin = [Windows.Forms.Padding]::new(0, 4, 0, 0)
        $moveInstall = [Windows.Forms.CheckBox]::new()
        $moveInstall.Text = '迁移旧安装'
        $moveInstall.Checked = $true
        $moveInstall.AutoSize = $true
        $moveBackups = [Windows.Forms.CheckBox]::new()
        $moveBackups.Text = '迁移旧备份'
        $moveBackups.Checked = $true
        $moveBackups.AutoSize = $true
        $applyBackups = New-SetupButton '应用备份目录' 116
        $choices.Controls.AddRange(@($moveInstall, $moveBackups, $applyBackups))
        $options.Controls.Add($choices, 0, 2)
        $options.SetColumnSpan($choices, 2)
        $layout.Controls.Add($options, 0, 2)
        $layout.SetColumnSpan($options, 2)
        $infoRow = 3
        $directories = @{ BackupPath = $backupPath; BackupBrowse = $backupBrowse; MoveInstall = $moveInstall; MoveBackups = $moveBackups; ApplyBackups = $applyBackups }
    }

    $info = [Windows.Forms.Label]::new()
    $info.ForeColor = $secondary
    $info.AutoSize = $true
    $info.MaximumSize = [Drawing.Size]::new(580, 0)
    $info.Margin = [Windows.Forms.Padding]::new(0, 8, 0, 8)
    $layout.Controls.Add($info, 0, $infoRow)
    $layout.SetColumnSpan($info, 2)
    $layout.Tag = $info
    $layout.Add_SizeChanged({
        param($sender, $event)
        $width = $sender.ClientSize.Width - $sender.Padding.Horizontal
        if ($width -gt 0 -and $sender.Tag.MaximumSize.Width -ne $width) {
            $sender.Tag.MaximumSize = [Drawing.Size]::new($width, 0)
        }
    })

    $backup = [Windows.Forms.CheckBox]::new()
    $backup.Text = '操作前保留当前版本的备份'
    $backup.Checked = $true
    $backup.AutoSize = $true
    $backup.Margin = [Windows.Forms.Padding]::new(0, 0, 0, 10)
    $layout.Controls.Add($backup, 0, ($infoRow + 1))
    $layout.SetColumnSpan($backup, 2)

    $actions = [Windows.Forms.TableLayoutPanel]::new()
    $actions.AutoSize = $true
    $actions.AutoSizeMode = 'GrowAndShrink'
    $actions.Dock = 'Fill'
    $actions.Margin = [Windows.Forms.Padding]::new(0)
    $actions.ColumnCount = 4
    $actions.RowCount = 1
    $null = $actions.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('AutoSize'))
    $null = $actions.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('AutoSize'))
    $null = $actions.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('Percent', 100))
    $null = $actions.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('AutoSize'))
    $null = $actions.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize'))
    $restore = New-SetupButton $RestoreLabel 168
    $clear = New-SetupButton '清理全部备份…' 132
    $clear.Margin = [Windows.Forms.Padding]::new(8, 0, 0, 0)
    $action = New-SetupButton $ActionLabel 184
    $action.BackColor = $accent
    $action.ForeColor = [Drawing.Color]::White
    $action.FlatStyle = 'Flat'
    $action.FlatAppearance.BorderSize = 0
    $actions.Controls.Add($restore, 0, 0)
    $actions.Controls.Add($clear, 1, 0)
    $actions.Controls.Add($action, 3, 0)
    $layout.Controls.Add($actions, 0, ($infoRow + 2))
    $layout.SetColumnSpan($actions, 2)

    $page.Controls.Add($layout)
    @{ Page = $page; Browse = $browse; Info = $info; Backup = $backup; Restore = $restore; Clear = $clear; Action = $action } + $directories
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
$extraHeight = if ($hasInstaller) { 80 } else { 0 }
$window.ClientSize = [Drawing.Size]::new(688, (512 + [Math]::Max(0, $extraHeight - 38)))
$window.MinimumSize = $window.Size
$window.BackColor = [Drawing.ColorTranslator]::FromHtml('#F5F8F7')

$title = New-Label $window 'Csay 安装与接入' 20 18 648 32
$title.ForeColor = $ink
$title.Font = [Drawing.Font]::new($window.Font.FontFamily, 17, [Drawing.FontStyle]::Bold)
$subtitle = New-Label $window "版本 $packageVersion" 22 54 644 22

$tabs = [Windows.Forms.TabControl]::new()
$tabs.SetBounds(20, 90, 648, (248 + $extraHeight))
$tabs.Anchor = 'Top, Left, Right'
$window.Controls.Add($tabs)

if ($hasInstaller) {
    $script:installPath = [Windows.Forms.ComboBox]::new()
    $locations = @(Get-InstallLocations)
    if ($locations.Length) { $script:detectedInstall = $locations[0] }
    if ($locations.Length) { $script:installPath.Items.AddRange([object[]]$locations) }
    $script:installPath.Text = if ($locations.Length) { $locations[0] } else { $defaultInstall }
    $installControls = New-SetupPage '安装或更新' '安装目录' $script:installPath '恢复程序备份…' '安装 Csay' -Program
    $tabs.TabPages.Add($installControls.Page)
    $installBrowse = $installControls.Browse
    $installInfo = $installControls.Info
    $restoreAction = $installControls.Restore
    $installAction = $installControls.Action
    Suggest-SetupBackupDirectory
}

$projectPath = [Windows.Forms.TextBox]::new()
if (Test-Path -LiteralPath $lastProjectFile -PathType Leaf) {
    $lastProject = [IO.File]::ReadAllText($lastProjectFile)
    if ($lastProject -and (Test-Path -LiteralPath $lastProject -PathType Container)) { $projectPath.Text = $lastProject }
}
$unityControls = New-SetupPage 'Unity 工程' 'Unity 项目根目录' $projectPath '恢复导入器备份…' '接入 Unity'
$unityPage = $unityControls.Page
$tabs.TabPages.Add($unityPage)
$projectBrowse = $unityControls.Browse
$unityInfo = $unityControls.Info
$restoreImporter = $unityControls.Restore
$unityAction = $unityControls.Action

$status = New-Label $window '操作记录' 20 (348 + $extraHeight) 648 22
$status.ForeColor = $ink
$progress = [Windows.Forms.ProgressBar]::new()
$progress.SetBounds(20, (374 + $extraHeight), 648, 8)
$progress.Anchor = 'Top, Left, Right'
$progress.Visible = $false
$window.Controls.Add($progress)
$log = [Windows.Forms.TextBox]::new()
$log.SetBounds(20, (388 + $extraHeight), 648, (104 - [Math]::Min(38, $extraHeight)))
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
        $installControls.Backup.Enabled = $false
        $installControls.Clear.Enabled = $false
        $installControls.MoveInstall.Enabled = $false
        $installControls.MoveBackups.Enabled = $false
        $installControls.ApplyBackups.Enabled = $false
        try {
            $choices = Get-SetupDirectories
            if (-not $choices) { $installInfo.Text = '请选择安装目录和备份目录。' }
            $selected = $choices.Target
            $installed = $choices.Installed
            if ($installed) {
                $installAction.Text = '覆盖安装 ' + $packageVersion
                $installInfo.Text = "已安装 Csay $installed。覆盖安装会沿用当前的系统集成设置。"
                $installControls.Backup.Enabled = $true
            } elseif ($choices.CanMigrateInstall) {
                $installAction.Text = '安装到新目录'
                $installInfo.Text = "原安装：$($choices.PreviousPrefix)"
                $installControls.Backup.Enabled = $true
            } elseif ($choices) {
                $installAction.Text = '安装 Csay ' + $packageVersion
                $installInfo.Text = if ($choices.Retained) {
                    '此目录保留了上次卸载前的数据，可重新安装。'
                } else { '请选择空目录。安装后可从开始菜单打开 Csay 编辑器。' }
            }
            $installAction.Enabled = [bool]$choices
            $installControls.MoveInstall.Enabled = [bool]$choices.CanMigrateInstall
            $installControls.MoveBackups.Enabled = $choices.BackupChanged -and ($installed -or $choices.CanMigrateInstall)
            $installControls.ApplyBackups.Enabled = [bool]$installed -and $choices.BackupChanged
            $programBackups = @(Get-CsayBackupItems $selected 'Program' $choices.BackupDirectory)
            $restoreAction.Enabled = [bool]($programBackups | Where-Object {
                Test-Path -LiteralPath (Join-Path $_.FullName 'bin\csay.cmd') -PathType Leaf
            } | Select-Object -First 1)
            $installControls.Clear.Enabled = $programBackups.Count -gt 0
        } catch {
            $installInfo.Text = '请输入有效的安装目录和备份目录。'
        }
    }

    $unityAction.Enabled = $false
    $restoreImporter.Enabled = $false
    $unityControls.Backup.Enabled = $false
    $unityControls.Clear.Enabled = $false
    $unityAction.Text = '接入 Unity'
    try {
        $engine = Get-UnityCsayRoot
        $project = $null
        if ($projectPath.Text.Trim()) {
            $inspectionRoot = if ($engine) { $engine } else { $root }
            $project = Get-CsayUnityProject ($projectPath.Text.Trim()) $inspectionRoot
            $hasImporterBackups = @(Get-CsayBackupItems $project.Path 'Unity').Count -gt 0
            $unityControls.Clear.Enabled = $hasImporterBackups
        }
        if ($project -and $project.Action -eq 'Package') {
            if ($project.HasLegacyImporter) {
                $unityInfo.Text = "Unity $($project.Version) · Csay Unity 包将在 Unity 中自动迁移旧导入器。若 Unity 无法完成脚本编译，可关闭工程后在这里备份并移除旧导入器。"
                $unityAction.Text = '备份并移除旧导入器'
                $unityAction.Enabled = $true
            } else {
                $unityInfo.Text = "Unity $($project.Version) · Csay 由 Package Manager 管理。请在 Unity 中更新。"
            }
            return
        }
        if (-not $engine) {
            $unityInfo.Text = "请先在「安装或更新」中安装 Csay $packageVersion。"
            return
        }
        if (-not $projectPath.Text.Trim()) {
            $unityInfo.Text = '选择项目根目录后，将显示 Unity 版本和导入器状态。'
            return
        }
        $detail = switch ($project.Action) {
            'Install' { '尚未接入。将在 Assets/Editor 安装 Csay 导入器。' }
            'Update' { $unityAction.Text = '更新 Unity 导入器'; '已有不同版本的导入器。' }
            'Current' { $unityAction.Text = '更新 Csay 路径'; '导入器已是当前版本。可刷新此工程使用的 Csay 路径。' }
        }
        $unityInfo.Text = "Unity $($project.Version) · Csay $packageVersion`r`n$detail"
        $unityAction.Enabled = $true
        $restoreImporter.Enabled = $hasImporterBackups
        $unityControls.Backup.Enabled = $project.Action -eq 'Update' -or ($restoreImporter.Enabled -and $project.Action -eq 'Current')
    } catch {
        $unityInfo.Text = $_.Exception.Message
    }
}

$worker = {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    try {
        $makeBackup = $env:CSAY_SETUP_CREATE_BACKUP -eq '1'
        $backupOptions = @{}
        if (-not $makeBackup) { $backupOptions.SkipBackup = $true }
        $directories = if ($env:CSAY_SETUP_DIRECTORIES) { ConvertFrom-Json -InputObject $env:CSAY_SETUP_DIRECTORIES }
        if ($env:CSAY_SETUP_OPERATION -eq 'InstallCsay') {
            & $env:CSAY_SETUP_ENTRY -Prefix $env:CSAY_SETUP_TARGET -BackupExisting:$makeBackup -KeepIntegration `
                -BackupDirectory $directories.BackupDirectory -PreviousPrefix $directories.PreviousPrefix `
                -MigrateInstall:([bool]$directories.MigrateInstall) -MigrateBackups:([bool]$directories.MigrateBackups)
        } elseif ($env:CSAY_SETUP_OPERATION -eq 'ConfigureBackups') {
            & $env:CSAY_SETUP_ENTRY -Prefix $env:CSAY_SETUP_TARGET -ConfigureBackups `
                -BackupDirectory $directories.BackupDirectory -MigrateBackups:([bool]$directories.MigrateBackups)
        } elseif ($env:CSAY_SETUP_OPERATION -eq 'RestoreCsay') {
            & $env:CSAY_SETUP_ENTRY -Prefix $env:CSAY_SETUP_TARGET -RestoreBackup $env:CSAY_SETUP_BACKUP `
                -BackupDirectory $directories.BackupDirectory @backupOptions
        } elseif ($env:CSAY_SETUP_OPERATION -eq 'RestoreImporter') {
            & $env:CSAY_SETUP_ENTRY -ProjectPath $env:CSAY_SETUP_TARGET -RestoreBackup $env:CSAY_SETUP_BACKUP @backupOptions
        } elseif ($env:CSAY_SETUP_OPERATION -eq 'RemoveLegacyImporter') {
            & $env:CSAY_SETUP_ENTRY -ProjectPath $env:CSAY_SETUP_TARGET -RemoveLegacyImporter
        } elseif ($env:CSAY_SETUP_OPERATION -in @('ClearProgramBackups', 'ClearUnityBackups')) {
            . $env:CSAY_SETUP_ENTRY
            $kind = if ($env:CSAY_SETUP_OPERATION -eq 'ClearProgramBackups') { 'Program' } else { 'Unity' }
            $names = ConvertFrom-Json -InputObject $env:CSAY_SETUP_BACKUP
            Clear-CsayBackups -Target $env:CSAY_SETUP_TARGET -Kind $kind -Names $names -BackupDirectory $directories.BackupDirectory
        } else {
            & $env:CSAY_SETUP_ENTRY -ProjectPath $env:CSAY_SETUP_TARGET -UpdateImporter:($env:CSAY_SETUP_OPERATION -eq 'Update') @backupOptions
        }
        exit 0
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1
    }
}

function Start-SetupOperation([string]$Action, [string]$Entry, [string]$Target, [string]$Backup = '', [bool]$CreateBackup = $true, [hashtable]$Directories) {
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
    $child.EnvironmentVariables['CSAY_SETUP_CREATE_BACKUP'] = if ($CreateBackup) { '1' } else { '0' }
    $child.EnvironmentVariables['CSAY_SETUP_DIRECTORIES'] = if ($Directories) { ConvertTo-Json -InputObject $Directories -Compress } else { '' }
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

function Request-BackupCleanup([string]$Target, [string]$Kind, [hashtable]$Directories) {
    $items = @(Get-CsayBackupItems $Target $Kind $Directories.BackupDirectory)
    if (-not $items.Count) {
        Update-SetupState
        return
    }
    $label = if ($Kind -eq 'Program') { '程序' } else { 'Unity 导入器' }
    $operation = if ($Kind -eq 'Program') { 'ClearProgramBackups' } else { 'ClearUnityBackups' }
    $directory = Split-Path -Parent $items[0].FullName
    $message = "将永久删除以下位置中的 $($items.Count) 份 $label 备份：`r`n`r`n$directory"
    $answer = [Windows.Forms.MessageBox]::Show($window, $message, '清理全部备份', 'OKCancel', 'Warning', 'Button2')
    if ($answer -ne 'OK') { return }
    $names = ConvertTo-Json -InputObject @($items.Name) -Compress
    Start-SetupOperation $operation $backupScript $Target $names -Directories $Directories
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
            $script:detectedInstall = $op.Target
            try {
                [IO.Directory]::CreateDirectory((Split-Path -Parent $lastInstallFile)) | Out-Null
                [IO.File]::WriteAllText($lastInstallFile, $op.Target)
            } catch {
                $log.AppendText('未能记住安装目录：' + $_.Exception.Message + [Environment]::NewLine)
            }
        } elseif ($op.Action -eq 'ConfigureBackups') {
            $status.Text = '备份目录已更新。'
        } elseif ($op.Action -eq 'RestoreCsay') {
            $status.Text = '程序文件已恢复。'
        } elseif ($op.Action -eq 'RestoreImporter') {
            $status.Text = '导入器已恢复。回到 Unity 等待脚本编译。'
        } elseif ($op.Action -eq 'RemoveLegacyImporter') {
            $status.Text = '旧导入器已移除。重新打开 Unity 工程以完成迁移。'
        } elseif ($op.Action -in @('ClearProgramBackups', 'ClearUnityBackups')) {
            $status.Text = '备份清理完成。'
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
    $script:installPath.Add_TextChanged({
        try {
            $selected = Get-SelectedInstallPath
            if (Get-InstalledVersion $selected) { $script:detectedInstall = $selected }
            Suggest-SetupBackupDirectory
        } catch {}
        Update-SetupState
    })
    $installControls.BackupPath.Add_TextChanged({ Update-SetupState })
    $installBrowse.Add_Click({ Select-Folder $script:installPath '选择 Csay 安装目录' })
    $installControls.BackupBrowse.Add_Click({ Select-Folder $installControls.BackupPath '选择 Csay 备份目录' })
    $installControls.ApplyBackups.Add_Click({
        $choices = Get-SetupDirectories
        Start-SetupOperation 'ConfigureBackups' $installer $choices.Target -Directories $choices
    })
    $installAction.Add_Click({
        $choices = Get-SetupDirectories
        Start-SetupOperation 'InstallCsay' $installer $choices.Target -CreateBackup $installControls.Backup.Checked -Directories $choices
    })
    $installControls.Clear.Add_Click({
        try {
            $choices = Get-SetupDirectories
            Request-BackupCleanup $choices.Target 'Program' $choices
        }
        catch { $status.Text = $_.Exception.Message }
    })
    $restoreAction.Add_Click({
        try {
            $choices = Get-SetupDirectories
            $backup = Select-CsayPath '选择要恢复的 Csay 程序备份目录' $choices.BackupDirectory $window.Handle -Folder
        } catch {
            $status.Text = $_.Exception.Message
            return
        }
        if (-not $backup) { return }
        $answer = [Windows.Forms.MessageBox]::Show($window, "将从以下备份恢复程序文件：`r`n`r`n$backup", '恢复 Csay', 'OKCancel', 'Question')
        if ($answer -eq 'OK') {
            Start-SetupOperation 'RestoreCsay' $installer $choices.Target $backup -CreateBackup $installControls.Backup.Checked -Directories $choices
        }
    })
}
$projectPath.Add_TextChanged({ Update-SetupState })
$projectBrowse.Add_Click({ Select-Folder $projectPath '选择含 Assets 和 ProjectSettings 的 Unity 项目根目录' })
$unityControls.Clear.Add_Click({
    try {
        $project = Get-CsayUnityProject ($projectPath.Text.Trim()) $root
        Request-BackupCleanup $project.Path 'Unity'
    } catch {
        $status.Text = $_.Exception.Message
    }
})
$restoreImporter.Add_Click({
    try {
        $engine = Get-UnityCsayRoot
        $project = Get-CsayUnityProject ($projectPath.Text.Trim()) $engine
        $backupTypes = @{ 'Csay 导入器备份' = 'CsayImporter-*.cs.bak' }
        $backup = Select-CsayPath '选择要恢复的 Unity 导入器备份' (Join-Path $project.Path 'UserSettings') $window.Handle -FileTypes $backupTypes
        if (-not $backup) { return }
        $answer = [Windows.Forms.MessageBox]::Show($window, "将恢复以下导入器备份：`r`n`r`n$backup", '恢复 Unity 导入器', 'OKCancel', 'Question')
        if ($answer -eq 'OK') {
            Start-SetupOperation 'RestoreImporter' (Join-Path $engine 'tools\unity-setup.ps1') $project.Path $backup -CreateBackup $unityControls.Backup.Checked
        }
    } catch {
        $status.Text = $_.Exception.Message
    }
})
$unityAction.Add_Click({
    try {
        $engine = Get-UnityCsayRoot
        $inspectionRoot = if ($engine) { $engine } else { $root }
        $project = Get-CsayUnityProject ($projectPath.Text.Trim()) $inspectionRoot
        if ($project.Action -eq 'Package') {
            if ($project.HasLegacyImporter) {
                Start-SetupOperation 'RemoveLegacyImporter' (Join-Path $PSScriptRoot 'unity-setup.ps1') $project.Path
            }
            return
        }
        Start-SetupOperation $project.Action (Join-Path $engine 'tools\unity-setup.ps1') $project.Path -CreateBackup $unityControls.Backup.Checked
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
