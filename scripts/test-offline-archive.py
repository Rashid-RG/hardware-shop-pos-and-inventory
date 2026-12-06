import hashlib
import pathlib
import tempfile
import unittest
import zipfile
from offline_archive import append_verified_offline_payload

class ArchiveTests(unittest.TestCase):
    def test_verified_members_and_rejection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve()
            entries=[]
            for folder,name,data in (("offline-npm","test.tgz",b"npm"),("offline-postgres","postgres-16-alpine.tar",b"postgres")):
                (root/folder).mkdir()
                (root/folder/name).write_bytes(data)
                entries.append({"path":folder+"/"+name,"sha256":hashlib.sha256(data).hexdigest()})
            with zipfile.ZipFile(root/"test.zip","x") as z:
                append_verified_offline_payload(z,root,entries)
                self.assertEqual(len(z.namelist()),2)
                for e in entries:
                    self.assertEqual(hashlib.sha256(z.read("ARS-Distributor/installer-runtime/"+e["path"])).hexdigest(),e["sha256"])
                with self.assertRaises(ValueError):
                    append_verified_offline_payload(z,root,entries)
            (root/"offline-npm/test.tgz").write_bytes(b"tampered")
            with zipfile.ZipFile(root/"bad.zip","x") as z:
                with self.assertRaisesRegex(ValueError,"changed"):
                    append_verified_offline_payload(z,root,entries)
            with zipfile.ZipFile(root/"traversal.zip","x") as z:
                with self.assertRaises(ValueError):
                    append_verified_offline_payload(z,root,[{"path":"offline-npm/../test.tgz","sha256":"0"*64}])

if __name__=="__main__":
    unittest.main()
