import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync(new URL('../src/components/FifoPaymentPanel.tsx',import.meta.url),'utf8');
const parent=readFileSync(new URL('../src/components/OutstandingPlanningPanel.tsx',import.meta.url),'utf8');
test('ambiguous payment retries preserve exact request and verify confirmed totals before clearing',()=>{
 assert.match(ui,/const retrying=!!pending/);
 assert.match(ui,/const d=pending\|\|/);
 assert.match(ui,/if\(!retrying&&\[400,409\].includes\(r.status\)/);
 assert.match(ui,/v.error!=='FIFO request already used.'/);
 assert.match(ui,/v.receipts.length!==d.expected.length/);
 assert.match(ui,/Math.round\(v.total\*100\)!==Math.round\(d.amount\*100\)/);
 assert.match(ui,/Do not post a replacement payment/);
 assert.match(parent,/key=\{JSON.stringify\(\[owner,shopId\]\)\}/);
});
