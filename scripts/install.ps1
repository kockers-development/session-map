$ErrorActionPreference = "Stop"

$Repo = "kockers-development/session-map"
$PluginDir = Join-Path $HOME ".gemini\config\plugins\session-map"

function Require-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20+ не найден в PATH. Установи Node.js и повтори запуск."
  }
  $major = [int]((node -v).TrimStart('v').Split('.')[0])
  if ($major -lt 20) {
    throw "Требуется Node.js 20 или новее (найдена $(node -v))."
  }
}

Require-Node

New-Item -ItemType Directory -Force -Path (Split-Path $PluginDir) | Out-Null

if ((Get-Command git -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $PluginDir ".git"))) {
  Write-Host "Обновляю session-map..."
  git -C $PluginDir pull --ff-only
} elseif ((Get-Command git -ErrorAction SilentlyContinue) -and (-not (Test-Path $PluginDir))) {
  Write-Host "Устанавливаю session-map из GitHub..."
  git clone --depth 1 "https://github.com/$Repo.git" $PluginDir
} else {
  $zipPath = Join-Path $env:TEMP "session-map-main.zip"
  $extractDir = Join-Path $env:TEMP "session-map-extract"
  try {
    Write-Host "Скачиваю архив session-map..."
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repo/archive/refs/heads/main.zip" -OutFile $zipPath
    if (Test-Path $extractDir) { Remove-Item $extractDir -Recurse -Force }
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
    $src = Join-Path $extractDir "session-map-main"
    New-Item -ItemType Directory -Force -Path "$PluginDir\assets", "$PluginDir\dist", "$PluginDir\skills" | Out-Null
    Copy-Item "$src\plugin.json", "$src\mcp_config.json", "$src\README.md", "$src\LICENSE", "$src\SECURITY.md" "$PluginDir\" -Force
    Copy-Item "$src\assets\logo.svg" "$PluginDir\assets\" -Force
    Copy-Item "$src\dist\server.mjs", "$src\dist\app.html" "$PluginDir\dist\" -Force
    Copy-Item "$src\skills\*" "$PluginDir\skills\" -Recurse -Force
  } finally {
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    Remove-Item $extractDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "Готово: $PluginDir"
Write-Host "Перезапусти Antigravity — Session Map появится в боковой панели и в левом сайдбаре."
