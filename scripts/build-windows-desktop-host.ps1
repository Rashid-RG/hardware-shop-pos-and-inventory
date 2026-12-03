# Build a native WinForms host using a pinned, signature-verified Microsoft SDK.
param([Parameter(Mandatory=$true)][string]$Destination,[Parameter(Mandatory=$true)][string]$Icon)
$ErrorActionPreference='Stop'
$version='1.0.2903.40'
$work=Join-Path ([IO.Path]::GetTempPath()) ('ars-webview-sdk-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($work)
try {
 $dotnet=Get-Command dotnet.exe -CommandType Application -ErrorAction Stop
 $nupkg=Join-Path $work 'webview2.nupkg'
 $url="https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
 Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $nupkg
 & $dotnet.Source nuget verify $nupkg --all
 if ($LASTEXITCODE -ne 0) {throw 'Microsoft WebView2 SDK package signature verification failed.'}
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $sdk=Join-Path $work 'sdk'
 [IO.Compression.ZipFile]::ExtractToDirectory($nupkg,$sdk)
 $lib=Join-Path $sdk 'lib\net462'
 $core=Join-Path $lib 'Microsoft.Web.WebView2.Core.dll'
 $forms=Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll'
 $loader=Join-Path $sdk 'runtimes\win-x64\native\WebView2Loader.dll'
 # SDK versions also place the loader under build/native/x64.
 if (-not (Test-Path -LiteralPath $loader -PathType Leaf)) {$loader=Join-Path $sdk 'build\native\x64\WebView2Loader.dll'}
 foreach ($path in @($core,$forms,$loader,$Icon)) {if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {throw "Missing desktop build input: $path"}}
 if (Test-Path -LiteralPath $Destination) {throw 'Desktop host output already exists.'}
 [void][IO.Directory]::CreateDirectory($Destination)
 foreach ($file in @($core,$forms,$loader)) {Copy-Item -LiteralPath $file -Destination $Destination}
 $exe=Join-Path $Destination 'ARS-Distributors.exe'
 $csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
 & $csc /nologo /target:winexe /platform:x64 /optimize+ "/win32icon:$Icon" "/out:$exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Security.dll /reference:System.Web.Extensions.dll "/reference:$core" "/reference:$forms" (Join-Path $PSScriptRoot 'windows-desktop-host.cs') (Join-Path $PSScriptRoot 'windows-native-desktop-shutdown.cs') (Join-Path $PSScriptRoot 'windows-native-startup-window.cs')
 if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) {throw 'ARS desktop host compilation failed.'}
 $info=[Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
 if ($info.CompanyName -cne 'RS Nextward' -or $info.ProductName -cne 'ARS Distributors POS') {throw 'ARS desktop executable identity missing.'}
} finally {Remove-Item -LiteralPath $work -Recurse -Force}
