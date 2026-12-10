const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html.html'), 'utf8');
const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];
const priceTable = price => ({
  cols: ['Symbol', 'Price', 'ChangePct', 'High', 'Low', 'Volume'].map(label => ({ label })),
  rows: [{ c: ['RELIANCE', price, -2, 1323, 1277, 1000].map(v => ({ v })) }]
});
const tradesTable = (rows = []) => ({
  cols: ['Date', 'Symbol', 'Action', 'Qty', 'Price', 'TotalValue', 'Notes'].map(label => ({ label })),
  rows: rows.map(row => ({ c: row.map(v => ({ v })) }))
});

function dashboard({ seed = true } = {}) {
  const elements = new Map();
  const storage = new Map();
  const context = vm.createContext({
    console: { warn() {}, error() {}, log() {} },
    URL, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value)
    },
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { style: {}, value: '', textContent: '' });
        return elements.get(id);
      }
    }
  });
  vm.runInContext(script, context);
  vm.runInContext(`
    state = createDefaultState();
    state.sheetConfig.cashSource = 'local';
    if (${seed}) state.trades = [{
      id:'tr_init_rel_1', date:'2026-12-09', symbol:'RELIANCE', action:'BUY',
      qty:10, price:100, notes:'Existing position (213 + 155 averaged)', source:'local'
    }];
    renderAll = () => {};
    showToast = (message, isError) => { globalThis.lastToast = {message, isError}; };
  `, context);
  return {
    context,
    run: code => vm.runInContext(code, context),
    element: id => context.document.getElementById(id)
  };
}

test('changing price rows returned for missing Trades never increase investment', async () => {
  const app = dashboard();
  let price = 1283;
  app.context.fetchGvizSheet = async () => priceTable(price++);
  const before = app.run('computeHoldingsFromLedger().totalInvested');
  for (let i = 0; i < 3; i++) {
    assert.equal(await app.run('syncFromGoogleSheet()'), true);
    assert.equal(app.run('computeHoldingsFromLedger().totalInvested'), before);
    assert.equal(app.run('state.trades.length'), 1);
  }
  assert.match(app.element('syncStatusText').textContent, /Trades not synced/);
});

test('malformed historical price imports are quarantined persistently without losing real trades', () => {
  const app = dashboard();
  app.run(`
    state.trades.push({
      id:'sh_RELIANCE_RELIANCE_-3.16_1323_1283', source:'sheet',
      date:'RELIANCE', symbol:'RELIANCE', action:'BUY', qty:1323, price:1283
    });
    state.trades.push({
      id:'sh_real', source:'sheet', date:'2026-12-10', symbol:'RELIANCE',
      action:'BUY', qty:2, price:1283
    });
    saveState();
    state = loadState();
  `);
  assert.equal(app.run('state.trades.length'), 2);
  assert.equal(app.run('state.quarantinedTrades.length'), 1);
  assert.equal(app.run('computeHoldingsFromLedger().totalInvested'), 10 * 100 + 2 * 1283);
  app.run('saveState(); state = loadState();');
  assert.equal(app.run('state.quarantinedTrades.length'), 1);
  assert.equal(app.run('state.trades.length'), 2);
});

test('valid Trades merge once; an invalid action or date never creates a purchase', async () => {
  const app = dashboard();
  let rows = [['2026-12-10', 'RELIANCE', 'BUY', 2, 1283, 2566, '']];
  app.context.fetchGvizSheet = async (_, tab) => tab === 'Sheet1' ? priceTable(1283) : tradesTable(rows);
  await app.run('syncFromGoogleSheet()');
  await app.run('syncFromGoogleSheet()');
  assert.equal(app.run('state.trades.length'), 2);
  for (const row of [
    ['2026-12-10', 'RELIANCE', 'BROKEN', 3, 1283],
    ['RELIANCE', 'RELIANCE', 'BUY', 3, 1283],
    ['2026-12-10', 'RELIANCE', 'BUY', 1.5, 1283]
  ]) {
    rows = [row];
    await app.run('syncFromGoogleSheet()');
    assert.equal(app.run('state.trades.length'), 2);
    assert.match(app.element('syncStatusText').textContent, /Trades not synced/);
  }
});

test('empty master Trades remains empty after reload', async () => {
  const app = dashboard();
  app.run("state.sheetConfig.syncMode = 'mirror';");
  app.context.fetchGvizSheet = async (_, tab) => tab === 'Sheet1' ? priceTable(1283) : tradesTable();
  await app.run('syncFromGoogleSheet()');
  app.run('state = loadState();');
  assert.equal(app.run('state.trades.length'), 0);
});

