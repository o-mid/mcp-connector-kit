import { createDefaultCache, createSourceRegistry } from "@mck/core";
import { fixtureSource } from "@mck/source-fixture";
import { prepareMcpHttpE2eNetwork } from "@mck/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { startHttpApp } from "./http-app.js";

beforeAll(() => {
  prepareMcpHttpE2eNetwork();
});

async function withApp(
  run: (port: number) => Promise<void>,
  opts?: { apiKeys?: string[] },
): Promise<void> {
  const registry = createSourceRegistry([fixtureSource], { cache: createDefaultCache() });
  const app = await startHttpApp({
    registry,
    port: 0,
    ...(opts?.apiKeys ? { apiKeys: opts.apiKeys } : {}),
  });
  try {
    await run(app.port);
  } finally {
    await app.close();
  }
}

describe("HTTP app request handling", () => {
  it("returns 400 for a malformed JSON body", async () => {
    await withApp(async (port) => {
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_json" });
    });
  });

  it("accepts GET and DELETE on /mcp instead of 404", async () => {
    await withApp(async (port) => {
      const get = await fetch(`http://127.0.0.1:${port}/mcp`, {
        headers: { accept: "text/event-stream" },
      });
      expect(get.status).toBe(400);
      expect(await get.json()).toEqual({ error: "missing_session" });

      const del = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "DELETE" });
      expect(del.status).toBe(400);
      expect(await del.json()).toEqual({ error: "missing_session" });
    });
  });

  it("keeps GET /mcp behind API key auth", async () => {
    await withApp(
      async (port) => {
        const res = await fetch(`http://127.0.0.1:${port}/mcp`);
        expect(res.status).toBe(401);
      },
      { apiKeys: ["secret"] },
    );
  });
});
