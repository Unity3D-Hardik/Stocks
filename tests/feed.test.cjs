const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];
const appsScriptCode = html.match(/<pre id="appsScriptCode"[^>]*>([\s\S]*?)<\/pre>/)[1]
  .replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>');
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

function signalDashboard() {
  const app = dashboard();
  app.run(`
    state.cashReserve = 100000;
    Object.assign(state.stocks.RELIANCE, {
      price:100, stopLoss:90, target1:120, target2:130,
      ema20:101, ema50:100, ema100:100, ema200:99,
      quoteTime:new Date().toISOString(), quoteSource:'YAHOO / APPS SCRIPT',
      technicalVerifiedAt:new Date().toISOString()
    });
  `);
  return app;
}

test('buy candidates require fresh quotes and independently confirmed technicals', () => {
  const app = signalDashboard();
  assert.match(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /BUY/);
  app.run('state.stocks.RELIANCE.quoteTime = new Date(Date.now() - 121000).toISOString();');
  assert.match(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /UNVERIFIED/);
  app.run(`state.stocks.RELIANCE.quoteTime = new Date().toISOString();
    state.stocks.RELIANCE.technicalVerifiedAt = null;`);
  assert.match(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /UNVERIFIED/);
  app.run(`state.stocks.RELIANCE.technicalVerifiedAt = new Date().toISOString();
    state.stocks.RELIANCE.quoteSource = 'GOOGLE SHEET (DELAYED)';`);
  assert.match(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /UNVERIFIED/);
});

test('at the stop-loss or far below an EMA, the engine cannot call it a support buy', () => {
  const app = signalDashboard();
  app.run('state.stocks.RELIANCE.price = 90;');
  assert.match(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /STOP-LOSS/);
  assert.doesNotMatch(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /BUY/);
  app.run(`state.stocks.RELIANCE.price = 80; state.stocks.RELIANCE.stopLoss = 70;`);
  assert.ok(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).pillars[0].score") < 0);
  assert.doesNotMatch(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /BUY/);
});

test('targets override overlapping support bands, and rounded-up R:R cannot qualify a buy', () => {
  const app = signalDashboard();
  app.run('state.stocks.RELIANCE.target1 = 100;');
  assert.ok(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).pillars[0].score") < 0);
  app.run('state.stocks.RELIANCE.target1 = 114.99;');
  assert.doesNotMatch(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).label"), /BUY/);
});

test('holding target exits remain available when all required inputs are current', () => {
  const app = signalDashboard();
  app.run('state.stocks.RELIANCE.price = 130;');
  assert.match(app.run("evaluateSignal('RELIANCE', {bySymbol:{RELIANCE:{qty:10,netBreakeven:110}}}).label"), /SELL/);
  app.run('state.stocks.RELIANCE.price = 120;');
  assert.match(app.run("evaluateSignal('RELIANCE', {bySymbol:{RELIANCE:{qty:10,netBreakeven:110}}}).label"), /TRIM/);
});

test('sample news and expired manual news are not current sentiment; negated keywords are neutral', () => {
  const app = signalDashboard();
  assert.equal(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).rawNewsSum"), 0);
  app.run(`state.news.push({
    symbol:'RELIANCE',source:'manual',score:30,createdAt:new Date().toISOString()
  });`);
  assert.equal(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).rawNewsSum"), 30);
  app.run('state.news[state.news.length - 1].createdAt = new Date(Date.now() - DAY_MS).toISOString();');
  assert.equal(app.run("evaluateSignal('RELIANCE', {bySymbol:{}}).rawNewsSum"), 0);
  assert.equal(app.run("scoreHeadlineNLP('No downgrade for the company').score"), 0);
  assert.equal(app.run("scoreHeadlineNLP('Analyst is not bullish').score"), 0);
});

const volumeNow = Date.parse('2026-12-10T09:01:00Z');
function volumeStock(latestVolume = 2000, now = volumeNow) {
  const end = Math.floor(now / 300000) * 300000;
  return {
    price: 100, quoteTime: new Date(now).toISOString(), quoteSource: 'YAHOO / APPS SCRIPT',
    volumeBars: Array.from({ length: 21 }, (_, i) => ({
      time: new Date(end - (21 - i) * 300000).toISOString(),
      open: 100, close: 101, volume: i === 20 ? latestVolume : 1000
    }))
  };
}

