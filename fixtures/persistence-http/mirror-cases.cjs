const assert = require('node:assert/strict');
const { runSuite, TARGET } = require('./sheets-fixture.cjs');

const id = 'fixture-txn';
const forwardCategory = 'Household';
const person = 'Fixture Contributor';
const target = { budgetId: TARGET, budgetName: 'Fixture Target', contributor: person, category: 'Household costs' };

function mirrorSuite(reverse) {
  const pairKey = reverse ? 'rmirrorPairs' : 'mirrorPairs';
  const category = reverse ? target.category : 'Deposit';
  const options = { meta: { cats: { household: { link: target } } } };
  function row(amount = 2000, date = '2026-10-05') {
    return [2026, 10, date, person, reverse ? 'Deposit' : forwardCategory, '', amount, '', 'N', id, ''];
  }
  const sync = (page, action, src = row()) => page.evaluate(({ reverse, action, src, target }) =>
    reverse ? reverseMirrorSync(action, src, target) : mirrorSync(action, src), { reverse, action, src, target });
  const replay = page => page.evaluate(reverse => reverse ? reverseMirrorReconcile() : mirrorReconcile(), reverse);
  const pending = page => page.evaluate(({ reverse, id }) =>
    !!(reverse ? rmirrorPendingGet() : mirrorPendingGet())[id], { reverse, id });
  const pair = source => source.meta[pairKey]?.[id];
  function expectMirror(targetBook, amount, date = '2026-10-05') {
    const rows = targetBook.rows.filter(value => value[10] === id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0][4], category);
    assert.equal(rows[0][6], amount);
    assert.equal(rows[0][2], date);
    assert.ok(rows[0][9], 'mirror has its own transaction ID in J');
  }

  return runSuite(async test => {
    await test('create, repeat, edit, and delete confirm the far row and the source pair', async ({ page, source, target: book, requests }) => {
      assert.deepEqual(await sync(page, 'create'), { op: 'add', confirmed: true });
      assert.equal(await pending(page), false);
      expectMirror(book, 2000);
      assert.deepEqual(pair(source), reverse ? target :
        { budgetId: TARGET, budgetName: target.budgetName, contributor: person });
      assert.deepEqual(requests.map(x => x.kind), ['ledger-read', 'ledger-write', 'ledger-read', 'meta-read', 'meta-write', 'meta-read']);
      const mirrorId = book.rows[0][9];
      assert.equal((await sync(page, 'create')).confirmed, true);
      if (!reverse) await page.evaluate(() => { delete state.meta.cats.household.link; });
      assert.equal((await sync(page, 'edit', row(2250, '2026-10-07'))).confirmed, true);
      expectMirror(book, 2250, '2026-10-07');
      assert.equal(book.rows[0][9], mirrorId);
      if (!reverse) {
        const fresh = row();
        fresh[9] = 'unlinked-new-id';
        assert.equal((await sync(page, 'create', fresh)).reason, 'unlinked');
      }
      assert.equal((await sync(page, 'delete')).confirmed, true);
      assert.equal(book.rows.length, 0);
      assert.equal(pair(source), undefined);
      assert.equal(await pending(page), false);
    }, options);

    await test('a landed target write with lost responses remains pending and replays once', async ({ page, source, target: book, faults, requests }) => {
      faults.targetWrite = 'lost-response';
      assert.equal((await sync(page, 'create')).confirmed, undefined);
      expectMirror(book, 2000);
      assert.equal(await pending(page), true);
      assert.equal(pair(source), undefined);
      const writes = requests.filter(request => request.kind === 'ledger-write');
      assert.equal(writes.length, 4);
      assert.equal(new Set(writes.map(request => request.data[0].range)).size, 1);
      faults.targetWrite = '';
      assert.equal(await replay(page), 1);
      expectMirror(book, 2000);
      assert.equal(pair(source).budgetId, TARGET);
      assert.equal(await pending(page), false);
    }, options);

    await test('denied target read retains pending and reconnect creates exactly one row', async ({ page, source, target: book, faults, requests }) => {
      faults.targetRead = 'denied';
      assert.equal((await sync(page, 'create')).op, 'pending');
      assert.equal(book.rows.length, 0);
      assert.equal(requests.some(x => x.kind === 'ledger-write'), false);
      assert.equal(await pending(page), true);
      faults.targetRead = '';
      assert.equal(await replay(page), 1);
      expectMirror(book, 2000);
      assert.equal(pair(source).budgetId, TARGET);
      assert.equal(await pending(page), false);
    }, options);

    await test('a stale pair-create readback retains pending after the far row lands', async ({ page, source, target: book, faults }) => {
      faults.sourceWrite = 'stale';
      assert.equal((await sync(page, 'create')).confirmed, false);
      expectMirror(book, 2000);
      assert.equal(pair(source), undefined);
      assert.equal(await pending(page), true);
      faults.sourceWrite = '';
      assert.equal(await replay(page), 1);
      expectMirror(book, 2000);
      assert.equal(pair(source).budgetId, TARGET);
      assert.equal(await pending(page), false);
    }, options);

    await test('id-less and loopback source rows are rejected before HTTP', async ({ page, requests }) => {
      const absent = row();
      absent[9] = '';
      assert.equal((await sync(page, 'create', absent)).reason, 'no-src-id');
      const mirrored = row();
      mirrored[10] = 'other-source-txn';
      assert.equal((await sync(page, 'create', mirrored)).reason, 'is-mirror');
      assert.deepEqual(requests, []);
      assert.equal(await pending(page), false);
    }, options);

    if (!reverse) await test('a refund preserves the negative amount on the deposit', async ({ page, target: book }) => {
      assert.equal((await sync(page, 'create', row(-500))).confirmed, true);
      expectMirror(book, -500);
    }, options);

    if (reverse) await test('a Meta write containing both a snapshot and a reverse pair is confirmed', async ({ page, source, requests }) => {
      const snapshot = { ym: '2025-12', status: 'partial', asOf: '2025-12-31', safe: 3500 };
      await page.evaluate(snapshot => { state.meta.snapshots[snapshot.ym] = snapshot; }, snapshot);
      assert.equal((await sync(page, 'create')).confirmed, true);
      assert.deepEqual(source.meta.snapshots[snapshot.ym], snapshot);
      assert.deepEqual(pair(source), target);
      assert.deepEqual(requests.at(-1).meta, source.meta);
      assert.equal(await pending(page), false);
    }, options);

    await test('a stale target edit readback must leave the mirror pending', async ({ page, target: book, faults }) => {
      assert.equal((await sync(page, 'create')).confirmed, true);
      faults.targetWrite = 'stale';
      const result = await sync(page, 'edit', row(2222, '2026-10-07'));
      expectMirror(book, 2000);
      const queued = await pending(page);
      assert.ok(result.confirmed === false && queued,
        JSON.stringify({ result, queued, storedAmount: book.rows[0][6], storedDate: book.rows[0][2],
          intendedAmount: 2222, intendedDate: '2026-10-07' }));
    }, options);

    await test('same-session delete replay must durably clear a pair after its first Meta write fails', async ({ page, source, target: book, faults, requests }) => {
      assert.equal((await sync(page, 'create')).confirmed, true);
      faults.sourceWrite = 'rejected';
      assert.equal((await sync(page, 'delete')).confirmed, false);
      assert.equal(await pending(page), true);
      assert.equal(book.rows.length, 0);
      assert.ok(pair(source));
      faults.sourceWrite = '';
      const before = requests.filter(x => x.kind === 'meta-write').length;
      const reconciled = await replay(page);
      const queued = await pending(page);
      const metaPending = await page.evaluate(() => !!localStorage.getItem('nw_meta_pending'));
      const metaWrites = requests.filter(x => x.kind === 'meta-write').length - before;
      assert.ok(reconciled === 1 && !queued && !pair(source) && !metaPending,
        JSON.stringify({ reconciled, queued, storedPair: pair(source), metaPending, metaWrites }));
    }, options);
  });
}

module.exports = mirrorSuite;
