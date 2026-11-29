$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-prerequisites.ps1')

# Mock at the structured process boundary, not the old shell command.
function docker { throw 'Docker must use the structured probe.' }
function Invoke-ArsDockerProbe([string]$arguments) {
 switch -Wildcard ($arguments) {
  'context inspect*' { return [pscustomobject]@{ExitCode=0;Lines=@($endpoint)} }
  'info*' { return [pscustomobject]@{ExitCode=$engineExit;Lines=@($engineOS)} }
  'compose version' { return [pscustomobject]@{ExitCode=$composeExit;Lines=@()} }
  'volume ls*' { return [pscustomobject]@{ExitCode=$volumeExit;Lines=@()} }
  'ps -a*' { return [pscustomobject]@{ExitCode=$containerExit;Lines=@()} }
  default { throw 'Unexpected Docker command.' }
 }
}
$volumeExit=0
$containerExit=0
$endpoint='npipe:////./pipe/docker_engine'
$engineExit=0
$engineOS='linux'
$composeExit=0
if ((Get-ArsPrerequisitePlan).Docker -ne 'ready') { throw 'Local Linux engine with Compose must be ready.' }
$composeExit=1
if ((Get-ArsPrerequisitePlan).Docker -ne 'unsupported') { throw 'Missing Compose must block setup.' }
$composeExit=0
$volumeExit=1
if ((Get-ArsPrerequisitePlan).Docker -ne 'installed') { throw 'Failed volume inventory must block readiness.' }
$volumeExit=0
$containerExit=1
if ((Get-ArsPrerequisitePlan).Docker -ne 'installed') { throw 'Failed container inventory must block readiness.' }
$containerExit=0
$engineOS='windows'
if ((Get-ArsPrerequisitePlan).Docker -ne 'unsupported') { throw 'Windows containers must block setup.' }
$engineExit=1
if ((Get-ArsPrerequisitePlan).Docker -ne 'installed') { throw 'An inactive local engine must be reported as installed.' }
$endpoint='ssh://remote.example'
if ((Get-ArsPrerequisitePlan).Docker -ne 'unsupported') { throw 'Remote Docker must block setup.' }
