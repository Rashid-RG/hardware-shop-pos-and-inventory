# Real native stderr regression on Windows PowerShell 5.1. No Docker or DB.
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -ne 5) {throw 'Windows PowerShell 5.1 regression required.'}
. (Join-Path $PSScriptRoot 'windows-compatibility-images.ps1')
$exe=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
function New-Encoded([string]$Source) {
 [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Source))
}
$good=New-Encoded '[Console]::Error.WriteLine("npm warn diagnostic"); [Console]::WriteLine("ARS_NATIVE_OK"); exit 0'
$bad=New-Encoded '[Console]::Error.WriteLine("native failure"); [Console]::WriteLine("ARS_NATIVE_OK"); exit 7'
$output=@(Invoke-ArsCompatibilityNative $exe @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$good))
if ($output.Count -ne 1 -or $output[0] -cne 'ARS_NATIVE_OK') {throw 'Native success with stderr was not preserved.'}
Write-Host 'Native success with stderr verified.'
$blocked=$false
try { $null=Invoke-ArsCompatibilityNative $exe @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$bad) }
catch {if ($_.Exception.Message -notlike '*exit 7*') {throw}; if ($_.Exception.Data['ArsNativeExitCode'] -ne 7) {throw 'Native exit code metadata mismatch.'}; $blocked=$true}
if (-not $blocked) {throw 'Nonzero native exit was accepted.'}
if ($ErrorActionPreference -ne 'Stop') {throw 'Strict caller error handling changed.'}
Write-Host 'Native nonzero exit and strict caller policy verified.'
# Exercise real argument boundaries, not merely simple flags. Docker's
# offline Node probe and Go templates contain literal double quotes.
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
$node=Resolve-ArsPlainNodeExecutable
if (-not (Test-Path -LiteralPath $node -PathType Leaf)) {throw 'Supported Node executable is missing.'}
$arguments=@('a"b','C:\path with space\','','{{.Id}} {{.Os}}')
$probe=@(Invoke-ArsCompatibilityNative $node (@('-e','console.log(JSON.stringify({args:process.argv.slice(1)}))','--')+$arguments))
if ($probe.Count -ne 1) {throw 'Native argument probe did not return one line.'}
$parsed=ConvertFrom-Json -InputObject $probe[0]
if ($parsed.args -isnot [array]) {throw 'Native argument probe did not return an array.'}
$actual=$parsed.args
if ($actual.Count -ne $arguments.Count) {throw 'Native argument count changed.'}
for ($i=0;$i -lt $arguments.Count;$i++) {
 if ($actual[$i] -cne $arguments[$i]) {throw 'Native argument content changed.'}
}
$missing=$false
try {$null=Invoke-ArsCompatibilityNative (Join-Path $env:TEMP ('ars-missing-'+[guid]::NewGuid()+'.exe')) @()}
catch {$missing=$true}
if (-not $missing) {throw 'Missing native executable was accepted.'}
Write-Host 'Windows native stderr, exit-code and argument regression passed.'
