// Prepare a private staging config. Never provisions, deploys or receives secrets.
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
export function renderStagingConfig(template,{origin,clientId,databaseId,requestNamespace,sensitiveNamespace}){
 const url=new URL(origin);
 if(url.protocol!=='https:'||url.origin!==origin||!url.hostname.includes('.')||url.hostname.endsWith('.workers.dev')||url.hostname.endsWith('.example')||url.hostname.endsWith('.invalid')||url.port||url.username||url.password)throw Error('Use the exact HTTPS staging custom domain.');
 if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)||clientId.startsWith('YOUR_'))throw Error('Google web client ID required.');
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(databaseId))throw Error('Staging D1 database UUID required.');
 const validNamespace=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x)&&Number.isSafeInteger(Number(x));
 if(!validNamespace(requestNamespace)||!validNamespace(sensitiveNamespace)||requestNamespace===sensitiveNamespace)throw Error('Distinct unused account rate-limit namespace IDs required.');
 let out=template;
 for(const [from,to] of [['https://YOUR-BROKER-HOST',origin],['YOUR_CLIENT_ID.apps.googleusercontent.com',clientId],['REPLACE_WITH_D1_DATABASE_ID',databaseId],['namespace_id = "1001"','namespace_id = "'+requestNamespace+'"'],['namespace_id = "1002"','namespace_id = "'+sensitiveNamespace+'"']]){
  if(out.split(from).length!==2)throw Error('Unexpected staging configuration template.');
  out=out.replace(from,()=>to);
 }
 return out;
}
async function main(){
 const args=process.argv.slice(2);
 if(args.length!==5)throw Error('Usage: node prepare-staging-config.mjs HTTPS_ORIGIN GOOGLE_CLIENT_ID D1_UUID REQUEST_NAMESPACE SENSITIVE_NAMESPACE');
 const [origin,clientId,databaseId,requestNamespace,sensitiveNamespace]=args;
 const template=await readFile(new URL('./wrangler.example.toml',import.meta.url),'utf8');
 const config=renderStagingConfig(template,{origin,clientId,databaseId,requestNamespace,sensitiveNamespace});
 await writeFile(new URL('./wrangler.toml',import.meta.url),config,{flag:'wx',mode:0o600});
 console.log('Private staging configuration created. No resources provisioned or deployed.');
 console.log('Google redirect URI: '+origin+'/v1/google/callback');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
