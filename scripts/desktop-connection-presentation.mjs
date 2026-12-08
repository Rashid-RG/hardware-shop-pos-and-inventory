// Read-only presentation of the local readiness endpoint. No recovery authority.
export function desktopConnectionStatus(httpOk,body,previous='unknown'){
 if(httpOk===true&&body?.ok===true&&body.status==='ready'&&body.database==='reachable'&&body.sourceOfTruth==='normalized'&&body.businessTrafficAllowed===true&&body.operationalReady===true)return 'ready';
 // Only an explicit current degraded reply may report automatic review.
 // It remains a recovery hold; neither stale progress nor a failed poll can
 // clear an incident or authorize a transaction.
 if(httpOk===false&&body?.ok===false&&body.status==='degraded'&&body.database==='recovery-required'&&body.automaticOutageReviewInProgress===true&&body.returnedDatabaseObservedAfterIdleOutage!==true)return 'recovery-checking';
 if(body?.database==='recovery-required'||previous==='recovery-required'||previous==='recovery-checking')return 'recovery-required';
 if(body?.database==='connection-checking')return 'checking';
 if(body?.status==='maintenance'||(httpOk===true&&body?.businessTrafficAllowed===false))return 'protected';
 return 'unavailable';
}
