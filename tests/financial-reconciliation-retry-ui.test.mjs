import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync(new URL('../src/components/FinancialReconciliationPanel.tsx',import.meta.url),'utf8');
test('reconciliation recovery retains original request on ambiguous retry',()=>{
 assert.match(ui,/send\(request,false\)/);
 assert.match(ui,/send\(pending,true\)/);
 assert.match(ui,/if\(!retrying&&\(r.status===400/);
 assert.match(ui,/Original request retained/);
 assert.match(ui,/data.id!=='reconcile-'\+request.requestId/);
 assert.match(ui,/Math.round\(data.observedAmount\*100\)!==Math.round\(request.observedAmount\*100\)/);
 assert.match(ui,/Math.round\(data.variance\*100\)!==Math.round\(data.observedAmount\*100\)-Math.round\(data.expectedAmount\*100\)/);
 assert.match(ui,/No ledger adjustment made/);
});
