param(
  [ValidateRange(1, 65535)]
  [int]$Port = 8000,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$server = $null
$preview = $null
$previewCreated = $false

Push-Location $PSScriptRoot
try {
  foreach ($tool in @("node", "py", "git")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
      throw "Required tool '$tool' was not found. See the local setup instructions in README.md."
    }
  }

  $nodeVersion = & node -p "process.versions.node"
  if ($LASTEXITCODE -ne 0 -or [version]$nodeVersion -lt [version]"20.0.0") {
    throw "Node.js 20 or newer is required."
  }
  $python = & py -3 -c "import sys; print(sys.executable)"
  if ($LASTEXITCODE -ne 0 -or -not $python -or -not (Test-Path -LiteralPath $python)) {
    throw "Python 3 is required and must be available through the Windows Python launcher."
  }

  Write-Host "`nRunning static app tests..."
  & node --test tests\static.test.js
  if ($LASTEXITCODE -ne 0) { throw "Tests failed. The preview was not started." }

  Write-Host "`nChanges to review:"
  & git --no-pager status --short
  if ($LASTEXITCODE -ne 0) { throw "Could not read Git status." }
  & git --no-pager diff --stat
  if ($LASTEXITCODE -ne 0) { throw "Could not read the Git diff." }
  & git --no-pager diff --cached --stat
  if ($LASTEXITCODE -ne 0) { throw "Could not read the staged Git diff." }
  $revision = & git rev-parse --short=12 HEAD
  if ($LASTEXITCODE -ne 0 -or -not $revision) { throw "Could not determine the current Git revision." }
  $changes = @(git --no-pager status --porcelain --untracked-files=normal)
  if ($LASTEXITCODE -ne 0) { throw "Could not determine whether the working tree has changes." }

  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
  try {
    $listener.Start()
  } catch {
    throw "Port $Port is unavailable. Run the script with -Port to choose another port."
  } finally {
    $listener.Stop()
  }

  $preview = Join-Path ([System.IO.Path]::GetTempPath()) ("jarvis-preview-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $preview | Out-Null
  $previewCreated = $true
  Copy-Item -LiteralPath ".\index.html", ".\style.css" -Destination $preview
  Copy-Item -LiteralPath ".\src" -Destination $preview -Recurse
  $version = @{ commit = $revision; dirty = ($changes.Count -gt 0) } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText((Join-Path $preview "src\version.js"), "export const previewRevision = $version;")

  $server = Start-Process -FilePath $python -ArgumentList @(
    "-m", "http.server", "$Port", "--bind", "127.0.0.1", "--directory", "`"$preview`""
  ) -PassThru -NoNewWindow
  $ready = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    $server.Refresh()
    if ($server.HasExited) { throw "The preview server exited before starting." }
    try {
      $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 1
      if ($response.StatusCode -eq 200) { $ready = $true; break }
    } catch {
      Start-Sleep -Milliseconds 250
    }
  }
  if (-not $ready) { throw "The preview server did not become ready." }

  $url = "http://localhost:$Port/"
  Write-Host "`nPreview ready: $url"
  Write-Host "The preview contains only public site files. Connected tests use real Google data."
  Write-Host "Use local testing mode to try the dashboard without connecting Google."
  Write-Host "For Google sign-in, authorize http://localhost:$Port as an origin; see README.md."
  Write-Host "Review changes with 'git diff' and 'git diff --cached' before staging or pushing."
  if (-not $NoBrowser) {
    try { Start-Process $url } catch { Write-Warning "Could not open the browser. Open $url manually." }
  }
  Read-Host "Press Enter when finished testing" | Out-Null
} finally {
  if ($server) {
    $server.Refresh()
    if (-not $server.HasExited) {
      Stop-Process -Id $server.Id
      $server.WaitForExit()
    }
  }
  if ($previewCreated) {
    Remove-Item -LiteralPath $preview -Recurse -Force
    Write-Host "Stopped the preview and removed its temporary files."
  }
  Pop-Location
}
