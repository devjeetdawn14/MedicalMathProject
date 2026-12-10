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

    $targetPid = 0
    [void][int]::TryParse((Get-Content $pidFile -Raw), [ref]$targetPid)

    if ($targetPid -gt 0) {
        $processInfo = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $targetPid) -ErrorAction SilentlyContinue
        if ($processInfo -and $processInfo.CommandLine -and
            $processInfo.CommandLine.IndexOf($expected[$name], [StringComparison]::OrdinalIgnoreCase) -ge 0) {
            Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
            Write-Host ("Stopped " + $name + " (PID " + $targetPid + ").")
        } elseif ($processInfo) {
            Write-Warning ("PID " + $targetPid + " is no longer the recorded Medical Math " + $name + " process; left it running.")
        }
    }

    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

Write-Host "Medical Math local services stopped."
