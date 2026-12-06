import os
from pathlib import Path
import tempfile
import unittest
from installed_runtime_mapping import map_new_release, verify_links
from release_fingerprint import fingerprint

class PermanentMappingTests(unittest.TestCase):
    def fixture(self,folder):
        root=Path(folder).resolve()
        runtime=root/"runtime";runtime.mkdir()
        (runtime/".env.local").write_text("test-only-config")
        (runtime/"uploads").mkdir();(runtime/"backups").mkdir()
        (runtime/"uploads"/"photo").write_bytes(b"original")
        project=root/"candidate";project.mkdir()
        (project/"package.json").write_text("{}")
        return runtime,project
    def test_new_mapping_preserves_release_digest_and_runtime(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime,project=self.fixture(folder)
            before=fingerprint(project)
            self.assertTrue(map_new_release(project,runtime))
            self.assertTrue(verify_links(project,runtime))
            self.assertEqual(fingerprint(project,runtime),before)
            self.assertTrue(map_new_release(project,runtime))
            self.assertEqual((runtime/"uploads"/"photo").read_bytes(),b"original")
            (runtime/"uploads"/"photo").write_bytes(b"new upload")
            self.assertEqual(fingerprint(project,runtime),before)
    def test_conflict_prevents_any_mapping_change(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime,project=self.fixture(folder)
            (project/"backups").mkdir()
            with self.assertRaisesRegex(ValueError,"storage conflict"):
                map_new_release(project,runtime)
            self.assertFalse(os.path.lexists(project/".env.local"))
            self.assertTrue((project/"backups").is_dir())
    def test_missing_or_dangling_mapping_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime,project=self.fixture(folder)
            with self.assertRaisesRegex(ValueError,"mapping missing"):
                verify_links(project,runtime)
            (project/".env.local").symlink_to(runtime/"missing")
            with self.assertRaisesRegex(ValueError,"storage conflict"):
                map_new_release(project,runtime)
    def test_linked_runtime_member_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime,project=self.fixture(folder)
            (runtime/"backups").rmdir()
            (runtime/"backups").symlink_to(runtime/"uploads",target_is_directory=True)
            with self.assertRaisesRegex(ValueError,"runtime member"):
                map_new_release(project,runtime)

if __name__=="__main__":
    unittest.main()
