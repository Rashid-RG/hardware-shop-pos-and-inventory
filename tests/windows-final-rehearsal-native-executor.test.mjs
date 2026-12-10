import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
const rehearsal=read('rehearse-windows-update-container.ps1');
const executor=read('windows-compatibility-images.ps1');
test('final rehearsal routes all Docker operations through corrected native process executor',()=>{
 assert.doesNotMatch(rehearsal,/&\s+docker\b/);
 assert.match(rehearsal,/Invoke-ArsCompatibilityNative \$dockerExe \$Arguments/);
 assert.match(rehearsal,/Get-Command docker\.exe -CommandType Application -All -ErrorAction Stop/);
 assert.equal((rehearsal.match(/Test-DisposableDockerReady @\('exec',\$appName,'node','-e',\$probe\) @\(1\)/g)||[]).length,6);
 assert.match(rehearsal,/Test-DisposableDockerReady @\('exec',\$name,'pg_isready'[^\n]+@\(1,2\)/);
});
test('readiness retries only explicit native exit codes, never launch or timeout failures',()=>{
 assert.match(executor,/failure\.Data\['ArsNativeExitCode'\]=\[int\]\$exitCode/);
 assert.match(rehearsal,/\$exit -is \[int\] -and \$exit -ne 0 -and \$exit -in \$RetryExitCodes/);
 assert.match(rehearsal,/if \(\$exit -is \[int\][^\n]+\{return \$false\}\s+throw/);
});
test('rehearsal preserves final stopped backup, disconnected container and rollback gates',()=>{
 for(const text of ['Final stopped backup binding mismatch','--network\',\'none','--single-transaction','Historical records changed during startup','Previous version changed historical records','Final compatibility evidence changed','[IO.FileMode]::CreateNew','activationAllowed=$false'])assert.ok(rehearsal.includes(text),text);
});
