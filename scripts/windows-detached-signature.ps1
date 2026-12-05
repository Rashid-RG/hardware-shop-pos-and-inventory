# Verify the exact detached signature with the installed, validated Node runtime.
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
function Assert-ArsDetachedSignature([string]$Manifest,[string]$Signature,[string]$Trust) {
 $node=Resolve-ArsPlainNodeExecutable
 foreach ($file in @($Manifest,$Signature,$Trust)) {Assert-ArsPlainPath $file}
 $entry=Join-Path $PSScriptRoot 'verify-windows-signature.mjs'
 Assert-ArsPlainPath $entry
 $saved=@{}
 try {
  foreach ($name in @('NODE_OPTIONS','NODE_PATH')) {
   $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
   [Environment]::SetEnvironmentVariable($name,$null,'Process')
  }
  & $node $entry $Manifest $Signature $Trust
  if ($LASTEXITCODE -ne 0) {throw 'Release signature verification failed.'}
 } finally {
  foreach ($name in $saved.Keys) {[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
 }
}
