// One local operation per process. Never send secrets in arguments or report exceptions.
import {review,issueFile,checkFile} from './issue-pilot-license.mjs';
async function run(){
 let input='';
 process.stdin.setEncoding('utf8');
 for await(const chunk of process.stdin){
  input+=chunk;
  if(input.length>16384)throw Error();
 }
 const {action,dir,path,file,days,passphrase,confirmed}=JSON.parse(input);
 if(!dir||!path)throw Error();
 if(action==='check'&&typeof file==='string')return checkFile(dir,path,file);
 if(action==='review')return review(dir,path);
 if(action==='issue'&&typeof passphrase==='string'&&Number.isInteger(days))
  return {output:await issueFile(dir,path,days,passphrase,confirmed)};
 throw Error();
}
run().then(result=>console.log(JSON.stringify(result))).catch(()=>{
 console.log(JSON.stringify({error:'Check the issuer folder, request and passphrase. Review the request again.'}));
 process.exitCode=1;
});
