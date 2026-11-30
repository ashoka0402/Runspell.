const liveFlags = [
  'RUNSPELL_ENABLE_LIVE',
  'RUNSPELL_FREE_ALLOWANCE_VERIFIED',
  'RUNSPELL_NETWORK_POLICY_VERIFIED',
] as const;

export function credentialKey(env: NodeJS.ProcessEnv) {
  const value = env.RUNSPELL_CREDENTIAL_KEY;
  if (!value) return undefined;
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) {
    throw new Error('RUNSPELL_CREDENTIAL_KEY must encode exactly 32 random bytes in canonical base64.');
  }
  return key;
}

export function localLiveBlockers(env: NodeJS.ProcessEnv) {
  const blockers: string[] = liveFlags.filter(name => env[name] !== 'true');
  for (const name of ['RUNSPELL_MOCK_DATABASE_URL', 'TRIGGER_PROJECT_REF']) {
    if (!env[name]?.trim()) blockers.push(name);
  }
  if (!/^tr_dev_[A-Za-z0-9_-]+$/.test(env.TRIGGER_SECRET_KEY ?? '')) {
    blockers.push('TRIGGER_SECRET_KEY (development key)');
  }
  if (env.TRIGGER_API_URL && env.TRIGGER_API_URL !== 'https://api.trigger.dev') {
    blockers.push('TRIGGER_API_URL (expected https://api.trigger.dev)');
  }
  try {
    if (!credentialKey(env)) blockers.push('RUNSPELL_CREDENTIAL_KEY');
  } catch {
    blockers.push('RUNSPELL_CREDENTIAL_KEY (invalid format)');
  }
  return blockers;
}
