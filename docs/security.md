# Security

- Upstream hosts must match each source `baseUrls` (SSRF guard).
- `MCK_WEB_READER_ALLOWLIST` must list full `http://` or `https://` URLs. A bare hostname throws at gateway boot.
- Tools are read-only; no write operations are exposed.
- Optional `MCK_API_KEYS` bearer auth on HTTP `/mcp`.
- Logs must not include secrets; redact sensitive query parameters in production configs.
