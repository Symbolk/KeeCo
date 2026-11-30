<#
.SYNOPSIS
Installs the KeeCo Android build toolchain on Windows.
.DESCRIPTION
Downloads Temurin JDK 21 and the Android command-line tools (hashes verified
against the vendor APIs), installs the SDK packages the project needs, then
writes the user-level JAVA_HOME / ANDROID_HOME / ANDROID_SDK_ROOT / ADB_LIBUSB
variables, the PATH entries, apps/mobile/android/local.properties and the
Gradle proxy settings. Existing components are kept unless -Force is given.
InstallRoot is required: it is the local directory the user chose for the
toolchain (it will hold jdk-21 and android-sdk), so the script has no default.
See ../references/toolchain-setup.md for the manual steps and the reasons.
.EXAMPLE
powershell -ExecutionPolicy Bypass -File .agents\skills\android-build-windows\scripts\install-android-toolchain.ps1 -InstallRoot D:\Softwares
.EXAMPLE
powershell -ExecutionPolicy Bypass -File .agents\skills\android-build-windows\scripts\install-android-toolchain.ps1 -InstallRoot D:\Softwares -DryRun -Proxy http://127.0.0.1:7897
#>
[CmdletBinding()]
param(
    [string]$InstallRoot,
    [string]$Proxy,
    [string[]]$SdkPackages = @('platform-tools', 'platforms/android-36', 'build-tools/35.0.0'),
    [switch]$Force,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

if (-not $InstallRoot) {
    throw 'Pass -InstallRoot <directory>: the local directory that will hold the toolchain (example: D:\Softwares). It is a per-user choice, so there is no default.'
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptRoot '..\..\..\..')).Path
$jdkDir = Join-Path $InstallRoot 'jdk-21'
$sdkDir = Join-Path $InstallRoot 'android-sdk'
$tempDir = Join-Path $env:TEMP 'keeco-android-toolchain'
$script:ProxyUrl = $null

