import {sha256} from '@noble/hashes/sha256';

// Stable display reference across exports, offline views, backups and reprints.
// Only the complete stored ID may be used for lookups or financial operations.
export function receiptNumber(paymentId:string):string {
  const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const bytes=sha256('ARS payment receipt v1\n'+paymentId);
  const groups:string[]=[];
  for(let i=0;i<12;i+=4) {
    let group='';
    for(let j=i;j<i+4;j++)group+=alphabet[bytes[j]&31];
    groups.push(group);
  }
  return 'RC-'+groups.join('-');
}
