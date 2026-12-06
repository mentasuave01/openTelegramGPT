@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Install openTelegramGPT
set "OTG_SOURCE=%~dp0"
set "OTG_HOME=%USERPROFILE%\.local\share\openTelegramGPT"
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "OTG_VERSION="
set "OTG_BUN_VERSION="
set "OTG_GUID="
set "OTG_CPU="
set "OTG_STAGE="
set "OTG_RUNTIME_STAGE="
set "OTG_OWN_STAGE="
set "OTG_OWN_RUNTIME_STAGE="
set "RESULT=1"

if not exist "%OTG_SOURCE%src\desktop.ts" goto :extract_first
if not exist "%OTG_SOURCE%VERSION" goto :extract_first
if not exist "%OTG_SOURCE%BUN_VERSION" goto :extract_first
if not exist "%OTG_SOURCE%SHA256SUMS-bun.txt" goto :extract_first
set /p "OTG_VERSION="<"%OTG_SOURCE%VERSION"
set /p "OTG_BUN_VERSION="<"%OTG_SOURCE%BUN_VERSION"
"%PS%" -NoProfile -Command "if ($env:OTG_VERSION -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+$' -or $env:OTG_BUN_VERSION -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { exit 1 }"
if errorlevel 1 goto :extract_first

rem Use the physical CPU architecture even when this terminal is emulated.
for /f %%A in ('%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -Command "$cpu=Get-CimInstance Win32_Processor -ErrorAction Stop | Select-Object -First 1; if ($cpu.Architecture -eq 12) { 'Arm64' } elseif ($cpu.Architecture -eq 9) { 'X64' }"') do set "OTG_CPU=%%A"
set "OTG_ASSET="
if /i "%OTG_CPU%"=="X64" set "OTG_ASSET=bun-windows-x64-baseline.zip"
if /i "%OTG_CPU%"=="Arm64" set "OTG_ASSET=bun-windows-aarch64.zip"
if not defined OTG_ASSET (
  echo This release supports 64-bit Windows on x64 and ARM64 processors.
  goto :finish
)

for /f %%G in ('%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -Command "[guid]::NewGuid().ToString()"') do set "OTG_GUID=%%G"
if not defined OTG_GUID goto :failed
set "OTG_RUNTIME_DIR=%OTG_HOME%\runtime\bun-%OTG_BUN_VERSION%-%OTG_CPU%"
set "OTG_BUN=%OTG_RUNTIME_DIR%\bun.exe"
set "OTG_RELEASE=%OTG_HOME%\releases\%OTG_VERSION%"
set "OTG_RUNTIME_STAGE=%OTG_HOME%\.runtime-%OTG_GUID%"
set "OTG_STAGE=%OTG_HOME%\.release-%OTG_GUID%"
set "BUN_INSTALL_CACHE_DIR=%OTG_HOME%\cache\bun"
"%PS%" -NoProfile -Command "$ErrorActionPreference='Stop'; foreach ($path in $env:OTG_HOME,(Join-Path $env:OTG_HOME 'runtime'),(Join-Path $env:OTG_HOME 'releases'),$env:OTG_RUNTIME_DIR,$env:OTG_BUN,$env:OTG_RELEASE) { if ((Test-Path -LiteralPath $path) -and ((Get-Item -Force -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw ('Unexpected link in installation path: ' + $path) } }"
if errorlevel 1 goto :failed

