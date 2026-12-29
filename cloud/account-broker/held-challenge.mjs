// A held-session sign-in cannot be redeemed for escrow keys or a new device.
// Only the opaque request fingerprint crosses the boundary, never the invoice.
import {sha256,secretValid} from './google-identity.mjs';
export async function heldChallenge(deviceId,requestDigest,incidentAt,verifier){
 if(typeof requestDigest!=='string'||!/^[a-f0-9]{64}$/.test(requestDigest)||
    !Number.isSafeInteger(incidentAt)||incidentAt<1||!secretValid(verifier))throw Error('Invalid review context.');
 return sha256(JSON.stringify(['ars-held-owner-v1',deviceId,requestDigest,incidentAt,verifier]));
}

// This challenge cannot be used by the identity-only or key retrieval routes.
export async function resumeChallenge(deviceId,digest,incidentAt,verifier,caseAt){
 if(!Number.isSafeInteger(caseAt)||caseAt<=incidentAt)throw Error('Invalid case time.');
 return sha256(JSON.stringify(['ars-dell-credit-resume-v1',caseAt,await heldChallenge(deviceId,digest,incidentAt,verifier)]));
}
