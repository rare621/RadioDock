# Fills build/python with the official embeddable Python and the packages
# CHIRP's drivers need. Run from the repo root: npm run build:python
$ErrorActionPreference = 'Stop'
$ver = '3.12.10'
$dl = 'build/dl'; $py = 'build/python'
New-Item -ItemType Directory -Force $dl | Out-Null
$zip = "$dl/python-$ver-embed-amd64.zip"
if (-not (Test-Path $zip)) { Invoke-WebRequest "https://www.python.org/ftp/python/$ver/python-$ver-embed-amd64.zip" -OutFile $zip }
if (Test-Path $py) { Remove-Item -Recurse -Force $py }
Expand-Archive $zip $py
Set-Content -Encoding ascii "$py/python312._pth" "python312.zip`r`n.`r`nLib\site-packages`r`nimport site"
$pip = '.venv/Scripts/python'
& $pip -m pip install -q --target "$py/Lib/site-packages" --python-version 3.12 --platform win_amd64 --only-binary=:all: --implementation cp pyserial requests suds lark
& $pip -m pip install -q --target "$py/Lib/site-packages" --no-deps yattag
& "$py/python.exe" -c "import serial, requests, yattag, suds, lark; print('bundled python ok')"
