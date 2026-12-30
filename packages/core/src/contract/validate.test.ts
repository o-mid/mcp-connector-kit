import { describe, expect, it } from "vitest";
import { z } from "zod";
import { validateInput, validateUpstream } from "./validate.js";

const metrics = {
  increment: () => undefined,
  observe: () => undefined,
};

describe("validateUpstream", () => {
  it("counts fields the object schema strips", () => {
    const result = validateUpstream(
      z.object({ value: z.string() }),
      { value: "ok", extra: 1, nested: { keep: true } },
      { sourceId: "fixture", tool: "echo", metrics },
    );
    expect(result.data).toEqual({ value: "ok" });
    expect(result.unknownFieldCount).toBe(2);
  });

  it("counts nested stripped keys", () => {
    const result = validateUpstream(
      z.object({ item: z.object({ id: z.number() }) }),
      { item: { id: 1, label: "x" } },
      { sourceId: "fixture", tool: "echo", metrics },
    );
    expect(result.unknownFieldCount).toBe(1);
  });

  it("does not count keys kept by a record schema", () => {
    const result = validateUpstream(
      z.record(z.unknown()),
      { title: "MCP", extra: true },
      { sourceId: "wikipedia", tool: "wiki_summary", metrics },
    );
    expect(result.unknownFieldCount).toBe(0);
  });
});

describe("validateInput", () => {
  it("rejects a non-object payload for an object schema", () => {
    expect(() => validateInput(z.object({ query: z.string() }), "nope", "wikipedia")).toThrow(
      /invalid|expected|object/i,
    );
  });
});
