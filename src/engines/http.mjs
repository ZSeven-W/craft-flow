import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { execFileSync } from "node:child_process";

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
let cachedMacProxy = { checkedAt: 0, url: "" };

function detectMacSystemProxy() {
  if (process.platform !== "darwin") return "";
  const now = Date.now();
  if (now - cachedMacProxy.checkedAt < 60_000) return cachedMacProxy.url;
  let found = "";
  try {
    const out = execFileSync("/usr/sbin/scutil", ["--proxy"], {
      encoding: "utf8",
      timeout: 1500,
    });
    const httpsOn = /HTTPSEnable\s*:\s*1/.test(out);
    const httpsHost = out.match(/HTTPSProxy\s*:\s*(\S+)/)?.[1];
    const httpsPort = out.match(/HTTPSPort\s*:\s*(\d+)/)?.[1];
    if (httpsOn && httpsHost && httpsPort) {
      found = `http://${httpsHost}:${httpsPort}`;
    } else {
      const httpOn = /HTTPEnable\s*:\s*1/.test(out);
      const httpHost = out.match(/HTTPProxy\s*:\s*(\S+)/)?.[1];
      const httpPort = out.match(/HTTPPort\s*:\s*(\d+)/)?.[1];
      if (httpOn && httpHost && httpPort) {
        found = `http://${httpHost}:${httpPort}`;
      }
    }
  } catch {
    found = "";
  }
  cachedMacProxy = { checkedAt: now, url: found };
  return found;
}

function matchesNoProxy(hostname) {
  const raw = process.env.NO_PROXY || process.env.no_proxy || "";
  if (!raw.trim()) return false;
  const host = String(hostname || "").toLowerCase();
  for (const part of raw.split(",")) {
    const rule = part.trim().toLowerCase();
    if (!rule) continue;
    if (rule === "*") return true;
    const clean = rule.replace(/:\d+$/, "");
    if (clean.startsWith(".")) {
      if (host === clean.slice(1) || host.endsWith(clean)) return true;
    } else if (host === clean || host.endsWith(`.${clean}`)) {
      return true;
    }
  }
  return false;
}

export function resolveProxyUrl(targetUrl) {
  const u = new URL(targetUrl);
  if (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "::1" || u.hostname === "[::1]") {
    return "";
  }
  if (matchesNoProxy(u.hostname)) return "";
  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    "";
  if (envProxy && /^https?:\/\//i.test(envProxy.trim())) {
    return envProxy.trim();
  }
  return detectMacSystemProxy();
}

function hasAuthHeaders(headers) {
  for (const k of Object.keys(headers || {})) {
    const lower = k.toLowerCase();
    if (lower === "authorization" || lower === "x-goog-api-key") return true;
  }
  return false;
}

function stripAuthHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lower = k.toLowerCase();
    if (lower === "authorization" || lower === "x-goog-api-key") continue;
    out[k] = v;
  }
  return out;
}

