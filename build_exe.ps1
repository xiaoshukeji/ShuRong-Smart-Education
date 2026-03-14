$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (Test-Path .\build) { Remove-Item .\build -Recurse -Force }
if (Test-Path .\dist) { Remove-Item .\dist -Recurse -Force }

$nameListFile = Get-ChildItem -File -Filter *.txt | Select-Object -First 1
if (-not $nameListFile) {
  throw "未找到名单 txt 文件"
}

python -m PyInstaller --noconfirm --clean --onefile --windowed --name ShuRongSmartEducation --icon 12.ico --collect-all webview --add-data "web;web" --add-data "$($nameListFile.Name);." app.py

Write-Host "Build completed: dist\ShuRongSmartEducation.exe"
