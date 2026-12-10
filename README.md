# Stocks

Open [index.html.html](./index.html.html) in a normal browser tab. Restricted
previews or browser/network policies may block the external JSONP scripts.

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

## Validation

With Node.js installed, run `node --test tests\feed.test.cjs`. Tests use simulated
Google/Yahoo responses and never write to a live Sheet.

