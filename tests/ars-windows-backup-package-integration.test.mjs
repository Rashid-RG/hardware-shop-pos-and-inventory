import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('both native Windows installers verify backup tool inventory after writing final zip',()=>{
 const s=read('package-windows-supervisor.ps1');
 assert.match(s,/Add-ArsRclonePayload \$runtime/);
 assert.match(s,/\$check=\[IO.Compression.ZipFile\]::OpenRead\(\$output\)/);
 assert.match(s,/Embedded backup utility inventory mismatch/);
 assert.match(s,/Embedded backup utility checksum mismatch/);
 // PowerShell's case-insensitive automatic $Matches is overwritten by regex
 // operators; ZIP inventory must use a separate variable.
 assert.doesNotMatch(s,/\$matches\s*=\s*@\(/i);
 assert.match(s,/\$zipEntries=@\(\$check\.Entries/);
 assert.match(s,/\$stream=\$zipEntries\[0\]\.Open\(\)/);
 const publisher=read('windows-bundle-rclone.ps1');
 assert.doesNotMatch(publisher,/\$matches\s*=\s*@\(/i);
 assert.match(publisher,/ExtractToFile\(\$zipEntries\[0\]/);
 const runtime=read('windows-rclone-runtime.ps1');
 assert.match(runtime,/@\('rclone.exe','COPYING','README.txt'\)/);
 assert.match(runtime,/ReparsePoint/);
 assert.match(runtime,/Get-FileHash -LiteralPath \$file -Algorithm SHA256/);
});
test('fresh, copied and interrupted setup validate bundled backup files',()=>{
 const s=read('setup-wizard.ps1');
 assert.match(s,/Get-ArsBundledRclone \$root/);
 assert.match(s,/Copy-ArsPilotRelease \$root \$destination\s+\[void\]\(Get-ArsBundledRclone \$destination\)/);
 assert.match(s,/Get-ArsBundledRclone \$project/);
 const storage=read('windows-fresh-permanent-runtime.ps1');
 assert.match(storage,/originalConfigurationRetained=\$true/);
 assert.match(storage,/Business storage exists/);
});
