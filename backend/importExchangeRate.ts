// Public reference quotes for the estimate screen only. Never forward ERP headers or records.
type Pair = 'CNY' | 'USD';
type Quote = {base:Pair; quote:'LKR'; date:string; rate:number};
const day = 86400000;

export function createImportRateLookup(request: typeof fetch = fetch, clock = Date.now) {
  const cache = new Map<Pair, {until:number; result:Promise<Quote>}>();
  async function read(base:Pair):Promise<Quote> {
    const response = await request('https://api.frankfurter.dev/v2/rate/'+base+'/LKR', {
      redirect:'error', signal:AbortSignal.timeout(5000), headers:{Accept:'application/json'}
    });
    if (!response.ok) throw Error('Rate unavailable');
    const row = await response.json();
    const date = row?.date;
    const stamp = Date.parse(date+'T00:00:00Z');
    const today = Math.floor((clock()+330*60000)/day)*day; // Sri Lankan calendar date
    if (row?.base!==base || row.quote!=='LKR' || !Number.isFinite(row.rate) || row.rate<=0 || row.rate>100000 ||
        typeof date!=='string' || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10)!==date ||
        stamp>today || today-stamp>7*day) throw Error('Invalid or stale rate');
    return {base,quote:'LKR',rate:row.rate,date};
  }
  return async (base:Pair) => {
    if (base!=='CNY' && base!=='USD') throw Error('Unsupported currency');
    const now = clock();
    const entry = cache.get(base);
    if (entry && entry.until>now && entry.until-now<=15*60000) return entry.result;
    const result = read(base);
    cache.set(base,{until:now+15*60000,result});
    try {return await result;}
    catch (error) {
      if (cache.get(base)?.result===result) cache.delete(base);
      throw error;
    }
  };
}
