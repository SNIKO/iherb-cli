# iHerb CLI

An unofficial, read-only command-line tool for searching iHerb Australia and looking up supplement ingredients. Search shows prices in AUD, stock status, and ratings. Download the NIH label database to search ingredients and barcodes offline. No iHerb account is required.

## Install

Requires Node.js 24 or later, including when installed with Bun. The npm package is named `iherb-cli` and installs the `iherb` command.

Once the first release is available on npm, install it with either package manager.

```sh
bun add --global iherb-cli
```

```sh
npm install --global iherb-cli
```

Run `iherb --help` to confirm the installation. To try the tool from a checkout before the first release, see [Development](#development).

## Quick start

```sh
iherb search "magnesium glycinate" --limit 5
iherb details 88819 --json
```

Pass a numeric product ID from the search results to `details`, `compare`, or `ingredients`. Search caches all products on the fetched page, so you can follow up with `--offline`.

To look up supplements by ingredient or barcode, first download the [NIH Dietary Supplement Label Database](https://dsld.od.nih.gov/api-guide). The first sync needs an internet connection. Allow about 3 GB of free space during import.

```sh
iherb database sync
iherb ingredients "magnesium bisglycinate" --limit 5 --offline
iherb ingredients 733739012890 --offline --json
```

## Commands

| Command                         | What it does                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `search "vitamin c" "zinc"`     | Searches once per quoted phrase. Use `--limit 1–24` (default 8), `--page N`, or `--sort`.                      |
| `details ID [ID ...]`           | Shows catalog metadata and the best available label with its source.                                           |
| `compare ID ID [ID ...]`        | Lists prices, servings, and ingredients for two or more products.                                              |
| `ingredients ID`                | Looks up available ingredients for a product, reusing saved product metadata.                                  |
| `ingredients "ingredient name"` | Searches the local index for active ingredients, forms, nested ingredients, and excipients.                    |
| `ingredients UPC`               | Looks up a 12–14 digit barcode in the local index.                                                             |
| `label ID`                      | Requests and caches a label from the iHerb Australia product page.                                             |
| `label ID --dsld`               | Tries a local NIH match, then the NIH API if online.                                                           |
| `manufacturer ID`               | Retrieves a Life Extension label after verifying the product code.                                             |
| `artg AUST_NUMBER`              | Retrieves active ingredients and excipients from a TGA public summary using the number after AUST L or AUST R. |
| `database sync`                 | Downloads or refreshes the NIH label index.                                                                    |
| `database status`               | Shows the import date, source date, and label counts.                                                          |
| `status`                        | Shows the current iHerb cooldown using local state.                                                            |

Search sort options are `relevance`, `rating`, `best-selling`, `price-asc`, `price-desc`, and `newest`. Changing `--limit` reuses the same cached page of up to 24 products.

Use `--json` for a JSON array on stdout. Diagnostics go to stderr. A failed batch exits nonzero and preserves the results it completed. A missing label is nonfatal for `details` and `compare`, while a product ingredient lookup with no match exits nonzero.

## Offline use and storage

`--offline` prevents network requests and allows expired cache entries. The NIH index supports ingredient and barcode searches without prior iHerb lookups. Offline iHerb search and product commands need the corresponding catalog data cached first.

Run `iherb database sync` periodically to check for a new archive. A successful import atomically replaces the local index. The index retains historical labels, while automatic matching and ingredient searches use current labels. To import a local NIH ZIP, use `iherb database sync --offline --file archive.zip`. The importer also accepts a single NIH JSON label or an array of labels. Set `IHERB_CLI_DIR` to a separate directory before experimenting with a custom dataset.

| Setting           | Purpose                                                                                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IHERB_CLI_DIR`   | Overrides the directory for the catalog cache and label index. The default is `%LOCALAPPDATA%\iherb-cli` on Windows and `$XDG_STATE_HOME/iherb-cli` elsewhere, falling back to `~/.local/state/iherb-cli`. |
| `IHERB_STATE_DIR` | Overrides the directory where the CLI looks for the iHerb MCP cooldown file. The default is the `iherb-mcp` directory under the platform state directory.                                                  |

Queries and records are stored locally without encryption. Catalog entries are fresh for one hour and online label entries for seven days. Successful requests prune cache entries older than 30 days. The NIH index persists until replaced.

## Label sources and limitations

Product details prefer a cached Australian label, then a local NIH match, then a cached Life Extension record. For NIH matches, a full barcode with consistent brand, form, and count has high confidence. The CLI can also report a probable match when the product code suffix, brand, identity, form, and count agree. It checks comparable strengths and rejects conflicting candidates.

The NIH database represents US formulations. Check the source link, date, serving size, and actual Australian packaging before relying on a label for allergies or dosing. Nested ingredient rows describe components of the parent row. `label: null` means the CLI found no suitable label.

### Troubleshooting

- **An iHerb request returned 403 or 429.** Run `iherb status` and wait for the cooldown to expire before trying again. Direct product pages can return 403 while catalog search still works. Use cached results with `--offline` during a pause.
- **An offline lookup missed.** Run the same search online to populate the cache, or run `iherb database status` to check whether the NIH index is ready.
- **A label is missing.** Try `iherb label ID --dsld` for a US label, `iherb manufacturer ID` for Life Extension, or `iherb artg AUST_NUMBER` if the Australian packaging lists a registration number. Check the original TGA summary for complete formulation information.

The CLI spaces requests per provider by at least five seconds across processes sharing the same cache directory. HTTP 403, 429, detected challenges, and 503 responses with `Retry-After` stop the batch. Minimum pauses escalate from five to 30 to 120 minutes, and longer `Retry-After` values take precedence. Requests are attempted once. The CLI also honors the iHerb MCP cooldown when available.

## Development

Use Bun 1.4.5 and Node.js 24. Run these commands from a checkout.

```sh
bun ci
bun run start --help
bun run check
bun run test
bun run test:node
```

Run `bun run format` to apply Biome formatting and safe fixes. Use `bun run build` to emit `dist/cli.js`. GitHub CI runs the offline suite under Bun and Node on Linux and Windows.

`bun run test:live --dsld` opts in to live search and NIH checks. Running `bun run test:live` without `--dsld` checks the Australian product page and may trigger an iHerb cooldown.

When reporting a bug, include the OS, Node version, command, and relevant stderr. Remove any search terms or local paths you want to keep private. [Report an issue](https://github.com/SNIKO/iherb-cli/issues)

## Releasing

Run `bun run changeset` for user-facing changes. The release workflow opens or updates a version PR on `main`. Merging it runs the publish checks and publishes the package, then creates a Git tag and GitHub release.

1. Enable **Allow GitHub Actions to create and approve pull requests** under **Settings → Actions → General**. Approve the version PR's CI run if GitHub prompts for it.
2. Preview the tarball with `bun pm pack --dry-run`. For a new package, publish the initial version once from the checkout with `bun publish --access public` using your npm account.
3. In npm package settings, add a GitHub Actions trusted publisher for the repository and `release.yml`, and allow direct publishing before merging the first version PR. [npm trusted publishing guide](https://docs.npmjs.com/trusted-publishers/)

If npm rejects the unscoped name, use `@sniko/iherb-cli` from an npm account with access to the `@sniko` scope. Update the package name in `package.json`, pending Changesets, and the install commands, then run `bun install` to refresh the lockfile. The `iherb` command uses the same `bin` mapping.

## License

[MIT](LICENSE)
