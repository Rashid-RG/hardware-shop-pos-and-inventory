import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {ownerFormScript,dialogConfig,parseDialog} from '../scripts/dell-owner-dialog.mjs';

const encoded=x=>Buffer.from(JSON.stringify(x)).toString('base64');
const totals={invoices:'2',credit:'4500.00',latest:'3300.00'};
const login={email:'example@example.invalid',password:' a&b+é! '};
test('local dialog transport retains password whitespace and leading phone zeros, never accepts incomplete replies',()=>{
 assert.deepEqual(parseDialog('LOGIN',encoded({status:'ok',first:' '+login.email,second:login.password})),login);
 assert.equal(parseDialog('PHONE',encoded({status:'ok',first:'012345'})),'012345');
 assert.throws(()=>parseDialog('PHONE',encoded({status:'ok',first:'12345'})),{reviewCode:'PHONE-FORMAT'});
 assert.throws(()=>parseDialog('LOGIN',encoded({status:'ok',first:'a',second:''})),{reviewCode:'LOGIN-EMPTY'});
 assert.equal(parseDialog('REVIEW',encoded({status:'ok',first:'resume'})),false);
 assert.equal(parseDialog('REVIEW',encoded({status:'ok',first:'RESUME'})),true);
 assert.throws(()=>dialogConfig('REVIEW',{...totals,latest:'bad'}),{reviewCode:'TOTALS'});
 for(const kind of ['LOGIN','REVIEW','GOOGLE','PHONE']){
  const config=dialogConfig(kind,totals);
  assert.ok(config.title&&config.button&&config.timeout>0);
  assert.throws(()=>parseDialog(kind,encoded({status:'cancel'})),{reviewCode:'CANCELLED'});
  assert.throws(()=>parseDialog(kind,encoded({status:'timeout'})),{reviewCode:kind+'-TIMEOUT'});
  assert.throws(()=>parseDialog(kind,'invalid'),{reviewCode:kind+'-REPLY'});
 }
});
if(process.platform==='win32')test('Windows PowerShell creates the four native owner forms, masks secrets, submits dummy inputs and handles cancel and timeout',()=>{
 // Exercise the UI only. No case lookup, real credentials, DB or broker.
 const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const fixture=String.raw`
 if($config.kind -eq 'LOGIN'){
  if(!$second.UseSystemPasswordChar -or $first.UseSystemPasswordChar){throw 'Login visibility'}
  $first.Text='example@example.invalid'
  $second.Text=' a&b+'+[char]233+'! '
 }
 if($config.kind -eq 'PHONE'){
  if(!$first.UseSystemPasswordChar){throw 'Code visibility'}
  $first.Text='012345'
 }
 if($config.kind -eq 'REVIEW'){
  if(!$info.Text.Contains('3300.00')){throw 'Totals missing'}
  $first.Text='RESUME'
 }
 if($config.kind -eq 'GOOGLE' -and $null -ne $form.AcceptButton){throw 'Unintended submit'}
 if([Environment]::UserInteractive){
  if($config.scenario -ne 'timeout'){
   $form.Add_Shown({
    if($config.scenario -eq 'cancel'){$cancel.PerformClick()}else{$ok.PerformClick()}
   })
  }
  $answer=$form.ShowDialog()
 }else{
  $form.CreateControl()
  $answer=[Windows.Forms.DialogResult]::OK
  if($config.scenario -eq 'cancel'){$answer=[Windows.Forms.DialogResult]::Cancel}
  if($config.scenario -eq 'timeout'){$form.Tag='timeout'}
 }
 `;
 const script=ownerFormScript.replace('$answer=$form.ShowDialog()',fixture);
 assert.notEqual(script,ownerFormScript);
 const run=(kind,scenario='ok')=>{
  const data=execFileSync(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',script],{
   windowsHide:true,encoding:'utf8',timeout:18000,input:JSON.stringify({...dialogConfig(kind,totals),scenario,timeout:scenario==='timeout'?250:5000})});
  assert.doesNotMatch(data,/example@example|012345/);
  return parseDialog(kind,data);
 };
 assert.deepEqual(run('LOGIN'),login);
 assert.equal(run('PHONE'),'012345');
 assert.equal(run('REVIEW'),true);
 assert.equal(run('GOOGLE'),true);
 assert.throws(()=>run('LOGIN','cancel'),{reviewCode:'CANCELLED'});
 assert.throws(()=>run('PHONE','timeout'),{reviewCode:'PHONE-TIMEOUT'});
});
