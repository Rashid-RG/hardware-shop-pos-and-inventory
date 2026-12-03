// Attach immediately after forking the verified entry point, before awaiting I/O.
// The caller owns termination and must observe exit before reclaiming the writer.
import {randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

export function bindInstalledStartup(child, {version, digest, observer, signal, timeoutMs = 20000}) {
  const pid = child.pid;
  if (!child.connected || !Number.isSafeInteger(pid) || pid < 1 ||
      !/^[a-f0-9]{64}$/.test(digest) || typeof version !== 'string' ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 90000) {
    throw Error('Invalid protected application process.');
  }
  const token = randomBytes(32).toString('hex');
  const identity = {pid, version, digest};
  let pending, failure, session;
  function cancel(error) {
    failure ??= error;
    pending?.reject(failure);
  }
  const disconnect = () => cancel(Error('Protected application disconnected.'));
  const receive = message => {
    if (!pending) return cancel(Error('Unexpected application startup message.'));
    const waiter = pending;
    pending = undefined;
    waiter.resolve(message);
  };
  const timer = setTimeout(() => cancel(Error('Protected application handshake timed out.')), timeoutMs);
  child.on('message', receive);
  child.on('error', cancel);
  child.on('disconnect', disconnect);
  signal.addEventListener('abort', disconnect);
  function check() {
    if (failure) throw failure;
    if (signal.aborted || !child.connected || child.exitCode !== null || child.signalCode !== null) {
      throw Error('Protected application unavailable.');
    }
  }
  function next() {
    check();
    const promise = new Promise((resolve, reject) => { pending = {resolve, reject}; });
    promise.catch(() => {});
    return promise;
  }
  function send(message) {
    check();
    return new Promise((resolve, reject) => child.send({schema:1, ...message}, error => error ? reject(error) : resolve()));
  }
  const ready = next();
  return {
    async authenticate(binding) {
      if (binding.pid !== pid || binding.digest !== digest || session) throw Error('Application binding mismatch.');
      if (!isDeepStrictEqual(await ready, {schema:1, type:'ready-for-challenge', ...identity})) {
        throw Error('Unexpected protected application identity.');
      }
      const reply = next();
      await send({type:'challenge', token, ...identity});
      const {session: claimed, ...proof} = await reply;
      if (!isDeepStrictEqual(proof, {schema:1, type:'proof', token, ...identity}) ||
          !Number.isSafeInteger(claimed?.pid) || claimed.pid < 1) throw Error('Invalid application startup proof.');
      const {rows} = await observer.query(
        'SELECT a.pid, a.backend_start::text AS started, a.datname AS database, d.oid::text AS "databaseOid", ' +
        'system_identifier::text AS "systemIdentifier" FROM pg_stat_activity a JOIN pg_database d ON d.datname=a.datname ' +
        'CROSS JOIN pg_control_system() WHERE a.pid=$1 AND a.datname=current_database()', [claimed.pid]);
      if (rows.length !== 1) throw Error('Protected application database session missing.');
      const {systemIdentifier, ...observed} = rows[0];
      if (!isDeepStrictEqual(claimed, observed)) throw Error('Protected application database session changed.');
      check();
      session = Object.freeze(observed);
      return {...observed, backendPid:session.pid, pid, digest, systemIdentifier, authenticated:true};
    },
    async transfer(scope) {
      await scope.transferToChild({pid, digest}, async authenticated => {
        if (!session || session.pid !== authenticated.pid || session.started !== authenticated.started) {
          throw Error('Authenticated writer session changed.');
        }
        const reply = next();
        await send({type:'accepted', token, owner:scope.owner});
        if (!isDeepStrictEqual(await reply, {schema:1, type:'writer-acquired', token, session})) {
          throw Error('Application writer acquisition unconfirmed.');
        }
        check();
        return true;
      });
      await scope.allowChildInitialization(async () => {
        await send({type:'writer-confirmed', token});
        check();
        return true;
      });
      return Object.freeze({pid, digest});
    },
    close() {
      cancel(Error('Protected application transport closed.'));
      clearTimeout(timer);
      child.off('message', receive);
      child.off('error', cancel);
      child.off('disconnect', disconnect);
      signal.removeEventListener('abort', disconnect);
    }
  };
}
