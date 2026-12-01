const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const SOURCE = 'fixture-source';
const TARGET = 'fixture-target';
const META = 'NestWorth Meta!A2';
const LEDGER = "'Account Ledger'!";
const ENTRY = 'http://127.0.0.1:49269/app.html';

function newBook(meta = {}) {
  return { meta: { schemaVersion: 1, ...structuredClone(meta) }, rows: [] };
}

function ledgerRange(range) {
  const match = /^'Account Ledger'!([A-K])(\d+)(?::([A-K])(\d+))?$/.exec(range);
  assert.ok(match, 'Unexpected ledger range: ' + range);
  const [, col, row, endCol, endRow] = match;
  assert.ok(Number(row) >= 2);
  assert.ok(!endRow || endRow === row);
  return { index: Number(row) - 2, start: col.charCodeAt(0) - 65,
    end: (endCol || col).charCodeAt(0) - 64 };
}

async function withSheets(browser, options, inspect) {
  const app = fs.readFileSync(process.env.NW_APP || path.join(__dirname, '..', '..', 'app.html'));
  const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'America/New_York' });
  const page = await context.newPage();
  const store = { [SOURCE]: newBook(options.meta), [TARGET]: newBook() };
  const faults = { targetRead: '', targetWrite: '', sourceWrite: '' };
  const requests = [], unexpected = [], pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  try {
    if (options.date) await page.clock.setFixedTime(new Date(options.date));
    await page.addInitScript(() => {
      window.google = { accounts: {
        oauth2: { initTokenClient: () => ({ requestAccessToken() {} }) },
        id: { disableAutoSelect() {} },
      }, picker: {} };
      window.gapi = { load() {} };
    });
    await context.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const reply = (json, status = 200) => route.fulfill({ status, json });
      try {
        if (req.url() === ENTRY) return await route.fulfill({ contentType: 'text/html', body: app });
        if (url.hostname !== 'sheets.googleapis.com') return await route.fulfill({ body: '' });
        const [, id, endpoint] = /^\/v4\/spreadsheets\/([\w-]+)(.*)$/.exec(decodeURIComponent(url.pathname)) || [];
        assert.ok(Object.hasOwn(store, id), 'Unexpected workbook: ' + id);
        const book = store[id];
        if (req.method() === 'GET') {
          if (endpoint === '/values/' + META) {
            requests.push({ id, kind: 'meta-read', meta: structuredClone(book.meta) });
            return await reply({ values: [[JSON.stringify(book.meta)]] });
          }
          if (endpoint === '/values/' + LEDGER + 'A2:K' && id === TARGET) {
            requests.push({ id, kind: 'ledger-read', rows: structuredClone(book.rows) });
            if (faults.targetRead) return await reply({ error: 'fixture denies ledger read' }, 403);
            return await reply({ values: book.rows });
          }
          if (endpoint === '' && id === TARGET) {
            return await reply({ sheets: [{ properties: { title: 'Account Ledger', sheetId: 1,
              gridProperties: { columnCount: 11, rowCount: 100 } } }] });
          }
        }
        if (req.method() === 'POST' && endpoint === '/values:batchUpdate') {
          const { data } = req.postDataJSON();
          if (id === SOURCE) {
            assert.equal(data.length, 1);
            assert.equal(data[0].range, META);
            const proposed = JSON.parse(data[0].values[0][0]);
            requests.push({ id, kind: 'meta-write', meta: proposed });
            if (faults.sourceWrite === 'rejected') return await reply({ error: 'fixture denies Meta write' }, 403);
            if (faults.sourceWrite !== 'stale') book.meta = proposed;
            return await reply({ totalUpdatedCells: 1 });
          }
          requests.push({ id, kind: 'ledger-write', data });
          for (const entry of data) {
            const { index, start, end } = ledgerRange(entry.range);
            assert.equal(entry.values.length, 1);
            assert.equal(entry.values[0].length, end - start);
            if (faults.targetWrite === 'stale') continue;
            while (book.rows.length <= index) book.rows.push([]);
            entry.values[0].forEach((value, offset) => { book.rows[index][start + offset] = value; });
          }
          if (faults.targetWrite === 'lost-response') return await route.abort('connectionreset');
          return await reply({ totalUpdatedCells: data.flatMap(entry => entry.values[0]).length });
        }
        if (req.method() === 'POST' && endpoint === '/values:batchClear' && id === TARGET) {
          const { ranges } = req.postDataJSON();
          requests.push({ id, kind: 'ledger-clear', ranges });
          for (const range of ranges) {
            const { index, start, end } = ledgerRange(range);
            assert.equal(start, 0);
            assert.equal(end, 11);
            book.rows[index] = [];
          }
          while (book.rows.length && book.rows.at(-1).length === 0) book.rows.pop();
          return await reply({ clearedRanges: ranges });
        }
        throw Error(req.method() + ' ' + id + endpoint);
      } catch (error) {
        unexpected.push(error.message);
        return reply({ error: 'unexpected fixture request' }, 400);
      }
    });
    await page.goto(ENTRY, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof writeMeta === 'function', null, { timeout: 8000 });
    await page.evaluate(({ id, meta }) => {
      sheetId = id;
      accessToken = 'fixture-token';
      budgetName = 'Fixture Household';
      state.meta = normMeta(meta);
      _metaBase = JSON.parse(JSON.stringify(state.meta));
    }, { id: SOURCE, meta: store[SOURCE].meta });
    const value = await inspect({ page, source: store[SOURCE], target: store[TARGET], faults, requests });
    return value;
  } finally {
    await context.close();
    assert.deepEqual(unexpected, []);
    assert.deepEqual(pageErrors, []);
  }
}

async function runSuite(build) {
  const browser = await chromium.launch({ executablePath: process.env.NW_CHROMIUM || undefined });
  let passed = 0, failed = 0;
  const test = async (name, inspect, options = {}) => {
    try {
      await withSheets(browser, options, inspect);
      passed++;
      console.log('PASS ' + name);
    } catch (error) {
      failed++;
      console.error('FAIL ' + name + '\n' + error.message);
    }
  };
  try { await build(test); } finally { await browser.close(); }
  console.log(passed + ' passed, ' + failed + ' failed.');
  if (failed) process.exitCode = 1;
}

module.exports = { runSuite, SOURCE, TARGET };