// Long-running requests share one response reader for direct HTTP(S) and
// CONNECT. This keeps their first-byte deadline independent of fetch's own
// headers timeout, without replacing the process-wide fetch dispatcher.
function requestBuffered({ targetUrl, proxyUrl, method, headers, bodyBuffer, timeoutMs, responseTimeout, startedAt, maxBytes, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const e = new Error("Request aborted");
      e.name = "AbortError";
      reject(e);
      return;
    }

    const target = new URL(targetUrl);
    const proxy = proxyUrl ? new URL(proxyUrl) : null;
    if (proxy && proxy.protocol !== "http:") {
      reject(
        new Error(
          `暂不支持 ${proxy.protocol} 代理协议（当前仅支持标准 HTTP CONNECT 代理 http://host:port），请调整代理设置或环境变量。`
        )
      );
      return;
    }
    const isTargetHttps = target.protocol === "https:";
    const targetPort = Number(target.port) || (isTargetHttps ? 443 : 80);
    const proxyPort = Number(proxy?.port) || 80;

    let settled = false;
    let connectReq = null;
    let mainReq = null;
    let tlsSocket = null;
    let timer;
    let maxTimer;
    let headersAt = null;
    let lastProgress = startedAt;
    let receivedBytes = 0;
    let timeout = null;

    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(maxTimer);
      if (signal && onAbort) {
        try {
          signal.removeEventListener("abort", onAbort);
        } catch {}
      }
    };

    const destroyAll = () => {
      try {
        connectReq?.destroy();
        mainReq?.destroy();
        tlsSocket?.destroy();
      } catch {}
    };

    const done = (err, val) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) {
        if (responseTimeout) {
          const now = performance.now();
          // Only timing and byte counts. Never include URLs, headers, or
          // request/response data, and preserve the original transport code.
          err.transfer = {
            phase: headersAt === null ? "headers" : "body",
            receivedBytes,
            elapsedMs: Math.round(now - startedAt),
            firstByteMs: headersAt === null ? null : Math.round(headersAt - startedAt),
            idleMs: Math.round(now - lastProgress),
            timeout,
          };
        }
        reject(err);
        destroyAll();
      } else resolve(val);
    };

    const onAbort = () => {
      const e = new Error("Request aborted");
      e.name = "AbortError";
      done(e);
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    const expire = (reason) => {
      if (signal?.aborted) return onAbort();
      timeout = reason;
      const e = new Error("Request timeout");
      e.name = "AbortError";
      done(e);
    };
    if (responseTimeout) {
      const remaining = responseTimeout.maxMs - (performance.now() - startedAt);
      if (remaining <= 0) return expire("max");
      maxTimer = setTimeout(expire, Math.ceil(remaining), "max");
    }
    timer = setTimeout(expire, timeoutMs, "headers");

    const reqHeaders = { ...headers };
    if (bodyBuffer && !reqHeaders["Content-Length"] && !reqHeaders["content-length"]) {
      reqHeaders["Content-Length"] = String(bodyBuffer.length);
    }

    const collectResponse = (res) => {
      if (settled) return res.destroy();
      const chunks = [];
      res.on("error", (e) => done(e));
      if (responseTimeout) {
        headersAt = lastProgress = performance.now();
        clearTimeout(timer);
        timer = setTimeout(expire, responseTimeout.idleMs, "idle");
        if (Number(res.headers["content-length"]) > maxBytes) {
          return done(new Error(`响应体超过最大限制（>${Math.round(maxBytes / 1024 / 1024)} MB）`));
        }
      }
      res.on("data", (c) => {
        if (settled || !c.length) return;
        receivedBytes += c.length;
        if (receivedBytes > maxBytes) {
          done(new Error(`响应体超过最大限制（>${Math.round(maxBytes / 1024 / 1024)} MB）`));
          return;
        }
        if (responseTimeout) {
          lastProgress = performance.now();
          timer.refresh();
        }
        chunks.push(c);
      });
      res.on("end", () => {
        if (settled) return;
        done(null, {
          ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
          status: res.statusCode || 0,
          headers: res.headers,
          buffer: Buffer.concat(chunks),
        });
      });
    };

    const send = (transport, ...args) => {
      try {
        mainReq = transport.request(...args, collectResponse);
        mainReq.on("error", (e) => done(e));
        mainReq.end(bodyBuffer || undefined);
      } catch (err) {
        // Invalid request options can throw before a socket emits an error.
        done(err);
      }
    };

    if (!proxy) {
      return send(isTargetHttps ? https : http, target, { method, headers: reqHeaders, agent: false });
    }

    if (!isTargetHttps) {
      return send(http, {
        host: proxy.hostname,
        port: proxyPort,
        method,
        path: targetUrl,
        headers: { ...reqHeaders, Host: target.host },
      });
    }

    // HTTPS over HTTP CONNECT tunnel
    const connectHeaders = { Host: `${target.hostname}:${targetPort}` };
    if (proxy.username || proxy.password) {
      const auth = Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
      ).toString("base64");
      connectHeaders["Proxy-Authorization"] = `Basic ${auth}`;
    }

    connectReq = http.request({
      host: proxy.hostname,
      port: proxyPort,
      method: "CONNECT",
      path: `${target.hostname}:${targetPort}`,
      headers: connectHeaders,
    });

    connectReq.on("connect", (res, socket) => {
      if (settled) {
        socket.destroy();
        return;
      }
      if (res.statusCode !== 200) {
        socket.destroy();
        done(new Error(`Proxy CONNECT failed with HTTP ${res.statusCode}`));
        return;
      }

      tlsSocket = tls.connect({
        socket,
        servername: target.hostname,
      });
      tlsSocket.on("error", (e) => done(e));

      // Supplying an agent here (even agent:false) would bypass the tunnel.
      send(https, {
        hostname: target.hostname,
        port: targetPort,
        path: target.pathname + target.search,
        method,
        headers: reqHeaders,
        createConnection: () => tlsSocket,
      });
    });

    connectReq.on("error", (e) => done(e));
    connectReq.end();
  });
}

/**
 * Proxy-aware HTTP/HTTPS fetch supporting env proxies, NO_PROXY, macOS scutil system proxy,
 * AbortSignal cancellation, response size caps, and origin-safe redirect handling.
 * By default timeoutMs covers the whole response. With responseTimeout, it
 * bounds the wait for response headers. Body progress renews idleMs only;
 * maxMs bounds the entire transfer, including any followed redirects.
 */
