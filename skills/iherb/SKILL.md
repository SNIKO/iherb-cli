---

name: iherb
description: Use the iherb CLI to research products in iHerb Australia's catalog, compare prices in AUD, and look up supplement labels or ingredients.
---

# iHerb

The `iherb` CLI is an unofficial, read-only research tool. It uses the Australian catalog and requires no iHerb account.

1. Run `iherb --help` to discover the installed commands. Run `iherb <command> --help`, or append `--help` to the full subcommand path, for arguments, flags, and defaults.
2. Request `--json` for structured results. Parse stdout as a JSON array when present and check the exit status and stderr. A failed batch can still return results from earlier lookups.
3. For product follow-ups, use the numeric iHerb product ID returned by the catalog. Ingredient and barcode searches require a local NIH label index. If a lookup hits a cooldown, use cached data where available and wait for the reported retry time before trying online again.

When reporting ingredients, include the label source and match confidence when available. NIH labels describe US formulations. Check Australian packaging or an Australian label when the local formulation matters.
