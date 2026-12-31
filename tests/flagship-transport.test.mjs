import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { Agent } from "node:https";
import { test } from "node:test";
import { proxyFetch } from "../src/engines/http.mjs";

const block = Buffer.alloc(400 * 1024, 7);
const policy = { idleMs: 200, maxMs: 3_000 };

// No live route. Even the absolute URL sent to the fake proxy uses loopback.
async function fixture(t, proxy) {
  const calls = [];
  const controller = new AbortController();
  const server = createServer((req, res) => {
    req.resume();
    const route = new URL(req.url, "http://127.0.0.1").pathname;
    calls.push({ route, method: req.method, absolute: req.url.startsWith("http:") });
    if (route === "/no-headers") return;
    if (route === "/reset") return res.destroy();
    if (route === "/redirect") {
      res.writeHead(307, { Location: "/stream" });
      return res.end();
    }
    if (route === "/slow-redirect") {
      return setTimeout(() => {
        res.writeHead(302, { Location: "/stream" });
        res.end();
      }, 300);
    }
    if (route === "/other-origin") {
      res.writeHead(307, { Location: "http://127.0.0.1:1/blocked" });
      return res.end();
    }
    if (route !== "/chunked") res.setHeader("Content-Length", 8 * block.length);
    if (route === "/no-body") return res.flushHeaders();
    if (route === "/stream") {
      let count = 0;
      const timer = setInterval(() => {
        if (++count === 8) {
          clearInterval(timer);
          res.end(block);
        } else res.write(block);
      }, 55);
      res.on("close", () => clearInterval(timer));
      return;
    }
    res.write("partial");
    if (route === "/drop") setTimeout(() => res.destroy(), 60);
    if (route === "/cancel") setTimeout(() => controller.abort(), 60);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port;
  const target = proxy ? local.replace("127.0.0.1", "127.0.0.2") : local;
  const saved = new Map();
  if (proxy) {
    for (const [key, value] of Object.entries({ HTTPS_PROXY: local, NO_PROXY: "", no_proxy: "" })) {
      saved.set(key, process.env[key]);
      process.env[key] = value;
    }
  }
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    server.closeAllConnections();
    server.close();
  });
  const send = (route, options = {}) => proxyFetch(target + route + "?private=fixture", {
    method: "POST", headers: { "X-Fixture": "private-test-header" }, body: "private-test-prompt",
    signal: controller.signal, followRedirects: false, timeoutMs: 1_000, responseTimeout: policy, ...options,
  });
  return { send, calls, controller, server };
}

function failure(phase, timeout, bytes) {
  return error => {
    const info = error.transfer;
    assert.deepEqual(Object.keys(info).sort(), ["elapsedMs", "firstByteMs", "idleMs", "phase", "receivedBytes", "timeout"]);
    assert.equal(info.phase, phase);
    assert.equal(info.timeout, timeout);
    assert.ok(info.elapsedMs >= info.idleMs);
    assert.equal(info.firstByteMs == null, phase === "headers");
    if (bytes !== undefined) assert.equal(info.receivedBytes, bytes);
    if (timeout) assert.equal(error.name, "AbortError");
    return true;
  };
}

for (const proxy of [false, true]) {
  const label = proxy ? "HTTP proxy" : "direct";
  test(label + " accepts a multi-MB body that outlives the first-byte budget only when opted in", async t => {
    const { send, calls } = await fixture(t, proxy);
    const response = await send("/stream", { timeoutMs: 250 });
    assert.deepEqual(response.buffer, Buffer.alloc(8 * block.length, 7));
    await assert.rejects(send("/stream", { timeoutMs: 250, responseTimeout: null }), { name: "AbortError" });
    assert.deepEqual(calls, Array(2).fill({ route: "/stream", method: "POST", absolute: proxy }));
  });

  test(label + " separates missing headers, body stalls and absolute cap without replay", async t => {
    const { send, calls } = await fixture(t, proxy);
    await assert.rejects(send("/no-headers", { timeoutMs: 150 }), failure("headers", "headers", 0));
    await assert.rejects(send("/no-body"), failure("body", "idle", 0));
    await assert.rejects(send("/stall"), failure("body", "idle", 7));
    await assert.rejects(send("/stream", { responseTimeout: { idleMs: 200, maxMs: 300 } }), error => {
      assert.ok(error.transfer.receivedBytes > 0);
      return failure("body", "max")(error);
    });
    assert.equal(calls.length, 4);
  });

  test(label + " preserves socket errors, distinguishes cancellation and never retries", async t => {
    const { send, calls, controller } = await fixture(t, proxy);
    for (const [route, phase, bytes] of [["/reset", "headers", 0], ["/drop", "body", 7]]) {
      await assert.rejects(send(route), error => {
        assert.equal(error.code ?? error.cause?.code, "ECONNRESET");
        assert.notEqual(error.name, "AbortError");
        return failure(phase, null, bytes)(error);
      });
    }
    assert.equal(controller.signal.aborted, false);
    await assert.rejects(send("/cancel"), error => {
      assert.equal(error.name, "AbortError");
      assert.equal(controller.signal.aborted, true);
      return failure("body", null, 7)(error);
    });
    await assert.rejects(send("/cancel"), { name: "AbortError" });
    assert.equal(calls.length, 3);
  });

  test(label + " keeps length, chunk, redirect and option guards", async t => {
    const { send, calls } = await fixture(t, proxy);
    await assert.rejects(send("/declared", { maxBytes: 3 }), /响应体超过最大限制/);
    await assert.rejects(send("/chunked", { maxBytes: 3 }), /响应体超过最大限制/);
    await assert.rejects(send("/other-origin", { followRedirects: true }), /跨源重定向/);
    assert.equal((await send("/redirect")).status, 307);
    await assert.rejects(send("/stream", { responseTimeout: { idleMs: 0, maxMs: 500 } }), RangeError);
    await assert.rejects(send("/stream", { headers: { "X-Fixture": "invalid\nheader" } }), error => {
      assert.equal(error.code, "ERR_INVALID_CHAR");
      return failure("headers", null, 0)(error);
    });
    assert.equal(calls.length, 4);
  });

  test(label + " carries the absolute deadline across opt-in redirects", async t => {
    const { send, calls } = await fixture(t, proxy);
    await assert.rejects(send("/slow-redirect", {
      method: "GET", body: null, followRedirects: true,
      responseTimeout: { idleMs: 250, maxMs: 560 },
    }), failure("body", "max"));
    assert.deepEqual(calls.map(c => c.route), ["/slow-redirect", "/stream"]);
  });
}

test("a CONNECT response does not count as upstream headers or open a second socket", async t => {
  const { server } = await fixture(t, true);
  const fallback = t.mock.method(Agent.prototype, "createConnection", () => {
    throw new Error("The HTTPS agent must not open a connection outside the tunnel");
  });
  let connects = 0;
  let handshakes = 0;
  server.on("connect", (_req, socket) => {
    connects++;
    socket.on("error", () => {});
    socket.on("end", () => socket.destroy());
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    socket.once("data", () => { handshakes++; }); // Stall before serving any TLS response.
    t.after(() => socket.destroy());
  });
  await assert.rejects(proxyFetch("https://fixture.invalid/", {
    method: "POST", body: "test", timeoutMs: 250, responseTimeout: policy, followRedirects: false,
  }), failure("headers", "headers", 0));
  assert.equal(connects, 1);
  assert.equal(handshakes, 1);
  assert.equal(fallback.mock.callCount(), 0);
});
