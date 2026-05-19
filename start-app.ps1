$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$bundledNode = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
$node = Get-Command node -ErrorAction SilentlyContinue

if ($node) {
  & $node.Source (Join-Path $root "server.js")
  exit $LASTEXITCODE
}

if (Test-Path $bundledNode) {
  & $bundledNode (Join-Path $root "server.js")
  exit $LASTEXITCODE
}

Write-Error "Node.js was not found. Install Node 18+ or run this inside Codex with the bundled runtime available."
