$ErrorActionPreference = "Continue"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PidRoot = Join-Path $ProjectRoot ".medicalmath-runtime\pids"

$expected = @{
    backend = Join-Path $ProjectRoot "backend\server.js"
    frontend = Join-Path $ProjectRoot "scripts\frontend-server.js"
}

foreach ($name in @("frontend", "backend")) {
    $pidFile = Join-Path $PidRoot ($name + ".pid")
    if (-not (Test-Path $pidFile)) {
        continue
    }

    $processId = 0
    [void][int]::TryParse((Get-Content $pidFile -Raw), [ref]$processId)

    if ($processId -gt 0) {
        $processInfo = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $processId) -ErrorAction SilentlyContinue
        if ($processInfo -and $processInfo.CommandLine -and
            $processInfo.CommandLine.IndexOf($expected[$name], [StringComparison]::OrdinalIgnoreCase) -ge 0) {
            Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
            Write-Host ("Stopped " + $name + " (PID " + $processId + ").")
        } elseif ($processInfo) {
            Write-Warning ("PID " + $processId + " is no longer the recorded Medical Math " + $name + " process; left it running.")
        }
    }

    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

Write-Host "Medical Math local services stopped."
