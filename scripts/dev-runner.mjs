import { spawn } from 'node:child_process';
import http from 'node:http';
import electronPath from 'electron';

const DEV_URL = 'http://localhost:5173';

function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error('Timed out waiting for Vite dev server'));
          return;
        }
        setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

const isWindows = process.platform === 'win32';
const viteBin = isWindows ? 'npx.cmd' : 'npx';

const viteProc = spawn(viteBin, ['vite', '--port', '5173'], {
  stdio: 'inherit',
  shell: isWindows,
});

try {
  await waitForServer(DEV_URL);
  const cleanEnv = {
    ...process.env,
    VITE_DEV_SERVER_URL: DEV_URL,
  };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;

  const extraArgs = process.argv.slice(2);
  const electronProc = spawn(electronPath, ['.', ...extraArgs], {
    stdio: 'inherit',
    env: cleanEnv,
  });

  electronProc.on('exit', (code) => {
    viteProc.kill();
    process.exit(code ?? 0);
  });
} catch (err) {
  console.error(err);
  viteProc.kill();
  process.exit(1);
}
