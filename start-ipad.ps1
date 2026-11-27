param(
    [ValidateRange(1, 65535)][int]$Port = 8768,
    [string]$HostAddress = '',
    [switch]$Background,
    [switch]$Open
)
$ErrorActionPreference = 'Stop'
if ($Port -eq 8766) { throw 'Use a separate port for iPad viewing; 8766 is reserved for local editing.' }
function Test-PrivateIPv4([string]$Value) {
    return $Value -match '^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$' -and
        [bool]($Value -as [System.Net.IPAddress])
}
if (-not $HostAddress) {
    $networkDeadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
    $networks = foreach ($adapter in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
        if ($adapter.OperationalStatus -ne 'Up') { continue }
        $properties = $adapter.GetIPProperties()
        $hasGateway = @($properties.GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address.ToString() -ne '0.0.0.0' }).Count -gt 0
        if (-not $hasGateway) { continue }
        foreach ($address in $properties.UnicastAddresses) {
            if ($address.Address.AddressFamily -eq 'InterNetwork' -and (Test-PrivateIPv4 $address.Address.ToString())) {
                [PSCustomObject]@{Address=$address.Address.ToString(); Priority=([int]($adapter.NetworkInterfaceType -ne 'Wireless80211'))}
            }
        }
    }
    $chosen = $networks | Sort-Object Priority | Select-Object -First 1
    if (-not $chosen) { Start-Sleep -Seconds 1 }
    } while (-not $chosen -and [DateTime]::UtcNow -lt $networkDeadline)
    if (-not $chosen) { throw 'Connect this computer to Wi-Fi, then run the iPad launcher again.' }
    $HostAddress = $chosen.Address
}
if (-not (Test-PrivateIPv4 $HostAddress)) { throw 'The iPad viewer requires a private Wi-Fi/LAN IPv4 address.' }

$candidates = @()
foreach ($name in @('python', 'python3', 'py')) {
    $command = Get-Command $name -ErrorAction SilentlyContinue
    if ($command -and $command.Source -notmatch '\\WindowsApps\\') { $candidates += $command.Source }
}
$bundledPython = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
if (Test-Path -LiteralPath $bundledPython) { $candidates += $bundledPython }
if (-not $candidates.Count) { throw 'Python 3 is required to start the album.' }
$interpreter = $candidates[0]
Push-Location -LiteralPath $PSScriptRoot
try { $accessKey = & $interpreter -c 'from share import get_access_key; from pathlib import Path; print(get_access_key(Path.cwd()))' }
finally { Pop-Location }
if ($LASTEXITCODE -ne 0 -or $accessKey -notmatch '^[A-Za-z0-9_-]{32,128}$') { throw 'Unable to prepare the private iPad album link.' }
$viewerUrl = "http://${HostAddress}:$Port/$accessKey/?intro=off"
$libraryUrl = "http://${HostAddress}:$Port/$accessKey/api/library"

function Test-ViewerReady {
    try { $response = Invoke-WebRequest -Uri $viewerUrl -UseBasicParsing -TimeoutSec 2 }
    catch {
        if ($_.Exception.Response) { throw "Port $Port is occupied or does not serve this album. No process was changed." }
        return $false
    }
    if ($response.Content -notmatch 'id="stream"' -or $response.Content -notmatch 'data-viewer="shared"') {
        throw "Port $Port is serving another application. No process was changed."
    }
    try { $library = Invoke-RestMethod -Uri $libraryUrl -TimeoutSec 2 }
    catch { throw 'The iPad album import service is not ready.' }
    if ($library.available -ne $true) { throw 'The iPad album cannot read the photo library.' }
    return $true
}
function Stop-OwnedPreview([string]$PidFile, [string]$ScriptName) {
    if (-not (Test-Path -LiteralPath $PidFile)) { return }
    $savedPid = 0
    if (-not [int]::TryParse((Get-Content -LiteralPath $PidFile -Raw).Trim(), [ref]$savedPid)) { return }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $savedPid"
    if (-not $process) { return }
    $expectedScript = Join-Path $PSScriptRoot $ScriptName
    $scriptArgument = '(?:^|\s)"?' + [regex]::Escape($expectedScript) + '"?(?=\s|$)'
    if ($process.Name -notmatch '^pythonw?\.exe$' -or $process.CommandLine -notmatch $scriptArgument -or
        $process.CommandLine -notmatch ('\s' + $Port + '(\s|$)')) {
        throw 'The old iPad PID belongs to another process and was left untouched.'
    }
    Stop-Process -Id $savedPid
}

