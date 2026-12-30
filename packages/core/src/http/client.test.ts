import { MockAgent } from "undici";
import { describe, expect, it } from "vitest";
import { ConnectorError } from "../errors.js";
import { createSourceHttp } from "./client.js";

declare global {
  var __MCK_MOCK_AGENT__: MockAgent | undefined;
}

function mockAgent(): MockAgent {
  const agent = globalThis.__MCK_MOCK_AGENT__;
  if (!agent) throw new Error("MockAgent missing from vitest network guard");
  return agent;
}

function client(concurrency = 1, baseUrls = ["https://example.com"]) {
  return createSourceHttp({
    sourceId: "demo",
    baseUrls,
    userAgent: "mck-test",
    limits: { rps: 100, burst: 100, concurrency, timeoutMs: 2000 },
    maxResponseBytes: 1024 * 1024,
  });
}

function headerValue(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const raw = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(raw) ? raw[0] : raw;
}

describe("createSourceHttp", () => {
  it("follows an allowlisted redirect without waiting on a second semaphore slot", async () => {
    const pool = mockAgent().get("https://example.com");
    pool.intercept({ path: "/redir", method: "GET" }).reply(302, "", {
      headers: { location: "https://example.com/ok" },
    });
    pool.intercept({ path: "/ok", method: "GET" }).reply(200, JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json" },
    });

    const result = await client(1).get<{ ok: boolean }>("/redir");
    expect(result).toEqual({ ok: true });
  });

  it("rejects a redirect to a host outside the allowlist", async () => {
    mockAgent()
      .get("https://example.com")
      .intercept({ path: "/away", method: "GET" })
      .reply(302, "", { headers: { location: "https://evil.example/secret" } });

    await expect(client().get("/away")).rejects.toMatchObject({
      code: "blocked_host",
    });
  });

  it("fails a non-JSON body once as schema drift", async () => {
    mockAgent()
      .get("https://example.com")
      .intercept({ path: "/html", method: "GET" })
      .reply(200, "<html>nope</html>", { headers: { "content-type": "text/html" } });

    const started = Date.now();
    try {
      await client().get("/html");
      throw new Error("expected schema drift");
    } catch (err) {
      expect(err).toBeInstanceOf(ConnectorError);
      expect((err as ConnectorError).code).toBe("upstream_schema_changed");
      expect((err as ConnectorError).retryable).toBe(false);
      expect(Date.now() - started).toBeLessThan(700);
    }
  });

  it("blocks a URL whose host is not on the source allowlist", async () => {
    await expect(client().getUrl("https://evil.example/path")).rejects.toMatchObject({
      code: "blocked_host",
    });
  });

  it.each([301, 302, 303] as const)(
    "rewrites a POST to GET with no body after HTTP %s at concurrency 1",
    async (status) => {
      const pool = mockAgent().get("https://example.com");
      pool.intercept({ path: "/submit", method: "POST" }).reply(status, "", {
        headers: { location: "https://example.com/done" },
      });
      pool
        .intercept({
          path: "/done",
          method: "GET",
          headers: (headers) => headerValue(headers, "content-type") === undefined,
        })
        .reply(200, JSON.stringify({ ok: true, hop: status }), {
          headers: { "content-type": "application/json" },
        });

      const result = await client(1).post<{ ok: boolean; hop: number }>(
        "/submit",
        { q: "redirect" },
        { headers: { "content-type": "application/json", "x-api-key": "caller-key" } },
      );
      expect(result).toEqual({ ok: true, hop: status });
    },
  );

  it.each([307, 308] as const)(
    "keeps POST and body after HTTP %s at concurrency 1",
    async (status) => {
      const pool = mockAgent().get("https://example.com");
      pool.intercept({ path: "/submit", method: "POST" }).reply(status, "", {
        headers: { location: "https://example.com/done" },
      });
      pool
        .intercept({
          path: "/done",
          method: "POST",
          body: JSON.stringify({ q: "keep" }),
          headers: (headers) => headerValue(headers, "content-type") === "application/json",
        })
        .reply(200, JSON.stringify({ ok: true, hop: status }), {
          headers: { "content-type": "application/json" },
        });

      const result = await client(1).post<{ ok: boolean; hop: number }>("/submit", { q: "keep" });
      expect(result).toEqual({ ok: true, hop: status });
    },
  );

  it("drops caller headers when a redirect changes origin at concurrency 1", async () => {
    mockAgent()
      .get("https://example.com")
      .intercept({ path: "/from", method: "GET" })
      .reply(302, "", { headers: { location: "https://cdn.example.com/to" } });
    mockAgent()
      .get("https://cdn.example.com")
      .intercept({
        path: "/to",
        method: "GET",
        headers: (headers) => headerValue(headers, "x-api-key") === undefined,
      })
      .reply(200, JSON.stringify({ ok: true }), {
        headers: { "content-type": "application/json" },
      });

    const result = await client(1, ["https://example.com", "https://cdn.example.com"]).get<{
      ok: boolean;
    }>("/from", { headers: { "x-api-key": "caller-key" } });
    expect(result).toEqual({ ok: true });
  });

  it("keeps caller headers on a same-origin redirect at concurrency 1", async () => {
    const pool = mockAgent().get("https://example.com");
    pool.intercept({ path: "/from", method: "GET" }).reply(302, "", {
      headers: { location: "https://example.com/to" },
    });
    pool
      .intercept({
        path: "/to",
        method: "GET",
        headers: (headers) => headerValue(headers, "x-api-key") === "caller-key",
      })
      .reply(200, JSON.stringify({ ok: true }), {
        headers: { "content-type": "application/json" },
      });

    const result = await client(1).get<{ ok: boolean }>("/from", {
      headers: { "x-api-key": "caller-key" },
    });
    expect(result).toEqual({ ok: true });
  });
});
