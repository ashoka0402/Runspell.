import { spawnSync } from 'node:child_process';

const python = process.platform === 'win32' ? 'py' : 'python3';
const result = spawnSync(python, ['-m', 'unittest', 'tests/test_frontend.py'], {
  stdio: 'inherit',
  windowsHide: true,
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
