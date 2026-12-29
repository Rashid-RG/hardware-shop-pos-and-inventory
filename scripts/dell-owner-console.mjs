// Standalone Dell TEST console. Local password and phone code stay off
// command lines, log files, and browser URLs.
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {ownerInput} from './dell-owner-input.mjs';
import {reviewDellOwner} from './windows-held-review-request.mjs';
import {staging} from './dell-owner-case.mjs';

let step='WINDOWS';
async function main(){
 if(process.platform!=='win32'||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==2||
  Number(process.versions.node.split('.')[0])<22||
  Object.keys(process.env).some(k=>/^(NODE_(OPTIONS|PATH|EXTRA_CA_CERTS|TLS_REJECT_UNAUTHORIZED|USE_ENV_PROXY|DEBUG|V8_COVERAGE)|SSL_CERT_(FILE|DIR)|ARS_RUNTIME_ROOT|PG(HOST|PORT|OPTIONS|SERVICE|SSLMODE)|DOCKER_(HOST|CONTEXT|TLS_VERIFY|CERT_PATH))$/i.test(k)&&process.env[k]))throw Error();
 const system=join(process.env.SystemRoot,'System32');
 step='WINDOWS-ACCOUNT';
 const sid=execFileSync(join(system,'whoami.exe'),['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-\d+(?:-\d+)+/g);
 if(sid?.length!==1)throw Error();
 process.env.ARS_REVIEW_SID=sid[0];
 console.log('Dell TEST 1.1.10 only. Keep ARS closed and Docker running.');
 console.log('R4 | Wait for the ARS password prompt here. Esc cancels at a prompt.');
 console.log('Your registered email is selected privately. Never send passwords or codes in chat.');
 step='CASE-CHECK';
 console.log('Checking case and registered device');
 const result=await reviewDellOwner({
  async password(correction){
   step='PASSWORD';
   if(correction)console.log('Local login was not accepted. Check Caps Lock and keyboard layout. One entry remains.');
   console.log('Use the local ARS administrator password you used for the original review.');
   return ownerInput('PASSWORD');
  },
  async review(summary){
   step='REVIEW';
   console.log('Credit invoices',summary.invoices,'| Total Rs.',summary.credit,'| Latest Rs.',summary.latest);
   console.log('Cancel if a sale, payment or stock change is missing or uncertain.');
   console.log('After verification the interruption will be archived. No sale will be replayed.');
   const approved=await ownerInput('REVIEW')==='RESUME';
   step='OWNER-SERVICE';
   return approved;
  },
  async signIn(url){
   step='GOOGLE';
   if(!url.startsWith(staging+'/v1/google/authorize?state=')||!/^[A-Za-z0-9_-]{43}$/.test(url.split('state=')[1]))throw Error();
   execFileSync(join(system,'rundll32.exe'),['url.dll,FileProtocolHandler',url],{timeout:30000,windowsHide:false,stdio:'ignore'});
   console.log('Use the original registered Google account in your browser.');
   await ownerInput('GOOGLE');
   step='RECHECK-DEVICE';
  },
  async phone(){
   step='PHONE';
   console.log('Entering a valid code requests your one-time recovery decision.');
   const code=await ownerInput('PHONE');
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
