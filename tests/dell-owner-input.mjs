import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {ownerInput} from '../scripts/dell-owner-input.mjs';

function terminal(){
 const input=new PassThrough();
 input.isTTY=true;
 input.setRawMode=on=>{input.isRaw=on;};
 let shown='';
 const output={isTTY:true,write:text=>{shown+=text;}};
 return {input,output,screen:()=>shown};
}
test('Dell TEST R3 in-place login, review and phone prompts stay visible with no redraw or secret echo',async()=>{
 const {input,output,screen}=terminal();
 for(const [step,label,text,expected] of [
  ['EMAIL','ARS administrator email','test@example.invalid','test@example.invalid'],
  ['PASSWORD','ARS password',' test-ä#1 ',' test-ä#1 '],
  ['REVIEW','Type RESUME','RESUMX\bE','RESUME'],
  ['GOOGLE','Google sign-in','',''],
  ['PHONE','six-digit','012345','012345']
 ]){
  const result=ownerInput(step,input,output);
  assert.ok(screen().includes(label));
  assert.equal(input.isRaw,true);
  input.write(text+'\r\n');
  assert.equal(await result,expected);
  assert.equal(input.isRaw,false);
  assert.equal(input.listenerCount('data'),0);
 }
 assert.doesNotMatch(screen(),/test-ä|012345|\x1b|\r/);
 assert.match(screen(),/\*{6}/);
});
test('Dell TEST R3 stops if echo protection fails and rejects extra lines, invalid codes, Esc and Ctrl+C',async()=>{
 const {input,output,screen}=terminal();
 input.setRawMode=()=>{};
 await assert.rejects(ownerInput('PASSWORD',input,output),{reviewCode:'CONSOLE'});
 assert.equal(screen().trim(),'');
 for(const [kind,text,reviewCode] of [
  ['PASSWORD','\x03','CANCELLED'],['REVIEW','\x1b','CANCELLED'],
  ['PHONE','1234\r','PHONE-FORMAT'],['PASSWORD','one\ntwo\n','ONE-LINE'],
  ['PASSWORD','\r','PASSWORD-EMPTY'],['GOOGLE','no\r','CANCELLED']
 ]){
  const t=terminal();
  const result=ownerInput(kind,t.input,t.output);
  t.input.write(text);
  await assert.rejects(result,{reviewCode});
  assert.equal(t.input.isRaw,false);
 }
});
