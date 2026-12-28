#!/usr/bin/env node
/**
 * `pnpm dev`: app (Vite) + worker (pg-boss) en el mismo proceso de desarrollo.
 *
 * Sin el worker, el feedback de Writing (y capture-card, voz, impugnaciones,
 * recordatorios) se queda en `queued` para siempre. `pnpm dev` lo arranca
 * siempre; los E2E y quien solo quiera la web usan `pnpm dev:web`.
 *
 * - Los argumentos (`--host`, `--port`, …) se pasan a Vite.
 * - `DEV_WORKER=0` desactiva el worker (escape para pruebas puntuales).
 * - Si el worker termina inesperadamente, se reinicia a los 2 s.
 * - Ctrl+C / SIGTERM paran app y worker.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = path.join(root, 'node_modules/vite/bin/vite.js');
const tsxBin = path.join(root, 'node_modules/tsx/dist/cli.mjs');
const workerEnabled = process.env.DEV_WORKER !== '0';

const children = new Set();
let stopping = false;
let restartTimer = null;

function spawnChild(label, bin, args) {
  const child = spawn(process.execPath, [bin, ...args], {
    cwd: root,
    env: process.env,
    stdio: 'inherit'
  });
  children.add(child);
  child.on('error', (error) => {
    console.error(`[dev] ${label}: no se pudo arrancar (${error.message})`);
  });
  child.on('exit', (code, signal) => {
    children.delete(child);
    if (stopping) return;
    console.error(`[dev] ${label} terminó (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
  });
  return child;
}

function terminate(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  for (const child of children) terminate(child);
  setTimeout(() => process.exit(code), 250).unref();
}

const web = spawnChild('web', viteBin, ['dev', ...process.argv.slice(2)]);
web.on('exit', (code) => {
  if (!stopping) shutdown(code ?? 0);
});

function startWorker() {
  const worker = spawnChild('worker', tsxBin, ['src/worker.ts']);
  worker.on('exit', (code, signal) => {
    if (stopping || !workerEnabled) return;
    console.error(`[dev] worker terminó (code=${code ?? 'null'}, signal=${signal ?? 'null'}); reiniciando en 2 s`);
    restartTimer = setTimeout(() => {
      if (!stopping) startWorker();
    }, 2_000);
  });
}

if (workerEnabled) startWorker();
else console.warn('[dev] worker desactivado (DEV_WORKER=0): el feedback de Writing no se procesará');

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
