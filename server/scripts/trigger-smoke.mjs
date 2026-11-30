const key = process.env.TRIGGER_SECRET_KEY?.trim();
if (!/^tr_dev_(?:sk_)?[A-Za-z0-9_-]+$/.test(key ?? '')) {
  console.error('Set a Trigger.dev Development API key in the ignored .env.');
  process.exitCode = 1;
} else {
  try {
    const response = await fetch('https://api.trigger.dev/api/v1/runs?page%5Bsize%5D=1', {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if (response.ok) {
      console.log(`Trigger.dev Development API read check passed (HTTP ${response.status}).`);
    } else {
      console.error(`Trigger.dev Development API read check failed (HTTP ${response.status}).`);
      if (response.status === 403) console.error('This check needs an API key with run-read permission.');
      process.exitCode = 1;
    }
  } catch {
    console.error('Could not reach the Trigger.dev Development API.');
    process.exitCode = 1;
  }
}
