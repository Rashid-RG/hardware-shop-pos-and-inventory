import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>readFileSync(new URL('../scripts/'+n,import.meta.url),'utf8');
test('Windows graphical activation review only prepares or verifies a proposal',()=>{
 const s=read('show-windows-activation-review.ps1');
 assert.match(s,/Button2/);
 assert.match(s,/-Confirmation 'PREPARE RUNTIME ACTIVATION'/);
 assert.match(s,/-RecoveryId \$id -Verify/);
 assert.match(s,/proposalMatched/);
 assert.doesNotMatch(s,/Start-Process|Remove-Item|Move-Item|Set-ItemProperty/);
 assert.match(read('show-windows-recovery-center.ps1'),/show-windows-activation-review\.ps1/);
 assert.match(read('prepare-windows-runtime-activation.ps1'),/\$Confirmation -cne 'PREPARE RUNTIME ACTIVATION'/);
});

test('protected batch displays ordered worker stages and verifies exit before completion',()=>{
 const ui=read('show-windows-activation-review.ps1');
 const worker=read('prepare-windows-update-batch.ps1');
 const stages=['runtime','database','compatibility','proposal','protected-review'];
 assert.match(ui,/StandardOutput\.ReadLineAsync\(\)/);
 assert.match(ui,/\$n -lt 100/);
 assert.match(ui,/\$reviewJob\.stage -lt \$preparationStages\.Count/);
 assert.match(ui,/\$reviewJob\.invalid -or -not \$reviewJob\.eof -or -not \$reviewJob\.complete/);
 assert.match(ui,/\$reviewJob\.process\.ExitCode -ne 0/);
 assert.ok(ui.indexOf('if ($reviewJob.process.ExitCode -ne 0)')<ui.indexOf('All protected preparation checks completed'));
 assert.ok(ui.includes("'"+stages.join("','")+"'"));
 let previous=-1;
 for(const stage of stages){
  const position=worker.indexOf('ARS_PREPARATION_STAGE='+stage);
  assert.ok(position>previous,stage);previous=position;
 }
 assert.ok(worker.indexOf('ARS_PREPARATION_COMPLETE=')>previous);
 assert.match(ui,/Live activation is still locked; maintenance remains active/);
});
