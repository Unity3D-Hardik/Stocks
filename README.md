# Stocks

Open [index.html](./index.html) in a normal browser tab. Restricted
previews or browser/network policies may block the external JSONP scripts.

## Edit the linked Google Sheet

[Open Stocks Google Sheet](https://docs.google.com/spreadsheets/d/1NyCp-q_emk937z3qlXBvwUnlrdM6XXxFhndYwzE04Do/edit)

- **Available cash:** open [PortfolioConfig](https://docs.google.com/spreadsheets/d/1NyCp-q_emk937z3qlXBvwUnlrdM6XXxFhndYwzE04Do/edit#gid=1397578469)
  and change cell **B2**, beside `CashReserve`, to your new **total** available
  cash balance (not just the amount being added).
- **Purchases/sales:** add rows in [Trades](https://docs.google.com/spreadsheets/d/1NyCp-q_emk937z3qlXBvwUnlrdM6XXxFhndYwzE04Do/edit#gid=2132746751).
  Keep the header row and existing trade history.
- After editing, click **Sync Now** in the dashboard or wait for auto-sync.

Sign in with an account that has edit access. Keep public link access set to
**Viewer**; public editing is not required for dashboard reads.

## Google Sheet feed

1. Share the Sheet as **Anyone with the link / Viewer**.
2. In **File > Settings > Calculation**, select **On change and every minute**.
3. Use a `Sheet1` tab with row-one headers:
   `Symbol`, `Price`, `ChangePct`, `High`, `Low`, `Volume`.
   The dashboard's **Sheet Sync Setup** can copy the GOOGLEFINANCE formulas.
4. Select **Google Sheet (JSONP)**, enter the Sheet URL, then test and save.
5. If importing trades, create a separate `Trades` tab with headers:
   `Date`, `Symbol`, `Action`, `Qty`, `Price`, `TotalValue`, `Notes`.
   Use date cells or `YYYY-MM-DD`, `BUY`/`SELL`, positive whole quantities,
   and numeric prices. Do not put live price formulas in historical trades.

Missing/malformed `Trades` data is reported without changing the ledger. Google
may return `Sheet1` when a requested tab does not exist; its price rows must
never be imported as purchases. Previously misread rows identifiable by a
symbol in the date field are excluded automatically and retained in
`quarantinedTrades` in **Export JSON**. Real trades and cash are preserved.

GOOGLEFINANCE can be delayed by up to 20 minutes. Faster dashboard polling or
Sheet recalculation does not guarantee newer quotes. The header reports when
data was received, not a guaranteed real-time market tick.

## Consistent data across browsers and Live Server

`file:`, `http://127.0.0.1:5500`, `http://localhost:5500`, and hosted URLs have
separate browser storage. Settings, local-only trades and manual overrides do
not transfer between them. Quotes can also differ temporarily between polls.

Fresh dashboards start with no transactions and zero cash until real data is
loaded. The old built-in reference holding is replaced only when a validated
Sheet trade represents that same holding. Its original is retained in
`supersededReferenceTrades` in **Export JSON**; other local trades are kept.

For the same cash balance everywhere, select **Shared Sheet** as the cash source
(the default) and create a `PortfolioConfig` tab:

| Key | Value |
| --- | --- |
| CashReserve | your current numeric cash balance |

Use the exact headers `Key` and `Value` and one `CashReserve` row; zero is valid.
Each sync reads this value without deducting imported trades again. Missing or
invalid configuration keeps the last known balance and reports a warning.
Edit shared cash in the Sheet, not the dashboard. Logging a new trade does not
write cash: update `CashReserve` separately after purchases/sales. Choose
**This browser only** to keep using local cash editing and deductions.

Use the same Sheet and sync mode on every origin. Merge mode preserves
browser-only trades; those trades reach other browsers only after they are
added to the Sheet. Use JSON Export/Import to move other browser-specific
settings, or select Sheet-is-Master only when the Sheet contains the full ledger.

## Optional Apps Script relay

Copy the script from **Sheet Sync Setup** to the Sheet's **Extensions > Apps
Script**, then deploy as a web app (**Execute as: Me**, access: **Anyone**).
Select **Apps Script (Yahoo Finance relay)** in the dashboard and enter its
`https://script.google.com/macros/s/.../exec` URL in the quote URL field.
The Sheet URL is optional for relay-only quotes. Choose 15s or 30s polling
using the top-bar interval selector.

Opening `/exec?symbol=RELIANCE` should return a quote with the provider's `time`,
or an explicit `error`. Yahoo availability, throttling, market hours and quote
delays still apply; this is not a guaranteed real-time NSE feed. A successful
poll can return the same quote timestamp repeatedly.

The same deployment optionally supports trade writes using the separate writer
URL field. **Anonymous writes are disabled by default** in the copied script.
Enable `ALLOW_PUBLIC_WRITES` only if public writes to that sheet are acceptable.
Re-deploy the updated script when upgrading; writes now require `action=append`
and an acknowledged saved row. If a push is unconfirmed, check the Sheet before
copying/retrying to avoid duplicates.

## Signal limitations and news

The four-pillar score is an unvalidated heuristic, not a backtested investment
strategy or an order-execution engine. Its weights/thresholds do not establish
profitability, suitability, or protection against gaps/slippage. Cash affects
sizing in this heuristic, not the underlying company's value.

Actionable candidate labels require a relay quote with a provider timestamp
no older than two minutes and independently checked daily EMAs/SL/targets
confirmed within 24 hours in **Edit Cash / SL**. Reference levels are not
recalculated automatically. Sheet/manual quotes do not establish that freshness,
so those feeds display **DATA UNVERIFIED / REVIEW ONLY**. Freshness is rechecked
every 30 seconds even when network polling is paused.

At/below the stop-loss, the engine blocks averaging down. EMA support means
within +/-0.5%, not any price below an EMA. Targets take precedence over support,
and buy candidates require an indicative R:R of at least 1.5 using unrounded
values. Targets/stop-losses and event flags remain user-defined assumptions;
the simulator does not enforce the event allocation gate or place real orders.

**News does not update in real time.** No news API is connected. Bundled/legacy
headlines have no verified provenance and are displayed as reference-only,
excluded from scoring. New manually pasted headlines are timestamped, clearly
labeled manual, and expire from scoring after 24 hours. Keyword sentiment
(including limited negation handling) is not factual verification or a reliable
interpretation of complex disclosures.

## Volume-surge dashboard alerts

Redeploy the updated copied Apps Script and select relay prices. It returns up
to 21 completed five-minute candles from Yahoo's five-day chart history.
Google Sheet daily cumulative volume is not enough for this alert rule.

The latest completed candle triggers at **at least 2x** the mean volume of the
previous 20 completed candles (excluding the tested candle). UP/DOWN describes
that candle's close versus open; volume alone is not a buy/sell trigger.
The rolling baseline can span sessions and is not time-of-day-adjusted RVOL.
Opening/closing activity and company events can produce false positives.

Alerts require fresh quotes, a same-day completed candle no more than ten
minutes old, a positive baseline, and normal NSE weekday session hours
(09:15-15:30 IST). This is not an exchange holiday calendar. Incomplete candles,
invalid data, stale feeds and insufficient history produce no alert.
Provider delays/rate limits may prevent timely alerts; no real-time guarantee
is implied. One alert per symbol/candle is retained across reloads.

Alerts appear only in the open dashboard while polling is enabled. There is
no background service, browser push, SMS or email notification. Disable them
with the **Volume-surge dashboard alerts** checkbox if needed.

## Validation

With Node.js installed, run `node --test tests\feed.test.cjs`. Tests use simulated
Google/Yahoo responses and never write to a live Sheet.

