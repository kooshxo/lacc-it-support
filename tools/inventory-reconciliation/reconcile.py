#!/usr/bin/env python3
"""Deterministic, read-only reconciliation for approved CSV exports."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Iterable, TextIO


PLACEHOLDER_SERIALS = {
    "n/a",
    "na",
    "none",
    "null",
    "unknown",
    "tbd",
    "to be filled by o.e.m.",
    "to be filled by oem",
    "system serial number",
    "default string",
}

PROPOSABLE_FIELDS = ("model", "hostname")
INVENTORY_COLUMNS = {
    "asset_id", "asset_tag", "manufacturer", "model", "serial_number", "hostname", "location", "assigned_to", "status"
}
EXPORT_COLUMNS = {"manufacturer", "model", "serial_number", "hostname", "device_category", "last_observed_at"}


def normalize_text(value: object) -> str:
    text = unicodedata.normalize("NFKC", str(value or "")).casefold()
    return " ".join(text.split())


def normalize_manufacturer(value: object) -> str:
    return normalize_text(value)


def normalize_serial(value: object) -> str:
    return normalize_text(value)


def is_placeholder_serial(value: object) -> bool:
    return normalize_serial(value) in PLACEHOLDER_SERIALS


def load_csv(
    source: str | Path | TextIO,
    required_columns: Iterable[str],
    allowed_columns: Iterable[str] | None = None,
) -> list[dict[str, str]]:
    required = set(required_columns)
    allowed = set(allowed_columns) if allowed_columns is not None else required

    if hasattr(source, "read"):
        rows = _read_csv(source, required, allowed)  # type: ignore[arg-type]
    else:
        with Path(source).open("r", encoding="utf-8-sig", newline="") as file:
            rows = _read_csv(file, required, allowed)
    return rows


def _read_csv(file: TextIO, required: set[str], allowed: set[str]) -> list[dict[str, str]]:
    reader = csv.reader(file)
    headers = next(reader, [])
    if len(headers) != len(set(headers)):
        raise ValueError("duplicate columns are not allowed")
    header_set = set(headers)
    missing = sorted(required - header_set)
    if missing:
        raise ValueError(f"missing required columns: {', '.join(missing)}")
    unexpected = sorted(header_set - allowed)
    if unexpected:
        raise ValueError(f"unexpected columns: {', '.join(unexpected)}")

    rows = []
    for row_number, values in enumerate(reader, start=2):
        if len(values) != len(headers):
            raise ValueError(f"row {row_number} has {len(values)} cells; expected {len(headers)}")
        rows.append(dict(zip(headers, values, strict=True)))
    return rows


def _digest(records: list[dict[str, str]]) -> str:
    payload = json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _identity(record: dict[str, str]) -> tuple[str, str]:
    return normalize_manufacturer(record.get("manufacturer")), normalize_serial(record.get("serial_number"))


def _counts(records: list[dict[str, str]], key_function):
    result = defaultdict(list)
    for index, record in enumerate(records, start=2):
        key = key_function(record)
        valid = all(key) if isinstance(key, tuple) else bool(key)
        if valid:
            result[key].append(index)
    return result


def reconcile(inventory: list[dict[str, str]], export: list[dict[str, str]]) -> dict[str, object]:
    """Return proposed matches and review exceptions; never mutates input or a database."""
    for source, records, allowed in (
        ("inventory", inventory, INVENTORY_COLUMNS),
        ("endpoint export", export, EXPORT_COLUMNS),
    ):
        unexpected = {str(key) for record in records for key in record if key not in allowed}
        if unexpected:
            raise ValueError(f"unexpected {source} fields: {', '.join(sorted(unexpected))}")

    inventory_pairs = _counts(inventory, _identity)
    export_pairs = _counts(export, _identity)
    inventory_serials = _counts(inventory, lambda row: normalize_serial(row.get("serial_number")))
    export_serials = _counts(export, lambda row: normalize_serial(row.get("serial_number")))
    inventory_hostnames = _counts(inventory, lambda row: (normalize_text(row.get("hostname")),))
    export_hostnames = _counts(export, lambda row: (normalize_text(row.get("hostname")),))
    exceptions: list[dict[str, object]] = []
    matches: list[dict[str, object]] = []
    proposals: list[dict[str, object]] = []
    conflicted_inventory_rows: set[int] = set()
    matched_inventory_rows: set[int] = set()
    matched_export_rows: set[int] = set()

    def add_exception(kind: str, source: str, row: int, message: str, **details: object) -> None:
        exceptions.append({"type": kind, "source": source, "row": row, "message": message, **details})

    for label, records, serials in (
        ("inventory", inventory, inventory_serials),
        ("endpoint_export", export, export_serials),
    ):
        for serial, rows in serials.items():
            if len(rows) > 1:
                for row in rows:
                    add_exception("duplicate_serial", label, row, "Serial is duplicated within this source; automatic matching is blocked.", serial_number=serial)

    asset_ids = _counts(inventory, lambda row: (normalize_text(row.get("asset_id")),))
    asset_tags = _counts(inventory, lambda row: (normalize_text(row.get("asset_tag")),))
    for kind, groups in (("duplicate_asset_id", asset_ids), ("duplicate_asset_tag", asset_tags)):
        for identifier, rows in groups.items():
            if len(rows) > 1:
                conflicted_inventory_rows.update(rows)
                for row in rows:
                    add_exception(kind, "inventory", row, "Existing asset identifiers conflict; automatic matching is blocked.", value=identifier)

    inventory_by_row = {row: record for row, record in enumerate(inventory, start=2)}
    export_by_row = {row: record for row, record in enumerate(export, start=2)}
    for row, record in inventory_by_row.items():
        if not normalize_text(record.get("asset_id")):
            conflicted_inventory_rows.add(row)
            add_exception("missing_asset_id", "inventory", row, "Asset ID is missing; automatic matching is blocked.")
        serial = normalize_serial(record.get("serial_number"))
        manufacturer = normalize_manufacturer(record.get("manufacturer"))
        if not serial:
            add_exception("missing_serial", "inventory", row, "Serial is missing; human review is required.")
        elif is_placeholder_serial(serial):
            add_exception("placeholder_serial", "inventory", row, "Serial is a placeholder; human review is required.", serial_number=serial)
        if not manufacturer:
            add_exception("missing_manufacturer", "inventory", row, "Manufacturer is missing; automatic matching is blocked.")

    for row, record in export_by_row.items():
        serial = normalize_serial(record.get("serial_number"))
        manufacturer = normalize_manufacturer(record.get("manufacturer"))
        if not serial:
            add_exception("missing_serial", "endpoint_export", row, "Serial is missing; human review is required.")
        elif is_placeholder_serial(serial):
            add_exception("placeholder_serial", "endpoint_export", row, "Serial is a placeholder; human review is required.", serial_number=serial)
        if not manufacturer:
            add_exception("missing_manufacturer", "endpoint_export", row, "Manufacturer is missing; automatic matching is blocked.")

    for serial, inventory_rows in inventory_serials.items():
        if not serial:
            continue
        export_rows = export_serials.get(serial, [])
        if not export_rows:
            continue
        if len(inventory_rows) > 1 or len(export_rows) > 1:
            for inventory_row in inventory_rows:
                add_exception("multiple_possible_matches", "both", inventory_row, "The serial appears in multiple records; human review is required.", inventory_rows=inventory_rows, export_rows=export_rows)
        for inventory_row in inventory_rows:
            inventory_maker = normalize_manufacturer(inventory_by_row[inventory_row].get("manufacturer"))
            for export_row in export_rows:
                export_maker = normalize_manufacturer(export_by_row[export_row].get("manufacturer"))
                if inventory_maker and export_maker and inventory_maker != export_maker:
                    add_exception("manufacturer_conflict", "both", inventory_row, "The same serial is associated with different manufacturers; automatic matching is blocked.", inventory_row=inventory_row, export_row=export_row)

    unique_inventory_pair = {key: rows[0] for key, rows in inventory_pairs.items() if len(rows) == 1}
    unique_export_pair = {key: rows[0] for key, rows in export_pairs.items() if len(rows) == 1}
    for key in sorted(set(unique_inventory_pair) & set(unique_export_pair)):
        if is_placeholder_serial(key[1]):
            continue
        inventory_row = unique_inventory_pair[key]
        export_row = unique_export_pair[key]
        if len(inventory_serials.get(key[1], [])) != 1 or len(export_serials.get(key[1], [])) != 1:
            continue
        if inventory_row in conflicted_inventory_rows:
            continue
        inventory_record = inventory_by_row[inventory_row]
        export_record = export_by_row[export_row]
        match = {
            "inventory_row": inventory_row,
            "export_row": export_row,
            "asset_id": inventory_record.get("asset_id", ""),
            "asset_tag": inventory_record.get("asset_tag", ""),
            "normalized_manufacturer": key[0],
            "normalized_serial": key[1],
            "observed_device_category": export_record.get("device_category", ""),
            "last_observed_at": export_record.get("last_observed_at", ""),
            "method": "unique_manufacturer_serial",
        }
        matches.append(match)
        matched_inventory_rows.add(inventory_row)
        matched_export_rows.add(export_row)
        if normalize_text(inventory_record.get("hostname")) != normalize_text(export_record.get("hostname")):
            add_exception("hostname_changed", "both", inventory_row, "Manufacturer and serial match; hostname differs and must be reviewed.", inventory_row=inventory_row, export_row=export_row)
        for field in PROPOSABLE_FIELDS:
            current_value = inventory_record.get(field, "")
            proposed_value = export_record.get(field, "")
            if proposed_value and normalize_text(current_value) != normalize_text(proposed_value):
                proposals.append({
                    "asset_id": inventory_record.get("asset_id", ""),
                    "asset_tag": inventory_record.get("asset_tag", ""),
                    "field": field,
                    "current_value": current_value,
                    "proposed_value": proposed_value,
                    "approval_required": True,
                })

    for row, record in inventory_by_row.items():
        serial = normalize_serial(record.get("serial_number"))
        manufacturer = normalize_manufacturer(record.get("manufacturer"))
        if serial and not is_placeholder_serial(serial) and manufacturer and serial not in export_serials and row not in matched_inventory_rows:
            add_exception("not_observed_in_export", "inventory", row, "This export did not include the asset; absence is not evidence that it is lost, retired, or disposed of.", asset_id=record.get("asset_id", ""), asset_tag=record.get("asset_tag", ""))

    for row, record in export_by_row.items():
        serial = normalize_serial(record.get("serial_number"))
        manufacturer = normalize_manufacturer(record.get("manufacturer"))
        if serial and not is_placeholder_serial(serial) and manufacturer and serial not in inventory_serials and row not in matched_export_rows:
            add_exception("newly_observed_device", "endpoint_export", row, "No unique inventory match was found; human review is required.", export_row=row)

    for hostname, inventory_rows in inventory_hostnames.items():
        export_rows = export_hostnames.get(hostname, [])
        if hostname and export_rows and not any(row in matched_inventory_rows for row in inventory_rows):
            kind = "hostname_review" if len(inventory_rows) == len(export_rows) == 1 else "multiple_possible_matches"
            for inventory_row in inventory_rows:
                add_exception(kind, "both", inventory_row, "Hostname is a review clue only and cannot establish device identity.", inventory_rows=inventory_rows, export_rows=export_rows)

    exceptions.sort(key=lambda item: (str(item["type"]), str(item["source"]), int(item["row"])))
    proposals.sort(key=lambda item: (str(item["asset_id"]), str(item["field"])))
    inventory_digest = _digest(inventory)
    export_digest = _digest(export)
    report_id = hashlib.sha256(f"v1:{inventory_digest}:{export_digest}".encode("ascii")).hexdigest()
    return {
        "schema_version": "1",
        "report_id": report_id,
        "source_digests": {"inventory": inventory_digest, "endpoint_export": export_digest},
        "summary": {
            "inventory_records": len(inventory),
            "endpoint_records": len(export),
            "automatic_matches": len(matches),
            "proposed_changes": len(proposals),
            "exceptions": len(exceptions),
        },
        "matches": matches,
        "proposed_changes": proposals,
        "exceptions": exceptions,
        "write_performed": False,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Create a deterministic, read-only inventory reconciliation report.")
    parser.add_argument("--inventory", required=True, type=Path, help="approved inventory CSV")
    parser.add_argument("--export", required=True, type=Path, help="approved endpoint export CSV")
    args = parser.parse_args()
    try:
        inventory = load_csv(args.inventory, INVENTORY_COLUMNS, INVENTORY_COLUMNS)
        export = load_csv(args.export, EXPORT_COLUMNS, EXPORT_COLUMNS)
        report = reconcile(inventory, export)
    except (OSError, UnicodeError, csv.Error, ValueError) as error:
        parser.error(str(error))
    print(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