test('a fresh browser imports only real Sheet trades, without a starter holding', async () => {
  const app = dashboard({ seed: false });
  app.context.fetchGvizSheet = async (_, tab) => tab === 'Sheet1'
    ? priceTable(1283)
    : tradesTable([
      ['2026-12-10', 'RELIANCE', 'BUY', 10, 100],
      ['2026-12-10', 'RELIANCE', 'BUY', 5, 120]
    ]);
  await app.run('syncFromGoogleSheet()');
  app.run('state = loadState();');
  await app.run('syncFromGoogleSheet()');
  assert.equal(app.run('computeHoldingsFromLedger().bySymbol.RELIANCE.qty'), 15);
  assert.equal(app.run('computeHoldingsFromLedger().totalInvested'), 1600);
});

test('legacy starter duplicated by Sheet opening balance is replaced without removing real local trades', async () => {
  const app = dashboard();
  app.run(`state.trades.push({
    id:'tr_real', date:'2026-12-09', symbol:'RELIANCE', action:'BUY',
    qty:10, price:100, notes:'Real local purchase', source:'local'
  });`);
  app.context.fetchGvizSheet = async (_, tab) => tab === 'Sheet1'
    ? priceTable(1283) : tradesTable([['2026-12-10', 'RELIANCE', 'BUY', 10, 100]]);
  await app.run('syncFromGoogleSheet()');
  await app.run('syncFromGoogleSheet()');
  assert.equal(app.run('computeHoldingsFromLedger().bySymbol.RELIANCE.qty'), 20);
  assert.equal(app.run('state.trades.some(t => t.id === "tr_real")'), true);
  assert.equal(app.run('state.supersededReferenceTrades.length'), 1);
  app.run('state = loadState();');
  assert.equal(app.run('state.trades.length'), 2);
});

test('shared cash is read identically by separate browser states and does not change when trades merge', async () => {
  for (const seed of [true, false]) {
    const app = dashboard({ seed });
    app.run("state.sheetConfig.cashSource = 'sheet'; state.cashReserve = 999;");
    app.context.fetchGvizSheet = async (_, tab) => tab === 'Sheet1' ? priceTable(1283)
      : tab === 'Trades' ? tradesTable([['2026-12-10', 'RELIANCE', 'BUY', 10, 100]])
      : { cols: [{ label: 'Key' }, { label: 'Value' }],
          rows: [{ c: [{ v: 'CashReserve' }, { v: 12345 }] }] };
    await app.run('syncFromGoogleSheet()');
    app.run('state = loadState();');
    await app.run('syncFromGoogleSheet()');
    assert.equal(app.run('state.cashReserve'), 12345);
    assert.equal(app.run('computeHoldingsFromLedger().bySymbol.RELIANCE.qty'), 10);
  }
});

test('invalid shared cash keeps the last balance and reports an error; zero is valid', async () => {
  const app = dashboard();
  app.run("state.sheetConfig.cashSource = 'sheet'; state.cashReserve = 500;");
  let value = '';
  app.context.fetchGvizSheet = async (_, tab) => tab === 'Sheet1' ? priceTable(1283)
    : tab === 'Trades' ? tradesTable()
    : { cols: [{ label: 'Key' }, { label: 'Value' }],
        rows: [{ c: [{ v: 'CashReserve' }, { v: value }] }] };
  for (value of ['', ' ', -1, 'not a balance']) {
    await app.run('syncFromGoogleSheet()');
    assert.equal(app.run('state.cashReserve'), 500);
    assert.match(app.element('syncStatusText').textContent, /Cash not synced/);
  }
  value = 0;
  await app.run('syncFromGoogleSheet()');
  assert.equal(app.run('state.cashReserve'), 0);
  assert.doesNotMatch(app.element('syncStatusText').textContent, /Cash not synced/);
});

test('new trades change local cash only when shared cash is not selected', () => {
  const app = dashboard();
  app.run(`
    state.cashReserve = 1000;
    state.sheetConfig.cashSource = 'sheet';
    commitTrade({id:'buy1',date:'2026-12-10',symbol:'RELIANCE',action:'BUY',qty:1,price:100}, true);
  `);
  assert.equal(app.run('state.cashReserve'), 1000);
  app.run(`
    state.sheetConfig.cashSource = 'local';
    commitTrade({id:'buy2',date:'2026-12-10',symbol:'RELIANCE',action:'BUY',qty:1,price:100}, true);
  `);
  assert.equal(app.run('state.cashReserve'), 900);
});

