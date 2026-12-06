// Real Docker rehearsal on disposable GitHub-hosted Linux runner only.
import {execFileSync} from 'node:child_process';
import {mkdtemp,realpath,readFile,writeFile,rm} from 'node:fs/promises';
import {generateKeyPairSync,createHash,sign,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {prepareOfflinePostgres} from '../scripts/prepare-offline-postgres.mjs';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.platform!=='linux')throw Error('Disposable hosted Linux runner required');
const docker=args=>execFileSync('docker',args,{encoding:'utf8',timeout:180000}).trim();
const tag='postgres:16-alpine';
const root=await realpath(await mkdtemp(join(tmpdir(),'ars-pg-rehearsal-')));
const bundle=join(root,'bundle'),name='ars-offline-ci-'+randomUUID();
let created=false;
try{
 assert.equal(docker(['ps','-aq']),'','Expected isolated runner without containers');
 assert.equal(docker(['image','ls','--format','{{.ID}}',tag]),'','Expected fresh runner without PostgreSQL tag');
 docker(['pull','--platform','linux/amd64',tag]);
 const [image]=JSON.parse(docker(['image','inspect',tag]));
 const digest=image.RepoDigests.find(d=>/^(postgres|docker.io\/library\/postgres)@sha256:/.test(d)).split('@')[1];
 execFileSync(process.execPath,['scripts/collect-offline-postgres.mjs',bundle,digest,'linux'],{stdio:'inherit',timeout:180000});
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const expectedFingerprint=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
 await writeFile(join(bundle,'offline-bundle.sig'),sign('sha256',await readFile(join(bundle,'offline-bundle.json')),privateKey));
 // Remove only the exact test image tag pulled on this empty disposable runner.
 docker(['image','rm',tag]);
 assert.equal(docker(['image','ls','--format','{{.ID}}',tag]),'');
 assert.equal(await prepareOfflinePostgres({directory:bundle,publicKey:publicKey.export({type:'spki',format:'pem'}),expectedFingerprint}),'loaded');
 assert.equal(JSON.parse(docker(['image','inspect',tag]))[0].Id,image.Id);
 docker(['run','--detach','--pull=never','--network','none','--name',name,'--env','POSTGRES_PASSWORD=ci-only-test-password','--env','POSTGRES_DB=ars_offline_ci',tag]);
 created=true;
 let ready=false;
 for(let i=0;i<60;i++){
  // The entrypoint's temporary initialization server listens only on Unix sockets.
  // Require the final TCP server before attempting the actual SQL assertion.
  try{docker(['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres','-d','ars_offline_ci']);ready=true;break;}catch{}
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 assert.ok(ready,'Offline PostgreSQL startup timed out');
 assert.equal(docker(['exec','-e','PGPASSWORD=ci-only-test-password',name,'psql','-h','127.0.0.1','-U','postgres','-d','ars_offline_ci','-Atc','SELECT 42']), '42');
 console.log('Real signed test image export, load and isolated PostgreSQL SQL query passed; no image pull during startup.');
}finally{
 if(created)docker(['rm','-v','-f',name]);
 await rm(root,{recursive:true,force:true});
}
