import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';

test('ministry logo is served with its image content type and linked on both pages', async () => {
  const child = spawn(process.execPath, ['server.mjs'], { cwd: new URL('../', import.meta.url), stdio: ['ignore','pipe','pipe'] });
  try {
    await Promise.race([
      new Promise((resolve, reject) => {
        child.stdout.on('data', chunk => { if (chunk.toString().includes('Open http://127.0.0.1:8080')) resolve(); });
        child.once('error', reject);
        child.once('exit', code => reject(new Error('Server exited: ' + code)));
      }),
      new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Server startup timeout')), 5000); timer.unref(); })
    ]);
    const base = 'http://127.0.0.1:8080';
    const logo = await fetch(base + '/logo-ministry-ar.svg');
    assert.equal(logo.status, 200);
    assert.equal(logo.headers.get('content-type'), 'image/svg+xml');
    assert.equal(await logo.text(), await readFile(new URL('../logo-ministry-ar.svg', import.meta.url), 'utf8'));
    for (const path of ['/', '/login.html']) {
      const page = await fetch(base + path);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /<img[^>]+src="\.\/logo-ministry-ar\.svg"/);
    }
    assert.equal((await fetch(base + '/unknown.svg')).status, 404);
  } finally {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
  }
});
