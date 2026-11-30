import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const id = /^[a-zA-Z0-9_-]{1,80}$/;
export class PrivateArtifactStore {
  constructor(private root: string) {}
  private directory(workspace: string) {
    if (!id.test(workspace)) throw new Error('INVALID_WORKSPACE');
    return join(this.root, workspace);
  }
  async put(workspace: string, bytes: Buffer): Promise<string> {
    if (bytes.length > 10 * 1024 * 1024) throw new Error('ARTIFACT_TOO_LARGE');
    const directory = this.directory(workspace);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const artifact = randomUUID();
    await writeFile(join(directory, artifact), bytes, { flag: 'wx', mode: 0o600 });
    return artifact;
  }
  async get(workspace: string, artifact: string) {
    if (!/^[a-f0-9-]{36}$/.test(artifact)) throw new Error('INVALID_ARTIFACT');
    return readFile(join(this.directory(workspace), artifact));
  }
}
