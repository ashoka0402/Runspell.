import { localClerkConfig } from '../src/local-clerk.js';
import { localLiveBlockers } from '../src/local-runtime-config.js';

const blockers: string[] = [];
if (Number(process.versions.node.split('.')[0]) < 24) blockers.push('Node.js 24 or newer');
if (process.argv.includes('--live')) {
  for (const name of ['RUNSPELL_DATABASE_URL', 'RUNSPELL_IDENTITY_DATABASE_URL']) {
    if (!process.env[name]?.trim()) blockers.push(`${name} (run npm run db:local)`);
  }
  try {
    localClerkConfig(process.env.CLERK_PUBLISHABLE_KEY ?? '');
  } catch {
    blockers.push('CLERK_PUBLISHABLE_KEY (development instance)');
  }
  if (!process.env.RUNSPELL_CLERK_SUBJECT?.trim()) blockers.push('RUNSPELL_CLERK_SUBJECT (enroll with npm run db:local -- --enroll-clerk)');
  if (process.env.RUNSPELL_LOCAL_PREVIEW_WITHOUT_SIGN_IN === 'true') blockers.push('RUNSPELL_LOCAL_PREVIEW_WITHOUT_SIGN_IN must be false for connected editing');
  blockers.push(...localLiveBlockers(process.env));
}

if (blockers.length) {
  console.error('Local configuration needs attention:');
  for (const blocker of blockers) console.error(`- ${blocker}`);
  process.exitCode = 1;
} else {
  console.log('Local configuration check passed. Database access, sign-in, and provider handoff require separate checks.');
}
