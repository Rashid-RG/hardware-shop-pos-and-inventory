// Prepare a private staging config. Never provisions, deploys or receives secrets.
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
export function renderStagingConfig(template,{origin,clientId,databaseId,requestNamespace,sensitiveNamespace,registeredRecovery=false,deviceAutomation=false}){
 if(typeof deviceAutomation!=='boolean'||(deviceAutomation&&!registeredRecovery))throw Error('Device automation requires registered recovery TEST.');
 if(typeof registeredRecovery!=='boolean')throw Error('Explicit TEST selection required.');
 const url=new URL(origin);
 // Only the dedicated staging service name may use the free route. Deployment
 // stays private until the owner explicitly enables the route after verification.
 const freeRoute=registeredRecovery&&/^ars-account-broker-staging\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(url.hostname);
 if(url.protocol!=='https:'||url.origin!==origin||!url.hostname.includes('.')||url.hostname==='workers.dev'||(url.hostname.endsWith('.workers.dev')&&!freeRoute)||url.hostname.endsWith('.example')||url.hostname.endsWith('.invalid')||url.port||url.username||url.password)throw Error('Use the exact HTTPS staging domain.');
 if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)||clientId.startsWith('YOUR_'))throw Error('Google web client ID required.');
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(databaseId))throw Error('Staging D1 database UUID required.');
 const validNamespace=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x)&&Number.isSafeInteger(Number(x));
 if(!validNamespace(requestNamespace)||!validNamespace(sensitiveNamespace)||requestNamespace===sensitiveNamespace)throw Error('Distinct unused account rate-limit namespace IDs required.');
 if(registeredRecovery&&(!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname)||/production/i.test(url.hostname)||!/[a-z]/.test(url.hostname.split('.').at(-1))))throw Error('Use a dedicated staging hostname.');
 if(/^(?:routes?|DEVICE_AUTOMATION_TEST|REGISTERED_RECOVERY_TEST|REGISTERED_RECOVERY_KEY|GOOGLE_CLIENT_SECRET)\s*=/mi.test(template)||
    !template.includes('workers_dev = false')||!template.includes('preview_urls = false')||
    !template.includes('name = "ars-account-broker-staging"')||!template.includes('database_name = "ars-account-broker-staging"')||
    template.split('[vars]').length!==2)throw Error('Expected private staging template.');
 let out=registeredRecovery?template.replace('[vars]','[vars]\nREGISTERED_RECOVERY_TEST = "true"'):template;
 if(deviceAutomation)out=out.replace('REGISTERED_RECOVERY_TEST = "true"','REGISTERED_RECOVERY_TEST = "true"\nDEVICE_AUTOMATION_TEST = "true"');
 for(const [from,to] of [['https://YOUR-BROKER-HOST',origin],['YOUR_CLIENT_ID.apps.googleusercontent.com',clientId],['REPLACE_WITH_D1_DATABASE_ID',databaseId],['namespace_id = "1001"','namespace_id = "'+requestNamespace+'"'],['namespace_id = "1002"','namespace_id = "'+sensitiveNamespace+'"']]){
  if(out.split(from).length!==2)throw Error('Unexpected staging configuration template.');
  out=out.replace(from,()=>to);
 }
 return out;
}
async function main(){
 const args=process.argv.slice(2);
 const registeredRecovery=args[5]==='--registered-recovery-test';
 const deviceAutomation=registeredRecovery&&args[6]==='--device-automation-test';
 if(args.length!==(deviceAutomation?7:registeredRecovery?6:5))throw Error('Usage: node prepare-staging-config.mjs HTTPS_ORIGIN GOOGLE_CLIENT_ID D1_UUID REQUEST_NAMESPACE SENSITIVE_NAMESPACE [--registered-recovery-test [--device-automation-test]]');
 const [origin,clientId,databaseId,requestNamespace,sensitiveNamespace]=args;
 const template=await readFile(new URL('./wrangler.example.toml',import.meta.url),'utf8');
 const config=renderStagingConfig(template,{origin,clientId,databaseId,requestNamespace,sensitiveNamespace,registeredRecovery,deviceAutomation});
 await writeFile(new URL('./wrangler.toml',import.meta.url),config,{flag:'wx',mode:0o600});
 console.log('Private staging configuration created. No resources provisioned or deployed.');
 if(registeredRecovery&&origin.endsWith('.workers.dev'))console.log('Free staging address selected. The workers.dev route is disabled in this initial configuration.');
 if(registeredRecovery)console.log('Registered recovery TEST requires migrations 0001–0004 and separate Worker secrets GOOGLE_CLIENT_SECRET and REGISTERED_RECOVERY_KEY.');
 if(deviceAutomation)console.log('Device automation also requires staging migration 0005 and independent approval.');
 console.log('Google redirect URI: '+origin+'/v1/google/callback');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
