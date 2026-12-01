const assert = require('node:assert/strict');
const { runSuite } = require('./fixtures/persistence-http/sheets-fixture.cjs');

const yearEnd = { ym: '2025-12', status: 'partial', safe: 1234, asOf: '2025-12-31', extra: 'retain' };
const setup = page => page.evaluate(() => {
  budYear = 2026;
  state.cats = [{ name: 'Food', bud12: Array(12).fill(500) }];
  state.cons = [];
  state.goals = [{ name: 'Goal', target: 1000 }];
  state.rows = [];
  const cash = [5000, 4000, 3000, ...Array(9).fill(2000)];
  window.computeCashflow = () => ({ months: cash.map(bal => ({ bal })) });
  window._cfArrays = () => ({ inc: Array(12).fill(2000),
    exp: Array.from({ length: 12 }, (_, i) => i === 6 ? 5000 : 1500) });
  window.nestFloor = () => 1000;
  window.monthReserves = (y, m) => ({ envelopes: [], contingency: 100 + 10 * m });
  window.monthActualTotals = (y, m) => ({ income: 0, expense: m * 100 });
  window.goalContribMonth = (name, y, m) => m * 25;
  window.goalSafeToMove = () => ({ floor: 1000, forwardLow: 2500, billsCovered: true, currentProjected: 3200 });
});

runSuite(async test => {
  await test('completed months reconstruct with correct inputs, then confirm through HTTP', async ({ page, source, requests }) => {
    await setup(page);
    const evidence = await page.evaluate(async () => {
      const marks = {};
      const changed = backfillSnapshots(marks);
      const keys = Object.keys(marks);
      const confirmed = await writeMeta(marks);
      return { changed, keys, confirmed, unchanged: !backfillSnapshots({}) };
    });
    assert.deepEqual(evidence, { changed: true, keys: ['2026-01', '2026-02', '2026-03'], confirmed: true, unchanged: true });
    const snapshots = source.meta.snapshots;
    assert.equal(snapshots['2026-04'], undefined);
    assert.deepEqual(snapshots['2025-12'], yearEnd);
    assert.deepEqual(['01', '02', '03'].map(month => snapshots['2026-' + month].safe), [3500, 2000, 500]);
    const { cash, fl, floor, cov, budget, spent, moved, cont, status, recon } = snapshots['2026-03'];
    assert.deepEqual({ cash, fl, floor, cov, budget, spent, moved, cont, status, recon },
      { cash: 3000, fl: 1500, floor: 1000, cov: true, budget: 500, spent: 300, moved: 75, cont: 130, status: 'reconstructed', recon: true });
    assert.deepEqual(requests.map(x => x.kind), ['meta-read', 'meta-write', 'meta-read']);
  }, { date: '2026-04-10T12:00:00-04:00', meta: { snapshots: { '2025-12': yearEnd } } });

  await test('an HTTP-confirmed live checkpoint is recomputed once its month completes', async ({ page, source, requests }) => {
    await setup(page);
    await page.evaluate(() => recordSnapshot());
    const feb = structuredClone(source.meta.snapshots['2026-02']);
    assert.equal(feb.status, 'partial');
    assert.equal(feb.asOf, '2026-02-10');
    assert.equal(requests.at(-1).meta.snapshots['2026-02'].contentFp, feb.contentFp);
    await page.clock.setFixedTime(new Date('2026-04-10T12:00:00-04:00'));
    await page.evaluate(() => recordSnapshot());
    const febAfter = source.meta.snapshots['2026-02'];
    assert.equal(febAfter.status, 'reconstructed');
    assert.equal(febAfter.cash, 4000);
    assert.equal(febAfter.safe, 2000);
    assert.notEqual(febAfter.contentFp, feb.contentFp);
    assert.deepEqual(requests.at(-1).meta.snapshots['2026-02'], febAfter);
    assert.deepEqual(source.meta.snapshots['2025-12'], yearEnd);
  }, { date: '2026-02-10T12:00:00-05:00', meta: { snapshots: { '2025-12': yearEnd } } });
}).catch(error => { console.error(error); process.exitCode = 1; });
