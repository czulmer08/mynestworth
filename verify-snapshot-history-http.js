const assert = require('node:assert/strict');
const { runSuite } = require('./fixtures/persistence-http/sheets-fixture.cjs');

const date = day => `2026-10-${day}T12:00:00-04:00`;
const options = { date: date(10), meta: { floor: 1000 } };
const setup = page => page.evaluate(() => {
  budYear = 2026;
  state.cats = [{ name: 'Food', bud12: Array(12).fill(1200) }];
  state.cons = [];
  state.goals = [{ name: 'Vacation', target: 3000 }];
  state.rows = [[2026, 10, '2026-10-05', 'Me', 'Vacation', '', 150]];
  state._passiveLoad = false;
  window.goalSafeToMove = () => ({ floor: 1000, forwardLow: 3500, billsCovered: true, currentProjected: 3200 });
  window.computeCashflow = () => ({ months: Array.from({ length: 12 }, () => ({ bal: 3500 })) });
  window._cfArrays = () => ({ inc: Array(12).fill(1200), exp: Array(12).fill(1200) });
  window._cashOnHand = () => 3390;
  window._committedReserves = () => 400;
  window._preIncomeNeed = () => 0;
  window.contingencyReconNote = () => ({ effective: 400, over: false });
  window.monthActualTotals = (y, m) => ({ income: 5000, expense: m === 9 ? 2900 : 3100 });
  window.monthReserves = () => ({ contingency: 400, envelopes: [] });
});
const writes = requests => requests.filter(x => x.kind === 'meta-write').length;

runSuite(async test => {
  await test('recordSnapshot stores the complete live checkpoint through HTTP and throttles same-day writes', async ({ page, source, requests }) => {
    await setup(page);
    await page.evaluate(() => recordSnapshot());
    const { ym, status, safe, fl, floor, cov, cash, moved, spent, budget, cont, contOver, asOf } = source.meta.snapshots['2026-10'];
    assert.deepEqual({ ym, status, safe, fl, floor, cov, cash, moved, spent, budget, cont, contOver, asOf },
      { ym: '2026-10', status: 'partial', safe: 1990, fl: 3500, floor: 1000, cov: true, cash: 3200,
        moved: 150, spent: 3100, budget: 1200, cont: 400, contOver: false, asOf: '2026-10-10' });
    assert.deepEqual(requests.map(x => x.kind), ['meta-read', 'meta-write', 'meta-read']);
    assert.deepEqual(requests.at(-1).meta, source.meta);
    await page.evaluate(async () => { window._cashOnHand = () => 4500; await recordSnapshot(); });
    assert.equal(writes(requests), 1);
    assert.equal(source.meta.snapshots['2026-10'].safe, 1990);
    await page.clock.setFixedTime(new Date(date(11)));
    await page.evaluate(() => recordSnapshot());
    assert.equal(writes(requests), 2);
    assert.equal(source.meta.snapshots['2026-10'].safe, 2500);
    assert.equal(source.meta.snapshots['2026-10'].asOf, '2026-10-11');
    await page.clock.setFixedTime(new Date(date(12)));
    await page.evaluate(() => recordSnapshot());
    assert.equal(writes(requests), 2);
  }, options);

  await test('passive load, wrong year and empty budget make no HTTP writes', async ({ page, requests }) => {
    await setup(page);
    await page.evaluate(async () => {
      state._passiveLoad = true;
      await recordSnapshot();
      state._passiveLoad = false;
      budYear = 2025;
      await recordSnapshot();
      budYear = 2026;
      state.cats = [];
      await recordSnapshot();
    });
    assert.deepEqual(requests, []);
  }, options);

  await test('a missing snapshot readback surfaces a durable pending write', async ({ page, source, faults, requests }) => {
    await setup(page);
    faults.sourceWrite = 'stale';
    await page.evaluate(() => recordSnapshot());
    assert.equal(source.meta.snapshots, undefined);
    assert.equal(writes(requests), 3);
    const result = await page.evaluate(() => ({
      saved: _metaBase.snapshots['2026-10'] || null,
      pending: JSON.parse(localStorage.getItem('nw_meta_pending') || '{}').snapshots?.['2026-10']?.safe,
      banner: !!document.getElementById('metaSaveBar'),
    }));
    assert.deepEqual(result, { saved: null, pending: 1990, banner: true });
  }, options);

  await test('the past Month card and comparison use stored snapshots read over HTTP', async ({ page, requests }) => {
    await setup(page);
    const view = await page.evaluate(async () => {
      await recordSnapshot();
      const response = await vgetU(META_SHEET + '!A2');
      state.meta = normMeta(JSON.parse(response.values[0][0]));
      renderMonthSnapshot(2026, 9);
      const card = document.getElementById('mSnapCard');
      const body = document.getElementById('mSnapBody');
      openSnapshotCompare();
      const table = document.querySelector('#monOvBody .snaptbl');
      const metrics = Object.fromEntries(Array.from(body.querySelectorAll('.snaprow'),
        row => [row.querySelector('.snk').textContent, row.querySelector('.snv').textContent]));
      return { displayed: card.style.display !== 'none', body: body.textContent, metrics, link: !!body.querySelector('[data-snapcompare]'),
        columns: Array.from(table.querySelectorAll('th'), th => th.textContent),
        labels: Array.from(table.querySelectorAll('.snmo'), label => label.textContent) };
    });
    assert.equal(requests.at(-1).kind, 'meta-read');
    assert.equal(view.displayed, true);
    assert.match(view.body, /Reconstructed for the end of September 2026/);
    assert.equal(view.metrics['Safe to move'], '$2,100.00');
    assert.equal(view.link, true);
    assert.ok(view.columns.includes('Safe to move'));
    assert.ok(view.labels.includes('Sep 26 ~'));
    assert.ok(view.labels.includes('Oct 26'));
  }, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