function Write-Step([string]$Message) {
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Resolve-Proxy {
    if ($Proxy) { return $Proxy }
    $settings = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    if ($settings.ProxyEnable -ne 1 -or -not $settings.ProxyServer) { return $null }
    $server = $settings.ProxyServer
    if ($server -match '=') {
        $entry = $server -split ';' | Where-Object { $_ -match '^(https|http)=' } | Select-Object -First 1
        $server = $entry -replace '^\w+=', ''
    }
    return "http://$server"
}

function Get-WebParams([string]$Uri) {
    $params = @{ Uri = $Uri }
    if ($script:ProxyUrl) { $params.Proxy = $script:ProxyUrl }
    return $params
}

function Save-VerifiedFile([string]$Url, [string]$Destination, [string]$Algorithm, [string]$Expected) {
    Write-Step "Download $Url"
    Write-Host "    -> $Destination ($Algorithm $Expected)"
    if ($DryRun) { return }
    $curlArgs = @('-L', '--fail', '--silent', '--show-error', '--retry', '3', '--retry-delay', '2', '-o', $Destination)
    if ($script:ProxyUrl) { $curlArgs += @('--proxy', $script:ProxyUrl) }
    & curl.exe @curlArgs $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url (curl exit $LASTEXITCODE)" }
    $actual = (Get-FileHash -LiteralPath $Destination -Algorithm $Algorithm).Hash
    if ($actual -ne $Expected) { throw "Checksum mismatch for $Destination : expected $Expected, got $actual" }
}

function Expand-Zip([string]$Zip, [string]$Destination) {
    Write-Step "Extract $(Split-Path -Leaf $Zip) -> $Destination"
    if ($DryRun) { return }
    New-Item -ItemType Directory -Force $Destination | Out-Null
    & tar.exe -xf $Zip -C $Destination
    if ($LASTEXITCODE -ne 0) { throw "Extract failed: $Zip (tar exit $LASTEXITCODE)" }
}

function Install-Jdk {
    if ((Test-Path (Join-Path $jdkDir 'bin\java.exe')) -and -not $Force) {
        Write-Step "JDK already installed at $jdkDir (use -Force to reinstall)"
        return
    }
    $assets = Invoke-RestMethod @(Get-WebParams 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse')
    $package = $assets[0].binary.package
    Write-Host "    $($assets[0].release_name)"
    $zip = Join-Path $tempDir $package.name
    Save-VerifiedFile $package.link $zip 'SHA256' $package.checksum
    $extract = Join-Path $tempDir 'jdk-extract'
    Expand-Zip $zip $extract
    if ($DryRun) {
        Write-Host "    -> move to $jdkDir"
        return
    }
    $top = Get-ChildItem -Directory $extract | Select-Object -First 1
    if (-not $top) { throw "The JDK archive did not contain a top-level directory" }
    New-Item -ItemType Directory -Force $InstallRoot | Out-Null
    if (Test-Path $jdkDir) { Move-Item -LiteralPath $jdkDir -Destination "$jdkDir.bak-$(Get-Date -Format yyyyMMddHHmmss)" }
    Move-Item -LiteralPath $top.FullName -Destination $jdkDir
    Write-Step "JDK ready: $jdkDir"
}

function Install-CmdlineTools {
    $latest = Join-Path $sdkDir 'cmdline-tools\latest'
    if ((Test-Path (Join-Path $latest 'bin\android.exe')) -and -not $Force) {
        Write-Step "Android cmdline-tools already installed at $latest"
        return
    }
    [xml]$repository = (Invoke-WebRequest @(Get-WebParams 'https://dl.google.com/android/repository/repository2-3.xml') -UseBasicParsing).Content
    $package = $repository.SelectSingleNode('//*[local-name()="remotePackage"][@path="cmdline-tools;latest"]')
    $archive = $package.SelectSingleNode('./*[local-name()="archives"]/*[local-name()="archive"][*[local-name()="host-os"]="windows"]')
    $complete = $archive.SelectSingleNode('./*[local-name()="complete"]')
    $fileName = $complete.SelectSingleNode('./*[local-name()="url"]').InnerText
    $checksum = $complete.SelectSingleNode('./*[local-name()="checksum"]')
    $zip = Join-Path $tempDir $fileName
    Save-VerifiedFile "https://dl.google.com/android/repository/$fileName" $zip $checksum.GetAttribute('type').ToUpper() $checksum.InnerText
    $extract = Join-Path $tempDir 'cmdline-tools-extract'
    Expand-Zip $zip $extract
    if ($DryRun) {
        Write-Host "    -> move to $latest"
        return
    }
    New-Item -ItemType Directory -Force (Split-Path -Parent $latest) | Out-Null
    if (Test-Path $latest) { Move-Item -LiteralPath $latest -Destination "$latest.bak-$(Get-Date -Format yyyyMMddHHmmss)" }
    Move-Item -LiteralPath (Join-Path $extract 'cmdline-tools') -Destination $latest
    Write-Step "cmdline-tools ready: $latest"
}

function Install-SdkPackages {
    if (-not $SdkPackages -or $SdkPackages.Count -eq 0) { return }
    $android = Join-Path $sdkDir 'cmdline-tools\latest\bin\android.exe'
    Write-Step "SDK packages: $($SdkPackages -join ' ')"
    if ($DryRun) { return }
    # Slash-style ids on purpose: sdkmanager.bat is a shim that splits on ';'.
    $env:JAVA_HOME = $jdkDir
    $env:Path = (Join-Path $jdkDir 'bin') + ';' + $env:Path
    & $android "--sdk=$sdkDir" sdk install @SdkPackages
    if ($LASTEXITCODE -ne 0) { throw "android sdk install failed (exit $LASTEXITCODE)" }
}

function Set-UserEnvironment {
    Write-Step 'User environment variables (take effect in new terminals)'
    $wanted = [ordered]@{
        JAVA_HOME = $jdkDir
        ANDROID_HOME = $sdkDir
        ANDROID_SDK_ROOT = $sdkDir
        ADB_LIBUSB = '1'
    }
    foreach ($name in $wanted.Keys) {
        $current = [Environment]::GetEnvironmentVariable($name, 'User')
        if ($current -ne $wanted[$name]) {
            Write-Host "    $name = $($wanted[$name])"
            if (-not $DryRun) { [Environment]::SetEnvironmentVariable($name, $wanted[$name], 'User') }
        }
    }
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ($userPath -match '%') {
        throw 'The user Path contains %VAR% references; add the toolchain entries by hand to avoid breaking them.'
    }
    $parts = @($userPath -split ';' | Where-Object { $_ -ne '' })
    $changed = $false
    $entries = @((Join-Path $jdkDir 'bin'), (Join-Path $sdkDir 'platform-tools'), (Join-Path $sdkDir 'cmdline-tools\latest\bin'))
    foreach ($entry in $entries) {
        if ($parts -notcontains $entry) {
            $parts += $entry
            $changed = $true
            Write-Host "    Path += $entry"
        }
    }
    if ($changed -and -not $DryRun) { [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User') }
}

function Write-LocalProperties {
    $file = Join-Path $repoRoot 'apps\mobile\android\local.properties'
    $content = 'sdk.dir=' + (($sdkDir -replace '\\', '\\') -replace ':', '\:')
    if ((Test-Path $file) -and ((Get-Content -LiteralPath $file -Raw).Trim() -eq $content)) { return }
    Write-Step "Write $file"
    Write-Host "    $content"
    if ($DryRun) { return }
    Set-Content -LiteralPath $file -Value $content -Encoding ASCII
}

function Write-GradleProxy {
    $file = Join-Path $env:USERPROFILE '.gradle\gradle.properties'
    if (-not $script:ProxyUrl) {
        Write-Step "No proxy configured; leaving $file alone"
        return
    }
    $uri = [Uri]$script:ProxyUrl
    $lines = @(
        "systemProp.http.proxyHost=$($uri.Host)",
        "systemProp.http.proxyPort=$($uri.Port)",
        "systemProp.https.proxyHost=$($uri.Host)",
        "systemProp.https.proxyPort=$($uri.Port)",
        'systemProp.http.nonProxyHosts=localhost|127.0.0.1'
    )
    $existing = if (Test-Path $file) { @(Get-Content -LiteralPath $file) } else { @() }
    $missing = @($lines | Where-Object { $existing -notcontains $_ })
    if ($missing.Count -eq 0) {
        Write-Step "Gradle proxy already configured in $file"
        return
    }
    Write-Step "Gradle proxy -> $file"
    $missing | ForEach-Object { Write-Host "    $_" }
    if ($DryRun) { return }
    New-Item -ItemType Directory -Force (Split-Path -Parent $file) | Out-Null
    if ($existing.Count -gt 0) { Add-Content -LiteralPath $file -Value '' -Encoding ASCII }
    Add-Content -LiteralPath $file -Value '# KeeCo android-build-windows skill: Gradle does not read the system proxy. Comment out while the proxy is off.' -Encoding ASCII
    Add-Content -LiteralPath $file -Value $missing -Encoding ASCII
}

$script:ProxyUrl = Resolve-Proxy
Write-Step "Install root: $InstallRoot"
Write-Host "    JDK   -> $jdkDir"
Write-Host "    SDK   -> $sdkDir"
$proxyLabel = if ($script:ProxyUrl) { $script:ProxyUrl } else { '(none)' }
Write-Host "    proxy -> $proxyLabel"
if ($DryRun) {
    Write-Host '    DRY RUN: nothing is downloaded or changed' -ForegroundColor Yellow
} else {
    New-Item -ItemType Directory -Force $InstallRoot, $tempDir | Out-Null
}

Install-Jdk
Install-CmdlineTools
Install-SdkPackages
Set-UserEnvironment
Write-LocalProperties
Write-GradleProxy

Write-Step 'Next: open a NEW terminal and verify'
Write-Host '    java -version'
Write-Host '    adb version'
Write-Host '    apps\mobile\android\gradlew.bat -p apps\mobile\android --version'
