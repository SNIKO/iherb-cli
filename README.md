# iHerb CLI

Search iHerb Australia, compare products in AUD, and look up supplement ingredients and barcodes offline. The `iherb` command is unofficial and read-only. It runs in your terminal or from an AI agent without an iHerb account or an MCP server.

## Why use it?

- **Keep researching when iHerb rate-limits you.** Once synced, the local NIH supplement label database answers ingredient and barcode searches without contacting iHerb, even for products you’ve never looked up there. These lookups can’t trigger an iHerb HTTP 429.
- **Get more from each catalog request.** Search results include Australian prices, stock, ratings, and price per serving where available. Each search caches the entire fetched page and its product records, so you can revisit results and compare cached products with `--offline`.
- **Know where a label came from.** Product lookups can match local NIH records and report the source and match confidence. When you need another source, request the Australian iHerb product label, a Life Extension manufacturer label, or a TGA public summary for an AUST L or AUST R number.
- **Use the same CLI from your terminal and your agent.** Read results in the terminal or request a JSON array with `--json`. Use `--help` to discover the installed commands and options.

## Install the CLI

With Node.js 24 or later, install the `iherb-cli` package:

```sh
npm install --global iherb-cli
iherb --help
```

## Install the AI agent skill

Install the CLI first so your agent can run `iherb`. From the project where you use your agent, install the [iherb skill](skills/iherb/SKILL.md) and choose your agent when prompted:

```sh
npx skills add SNIKO/iherb-cli --skill iherb
```

Add `--global` to use the skill across projects. Then ask your agent to use `iherb` to research a supplement, compare products, or check a barcode.

## Sync the offline label database

Run `iherb database sync` to download and index the [NIH Dietary Supplement Label Database](https://dsld.od.nih.gov/api-guide). The download comes from NIH. Allow about 3 GB of free space during import. Use `database status` to check that the database is ready and see the label counts.

```sh
iherb database sync
iherb database status
iherb ingredients "magnesium bisglycinate" --limit 5 --offline
iherb ingredients 733739012890 --offline --json
```

Run `iherb database sync` again when you want to check for an updated archive. If you already have the NIH ZIP, import it without a network connection:

```sh
iherb database sync --file archive.zip --offline
```

NIH labels describe US formulations. Check the Australian packaging or an Australian label when the exact formulation matters.

## Search and compare iHerb Australia

Run a catalog search online first. Copy numeric product IDs from the results and use them for follow-up lookups:

```sh
iherb search "magnesium glycinate" --limit 5
iherb compare PRODUCT_ID_A PRODUCT_ID_B --offline
```

`--offline` disables network requests and can use expired cache entries. Catalog prices and stock reflect when they were fetched. A new catalog query or an uncached product ID needs an online lookup. If iHerb returns HTTP 429, run `iherb status` to see the cooldown and keep using local data until it expires.

## License

[MIT](LICENSE)
