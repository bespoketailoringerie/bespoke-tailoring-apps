// The hub for the Bespoke Tailoring registers (POS and tablet): everything a register keeps that the
// customer, tag and gift syncs don't already carry goes up to the website's /api/hub-sync, so the
// website holds every sale, return, time clock punch, schedule shift, shift note, drawer count,
// employee and the register's settings in one place.
//
// It sends only what changed since the last send (each record is fingerprinted), and records that
// disappeared from the register are sent as deleted. Nothing is lost while offline: unsent records are
// simply still "changed" next time.
//
// Also the stock client (/api/stock-sync) for register items that are website listings.
(function (root) {
  const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
  // A short fingerprint of a record (FNV-1a over its JSON).
  function print(v) {
    const s = JSON.stringify(v);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36) + ":" + s.length.toString(36);
  }

  async function callApi(f, base, key, method, path, body) {
    let r;
    try { r = await f(base + path, { method, headers: { "content-type": "application/json", "x-app-key": key }, body: body ? JSON.stringify(body) : undefined }); }
    catch { const e = new Error("Couldn't reach the website. Everything is kept here and sent when the connection is back."); e.offline = true; throw e; }
    let j = null; try { j = await r.json(); } catch {}
    if (r.status === 404) { const e = new Error("The website doesn't have the hub yet."); e.missing = true; throw e; }
    if (r.status === 401) { const e = new Error("This register's key wasn't accepted. Check it with the Customer list button."); e.auth = true; throw e; }
    if (!r.ok) { const e = new Error((j && j.error) || `The website answered with an error (${r.status}).`); e.offline = true; throw e; }
    return j;
  }

  // adapter:
  //   records()              -> [{ kind, id, data }] everything this register keeps that goes to the hub
  //   state() / saveState(s) -> persist { sent: { "<kind>:<id>": fingerprint } }
  function createHubSync(opts) {
    const a = opts.adapter;
    const f = opts.fetch || (typeof fetch !== "undefined" ? fetch.bind(root) : null);
    let base = String(opts.base || "").replace(/\/+$/, "");
    let key = opts.key || "";
    let running = null;
    const status = { state: key ? "idle" : "off", lastOk: null, error: "", sent: 0 };
    const st = () => { const s = a.state() || {}; if (!s.sent || typeof s.sent !== "object") s.sent = {}; return s; };

    function changes() {
      const s = st();
      const now = new Map();
      for (const r of a.records()) if (r && r.kind && r.id != null) now.set(r.kind + ":" + r.id, r);
      const ops = [];
      for (const [k, r] of now) { const p = print(r.data); if (s.sent[k] !== p) ops.push({ k, p, op: { kind: r.kind, id: String(r.id), data: r.data } }); }
      for (const k of Object.keys(s.sent)) if (!now.has(k) && s.sent[k] !== "deleted") {
        const i = k.indexOf(":");
        ops.push({ k, p: "deleted", op: { kind: k.slice(0, i), id: k.slice(i + 1), data: {}, deleted: true } });
      }
      return ops;
    }

    async function syncNow() {
      if (!key || !base || !f) { status.state = "off"; return status; }
      if (running) return running;
      running = (async () => {
          await null; // let `running` be set first, even when there is nothing to send
        status.state = "syncing";
        try {
          let n = 0;
          for (const part of chunks(changes(), 100)) {
            const j = await callApi(f, base, key, "POST", "/api/hub-sync", { ops: part.map((x) => x.op) });
            const s = st();
            (j.results || []).forEach((res, i) => { if (res && res.ok && part[i]) { s.sent[part[i].k] = part[i].p; n++; } });
            a.saveState(s);
          }
          status.state = "ok"; status.lastOk = new Date().toISOString(); status.error = ""; status.sent = n;
        } catch (e) {
          status.state = e.auth ? "badkey" : e.missing ? "unavailable" : "offline";
          status.error = e.message;
        } finally { running = null; }
        return status;
      })();
      return running;
    }

    return {
      status, syncNow,
      pending: () => changes().length,
      configure(o) { if (o.base != null) base = String(o.base).replace(/\/+$/, ""); if (o.key != null) key = o.key; status.state = key ? (status.state === "off" ? "idle" : status.state) : "off"; },
    };
  }

  // Stock for items that are also website listings. The register queues each change (moves), sends
  // them, and then takes the website's count for those items.
  // adapter:
  //   state() / saveState(s)  -> persist { moves: [...], linked: { "<webId>|<key>": true } }
  //   apply(avail)            -> { <webId>: { <key>: n } } the website's counts, to show on the register
  function createStockSync(opts) {
    const a = opts.adapter;
    const f = opts.fetch || (typeof fetch !== "undefined" ? fetch.bind(root) : null);
    let base = String(opts.base || "").replace(/\/+$/, "");
    let key = opts.key || "";
    let running = null;
    const status = { state: key ? "idle" : "off", error: "" };
    const st = () => { const s = a.state() || {}; if (!Array.isArray(s.moves)) s.moves = []; if (!s.linked || typeof s.linked !== "object") s.linked = {}; return s; };
    const newId = () => "mv-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    return {
      status,
      pending: () => st().moves.length,
      isLinked: (webId, k) => !!st().linked[webId + "|" + k],
      // A change to a count on this register (sale -1, return +1, received +n, recount +/-n).
      move(webId, k, change, reason) {
        if (!webId || !change) return;
        const s = st(); s.moves.push({ id: newId(), webId, key: k, change: Math.round(change), reason: reason || "" }); a.saveState(s);
      },
      // The first time: make the website's count match this register's.
      link(webId, k, count, reason) {
        const s = st(); s.moves.push({ id: newId(), webId, key: k, set: Math.max(0, Math.round(count)), reason: reason || "link" }); s.linked[webId + "|" + k] = true; a.saveState(s);
      },
      async syncNow() {
        if (!key || !base || !f) { status.state = "off"; return status; }
        if (running) return running;
        running = (async () => {
          await null; // let `running` be set first, even when there is nothing to send
          try {
            const avail = {};
            while (st().moves.length) {
              const part = st().moves.slice(0, 200);
              const j = await callApi(f, base, key, "POST", "/api/stock-sync", { moves: part });
              const done = new Set(part.filter((m, i) => j.results && j.results[i] && (j.results[i].ok || j.results[i].gone || /Unknown/.test(j.results[i].error || ""))).map((m) => m.id));
              const s = st(); s.moves = s.moves.filter((m) => !done.has(m.id)); a.saveState(s);
              Object.assign(avail, j.avail || {});
              if (!done.size) break;
            }
            if (Object.keys(avail).length) a.apply(avail);
            status.state = "ok"; status.error = "";
          } catch (e) { status.state = e.auth ? "badkey" : e.missing ? "unavailable" : "offline"; status.error = e.message; }
          finally { running = null; }
          return status;
        })();
        return running;
      },
      configure(o) { if (o.base != null) base = String(o.base).replace(/\/+$/, ""); if (o.key != null) key = o.key; status.state = key ? "idle" : "off"; },
    };
  }

  // Restoring a register onto a new device: everything this register sent to the hub that is still
  // there (deleted records left out). Returns { records: [{ kind, id, data }] }.
  async function fetchRecords(opts) {
    const f = opts.fetch || (typeof fetch !== "undefined" ? fetch.bind(root) : null);
    const base = String(opts.base || "").replace(/\/+$/, "");
    if (!opts.key || !base || !f) throw new Error("Connect this register to the website first (Customer list button).");
    const j = await callApi(f, base, opts.key, "GET", `/api/hub-sync?terminal=${encodeURIComponent(opts.terminal)}&live=1`);
    return { records: (j.records || []).filter((r) => r && !r.deleted && (!r.terminal || r.terminal === opts.terminal)) };   // an older website sends every register's
  }

  const api = { createHubSync, createStockSync, fetchRecords, print };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HubSync = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
