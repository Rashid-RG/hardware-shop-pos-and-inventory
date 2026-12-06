# Isolated filesystem primitives only; never touches installed state or database.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-recovery-bootstrap-transaction.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('ars-bootstrap-test-'+[guid]::NewGuid().ToString('N'))
try {
 [void][IO.Directory]::CreateDirectory($root)
 $active=Join-Path $root 'active'
 [void][IO.Directory]::CreateDirectory($active)
 [IO.File]::WriteAllText((Join-Path $active 'helper.ps1'),'original')
 $hashes=[ordered]@{'helper.ps1'=(Get-FileHash -LiteralPath (Join-Path $active 'helper.ps1')).Hash}
 $original=Join-Path $root 'original'
 Copy-ArsBootstrapInventory $active $original $hashes
 if ((Get-ArsBootstrapInventory $original $hashes) -cne 'verified') {throw 'Original copy not verified.'}
 $displaced=Join-Path $root 'displaced'
 [IO.Directory]::Move($active,$displaced)
 if ((Get-ArsBootstrapInventory $active $hashes) -cne 'missing') {throw 'Missing active inventory not recognized.'}
 $restore=Join-Path $root 'restore'
 Copy-ArsBootstrapInventory $original $restore $hashes
 [IO.Directory]::Move($restore,$active)
 if ((Get-ArsBootstrapInventory $active $hashes) -cne 'verified' -or (Get-ArsBootstrapInventory $original $hashes) -cne 'verified') {throw 'Restored inventory mismatch.'}
 [IO.File]::WriteAllText((Join-Path $active 'helper.ps1'),'changed')
 if ((Get-ArsBootstrapInventory $active $hashes) -cne 'invalid') {throw 'Modified bootstrap accepted.'}
 [IO.File]::WriteAllText((Join-Path $original 'extra.txt'),'extra')
 if ((Get-ArsBootstrapInventory $original $hashes) -cne 'invalid') {throw 'Unexpected bootstrap file accepted.'}
 $receipt=Join-Path $root 'intent.json'
 Write-ArsBootstrapReceipt $receipt '{"schema":1}'
 Assert-ArsBootstrapReceipt $receipt '{"schema":1}'
 $rejected=$false
 try {Write-ArsBootstrapReceipt $receipt '{"schema":2}'} catch {$rejected=$true}
 if (-not $rejected) {throw 'Existing intent overwritten.'}
 Assert-ArsBootstrapReceipt $receipt '{"schema":1}'
 $rejected=$false
 try {Assert-ArsBootstrapReceipt $receipt '{"schema":2}'} catch {$rejected=$true}
 if (-not $rejected) {throw 'Changed receipt accepted.'}
} finally {if (Test-Path -LiteralPath $root) {Remove-Item -LiteralPath $root -Recurse -Force}}
