import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function openRegular(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Backup component must be a regular file: ' + basename(path));
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino) throw new Error('Backup component changed during verification: ' + basename(path));
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function readRegular(path) {
  const file = await openRegular(path);
  try { return await file.readFile('utf8'); }
  finally { await file.close(); }
}

async function verifyFile(path, signal) {
  signal?.throwIfAborted();
  const record = (await readRegular(path + '.sha256')).trim();
  const [checksum, ...name] = record.split(/\s+/);
  if (name.length && name.join(' ') !== basename(path)) {
    throw new Error('Filename differs from its checksum record: ' + basename(path));
  }
  if (!/^[a-f0-9]{64}$/i.test(checksum)) throw new Error('Invalid checksum for ' + basename(path));
  const hash = createHash('sha256');
  const file = await openRegular(path);
  try {
    for await (const chunk of file.createReadStream({autoClose:false})) {
      signal?.throwIfAborted();
      hash.update(chunk);
    }
    signal?.throwIfAborted();
  } finally { await file.close(); }
  const digest = hash.digest('hex');
  if (digest !== checksum.toLowerCase()) throw new Error('Checksum mismatch for ' + basename(path));
  return digest;
}

export async function verifyBackup(path, {signal} = {}) {
  signal?.throwIfAborted();
  if (!path.toLowerCase().endsWith('.dump')) throw new Error('Choose a PostgreSQL .dump file.');
  const digest = await verifyFile(path, signal);
  if (basename(path).includes('-v2-')) {
    const manifestPath = path.slice(0, -5) + '.manifest.json';
    await verifyFile(manifestPath, signal);
    const manifest = JSON.parse(await readRegular(manifestPath));
    if (manifest.version !== 1 || manifest.archive !== basename(path) || manifest.dumpSha256 !== digest ||
        !manifest.tables || Array.isArray(manifest.tables) || typeof manifest.tables !== 'object') {
      throw new Error('Fingerprint manifest does not match the database archive.');
    }
  }
  const zip = path.slice(0, -5) + '-uploads.zip';
  const withAssets = /-with-uploads\.dump$/i.test(path);
  if (withAssets || await exists(zip) || await exists(zip + '.sha256')) {
    await verifyFile(zip, signal);
    return 'Database and uploaded-file checksums match.';
  }
  return /-database-only\.dump$/i.test(path)
    ? 'Database checksum matches. This backup was created without an uploads folder.'
    : 'Database checksum matches. This older backup has no accompanying uploads archive here.';
}

// The CommonJS server imports the library and drops this standalone entry point.
CLI_ONLY: if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  verifyBackup(process.argv[2] || '').then(message=>console.log(message)).catch(error=>{
    console.error('Backup verification failed:', error.message);
    process.exitCode = 1;
  });
}
