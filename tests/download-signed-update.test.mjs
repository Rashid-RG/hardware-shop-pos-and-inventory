import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import {mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fetchSignedUpdate} from '../scripts/download-signed-update.mjs';

test('only a newer, signed platform bundle with a matching archive is retained', async t => {
 const directory = await mkdtemp(join(tmpdir(), 'ars-download-test-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const {publicKey, privateKey} = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
 const key = join(directory, 'trust.pem');
 await writeFile(key, publicKey.export({type: 'spki', format: 'pem'}));
 const archive = Buffer.from('sample archive');
 const manifest = Buffer.from(JSON.stringify({product: 'ARS Distributor', platform: 'windows',
  version: '1.10.0', sha256: createHash('sha256').update(archive).digest('hex')}));
 const signature = sign('sha256', manifest, privateKey);
 const assets = new Map([['manifest.json', manifest], ['manifest.sig', signature], ['release.zip', archive]]);
 const requested = [];
 t.mock.method(globalThis, 'fetch', async (url, options) => {
  assert.equal(url.origin, 'https://release.example');
  assert.equal(options.redirect, 'error');
  const name = url.pathname.split('/').at(-1);
  requested.push(name);
  return new Response(assets.get(name));
 });
 const options = {feed: 'https://release.example/stable/', platform: 'windows', currentVersion: '1.9.0', publicKey: key};
 assert.deepEqual(await fetchSignedUpdate(options), {available: true, version: '1.10.0'});
 assert.ok(!requested.includes('release.zip'));
 assert.deepEqual(await fetchSignedUpdate({...options, currentVersion: '1.10.0'}), {available: false});
 await assert.rejects(fetchSignedUpdate({...options, platform: 'linux-mint'}), /product and platform/);
 const output = join(directory, 'bundle');
 const progress=[];
 await fetchSignedUpdate({...options, output,onProgress:event=>progress.push(event)});
 assert.equal(progress.at(-1).receivedBytes,archive.length);assert.ok(progress.at(-1).bytesPerSecond>=0);
 assert.deepEqual(await readFile(join(output, 'release.zip')), archive);
 await assert.rejects(fetchSignedUpdate({...options, output}), {code: 'EEXIST'});
 assets.set('release.zip', 'changed archive');
 const failed = join(directory, 'failed');
 await assert.rejects(fetchSignedUpdate({...options, output: failed}), /checksum mismatch/);
 await assert.rejects(stat(failed), {code: 'ENOENT'});
 const withNotes=Buffer.from(JSON.stringify({...JSON.parse(manifest),notes:'  New\u202e list\n'+'X'.repeat(700)}));
 assets.set('manifest.json',withNotes);
 await assert.rejects(fetchSignedUpdate(options),/signature is invalid/);
 assets.set('manifest.sig',sign('sha256',withNotes,privateKey));
 const offer=await fetchSignedUpdate(options);
 assert.equal(offer.notes.length,640);
 assert.ok(offer.notes.startsWith('New  list\n'));
 assets.set('manifest.sig', Buffer.alloc(16385));
 await assert.rejects(fetchSignedUpdate(options), /size limit/);
 assets.set('manifest.sig', Buffer.from('bad signature'));
 await assert.rejects(fetchSignedUpdate(options), /signature is invalid/);
});

test('signed downloads work over real TLS and reject an untrusted certificate', async t => {
 const {execFileSync, execFile} = await import('node:child_process');
 const {promisify} = await import('node:util');
 const {createServer} = await import('node:https');
 const {fileURLToPath} = await import('node:url');
 const run = promisify(execFile);
 const directory = await mkdtemp(join(tmpdir(), 'ars-tls-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const tlsKey = join(directory, 'tls-key.pem');
 const certificate = join(directory, 'tls-cert.pem');
 execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
  '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
  '-keyout', tlsKey, '-out', certificate], {stdio: 'ignore'});
 const {publicKey, privateKey} = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
 const trust = join(directory, 'release-trust.pem');
 await writeFile(trust, publicKey.export({type: 'spki', format: 'pem'}));
 const payload = Buffer.from('disposable release archive');
 const manifest = Buffer.from(JSON.stringify({product: 'ARS Distributor', platform: 'linux-mint',
  version: '2.0.0', sha256: createHash('sha256').update(payload).digest('hex')}));
 const routes = new Map([['/manifest.json', manifest], ['/manifest.sig', sign('sha256', manifest, privateKey)],
  ['/release.tar.gz', payload]]);
 const publicStatus = {product: 'ARS Distributors', channel: 'production', status: 'published', version: '2.0.0',
  commit: 'a'.repeat(40), platforms: ['windows', 'linux-mint']};
 routes.set('/status.json', Buffer.from(JSON.stringify(publicStatus)));
 for (const [platform, archive] of [['linux-mint', 'release.tar.gz'], ['windows', 'release.zip']]) {
  const platformManifest = Buffer.from(JSON.stringify({product: 'ARS Distributor', platform, version: '2.0.0', commit: 'a'.repeat(40),
   sha256: createHash('sha256').update(payload).digest('hex')}));
  routes.set('/' + platform + '/manifest.json', platformManifest);
  routes.set('/' + platform + '/manifest.sig', sign('sha256', platformManifest, privateKey));
  routes.set('/' + platform + '/' + archive, payload);
 }
 const server = createServer({key: await readFile(tlsKey), cert: await readFile(certificate)},
  (request, response) => {
   const body = routes.get(request.url);
   if (!body) response.statusCode = 404;
   response.end(body);
  });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 try {
  const url = 'https://127.0.0.1:' + server.address().port + '/';
  const script = fileURLToPath(new URL('../scripts/download-signed-update.mjs', import.meta.url));
  const args = [script, url, 'linux-mint', '1.0.0', trust, join(directory, 'bundle')];
  await assert.rejects(run(process.execPath, args, {timeout: 10000}), /fetch failed/);
  const {stdout} = await run(process.execPath, args, {timeout: 10000,
   env: {...process.env, NODE_EXTRA_CA_CERTS: certificate}});
  assert.equal(JSON.parse(stdout).version, '2.0.0');
  assert.deepEqual(await readFile(join(directory, 'bundle', 'release.tar.gz')), payload);
  const verifier = fileURLToPath(new URL('../scripts/verify-published-update-feed.mjs', import.meta.url));
  const trusted = {timeout: 10000, env: {...process.env, NODE_EXTRA_CA_CERTS: certificate}};
  const report = await run(process.execPath, [verifier, url, '2.0.0', trust], trusted);
  assert.deepEqual(JSON.parse(report.stdout), {
   version: '2.0.0', platforms: ['windows', 'linux-mint'], signaturesVerified: true, archivesVerified: true
  });
  await assert.rejects(run(process.execPath, [verifier, url, '2.0.1', trust], trusted), /does not match the approved release/);
  const exact = await run(process.execPath, [verifier, url, '2.0.0', trust, 'a'.repeat(40)], trusted);
  assert.equal(JSON.parse(exact.stdout).commit, 'a'.repeat(40));
  assert.equal(JSON.parse(exact.stdout).statusVerified, true);
  await assert.rejects(run(process.execPath, [verifier, url, '2.0.0', trust, 'b'.repeat(40)], trusted), /commit does not match/);
  routes.set('/status.json', Buffer.from(JSON.stringify({...publicStatus, version: '2.0.1'})));
  await assert.rejects(run(process.execPath, [verifier, url, '2.0.0', trust, 'a'.repeat(40)], trusted), /status does not match/);
  routes.set('/windows/release.zip', Buffer.from('tampered'));
  await assert.rejects(run(process.execPath, [verifier, url, '2.0.0', trust], trusted), /windows: Update archive checksum mismatch/);
 } finally {
  await new Promise(resolve => server.close(resolve));
 }
});

test('desktop download coordinator only accepts newer versions and never activates the bundle',async t=>{
 const {createDesktopDownload}=await import('../scripts/desktop-update-download.mjs');
 const state=await mkdtemp(join(tmpdir(),'ars-desktop-download-'));t.after(()=>rm(state,{recursive:true,force:true}));
 const {mkdir}=await import('node:fs/promises');
 const service=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',configReader:async()=>({feed:'https://example.test/',trust:'unused'}),download:async options=>{await mkdir(options.output);options.onProgress({receivedBytes:42,totalBytes:42,bytesPerSecond:100});return {available:true,version:options.expectedVersion};}});
 assert.equal(service.start('1.0.0'),false);assert.equal(service.start('0.9.0'),false);assert.equal(service.start('1.0.1'),true);assert.equal(service.start('1.0.2'),false);
 const {setTimeout:delay}=await import('node:timers/promises');for(let i=0;i<100&&service.status().phase!=='verified';i++)await delay(10);
 assert.equal(service.status().phase,'verified');assert.equal(service.status().receivedBytes,42);assert.equal(service.start('1.0.1'),false);await service.stop();
});

test('download preparation is version-bound and cannot activate the installation',async t=>{
 const {createDesktopDownload}=await import('../scripts/desktop-update-download.mjs');
 const {setTimeout:delay}=await import('node:timers/promises');const {mkdir}=await import('node:fs/promises');
 const state=await mkdtemp(join(tmpdir(),'ars-stage-test-'));t.after(()=>rm(state,{recursive:true,force:true}));let staged=0;
 const service=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',configReader:async()=>({feed:'https://example.test/',trust:'unused'}),download:async o=>{await mkdir(o.output);return {available:true,version:o.expectedVersion};},stage:async o=>{assert.equal(o.version,'1.0.1');staged++;return {phase:'source-staged'};}});
 assert.equal(service.prepare('1.0.1'),false);assert.equal(service.start('1.0.1'),true);
 for(let i=0;i<100&&service.status().phase!=='verified';i++)await delay(10);
 assert.equal(service.prepare('1.0.2'),false);assert.equal(service.prepare('1.0.1'),true);await service.stop();assert.equal(staged,1);assert.equal(service.status().phase,'source-staged');
});

test('Windows build preparation requires staged source and exact version',async t=>{
 const {createDesktopDownload}=await import('../scripts/desktop-update-download.mjs');const {setTimeout:delay}=await import('node:timers/promises');const {mkdir}=await import('node:fs/promises');
 const state=await mkdtemp(join(tmpdir(),'ars-build-test-'));t.after(()=>rm(state,{recursive:true,force:true}));let builds=0;
 const service=createDesktopDownload({state,platform:'windows',currentVersion:'1.0.0',configReader:async()=>({feed:'https://example.test/',trust:'unused'}),download:async o=>{await mkdir(o.output);return {available:true,version:o.expectedVersion};},stage:async()=>({phase:'source-staged'}),build:async o=>{assert.equal(o.version,'1.0.1');builds++;return {phase:'build-staged'};}});
 assert.equal(service.prepareBuild('1.0.1'),false);assert.equal(service.start('1.0.1'),true);for(let i=0;i<100&&service.status().phase!=='verified';i++)await delay(10);assert.equal(service.prepare('1.0.1'),true);await service.waitForIdle();assert.equal(service.prepareBuild('1.0.2'),false);assert.equal(service.prepareBuild('1.0.1'),true);await service.waitForIdle();assert.equal(builds,1);assert.equal(service.status().phase,'build-staged');await service.stop();assert.equal(service.prepareBackup('1.0.1',async()=>null),false);
});

test('preflight backup is version-bound and does not authorize activation',async t=>{
 const {createDesktopDownload}=await import('../scripts/desktop-update-download.mjs');const {setTimeout:delay}=await import('node:timers/promises');const {mkdir}=await import('node:fs/promises');
 const state=await mkdtemp(join(tmpdir(),'ars-preflight-test-'));t.after(()=>rm(state,{recursive:true,force:true}));
 const service=createDesktopDownload({state,platform:'linux-mint',currentVersion:'1.0.0',configReader:async()=>({feed:'https://example.test/',trust:'unused'}),download:async o=>{await mkdir(o.output);return {available:true,version:o.expectedVersion};},stage:async()=>({phase:'build-staged'})});
 const backup=async o=>{assert.equal(o.version,'1.0.1');return {activationApproved:false,quiesced:false,backupAt:'2026-11-30T12:00:00.000Z',recoveryFolder:'1.0.1-recovery'};};
 assert.equal(service.prepareBackup('1.0.1',backup),false);assert.equal(service.start('1.0.1'),true);for(let i=0;i<100&&service.status().phase!=='verified';i++)await delay(10);assert.equal(service.prepare('1.0.1'),true);await service.waitForIdle();assert.equal(service.prepareBackup('1.0.2',backup),false);assert.equal(service.prepareBackup('1.0.1',backup),true);await service.waitForIdle();assert.equal(service.status().phase,'backup-ready');assert.equal(service.status().activationApproved,false);assert.equal(service.status().quiesced,false);
 assert.equal(service.status().recoveryFolder,'1.0.1-recovery');
 assert.equal(service.prepareBackup('1.0.1',async()=>{throw Error('Backup failed');}),true);
 assert.equal(service.status().phase,'backing-up');
 assert.equal(service.status().backupAt,undefined);
 assert.equal(service.status().recoveryFolder,undefined);
 await service.waitForIdle();
 assert.equal(service.status().phase,'backup-failed');
 assert.equal(service.status().backupAt,undefined);
 assert.equal(service.status().recoveryFolder,undefined);
 for(const invalid of [
  {activationApproved:true,quiesced:false,backupAt:'2026-11-30T12:00:00Z',recoveryFolder:'1.0.1-recovery'},
  {activationApproved:false,quiesced:true,backupAt:'2026-11-30T12:00:00Z',recoveryFolder:'1.0.1-recovery'},
  {activationApproved:false,quiesced:false,backupAt:'2026-11-30T12:00:00Z',recoveryFolder:'1.0.2-recovery'},
  {activationApproved:false,quiesced:false,backupAt:'2026-11-30T12:00:00Z',recoveryFolder:'1.0.1-../outside'},
  {activationApproved:false,quiesced:false,backupAt:'invalid',recoveryFolder:'1.0.1-recovery'},
  null
 ]){
  assert.equal(service.prepareBackup('1.0.1',async()=>invalid),true);
  await service.waitForIdle();
  assert.equal(service.status().phase,'backup-failed');
  assert.equal(service.status().recoveryFolder,undefined);
  assert.equal(service.status().activationApproved,false);
  assert.equal(service.status().quiesced,false);
 }
 assert.equal(service.prepareBackup('1.0.1',async()=>({...await backup({version:'1.0.1'}),phase:'activated',version:'9.0.0'})),true);
 await service.waitForIdle();
 assert.equal(service.status().phase,'backup-ready');
 assert.equal(service.status().version,'1.0.1');
 assert.equal(service.status().recoveryFolder,'1.0.1-recovery');
 await service.stop();
 assert.equal(service.prepareBackup('1.0.1',backup),false);
});
