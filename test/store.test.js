'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const store = require('../lib/store');

test('a process killed before rename preserves the old file and a new writer can lock it immediately', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopledger-store-test-'));
  const file = path.join(dir, 'fixture.json');
  try {
    fs.writeFileSync(file, '{"orders":[{"id":1}]}');
    const failed = spawnSync(process.execPath, ['-e', `
      const store = require(process.argv[1]).open(process.argv[2]);
      require('node:fs').renameSync = ((rename) => (from, to) => {
        if (to === process.argv[2]) process.exit(77);
        return rename(from, to);
      })(require('node:fs').renameSync);
      store.withLock(() => store.write({orders:[{id:2}]}));
    `, require.resolve('../lib/store'), file], { timeout: 3000 });
    assert.equal(failed.status, 77, failed.stderr?.toString());
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).orders, [{ id: 1 }]);

    const copy = store.open(file);
    copy.withLock(() => copy.write({ orders: [{ id: 3 }] }));
    assert.deepEqual(copy.read().orders, [{ id: 3 }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
