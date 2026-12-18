$ErrorActionPreference='Stop'
$source=Get-Content -LiteralPath "$PSScriptRoot\..\scripts\setup-wizard.ps1" -Raw
$tokens=$null
$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'Wizard parse failure.' }
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-ArsFreshTestMail'},$true)
function Assert-ArsPlainPath($file) { if ((Get-Item $file).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Link' } }
$root=Join-Path $env:TEMP ([guid]::NewGuid().ToString())
[void](New-Item -ItemType Directory -Path $root)
try {
 $file=Join-Path $root 'rsn-pilot-mail.txt'
 $manifest=Join-Path $root 'PILOT-FILES.json'
 Set-Content -LiteralPath $manifest -Value '{}' -Encoding ASCII
 . ([scriptblock]::Create($fn.Extent.Text))
 if (@(Get-ArsFreshTestMail $root).Count) { throw 'Unexpected default provisioning.' }
 $local=[Text.Encoding]::ASCII.GetBytes('https://fixture.invalid')
 $blocked=$false
 try { Get-ArsFreshTestMail $root -LocalProfile $local } catch { $blocked=$true }
 if (!$blocked) { throw 'Unapproved local relay accepted.' }
 [IO.File]::WriteAllText($file,'https://fixture.invalid')
 $hash=(Get-FileHash $file).Hash.ToLowerInvariant()
 Set-Content $manifest ('{"rsn-pilot-mail.txt":{"sha256":"'+$hash+'"}}') -Encoding ASCII
 $blocked=$false
 try { Get-ArsFreshTestMail $root } catch { $blocked=$true }
 if (!$blocked) { throw 'Unapproved relay accepted.' }
 # Substitute the fixture pin only in this extracted, in-memory function.
 . ([scriptblock]::Create($fn.Extent.Text.Replace('3a7a8e4e3d64e787daabfbc335d55f53919f82f47691e826cbcec8b876d028ed',$hash)))
 $a=@(Get-ArsFreshTestMail $root)
 $b=@(Get-ArsFreshTestMail $root)
 if ($a.Count -ne 9 -or $a[1] -eq $b[1] -or $a[1] -cnotmatch '^ARS_MANAGED_MAIL_BOOTSTRAP_ID=[0-9a-f-]{36}$' -or $a -notcontains 'ARS_MANAGED_MAIL_STAGING_ENROLLMENT=true' -or @($a -match '=false$').Count -ne 5) { throw 'Invalid fresh TEST settings.' }
 $blocked=$false
 try { Get-ArsFreshTestMail $root -LocalProfile $local } catch { $blocked=$true }
 if (!$blocked) { throw 'Packaged profile override accepted.' }
 Remove-Item -LiteralPath $file
 Set-Content -LiteralPath $manifest -Value '{}' -Encoding ASCII
 $fromFile=@(Get-ArsFreshTestMail $root -LocalProfile $local)
 if ($fromFile.Count -ne 9 -or $fromFile[1] -eq $a[1] -or (Compare-Object ($fromFile | Where-Object {$_ -notmatch 'BOOTSTRAP_ID'}) ($a | Where-Object {$_ -notmatch 'BOOTSTRAP_ID'}))) { throw 'Local profile configuration differs.' }
 if (Test-Path "$root\.env.local") { throw 'Unexpected runtime mutation.' }
 Write-Host 'Fresh TEST mail fixture passed.'
} finally { Remove-Item -LiteralPath $root -Recurse -Force }
