// Loads .env.local / .env for scripts run outside Next.js (no dependency needed).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

for (const name of ['.env.local', '.env']) {
  const file = join(process.cwd(), name);
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
