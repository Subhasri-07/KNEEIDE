import { spawn } from 'node:child_process';
import electronPath from 'electron';

const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;

const extraArgs = process.argv.slice(2);
const child = spawn(electronPath, ['.', ...extraArgs], {
  stdio: 'inherit',
  env: cleanEnv,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
