# Bespoke Tailoring registers — notes for Claude

Read this first. This repo holds the shop's two register apps and publishes their downloads.
**It is public**: never commit keys, passwords, customer data or anything from a real register's data file.

## The two apps

- **Bespoke Register** (`pos/`): the shop's Windows computer. Electron. Tabs: Register (item tags,
  scanning, Custom filter with the made-to-measure price list, markup and set-price cards), Customers,
  Returns, Stock (sizes/colors, barcodes, labels), Sales, Staff (time clock, schedule, timesheets, sales
  by employee, shift notes, cash drawer, employees), Settings.
- **The Alterations app** (`tablet/`): what the owner calls the 10.5" Android tablet register.
  Capacitor. Tabs: Register, Tags (open alteration tags by due date), Customers. Alteration tags follow
  the shop's paper tag (coat, vest, trousers, dress, patches...) with prices, rush fees and due dates.

Each app's whole interface and logic is one file: `pos/app/index.html` and `tablet/www/index.html`
(the POS file embeds its logo as base64, so it's large; edit it with targeted replacements, not by
reading it whole). `pos/main.js` + `pos/preload.js` are the Windows shell (saving, printing, email,
backups, updates).

`shared/` holds code both apps use. The build copies it into each app (those copies are gitignored):
- `customer-sync.js`: customers and customer spending, via the website's `/api/customer-sync`
- `tag-sync.js`: alteration tags, via `/api/tag-sync`
- `card-pay.js`: the card reader (PAX A920 Pro on Merchant360, Electronic Payments), via `/api/card-pay`
- `gift-cert.js`: gift certificate balances, via `/api/gift-cert`
- `hub-sync.js`: the hub (from 1.23): `createHubSync` sends every other record to `/api/hub-sync`
  (fingerprints what was sent; records gone from the register are sent as deleted), and
  `createStockSync` sends stock changes for website listings to `/api/stock-sync`

## Publishing a new version

1. Make the change on `main`.
2. Raise the number in `VERSION` (it must go up every time; minor for features, patch for fixes).
3. Push. The **Build and release** workflow builds the Windows installer and the signed APK and
   publishes them as one GitHub release (`v1.2.3`).

The shop computer checks for updates when it opens and every 4 hours, downloads in the background and
asks before restarting. The tablet shows a notice with a download link; the owner taps Install.
Pushing to the `test-build` branch builds both apps without publishing anything.
The tablet is signed with `ANDROID_KEYSTORE_B64` / `ANDROID_KEYSTORE_PASSWORD` (repo secrets); every
version must use that same key or Android won't install it over the old one.

Check the run with `gh run list` / `gh run watch` and the release with
`gh api repos/bespoketailoringerie/bespoke-tailoring-apps/releases/latest`.

## Bespoke Post Studio (`studio/`)

