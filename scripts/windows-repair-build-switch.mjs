// Same-version dist replacement. The installed caller owns the launcher mutex,
// database fence, stopped-process proof and durable repair hold throughout.
import {lstat, realpath, rename, readdir} from 'node:fs/promises';
import {join, resolve, dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';

const equalPath = (a,b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

export async function buildDigest(directory) {
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || !equalPath(await realpath(directory), directory)) throw Error('Invalid repair build directory.');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const rows = [];
  const pending = [''];
  const required = new Set(['server.cjs', 'index.html']);
  while (pending.length) {
    const prefix = pending.pop();
    for (const name of await readdir(join(directory, prefix))) {
      if (/[\r\n\t]/.test(name) || name === '.ars-prepared-fingerprint.json') throw Error('Unexpected repair build member.');
      const relative = prefix ? prefix + '/' + name : name;
      const path = join(directory, relative);
      const before = await lstat(path);
      if (!equalPath(await realpath(path), path)) throw Error('Linked repair build member.');
      if (before.isDirectory()) { pending.push(relative); continue; }
      if (!before.isFile() || before.nlink !== 1 || rows.length >= 200000) throw Error('Invalid repair build member.');
      const hash = createHash('sha256');
      for await (const bytes of createReadStream(path)) hash.update(bytes);
      const after = await lstat(path);
      if (['dev','ino','size','mtimeMs','ctimeMs'].some(key => before[key] !== after[key])) throw Error('Repair build changed.');
      required.delete(relative);
      rows.push(relative + '\t' + before.size + '\t' + hash.digest('hex'));
    }
  }
  if (required.size) throw Error('Incomplete repair build.');
  return createHash('sha256').update(rows.sort().join('\n')).digest('hex');
}

export async function switchRepairBuild({project, repairId, previousDigest, candidateDigest, direction, assertProtected}) {
  if (typeof project !== 'string' || !equalPath(resolve(project),project) || dirname(project) === project ||
      typeof repairId !== 'string' || !/^[a-f0-9]{32}$/.test(repairId) || ![previousDigest,candidateDigest].every(d => typeof d === 'string' && /^[a-f0-9]{64}$/.test(d)) ||
      previousDigest === candidateDigest || !['activate','rollback'].includes(direction) || typeof assertProtected !== 'function') throw Error('Invalid repair switch binding.');
  const active = join(project,'dist');
  const candidate = join(project,'.ars-repair-'+repairId+'-candidate');
  const previous = join(project,'.ars-repair-'+repairId+'-previous');
  const check = async () => {
    if (await assertProtected() !== true || !equalPath(await realpath(project),project)) throw Error('Repair protection unavailable.');
  };
  async function observe() {
    await check();
    const [live,next,old] = await Promise.all([active,candidate,previous].map(buildDigest));
    await check();
    if (live === previousDigest && next === candidateDigest && old === null) return 'previous';
    if (live === null && next === candidateDigest && old === previousDigest) return 'between';
    if (live === candidateDigest && next === null && old === previousDigest) return 'candidate';
    throw Error('Repair build inventory differs from the approved pair.');
  }
  const target = direction === 'activate' ? 'candidate' : 'previous';
  let state = await observe();
  if (state === target) return state;
  if (state !== 'between') {
    await rename(active, direction === 'activate' ? previous : candidate);
    state = await observe();
    if (state !== 'between') throw Error('Unexpected repair move result.');
  }
  await rename(direction === 'activate' ? candidate : previous,active);
  if (await observe() !== target) throw Error('Selected repair build could not be verified.');
  return target;
}

// The coordinator must retain its durable hold until a native startup check
// succeeds. Re-entry after process loss always restores the verified previous
// build. Both directions use the same protected scope and release identities.
export async function executeRepairBuildSwitch(binding, {recover, verifyCandidate, verifyPrevious}) {
  if (typeof recover !== 'boolean' || typeof verifyCandidate !== 'function' || typeof verifyPrevious !== 'function') {
    throw Error('Repair execution requires native readiness checks.');
  }
  if (!recover) {
    try {
      await switchRepairBuild({...binding,direction:'activate'});
      if (await verifyCandidate() === true && await binding.assertProtected() === true) return 'candidate-verified';
    } catch (error) {
      // A failed candidate check may leave a process running. The protection
      // callback must prove it stopped before the first rollback filesystem move.
      if (await binding.assertProtected() !== true) throw error;
    }
  }
  await switchRepairBuild({...binding,direction:'rollback'});
  if (await verifyPrevious() !== true || await binding.assertProtected() !== true) throw Error('Previous build readiness requires recovery.');
  return 'previous-verified';
}
