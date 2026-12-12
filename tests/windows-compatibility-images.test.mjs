import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('dependency preparation uses exact local images and only package inputs',()=>{
 const source=read('windows-compatibility-images.ps1');
 assert.match(source,/windows-setup-destination\.ps1/);assert.match(source,/--pull=never/);assert.match(source,/npm ci --include=dev --ignore-scripts/);
 assert.match(source,/--network','none'/);assert.match(source,/--cap-drop','ALL'/);
 assert.match(source,/\$container\+':\/app\/package-lock.json'/);
 assert.match(source,/\$container\+':\/app\/package.json'/);
 assert.doesNotMatch(source,/--mount|--volume|docker\s+system\s+prune|docker\s+volume\s+rm|DATABASE_URL/);
 assert.match(source,/\[IO.FileMode\]::CreateNew/);assert.match(source,/\$stream.Flush\(\$true\)/);
});
test('dependency preparation precedes orchestration and review is read-only',()=>{
 const entry=read('installed-coordinator-entry.mjs');
 assert.match(entry,/native.prepareCompatibilityImages\(previous,candidate,!reviewOnly&&!recovering\)/);
 assert.ok(entry.indexOf('native.prepareCompatibilityImages')<entry.indexOf('return await orchestrateInstalledUpdate'));
 const source=read('windows-compatibility-images.ps1');
 assert.match(source,/if \(-not \$Prepare\) \{throw/);
});
