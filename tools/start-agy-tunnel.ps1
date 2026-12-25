param(
    [string]$Cloudflared,
    [string]$DesktopProject = (Join-Path $PSScriptRoot '../../ExamReader')
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (!$Cloudflared) {
    $localBinary = Join-Path $repo 'cloudflared.exe'
    $Cloudflared = if (Test-Path -LiteralPath $localBinary -PathType Leaf) { $localBinary } else { 'cloudflared.exe' }
}
$tunnelBinary = (Get-Command $Cloudflared -CommandType Application -ErrorAction SilentlyContinue).Source
if (!$tunnelBinary) {
    Write-Error 'cloudflared.exe bulunamadi. BAT dosyasinin yanina koyun, PATH degiskenine ekleyin veya -Cloudflared ile yolunu verin.'
}
if (!(Get-Command agy -CommandType Application -ErrorAction SilentlyContinue)) {
    Write-Error 'agy bulunamadi. Antigravity CLI yolunu PATH degiskenine ekleyin.'
}
$python = (Resolve-Path (Join-Path $DesktopProject '.venv/Scripts/python.exe')).Path
$env:PYTHONPATH = (Resolve-Path (Join-Path $DesktopProject 'src')).Path

$state = (New-Item -ItemType Directory -Force (Join-Path $repo 'android/build/agy-local')).FullName
$keyFile = Join-Path $state 'tunnel-key'
if (!(Test-Path -LiteralPath $keyFile)) {
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 10
        $random.GetBytes($bytes)
        $hex = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
        $key = $hex -replace '(.{4})(?=.)', '$1-'
        [IO.File]::WriteAllText($keyFile, $key)
    } finally {
        $random.Dispose()
    }
}
$env:EXAMREADER_GATEWAY_KEY = [IO.File]::ReadAllText($keyFile).Trim()
if ($env:EXAMREADER_GATEWAY_KEY.Length -lt 24) {
    throw 'Kayitli mobil erisim anahtari en az 24 karakter olmali.'
}
$headers = @{ Authorization = 'Bearer ' + $env:EXAMREADER_GATEWAY_KEY }
$localUrl = 'http://127.0.0.1:8091'
$logs = (New-Item -ItemType Directory -Force (Join-Path $state ([guid]::NewGuid().ToString('N')))).FullName
$gateway = $null
$tunnel = $null

function Read-ExamGatewayHealth([string]$baseUrl) {
    try {
        Invoke-RestMethod -Uri "$baseUrl/v1/health" -Headers $headers -TimeoutSec 4 -UseBasicParsing
    } catch {
        $null
    }
}

try {
    $health = Read-ExamGatewayHealth $localUrl
    if (!$health) {
        Write-Host 'ExamReader AGY sunucusu baslatiliyor...'
        $gateway = Start-Process -FilePath $python -WorkingDirectory $repo -WindowStyle Hidden -PassThru `
            -ArgumentList 'tools/ai_gateway.py','--antigravity','--host','127.0.0.1','--port','8091' `
            -RedirectStandardOutput (Join-Path $logs 'gateway.log') `
            -RedirectStandardError (Join-Path $logs 'gateway.err')
        $deadline = (Get-Date).AddSeconds(25)
        do {
            Start-Sleep -Milliseconds 400
            $health = Read-ExamGatewayHealth $localUrl
        } until ($health -or $gateway.HasExited -or (Get-Date) -ge $deadline)
        if (!$health) { throw "AGY sunucusu acilamadi. Gunluk: $logs\gateway.err" }
    }
    if ($health.ok -ne $true -or $health.providers -notcontains 'antigravity') {
        throw '8091 portundaki ag gecidinde Antigravity okuma etkin degil.'
    }

    Write-Host 'Cloudflare Quick Tunnel baslatiliyor...'
    $tunnelLog = Join-Path $logs 'tunnel.err'
    $tunnelOutput = Join-Path $logs 'tunnel.log'
    $tunnel = Start-Process -FilePath $tunnelBinary -WorkingDirectory $repo -WindowStyle Hidden -PassThru `
        -ArgumentList 'tunnel','--url',$localUrl -RedirectStandardOutput $tunnelOutput -RedirectStandardError $tunnelLog
    $deadline = (Get-Date).AddSeconds(60)
    $publicUrl = $null
    do {
        Start-Sleep -Milliseconds 500
        $line = Get-Content -LiteralPath $tunnelLog,$tunnelOutput -ErrorAction SilentlyContinue |
            Select-String 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
        if ($line) { $publicUrl = $line.Matches[0].Value }
    } until ($publicUrl -or $tunnel.HasExited -or (Get-Date) -ge $deadline)
    if (!$publicUrl) { throw "Cloudflare adresi alinamadi. Gunluk: $tunnelLog" }
    $deadline = (Get-Date).AddSeconds(30)
    do {
        $health = Read-ExamGatewayHealth $publicUrl
        if ($health.ok -eq $true -and $health.providers -contains 'antigravity') { break }
        Start-Sleep -Seconds 1
    } until ($tunnel.HasExited -or (Get-Date) -ge $deadline)
    if ($health.ok -ne $true -or $health.providers -notcontains 'antigravity') {
        throw "TUNEL uzerinden sunucuya ulasilamadi. Gunluk: $tunnelLog"
    }

    Write-Host ''
    Write-Host 'ExamReader > API Ayarlari'
    Write-Host "HTTPS sunucu adresi : $publicUrl"
    Write-Host "Mobil erisim anahtari: $env:EXAMREADER_GATEWAY_KEY"
    Write-Host 'Okuma saglayicisi    : Antigravity CLI'
    Write-Host 'Okuma modeli         : Gemini Helium'
    Write-Host "Etkin saglayicilar   : $($health.providers -join ', ')"
    Write-Host ''
    Write-Host 'Baglantiyi kullanirken bu pencereyi acik tutun. Durdurmak icin Ctrl+C.'
    while (!$tunnel.WaitForExit(1000)) {
        if ($gateway -and $gateway.HasExited) { throw "AGY sunucusu kapandi. Gunluk: $logs\gateway.err" }
    }
    if ($tunnel.ExitCode -ne 0) { throw "Cloudflare tuneli kapandi. Gunluk: $tunnelLog" }
} finally {
    foreach ($process in @($tunnel, $gateway)) {
        if ($process -and !$process.HasExited) {
            Stop-Process -InputObject $process -ErrorAction SilentlyContinue
        }
    }
}
