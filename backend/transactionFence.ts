// Register only on the main server pool. Independent test pools remain unaffected.
export function installTransactionFence(pool: import('pg').Pool, beforeWrite: () => Promise<void>, acquireFence: (client: import('pg').PoolClient) => Promise<void>, verifyFence: (query: (sql: string, values: number[]) => Promise<import('pg').QueryResult>) => Promise<void>, beginActivity?: () => ((settled?: boolean) => void) | undefined, prepareCommitEvidence?: (query: (sql: string, values?: string[]) => Promise<import('pg').QueryResult>) => Promise<((() => void) & {verifyLostCommit?: () => Promise<boolean | 'aborted'>}) | undefined>, readOnlyScope?: () => boolean) {
  if (typeof verifyFence !== 'function') throw new Error('Transaction-local fence verifier required.');
  const retire = new WeakSet<import('pg').PoolClient>();
  const verifiedAborts = new WeakSet<import('pg').PoolClient>();
  const states = new WeakMap<import('pg').PoolClient, { active: boolean; uncertain: boolean; boundary: boolean; pending: number; readOnly: boolean }>();
  pool.on('connect', (client) => {
    const state = { active: false, uncertain: false, boundary: false, pending: 0, readOnly: false };
    states.set(client, state);
    const original = client.query.bind(client);
    // Only the TEST customer email queue gets this fixed, local savepoint.
    // Keep client.query and pool.query closed to transaction-control SQL.
    let plainWrite = false;
    let invoiceFailed = false;
    type QueueClient = {query: (text: string, values: unknown[]) => Promise<import('pg').QueryResult>};
    Object.defineProperty(client, 'withTestInvoiceQueue', {
      value: async (enqueue: (scope: QueueClient) => Promise<boolean>) => {
        if (!plainWrite || !state.active || state.readOnly || state.uncertain || state.boundary ||
            state.pending || invoiceFailed) throw Error('TEST invoice queue requires an idle, admitted checkout.');
        // Exclude the outer client (including COMMIT) while the queue owns the savepoint.
        state.boundary = true;
        let live = false, busy = false;
        const scope: QueueClient = {query: async (text, values) => {
          if (!live || busy || typeof text !== 'string' || !/^(SELECT |INSERT INTO ars_customer_email_outbox\()/.test(text) ||
              text.includes(';') || !Array.isArray(values)) throw Error('Invalid TEST invoice queue query.');
          busy = true;
          try { return await original(text, values); }
          finally { busy = false; }
        }};
        try {
          await original('SAVEPOINT customer_invoice_mail');
          live = true;
          let queued: boolean;
          try { queued = await enqueue(scope); }
          catch {
            live = false;
            if (busy) throw Error('Unsettled invoice queue query.');
            await original('ROLLBACK TO SAVEPOINT customer_invoice_mail');
            console.warn('Customer invoice queue unavailable. Review customer delivery history.');
            queued = false;
          } finally { live = false; }
          if (busy) throw Error('Unsettled invoice queue query.');
          await original('RELEASE SAVEPOINT customer_invoice_mail');
          return queued;
        } catch (error) {
          // A failed savepoint boundary or unfinished statement requires a full rollback.
          invoiceFailed = true;
          throw error;
        } finally { state.boundary = false; }
      }
    });
    client.query = ((...args: any[]) => {
      const raw = typeof args[0] === 'string' ? args[0] : args[0]?.text;
      const sql = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
      if (invoiceFailed && sql !== 'ROLLBACK') return Promise.reject(Error('Invoice savepoint failed. Roll back checkout.'));
      const readOnlyBegin = sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';
      // Scheduled snapshots and reminders use repeatable-read transactions.
      // Admit exactly that BEGIN through the same fence as a normal write.
      const begin = sql === 'BEGIN' || readOnlyBegin || sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ';
      if (!begin && !['COMMIT', 'ROLLBACK'].includes(sql)) {
        // A checked-out client is NOT a license to execute unfenced SQL.
        // The only admission query is issued through the raw internal client
        // below. Ordinary statements are accepted only after admission and
        // cannot be queued behind a pending COMMIT or ROLLBACK.
        if (!state.active || state.uncertain || state.boundary) return Promise.reject(new Error('Database statement requires an admitted fenced transaction.'));
        if (typeof raw !== 'string' || /^\s*(BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE\s+SAVEPOINT|PREPARE\s+TRANSACTION|VACUUM)\b/i.test(raw)) return Promise.reject(new Error('Unsupported transaction boundary invocation.'));
        if (state.readOnly && /^\s*(SET\s+(?:LOCAL\s+|SESSION\s+)?(?:TRANSACTION|transaction_read_only)|RESET\s+(?:ALL|transaction_read_only))\b/i.test(raw)) return Promise.reject(new Error('Audited desktop read cannot change transaction mode.'));
        if (typeof args[args.length - 1] === 'function') return Promise.reject(new Error('Use promise-based fenced transaction statements.'));
        state.pending++;
        return (async () => { try { return await (original as any)(...args); } finally { state.pending--; } })();
      }
      if (args.length !== 1 || typeof args[0] !== 'string') return Promise.reject(new Error('Unsupported transaction boundary invocation.'));
      if (state.boundary || state.pending) return Promise.reject(new Error('Database transaction boundary already in progress or statements pending.'));
      state.boundary = true;
      return (async () => {
       try {
        if (retire.has(client)) {
          // Handlers conventionally request a rollback after any error.
          // The independent session already proved termination.
          if (sql === 'ROLLBACK' && verifiedAborts.has(client) && !state.active && !state.uncertain) return {command:'ROLLBACK', rowCount:null, oid:0, rows:[], fields:[]};
          throw Error('Retired transaction session.');
        }
        if (sql === 'ROLLBACK') {
          try {
            const result = await original('ROLLBACK');
            invoiceFailed = false;
            plainWrite = false;
            state.active = false;
            return result;
          } catch (error) {
            state.uncertain = true;
            throw error;
          }
        }
        if (state.uncertain) throw new Error('Uncertain transaction session must be discarded.');
        if (sql === 'COMMIT') {
          if (!state.active) throw new Error('Commit without admitted transaction.');
          await verifyFence((sql, values) => original(sql, values));
          // Persist the assigned transaction ID before sending COMMIT. A
          // failed evidence write must not reach the commit boundary.
          const acknowledge = await prepareCommitEvidence?.((sql, values) => values ? original(sql, values) : original(sql));
          await beforeWrite();
          let confirmedAbort = false;
          try {
            let result;
            try { result = await original('COMMIT'); }
            catch (lostReply) {
              // Never send COMMIT twice. A distinct connection must prove this
              // exact transaction committed under the same desktop writer.
              const outcome = await acknowledge?.verifyLostCommit?.();
              if (outcome === 'aborted') {
                confirmedAbort = true;
                verifiedAborts.add(client);
                retire.add(client);
                state.active = false;
                plainWrite = false;
                throw lostReply;
              }
              if (outcome !== true) throw lostReply;
              retire.add(client);
              result = {command:'COMMIT', rowCount:null, oid:0, rows:[], fields:[]};
            }
            plainWrite = false;
            state.active = false;
            if (result.command !== 'COMMIT') throw new Error('PostgreSQL did not confirm COMMIT.');
            acknowledge?.();
            return result;
          } catch (error) {
            if (!confirmedAbort) state.uncertain = true;
            throw error;
          }
        }
        if (state.active) throw new Error('Nested transaction boundary rejected.');
        state.active = true;
        try {
          const result = await original(state.readOnly && !readOnlyBegin ? sql + ' READ ONLY' : sql);
          // Only the trusted admission callback may query before the fence
          // has been acquired. Keep the raw handle private and time-limited.
          let admitting = true;
          const admissionClient = Object.create(client) as import('pg').PoolClient;
          admissionClient.query = ((...queryArgs: any[]) => {
            if (!admitting) return Promise.reject(new Error('Transaction admission scope expired.'));
            return (original as any)(...queryArgs);
          }) as typeof client.query;
          try { await acquireFence(admissionClient); } finally { admitting = false; }
          plainWrite = sql === 'BEGIN' && !state.readOnly;
          return result;
        } catch (error) {
          try {
            await original('ROLLBACK');
            state.active = false;
          } catch {
            state.uncertain = true;
          }
          throw error;
        }
       } finally { state.boundary = false; }
      })();
    }) as typeof client.query;
  });
  // pg-pool emits acquire before assigning release. Wrap the completed checkout,
  // not the event. Preserve both promise and callback forms used by pool.query.
  const connect = pool.connect.bind(pool);
  const protectRelease = (client: import('pg').PoolClient) => {
    const state = states.get(client);
    if (!state) {
      client.release(true);
      throw new Error('Untracked database pool session.');
    }
    const release = client.release.bind(client);
    // Capture the server-owned read scope at checkout. The same PostgreSQL
    // client may later be reused for an ordinary mutation; never retain the
    // read mode across checkouts, and never trust HTTP method alone.
    state.readOnly = readOnlyScope?.() === true;
    let finish: ReturnType<NonNullable<typeof beginActivity>>;
    try { finish = beginActivity?.(); }
    catch (error) { release(true); throw error; }
    client.release = (error?: Error | boolean) => {
      const uncertain = !!(error || state.active || state.uncertain || state.boundary || state.pending > 0);
      try { release(error || uncertain || retire.has(client) || undefined); }
      catch (e) { finish?.(false); throw e; }
      finish?.(!uncertain);
    };
    return client;
  };
  pool.connect = ((callback?: (err: Error | undefined, client: import('pg').PoolClient | undefined, release: ((error?: Error | boolean) => void) | undefined) => void) => {
    if (callback) {
      return connect((err, client) => {
        if (err || !client) return callback(err || new Error('Database checkout failed.'), undefined, undefined);
        try { protectRelease(client); }
        catch (error) { return callback(error as Error, undefined, undefined); }
        callback(undefined, client, client.release);
      });
    }
    return connect().then(protectRelease);
  }) as typeof pool.connect;
  // Standalone pool.query calls also need a transaction-scoped fence. Wrap all
  // statements, including reads and CTEs, rather than guessing which SQL writes.
  // Internal callers must not submit transaction-control SQL through pool.query.
  const standalone = async (args: any[]) => {
    const sql = typeof args[0] === 'string' ? args[0] : args[0]?.text;
    if (typeof sql !== 'string' || /^\s*(BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE\s+SAVEPOINT|PREPARE\s+TRANSACTION|VACUUM)\b/i.test(sql)) {
      throw new Error('Unsupported standalone SQL operation.');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await (client.query as any)(...args);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      // A failed rollback leaves the session marked uncertain by the wrapper.
      try { await client.query('ROLLBACK'); } catch { /* discard on release */ }
      throw error;
    } finally {
      client.release();
    }
  };
  pool.query = ((...args: any[]) => {
    const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined;
    const result = standalone(args);
    if (callback) {
      result.then(value => callback(null, value), error => callback(error));
      return;
    }
    return result;
  }) as typeof pool.query;
}
