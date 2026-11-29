// Publisher-side collection only. Requires an already verified local Docker image.
// No pull, container creation, tag replacement or database operations.
import {spawnSync} from 'node:child_process';
import {mkdir,writeFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {buildOfflineManifest} from './smart-offline-bundle.mjs';
function docker(args){
 const result=spawnSync('docker',args,{encoding:'utf8',maxBuffer:8*1024*1024,windowsHide:true});
 if(result.status!==0)throw new Error('Docker command failed: '+args[0]);
 return result.stdout;
}
const [directory,approvedDigest,platform]=process.argv.slice(2);
if(process.argv.length!==5||!['win32','linux'].includes(platform)||!directory||!/^sha256:[a-f0-9]{64}$/.test(approvedDigest??''))throw new Error('Supply output directory and independently verified official image manifest digest');
if(['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].some(k=>k in process.env))throw new Error('Docker connection overrides not supported');
const sourceTag='postgres:16-alpine';
const [image]=JSON.parse(docker(['image','inspect',sourceTag]));
if(image.Os!=='linux'||image.Architecture!=='amd64'||!/^sha256:[a-f0-9]{64}$/.test(image.Id)||!image.RepoDigests?.some(d=>['postgres@','docker.io/library/postgres@'].some(prefix=>d===prefix+approvedDigest)))throw new Error('Local image does not match approved PostgreSQL digest or platform');
// Windows packages use a dedicated, content-specific tag. Never retag the shared source.
const tag=platform==='win32'?'rs-nextward/ars-postgres:16-'+image.Id.slice(7):sourceTag;
if(tag!==sourceTag){
 const existing=docker(['image','ls','--no-trunc','--format','{{.ID}}',tag]).trim();
 if(existing&&existing!==image.Id)throw new Error('Dedicated PostgreSQL tag is occupied');
 if(!existing)docker(['image','tag',image.Id,tag]);
}
const root=resolve(directory);
await mkdir(root,{mode:0o700});
const archive=join(root,'postgres-16-alpine.tar');
docker(['image','save','--output',archive,tag]);
const [after]=JSON.parse(docker(['image','inspect',tag]));
if(after.Id!==image.Id)throw new Error('Image tag changed during export; reject output');
const hash=createHash('sha256');
for await(const chunk of createReadStream(archive))hash.update(chunk);
await writeFile(join(root,'postgres-image.json'),JSON.stringify({version:1,tag,platform:'linux/amd64',manifestDigest:approvedDigest,imageId:image.Id,name:'postgres-16-alpine.tar',size:(await stat(archive)).size,sha256:hash.digest('hex')},null,2)+'\n',{flag:'wx',mode:0o600});
await buildOfflineManifest({directory:root,platform,arch:'x64',entries:[{name:'postgres-16-alpine.tar',kind:'postgres-image'},{name:'postgres-image.json',kind:'postgres-image'}]});
console.log('PostgreSQL image collected; independent archive review and release signing required.');
