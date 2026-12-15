// One local operation per process. Never send secrets in arguments or report exceptions.
import {review,issueFile,checkFile,register,prepareCopy,exportReminders,renewGrant} from './issue-pilot-license.mjs';
let stage='input';
async function run(){
 let input='';
 process.stdin.setEncoding('utf8');
 for await(const chunk of process.stdin){
  input+=chunk;
  if(input.length>16384)throw Error();
 }
 const {action,dir,path,file,days,passphrase,confirmed,folder,serial,destination}=JSON.parse(input.trim());
 stage='fields';
 if(action==="renew"&&dir&&folder&&confirmed&&typeof passphrase==="string")return renewGrant(dir,folder,confirmed,passphrase);
 if(action==='reminders'&&dir&&folder)return exportReminders(dir,folder);
 if(action==="register"&&dir&&folder)return register(dir,folder);
 if(action==="copy"&&dir&&path&&folder&&destination)return prepareCopy(dir,path,folder,serial,destination);
 if(!dir||!path)throw Error();
 stage='verification';
 if(action==='check'&&typeof file==='string')return checkFile(dir,path,file);
 if(action==='review')return review(dir,path);
 if(action==='issue'&&typeof passphrase==='string'&&Number.isInteger(days))
  return {output:await issueFile(dir,path,days,passphrase,confirmed)};
 throw Error();
}
run().then(result=>console.log(JSON.stringify(result))).catch(err=>{
 if(['ENOENT','EACCES','ERR_OSSL_BAD_DECRYPT','ERR_OSSL_CIPHER_BAD_DECRYPT','ERR_INVALID_ARG_TYPE'].includes(err?.code))stage=err.code;
 if(err.message==='Request changed. Review again.')stage='confirmation';
 console.log(JSON.stringify({stage,error:'Check the issuer folder, request and passphrase. Review the request again.'}));
 process.exitCode=1;
});
