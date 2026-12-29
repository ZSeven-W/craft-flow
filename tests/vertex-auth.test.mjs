import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERTEX_MOD = pathToFileURL(path.join(ROOT, "src", "engines", "vertex-auth.mjs")).href;

function runInIsolatedEnv(scriptBody, extraEnv = {}) {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "cf-vertex-home-"));
  const env = {
    PATH: process.env.PATH,
    HOME: tmpHome,
    USERPROFILE: tmpHome,
    TMPDIR: tmpHome,
    ...extraEnv,
  };
  const code = `
    import fs from "node:fs";
    import path from "node:path";
    import crypto from "node:crypto";
    import assert from "node:assert/strict";
    import * as vertex from ${JSON.stringify(VERTEX_MOD)};
    const HOME_DIR = ${JSON.stringify(tmpHome)};
    ${scriptBody}
  `;
  try {
    return execFileSync(process.execPath, ["--input-type=module", "-e", code], {
      cwd: ROOT,
      env,
      encoding: "utf8",
      timeout: 30_000,
    }).trim();
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

test("vertex-auth: URL builders and fail-closed project/location validation", () => {
  runInIsolatedEnv(`
    assert.equal(vertex.normalizeVertexLocation(""), "global");
    assert.equal(vertex.normalizeVertexLocation("US-CENTRAL1"), "us-central1");
    assert.throws(() => vertex.normalizeVertexLocation("bad location!"), /无效/);
    assert.throws(() => vertex.normalizeVertexLocation("us_central1"), /无效/);

    assert.equal(vertex.validateVertexProjectId("my-valid-project-123"), "my-valid-project-123");
    assert.equal(vertex.validateVertexProjectId("123456789012"), "123456789012");
    assert.equal(vertex.validateVertexProjectId(""), "");
    assert.throws(() => vertex.validateVertexProjectId("ab"), /无效/);
    assert.throws(() => vertex.validateVertexProjectId("bad/project"), /无效/);

    assert.equal(vertex.buildVertexHost("global"), "https://aiplatform.googleapis.com");
    assert.equal(vertex.buildVertexHost("us-central1"), "https://us-central1-aiplatform.googleapis.com");
    assert.equal(vertex.buildVertexHost("global", "http://127.0.0.1:9999///"), "http://127.0.0.1:9999");

    assert.equal(
      vertex.buildVertexModelUrl({ projectId: "demo-proj-01", location: "global", model: "gemini-2.5-flash" }),
      "https://aiplatform.googleapis.com/v1/projects/demo-proj-01/locations/global/publishers/google/models/gemini-2.5-flash:generateContent"
    );
    assert.equal(
      vertex.buildVertexInteractionsUrl({ projectId: "demo-proj-01", location: "us-central1" }),
      "https://us-central1-aiplatform.googleapis.com/v1beta1/projects/demo-proj-01/locations/us-central1/interactions"
    );
    assert.throws(() => vertex.buildVertexModelUrl({ projectId: "", model: "gemini-2.5-flash" }), /Project ID/);
    assert.throws(() => vertex.buildVertexInteractionsUrl({ projectId: "" }), /Project ID/);
  `);
});

test("vertex-auth: ADC precedence and inspectVertexAdcStatus fail-closed checks", () => {
  runInIsolatedEnv(`
    const userAdc = vertex.resolveUserOauthAdcPath();
    const envAdc = path.join(HOME_DIR, "env-sa.json");
    fs.writeFileSync(envAdc, JSON.stringify({ type: "service_account", project_id: "env-proj-123" }));

    // When user ADC does NOT exist, auto falls back to GOOGLE_APPLICATION_CREDENTIALS
    process.env.GOOGLE_APPLICATION_CREDENTIALS = envAdc;
    assert.equal(vertex.resolveAdcFilePath(), envAdc);

    // When user ADC EXISTS, auto prefers user OAuth ADC over GOOGLE_APPLICATION_CREDENTIALS
    fs.mkdirSync(path.dirname(userAdc), { recursive: true });
    fs.writeFileSync(userAdc, JSON.stringify({
      type: "authorized_user",
      client_id: "cid",
      client_secret: "csec",
      refresh_token: "rtok",
      quota_project_id: "user-proj-123",
    }));
    assert.equal(vertex.resolveAdcFilePath(), userAdc);
    assert.equal(vertex.resolveAdcFilePath({ preference: "env_adc" }), envAdc);
    assert.equal(vertex.resolveAdcFilePath({ preference: "user_oauth" }), userAdc);

    const statusOk = vertex.inspectVertexAdcStatus();
    assert.equal(statusOk.ready, true);
    assert.equal(statusOk.projectId, "user-proj-123");
    assert.equal(statusOk.credentialType, "authorized_user");

    // Missing project ID => ready:false with warning
    fs.writeFileSync(userAdc, JSON.stringify({
      type: "authorized_user",
      client_id: "cid",
      client_secret: "csec",
      refresh_token: "rtok",
    }));
    const noProj = vertex.inspectVertexAdcStatus();
    assert.equal(noProj.ready, false);
    assert.match(noProj.warning, /Project ID/);

    // Malformed JSON ADC => ready:false with read error warning
    fs.writeFileSync(userAdc, "{not-valid-json");
    const badJson = vertex.inspectVertexAdcStatus();
    assert.equal(badJson.ready, false);
    assert.match(badJson.warning, /失败/);

    // Missing ADC file => getVertexAccessToken fails closed
    fs.rmSync(userAdc, { force: true });
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    await assert.rejects(() => vertex.getVertexAccessToken(), /未检测到本机 Google OAuth/);
  `);
});

test("vertex-auth: service account JWT signing with ephemeral RSA key, token caching, and error handling", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const requests = [];
  let mode = "ok";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, body });
      if (mode === "fail") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_grant", error_description: "expired key" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ access_token: `tok_${requests.length}`, expires_in: 3600 }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const tokenUrl = `http://127.0.0.1:${port}/token`;

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "cf-vertex-jwt-"));
  try {
    const saPath = path.join(tmpHome, "sa.json");
    fs.writeFileSync(saPath, JSON.stringify({
      type: "service_account",
      project_id: "test-proj-001",
      client_email: "svc@test-proj-001.iam.gserviceaccount.com",
      private_key: privateKey,
    }));

    const prevHome = process.env.HOME;
    const prevCred = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const prevPref = process.env.CRAFT_FLOW_VERTEX_CREDENTIAL_SOURCE;
    process.env.HOME = tmpHome;
    process.env.GOOGLE_APPLICATION_CREDENTIALS = saPath;
    process.env.CRAFT_FLOW_VERTEX_CREDENTIAL_SOURCE = "env_adc";

    const vertex = await import(VERTEX_MOD);
    vertex.clearVertexTokenCache();
    try {
      const t1 = await vertex.getVertexAccessToken({ tokenEndpointOverride: tokenUrl });
      assert.equal(t1.accessToken, "tok_1");
      assert.equal(t1.quotaProjectId, "test-proj-001");
      assert.equal(requests.length, 1);

      // Verify RS256 JWT assertion signature and claims using the ephemeral public key
      const params = new URLSearchParams(requests[0].body);
      assert.equal(params.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
      const assertion = params.get("assertion");
      const [hB64, pB64, sigB64] = assertion.split(".");
      assert.ok(hB64 && pB64 && sigB64, "assertion must be a 3-part JWT");
      const header = JSON.parse(Buffer.from(hB64, "base64url").toString("utf8"));
      const claims = JSON.parse(Buffer.from(pB64, "base64url").toString("utf8"));
      assert.equal(header.alg, "RS256");
      assert.equal(header.typ, "JWT");
      assert.equal(claims.iss, "svc@test-proj-001.iam.gserviceaccount.com");
      assert.equal(claims.scope, "https://www.googleapis.com/auth/cloud-platform");
      assert.ok(claims.exp - claims.iat === 3600);
      const validSig = crypto.verify(
        "RSA-SHA256",
        Buffer.from(`${hB64}.${pB64}`),
        publicKey,
        Buffer.from(sigB64, "base64url")
      );
      assert.equal(validSig, true, "JWT signature must verify with ephemeral RSA public key");

      // Second call must hit in-memory token cache (no second HTTP request)
      const t2 = await vertex.getVertexAccessToken({ tokenEndpointOverride: tokenUrl });
      assert.equal(t2.accessToken, "tok_1");
      assert.equal(requests.length, 1);

      // Clearing cache forces a fresh token exchange
      vertex.clearVertexTokenCache();
      const t3 = await vertex.getVertexAccessToken({ tokenEndpointOverride: tokenUrl });
      assert.equal(t3.accessToken, "tok_2");
      assert.equal(requests.length, 2);

      // Non-2xx token error fails closed with descriptive message
      vertex.clearVertexTokenCache();
      mode = "fail";
      await assert.rejects(
        () => vertex.getVertexAccessToken({ tokenEndpointOverride: tokenUrl }),
        /401.*expired key/
      );
    } finally {
      vertex.clearVertexTokenCache();
      process.env.HOME = prevHome;
      if (prevCred === undefined) delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
      else process.env.GOOGLE_APPLICATION_CREDENTIALS = prevCred;
      if (prevPref === undefined) delete process.env.CRAFT_FLOW_VERTEX_CREDENTIAL_SOURCE;
      else process.env.CRAFT_FLOW_VERTEX_CREDENTIAL_SOURCE = prevPref;
    }
  } finally {
    server.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
