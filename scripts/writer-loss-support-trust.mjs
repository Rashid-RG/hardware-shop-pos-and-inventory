// Dedicated support-review trust root. Provision through an independently
// approved signed release; never accept a customer-supplied key or reuse the
// release publisher private key for support approvals.
export const supportRecoveryPublicKey=null;
export const supportRecoveryKeyFingerprint=null;

// Provisioning utility: prepare-recovery-trust.mjs (authorized release workstation only).
// This null trust root is intentionally retained until the independently confirmed
// public module has been reviewed and included in a signed release.