The shop's design app for social media posts and printed flyers (Letter, half-sheet), Windows only
for now (Mac planned). Electron; the whole editor is `studio/app/index.html` (logo embedded as base64,
so edit with targeted replacements). It started as a claude.ai artifact; this copy loads its fonts and
jsPDF locally (`scripts/copy-studio-assets.js` copies them in at build time; both are gitignored).
`studio/main.js` + `studio/preload.js` give the page `window.studio` (`saveFile` through a Save dialog,
`version`). Photos are kept in the app's IndexedDB (`bespoke-studio`, srcs `idb:<id>`), designs in
localStorage (`bespoke-designs-v1`), all under `%APPDATA%\Bespoke Post Studio`. No Claude caption
writing in the desktop app (that needs the artifact).
The Titania display font (Regular, Outline, Shadow; the shop's title font) is embedded in the page as
base64 WOFF `@font-face` rules, since it isn't on npm.

- **Releases are separate from the registers:** raise `studio/VERSION` on `main`; the **Post Studio
  build and release** workflow publishes tag `studio-vX.Y.Z` with `make_latest: false`. Never mark a
  Post Studio release as latest: the POS updater, the tablet notice and the website's Downloads tab
  read `releases/latest` for the registers.
- The app checks the releases list for a newer `studio-v` tag when it opens and every 6 hours, and
  offers to open the installer download. It doesn't update itself.
- The website's Staff Area > Downloads shows the newest `studio-v` release alongside the registers.

## Where data lives

- Shop computer: `%APPDATA%\Bespoke Register\register-data.json` (written safely via a temp file, with
  a `.bak`), plus a daily backup copy kept 60 days (folder chosen in Settings). Reinstalling keeps it.
- Tablet: the app's localStorage (`bespoke-tablet-v1`).
- Money is always whole cents.

## Syncing with the website

The website (`bespoketailoringerie/bespoke-tailoring-erie`, see its CLAUDE.md) is the hub. Each
register has its own key (Netlify `POS_APP_KEY` / `TABLET_APP_KEY`), entered once on the device through
the **Customer list** status button at the top of the screen (both apps work the same way). Downloads never contain a key.

- Everything is kept locally and sent through an outbox, so a register works offline and catches up.
- Customers sync first (a new customer needs its website id before its tags or sales can go up).
- Tags are written on the tablet only (tag numbers come from the tablet's `nextTag`). The shop computer
  shows each customer's tags on its Customers tab and doesn't change them.
- Tags also carry the tablet's Finished mark (`finished`, when the work was done) and Paid-ahead mark
  (`paid`), separate from `status`; the shop computer shows them. 1.18 resends marked tags once (`marksSent`).
- A clash on a tag: a paid tag stays paid, otherwise the newer edit wins; the website decides and both
  registers take its copy. An unsent local edit is never overwritten by a pull.
- If the website doesn't have an endpoint yet (404), the apps treat it as "not set up" and keep data.
- Changing what a register sends must stay compatible with the website's endpoints (deploy the
  website change first, or together).

## The hub (1.23, `hub` branch until the weekend of Dec 26, 2026)

- The website keeps a copy of everything: the POS sends sales and returns (ids `pos-<id>`), punches,
  shifts, notes, drawer counts, staff, items and its settings (`settings:pos`, without `syncKey` /
  `smtpPass`; the price list as `settings:pos-pricelist`); the tablet sends its sales (`tab-<id>`) and
  settings (`settings:tablet`). State: POS `S.hubSync`, tablet `hubState` (`{ sent }`). Runs after the
  customer and tag syncs (every 2 minutes on the POS, every minute on the tablet, and Sync now).
  Push only for now; a second register (the store next door) would also pull.
- One stock count for POS items with a `webId` (brought in from the website Shop): every `logStock`
  on a linked size queues a move (`S.stockSync.moves`), sent within a few seconds; the website's count
  (avail) is taken on startup, every 15 minutes and from each send's reply, except for sizes with a
  move still waiting. The POS is where stock is counted (the owner's choice): linking a size the first
  time sends the register's count to the website (`set`).
- The POS is the store next door's register (it's at the owner's apartment for testing until then);
  the tablet is the tailoring shop's. Settings > **Start fresh** (manager PIN, backup first) clears
  test sales, returns, punches, shifts, notes, drawer counts, stock history, day exports and stock
  links, voids test sales on customers, and keeps items/counts, staff, settings and the price list; the
  hub gets the cleared records as deleted at the next sync.
- **Restoring a device from the website (1.24):** the Customer list window has "Restore this
  register/tablet from the website" (`hub-restore`): fetches `hub-sync?terminal=…&live=1` and replaces
  the device's records and settings (POS keeps its key, email password, printer, drawer and folders;
  backup first; receipt numbers never go backwards; stock history starts over). A fresh install that
  has never sent anything first asks the website (`hubFirstCheck`): if a copy of that register is
  there, sending is held (`hold`) until staff choose Restore or "Start as a new register/tablet"
  (`hub-new`), so an empty device can't overwrite the copy's settings.

## Card reader

- The reader is a PAX A920 Pro on Merchant360. The Merchant360 key lives only on the website (Netlify
  `M360_SECRET_KEY`); the registers ask `/api/card-pay` with their own register key. Never put a
  Merchant360 key in this repo or the apps.
- In the payment screen, Card shows **Send $x to the card reader** when the website says the reader is
  set up (`GET /api/card-pay` → ready). Otherwise (not set up, offline, older website) it shows the old
  "key it into the terminal" steps, and staff can always switch to them.
- A reader payment is kept on the sale as `payments[].reader` `{ id, last4, auth, brand, test? }`.
  Voiding the receipt voids that charge (or refunds it once the day has closed); the POS Returns tab
  refunds it to the card. "Undo" on a reader payment is "Void card charge".
- A sale still waiting when the app closes is kept in localStorage `bespoke-card-pending`; on the next
  start the app checks it and offers to void a charge that went through.
- Merchant360's live card-present processing is waiting on their certification; until then a live key
  answers 503 and the apps explain it and fall back to keying it in.

- One tap (1.25, tablet): when the reader is ready, the sale panel has "Card · send $x" (`charge-card`), which
  opens the payment window and sends the whole total. "Other payment" is the old window (split, cash...).
- Timing (1.25, tablet): each send's times go in localStorage `bespoke-reader-times` (last 40), shown in
  Settings > Card reader. The website answers `timing: { m360, total, first? }` on `start` and logs it.
- Direct over the shop's Wi-Fi (Merchant360 "Local network", beta): looked into on Dec 24, 2026, not built.
  Needs POS Listener or Payment service mode, switched on by Electronic Payments, a native Android plugin
  (pinned certificate, pairing code), and same-reference fallback to the website. Decide from the timings.

## Card sales typed on the terminal (1.25, tablet)

- Register > "+ Card sale typed on the terminal" records a card payment already approved on the
  terminal: a normal sale with `typed: true` and `needsTag: true`. It shows in the sales list with
  "Match to tag" (from any day, until matched or marked "It isn't for a tag").
- Matching (`applyMatch`) puts the tags' lines and customer on the sale; its total, payment, date and
  receipt number never change. Tags close, or stay open marked Paid. Paid less = a discount, or the
  balance is rung up next; paid more = an "Extra paid on the terminal" line. `sale.match` keeps what's
  needed for `undoMatch`. The customer's spending is only sent once matched.
- They also come in by themselves: `pullTerminal` asks the website (`/api/card-pay?recent=`, website `next`)
  every 2 minutes for sales run on the reader itself, from `settings.termSince` (when this was first on).
  Each becomes the same kind of sale with `auto: true`; the payment's id is kept as `payments[].term`.
  A sale already rung up as Card keyed into the terminal (same amount, within an hour; typed ones the same
  day) takes the payment instead, and `takeTerminal` does the reverse. Voided on the terminal: an unmatched
  sale is voided too, a matched one shows a note. Not tried against the live account yet.

## Waiting changes

- The `next` branch holds everything built since 1.24.0 but not released (it includes `hub2`). The
  owner says when to publish. Check it, and VERSION on it, before publishing anything from `main`.

## Cash drawer

- The shop's drawer is a Volcora on a USB trigger box (RJ11 drawer cable into the box, box into the
  PC by USB), separate from the receipt printer. The box is a Prolific PL2303 USB-to-serial port; it
  needs Volcora's "Driver for USB Cash Drawer" (PL23XX Prolific installer) and then shows in Device
  Manager as "Prolific USB-to-Serial Comm Port (COMx)".
