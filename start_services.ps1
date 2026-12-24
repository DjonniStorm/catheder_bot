[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$Python = (Get-Command python -ErrorAction Stop).Source
)

$ErrorActionPreference = 'Stop'
$logDirectory = Join-Path $PSScriptRoot 'logs'
$services = @(
    @{
        Name = 'telegram_bridge'
        Port = 8001
        Arguments = @('-B', '-u', 'telegram_bridge.py')
    },
    @{
        Name = 'news_service'
        Port = 8000
        Arguments = @('-B', '-u', 'news_service.py',
            '--source-url', 'https://is.ulstu.ru/news/view/{id}',
            '--webhook-url', 'http://127.0.0.1:8001/hook')
    }
)

function Test-LocalListener([int]$Port) {
    $connection = [System.Net.Sockets.TcpClient]::new()
    try {
        $attempt = $connection.BeginConnect([System.Net.IPAddress]::Loopback, $Port, $null, $null)
        if (-not $attempt.AsyncWaitHandle.WaitOne(500)) {
            return $false
        }
        $connection.EndConnect($attempt)
        return $true
    } catch [System.Net.Sockets.SocketException] {
        return $false
    } finally {
        $connection.Dispose()
    }
}

foreach ($service in $services) {
    if (Test-LocalListener $service.Port) {
        Write-Output "Port $($service.Port) is already in use. Skipping $($service.Name)."
        continue
    }
    if ($PSCmdlet.ShouldProcess($service.Name, "Start on port $($service.Port)")) {
        if (-not (Test-Path -LiteralPath $logDirectory)) {
            New-Item -ItemType Directory -Path $logDirectory | Out-Null
        }
        Start-Process -FilePath $Python -ArgumentList $service.Arguments `
            -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $logDirectory "$($service.Name).stdout.log") `
            -RedirectStandardError (Join-Path $logDirectory "$($service.Name).stderr.log")
    }
}
