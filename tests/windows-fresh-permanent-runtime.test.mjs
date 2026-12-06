import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('fresh setup registers permanent storage before publishing setup completion',()=>{
 const setup=read('setup-wizard.ps1');
 assert.ok(setup.indexOf('Initialize-ArsFreshPermanentRuntime $root')<setup.indexOf("Write-ArsSetupCheckpoint 'completed'"));
 const src=read('windows-fresh-permanent-runtime.ps1');
 assert.match(src,/database-ready\.json/);assert.match(src,/completed\.json/);
 assert.match(src,/Business storage exists/);assert.match(src,/No runtime copy permitted/);
 assert.match(src,/SetAccessRuleProtection\(\$true,\$false\)/);assert.match(src,/\[IO.FileMode\]::CreateNew/);
 assert.match(src,/REGISTER DATABASE/);assert.match(src,/originalConfigurationRetained=\$true/);
 assert.doesNotMatch(src,/Remove-Item|docker\s+(rm|volume|stop)|Move-Item/);
});
test('ordinary desktop launch verifies permanent registration and blocks incomplete copy',()=>{
 const src=read('start-local.ps1');
 assert.match(src,/Get-ArsRegisteredPermanentRuntime/);
 assert.match(src,/Unfinished permanent runtime registration/);
 assert.match(src,/windows-database-binding\.ps1/);
});
