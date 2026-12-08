// Minimal headless-Chrome driver over the DevTools protocol (no npm deps; Node 22+ global WebSocket).
// Used by the Leads layout checks (T14, T21, T22, T24) and the local screenshot fixture.
// findChrome() returns null when no Chrome is installed, and those tests skip with a reason.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

function findChrome() {
  const list = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return list.find((p) => p && fs.existsSync(p)) || null;
}

async function launch() {
  const bin = findChrome();
  if (!bin) throw new Error("Chrome not found");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leads-cdp-"));
  const proc = spawn(bin, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--hide-scrollbars", "--force-device-scale-factor=1", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const t = setTimeout(() => reject(new Error("Chrome did not start")), 20000);
    proc.stderr.on("data", (d) => {
      buf += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    proc.on("exit", () => reject(new Error("Chrome exited")));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(`${msg.error.message}`)) : resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  async function newPage({ width, height = 900, onRequest, initScript }) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    const dialogs = [];
    let dialogAnswer = false;
    const onEvent = async (msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === "Fetch.requestPaused") {
        const { requestId, request } = msg.params;
        try {
          const r = onRequest ? await onRequest(request) : "continue";
          if (r === "continue") await s("Fetch.continueRequest", { requestId });
          else if (!r || r === "fail") await s("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
          else {
            await s("Fetch.fulfillRequest", {
              requestId, responseCode: r.status || 200,
              responseHeaders: [{ name: "Content-Type", value: r.contentType || "application/json" }, { name: "Cache-Control", value: "no-store" }],
              body: Buffer.from(typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {})).toString("base64"),
            });
          }
        } catch (err) {
          try { await s("Fetch.failRequest", { requestId, errorReason: "Failed" }); } catch {}
        }
      } else if (msg.method === "Page.javascriptDialogOpening") {
        dialogs.push(msg.params.message);
        s("Page.handleJavaScriptDialog", { accept: dialogAnswer }).catch(() => {});
      }
    };
    listeners.add(onEvent);
    await s("Page.enable");
    await s("Runtime.enable");
    await s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await s("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    if (initScript) await s("Page.addScriptToEvaluateOnNewDocument", { source: initScript });
    const page = {
      dialogs,
      setDialogAnswer(v) { dialogAnswer = v; },
      async goto(url) {
        const loaded = new Promise((res) => {
          const l = (m) => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") { listeners.delete(l); res(); } };
          listeners.add(l);
        });
        await s("Page.navigate", { url });
        await loaded;
      },
      async eval(expression) {
        const r = await s("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(`page error: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
        return r.result.value;
      },
      async waitFor(expression, timeout = 5000) {
        const end = Date.now() + timeout;
        for (;;) {
          const v = await page.eval(`return !!(${expression});`).catch(() => false);
          if (v) return true;
          if (Date.now() > end) throw new Error(`timed out waiting for ${expression}`);
          await new Promise((r) => setTimeout(r, 50));
        }
      },
      // A real pointer press and release at page coordinates: hit-testing decides what receives it.
      async tap(x, y) {
        await s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await s("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await s("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      },
      async setWidth(w, h = height) { await s("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }); },
      async screenshot(file, { viewportOnly = false } = {}) {
        if (viewportOnly) {
          const r = await s("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(file, Buffer.from(r.data, "base64"));
          return;
        }
        await s("Runtime.evaluate", { expression: "window.scrollTo(0, 0)" });
        const m = await s("Page.getLayoutMetrics");
        const h = Math.ceil(m.cssContentSize.height);
        const w = Math.ceil(m.cssLayoutViewport.clientWidth);
        const r = await s("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
        fs.writeFileSync(file, Buffer.from(r.data, "base64"));
      },
      async close() { listeners.delete(onEvent); await send("Target.closeTarget", { targetId }).catch(() => {}); },
    };
    return page;
  }

  async function close() {
    try { await send("Browser.close"); } catch {}
    try { ws.close(); } catch {}
    try { proc.kill("SIGKILL"); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  return { newPage, close };
}

module.exports = { findChrome, launch };