$work = Join-Path $PSScriptRoot 'work'
New-Item -ItemType Directory -Force -Path $work | Out-Null
$hostFile = Join-Path $work "preview-$Port.share-host"
if (Test-Path -LiteralPath $hostFile) {
    $previousHost = (Get-Content -LiteralPath $hostFile -Raw).Trim()
    if ($previousHost -ne $HostAddress) {
        Stop-OwnedPreview (Join-Path $work "preview-$Port.guard.pid") 'scripts\preview-service.py'
        Stop-OwnedPreview (Join-Path $work "preview-$Port.pid") 'share.py'
    }
}
$ready = Test-ViewerReady
$HostAddress | Set-Content -LiteralPath $hostFile -Encoding ascii
$windowless = Join-Path (Split-Path -Parent $interpreter) 'pythonw.exe'
if (Test-Path -LiteralPath $windowless) { $interpreter = $windowless }
$guardScript = Join-Path $PSScriptRoot 'scripts\preview-service.py'
$guardArguments = @('"' + $guardScript + '"', "$Port", '--share-host', $HostAddress)
Start-Process -FilePath $interpreter -ArgumentList $guardArguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $work "launcher-$Port.out.log") `
    -RedirectStandardError (Join-Path $work "launcher-$Port.err.log") | Out-Null
$deadline = [DateTime]::UtcNow.AddSeconds(45)
while (-not $ready -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 200
    $ready = Test-ViewerReady
}
if (-not $ready) { throw "The iPad viewer did not start. See work\preview-$Port.err.log" }
$viewerUrl | Set-Content -LiteralPath (Join-Path $work 'ipad-link.txt') -Encoding ascii
$entry = Join-Path $work 'ipad-entry.html'
$entryHtml = @"
<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>在 iPad 打开星河相册</title><style>body{margin:0;background:#070b16;color:#e6eafa;font:17px/1.8 system-ui,sans-serif}main{max-width:640px;margin:12vh auto;padding:32px}h1{font-size:30px}a{color:#b6cdff;overflow-wrap:anywhere}p{color:#b9c3d8}input{box-sizing:border-box;width:100%;padding:16px;background:#10192c;color:#e5edff;border:1px solid #3c4c6a;border-radius:12px;font-size:16px}</style>
<main><h1>在 iPad 打开星河相册</h1><p>让 iPad 和这台电脑连接同一个 Wi-Fi，然后在 iPad 的 Safari 打开下面的链接。</p>
<p><a href="$viewerUrl">$viewerUrl</a></p><input aria-label="相册链接" readonly value="$viewerUrl" onclick="this.select()">
<p>横屏看银河光幕，双指缩放，轻点光束或选择「追溯时光线」进入照片故事。</p><p>点击右上角「导入照片」，可以直接选择 iPad 上的照片、填写故事并保存。电脑与 iPad 查看的是同一份相册。</p><p>电脑保持开机。照片通过局域网保存在相册电脑上，不上传云端。</p>
<p>更换 Wi-Fi 后，重新双击「iPad相册入口」获取新链接。</p></main></html>
"@
[System.IO.File]::WriteAllText($entry, $entryHtml, [System.Text.UTF8Encoding]::new($false))
Write-Output "iPad album ready (same Wi-Fi): $viewerUrl"
if ($Open) { Start-Process $entry }
