// Dell TEST console only. Print prompts directly and never redraw them.
// The OS must stop echoing input before we ask for any credentials.
function stop(reviewCode){return Object.assign(Error('Owner input stopped.'),{reviewCode});}
const prompts=Object.freeze({
 EMAIL:'ARS administrator email',
 PASSWORD:'ARS password (masked)',
 REVIEW:'Type RESUME to confirm, or press Enter to cancel',
 GOOGLE:'After successful Google sign-in, press Enter here. Esc cancels',
 PHONE:'Fresh six-digit authenticator code (masked)'
});
export async function ownerInput(kind,input=process.stdin,output=process.stdout){
 if(!Object.hasOwn(prompts,kind)||input.isTTY!==true||output.isTTY!==true||
    typeof input.setRawMode!=='function'||input.isRaw===true)throw stop('CONSOLE');
 const hidden=kind==='PASSWORD'||kind==='PHONE';
 const limit=kind==='PASSWORD'?128:kind==='PHONE'?6:254;
 let value='',timer,read,ended,failed;
 input.pause();
 try{
  input.setRawMode(true);
  if(input.isRaw!==true)throw stop('CONSOLE');
  input.setEncoding('utf8');
  return await new Promise((resolve,reject)=>{
   const fail=code=>reject(stop(code));
   ended=()=>fail('INPUT-CLOSED');
   failed=()=>fail('INPUT-ERROR');
   read=chunk=>{
    // Never pass pasted extra lines to a later prompt.
    if(/[\r\n]/.test(chunk.replace(/\r?\n$|\r$/,'')))return fail('ONE-LINE');
    for(const ch of chunk){
     if(ch==='\r'||ch==='\n'){
      if(kind==='GOOGLE'&&value!=='')return fail('CANCELLED');
      if(kind==='PHONE'&&!/^\d{6}$/.test(value))return fail('PHONE-FORMAT');
      if(kind==='PASSWORD'&&!value)return fail('PASSWORD-EMPTY');
      if(kind==='EMAIL'&&!value.trim())return fail('EMAIL-EMPTY');
      return resolve(kind==='EMAIL'?value.trim():value);
     }
     if(ch==='\x03'||ch==='\x1b'||ch==='\x04')return fail('CANCELLED');
     if(ch==='\b'||ch==='\x7f'){
      if(value.length){
       value=Array.from(value).slice(0,-1).join('');
       output.write('\b \b');
      }
      continue;
     }
     if(/[\x00-\x1f\x7f-\x9f]/.test(ch)||value.length+ch.length>limit)return fail('INVALID-INPUT');
     value+=ch;
     output.write(hidden?'*':ch);
    }
   };
   timer=setTimeout(()=>fail(kind+'-TIMEOUT'),kind==='PHONE'?90000:kind==='GOOGLE'?180000:300000);
   input.once('end',ended);
   input.once('error',failed);
   input.on('data',read);
   output.write('\n'+prompts[kind]+'\n> ');
   input.resume();
  });
 }finally{
  clearTimeout(timer);
  input.pause();
  if(read)input.off('data',read);
  if(ended)input.off('end',ended);
  if(failed)input.off('error',failed);
  if(input.isRaw)input.setRawMode(false);
  value='';
  output.write('\n');
 }
}
