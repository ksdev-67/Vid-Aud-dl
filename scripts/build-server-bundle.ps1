# Builds the downloader that ships inside the Windows app: src-tauri/server/
#
#   server/python/   a private copy of Python with yt-dlp and the server's packages
#   server/app/      the VidAud server (backend/*.py)
#   server/bin/      ffmpeg, ffprobe and deno
#
# Run on Windows (GitHub Actions does this). Needs internet access.
param(
  [string]$Out = "src-tauri/server",
  [string]$PythonVersion = "3.12.10"
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # makes Invoke-WebRequest much faster

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$out  = Join-Path $root $Out
$tmp  = Join-Path ([IO.Path]::GetTempPath()) "vidaud-bundle"

function Run {
  param([string]$File, [string[]]$Arguments)
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$File failed with exit code $LASTEXITCODE" }
}

function Get-File([string]$Url, [string]$Dest) {
  Write-Host "Downloading $Url"
  for ($i = 1; $i -le 3; $i++) {
    try { Invoke-WebRequest -Uri $Url -OutFile $Dest -UseBasicParsing; return }
    catch { if ($i -eq 3) { throw }; Start-Sleep -Seconds (5 * $i) }
  }
}

Remove-Item -Recurse -Force $out, $tmp -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$out/python", "$out/app", "$out/bin", $tmp | Out-Null

# ---------------------------------------------------------------- 1. Python
$short = ($PythonVersion -split '\.')[0..1] -join ''
Get-File "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-embed-amd64.zip" "$tmp/python.zip"
Expand-Archive "$tmp/python.zip" "$out/python"

# The embeddable Python ignores site-packages until this file says otherwise.
$pth = Join-Path "$out/python" "python$short._pth"
@("python$short.zip", ".", "Lib\site-packages", "..\app", "import site") | Set-Content -Path $pth -Encoding ascii

$py = Join-Path "$out/python" "python.exe"
Get-File "https://bootstrap.pypa.io/get-pip.py" "$tmp/get-pip.py"
Run $py @("$tmp/get-pip.py", "--no-warn-script-location", "--disable-pip-version-check")
Run $py @("-m", "pip", "install", "--no-warn-script-location", "--disable-pip-version-check",
          "-r", (Join-Path $root "backend/requirements-desktop.txt"))

# ------------------------------------------------------------------ 2. app
Copy-Item (Join-Path $root "backend/*.py") "$out/app"

# Compile everything now. yt-dlp has well over a thousand modules, and compiling them
# on the user's first start would make the app look frozen for ten seconds or more.
Run $py @("-m", "compileall", "-q", "-j", "0", "$out/python/Lib/site-packages", "$out/app")
Get-ChildItem "$out/python/Lib/site-packages" -Recurse -Directory -Include tests, test |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

# ------------------------------------------------------------ 3. ffmpeg, deno
Get-File "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip" "$tmp/ffmpeg.zip"
Expand-Archive "$tmp/ffmpeg.zip" "$tmp/ffmpeg"
$ff = Get-ChildItem "$tmp/ffmpeg" -Directory | Select-Object -First 1
Copy-Item "$($ff.FullName)/bin/ffmpeg.exe", "$($ff.FullName)/bin/ffprobe.exe" "$out/bin"
Copy-Item "$($ff.FullName)/LICENSE.txt" "$out/bin/FFMPEG-LICENSE.txt" -ErrorAction SilentlyContinue

Get-File "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip" "$tmp/deno.zip"
Expand-Archive "$tmp/deno.zip" "$out/bin"

# ------------------------------------------------------------------ 4. check
foreach ($f in "python/python.exe", "app/desktop_main.py", "bin/ffmpeg.exe", "bin/ffprobe.exe", "bin/deno.exe") {
  if (-not (Test-Path (Join-Path $out $f))) { throw "bundle is missing $f" }
}
$versions = @(
  "python  $(& $py --version 2>&1)",
  "yt-dlp  $(& $py -c 'import yt_dlp; print(yt_dlp.version.__version__)')",
  "ffmpeg  $((& "$out/bin/ffmpeg.exe" -version | Select-Object -First 1))",
  "deno    $((& "$out/bin/deno.exe" --version | Select-Object -First 1))"
)
$versions | Set-Content (Join-Path $out "VERSIONS.txt")
$versions | ForEach-Object { Write-Host $_ }
$mb = [math]::Round(((Get-ChildItem $out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "Bundle ready: $out ($mb MB)"
