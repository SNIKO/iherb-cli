# iherb-cli

## 0.3.0

### Minor Changes

- aa0c8f1: Search, view details, and compare products by delivery country with `--country`. Unsupported codes return an error listing the supported countries. When the option is omitted, the CLI uses the system region and silently falls back to the US if it cannot detect a supported region.

  Catalog results show the effective country and currency. Offline catalog entries are specific to each market. Use `--country AU --offline` to access existing Australian cache entries.

## 0.2.0

### Minor Changes

- 44a8b1e: Use Commander to generate help for every command and subcommand, and add an iHerb skill that guides AI agents to the installed CLI's help.

  Put command-specific flags after the command they belong to, such as `iherb search --limit 5 "vitamin c"`.

## 0.1.1

### Patch Changes

- 84d6ad4: Use Bun and Biome for development and automate npm releases with Changesets.
