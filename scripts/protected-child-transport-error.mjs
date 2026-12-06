// Only private child transport failures may take this pre-commit recovery
// path. SQL, identity, protocol and gate errors must not be relabelled.
export class ProtectedChildTransportError extends Error {
 constructor(message,cause){super(message,{cause});this.name='ProtectedChildTransportError';}
}
