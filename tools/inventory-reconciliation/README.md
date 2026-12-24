# Device inventory reconciliation

This utility creates a deterministic **read-only** JSON report from an approved inventory CSV and an endpoint-management export. It has no network, database, portal, or import code. It always reports `write_performed: false`.

Only use fictional fixtures or an approved, minimized export in an authorized private environment. Never commit raw asset records, report output, hostnames, serials, employee details, or infrastructure records to this public repository.

## Input columns

Inventory CSV requires `asset_id`, `asset_tag`, `manufacturer`, `model`, `serial_number`, `hostname`, `location`, `assigned_to`, and `status`. Endpoint CSV requires `manufacturer`, `model`, `serial_number`, `hostname`, `device_category`, and `last_observed_at`. Keep export fields minimized to approved inventory data.

## Matching rules

- Normalize manufacturer and serial by Unicode NFKC, case folding, and collapsing whitespace. Preserve punctuation; there is no manufacturer alias table or guesswork.
- Treat blank serials and the explicit placeholder values in `reconcile.py` as invalid.
- Match only when the normalized manufacturer/serial pair is unique in each source and each serial is unique within its source. Duplicate serials block automatic matching.
- Hostname can create a human-review clue. It never establishes identity on its own. A hostname change on a serial match is still flagged.
- Flag conflicting manufacturer, duplicate asset IDs/tags, missing identifiers, new endpoint devices, and inventory assets absent from the export. Absence from an export does not prove loss, retirement, or disposal.
- Reports may propose model or hostname changes for human review. They never propose overwriting asset IDs, asset tags, serials, manufacturers, locations, assigned employees, status, or custody history. Endpoint category and last-observed time are included as evidence, not written into the existing inventory.
- Re-running identical files produces the same report ID and content. Nothing is imported or changed.

## Run

The implementation uses Python's standard library only.

```sh
python3 -m unittest discover -s tools/inventory-reconciliation/tests -v
```

```sh
python3 tools/inventory-reconciliation/reconcile.py --inventory tools/inventory-reconciliation/fixtures/inventory.csv --export tools/inventory-reconciliation/fixtures/endpoint.csv
```

The JSON report goes to stdout. Store it only in an approved private location. Review every exception and proposed field update before considering any separate, authorized portal import.

## Import and rollback plan

No import operation is implemented. Before a future, separately approved portal integration, require the export owner and cutoff, validate required headers and row counts, preserve source row/version identifiers, reject duplicate keys, and complete human review of every proposal and exception. Never infer retirement from a missing endpoint observation.

For any later authorized mutation, capture the exact pre-change values and record versions in the approved private backup location, apply only approved rows in a transaction, and reconcile changed counts and IDs. Roll back by restoring those captured values against the same versioned rows, then verify the prior counts and values. Do not proceed if the portal cannot provide reliable row versioning and rollback evidence.

## Human physical sweep

Use [PHYSICAL_SWEEP_CHECKLIST.md](PHYSICAL_SWEEP_CHECKLIST.md) for monitors, docks, offline computers, spares, and ambiguous devices that an endpoint export may omit. A custodian must verify the physical device and its recorded asset tag before an inventory correction.
