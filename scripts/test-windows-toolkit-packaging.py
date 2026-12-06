"""Packaging boundary regression tests; no production key or runtime."""
import tempfile
from pathlib import Path
import unittest
import zipfile
from windows_toolkit_packaging import checked_entries,extract,record_for,json_bytes,RECORD

class PackagingTests(unittest.TestCase):
    def test_separate_source_and_build_merge(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve();tree=root/"toolkit";tree.mkdir()
            source=root/"source.zip";build=root/"build.zip"
            record=record_for("a"*40,"1.0.9","b"*64)
            with zipfile.ZipFile(source,"w") as z:
                z.writestr("package.json","{}");z.writestr("scripts/worker.mjs","source")
            with zipfile.ZipFile(build,"w") as z:
                z.writestr(RECORD,json_bytes(record));z.writestr("dist/server.cjs","build")
                z.writestr("node_modules/pg/package.json","{}")
            with zipfile.ZipFile(source) as z: extract(z,checked_entries(z,"source"),tree)
            with zipfile.ZipFile(build) as z: extract(z,checked_entries(z,"build"),tree,skip=(RECORD,))
            self.assertEqual((tree/"scripts/worker.mjs").read_text(),"source")
            self.assertEqual((tree/"dist/server.cjs").read_text(),"build")
            self.assertFalse((tree/RECORD).exists())
    def test_reject_unsafe_or_cross_scope_entries(self):
        for scope,names in [
            ("build",["../escape"]),("build",["scripts/worker.mjs"]),
            ("source",["node_modules/pg/package.json"]),("source",["dist/server.cjs"]),
            ("build",["node_modules/pkg/.env.local"]),("build",["dist/CON.txt"]),
            ("build",["dist/a","dist/A"]),("build",["dist/a","dist/a/file"]),
            ("build",["dist/../escape"]),("build",["dist/file:stream"]),
        ]:
            with self.subTest(scope=scope,names=names),tempfile.TemporaryDirectory() as d:
                archive=Path(d)/"test.zip"
                with zipfile.ZipFile(archive,"w") as z:
                    for name in names: z.writestr(name,"fixture")
                with zipfile.ZipFile(archive) as z:
                    with self.assertRaises(ValueError): checked_entries(z,scope)
    def test_invalid_release_binding(self):
        with self.assertRaises(ValueError): record_for("a"*40,"01.0.9","b"*64)
        with self.assertRaises(ValueError): record_for("a"*39,"1.0.9","b"*64)
if __name__=="__main__": unittest.main()
