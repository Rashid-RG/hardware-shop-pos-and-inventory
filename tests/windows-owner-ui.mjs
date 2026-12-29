import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {ownerChannel} from '../scripts/windows-owner-entry.mjs';
import {staging} from '../scripts/dell-owner-case.mjs';

test('owner dialog prompts bind replies, protect secrets, refuse arbitrary links and cancel on disconnect',async()=>{
 const input=new PassThrough(),out=[],launch=[];
 const ui=ownerChannel(input,{write:s=>out.push(JSON.parse(s))},url=>launch.push(url));
 const answer=async(p,value)=>{
  input.write(out.at(-1).id+'\t'+value+'\n');
  return p;
 };
 assert.equal(await answer(ui.password(false),' p ä '),' p ä ');
 assert.equal(await answer(ui.confirmBackup(),'BACKUP'),true);
 assert.equal(await answer(ui.review({invoices:'2',credit:'120.00',latest:'95'}),'RESUME'),true);
 await assert.rejects(ui.signIn('https://invalid.example'),{reviewCode:'GOOGLE'});
 const url=staging+'/v1/google/authorize?state='+'a'.repeat(43);
 await answer(ui.signIn(url),'CONTINUE');
 assert.deepEqual(launch,[url]);
 assert.equal(await answer(ui.phone(),'012345'),'012345');
 assert.ok(!JSON.stringify(out).includes('012345')&&!JSON.stringify(out).includes(' p ä ')&&!JSON.stringify(out).includes('state='));
 const last=ui.phone();
 input.write('1\t012345\n');
 await assert.rejects(last,{reviewCode:'CANCELLED'});
 const pending=ui.password(false);
 input.end();
 await assert.rejects(pending,{reviewCode:'CANCELLED'});
});
if(process.platform==='win32')test('Windows 5.1 renders the built-in review and transfers masked dummy answers through private pipes',t=>{
 const dir=mkdtempSync(join(tmpdir(),'ars-owner-ui-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const script=readFileSync('scripts/windows-owner-review.ps1','utf8');
 const fixture=String.raw`
 $auto=New-Object Windows.Forms.Timer
 $auto.Interval=100
 $auto.Add_Tick({
  if ($state.done) {
   $auto.Stop()
   if ($title.Text -ceq 'Interruption archived') {$script:ok=$true}
   $cancel.PerformClick()
  } elseif ($null -ne $state.pending) {
   if ($box.Visible) {
    if (-not $box.UseSystemPasswordChar) {$script:unmasked=$true}
    $box.Text=if ($box.MaxLength -eq 6) {'012345'} else {' a&b+'+[char]233+'! '}
   }
   $next.PerformClick()
  }
 })
 $auto.Start()
 `;
 const child=join(dir,'fixture.cjs');
 writeFileSync(child,`
 const steps=[['PASSWORD',' a&b+é! '],['BACKUP','BACKUP'],['REVIEW','RESUME'],['GOOGLE','CONTINUE'],['PHONE','012345']];
 let i=0;
 function next(){console.log(JSON.stringify({kind:steps[i][0],id:i+1,invoices:'4',credit:'12.00',latest:'2.00'}));}
 const input=require('node:readline').createInterface({input:process.stdin});
 input.on('line',s=>{
  if(s!==(i+1)+'\\t'+steps[i][1])process.exit(1);
  if(++i===steps.length){console.log('{"kind":"ARCHIVED"}');input.close();process.stdin.unref();}
  else next();
 });
 console.log('{"kind":"CHECK","code":"SIGNED-BUILD"}');
 next();`);
 const literal=s=>"'"+s.replaceAll("'","''")+"'";
 const source=script.replaceAll('$PSScriptRoot',literal(resolve('scripts')))
  .replace('try {$timer.Start();',fixture+'\n try {$timer.Start();')
  .replace(/^\$settings.FileName=.*$/m,'$settings.FileName='+literal(process.execPath))
  .replace(/^\$settings.Arguments=.*$/m,'$settings.Arguments='+literal('"'+child+'"'))
  +"\nif (-not $script:ok -or $script:unmasked) {throw 'Owner presentation failed.'}\n";
 const path=join(dir,'ui.ps1');
 writeFileSync(path,'\uFEFF'+source);
 const result=execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
  ['-NoProfile','-STA','-ExecutionPolicy','Bypass','-File',path],{windowsHide:true,encoding:'utf8',timeout:30000});
 assert.doesNotMatch(result,/012345|a&b/);
});
