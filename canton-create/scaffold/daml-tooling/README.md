
## Contract

`daml/` holds the app's Daml: a model when there is a `daml/daml.yaml`, and prebuilt DARs when there is a `daml/dars/`. `dpm` builds a model on the Daml SDK `daml/daml.yaml` pins.

| Script | What it does |
| --- | --- |
| `pnpm build-dar` | fetches the Splice DARs the model depends on, then builds it; stops when there is no `daml/daml.yaml` |
| `pnpm deploy-dar -- daml/.daml/dist/<name>-<version>.dar` | uploads it to `CANTON_JSON_API_URL` |
| `pnpm generate-bindings` | builds the model when there is one, then generates TypeScript bindings into `daml.js/` for it and every DAR in `daml/dars/` |
| `pnpm check-bindings` | fails when the Daml sources or a DAR in `daml/dars/` changed after the bindings were generated, or when there are none |

When `daml/daml.yaml` lists Splice DARs, `build-dar` fetches them from your network's Splice release. With the local network, it builds against the Amulet the LocalNet's Scan reports, or the release's newest DARs when no Scan answers. Without one, set `SPLICE_TAG` in `.env` to the release your network runs.

`deploy-dar` sends the `CANTON_BACKEND_TOKEN` from `.env`. When you deploy a model and the project has a `bootstrap` script, run `bootstrap` after `deploy-dar`: it creates on the ledger what the app needs before it can start.

`generate-bindings` is optional. A DAR holds a model and every Daml package it uses, and each one becomes an npm package in `daml.js/<name>-<version>/`. Each run replaces `daml.js/`, which is versioned.

`check-bindings` needs no `dpm`.

> [!WARNING]
> Any edit to the model changes the package id, and a participant refuses a second package at the same name and version (`KNOWN_PACKAGE_VERSION`). Redeploying after a source change means bumping `version` in `daml/daml.yaml`, which the participant accepts only for a valid upgrade, or, with the local network, wiping the ledger as the Local network section describes.