test('empty quotes and network failures cannot pass connection tests using cached prices', async () => {
  const app = dashboard();
  app.element('sheetUrlInput').value = app.run('state.sheetConfig.sheetId');
  app.element('priceFeedSelect').value = 'sheet';
  app.element('sheetSyncModeSelect').value = 'merge';
  app.run("state.stocks.RELIANCE.quoteSource = 'GOOGLE SHEET LIVE';");
  app.context.fetchGvizSheet = async () => ({ ...priceTable(1283), rows: [] });
  await app.run('testAndSaveSheetReader()');
  assert.match(app.element('sheetReadStatus').textContent, /OFFLINE.*No valid quotes/);
  app.context.fetchGvizSheet = async () => { throw new Error('Permission denied'); };
  assert.equal(await app.run('syncFromGoogleSheet()'), false);
  assert.match(app.element('syncStatusText').textContent, /Permission denied/);
});

test('relay can run without a Sheet and retains provider quote time', async () => {
  const app = dashboard();
  app.run(`
    state.sheetConfig.sheetId = '';
    state.sheetConfig.priceFeed = 'appsScript';
    state.sheetConfig.quoteAppUrl = 'https://script.google.com/macros/s/test/exec';
  `);
  app.context.requestJsonp = async () => ({
    symbol: 'RELIANCE', price: 1283, prevClose: 1300,
    time: '2026-12-09T10:00:00.000Z'
  });
  assert.equal(await app.run('syncFromGoogleSheet()'), true);
  assert.equal(app.run('state.stocks.RELIANCE.quoteTime'), '2026-12-09T10:00:00.000Z');
  assert.match(app.element('syncStatusText').textContent, /Oldest quote/);
  app.context.requestJsonp = async () => ({ symbol: 'TCS', price: 1283, time: 'invalid' });
  assert.equal(await app.run('syncFromGoogleSheet()'), false);
});

test('trade push reports success only for an acknowledged row', async () => {
  const app = dashboard();
  app.run("state.sheetConfig.webAppUrl = 'https://script.google.com/macros/s/test/exec';");
  app.context.requestJsonp = async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('action'), 'append');
    assert.equal(params.get('tradeAction'), 'BUY');
    return { ok: true, row: 2 };
  };
  await app.run('pushTradeToAppsScript(state.trades[0])');
  assert.match(app.context.lastToast.message, /acknowledged/);
  app.context.requestJsonp = async () => ({});
  await app.run('pushTradeToAppsScript(state.trades[0])');
  assert.equal(app.context.lastToast.isError, true);
  assert.match(app.context.lastToast.message, /unconfirmed/);
});

test('disconnecting while a request is pending cannot reconnect or import trades', async () => {
  const app = dashboard();
  let resolveRequest;
  app.context.fetchGvizSheet = () => new Promise(resolve => { resolveRequest = resolve; });
  const pending = app.run('syncFromGoogleSheet()');
  app.run('disconnectGoogleSheet()');
  resolveRequest(priceTable(1500));
  assert.equal(await pending, false);
  assert.equal(app.run('state.stocks.RELIANCE.price'), 1297.2);
  assert.match(app.element('syncStatusText').textContent, /disconnected/);
});

test('copied Apps Script returns provider time and explicitly rejects upstream failures', () => {
  const code = html.match(/<pre id="appsScriptCode"[^>]*>([\s\S]*?)<\/pre>/)[1]
    .replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>');
  let status = 200;
  const relay = vm.createContext({
    UrlFetchApp: { fetch: () => ({
      getResponseCode: () => status,
      getContentText: () => JSON.stringify({ chart: { result: [{ meta: {
        regularMarketPrice: 1283, regularMarketTime: 1796800000
      } }] } })
    }) },
    ContentService: {
      MimeType: { JSON: 'json', JAVASCRIPT: 'javascript' },
      createTextOutput: text => ({ text, setMimeType() { return this; } })
    }
  });
  vm.runInContext(code, relay);
  const quote = JSON.parse(vm.runInContext('doGet({parameter:{symbol:"RELIANCE"}}).text', relay));
  assert.equal(quote.time, new Date(1796800000 * 1000).toISOString());
  status = 429;
  const failed = JSON.parse(vm.runInContext('doGet({parameter:{}}).text', relay));
  assert.equal(failed.ok, false);
  assert.match(failed.error, /429/);
  assert.equal(vm.runInContext('doGet({parameter:{callback:"alert(1)"}}).text', relay), 'Invalid callback');
  const write = JSON.parse(vm.runInContext('doGet({parameter:{action:"append"}}).text', relay));
  assert.match(write.error, /disabled/);
});
