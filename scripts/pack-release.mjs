#!/usr/bin/env node
'use strict';
/**
 * Cross-platform Release packager (Windows / macOS / Linux).
 * Packages the ready-to-load `extension/` folder into `dist/adops-copilot-v<version>-chrome.zip`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const distDir = path.join(rootDir, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const outZip = path.join(distDir, `adops-copilot-v${pkg.version}-chrome.zip`);
if (fs.existsSync(outZip)) fs.unlinkSync(outZip);

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'adops-pack-'));
const bundleDir = path.join(stage, 'adops-copilot-extension');
fs.cpSync(path.join(rootDir, 'extension'), bundleDir, {
  recursive: true,
  filter: src => !/(?:^|[\\/])(?:\.DS_Store|\._)/.test(src),
});

try {
  if (process.platform === 'win32') {
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${bundleDir}' -DestinationPath '${outZip}' -Force`,
    ], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-rq', outZip, 'adops-copilot-extension', '-x', '**/._*', '**/.DS_Store'], {
      cwd: stage,
      env: { ...process.env, COPYFILE_DISABLE: '1' },
      stdio: 'inherit',
    });
  }
  const sizeKb = (fs.statSync(outZip).size / 1024).toFixed(1);
  console.log(`Packed release archive: ${outZip} (${sizeKb} KB)`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
