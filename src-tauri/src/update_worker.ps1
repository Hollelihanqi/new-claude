# Packaged with PathMux. Only the signed package staged by the parent is accepted.
$ErrorActionPreference = 'Stop'
$package = $env:PM_UPDATE_PACKAGE
$target = $env:PM_UPDATE_APP
$version = $env:PM_UPDATE_VERSION
$expected = $env:PM_UPDATE_DIGEST
$parentApp = [Diagnostics.Process]::GetProcessById([int]$env:PM_UPDATE_PARENT)
$null = $parentApp.Handle
foreach ($key in 'PACKAGE','APP','VERSION','DIGEST','PARENT') {
    [Environment]::SetEnvironmentVariable("PM_UPDATE_$key", $null, 'Process')
}
$folder = [IO.Path]::GetDirectoryName($package)
if ([IO.Path]::GetFileName($folder) -notlike 'PathMux-update-*' -or
    [IO.Path]::GetFileName($package) -notin 'update.msi','update.exe') { throw 'Invalid update file' }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$window = New-Object Windows.Forms.Form
$window.Text = "PathMux · 更新到 $version"
$window.StartPosition = 'CenterScreen'
$window.FormBorderStyle = 'FixedDialog'
$window.AutoScaleMode = 'Dpi'
$window.ControlBox = $false
$window.ClientSize = New-Object Drawing.Size(440, 142)
$window.BackColor = [Drawing.Color]::White
$window.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
$title = New-Object Windows.Forms.Label
$title.SetBounds(24, 18, 394, 30)
$title.Font = New-Object Drawing.Font($window.Font.FontFamily, 12, [Drawing.FontStyle]::Bold)
$bar = New-Object Windows.Forms.ProgressBar
$bar.SetBounds(24, 59, 392, 12)
$bar.Style = 'Marquee'
$bar.MarqueeAnimationSpeed = 25
$detail = New-Object Windows.Forms.Label
$detail.SetBounds(24, 87, 394, 49)
$detail.ForeColor = [Drawing.Color]::FromArgb(70, 83, 102)
$window.Controls.AddRange(@($title, $bar, $detail))
function Show-Phase([string]$heading, [string]$hint) {
    $title.Text = $heading
    $detail.Text = $hint
    $window.Refresh()
    [Windows.Forms.Application]::DoEvents()
}
function Wait-Responsive([int]$milliseconds) {
    [Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds $milliseconds
}
$committed = $false
$installed = $false
$lock = $null
try {
    # Keep the verified file read-only until the installation has finished.
    $lock = [IO.File]::Open($package, 'Open', 'Read', 'Read')
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = [BitConverter]::ToString($sha.ComputeHash($lock)).Replace('-', '')
    } finally {
        $sha.Dispose()
    }
    if ($digest -ne $expected) { throw '安装包发生变化。' }
    $window.Show()
    Show-Phase '更新包已验证' '正在等待 PathMux 关闭，准备安装新版。'
    [Console]::Out.WriteLine('READY')
    [Console]::Out.Flush()
    if ([Console]::In.ReadLine() -ne 'INSTALL') { return }
    $committed = $true
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!$parentApp.WaitForExit(100)) {
        [Windows.Forms.Application]::DoEvents()
        if ($timer.Elapsed.TotalSeconds -gt 45) { throw '原应用没有正常退出，已取消安装。' }
    }
    Show-Phase "正在安装 PathMux $version" '如有系统确认窗口，请允许安装。完成后将自动重新打开。'
    $timer.Restart()
    if ([IO.Path]::GetExtension($package) -eq '.msi') {
        $installer = Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList @('/i', ('"' + $package + '"'), '/passive', '/norestart') -PassThru
    } else {
        $installer = Start-Process -FilePath $package -ArgumentList '/P','/UPDATE' -PassThru
    }
    while (!$installer.WaitForExit(120)) { [Windows.Forms.Application]::DoEvents() }
    switch ($installer.ExitCode) {
        0 {}
        1602 { throw '安装已取消。' }
        3010 { throw '系统需要重启才能完成安装。请在重启后打开 PathMux。' }
        default { throw "安装程序退出码 $($installer.ExitCode)。" }
    }
    $actual = [Diagnostics.FileVersionInfo]::GetVersionInfo($target)
    $found = "$($actual.FileMajorPart).$($actual.FileMinorPart).$($actual.FileBuildPart)"
    if ($found -ne $version) { throw "版本核对失败。目标 $version，当前 $found。" }
    $installed = $true
    while ($timer.ElapsedMilliseconds -lt 1000) { Wait-Responsive 50 }
    $bar.Style = 'Continuous'
    $bar.Value = 100
    Show-Phase '安装完成，正在重新打开' "已核对版本 $version，正在等待主窗口。"
    # Request the normal desktop launch, never run the application under the installer.
    Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList ('"' + $target + '"')
    $timer.Restart()
    do {
        Wait-Responsive 200
        $running = Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($target)) -ErrorAction SilentlyContinue |
            Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -eq $target } | Select-Object -First 1
        if ($running) { break }
    } while ($timer.Elapsed.TotalSeconds -lt 40)
    if (!$running) { throw '未检测到主窗口，请从开始菜单打开 PathMux。' }
} catch {
    if ($committed) {
        $caption = if ($installed) { '新版已安装' } else { '更新未完成' }
        $window.Hide()
        [void][Windows.Forms.MessageBox]::Show($_.Exception.Message, "PathMux · $caption", 'OK', 'Warning')
    }
} finally {
    if ($lock) { $lock.Dispose() }
    $window.Dispose()
    if ($committed) {
        [IO.File]::Delete($package)
        [IO.Directory]::Delete($folder, $false)
    }
}
