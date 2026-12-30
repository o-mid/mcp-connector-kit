import { describe, expect, it } from "vitest";
import { parseAllowlist } from "./api.js";

describe("parseAllowlist", () => {
  it("defaults to the example origin when unset", () => {
    expect(parseAllowlist(undefined)).toEqual(["https://example.com"]);
  });

  it("keeps http(s) origins and drops path and query", () => {
    expect(parseAllowlist("https://docs.github.com/en, http://localhost:8080/x")).toEqual([
      "https://docs.github.com",
      "http://localhost:8080",
    ]);
  });

  it("rejects a non-URL entry", () => {
    expect(() => parseAllowlist("not-a-url")).toThrow(/Invalid web reader allowlist entry/);
  });

  it("rejects a bare hostname", () => {
    expect(() => parseAllowlist("example.com")).toThrow(/Invalid web reader allowlist entry/);
  });

  it("rejects a non-http scheme", () => {
    expect(() => parseAllowlist("javascript:alert(1)")).toThrow(/http\(s\)/);
  });
});
