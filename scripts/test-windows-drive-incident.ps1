# Exercise the real resolver and incident branch up to process lookup.
# No database, real user profile, IPC, shutdown or credentials.
$ErrorActionPreference='Stop'
$before=$env:LOCALAPPDATA
$priorRoot=$env:ARS_RUNTIME_ROOT
$temp=Join-Path ([IO.Path]::GetTempPath()) ('ars-stop-'+[guid]::NewGuid().ToString('N'))
function Write-FixtureJson($file,$value) { $value|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $file -Encoding UTF8 }
function FixtureHash($file) {return (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
function Get-NetTCPConnection {param($LocalPort,$State,$ErrorAction)}
function Get-Process {param($Id,$ErrorAction) throw 'reached isolated process check'}
try {
 $env:LOCALAPPDATA=$temp
 $env:ARS_RUNTIME_ROOT=$null
 $s=Join-Path $temp 'RS Nextward\ARS Distributor'
 $c=Join-Path $s 'desktop-control'
 $r=Join-Path $s 'runtime'
 $project=Split-Path -Parent $PSScriptRoot
 $new=Join-Path $temp 'new'
 foreach ($f in @($c,"$r\uploads","$r\backups","$new\dist")) {[void][IO.Directory]::CreateDirectory($f)}
 foreach ($f in @("$r\.env.local","$new\dist\server.cjs","$s\installation-identity.json","$c\database-binding.json")) {Set-Content -LiteralPath $f -Value 'fixture'}
 Write-FixtureJson "$s\runtime-registration.json" @{schema=1;kind='windows-fresh-runtime-registration';project=$project;runtime=$r;originalConfigurationRetained=$true;activationAllowed=$false;desktopSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;databaseBindingDigest=(FixtureHash "$c\database-binding.json");installationIdentityDigest=(FixtureHash "$s\installation-identity.json")}
 $p=@{kind='installed-release-pointer';project=$new;activationAllowed=$false;digest=('a'*64);serverDigest=(FixtureHash "$new\dist\server.cjs")}
 Write-FixtureJson "$c\installed-selected-release.json" $p
 Write-FixtureJson "$c\installed-operational-release.json" @{kind='installed-cold-restart-authorization';activationAllowed=$false;runtime=$r;release=$p}
 Write-FixtureJson "$c\instance.json" @{schema=1;project=$new;pipe=('ars-pos-'+('1'*32));pid=123}
 function Check-IncidentStop([string]$expected) {
  try {& (Join-Path $PSScriptRoot 'stop-local.ps1') -IncidentReview;throw 'Unexpected shutdown success'}
  catch {if ($_.Exception.Message -cne $expected) {throw}}
 }
 Check-IncidentStop 'reached isolated process check'
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 foreach ($tool in @($project,$new)) {
  if ((Get-ArsIncidentRuntime $tool $new $s) -ine $r) {throw 'Unexpected incident runtime.'}
 }
 function Assert-RejectedMapping($tool,$running,$reason) {
  try {$null=Get-ArsIncidentRuntime $tool $running $s;throw 'Unexpected mapping accepted.'}
  catch {if ($_.Exception.Message -cne $reason) {throw}}
 }
 Assert-RejectedMapping $temp $new 'Unrelated incident verifier.'
 Assert-RejectedMapping $project $project 'Inconsistent incident selection.'
 Set-Content -LiteralPath "$new\dist\server.cjs" -Value 'changed'
 Check-IncidentStop 'Backup release selection differs.'
 Assert-RejectedMapping $new $new 'Backup release selection differs.'
} finally {
 $env:LOCALAPPDATA=$before
 $env:ARS_RUNTIME_ROOT=$priorRoot
 if (Test-Path -LiteralPath $temp) {Remove-Item -LiteralPath $temp -Recurse -Force}
}
