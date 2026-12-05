import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import maintenance_backup as module


class CandidatePrecheckTests(unittest.TestCase):
    def test_reject_old_and_unbuilt_candidates_before_verifying_signature(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            project = state / "project"
            project.mkdir()
            (project / "package.json").write_text(json.dumps({"version": "7.0.0"}))
            with patch.object(module, "STATE", state), patch.object(module, "verify_publisher_source") as verify:
                for version in ("6.9.0", "7.0.0", "8.0.0-beta", "8.0.0"):
                    with self.subTest(version=version), self.assertRaises(ValueError):
                        module.verify_update_candidate(project, version)
                verify.assert_not_called()

    def test_candidate_must_match_signed_version(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            project = state / "project"
            project.mkdir()
            (project / "package.json").write_text(json.dumps({"version": "7.0.0"}))
            build = state / "staged-releases" / "8.0.0" / "dist" / "server.cjs"
            build.parent.mkdir(parents=True)
            build.write_text("disposable test build")
            with patch.object(module, "STATE", state), patch.object(module, "verify_publisher_source", return_value={"version": "8.0.1"}) as verify:
                with self.assertRaisesRegex(ValueError, "version mismatch"):
                    module.verify_update_candidate(project, "8.0.0")
                verify.return_value = {"version": "8.0.0"}
                self.assertEqual(module.verify_update_candidate(project, "8.0.0"), {"version": "8.0.0"})

    def test_invalid_candidate_does_not_stop_service_or_create_hold(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            project = state / "project"
            project.mkdir()
            guard = state / "update-tools" / "startup_guard.py"
            guard.parent.mkdir()
            guard.write_text("maintenance-hold.json")
            with patch.object(module, "STATE", state), patch.object(module.os, "geteuid", return_value=1000), patch.object(module.subprocess, "run") as run, patch.object(module, "verify_update_candidate", side_effect=ValueError("Invalid signature")):
                run.return_value.stdout = str(guard)
                with self.assertRaisesRegex(ValueError, "Invalid signature"):
                    module.prepare("8.0.0", "STOP POS FOR BACKUP")
                self.assertFalse((state / "maintenance-hold.json").exists())
                self.assertEqual(run.call_count, 1)
                self.assertIn("show", run.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
