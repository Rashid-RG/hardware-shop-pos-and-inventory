// Cost and revenue are per selling unit, with the box factor already applied.
// Round the signed percentage once, to the nearest 0.01 percentage point.
export function sellingMargin(price:number,cost:number|null) {
  if(cost===null||!Number.isFinite(cost)||cost<0||!Number.isFinite(price)||price<=0||price>1e9)return null;
  const saleCents=Math.round(price*100);
  const costCents=Math.round(cost*100);
  if(saleCents/100!==price||!Number.isSafeInteger(costCents))return null;
  const profitCents=saleCents-costCents;
  const denominator=BigInt(saleCents);
  const basisPoints=(BigInt(Math.abs(profitCents))*10000n+denominator/2n)/denominator;
  const sign=profitCents<0&&basisPoints!==0n?'-':'';
  const percent=sign+String(basisPoints/100n)+'.'+String(basisPoints%100n).padStart(2,'0')+'%';
  return {profit:profitCents/100,percent};
}
