<#
.SYNOPSIS
Builds the KeeCo Android APK from the current workspace and optionally installs it on a connected phone.
.DESCRIPTION
Mirrors the build steps in apps/mobile/README.md. The first build creates the
shared UI and the Capacitor plugin project; afterwards Gradle's preBuild reruns
both, so only Gradle runs. Stops at the first failing step and prints the APK
path, size and package summary at the end.
.EXAMPLE
powershell -ExecutionPolicy Bypass -File .agents\skills\android-build-windows\scripts\build-android.ps1
.EXAMPLE
powershell -ExecutionPolicy Bypass -File .agents\skills\android-build-windows\scripts\build-android.ps1 -Install
.EXAMPLE
powershell -ExecutionPolicy Bypass -File .agents\skills\android-build-windows\scripts\build-android.ps1 -Variant release
.EXAMPLE
powershell -ExecutionPolicy Bypass -File .agents\skills\android-build-windows\scripts\build-android.ps1 -Quiet -Install
#>
[CmdletBinding()]
param(
    [ValidateSet('debug', 'release', 'acceptance')]
    [string]$Variant = 'debug',
    [switch]$Install,
    [switch]$SkipSync,
    [switch]$Quiet,
    [string]$Serial
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptRoot '..\..\..\..')).Path
$mobileDir = Join-Path $repoRoot 'apps\mobile'
$androidDir = Join-Path $mobileDir 'android'
$gradlew = Join-Path $androidDir 'gradlew.bat'
$cap = Join-Path $repoRoot 'node_modules\.bin\cap.cmd'

