// Offline image loader: verified owner-signed archive only. No container or volume operations.
import {spawnSync} from 'node:child_process';
import {readFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyOfflineBundle} from './smart-offline-bundle.mjs';
const TAG='postgres:16-alpine';
function docker(args){
 const result=spawnSync('docker',args,{encoding:'utf8',maxBuffer:8*1024*1024,windowsHide:true});
 if(result.status!==0)throw new Error('Docker command failed: '+args.slice(0,2).join(' ')+' / '+(result.error?.code??result.status));
 return result.stdout;
}
export async function prepareOfflinePostgres({directory,publicKey,run=docker,expectedFingerprint,platform=process.platform}){
 if(['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].some(k=>k in process.env))throw new Error('Docker connection overrides not supported');
 const files=await verifyOfflineBundle({directory,publicKey,expectedFingerprint,platform});
 const archive=files.find(f=>f.name==='postgres-16-alpine.tar'&&f.kind==='postgres-image');
 const metadata=files.find(f=>f.name==='postgres-image.json'&&f.kind==='postgres-image');
 if(!archive||!metadata||files.length!==2||metadata.size>16384)throw new Error('Invalid PostgreSQL bundle inventory');
 const m=JSON.parse(await readFile(metadata.file,'utf8'));
 if(m.version!==1||m.platform!=='linux/amd64'||m.name!==archive.name||m.sha256!==archive.sha256||m.size!==archive.size||!/^sha256:[a-f0-9]{64}$/.test(m.imageId)||!/^sha256:[a-f0-9]{64}$/.test(m.manifestDigest))throw new Error('Invalid signed PostgreSQL image metadata');
 const tag=platform==='win32'?'rs-nextward/ars-postgres:16-'+m.imageId.slice(7):TAG;
 if(m.tag!==tag)throw new Error('Offline PostgreSQL tag does not match the target platform; collect and sign a fresh bundle');
 const endpoint=run(['context','inspect','--format','{{.Endpoints.docker.Host}}']).trim();
 if(!['unix:///var/run/docker.sock','npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'].includes(endpoint))throw new Error('Local Docker endpoint required');
 if(run(['info','--format','{{.OSType}}']).trim()!=='linux')throw new Error('Linux containers required');
 const listed=run(['image','ls','--no-trunc','--format','{{.ID}}',tag]).trim().split(/\r?\n/).filter(Boolean);
 const verify=()=>{
  const [image]=JSON.parse(run(['image','inspect',tag]));
  if(image.Id!==m.imageId||image.Os!=='linux'||image.Architecture!=='amd64')throw new Error('PostgreSQL image identity mismatch for '+tag+'; existing image retained');
 };
 if(listed.length){
  verify(); // Never replace a different existing PostgreSQL tag.
  return 'existing';
 }
 // The release owner must review archive contents before signing; Docker load
 // can import every tag in the archive. No other installer may modify images concurrently.
 run(['image','load','--input',archive.file]);
 verify();
 return 'loaded';
}
if(process.argv[2]==='--prepare'){
 const root=process.cwd();
 const directory=join(root,'installer-runtime','offline-postgres');
 const info=await lstat(directory).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 if(!info){console.log('Online PostgreSQL preparation selected');}
 else {
  if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid offline PostgreSQL directory');
  const publicKey=await readFile(join(root,'release-trust','release-signing-public.pem'));
  console.log('Offline PostgreSQL image: '+await prepareOfflinePostgres({directory,publicKey}));
 }
}
