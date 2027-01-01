// Run against the actual output of npm run build.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const tools = [
  ['verify-backup', 'verifyBackup', 'Backup verification failed:'],
  ['download-signed-update', 'fetchSignedUpdate', 'Usage: node download-signed-update.mjs'],
  ['verify-installed-release-readiness', 'verifyInstalledRelease', 'Usage: node verify-installed-release-readiness.mjs'],
];

test('server bundle excludes maintenance command entry points and reserves URL substitution for them', async () => {
  const bundle = new URL('../dist/server.cjs', import.meta.url);
  const syntax = spawnSync(process.execPath, ['--check', fileURLToPath(bundle)], {encoding:'utf8'});
  assert.equal(syntax.status, 0, syntax.stderr);
  const output = await readFile(bundle, 'utf8');
  const map = JSON.parse(await readFile(new URL('server.cjs.map', bundle), 'utf8'));
  for (const [name,, diagnostic] of tools) {
    assert.ok(map.sources.includes('../scripts/' + name + '.mjs'), name);
    assert.ok(!output.includes(diagnostic), 'Unwanted command in server: ' + name);
  }
  // A future runtime use of import.meta.url must not be silently replaced.
  for (const [index, source] of map.sources.entries()) {
    if (source.endsWith('.json')) continue;
    for (const line of map.sourcesContent[index].split('\n')) {
      if (/\bimport\.meta\.url\b/.test(line)) assert.match(line, /^\s*CLI_ONLY:\s*if\b/, source);
    }
  }
});

for (const [name, api, diagnostic] of tools) {
  test(name + ' supports library import and standalone argument validation', async () => {
    const script = new URL('../scripts/' + name + '.mjs', import.meta.url);
    assert.equal(typeof (await import(script.href))[api], 'function');
    const result = spawnSync(process.execPath, [fileURLToPath(script)], {encoding:'utf8', timeout:15000});
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes(diagnostic), result.stderr);
  });
}
