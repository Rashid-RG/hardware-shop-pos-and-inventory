// Non-authorizing fingerprints of a stopped incident, captured under the
// caller's maintenance locks. Never clears markers or grants billing.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const count=x=>Number.isSafeInteger(x)&&x>=0;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function makeIdleIncidentBaseline({incidentDigest,evidence,tables,catalog,uploads}){
 if(!hex(incidentDigest)||!evidence||typeof evidence!=='object'||!tables||typeof tables!=='object'||Array.isArray(tables))throw Error('Invalid incident baseline.');
 const names=Object.keys(tables).sort();
 if(!names.length||names.some(n=>!n||!count(tables[n]?.rows)||!hex(tables[n]?.sha256)))throw Error('Invalid table fingerprints.');
 if(catalog?.schema!==2||catalog.profile!==undefined||!hex(catalog.catalogDigest)||!hex(catalog.sequenceDigest)||!count(catalog.catalogCount)||catalog.catalogCount===0||!count(catalog.sequenceCount))throw Error('Invalid catalog fingerprints.');
 if(uploads?.schema!==1||!hex(uploads.digest)||!count(uploads.fileCount)||!count(uploads.directoryCount)||uploads.directoryCount===0)throw Error('Invalid upload fingerprints.');
 return Object.freeze({schema:1,kind:'idle-incident-baseline',incidentDigest,evidenceDigest:hash(evidence),tableCount:names.length,tableDigest:hash(names.map(n=>[n,tables[n].rows,tables[n].sha256])),catalogDigest:catalog.catalogDigest,catalogCount:catalog.catalogCount,sequenceDigest:catalog.sequenceDigest,sequenceCount:catalog.sequenceCount,uploadsDigest:uploads.digest,uploadFileCount:uploads.fileCount,uploadDirectoryCount:uploads.directoryCount,accountingVerified:false,operationalReady:false,startupAllowed:false,recoveryAllowed:false});
}
export function assertIdleIncidentBaselineMatch(expected,actual){
 if(expected?.kind!=='idle-incident-baseline'||expected.schema!==1||expected.startupAllowed!==false||expected.recoveryAllowed!==false||expected.operationalReady!==false||expected.accountingVerified!==false||!isDeepStrictEqual(expected,actual))throw Error('Idle incident baseline changed or unavailable.');
 return true;
}
