param(
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RuntimeRoot = Join-Path $ProjectRoot ".medicalmath-runtime"
$LogRoot = Join-Path $RuntimeRoot "logs"
$PidRoot = Join-Path $RuntimeRoot "pids"

New-Item -ItemType Directory -Force -Path $LogRoot, $PidRoot | Out-Null

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
    throw "Node.js was not found. Install Node.js LTS and reopen PowerShell."
}
$NodePath = $nodeCommand.Source

function Test-ListeningPort([int]$Port) {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -in @("127.0.0.1", "::1", "0.0.0.0", "::") } |
        Select-Object -First 1)
}

function Start-MedicalMathProcess(
    [string]$Name,
    [string]$ScriptPath,
    [string]$WorkingDirectory,
    [int]$Port
) {
    $pidFile = Join-Path $PidRoot ($Name + ".pid")
    if (Test-Path $pidFile) {
        $oldPid = 0
        [void][int]::TryParse((Get-Content $pidFile -Raw), [ref]$oldPid)
        if ($oldPid -gt 0 -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
            Write-Host ($Name + " already has a recorded process (PID " + $oldPid + ").") -ForegroundColor Yellow
            return
        }
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    }

    if (Test-ListeningPort $Port) {
        throw ("Port " + $Port + " is already in use. Stop the existing service or close the application using it.")
    }

    $stdout = Join-Path $LogRoot ($Name + ".out.log")
    $stderr = Join-Path $LogRoot ($Name + ".err.log")
    Remove-Item $stdout, $stderr -Force -ErrorAction SilentlyContinue

    $quotedScript = [string][char]34 + $ScriptPath + [string][char]34
    $startParameters = @{
        FilePath = $NodePath
        ArgumentList = $quotedScript
        WorkingDirectory = $WorkingDirectory
        WindowStyle = "Hidden"
        PassThru = $true
        RedirectStandardOutput = $stdout
        RedirectStandardError = $stderr
    }
    $process = Start-Process @startParameters

    Set-Content -Path $pidFile -Value $process.Id -Encoding ascii
    Write-Host ("Started " + $Name + " (PID " + $process.Id + ").")
}

$backendScript = Join-Path $ProjectRoot "backend\server.js"
$frontendScript = Join-Path $ProjectRoot "scripts\frontend-server.js"

if (-not (Test-Path $backendScript)) { throw ("Backend server not found: " + $backendScript) }
if (-not (Test-Path $frontendScript)) { throw ("Frontend server not found: " + $frontendScript) }

Start-MedicalMathProcess -Name "backend" -ScriptPath $backendScript -WorkingDirectory (Join-Path $ProjectRoot "backend") -Port 5000
Start-MedicalMathProcess -Name "frontend" -ScriptPath $frontendScript -WorkingDirectory $ProjectRoot -Port 8080

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    try {
        $api = Invoke-RestMethod -Uri "http://localhost:5000/" -TimeoutSec 2
        $ui = Invoke-WebRequest -Uri "http://localhost:8080/" -TimeoutSec 2
        if ($api.status -eq "success" -and $ui.StatusCode -eq 200) {
            $ready = $true
            break
        }
    } catch {
        Start-Sleep -Milliseconds 500
    }
}

if (-not $ready) {
    Write-Host ("Medical Math did not become ready. Check logs in " + $LogRoot + ".") -ForegroundColor Red
    throw "Local servers failed the startup health checks."
}

Write-Host "Medical Math is running at http://localhost:8080" -ForegroundColor Green
Write-Host "Backend API: http://localhost:5000"
Write-Host ("Logs: " + $LogRoot)
if (-not $NoBrowser) {
    Start-Process "http://localhost:8080"
}
