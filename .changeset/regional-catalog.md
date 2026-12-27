---
"iherb-cli": minor
---

Search, view details, and compare products by delivery country with `--country`. Unsupported codes return an error listing the supported countries. When the option is omitted, the CLI uses the system region and silently falls back to the US if it cannot detect a supported region.

Catalog results show the effective country and currency. Offline catalog entries are specific to each market. Use `--country AU --offline` to access existing Australian cache entries.