- `main.js` opens it through Windows PowerShell (`System.IO.Ports.SerialPort`, 9600 8N1, DTR/RTS on,
  writes a few 0x55 bytes): `drawer:ports` lists COM ports with their Windows names, `drawer:open`
  pops the drawer. No native modules.
- Settings > Cash drawer: pick the port (a single Prolific port is chosen automatically), Open drawer
  to test, and "open automatically" (default on): when Take cash / Take check is pressed in the
  payment window, and when a cash refund is recorded. Staff >
  Cash drawer has an Open drawer button for counting. Settings keys `drawerPort`, `drawerAuto`.

## Receipt printer

- The shop's receipt printer is an SPRT 80 mm thermal printer (Windows shows "SPRT SP-EP"), driver
  `SP-DRV2157Win.exe` ("80mm Series Printer", POS88EN.inf). Windows first saw it as a plain USB device,
  with no USB001 port; it was fixed by switching its Device Manager driver to "USB Printing Support".
  Printing preferences: paper 72 x 297 mm, Cutting "(Doc) Full Cut".
- Settings > Shop & receipts > "Print receipts on" (`receiptPrinter`): receipts print straight to that
  printer (`webContents.print` silent with `deviceName`); empty = the Windows print window. If the
  printer is missing or the silent print fails, `main.js` falls back to the print window. Test print
  button. Labels and the schedule still use the print window.

## Equipment check

- Settings > Equipment (first panel) shows receipt printer, cash drawer, barcode scanner, card reader
  and website, each OK / Check / Problem / Off, with Test print / Open drawer buttons and Check again.
  It also runs ~2.5 s after the register opens (setting `equipCheck`, default on): all fine → a toast;
  a problem → the "Equipment check" window.
- Printer: `equipment:printers` in `main.js` asks Windows (Win32_Printer: WorkOffline, PrinterStatus,
  DetectedErrorState) about the printer chosen in `receiptPrinter`. Drawer: its COM port is present.
  Scanner: can't be detected until it scans; a fast keyboard-wedge scan sets `UI.lastScan`, and a scan
  on Settings or in the check window only tests (no lookup). Card reader: `card.check()` through the
  website, which can't yet tell whether the reader itself is on (that would need the website to ask
  Merchant360 GET /terminal/devices). Website: the customer-list sync status.

## Receipts

