// Gift certificates for the Bespoke Tailoring registers (shop computer and tablet).
// Talks to the website's /api/gift-cert with the register's own key, like card-pay.js.
// The website keeps one balance for each certificate, so either register can take it.
//
// - Using a certificate (redeem) needs the website: that's how the other register's uses are counted.
// - Selling one, putting a use back, refunds and voids are queued if the website can't be reached,
//   and sent later (sending twice only counts once on the website).
(function (root) {
  // The number printed on a certificate. A scan of its barcode (EAN-13 "28" + 10 digits + check)
  // gives back the 10 digits; typed numbers may have spaces or dashes.
  function normCode(input) {
    let raw = String(input || "");
    // A swipe from a USB magnetic stripe reader: take the card number from track 2 (";1234...=...?")
    // or track 1 ("%B1234...^NAME^...?").
    const t2 = /;(\d{4,19})[=?]/.exec(raw), t1 = /%B(\d{4,19})\^/.exec(raw);
    if (t2 || t1) raw = (t2 || t1)[1];
    // Spaces and dashes don't count, so "GC-1001", "GC 1001" and "gc1001" are the same certificate.
    let s = raw.toUpperCase().replace(/[\s-]+/g, "");
    if (/^28\d{11}$/.test(s)) s = s.slice(2, 12);
    return /^[A-Z0-9]{4,20}$/.test(s) ? s : "";
  }
  const isGiftScan = (s) => /^28\d{11}$/.test(String(s || ""));
  const isSwipe = (s) => /;\d{4,19}[=?]|%B\d{4,19}\^/.test(String(s || ""));
  function eanFor(code) {
    if (!/^\d{10}$/.test(code)) return "";
    const d = "28" + code;
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 ? 3 : 1);
    return d + ((10 - (sum % 10)) % 10);
  }
  const rand = (n) => { const a = new Uint32Array(n); (root.crypto || globalThis.crypto).getRandomValues(a); return a; };
  // A new certificate number: 10 random digits (not in order, so nobody can guess another one).
  function newCode() { const r = rand(10); let s = String(1 + (r[0] % 9)); for (let i = 1; i < 10; i++) s += r[i] % 10; return s; }
  function newId(prefix) { const r = rand(4); return (prefix || "g") + "-" + Array.from(r, (x) => x.toString(36)).join("").slice(0, 20); }
  const pretty = (code) => (/^\d{10}$/.test(code) ? code.replace(/(\d{4})(\d{3})(\d{3})/, "$1 $2 $3") : code);

  // opts: { base, key, fetch?, adapter: { state() -> { queue: [] }, saveState(s) } }
  function createGiftCerts(opts) {
    const f = opts.fetch || (typeof fetch !== "undefined" ? fetch.bind(root) : null);
    const a = opts.adapter;
    let base = String(opts.base || "").replace(/\/+$/, "");
    let key = opts.key || "";
    const state = { ready: false, checked: false, error: "" };
    const st = () => { const s = a.state() || {}; s.queue = Array.isArray(s.queue) ? s.queue : []; return s; };

    async function call(method, qs, body) {
      if (!key || !base || !f) { const e = new Error("Connect this register to the website first (the Customer list button at the top)."); e.off = true; throw e; }
      let r;
      try { r = await f(base + "/api/gift-cert" + (qs || ""), { method, headers: { "content-type": "application/json", "x-app-key": key }, body: body ? JSON.stringify(body) : undefined }); }
      catch { const e = new Error("Can't reach the website. Check the internet connection."); e.offline = true; throw e; }
      let j = null; try { j = await r.json(); } catch {}
      if (r.status === 404) { const e = new Error("The website doesn't have gift certificates yet."); e.missing = true; throw e; }
      if (r.status === 401) { const e = new Error("This register's key wasn't accepted. Check it with the Customer list button."); e.auth = true; throw e; }
      if (r.status >= 500 || !j) { const e = new Error((j && j.error) || "The website had a problem. Try again in a moment."); e.offline = true; throw e; }
      return j; // 200 { ok: true ... } or 409 { ok: false, error }
    }
    // Ops that can wait: tried now, queued if the website can't be reached.
    async function sendOrQueue(op) {
      try { const j = await call("POST", "", op); return j; }
      catch (e) { if (e.offline || e.missing) { const s = st(); s.queue.push(op); a.saveState(s); return { ok: true, queued: true }; } throw e; }
    }
    return {
      state,
      configure(o) { if (o.base != null) base = String(o.base).replace(/\/+$/, ""); if (o.key != null) key = o.key; },
      async check() {
        try { const j = await call("GET", ""); state.ready = !!j.ready; state.error = ""; }
        catch (e) { state.ready = false; state.error = e.message; state.missing = !!e.missing; }
        state.checked = true;
        return state;
      },
      async lookup(code) { const c = normCode(code); if (!c) return { found: false }; return call("GET", "?code=" + encodeURIComponent(c)); },
      async list() { const j = await call("GET", "?all=1"); return j.certs || []; },
      issue: (o) => sendOrQueue({ op: "issue", ...o }),
      async redeem(o) { return call("POST", "", { op: "redeem", ...o }); },
      undo: (code, of) => sendOrQueue({ op: "undo", code, of }),
      refund: (o) => sendOrQueue({ op: "refund", ...o }),
      voidCert: (code, ref) => sendOrQueue({ op: "void", code, ref }),
      pending: () => st().queue.length,
      // Send what was queued. Stops at the first op the website still can't take.
      async flush() {
        let s = st(); if (!s.queue.length) return 0;
        let sent = 0;
        while (s.queue.length) {
          const op = s.queue[0];
          try { const j = await call("POST", "", op); if (!j.ok) (s.failed = s.failed || []).push({ op, error: j.error || "", at: new Date().toISOString() }); }
          catch (e) { if (e.offline || e.missing) break; (s.failed = s.failed || []).push({ op, error: e.message, at: new Date().toISOString() }); }
          s.queue.shift(); sent++; a.saveState(s); s = st();
        }
        return sent;
      },
    };
  }

  const api = { createGiftCerts, normCode, isGiftScan, isSwipe, eanFor, newCode, newId, pretty };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.GiftCerts = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
