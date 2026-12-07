// No environment or UI override. Enable only after native recovery acceptance.
export const writerLossClosureEnabled=false;
export const writerLossClosureBlocker='Live writer-loss closure awaits native recovery and independent authorization acceptance.';

// Separate gate: a prepared review is not permission to launch or release billing.
export const interruptedReadinessLaunchEnabled=false;

// Requires actual native acceptance and full integrity review before a release can enable it.
export const interruptedOperationalReleaseEnabled=false;

// Separate same-process idle publication requires its own native acceptance.
export const liveIdleOperationalPublicationEnabled=false;
