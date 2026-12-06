#!/usr/bin/env python3
"""Read-only cross-language verification of the exact Windows CI artifact."""
import argparse
import importlib.util
import json
from pathlib import Path

spec=importlib.util.spec_from_file_location("feed",Path(__file__).with_name("prepare-update-feed.py"))
feed=importlib.util.module_from_spec(spec)
spec.loader.exec_module(feed)
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("--archive",required=True,type=Path)
parser.add_argument("--sha256",required=True)
parser.add_argument("--commit",required=True)
parser.add_argument("--version",required=True)
args=parser.parse_args()
components=feed.windows_native_payload(args.archive,args.sha256,args.commit,args.version)
print(json.dumps({"commit":args.commit,"version":args.version,"verifiedComponents":len(components),"activationAllowed":False}))
