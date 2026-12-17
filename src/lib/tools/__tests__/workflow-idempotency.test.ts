import { Knock } from "@knocklabs/node";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { KnockClient } from "../../knock-client.js";
import { workflowAsTool } from "../workflows-as-tools.js";
import { workflows } from "../workflows.js";

const cases = [
  {
    name: "trigger_workflow",
    tool: workflows.triggerWorkflow,
    input: { workflowKey: "welcome", recipients: ["user_1"] },
  },
  {
    name: "generated workflow tool",
    tool: workflowAsTool({
      key: "welcome",
      name: "Welcome",
      description: "",
      trigger_data_json_schema: null,
    } as never),
    input: { recipients: ["user_1"] },
  },
];

// A local model of Knock's documented successful-response cache. The real SDK
// constructs requests; this fetch replacement inspects their headers and body.
// No live Knock API calls or notification deliveries are made.
function createApiFixture(dropFirstResponse = false) {
  const records = new Map<string, { body: string; workflow_run_id: string }>();
  const requests: { key: string | null; body: Record<string, unknown> }[] = [];
  let effects = 0;

  const createClient = () => {
    const publicClient = new Knock({
      apiKey: "sk_test_not_a_real_key",
      maxRetries: 0,
      fetch: async (input, init) => {
        const request = new globalThis.Request(input, init);
        const key = request.headers.get("Idempotency-Key");
        const body = await request.text();
        requests.push({ key, body: JSON.parse(body) });

        const previous = key ? records.get(key) : undefined;
        if (previous && previous.body !== body) {
          return globalThis.Response.json(
            { message: "Idempotency key reused with different parameters" },
            { status: 409 }
          );
        }

        const result = previous ?? {
          body,
          workflow_run_id: `run_${++effects}`,
        };
        if (key) records.set(key, result);

        if (dropFirstResponse && requests.length === 1) {
          throw new TypeError("Response lost after workflow was triggered");
        }

        return globalThis.Response.json({
          workflow_run_id: result.workflow_run_id,
        });
      },
    });
    return {
      publicApi: vi.fn().mockResolvedValue(publicClient),
    } as unknown as KnockClient;
  };

  return { createClient, requests, effectCount: () => effects };
}

afterEach(() => vi.restoreAllMocks());

describe.each(cases)("$name idempotency", ({ tool, input }) => {
  const parse = (extra: Record<string, unknown> = {}) =>
    tool.parameters!.parse({ ...input, ...extra });

  it("exposes a nonempty key of at most 255 characters, without requiring it", () => {
    expect(parse()).not.toHaveProperty("idempotencyKey");
    expect(parse({ idempotencyKey: "operation-1" }).idempotencyKey).toBe(
      "operation-1"
    );
    expect(() => parse({ idempotencyKey: "" })).toThrow();
    expect(() => parse({ idempotencyKey: "x".repeat(256) })).toThrow();
    expect(
      parse({ idempotencyKey: "x".repeat(255) }).idempotencyKey
    ).toHaveLength(255);
  });

  it("sends the caller's key as a header, not as workflow data", async () => {
    const api = createApiFixture();
    const result = await tool.bindExecute(
      api.createClient(),
      {}
    )(parse({ idempotencyKey: "order-123:welcome", data: { orderId: "123" } }));

    expect(result).toBe("run_1");
    expect(api.requests).toEqual([
      {
        key: "order-123:welcome",
        body: { recipients: ["user_1"], data: { orderId: "123" } },
      },
    ]);
  });

  it("recovers a lost response with the same key through a fresh SDK client", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = createApiFixture(true);
    const args = parse({ idempotencyKey: "operation-1" });

    const first = await tool.bindExecute(api.createClient(), {})(args);
    expect(first).toHaveProperty("error");
    expect(api.effectCount()).toBe(1);

    // Recreate the SDK client; recovery must not depend on its in-memory state.
    const recovered = await tool.bindExecute(api.createClient(), {})(args);
    expect(recovered).toBe("run_1");
    expect(api.requests.map(({ key }) => key)).toEqual([
      "operation-1",
      "operation-1",
    ]);
    expect(api.effectCount()).toBe(1);
  });

  it("forwards the same key on changed arguments so the API can reject them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = createApiFixture();
    const run = tool.bindExecute(api.createClient(), {});
    await run(parse({ idempotencyKey: "operation-1", data: { value: 1 } }));
    const conflict = await run(
      parse({ idempotencyKey: "operation-1", data: { value: 2 } })
    );

    expect(conflict).toHaveProperty("error.status", 409);
    expect(api.effectCount()).toBe(1);
  });

  it("keeps intentional identical notifications distinct when keys differ", async () => {
    const api = createApiFixture();
    const run = tool.bindExecute(api.createClient(), {});

    expect(await run(parse({ idempotencyKey: "operation-1" }))).toBe("run_1");
    expect(await run(parse({ idempotencyKey: "operation-2" }))).toBe("run_2");
    expect(api.effectCount()).toBe(2);
  });

  it("continues to accept calls without a key", async () => {
    const api = createApiFixture();
    expect(await tool.bindExecute(api.createClient(), {})(parse())).toBe(
      "run_1"
    );
    expect(api.requests[0].body).toEqual({ recipients: ["user_1"] });
  });
});
