import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mockHttpJson, replayToolContract, ToolContract } from "@mck/testing";
import { MockAgent, setGlobalDispatcher } from "undici";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createGatewayRegistry } from "./index.js";
import { loadConfig } from "./config.js";
import { resolveSources } from "./sources.js";
import { TRUST_TIER_SOURCES } from "./tier.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function paidRegistry() {
  return createGatewayRegistry(
    loadConfig({
      MCK_SOURCE_PROFILE: "trust",
      MCK_SKU: "paid",
      MCK_WEB_READER_ALLOWLIST: "https://example.com",
      LOG_LEVEL: "silent",
    }),
  );
}

function listContractFiles(): string[] {
  const files: string[] = [];
  for (const sourceId of TRUST_TIER_SOURCES) {
    const dir = path.join(repoRoot, "sources", sourceId, "fixtures");
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.filter((f) => f.endsWith(".contract.json"))) {
      files.push(path.join(dir, name));
    }
  }
  return files;
}

function resetMockAgent(): void {
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  globalThis.__MCK_MOCK_AGENT__ = agent;
}

beforeAll(() => {
  process.env.BRAVE_API_KEY = process.env.BRAVE_API_KEY ?? "eval-dummy-key";
  process.env.EXA_API_KEY = process.env.EXA_API_KEY ?? "eval-dummy-key";
  process.env.TAVILY_API_KEY = process.env.TAVILY_API_KEY ?? "eval-dummy-key";
});

declare global {
  var __MCK_MOCK_AGENT__: MockAgent | undefined;
}

describe("offline MCP tool eval", () => {
  beforeEach(() => {
    resetMockAgent();
  });

  it("loads every trust-tier source and exposes named tools", () => {
    const registry = paidRegistry();
    const names = registry.listToolNames();
    expect(names).toContain("fixture.echo");
    expect(names).toContain("wikipedia.wiki_search");
    expect(names).toContain("github.search_repositories");
    expect(names).toContain("web-reader.fetch_page");
    for (const sourceId of TRUST_TIER_SOURCES) {
      expect(names.some((name) => name.startsWith(`${sourceId}.`))).toBe(true);
    }
  });

  it("rejects a non-object payload for every registered tool", async () => {
    const registry = paidRegistry();
    for (const tool of registry.listTools()) {
      const result = await registry.callTool(tool.qualifiedName, "not-an-object");
      expect(result.ok, tool.qualifiedName).toBe(false);
      if (!result.ok) {
        expect(result.error.code, tool.qualifiedName).toBe("invalid_input");
      }
    }
  });

  it("returns invalid_input for an unknown tool name", async () => {
    const registry = paidRegistry();
    const result = await registry.callTool("wikipedia.does_not_exist", {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_input");
      expect(result.error.message).toMatch(/Unknown tool/);
    }
  });

  it("maps fixture failure modes to stable error codes", async () => {
    const registry = paidRegistry();
    const rate = await registry.callTool("fixture.echo", {
      message: "x",
      simulate: "rate_limit",
    });
    expect(rate.ok).toBe(false);
    if (!rate.ok) {
      expect(rate.error.code).toBe("upstream_rate_limited");
      expect(rate.error.retryable).toBe(true);
    }

    const timeout = await registry.callTool("fixture.echo", {
      message: "x",
      simulate: "timeout",
    });
    expect(timeout.ok).toBe(false);
    if (!timeout.ok) expect(timeout.error.code).toBe("upstream_timeout");

    const drift = await registry.callTool("fixture.echo", {
      message: "x",
      simulate: "schema_drift",
    });
    expect(drift.ok).toBe(false);
    if (!drift.ok) expect(drift.error.code).toBe("upstream_schema_changed");
  });

  it("replays every recorded contract fixture offline", async () => {
    const sources = resolveSources([...TRUST_TIER_SOURCES], {
      webReaderAllowlist: ["https://example.com"],
    });
    const byId = new Map(sources.map((source) => [source.id, source]));
    const files = listContractFiles();
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const doc = ToolContract.parse(JSON.parse(readFileSync(file, "utf8")) as unknown);
      const source = byId.get(doc.source);
      expect(source, file).toBeDefined();
      if (!source) continue;
      resetMockAgent();
      const result = await replayToolContract(source, doc);
      expect(result.ok, `${file}: ${result.ok ? "" : JSON.stringify(result.error)}`).toBe(true);
      if (result.ok && doc.output !== undefined) {
        expect(result.data, file).toEqual(doc.output);
      }
    }
  });

  it("fails wiki_search when upstream JSON no longer matches the schema", async () => {
    mockHttpJson({
      origin: "https://en.wikipedia.org",
      pathPrefix: "/w/api.php",
      body: { unexpected: true },
    });
    const registry = paidRegistry();
    const result = await registry.callTool("wikipedia.wiki_search", {
      query: "Model Context Protocol",
      limit: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("upstream_schema_changed");
  });

  it("blocks web-reader fetches outside the allowlist", async () => {
    const registry = paidRegistry();
    const result = await registry.callTool("web-reader.fetch_page", {
      url: "https://evil.example/secret",
      max_chars: 500,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("blocked_host");
  });
});