- Logo at the top (`receiptLogo`, default on): `RECEIPT_LOGO` is a pure black-and-white, see-through
  PNG sized for 80 mm thermal paper (384 dots wide); `BRAND_LOGO` (the header's color logo) is used for
  letter paper; emailed receipts link `<websiteUrl>/images/logo-small.png` (mail apps block embedded
  images).

## End of day

- "Close the day…" (Sales tab when showing today, and Settings > End of day) opens a checklist:
  clock out anyone still in, the closing drawer count (optional, links to Staff > Cash drawer), and the
  day's totals. Closing saves `<day> sales.csv` (same columns as Export), `<day> returns.csv` (if any)
  and `<day> summary.csv` to the daily sales folder in a month subfolder, makes a backup, optionally
  prints an END OF DAY slip, then offers Open the folder / Close the register / Shut down the computer
  (`shutdown /s /t 15`).
- Folder: `dayFolder` setting, default `Documents\Bespoke Register\Daily sales` (`dayfiles:*` in
  `main.js`, file names checked). `S.dayExports[day] = { at, dir, n, auto }`; when the register opens it
  saves any of the last 14 days that weren't saved, or changed since (`n` = activity count).

## Gift certificates

- Paper certificates with a number; the balance lives on the website (`/api/gift-cert`, a ledger per
  certificate), so the shop computer and the tablet share it. `shared/gift-cert.js` is the client:
  `normCode` (spaces and dashes ignored; a scanned EAN-13 `28` + 10 digits + check gives the 10 digits),
  `newCode` (10 random digits), `eanFor`, `pretty`, and `createGiftCerts` with lookup / list / issue /
  redeem / undo / refund / voidCert. Redeem needs the website; issue, undo, refund and void are queued
  if it can't be reached (`S.giftSync` on the POS, `giftState` on the tablet) and flushed on every sync.
- Shop computer: Register > "Gift certificate" sells one (a cart line with `gift: { code, buyer }`, no
  qty or discounts; `noDisc` keeps cart discounts off it in `totals`). Finishing the sale issues it on
  the website and prints its slip (logo, amount, number, barcode) when a receipt printer is chosen;
  the receipt window can print the slips again. "Check a gift certificate" (or scanning one) shows its
  balance and history, lists all certificates, and enters earlier paper ones (e.g. GC-1001).
- Paying: payment method "Gift certificate" on both apps (scan or type the number, Look up, Use $x).
  The payment keeps `gift: { code, id, left }`; receipts print "Left on the certificate". Removing the
  payment, closing the payment window, or voiding the sale puts it back (undo). Voiding a sale that
  sold a certificate voids the certificate, and is refused once it has been used. A certificate line
  can't be returned; a return on a sale paid by certificate can go "Back on gift cert.".
- Plastic gift cards (the owner's choice: kept independent of the processor): in the sell window, scan
  or swipe a card and its own number becomes the code (`gift.card`, name "Gift card …", no slip, never
  renumbered; a card already in use is refused). Leave it empty for a paper certificate. `normCode` also
  reads magnetic stripe swipes (track 2 `;digits=…?` or track 1 `%Bdigits^…`). In the payment window,
  the sell window and the gift window any scan or swipe is taken as a card; on the main screen an
  unknown barcode is looked up as a gift card before offering to label an item with it. Cards should
  not use 13-digit numbers starting with 28 (that's the paper slips' EAN). No reload yet (that needs
  an "add value" op on the website).
- End of day: certificates sold are listed (they're inside the sales total); uses show as "Paid by
  Gift certificate".

## Testing

- Opening `pos/app/index.html` in a browser runs a **preview** with sample items, sales, staff and
  tags (no `window.pos` bridge): nothing is saved, printed or sent. Example staff PINs 1234 / 2468.
- The tablet runs in a browser too; it acts as the installed app when `window.Capacitor` reports a
  native platform.
- Chromium for Playwright is at `/opt/pw-browsers` (set `PLAYWRIGHT_BROWSERS_PATH`). For a full sync
  test: run the website's functions locally behind a small HTTP server (with an in-memory
  `@netlify/blobs` stand-in), give the POS a fake `window.pos` bridge whose settings point at it, and
  give the tablet a fake Capacitor plus a localStorage connection.
- Syntax-check each app's inline scripts with `node --check` after editing.

## The owner's preferences

- The look matches the website: red / gold / cream, Gloock headings, Lora text, Courier Prime capitals
  for labels and buttons, square framed cards, logo top left.
- Plain wording; messages say what happened and what to do.
- Card payments are keyed into the terminal for now. Terminal integration is undecided: they use
  Electronic Payments (a Dejavoo Z8 today) and have looked at Valor VL100 and Stripe Reader T600.
- When asked for a change, make exactly that change, test it, publish a new version, and say in plain
  words what changed and how to update.

## Working on it

- Pull before starting and push when done; other Claude sessions may also work here.
- Commit messages: `Publish x.y.z: <summary>` when the version changes, then bullets.
