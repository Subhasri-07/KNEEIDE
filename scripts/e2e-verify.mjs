import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electronPath from 'electron';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knee-rehab-e2e-'));
const dbPath = path.join(tempDir, 'e2e.db');

const cleanEnv = {
  ...process.env,
  KNEE_REHAB_DB_PATH: dbPath,
};
delete cleanEnv.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, ['.', '--e2e-test'], {
  stdio: 'inherit',
  env: cleanEnv,
});

child.on('exit', (code) => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup race
  }
  process.exit(code ?? 0);
});
