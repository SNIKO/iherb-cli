# iHerb CLI

An unofficial, read-only CLI for iHerb. Search by delivery country, compare prices and stock, or look up a supplement by ingredient or barcode. Use `--json` to pass results to a script or an AI agent.

## Why use it?

Compared with other iHerb MCP servers and CLIs that fetch from iHerb on every lookup, this one makes fewer requests and is less likely to hit `429 Too Many Requests`. It saves the whole results page and its product details, so you can open or compare those products from the cache. Once you sync the NIH label database, ingredient and barcode lookups run locally, even for supplements you’ve never looked up on iHerb.

When `iherb` needs to go online, it spaces requests to iHerb at least five seconds apart, even across CLI processes that share the same cache. If iHerb still returns a `429`, the CLI saves a cooldown, honors `Retry-After` when provided, and pauses further requests. You can keep using saved catalog results with `--offline` and look up labels in the local database while you wait.

## Install the CLI

```sh
npm install --global iherb-cli
iherb --help
```

## Install the skill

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

NIH labels describe US formulations. Check the packaging for your delivery country when the exact formulation matters.

## Search and compare by delivery country

Use `--country` to select your delivery country explicitly. An unsupported code produces an error with the supported codes. When you omit `--country`, the CLI checks the Windows home region or the system locale’s region and silently uses the United States (`US`) if it cannot determine a supported region. Run `iherb search --help` for the supported country codes.

Supported markets include `AU`, `BD`, `BR`, `CA`, `CH`, `CN`, `DE`, `EG`, `ES`, `FR`, `GB`, `ID`, `IN`, `IT`, `JP`, `KR`, `MX`, `NG`, `NL`, `NZ`, `PH`, `PK`, `SA`, `TH`, `UA`, and `US`. Results show the selected market’s catalog currency. Bangladesh, for example, uses USD.

A Russian system region, a Russian locale with no region, or an explicit `--country RU` selects the Ukrainian storefront. These results are labeled `UA` and use Ukrainian hryvnia (`UAH`).

Run a catalog search online first. Copy numeric product IDs from the results and use them for follow-up lookups:

```sh
iherb search "magnesium glycinate" --limit 5
iherb search "magnesium glycinate" --country NZ --limit 5
iherb compare PRODUCT_ID_A PRODUCT_ID_B --country NZ --offline
```

`--offline` disables network requests and can use expired cache entries from the selected country. Existing Australian entries are available with `--country AU`. Catalog prices and stock reflect when they were fetched. A new catalog query or an uncached product ID needs an online lookup. If iHerb returns HTTP 429, run `iherb status` to see the cooldown and keep using local data until it expires.

The `label` command fetches Australian iHerb product pages by default. Use the label source in product results to distinguish Australian product pages from US NIH records.

## License

[MIT](LICENSE)
