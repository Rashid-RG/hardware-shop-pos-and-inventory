// Read-only presentation of the local readiness endpoint. No recovery authority.
export function desktopConnectionStatus(httpOk,body,previous='unknown'){
 if(httpOk===true&&body?.ok===true&&body.status==='ready'&&body.database==='reachable'&&body.sourceOfTruth==='normalized'&&body.businessTrafficAllowed===true&&body.operationalReady===true)return 'ready';
 if(body?.database==='recovery-required'||previous==='recovery-required')return 'recovery-required';
 if(body?.database==='connection-checking')return 'checking';
 if(body?.status==='maintenance'||(httpOk===true&&body?.businessTrafficAllowed===false))return 'protected';
 return 'unavailable';
}
