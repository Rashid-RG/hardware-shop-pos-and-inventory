# Execute the real backup recheck function without running a backup or touching Docker.
$ErrorActionPreference='Stop'
$tokens=$null
$errorsFound=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'backup-local-postgres.ps1'),[ref]$tokens,[ref]$errorsFound)
if ($errorsFound.Count) {throw 'Backup script syntax invalid.'}
$functions=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Assert-ProtectedBackupCluster'},$true))
if ($functions.Count -ne 1) {throw 'Expected exactly one backup recheck function.'}
. ([scriptblock]::Create($functions[0].Extent.Text))
. (Join-Path $PSScriptRoot 'windows-docker-cluster-identity.ps1')
$Database='hardware_pos_ars'
$originalCluster=[pscustomobject]@{database=$Database;systemIdentifier='7717227515248214050';databaseOid='16384';containerId=('a'*64)}
$script:observed=$originalCluster
$script:checks=0
function Confirm-ArsProtectedDockerCluster([string]$database,[string]$systemIdentifier,[string]$databaseOid) {
 $script:checks++
 $expected=ConvertFrom-ArsDockerClusterIdentity @($database+'|'+$systemIdentifier+'|'+$databaseOid) $database
 Assert-ArsDockerClusterMatch $expected $script:observed
 return $script:observed
}
# Ordinary backups have no optional identity arguments.
$sourceSnapshot=$true
$clusterBound=$false
$ExpectedSystemIdentifier=''
$ExpectedDatabaseOid=''
Assert-ProtectedBackupCluster
if ($script:checks -ne 1) {throw 'Ordinary backup did not recheck identity.'}
# Protected maintenance already captured its caller-bound identity.
$sourceSnapshot=$false
$clusterBound=$true
$ExpectedSystemIdentifier=$originalCluster.systemIdentifier
$ExpectedDatabaseOid=$originalCluster.databaseOid
Assert-ProtectedBackupCluster
if ($script:checks -ne 2) {throw 'Protected backup did not recheck identity.'}
foreach ($mode in @('ordinary','protected')) {
 $sourceSnapshot=$mode -eq 'ordinary'
 $clusterBound=$mode -eq 'protected'
 foreach ($field in @('systemIdentifier','databaseOid','containerId')) {
  $script:observed=[pscustomobject]@{database=$originalCluster.database;systemIdentifier=$originalCluster.systemIdentifier;databaseOid=$originalCluster.databaseOid;containerId=$originalCluster.containerId}
  $script:observed.$field=if ($field -eq 'containerId') {'b'*64} else {'1'}
  $rejected=$false
  try {Assert-ProtectedBackupCluster} catch {
   if ($_.Exception.Message -in @('PostgreSQL cluster identity mismatch.','Protected Docker container changed.')) {$rejected=$true} else {throw}
  }
  if (-not $rejected) {throw "Changed $field was accepted in $mode mode."}
 }
}
$sourceSnapshot=$false
$clusterBound=$false
$before=$script:checks
Assert-ProtectedBackupCluster
if ($script:checks -ne $before) {throw 'Unmanaged backup unexpectedly queried managed identity.'}
Write-Host 'Windows backup identity recheck: ordinary, protected, changed identity/container and unmanaged cases passed.'