test('volume surge threshold uses exactly the prior 20 candles, excluding the current candle', () => {
  const app = dashboard();
  app.context.stock = volumeStock(1999);
  assert.equal(app.run(`evaluateVolumeSurge(stock, ${volumeNow}).surge`), false);
  app.context.stock = volumeStock(2000);
  assert.equal(app.run(`evaluateVolumeSurge(stock, ${volumeNow}).ratio`), 2);
  assert.equal(app.run(`evaluateVolumeSurge(stock, ${volumeNow}).surge`), true);
  app.context.stock.volumeBars.push({
    time: new Date(volumeNow - 60000).toISOString(), open: 100, close: 99, volume: 999999
  });
  assert.equal(app.run(`evaluateVolumeSurge(stock, ${volumeNow}).ratio`), 2);
});

test('volume alerts never use stale quotes/candles, daily totals, zero baselines, or off-session data', () => {
  const app = dashboard();
  for (const kind of ['staleQuote', 'staleBars', 'dailyOnly', 'zeroBaseline']) {
    const stock = volumeStock();
    if (kind === 'staleQuote') stock.quoteTime = new Date(volumeNow - 121000).toISOString();
    if (kind === 'staleBars') stock.volumeBars = volumeStock(2000, volumeNow - 15 * 60000).volumeBars;
    if (kind === 'dailyOnly') { stock.volume = 9999999; delete stock.volumeBars; }
    if (kind === 'zeroBaseline') stock.volumeBars.forEach((bar, i) => { if (i < 20) bar.volume = 0; });
    app.context.stock = stock;
    assert.equal(app.run(`evaluateVolumeSurge(stock, ${volumeNow}).ready`), false, kind);
  }
  const offSession = Date.parse('2026-12-10T11:00:00Z');
  app.context.stock = volumeStock(2000, offSession);
  assert.equal(app.run(`evaluateVolumeSurge(stock, ${offSession}).ready`), false);
});

test('one volume alert per symbol/candle persists through reload without changing the portfolio', () => {
  const app = dashboard();
  app.context.stock = volumeStock();
  app.run('state.stocks.RELIANCE = {...state.stocks.RELIANCE,...stock};');
  const before = app.run('computeHoldingsFromLedger().totalInvested');
  assert.equal(app.run(`processVolumeAlert('RELIANCE', ${volumeNow}).ratio`), 2);
  assert.equal(app.run(`processVolumeAlert('RELIANCE', ${volumeNow})`), null);
  app.run('saveState(); state = loadState();');
  assert.equal(app.run(`processVolumeAlert('RELIANCE', ${volumeNow})`), null);
  assert.equal(app.run('state.volumeAlerts.history.length'), 1);
  assert.equal(app.run('computeHoldingsFromLedger().totalInvested'), before);
  app.context.stock = volumeStock(2000, volumeNow + 300000);
  app.run('state.stocks.RELIANCE = {...state.stocks.RELIANCE,...stock};');
  assert.equal(app.run(`processVolumeAlert('RELIANCE', ${volumeNow + 300000}).ratio`), 2);
  app.context.stock = volumeStock(2000);
  app.context.stock.quoteTime = new Date(volumeNow + 300000).toISOString();
  app.run('state.stocks.RELIANCE = {...state.stocks.RELIANCE,...stock};');
  assert.equal(app.run(`processVolumeAlert('RELIANCE', ${volumeNow + 300000})`), null);
  assert.equal(app.run('state.volumeAlerts.history.length'), 2);
});

test('copied relay returns exactly 21 completed five-minute candles, excluding the forming candle', () => {
  const start = Math.floor(Date.now() / 300000) * 300;
  const timestamps = Array.from({ length: 23 }, (_, i) => start - (22 - i) * 300);
  const relay = vm.createContext({
    UrlFetchApp: { fetch: url => {
      assert.match(url, /interval=5m&range=5d/);
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ chart: { result: [{
          meta: { regularMarketPrice: 100, regularMarketTime: start },
          timestamp: timestamps,
          indicators: { quote: [{
            open: timestamps.map(() => 100), close: timestamps.map(() => 101),
            volume: timestamps.map(() => 1000)
          }] }
        }] } })
      };
    } }
  });
  vm.runInContext(appsScriptCode, relay);
  const bars = vm.runInContext("getQuote('RELIANCE').volumeBars", relay);
  assert.equal(bars.length, 21);
  assert.equal(bars[20].time, new Date((start - 300) * 1000).toISOString());
  assert.equal(bars[0].time, new Date((start - 21 * 300) * 1000).toISOString());
});

test('copied Apps Script returns provider time and explicitly rejects upstream failures', () => {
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
  vm.runInContext(appsScriptCode, relay);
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
