// Private, line-oriented child of the signed Windows dialog. Never place
// credentials in command arguments, URLs, diagnostic output or files.
import {createInterface} from 'node:readline';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {staging} from './dell-owner-case.mjs';
import {reviewInstalledOwner112} from './windows-held-review-request.mjs';

function stop(reviewCode){return Object.assign(Error('Owner review stopped.'),{reviewCode});}
export function ownerChannel(input,output,launch){
 let pending,serial=0;
 const lines=createInterface({input,crlfDelay:Infinity,terminal:false});
 const send=data=>output.write(JSON.stringify(data)+'\n');
 const cancel=()=>pending?.reject(stop('CANCELLED'));
 lines.on('close',cancel);
 lines.on('error',cancel);
 lines.on('line',line=>{
  const prompt=pending;
  if(!prompt)return;
  if(line.length>300||!line.startsWith(prompt.id+'\t'))return cancel();
  const value=line.slice(line.indexOf('\t')+1);
  if(!value||/[\u0000-\u001f\u007f]/.test(value))return cancel();
  prompt.resolve(value);
 });
 const ask=async(kind,data={})=>{
  if(lines.closed||pending)throw stop('CANCELLED');
  const id=++serial;
  let timer;
  try{
   return await new Promise((resolve,reject)=>{
    pending={id,resolve,reject};
    timer=setTimeout(()=>reject(stop('TIMEOUT')),kind==='PHONE'?90000:300000);
    send({kind,id,...data});
   });
  }finally{clearTimeout(timer);pending=null;}
 };
 return {
  async password(correction){return ask('PASSWORD',{correction});},
  async confirmBackup(){return (await ask('BACKUP'))==='BACKUP';},
  async review({invoices,credit,latest}){
   if(![invoices,credit,latest].every(v=>typeof v==='string'&&/^\d{1,18}(?:\.\d{1,8})?$/.test(v)))throw stop('TOTALS');
   return (await ask('REVIEW',{invoices,credit,latest}))==='RESUME';
  },
  async signIn(url){
   if(typeof url!=='string'||!url.startsWith(staging+'/v1/google/authorize?state=')||
      !/^[a-zA-Z0-9_-]{43}$/.test(url.slice((staging+'/v1/google/authorize?state=').length)))throw stop('GOOGLE');
   launch(url);
   if(await ask('GOOGLE')!=='CONTINUE')throw stop('CANCELLED');
  },
  async phone(){return ask('PHONE');},
  close(){lines.close();}
 };
}
async function main(){
 if(process.platform!=='win32'||process.argv.length!==2||process.stdin.isTTY||process.stdout.isTTY||
    Number(process.versions.node.split('.')[0])<22||
    Object.keys(process.env).some(k=>/^(NODE_(OPTIONS|PATH|EXTRA_CA_CERTS|TLS_REJECT_UNAUTHORIZED|USE_ENV_PROXY|DEBUG|V8_COVERAGE)|SSL_CERT_(FILE|DIR)|ARS_RUNTIME_ROOT|PG(HOST|PORT|OPTIONS|SERVICE|SSLMODE)|DOCKER_(HOST|CONTEXT|TLS_VERIFY|CERT_PATH))$/i.test(k)&&process.env[k]))
  throw stop('WINDOWS');
 const ui=ownerChannel(process.stdin,process.stdout,url=>execFileSync(join(process.env.SystemRoot,'System32','rundll32.exe'),
  ['url.dll,FileProtocolHandler',url],{timeout:30000,windowsHide:false,stdio:'ignore'}));
 let step='VERSION';
 try{
  const result=await reviewInstalledOwner112(ui,code=>{
   step=code;
   console.log(JSON.stringify({kind:'CHECK',code}));
  });
  if(result?.state!=='windows-owner-112-archived'||result.operationalReady!==false||result.automaticReplayAllowed!==false)throw stop('FINAL-CHECK');
  console.log(JSON.stringify({kind:'ARCHIVED'}));
 }catch(error){throw stop(error?.reviewCode??step);}
 finally{ui.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(error=>{
  console.log(JSON.stringify({kind:'STOP',code:/^[A-Z-]{2,30}$/.test(error?.reviewCode)?error.reviewCode:'WINDOWS'}));
  process.exitCode=1;
 });
}
