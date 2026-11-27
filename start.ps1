param(
    [ValidateRange(1, 65535)][int]$Port = 8766,
    [switch]$Demo,
    [switch]$Background,
    [switch]$Open
)
$ErrorActionPreference = 'Stop'
$previewUrl = "http://localhost:$Port/?intro=off"
if ($Demo) { $previewUrl += '&demo=1' }
if ($Open) { $Background = $true }

function Test-AlbumReady {
    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 2
    } catch {
        if ($_.Exception.Response) { throw "Port $Port does not provide the album service. Choose a different -Port." }
        return $false
    }
    if ($response.Content -notmatch 'id="stream"' -or $response.Content -notmatch '<title>Undertow</title>') {
        throw "Port $Port is serving another application. Choose a different -Port."
    }
    try { $library = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/library" -TimeoutSec 2 }
    catch { throw "Port $Port does not provide the current album import service." }
    if ($library.available -ne $true) { throw 'The local photo library is not ready.' }
    return $true
}
# Prefer an installed interpreter, skipping Windows Store aliases.
$candidates = @()
foreach ($name in @('python', 'python3', 'py')) {
    $command = Get-Command $name -ErrorAction SilentlyContinue
    if ($command -and $command.Source -notmatch '\\WindowsApps\\') {
        $candidates += $command.Source
    }
}
$bundledPython = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
if (Test-Path -LiteralPath $bundledPython) { $candidates += $bundledPython }
if (-not $candidates.Count) { throw 'Python 3 is required. Install Python, then run python serve.py.' }
$serveArgs = @((Join-Path $PSScriptRoot 'serve.py'), "$Port")
if ($Demo) { $serveArgs += '--demo' }
if ($Background) {
    # A singleton watchdog adopts an existing server. Duplicate clicks never
    # start another server; the OS releases the watchdog lock after any exit.
    $ready = Test-AlbumReady
    $interpreter = $candidates[0]
    $windowless = Join-Path (Split-Path -Parent $interpreter) 'pythonw.exe'
    if (Test-Path -LiteralPath $windowless) { $interpreter = $windowless }
    $logDirectory = Join-Path $PSScriptRoot 'work'
    New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
    $backgroundArgs = @('"scripts\preview-service.py"', "$Port")
    if ($Demo) { $backgroundArgs += '--demo' }
    Start-Process -FilePath $interpreter -ArgumentList $backgroundArgs -WorkingDirectory $PSScriptRoot `
        -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDirectory "launcher-$Port.out.log") `
        -RedirectStandardError (Join-Path $logDirectory "launcher-$Port.err.log") | Out-Null
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    while (-not $ready -and [DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 200
        $ready = Test-AlbumReady
    }
    if (-not $ready) { throw "The album did not become ready. See $logDirectory\preview-$Port.err.log" }
    Write-Output "Undertow is ready: $previewUrl"
    if ($Open) { Start-Process $previewUrl }
    exit 0
}
& $candidates[0] @serveArgs
exit $LASTEXITCODE