if exist "%OTG_BUN%" goto :runtime_ready
echo Downloading the verified Bun runtime for this Windows account...
mkdir "%OTG_RUNTIME_STAGE%" || goto :failed
set "OTG_OWN_RUNTIME_STAGE=1"
"%PS%" -NoProfile -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; $url='https://github.com/oven-sh/bun/releases/download/bun-v' + $env:OTG_BUN_VERSION + '/' + $env:OTG_ASSET; Invoke-WebRequest -UseBasicParsing -TimeoutSec 180 -Uri $url -OutFile (Join-Path $env:OTG_RUNTIME_STAGE 'runtime.zip')"
if errorlevel 1 goto :failed
"%PS%" -NoProfile -Command "$ErrorActionPreference='Stop'; $pattern='^[0-9a-fA-F]{64}  ' + [regex]::Escape($env:OTG_ASSET) + '$'; $lines=@(Get-Content -LiteralPath (Join-Path $env:OTG_SOURCE 'SHA256SUMS-bun.txt') | Where-Object { $_ -cmatch $pattern }); $sha=[System.Security.Cryptography.SHA256]::Create(); $stream=[IO.File]::OpenRead((Join-Path $env:OTG_RUNTIME_STAGE 'runtime.zip')); try { $hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') } finally { $stream.Dispose(); $sha.Dispose() }; if ($lines.Count -ne 1 -or $lines[0].Substring(0,64) -ne $hash) { throw 'Bun archive verification failed.' }"
if errorlevel 1 goto :failed
rem Only extract the verified executable, using a fixed destination.
"%PS%" -NoProfile -Command "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip=[IO.Compression.ZipFile]::OpenRead((Join-Path $env:OTG_RUNTIME_STAGE 'runtime.zip')); try { $items=@($zip.Entries | Where-Object { $_.Name -ceq 'bun.exe' }); if ($items.Count -ne 1) { throw 'Unexpected Bun archive layout.' }; $out=(Join-Path $env:OTG_RUNTIME_STAGE 'bun.exe'); [IO.Compression.ZipFileExtensions]::ExtractToFile($items[0],$out); [void][IO.Directory]::CreateDirectory($env:OTG_RUNTIME_DIR); try { [IO.File]::Move($out,$env:OTG_BUN) } catch [IO.IOException] { if (-not [IO.File]::Exists($env:OTG_BUN)) { throw } } } finally { $zip.Dispose() }"
if errorlevel 1 goto :failed

:runtime_ready
"%OTG_BUN%" --no-env-file -e "process.exit(Bun.version === process.env.OTG_BUN_VERSION ? 0 : 1)"
if errorlevel 1 goto :failed
if exist "%OTG_RELEASE%\" goto :validate_release
mkdir "%OTG_STAGE%" || goto :failed
set "OTG_OWN_STAGE=1"
"%PS%" -NoProfile -Command "$ErrorActionPreference='Stop'; foreach ($item in 'src','plugins','package.json','bun.lock','VERSION') { Copy-Item -LiteralPath (Join-Path $env:OTG_SOURCE $item) -Destination $env:OTG_STAGE -Recurse }; foreach ($item in 'README.md','LICENSE') { $file=Join-Path $env:OTG_SOURCE $item; if (Test-Path -LiteralPath $file -PathType Leaf) { Copy-Item -LiteralPath $file -Destination $env:OTG_STAGE } }"
if errorlevel 1 goto :failed
echo Installing the pinned project dependencies...
pushd "%OTG_STAGE%" || goto :failed
"%OTG_BUN%" --no-env-file install --production --frozen-lockfile --ignore-scripts
set "INSTALL_STATUS=%ERRORLEVEL%"
popd
if not "%INSTALL_STATUS%"=="0" goto :failed
>"%OTG_STAGE%\.installed-version" echo %OTG_VERSION%
if errorlevel 1 goto :failed
rem Promote the complete release atomically. A simultaneous installer may win.
"%PS%" -NoProfile -Command "$ErrorActionPreference='Stop'; [void][IO.Directory]::CreateDirectory((Split-Path -Parent $env:OTG_RELEASE)); try { [IO.Directory]::Move($env:OTG_STAGE,$env:OTG_RELEASE) } catch [IO.IOException] { if (-not [IO.File]::Exists((Join-Path $env:OTG_RELEASE 'src\desktop.ts'))) { throw } }"
if errorlevel 1 goto :failed
:validate_release
"%PS%" -NoProfile -Command "$ErrorActionPreference='Stop'; $marker=Join-Path $env:OTG_RELEASE '.installed-version'; if (-not (Test-Path -LiteralPath $marker -PathType Leaf) -or (Get-Content -Raw -LiteralPath $marker).Trim() -cne $env:OTG_VERSION -or -not [IO.File]::Exists((Join-Path $env:OTG_RELEASE 'src\desktop.ts'))) { throw ('Unrecognized release at ' + $env:OTG_RELEASE + '. Move it aside and retry.') }"
if errorlevel 1 goto :failed
pushd "%OTG_RELEASE%" || goto :failed
"%OTG_BUN%" --no-env-file src\desktop.ts
set "RESULT=%ERRORLEVEL%"
popd
goto :finish

:extract_first
echo Extract the complete release ZIP to a folder before opening Install.cmd.
goto :finish

:failed
echo Installation did not complete. Review the error above, then run Install.cmd again.

:finish
if defined OTG_OWN_RUNTIME_STAGE if exist "%OTG_RUNTIME_STAGE%" rmdir /s /q "%OTG_RUNTIME_STAGE%"
if defined OTG_OWN_STAGE if exist "%OTG_STAGE%" rmdir /s /q "%OTG_STAGE%"
if /i not "%~1"=="--no-pause" pause
exit /b %RESULT%
