param([switch]$Remove, [switch]$IPad)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $project 'start.ps1'
if ($IPad) { $launcher = Join-Path $project 'start-ipad.ps1' }
$startup = [Environment]::GetFolderPath('Startup')
if (-not $startup -or -not (Test-Path -LiteralPath $startup)) { throw 'The Windows user Startup folder is unavailable.' }
$shortcutPath = Join-Path $startup 'Undertow Local Album.lnk'
if ($IPad) { $shortcutPath = Join-Path $startup 'Undertow iPad Album.lnk' }
$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shell = New-Object -ComObject WScript.Shell
if (Test-Path -LiteralPath $shortcutPath) {
    $existing = $shell.CreateShortcut($shortcutPath)
    if ($existing.TargetPath -ine $powerShell -or -not $existing.Arguments.Contains('"' + $launcher + '"')) {
        throw 'An unrelated shortcut has the same name. It was left unchanged.'
    }
}
if ($Remove) {
    if (Test-Path -LiteralPath $shortcutPath) { Remove-Item -LiteralPath $shortcutPath }
    Write-Output 'Undertow login startup removed. The album can still be opened with the launcher.'
    exit 0
}
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $powerShell
$shortcut.Arguments = '-NoLogo -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $launcher + '" -Background'
$shortcut.WorkingDirectory = $project
$shortcut.WindowStyle = 7
$shortcut.Description = 'Start the local Undertow photo album when this user signs in.'
$shortcut.Save()
Write-Output "Installed user login startup: $shortcutPath"
