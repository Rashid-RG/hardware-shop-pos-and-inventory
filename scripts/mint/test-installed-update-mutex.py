import fcntl
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from installed_update_mutex import native_update_mutex, verify_inherited_locks

class NativeMutexTests(unittest.TestCase):
    def test_native_locks_are_exclusive_and_inherited(self):
        with tempfile.TemporaryDirectory() as folder:
            state=Path(folder).resolve()
            with native_update_mutex(state) as fds:
                self.assertTrue(verify_inherited_locks(state,fds))
                with self.assertRaises(BlockingIOError):
                    with native_update_mutex(state):
                        self.fail("Second updater acquired locks")
                code="from installed_update_mutex import verify_inherited_locks;import sys;print(verify_inherited_locks(sys.argv[1],tuple(map(int,sys.argv[2:]))))"
                result=subprocess.check_output([sys.executable,"-c",code,str(state),*map(str,fds)],cwd=Path(__file__).resolve().parent,pass_fds=fds,text=True)
                self.assertEqual(result.strip(),"True")
            with native_update_mutex(state) as fds:
                self.assertTrue(verify_inherited_locks(state,fds))
    def test_unlocked_and_replaced_descriptors_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            state=Path(folder).resolve()
            with native_update_mutex(state) as fds:
                fcntl.flock(fds[0],fcntl.LOCK_UN)
                with self.assertRaisesRegex(ValueError,"exclusive native"):
                    verify_inherited_locks(state,fds)
            with native_update_mutex(state) as fds:
                (state/"maintenance.lock").rename(state/"original.lock")
                (state/"maintenance.lock").touch()
                with self.assertRaisesRegex(ValueError,"identity changed"):
                    verify_inherited_locks(state,fds)

if __name__=="__main__":
    unittest.main()