function Write-Step([string]$Message) {
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Invoke-Checked([string]$Command, [string[]]$Arguments, [string]$WorkingDirectory) {
    Push-Location $WorkingDirectory
    try {
        if ($Quiet) {
            # Keep the lines that matter (step markers, errors, build result) and drop asset listings.
            # 2>&1 under ErrorActionPreference=Stop turns the first native stderr line into a
            # terminating NativeCommandError, so relax it for the duration of the call.
            $previous = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            try {
                & $Command @Arguments 2>&1 |
                    ForEach-Object { "$_" } |
                    Where-Object {
                        $_ -match '(==> |BUILD |FAILED|FAILURE|\berror\b|Error|e: |Unable to|Trusted bundle|mobile UI written|apk$)' -and
                        $_ -notmatch 'CategoryInfo|FullyQualifiedErrorId|^\s*\+\s|At .*\.ps1:'
                    } |
                    ForEach-Object { Write-Host $_ }
            } finally {
                $ErrorActionPreference = $previous
            }
        } else {
            & $Command @Arguments
        }
        if ($LASTEXITCODE -ne 0) { throw "$Command $($Arguments -join ' ') failed (exit $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

# Toolchain: prefer the user environment, fall back to the documented D:\Softwares layout.
$jdkHome = if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) { $env:JAVA_HOME } else { 'D:\Softwares\jdk-21' }
if (-not (Test-Path (Join-Path $jdkHome 'bin\java.exe'))) {
    throw "JDK 21 not found at $jdkHome. Run install-android-toolchain.ps1 or open a new terminal."
}
$sdkHome = if ($env:ANDROID_HOME -and (Test-Path (Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'))) { $env:ANDROID_HOME } else { 'D:\Softwares\android-sdk' }
if (-not (Test-Path (Join-Path $sdkHome 'platform-tools\adb.exe'))) {
    throw "Android SDK not found at $sdkHome. Run install-android-toolchain.ps1 or open a new terminal."
}
foreach ($tool in 'node', 'npm', 'sh') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not on PATH; Gradle calls npm through sh -lc." }
}
if (-not (Test-Path $cap)) { throw "Capacitor CLI not found at $cap; run npm ci first." }
$env:JAVA_HOME = $jdkHome
$env:ANDROID_HOME = $sdkHome
$env:Path = (Join-Path $jdkHome 'bin') + ';' + (Join-Path $sdkHome 'platform-tools') + ';' + $env:Path

# local.properties is gitignored; Gradle needs it (or ANDROID_HOME) to find the SDK.
$localProperties = Join-Path $androidDir 'local.properties'
if (-not (Test-Path $localProperties)) {
    $sdkLine = 'sdk.dir=' + (($sdkHome -replace '\\', '\\') -replace ':', '\:')
    Set-Content -LiteralPath $localProperties -Value $sdkLine -Encoding ASCII
    Write-Step "Wrote $localProperties : $sdkLine"
}

# First build: Capacitor needs dist-ui and its generated cordova plugin project.
$needsSync = -not $SkipSync -and (
    -not (Test-Path (Join-Path $mobileDir 'dist-ui\index.html')) -or
    -not (Test-Path (Join-Path $androidDir 'capacitor-cordova-android-plugins\cordova.variables.gradle')))
if ($needsSync) {
    Write-Step 'Building the shared UI and syncing Capacitor (first build)'
    Invoke-Checked 'npm' @('run', 'build:ui', '-w', '@keeco/mobile') $repoRoot
    Invoke-Checked $cap @('sync', 'android') $mobileDir
}

# Gradle's preBuild rebuilds the UI and the trusted bundle by itself.
$task = switch ($Variant) {
    'debug' { ':app:assembleDebug' }
    'release' { ':app:assembleRelease' }
    'acceptance' { ':app:assembleAcceptance' }
}
Write-Step "Gradle $task"
Invoke-Checked $gradlew @('-p', $androidDir, $task, '--console=plain') $repoRoot

$outputDir = Join-Path $androidDir "app\build\outputs\apk\$Variant"
$apk = Get-ChildItem -LiteralPath $outputDir -Filter '*.apk' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $apk) { throw "No APK found in $outputDir" }
Write-Step "APK: $($apk.FullName) ($([Math]::Round($apk.Length / 1MB, 1)) MB)"
$aapt2 = Get-ChildItem -Path (Join-Path $sdkHome 'build-tools\*\aapt2.exe') | Sort-Object FullName -Descending | Select-Object -First 1
if ($aapt2) {
    & $aapt2.FullName dump badging $apk.FullName |
        Where-Object { $_ -match '^(package:|sdkVersion|targetSdkVersion|application-label:|native-code)' } |
        ForEach-Object { Write-Host "    $_" }
}

if (-not $Install) { return }

# adb: platform-tools 35+ native USB backend misses some Honor devices on Windows.
$env:ADB_LIBUSB = '1'
$adb = Join-Path $sdkHome 'platform-tools\adb.exe'
$adbArgs = @()
if ($Serial) { $adbArgs = @('-s', $Serial) }
& $adb @adbArgs start-server | Out-Null
$ErrorActionPreference = 'Continue'   # adb writes "error: ..." to stderr when no device is authorized
$state = (& $adb @adbArgs get-state 2>&1) -join ''
$ErrorActionPreference = 'Stop'
if ($state -ne 'device') {
    throw "adb device not ready ($state). Enable USB debugging on the phone and accept the RSA prompt, or pass -Serial."
}
$model = (& $adb @adbArgs shell getprop ro.product.model) -join ''
Write-Step "Installing on $($model.Trim())"
$ErrorActionPreference = 'Continue'
$installOutput = ((& $adb @adbArgs install -r $apk.FullName 2>&1) | ForEach-Object { "$_" }) -join "`n"
$installExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
Write-Host $installOutput
if ($installOutput -match 'INSTALL_FAILED_ABORTED') {
    Write-Host '    The phone is asking for confirmation: unlock it and allow the USB install (see references/troubleshooting.md).' -ForegroundColor Yellow
}
if ($installExit -ne 0) { throw "adb install failed (exit $installExit)" }
$appId = if ($Variant -eq 'acceptance') { 'ac.cn.tlaic.keeco.acceptance' } else { 'ac.cn.tlaic.keeco' }
& $adb @adbArgs shell am start -n "$appId/ac.cn.tlaic.keeco.MainActivity"
Write-Step "Launched $appId"
