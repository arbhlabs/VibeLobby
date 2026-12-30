import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askFree, freeOrder, freellmapiKey, providersStatus } from "../mcp/free-chain.mjs";

function keyFile() {
  const dir = mkdtempSync(join(tmpdir(), "vl-free-"));
  const file = join(dir, "freellmapi.key");
  writeFileSync(file, "freellmapi-test-key\n");
  return file;
}

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

test("freeOrder keeps only known providers and defaults to freellm,ollama", () => {
  assert.deepEqual(freeOrder({}), ["freellm", "ollama"]);
  assert.deepEqual(freeOrder({ VIBELOBBY_FREE_ORDER: "ollama, bogus , freellm" }), ["ollama", "freellm"]);
});

test("freellmapiKey reads env first, then the key file", () => {
  assert.equal(freellmapiKey({ FREELLMAPI_API_KEY: "  abc  " }), "abc");
  assert.equal(freellmapiKey({ FREELLMAPI_KEY_FILE: keyFile() }), "freellmapi-test-key");
});

test("askFree uses FreeLLMAPI first and reports the routed provider", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.Authorization, body: JSON.parse(init.body) });
    return json(
      { model: "kilo-auto/free", choices: [{ message: { role: "assistant", content: "READY" } }] },
      200,
      { "x-routed-via": "kilo/kilo-auto/free" },
    );
  };
  const env = { FREELLMAPI_KEY_FILE: keyFile() };
  const result = await askFree([{ role: "user", content: "hi" }], { env, fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:3001/v1/chat/completions");
  assert.equal(calls[0].auth, "Bearer freellmapi-test-key");
  assert.equal(calls[0].body.model, "auto");
  assert.equal(result.provider, "freellmapi");
  assert.equal(result.routedVia, "kilo/kilo-auto/free");
  assert.equal(result.text, "READY");
  assert.deepEqual(result.tried, [{ provider: "freellm", ok: true, ms: result.tried[0].ms }]);
});

test("askFree falls back to Ollama when FreeLLMAPI fails", async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes(":3001")) return json({ error: { message: "router down" } }, 503);
    return json({ model: "qwen2.5-coder:0.5b", message: { role: "assistant", content: "OK" } });
  };
  const env = { FREELLMAPI_KEY_FILE: keyFile() };
  const result = await askFree([{ role: "user", content: "hi" }], { env, fetchImpl });
  assert.equal(result.provider, "ollama");
  assert.equal(result.model, "qwen2.5-coder:0.5b");
  assert.equal(result.text, "OK");
  assert.equal(result.tried[0].provider, "freellm");
  assert.equal(result.tried[0].ok, false);
  assert.match(result.tried[0].error, /FreeLLMAPI HTTP 503/);
  assert.equal(result.tried[1].ok, true);
});

test("askFree reports every provider it tried when all fail", async () => {
  const fetchImpl = async () => json({}, 500);
  const env = { FREELLMAPI_KEY_FILE: keyFile() };
  await assert.rejects(
    () => askFree([{ role: "user", content: "hi" }], { env, fetchImpl }),
    (error) => {
      assert.match(error.message, /No free provider answered: freellm .*ollama/);
      assert.equal(error.tried.length, 2);
      return true;
    },
  );
});

test("providersStatus probes both providers without generating", async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/models")) {
      return json({ data: [{ id: "auto" }] });
    }
    return json({ models: [{ name: "qwen2.5-coder:0.5b" }] });
  };
  const env = { FREELLMAPI_KEY_FILE: keyFile(), VIBELOBBY_OLLAMA_MODEL: "qwen2.5-coder:0.5b" };
  const status = await providersStatus({ env, fetchImpl });
  assert.equal(status.providers.freellm.up, true);
  assert.equal(status.providers.ollama.up, true);
  assert.equal(status.providers.ollama.note, "model present");
});
