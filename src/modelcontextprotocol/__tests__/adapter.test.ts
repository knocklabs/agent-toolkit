import { APIError as ManagementError } from "@knocklabs/mgmt";
import { APIError } from "@knocklabs/node";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createKnockClient } from "../../lib/knock-client.js";
import { KnockTool } from "../../lib/knock-tool.js";
import { KnockMcpServer } from "../adapter.js";

const knock = createKnockClient({ serviceToken: "test" });

function makeTool(run: () => Promise<unknown>) {
  return KnockTool({
    method: "test_tool",
    name: "Test tool",
    description: "Return a test result",
    execute: () => run,
  });
}

async function callTool(tool: KnockTool) {
  vi.stubGlobal("PACKAGE_VERSION", "0.0.0");
  const server = new KnockMcpServer(knock, {}, [tool]);
  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return await client.callTool({ name: tool.method, arguments: {} });
  } finally {
    await client.close();
    await server.close();
  }
}

describe("MCP tool results", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    {
      thrown: new APIError(404, { details: "private" }, undefined, undefined),
      hint: "HTTP 404",
    },
    {
      thrown: new ManagementError(
        422,
        { message: "private" },
        undefined,
        undefined
      ),
      hint: "HTTP 422",
    },
    {
      thrown: Object.assign(new Error("No email channels found"), {
        details: "private",
      }),
      hint: "No email channels found",
    },
    { thrown: { details: "private" }, hint: "unknown error" },
  ])(
    "flags a failure and returns only the message ($hint)",
    async ({ thrown, hint }) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const tool = makeTool(async () => {
        throw thrown;
      });
      const result = await callTool(tool);
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        { type: "text", text: expect.stringContaining(hint) },
      ]);
      expect(JSON.stringify(result)).not.toContain("private");
    }
  );

  it.each([
    { value: "workflow-run-1" },
    { value: { message: "delivery status", error: "bounce" } },
    { value: null },
  ])("preserves successful JSON content ($value)", async ({ value }) => {
    const result = await callTool(makeTool(async () => value));
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([
      { type: "text", text: JSON.stringify(value) },
    ]);
  });

  it("preserves the original failure for non-MCP callers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("No email channels found");
    const tool = makeTool(async () => {
      throw error;
    });
    expect(await tool.bindExecute(knock, {})({})).toStrictEqual({
      message:
        "An error occurred with the call to the Knock API: No email channels found",
      error,
    });
  });
});
