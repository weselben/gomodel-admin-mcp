import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { startMock, startMcp } from "../tests/helpers.mjs";

describe("dispatch", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let mcp: Awaited<ReturnType<typeof startMcp>>;

  beforeAll(async () => {
    mock = await startMock();
    mcp = await startMcp({ GOMODEL_BASE_URL: mock.url });
  });

  afterAll(async () => {
    await mcp.close();
    await mock.close();
  });

  test("admin_usage with no operation lists all 8 ops", async () => {
    const result = await mcp.call("admin_usage");
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/^Operations of admin_usage:/);
    for (const op of [
      "get_usage_summary",
      "get_usage_daily",
      "get_usage_by_model",
      "get_usage_by_user_path",
      "get_usage_by_label",
      "get_usage_by_session",
      "get_usage_log",
      "get_token_throughput",
    ]) {
      expect(result.text).toContain(op);
    }
  });

  test("unknown operation returns isError with valid op name", async () => {
    const result = await mcp.call("admin_usage", { operation: "nope" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('unknown operation "nope"');
    expect(result.text).toContain("get_usage_summary");
  });

  test("field-level invalid params: required amount on upsert_budget", async () => {
    const result = await mcp.call("admin_governance_control", {
      operation: "upsert_budget",
      params: {},
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("invalid params for upsert_budget");
    expect(result.text).toContain("amount");
  });

  test("array params wrapped as {item:[...]} get a shape hint, not just a type error", async () => {
    const result = await mcp.call("admin_provider_control", {
      operation: "upsert_provider_credential",
      params: { name: "x", type: "chatgpt", api_keys: { item: ["sk_gom_TEST"] } },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("invalid params for upsert_provider_credential");
    expect(result.text).toContain("api_keys: Expected array, received object");
    expect(result.text).toContain("Received [redacted]");
    expect(result.text).not.toContain("sk_gom_TEST");
    expect(result.text).toContain("send the plain JSON array instead");
  });

  test("non-array wrong type on a sensitive field redacts the received value", async () => {
    const result = await mcp.call("admin_provider_control", {
      operation: "upsert_provider_credential",
      params: { name: "x", type: "chatgpt", api_keys: "oops" },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("api_keys: Expected array, received string");
    expect(result.text).toContain("Received [redacted]");
    expect(result.text).not.toContain("oops");
    expect(result.text).not.toContain("plain JSON array");
  });

  test("wrong-typed value under headers redacts the whole headers object", async () => {
    const result = await mcp.call("admin_mcp_servers_control", {
      operation: "upsert_mcp_server",
      params: {
        name: "x",
        url: "http://localhost:1234",
        headers: { Authorization: ["Bearer sk_test"] },
      },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("headers.Authorization: Expected string, received array");
    expect(result.text).toContain("Received [redacted]");
    expect(result.text).not.toContain("Bearer sk_test");
  });

  test("{item:[...]} on a string field gets a plain type error, no array hint", async () => {
    const result = await mcp.call("admin_governance_control", {
      operation: "upsert_budget",
      params: { amount: 1, scope: { item: ["x"] } },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("scope: Expected string, received object");
    expect(result.text).not.toContain("plain JSON array");
  });

  test("redaction covers nested index paths like api_keys.1", async () => {
    const result = await mcp.call("admin_provider_control", {
      operation: "upsert_provider_credential",
      params: { name: "x", type: "chatgpt", api_keys: ["ok", 42] },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("api_keys.1: Expected string, received number");
    expect(result.text).toContain("Received [redacted]");
    expect(result.text).not.toContain("42");
  });

  test("plain array params still validate and dispatch", async () => {
    const result = await mcp.call("admin_provider_control", {
      operation: "upsert_provider_credential",
      params: { name: "e2e-array-test", type: "chatgpt", api_keys: ["sk_gom_TEST"] },
    });
    expect(result.isError).toBe(false);
  });

  test("strict unknown keys rejected", async () => {
    const result = await mcp.call("admin_governance_control", {
      operation: "upsert_budget",
      params: { amount: 1, bogus_key: "x" },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("bogus_key");
  });

  test("cache_bypass is stripped, not validated", async () => {
    const result = await mcp.call("admin_cache", {
      operation: "get_cache_overview",
      params: { cache_bypass: true },
    });
    expect(result.isError).toBe(false);
  });

  test("get_live_logs SSE returns events", async () => {
    const result = await mcp.call("admin_audit", {
      operation: "get_live_logs",
      params: { seconds: "1" },
    });
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/event: log|data:/);
  });

  test("path param op: get_workflow returns JSON", async () => {
    const result = await mcp.call("admin_workflows", {
      operation: "get_workflow",
      params: { id: "demo" },
    });
    expect(result.isError).toBe(false);
    JSON.parse(result.text);
  });

  test("get_media returns content type, size, and base64 bytes as JSON", async () => {
    const result = await mcp.call("admin_audit", {
      operation: "get_media",
      params: { id: "demo" },
    });
    expect(result.isError).toBe(false);
    const parsed = JSON.parse(result.text);
    expect(typeof parsed.content_type).toBe("string");
    expect(typeof parsed.size_bytes).toBe("number");
    expect(typeof parsed.base64).toBe("string");
    expect(Buffer.from(parsed.base64, "base64").length).toBe(parsed.size_bytes);
  });

  test("get_media rejects dot-segment ids instead of hitting the wrong endpoint", async () => {
    const result = await mcp.call("admin_audit", {
      operation: "get_media",
      params: { id: ".." },
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("invalid path parameter");
    // The normalized URL would have hit /admin (404), never the media route.
    expect(mock.requests.has("GET /admin")).toBe(false);
    expect(mock.requests.has("GET /admin/media/..")).toBe(false);
  });

  test("upsert_mcp_server forwards disallowed_user_paths in the request body", async () => {
    const result = await mcp.call("admin_mcp_servers_control", {
      operation: "upsert_mcp_server",
      params: {
        name: "path-guard",
        url: "http://localhost:1234",
        disallowed_user_paths: ["acme/*"],
      },
    });
    expect(result.isError).toBe(false);
    const sent = mock.requestBodies.find(
      (entry) => entry.method === "PUT" && entry.path === "/admin/mcp-servers",
    );
    expect(sent).toBeDefined();
    expect((sent!.body as { disallowed_user_paths?: unknown }).disallowed_user_paths).toEqual([
      "acme/*",
    ]);
  });

  test("get_model_metadata requires provider and model", async () => {
    const result = await mcp.call("admin_models", {
      operation: "get_model_metadata",
      params: {},
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("provider");
    expect(result.text).toContain("model");
  });

  test("upsert_provider_credential forwards proxy_url in the PUT body", async () => {
    const proxyUrl = "socks5://user:xxxxx@proxy.internal:1080";
    const result = await mcp.call("admin_provider_control", {
      operation: "upsert_provider_credential",
      params: { name: "proxied", type: "chatgpt", api_keys: ["sk_gom_TEST"], proxy_url: proxyUrl },
    });
    expect(result.isError).toBe(false);
    // Other tests in this file also PUT credentials; take the latest request.
    const sent = mock.requestBodies.findLast(
      (entry) => entry.method === "PUT" && entry.path === "/admin/provider-credentials",
    );
    if (!sent) throw new Error("no PUT /admin/provider-credentials request reached the mock");
    const body = sent.body as Record<string, unknown>;
    expect(body.proxy_url).toBe(proxyUrl);
    // Neighbouring optional fields stay absent when not supplied.
    expect("base_url" in body).toBe(false);
  });

  test("upsert_provider_credential forwards an array proxy_url and billing fields", async () => {
    const proxyUrls = ["socks5://user:xxxxx@proxy-a.internal:1080", ""];
    const mark = mock.requestBodies.length;
    const result = await mcp.call("admin_provider_control", {
      operation: "upsert_provider_credential",
      params: {
        name: "proxied-keys",
        type: "openai",
        api_keys: ["sk_gom_TEST_A", "sk_gom_TEST_B"],
        proxy_url: proxyUrls,
        models_mode: "merge",
        billable: false,
      },
    });
    expect(result.isError).toBe(false);
    const sent = mock.requestBodies
      .slice(mark)
      .filter((r) => r.method === "PUT" && r.path === "/admin/provider-credentials")
      .at(-1);
    expect(sent).toBeDefined();
    expect(sent!.body).toMatchObject({
      name: "proxied-keys",
      proxy_url: proxyUrls,
      models_mode: "merge",
      billable: false,
    });
  });

  test("upsert_budget forwards the nested budget_key window", async () => {
    const mark = mock.requestBodies.length;
    const result = await mcp.call("admin_governance_control", {
      operation: "upsert_budget",
      params: {
        scope: "user_path",
        user_path: "/team/alpha",
        budget_key: { period: "daily" },
        amount: 10,
      },
    });
    expect(result.isError).toBe(false);
    const sent = mock.requestBodies
      .slice(mark)
      .filter((r) => r.method === "PUT" && r.path === "/admin/budgets")
      .at(-1);
    expect(sent).toBeDefined();
    // The admin API reads the window from budget_key and rejects a request
    // without one, so it has to travel as the nested object.
    expect(sent!.body).toMatchObject({
      scope: "user_path",
      user_path: "/team/alpha",
      budget_key: { period: "daily" },
      amount: 10,
    });
  });

  test("reset_budget sends the period window flat", async () => {
    const mark = mock.requestBodies.length;
    const result = await mcp.call("admin_governance_control", {
      operation: "reset_budget",
      params: { scope: "user_path", user_path: "/team/alpha", period: "daily" },
    });
    expect(result.isError).toBe(false);
    const sent = mock.requestBodies
      .slice(mark)
      .filter((r) => r.method === "POST" && r.path === "/admin/budgets/reset-one")
      .at(-1);
    expect(sent).toBeDefined();
    // The reset request spells the period flat rather than under budget_key.
    expect(sent!.body).toMatchObject({ scope: "user_path", user_path: "/team/alpha", period: "daily" });
  });

  test("upsert_budget forwards alert thresholds and billed cost basis", async () => {
    const mark = mock.requestBodies.length;
    const result = await mcp.call("admin_governance_control", {
      operation: "upsert_budget",
      params: {
        scope: "provider",
        subject: "demo-provider",
        amount: 25,
        cost_basis: "billed",
        alert_thresholds: [50, 80, 100],
      },
    });
    expect(result.isError).toBe(false);
    const sent = mock.requestBodies
      .slice(mark)
      .filter((r) => r.method === "PUT" && r.path === "/admin/budgets")
      .at(-1);
    expect(sent).toBeDefined();
    expect(sent!.body).toMatchObject({
      scope: "provider",
      subject: "demo-provider",
      amount: 25,
      cost_basis: "billed",
      alert_thresholds: [50, 80, 100],
    });
  });

  test("get_model_metadata with provider and model returns JSON", async () => {
    const result = await mcp.call("admin_models", {
      operation: "get_model_metadata",
      params: { provider: "demo-provider", model: "demo-model" },
    });
    expect(result.isError).toBe(false);
    JSON.parse(result.text);
    // The mock only checks non-empty values, so verify the actual query sent
    // to the gateway — swapped provider/model must not pass.
    const sent = mock.requestUrls.find((line) => line.startsWith("GET /admin/models/metadata"));
    expect(sent).toContain("provider=demo-provider");
    expect(sent).toContain("model=demo-model");
  });

  test("upsert_virtual_model forwards routing fields on the wire", async () => {
    // Snapshot before the call: requestBodies accumulates for the whole
    // beforeAll, so slicing from here keeps this test independent of which
    // other tests in the file have already issued a PUT.
    const mark = mock.requestBodies.length;
    const result = await mcp.call("admin_virtual_models", {
      operation: "upsert_virtual_model",
      params: {
        source: "demo-routed",
        targets: [
          { provider: "demo-provider", model: "demo-model", weight: 2 },
          { provider: "demo-provider", model: "demo-model-2" },
        ],
        strategy: "plugin",
        strategy_plugin: "weighted_by_label",
        strategy_config: { label: "tier", weights: { tier: { gold: 3 } } },
        session_affinity: true,
        failover: false,
        slowdown: 0,
      },
    });
    expect(result.isError).toBe(false);

    const sent = mock.requestBodies
      .slice(mark)
      .filter((r) => r.method === "PUT" && r.path === "/admin/virtual-models")
      .at(-1);
    expect(sent).toBeDefined();
    // Asserted on the recorded request body, not the tool's return text: the
    // mock synthesizes its own response payload.
    expect(sent!.body).toEqual({
      source: "demo-routed",
      targets: [
        { provider: "demo-provider", model: "demo-model", weight: 2 },
        { provider: "demo-provider", model: "demo-model-2" },
      ],
      strategy: "plugin",
      strategy_plugin: "weighted_by_label",
      // strategy_config is free-form and must pass through unflattened.
      strategy_config: { label: "tier", weights: { tier: { gold: 3 } } },
      session_affinity: true,
      failover: false,
      slowdown: 0,
    });
  });

  test("upsert_virtual_model forwards per-row timeouts and target meta", async () => {
    const mark = mock.requestBodies.length;
    const result = await mcp.call("admin_virtual_models", {
      operation: "upsert_virtual_model",
      params: {
        source: "demo-timeouts",
        targets: [
          { provider: "demo-provider", model: "demo-model", meta: { region: "eu" } },
        ],
        timeout: 120,
        response_header_timeout: 15,
      },
    });
    expect(result.isError).toBe(false);
    const sent = mock.requestBodies
      .slice(mark)
      .filter((r) => r.method === "PUT" && r.path === "/admin/virtual-models")
      .at(-1);
    expect(sent).toBeDefined();
    expect(sent!.body).toMatchObject({
      source: "demo-timeouts",
      targets: [{ provider: "demo-provider", model: "demo-model", meta: { region: "eu" } }],
      timeout: 120,
      response_header_timeout: 15,
    });
  });

  test("upsert_virtual_model body carries no keys the caller omitted", async () => {
    const mark = mock.requestBodies.length;
    const result = await mcp.call("admin_virtual_models", {
      operation: "upsert_virtual_model",
      params: { source: "demo-plain", target_model: "openai/gpt-4o" },
    });
    expect(result.isError).toBe(false);

    const sent = mock.requestBodies
      .slice(mark)
      .filter((r) => r.method === "PUT" && r.path === "/admin/virtual-models")
      .at(-1);
    // Absent routing fields must stay absent so the gateway keeps its own
    // defaults — pick() drops only undefined, it must not inject nulls.
    expect(sent!.body).toEqual({
      source: "demo-plain",
      target_model: "openai/gpt-4o",
    });
  });
});
