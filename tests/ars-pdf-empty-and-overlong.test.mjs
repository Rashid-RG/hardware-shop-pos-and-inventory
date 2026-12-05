import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {tsImport} from 'tsx/esm/api';
const {renderBusinessReportPdf}=await tsImport('../src/utils/businessReportPdf.ts',import.meta.url);
const brand={name:'ARS Distributors',address:'Galgamuwa',phone:'0770000000'};
const report={title:'Customer collection report',period:'December 2026',headers:['Customer','Amount (LKR)'],moneyColumns:[1],rows:[]};
function pages(pdf){
 return Array.from(pdf.toString('latin1').matchAll(/\bstream\r?\n([\s\S]*?)\r?\nendstream/g),m=>{
  try{const s=inflateSync(Buffer.from(m[1],'latin1')).toString('latin1');return Array.from(s.matchAll(/\[([^\]]*)\]\s*TJ/g),r=>Array.from(r[1].matchAll(/<([\da-f]+)>/gi),x=>Buffer.from(x[1],'hex').toString('latin1')).join('')).join(' ');}catch{return '';}
 }).filter(Boolean);
}
test('empty A4 report preserves message and numbered footer even with many metrics',async()=>{
 const pdf=await renderBusinessReportPdf({...report,summary:Array.from({length:60},(_,i)=>({label:'Metric '+i,value:i}))},brand,null);
 const text=pages(pdf);
 assert.ok(text.length>1);
 assert.ok(text.at(-1).includes('No matching records'));
 for(let i=0;i<text.length;i++){assert.ok(text[i].includes('Powered by RS Nextward'));assert.ok(text[i].includes('Page '+(i+1)+' of '+text.length));}
});
test('oversized report header rejects before automatic pagination',async()=>{
 await assert.rejects(renderBusinessReportPdf({...report,title:'Long report title '.repeat(1800)},brand,null),/printable area/);
});