export async function proxyFetch(
  url,
  {
    method = "GET",
    headers = {},
    body = null,
    timeoutMs = 180_000,
    responseTimeout = null,
    maxBytes = DEFAULT_MAX_BYTES,
    httpsOnly = false,
    followRedirects = true,
    allowedHostPattern = null,
    signal = null,
    _redirects = 0,
    _startedAt = performance.now(),
  } = {}
) {
  const parsedInitial = new URL(url);
  if (httpsOnly && parsedInitial.protocol !== "https:") {
    throw new Error(`安全拦截：仅允许 HTTPS 请求（已拒绝 ${parsedInitial.protocol}）。`);
  }
  if (allowedHostPattern && !allowedHostPattern.test(parsedInitial.hostname)) {
    throw new Error(`安全拦截：目标域名不在受信列表内（${parsedInitial.hostname}）。`);
  }
  if (signal?.aborted) {
    const e = new Error("Request aborted");
    e.name = "AbortError";
    throw e;
  }
  if (responseTimeout != null) {
    if (![timeoutMs, responseTimeout.idleMs, responseTimeout.maxMs].every(
      ms => Number.isInteger(ms) && ms > 0 && ms <= 2_147_483_647
    )) throw new RangeError("Invalid response timeout limits");
    if (!["http:", "https:"].includes(parsedInitial.protocol) || parsedInitial.username || parsedInitial.password) {
      throw new Error("Expected an HTTP(S) URL without embedded credentials");
    }
  }

  const proxyUrl = resolveProxyUrl(url);
  const bodyBuffer =
    body == null
      ? null
      : Buffer.isBuffer(body)
      ? body
      : typeof body === "string"
      ? Buffer.from(body, "utf8")
      : Buffer.from(JSON.stringify(body), "utf8");

  let result;
  if (proxyUrl || responseTimeout) {
    result = await requestBuffered({
      targetUrl: url,
      proxyUrl,
      method,
      headers,
      bodyBuffer,
      timeoutMs,
      responseTimeout,
      startedAt: _startedAt,
      maxBytes,
      signal,
    });
  } else {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: bodyBuffer || undefined,
        signal: controller.signal,
        redirect: "manual",
      });
      const contentLength = Number(res.headers.get("content-length") || "0");
      if (contentLength > maxBytes) {
        throw new Error(`响应体超过最大限制（>${Math.round(maxBytes / 1024 / 1024)} MB）`);
      }
      const chunks = [];
      let total = 0;
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`响应体超过最大限制（>${Math.round(maxBytes / 1024 / 1024)} MB）`);
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const ab = await res.arrayBuffer();
        if (ab.byteLength > maxBytes) {
          throw new Error(`响应体超过最大限制（>${Math.round(maxBytes / 1024 / 1024)} MB）`);
        }
        chunks.push(Buffer.from(ab));
      }
      const hdrs = {};
      res.headers.forEach((v, k) => {
        hdrs[k.toLowerCase()] = v;
      });
      result = {
        ok: res.ok,
        status: res.status,
        headers: hdrs,
        buffer: Buffer.concat(chunks),
      };
    } finally {
      clearTimeout(timer);
      if (signal) {
        try {
          signal.removeEventListener("abort", onAbort);
        } catch {}
      }
    }
  }

  // Follow redirects safely (full origin check, block HTTPS->HTTP downgrade on auth requests, no cross-origin POST body replay)
  if (followRedirects && [301, 302, 303, 307, 308].includes(result.status) && result.headers?.location && _redirects < 5) {
    const prevParsed = new URL(url);
    const nextParsed = new URL(result.headers.location, url);
    if (!["http:", "https:"].includes(nextParsed.protocol)) {
      throw new Error(`安全拦截：重定向指向非 HTTP(S) 协议（${nextParsed.protocol}）。`);
    }
    const authenticated = hasAuthHeaders(headers);
    if ((httpsOnly || authenticated) && prevParsed.protocol === "https:" && nextParsed.protocol !== "https:") {
      throw new Error("安全拦截：已拒绝 HTTPS → HTTP 协议降级重定向。");
    }
    if (httpsOnly && nextParsed.protocol !== "https:") {
      throw new Error(`安全拦截：重定向目标必须为 HTTPS（已拒绝 ${nextParsed.protocol}）。`);
    }
    if (allowedHostPattern && !allowedHostPattern.test(nextParsed.hostname)) {
      throw new Error(`安全拦截：重定向目标域名不在受信列表内（${nextParsed.hostname}）。`);
    }
    const crossOrigin = nextParsed.origin !== prevParsed.origin;
    if (crossOrigin && !["GET", "HEAD"].includes(String(method).toUpperCase()) && result.status !== 303) {
      throw new Error(`安全拦截：拒绝将含请求体的 ${method} 请求跨源重定向至 ${nextParsed.origin}。`);
    }
    const nextHeaders = crossOrigin ? stripAuthHeaders(headers) : { ...headers };
    const nextMethod = result.status === 303 ? "GET" : method;
    const nextBody = result.status === 303 || crossOrigin ? null : body;
    return proxyFetch(nextParsed.toString(), {
      method: nextMethod,
      headers: nextHeaders,
      body: nextBody,
      timeoutMs,
      responseTimeout,
      _startedAt,
      maxBytes,
      httpsOnly,
      allowedHostPattern,
      signal,
      _redirects: _redirects + 1,
    });
  }

  return {
    ok: result.ok,
    status: result.status,
    headers: result.headers,
    buffer: result.buffer,
    text: () => result.buffer.toString("utf8"),
    json: () => JSON.parse(result.buffer.toString("utf8")),
  };
}
