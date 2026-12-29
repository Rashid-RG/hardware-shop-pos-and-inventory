// Standalone Dell TEST console. Local password and phone code stay off
// command lines, log files, and browser URLs.
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {ownerDialog} from './dell-owner-dialog.mjs';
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
 console.log('Use your local ARS administrator login. Never send passwords or codes in chat.');
 step='LOGIN';
 console.log('Use the ARS sign-in window. Keep this console open.');
 const credential=ownerDialog('LOGIN');
 step='CASE-CHECK';
 console.log('Checking case and registered device');
 const result=await reviewDellOwner(credential,{
  async review(summary){
   step='REVIEW';
   console.log('Check the invoice figures in the review window.');
   const approved=ownerDialog('REVIEW',summary);
   step='OWNER-SERVICE';
   return approved;
  },
  async signIn(url){
   step='GOOGLE';
   if(!url.startsWith(staging+'/v1/google/authorize?state=')||!/^[A-Za-z0-9_-]{43}$/.test(url.split('state=')[1]))throw Error();
   execFileSync(join(system,'rundll32.exe'),['url.dll,FileProtocolHandler',url],{timeout:30000,windowsHide:true});
   console.log('Complete sign-in in the browser, then choose I signed in in the ARS window.');
   ownerDialog('GOOGLE');
   step='RECHECK-DEVICE';
  },
  async phone(){
   step='PHONE';
   console.log('Enter your phone code in the ARS window.');
   const code=ownerDialog('PHONE');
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
