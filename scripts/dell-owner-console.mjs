// Standalone Dell TEST console. Local password and phone code stay off
// command lines, log files, and browser URLs.
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {reviewDellOwner} from './windows-held-review-request.mjs';
import {staging} from './dell-owner-case.mjs';

let step='WINDOWS';
async function ask(label,hidden=false,timeout=180000){
 const output=hidden?new Writable({write(chunk,encoding,done){done();}}):process.stdout;
 const rl=createInterface({input:process.stdin,output,terminal:true,historySize:0});
 const abort=new AbortController();
 const timer=setTimeout(()=>abort.abort(),timeout);
 rl.once('SIGINT',()=>abort.abort());
 try{
  process.stdout.write(label+' ');
  return await rl.question('',{signal:abort.signal});
 }finally{
  clearTimeout(timer);
  rl.close();
  process.stdin.pause();
  if(hidden)console.log();
 }
}
async function main(){
 if(process.platform!=='win32'||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==2||
  Number(process.versions.node.split('.')[0])<22||
  Object.keys(process.env).some(k=>/^(NODE_(OPTIONS|PATH|EXTRA_CA_CERTS|TLS_REJECT_UNAUTHORIZED|USE_ENV_PROXY|DEBUG|V8_COVERAGE)|SSL_CERT_(FILE|DIR)|ARS_RUNTIME_ROOT|PG(HOST|PORT|OPTIONS|SERVICE|SSLMODE)|DOCKER_(HOST|CONTEXT|TLS_VERIFY|CERT_PATH))$/i.test(k)&&process.env[k]))throw Error();
 const system=join(process.env.SystemRoot,'System32');
 const sid=execFileSync(join(system,'whoami.exe'),['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-\d+(?:-\d+)+/g);
 if(sid?.length!==1)throw Error();
 process.env.ARS_REVIEW_SID=sid[0];
 console.log('Dell TEST 1.1.10 only. Keep ARS closed and Docker running.');
 console.log('Use your local ARS administrator login. Never send passwords or codes in chat.');
 const email=await ask('ARS email');
 const password=await ask('ARS password (hidden)',true);
 const result=await reviewDellOwner({email,password},{
  async review({invoices,credit,latest}){
   console.log('Credit invoices',invoices,'| Total Rs.',credit,'| Latest Rs.',latest);
   console.log('Continue only if these records are complete and no sale, payment or stock change is missing.');
   console.log('This will archive the interruption and allow normal startup checks. No sales will be replayed.');
   return await ask('Type RESUME to continue, or press Enter to stop.')==='RESUME';
  },
  async signIn(url){
   step='GOOGLE';
   if(!url.startsWith(staging+'/v1/google/authorize?state=')||!/^[A-Za-z0-9_-]{43}$/.test(url.split('state=')[1]))throw Error();
   execFileSync(join(system,'rundll32.exe'),['url.dll,FileProtocolHandler',url],{timeout:30000,windowsHide:true});
   await ask('Complete Google sign-in in your browser, then return here and press Enter.');
  },
  async phone(){
   step='PHONE';
   const code=await ask('Enter a fresh six-digit authenticator code (hidden)',true,60000);
   step='DECISION';
   return code;
  }
 },stage=>{step=stage;console.log('Checking',stage);});
 if(result.state!=='dell-test-review-archived')throw Error();
 console.log('RESULT OWNER-ARCHIVED. Open ARS normally. Wait for System ready and check the latest invoice before billing.');
}
main().catch(error=>{
 console.log('STOP '+(/^[A-Z-]{2,30}$/.test(error.reviewCode)?error.reviewCode:step)+'. Leave ARS closed. Keep all files intact.');
 process.exitCode=1;
});
