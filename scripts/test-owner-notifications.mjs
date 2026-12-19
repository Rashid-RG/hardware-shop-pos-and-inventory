// Release-scoped Windows TEST profile. Hashes select the intended setup,
// never authenticate it. The protected registration, fresh remote proof,
// replay guard, owner transaction and scheduler checks are still required.
import {createHash} from 'node:crypto';

const pins=Object.freeze({
 origin:'3a7a8e4e3d64e787daabfbc335d55f53919f82f47691e826cbcec8b876d028ed',
 installation:'fcba1ddd82453f5c811bafaecad06f5d8e8ff2d46cfa1bea0a4cfd15544f51e8',
 owner:'bab888c67ed235ba1b07655b04b87c4c77970d08e37fcccdaa3670eea6532dbc',
 email:'688936adac996d1b2d6ae833f61a0b068bfce1d9e261e380534c5d39bbaf3d2d'
});
const matches=(s,pin)=>typeof s==='string'&&s.length>0&&createHash('sha256').update(s).digest('hex')===pin;
// A separate revision prevents reuse of any earlier activation or pending jobs.
const revision='400fbd0f-599b-4d44-8876-e6c2596c442b';
export function testOwnerProfile({env,version,installed},expected=pins){
 if(version!=='1.0.34'||installed!==true||env.ARS_MANAGED_MAIL_STAGING!=='true'||
    env.ARS_MANAGED_MAIL_STAGING_ENROLLMENT!=='true'||
    !['ACTIVATION','DELIVERY','RENEWAL','RECOVERY','CUSTOMER_VERIFICATION'].every(
      key=>env['ARS_MANAGED_MAIL_STAGING_'+key]==='false')||
    !matches(env.ARS_MANAGED_MAIL_ORIGIN,expected.origin)||
    !matches(env.ARS_MANAGED_MAIL_BOOTSTRAP_ID,expected.installation))return null;
 const account=email=>matches(email,expected.email);
 const identity=record=>matches(record?.ownerId,expected.owner)&&matches(record?.installationId,expected.installation);
 return Object.freeze({
  revision,account,
  consent:body=>body?.ownerTestDelivery===true&&body?.confirmation==='ACTIVATE NEW MANAGED NOTIFICATIONS',
  proof:record=>record?.state==='verified-staging'&&identity(record),
  selected:row=>row?.transport==='managed'&&row.revision===revision&&account(row.email),
  bound:record=>identity(record)&&record.ownerRevision===revision&&account(record.email)
 });
}
