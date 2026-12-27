---

name: iherb
description: Use the iherb CLI to research products by delivery country, compare prices, and look up supplement labels or ingredients.
---

# iHerb

The `iherb` CLI is an unofficial, read-only research tool that requires no iHerb account.

1. Run `iherb --help` to discover the installed commands. Run `iherb <command> --help`, or append `--help` to the full subcommand path, for arguments, flags, and defaults.
2. Request `--json` for structured results. Parse stdout as a JSON array when present and check the exit status and stderr. A failed batch can still return results from earlier lookups.
3. Use `--country <code>` when the delivery country is known. An unsupported code produces an error with the supported codes. When you omit the option, the CLI uses the system region and silently falls back to the US if it cannot determine a supported region. A Russian system region or `--country RU` uses Ukraine (`UA`, `UAH`). Product follow-ups use the numeric product ID and the country shown in the search results. Offline catalog data is specific to that country.
4. Ingredient and barcode searches require a local NIH label index. If a lookup hits a cooldown, use cached data where available and wait for the reported retry time before trying online again.

When reporting ingredients, include the label source and match confidence when available. The default iHerb label lookup uses Australian product pages. NIH labels describe US formulations. Check the packaging for the intended delivery country when the local formulation matters.
