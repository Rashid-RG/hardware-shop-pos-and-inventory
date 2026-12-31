$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Windows CI only' }
$source=(Resolve-Path source).Path
if ((git -C $source rev-parse HEAD) -ne $env:GITHUB_SHA) {throw 'Wrong application commit'}
$build=Join-Path $env:RUNNER_TEMP 'clean-practice'
$trial=Join-Path $env:RUNNER_TEMP 'ars-trial-check'
$deliver=Join-Path $env:GITHUB_WORKSPACE 'output'
$kit=Join-Path $deliver 'Kit'
$zip=Join-Path $kit 'practice.zip'
New-Item -ItemType Directory $build,$kit | Out-Null
foreach($f in @('dist','package.json','package-lock.json')){
 Copy-Item (Join-Path $source $f) $build -Recurse
}
Remove-Item -LiteralPath (Join-Path $build 'dist/server.cjs.map')
Copy-Item "$source/scripts/verify-installed-release-readiness.mjs" "$build/verify.mjs"
Copy-Item "$PSScriptRoot/ledger.mjs","$PSScriptRoot/shop.mjs","$PSScriptRoot/start.mjs" $build
Push-Location $build
try{
 npm.cmd ci --omit=dev --ignore-scripts --no-fund --no-audit
 if($LASTEXITCODE -ne 0){throw 'Locked production dependencies failed.'}
}finally{Pop-Location}
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
Copy-Item $node "$build/node.exe"
$nodeLicense=Join-Path (Split-Path $node) 'LICENSE'
if(Test-Path $nodeLicense){Copy-Item $nodeLicense "$build/NODE-LICENSE.txt"}
else{Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/nodejs/node/$(node -v)/LICENSE" -OutFile "$build/NODE-LICENSE.txt"}
$pg=(Get-ChildItem "$env:ProgramFiles\PostgreSQL" -Directory | Where-Object {($_.Name -match '^(16|17|18)$') -and (Test-Path "$($_.FullName)\bin\initdb.exe")} | Sort-Object Name | Select-Object -First 1)
if(!$pg){throw 'No supported disposable PostgreSQL build'}
$target="$build\postgres"
New-Item -ItemType Directory "$target\bin","$target\lib" | Out-Null
foreach($f in @('initdb.exe','postgres.exe','pg_ctl.exe','*.dll')){Copy-Item "$($pg.FullName)\bin\$f" "$target\bin"}
Copy-Item "$($pg.FullName)\lib\*.dll" "$target\lib"
Copy-Item "$($pg.FullName)\share" "$target\share" -Recurse
Get-ChildItem $pg.FullName -File | Where-Object Name -match 'copyright|license|notice' | Copy-Item -Destination $target
Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/postgres/postgres/REL_$($pg.Name)_STABLE/COPYRIGHT" -OutFile "$target\COPYRIGHT.txt"
Write-Host "Bundled PostgreSQL $($pg.Name) runtime. No data directories."
if(Test-Path "$target\data"){throw 'Unexpected database'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($build,$zip,[IO.Compression.CompressionLevel]::Optimal,$false)
$hash=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
foreach($name in @('Offline.xml','Open-ARS-Test.cmd','Readme.txt')){
 $text=(Get-Content -Raw -LiteralPath "$PSScriptRoot\$name").Replace('PAYLOAD_HASH',$hash).Replace('SOURCE_COMMIT',$env:GITHUB_SHA)
 if($name -eq 'Open-ARS-Test.cmd'){$text=$text.Replace('CONFIG_HASH',(Get-FileHash "$deliver\Offline.xml").Hash)}
 [IO.File]::WriteAllText("$deliver\$name",($text -replace '\r?\n',[Environment]::NewLine),[Text.Encoding]::ASCII)
}
$xml=[xml](Get-Content "$deliver\Offline.xml" -Raw)
$c=$xml.Configuration
if ($c.Networking -ne 'Disable' -or $c.ClipboardRedirection -ne 'Disable' -or $c.PrinterRedirection -ne 'Disable' -or $c.MappedFolders.MappedFolder.ReadOnly -ne 'true' -or @($c.MappedFolders.MappedFolder).Count -ne 1 -or $c.MappedFolders.MappedFolder.SandboxFolder -ne 'C:\Kit') {throw 'Unsafe mapping'}
[void][scriptblock]::Create($c.LogonCommand.Command.Split('"')[1])
$hostLines=Get-Content -LiteralPath "$deliver\Open-ARS-Test.cmd" | Where-Object { $_ -match '^ "' } | ForEach-Object { $_.Trim().TrimEnd('^').Trim().Trim('"') }
if (@($hostLines).Count -lt 8) {throw 'Launcher script missing'}
[void][scriptblock]::Create(($hostLines -join ' '))
if((Get-Content "$deliver\Open-ARS-Test.cmd" -Raw) -match 'CONFIG_HASH|PAYLOAD_HASH') {throw 'Unbound launcher'}
[IO.Compression.ZipFile]::ExtractToDirectory($zip,$trial)
Push-Location $trial
try{
 & .\node.exe .\start.mjs
 if ($LASTEXITCODE -ne 0){throw 'Practice boot verification failed.'}
}finally{Pop-Location}
Write-Host "Verified unmodified test payload SHA256 $hash"
