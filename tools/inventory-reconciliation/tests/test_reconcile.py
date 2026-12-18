import copy
import io
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reconcile import load_csv, reconcile


def asset(**overrides):
    record = {
        "asset_id": "ASSET-001",
        "asset_tag": "TAG-001",
        "manufacturer": "Dell Inc.",
        "model": "OptiPlex 7010",
        "serial_number": "SN-001",
        "hostname": "OFFICE-01",
        "location": "Second Floor",
        "assigned_to": "Synthetic User",
        "status": "Active",
    }
    return record | overrides


def device(**overrides):
    record = {
        "manufacturer": "Dell Inc.",
        "model": "OptiPlex 7010",
        "serial_number": "SN-001",
        "hostname": "OFFICE-01",
        "device_category": "Computer",
        "last_observed_at": "2026-12-17T12:00:00Z",
    }
    return record | overrides


class ReconcileTests(unittest.TestCase):
    def test_unique_manufacturer_serial_match_proposes_only_safe_fields(self):
        report = reconcile(
            [asset(location="First Floor", assigned_to="Synthetic User")],
            [device(hostname="OFFICE-02")],
        )

        self.assertEqual(len(report["matches"]), 1)
        self.assertEqual(report["matches"][0]["asset_id"], "ASSET-001")
        self.assertIn("hostname_changed", {item["type"] for item in report["exceptions"]})
        self.assertEqual(
            {item["field"] for item in report["proposed_changes"]},
            {"hostname"},
        )
        protected = {"asset_id", "asset_tag", "location", "assigned_to", "status", "custody_history"}
        self.assertFalse(protected & {item["field"] for item in report["proposed_changes"]})

    def test_duplicate_serials_block_automatic_match(self):
        report = reconcile(
            [asset(asset_id="A-1"), asset(asset_id="A-2", asset_tag="TAG-002")],
            [device()],
        )

        self.assertEqual(report["matches"], [])
        self.assertEqual(
            sum(item["type"] == "duplicate_serial" for item in report["exceptions"]),
            2,
        )
        self.assertTrue(any(item["type"] == "multiple_possible_matches" for item in report["exceptions"]))

    def test_duplicate_export_serials_block_automatic_match(self):
        report = reconcile([asset()], [device(), device(hostname="OFFICE-02")])

        self.assertEqual(report["matches"], [])
        self.assertTrue(any(item["type"] == "duplicate_serial" for item in report["exceptions"]))
        self.assertTrue(any(item["type"] == "multiple_possible_matches" for item in report["exceptions"]))

    def test_manufacturer_conflict_is_never_auto_matched(self):
        report = reconcile([asset()], [device(manufacturer="Lenovo")])

        self.assertEqual(report["matches"], [])
        self.assertTrue(any(item["type"] == "manufacturer_conflict" for item in report["exceptions"]))

    def test_missing_and_placeholder_serials_are_flagged(self):
        report = reconcile(
            [asset(serial_number=""), asset(asset_id="A-2", asset_tag="TAG-002", serial_number="To Be Filled By OEM")],
            [device(serial_number="N/A")],
        )

        types = {item["type"] for item in report["exceptions"]}
        self.assertIn("missing_serial", types)
        self.assertIn("placeholder_serial", types)
        self.assertEqual(report["matches"], [])

    def test_repeated_blank_serials_are_not_duplicate_identity(self):
        report = reconcile(
            [asset(serial_number="", hostname="OLD-01"), asset(asset_id="A-2", asset_tag="TAG-002", serial_number="", hostname="OLD-02")],
            [device(serial_number="", hostname="NEW-01")],
        )

        types = {item["type"] for item in report["exceptions"]}
        self.assertIn("missing_serial", types)
        self.assertNotIn("duplicate_serial", types)
        self.assertNotIn("multiple_possible_matches", types)

    def test_placeholder_serial_never_matches_even_when_present_on_both_sides(self):
        report = reconcile([asset(serial_number="N/A")], [device(serial_number="n/a")])

        self.assertEqual(report["matches"], [])
        self.assertTrue(any(item["type"] == "placeholder_serial" for item in report["exceptions"]))

    def test_missing_asset_id_blocks_a_match(self):
        report = reconcile([asset(asset_id="")], [device()])

        self.assertEqual(report["matches"], [])
        self.assertTrue(any(item["type"] == "missing_asset_id" for item in report["exceptions"]))

    def test_shared_serial_conflict_is_not_reported_as_new_or_absent(self):
        report = reconcile([asset()], [device(manufacturer="Lenovo")])

        types = {item["type"] for item in report["exceptions"]}
        self.assertIn("manufacturer_conflict", types)
        self.assertNotIn("newly_observed_device", types)
        self.assertNotIn("not_observed_in_export", types)

    def test_hostname_is_only_a_review_clue(self):
        report = reconcile([asset()], [device(manufacturer="Lenovo", serial_number="OTHER")])

        self.assertEqual(report["matches"], [])
        self.assertTrue(any(item["type"] == "hostname_review" for item in report["exceptions"]))

    def test_new_devices_and_unobserved_assets_are_distinct(self):
        report = reconcile(
            [asset()],
            [device(manufacturer="Lenovo", serial_number="NEW-1", hostname="NEW-DEVICE")],
        )

        types = {item["type"] for item in report["exceptions"]}
        self.assertIn("newly_observed_device", types)
        self.assertIn("not_observed_in_export", types)
        self.assertTrue(any("not evidence" in item["message"] for item in report["exceptions"]))

    def test_conflicting_asset_ids_or_tags_are_flagged_and_not_matched(self):
        report = reconcile(
            [asset(), asset(asset_id="ASSET-001", asset_tag="TAG-002", serial_number="SN-002")],
            [device()],
        )

        self.assertEqual(report["matches"], [])
        self.assertTrue(any(item["type"] == "duplicate_asset_id" for item in report["exceptions"]))

    def test_duplicate_asset_tags_are_flagged(self):
        report = reconcile(
            [asset(), asset(asset_id="ASSET-002", serial_number="SN-002")],
            [device()],
        )

        self.assertEqual(report["matches"], [])
        self.assertTrue(any(item["type"] == "duplicate_asset_tag" for item in report["exceptions"]))

    def test_reconciliation_is_deterministic_and_does_not_mutate_inputs(self):
        inventory = [asset()]
        exported = [device()]
        before = copy.deepcopy((inventory, exported))

        first = reconcile(inventory, exported)
        second = reconcile(inventory, exported)

        self.assertEqual(first, second)
        self.assertEqual(first["report_id"], second["report_id"])
        self.assertEqual((inventory, exported), before)
        self.assertEqual(json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True))

    def test_csv_loader_rejects_missing_required_headers(self):
        with self.assertRaisesRegex(ValueError, "missing required columns"):
            load_csv(io.StringIO("manufacturer,serial_number\nDell,SN-001\n"), {"manufacturer", "model", "serial_number"})

    def test_csv_loader_rejects_duplicate_headers(self):
        with self.assertRaisesRegex(ValueError, "duplicate columns"):
            load_csv(io.StringIO("manufacturer,serial_number,serial_number\nDell,SN-001,SN-002\n"), {"manufacturer", "serial_number"})

    def test_csv_loader_rejects_unapproved_extra_headers(self):
        with self.assertRaisesRegex(ValueError, "unexpected columns"):
            load_csv(io.StringIO("manufacturer,serial_number,email\nDell,SN-001,user@example.test\n"), {"manufacturer", "serial_number"})

    def test_csv_loader_rejects_rows_with_extra_or_missing_cells(self):
        for csv_text in (
            "manufacturer,serial_number\nDell,SN-001,extra\n",
            "manufacturer,serial_number\nDell\n",
        ):
            with self.subTest(csv_text=csv_text), self.assertRaisesRegex(ValueError, "row 2 has"):
                load_csv(io.StringIO(csv_text), {"manufacturer", "serial_number"})

    def test_reconcile_rejects_unapproved_record_fields(self):
        with self.assertRaisesRegex(ValueError, "unexpected inventory fields"):
            reconcile([asset(email="private@example.test")], [device()])


if __name__ == "__main__":
    unittest.main()
