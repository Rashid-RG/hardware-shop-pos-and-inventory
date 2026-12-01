#!/usr/bin/env python3
"""Test a pinned recovery archive in a separate PostgreSQL instance; never restore live data."""
import argparse
import contextlib
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import uuid
import zipfile
from release_fingerprint import fingerprint
from signed_release_source import verify_signed_source

STATE = Path.home()/".local/share/ars-hardware"
RECOVERY = STATE/"update-recovery"
IMAGE = "postgres:16-alpine"
TABLES = ("products","customers","sales_transactions","sales_transaction_items",
          "purchase_orders","purchase_order_items","supplier_payments","customer_credit_payments")

def run(args, **kwargs):
    return subprocess.run(args, check=True, timeout=900, **kwargs)

def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream,"sha256").hexdigest()

def copy_isolated_candidate(staged, destination, runtime):
    """Copy tested code without exposing permanent storage to test containers."""
    import shutil
    expected=fingerprint(staged,runtime)
    def ignore(directory,names):
        if Path(directory)==staged:
            return [name for name in names if name in (".env.local","uploads","backups")]
        return []
    shutil.copytree(staged,destination,symlinks=True,ignore=ignore)
    if fingerprint(destination)!=expected or fingerprint(staged,runtime)!=expected:
        raise ValueError("Candidate changed during isolated copy.")
    return expected

def test(folder, compatibility=False, repair=None, *, installed=None):
    if os.geteuid()==0:
        raise ValueError("Run as the installed desktop user.")
    folder=folder.resolve(strict=True)
    if installed is not None:
        from installed_update_mutex import verify_inherited_locks
        from repair_test_build import assert_local_docker
        if repair is not None or not compatibility or installed.get("schema")!=1 or installed.get("activationAllowed") is not False or not re.fullmatch(r"[a-f0-9]{32}",installed["id"]) or folder!=STATE/"installed-update-recovery"/installed["id"]/"final-backup":
            raise ValueError("Exact pinned installed backup required.")
        verify_inherited_locks(STATE,(3,4))
        assert_local_docker()
        archive_root=folder.parent
        context_path=archive_root/"compatibility-request.json"
        if context_path.resolve(strict=True)!=context_path or json.loads(context_path.read_text())!=installed:
            raise ValueError("Installed compatibility request changed.")
        record_path=folder/"final-backup.json"
        if record_path.resolve(strict=True)!=record_path or sha(record_path)!=installed["backup"]:
            raise ValueError("Final backup receipt differs.")
        final=json.loads(record_path.read_text())
        if final.get("id")!=installed["id"] or final.get("previous")!=installed["previous"]["digest"] or final.get("candidate")!=installed["candidate"]["digest"] or final.get("quiesced") is not True or final.get("activationAllowed") is not False:
            raise ValueError("Installed backup identity mismatch.")
        metadata={"archive":final["archive"],"version":installed["candidate"]["version"],"previousProject":installed["previous"]["project"]}
        lock_context=contextlib.nullcontext()
    else:
        if folder.parent!=RECOVERY.resolve(strict=True):
            raise ValueError("Select a pinned update recovery folder.")
        lock_context=(STATE/"update.lock").open("a")
    with lock_context as lock:
        if installed is None:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            metadata=json.loads((folder/"recovery.json").read_text())
        name=metadata.get("archive","")
        if not isinstance(name,str) or not re.fullmatch(r"ars-mint-\d{8}T\d{6}Z-[0-9a-f]{32}-(?:v2-)?(with-uploads|database-only)\.dump",name):
            raise ValueError("Invalid pinned archive name.")
        dump=folder/name
        project=Path(installed["previous"]["project"]) if installed is not None else (STATE/"project").resolve(strict=True)
        if project.resolve(strict=True)!=project or str(project)!=metadata.get("previousProject"):
            raise ValueError("Active installation changed since backup.")
        run([str(STATE/"node"),str(project/"scripts/verify-backup.mjs"),str(dump)])
        checksum=sha(dump)
        # Invalidate any prior result before beginning another test.
        receipt=folder.parent/"compatibility-native.json" if installed is not None else folder/"restore-test.json" if repair is None else repair/"repair-restore-test.json"
        if installed is not None:
            if os.path.lexists(receipt) or checksum!=installed["archiveSha256"]:
                raise ValueError("Existing rehearsal evidence or archive mismatch.")
        elif repair is None:
            receipt.unlink(missing_ok=True)
        elif os.path.lexists(receipt) or os.path.lexists(repair/"tested-build"):
            raise ValueError("Existing repair result or build must be retained.")
        if repair is not None:
            if not compatibility:
                raise ValueError("Repair requires application compatibility rehearsal.")
            from repair_test_build import assert_local_docker
            assert_local_docker()
        if name.endswith("-with-uploads.dump"):
            with zipfile.ZipFile(folder/(dump.stem+"-uploads.zip")) as bundle:
                if bundle.testzip() is not None:
                    raise ValueError("Uploaded-file archive failed CRC verification.")
        container="ars-update-test-"+uuid.uuid4().hex
        created=False
        app_created=False
        candidate_temp=None
        app_name=container+'-app'
        password=secrets.token_hex(32)
        compatibility_result=False
        build_fingerprint=None
        backward_result=False
        backward_reads=False
        backward_writes=False
        candidate_restart_preserved=False
        previous_restart_preserved=False
        previous_build=None
        authenticated_reads=False
        authenticated_writes=False
        def db(*args,**kwargs):
            return run(["docker","exec","-i",container,*args],**kwargs)
        try:
            # No published port, no live volume, no host network, no live credentials.
            run(["docker","image","inspect",IMAGE],stdout=subprocess.DEVNULL)
            run(["docker","run","-d","--pull=never","--network","none","--name",container,
                 "--label","com.rsnextward.ars-purpose=update-restore-test",
                 "--tmpfs","/var/lib/postgresql/data:rw,mode=0700",
                 "-e","POSTGRES_USER=restore_admin",
                 "-e","POSTGRES_DB=ars_update_test",
                 "-e","POSTGRES_PASSWORD="+password,IMAGE],stdout=subprocess.DEVNULL)
            created=True
            for _ in range(90):
                probe=subprocess.run(["docker","exec",container,"pg_isready","-h","127.0.0.1","-U","restore_admin","-d","ars_update_test"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=5)
                if probe.returncode==0:
                    break
                time.sleep(2)
            else:
                raise RuntimeError("Isolated PostgreSQL instance not ready.")
            with dump.open("rb") as stream:
                db("pg_restore","-U","restore_admin","-d","ars_update_test",
                   "--single-transaction","--exit-on-error","--no-owner","--no-acl",stdin=stream)
            counts={}
            for table in TABLES:
                result=db("psql","-X","-U","restore_admin","-d","ars_update_test","-v","ON_ERROR_STOP=1","-Atc",
                          'SELECT count(*) FROM public."'+table+'"',stdout=subprocess.PIPE,text=True)
                counts[table]=int(result.stdout.strip())
            if compatibility:
                version=metadata.get("version","")
                if not isinstance(version,str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?",version):
                    raise ValueError("Invalid release version.")
                if repair is None:
                    staged=STATE/"staged-releases"/version
                    if not staged.is_dir() or staged.is_symlink() or not (staged/"dist/server.cjs").is_file():
                        raise ValueError("Verified staged application required.")
                    run(["openssl","dgst","-sha256","-verify",str(STATE/"release-signing-public.pem"),"-signature",str(staged/".ars-release-manifest.sig"),str(staged/".ars-release-manifest.json")])
                    manifest=json.loads((staged/".ars-release-manifest.json").read_text())
                    if manifest.get("version")!=version or manifest.get("product")!="ARS Distributor" or manifest.get("platform")!="linux-mint":
                        raise ValueError("Release manifest mismatch.")
                    verify_signed_source(staged, manifest.get("sha256"))
                    import tempfile
                    candidate_temp=tempfile.TemporaryDirectory(prefix="ars-isolated-candidate-")
                    isolated=Path(candidate_temp.name)/"build"
                    build_fingerprint=copy_isolated_candidate(staged,isolated,STATE/"runtime")
                    if installed is not None:
                        if staged!=Path(installed["candidate"]["project"]) or fingerprint(isolated,exclude_preparation_receipt=True)!=installed["candidate"]["digest"] or sha(isolated/"dist/server.cjs")!=installed["candidate"]["serverDigest"]:
                            raise ValueError("Isolated candidate differs from bound release.")
                else:
                    from repair_test_build import build_candidate
                    candidate_temp,isolated,build_fingerprint=build_candidate(repair)
                    staged=None
                node_image="node:22-bookworm-slim"
                run(["docker","image","inspect",node_image],stdout=subprocess.DEVNULL)
                def snapshot():
                    # Compare all original public table columns and rows, ignoring newly added columns.
                    tables=db("psql","-X","-U","restore_admin","-d","ars_update_test","-v","ON_ERROR_STOP=1","-Atc","SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",stdout=subprocess.PIPE,text=True).stdout.splitlines()
                    return {t:db("psql","-X","-U","restore_admin","-d","ars_update_test","-v","ON_ERROR_STOP=1","-Atc","SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='"+t+"' ORDER BY ordinal_position",stdout=subprocess.PIPE,text=True).stdout.splitlines() for t in tables if re.fullmatch(r"[a-z_][a-z0-9_]*",t)}
                def fingerprints(schema):
                    values={}
                    for t,cols in schema.items():
                        if not cols or any(not re.fullmatch(r"[a-z_][a-z0-9_]*",c) for c in cols):
                            raise ValueError("Unsupported database column identifier.")
                        projection=",".join('"'+c+'"' for c in cols)
                        sql='SELECT row_to_json(q)::text FROM (SELECT '+projection+' FROM public."'+t+'") q ORDER BY row_to_json(q)::text COLLATE "C"'
                        h=hashlib.sha256()
                        with subprocess.Popen(["docker","exec","-i",container,"psql","-X","-U","restore_admin","-d","ars_update_test","-v","ON_ERROR_STOP=1","-Atc",sql],stdout=subprocess.PIPE) as proc:
                            for block in iter(lambda:proc.stdout.read(1048576),b""):
                                h.update(block)
                            if proc.wait()!=0:
                                raise RuntimeError("Database fingerprint query failed.")
                        values[t]=h.hexdigest()
                    return values
                # Create synthetic user before the historical baseline, only inside isolated PostgreSQL.
                email="update-test-"+uuid.uuid4().hex+"@example.invalid"
                test_password=secrets.token_hex(32)
                hashed=run(["docker","run","--rm","--pull=never","--network","none",
                            "-v",str(isolated)+":/app:ro","-w","/app",node_image,
                            "node","-e","console.log(require('bcryptjs').hashSync(process.argv[1],10))",test_password],
                           stdout=subprocess.PIPE,text=True).stdout.strip()
                if not re.fullmatch(r"\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}",hashed):
                    raise ValueError("Synthetic password hashing failed.")
                user_id="update-test-"+uuid.uuid4().hex
                db("psql","-X","-U","restore_admin","-d","ars_update_test","-v","ON_ERROR_STOP=1","-c",
                   "INSERT INTO users(id,email,name,role,password_hash) VALUES ('"+user_id+"','"+email+"','Update Test Admin','Super Admin','"+hashed+"')")
                def auth_probe():
                    probe_file=Path(__file__).resolve().with_name("compatibility-api-probe.mjs")
                    with probe_file.open("rb") as script:
                        run(["docker","exec","-i","-e","ARS_TEST_EMAIL="+email,
                             "-e","ARS_TEST_PASSWORD="+test_password,"-e","ARS_TEST_SHOP=shop-main",
                             app_name,"node","--input-type=module","-"],stdin=script)
                    # Remove only sessions belonging to the synthetic user before comparison.
                    db("psql","-X","-U","restore_admin","-d","ars_update_test","-v","ON_ERROR_STOP=1","-c",
                       "DELETE FROM auth_sessions WHERE user_id='"+user_id+"'")
                def write_probe():
                    probe_file=Path(__file__).resolve().with_name("compatibility-write-probe.mjs")
                    with probe_file.open("rb") as script:
                        run(["docker","exec","-i","-e","ARS_TEST_EMAIL="+email,
                             "-e","ARS_TEST_PASSWORD="+test_password,"-e","ARS_TEST_SHOP=shop-main",
                             "-e","ARS_TEST_ALLOW_WRITES=isolated-disposable",
                             app_name,"node","--input-type=module","-"],stdin=script)
                    db("psql","-X","-U","restore_admin","-d","ars_update_test","-v","ON_ERROR_STOP=1","-c",
                       "DELETE FROM auth_sessions WHERE user_id='"+user_id+"'")
                schema=snapshot()
                before=fingerprints(schema)
                # Share only the isolated PostgreSQL container's network namespace.
                # Mount staged code read-only, never the live project or credentials.
                run(["docker","run","-d","--pull=never","--name",app_name,
                     "--network","container:"+container,"--read-only","--tmpfs","/tmp",
                     "--tmpfs","/app/uploads","--cap-drop","ALL","--security-opt","no-new-privileges",
                     "-v",str(isolated)+":/app:ro","-w","/app",
                     "-e","NODE_ENV=production","-e","ARS_LISTEN_HOST=127.0.0.1",
                     "-e","PORT=3000","-e","JWT_SECRET="+secrets.token_hex(48),
                     "-e","DATABASE_URL=postgresql://restore_admin:"+password+"@127.0.0.1:5432/ars_update_test",
                     node_image,"node","dist/server.cjs"],stdout=subprocess.DEVNULL)
                app_created=True
                for _ in range(90):
                    probe=subprocess.run(["docker","exec",app_name,"node","-e","fetch('http://127.0.0.1:3000/api/ready').then(r=>r.json()).then(d=>process.exit(d.ok===true&&d.status==='ready'&&d.database==='reachable'&&d.sourceOfTruth==='normalized'?0:1)).catch(()=>process.exit(1))"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=10)
                    if probe.returncode==0:
                        break
                    time.sleep(2)
                else:
                    raise RuntimeError("Staged application failed readiness on isolated database.")
                auth_probe()
                run(["docker","stop","-t","15",app_name],stdout=subprocess.DEVNULL)
                if fingerprints(schema)!=before:
                    raise RuntimeError("Existing database rows changed during startup; automatic compatibility approval blocked.")
                if fingerprint(isolated)!=build_fingerprint or (staged is not None and fingerprint(staged,STATE/"runtime")!=build_fingerprint):
                    raise ValueError("Staged build changed during compatibility testing.")
                compatibility_result=True
                # Exercise writes only after the read-only preservation check. Restart the same test application.
                run(["docker","start",app_name],stdout=subprocess.DEVNULL)
                def wait_ready():
                    for _ in range(90):
                        probe=subprocess.run(["docker","exec",app_name,"node","-e","fetch('http://127.0.0.1:3000/api/ready').then(r=>r.json()).then(d=>process.exit(d.ok===true&&d.status==='ready'&&d.database==='reachable'&&d.sourceOfTruth==='normalized'?0:1)).catch(()=>process.exit(1))"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=10)
                        if probe.returncode==0:return
                        time.sleep(2)
                    raise RuntimeError('Compatibility test application did not become ready.')
                wait_ready()
                write_probe()
                run(["docker","stop","-t","15",app_name],stdout=subprocess.DEVNULL)
                if repair is not None:
                    # Reopen the same candidate after writing; compare every persisted row.
                    restart_schema=snapshot()
                    restart_before=fingerprints(restart_schema)
                    run(["docker","start",app_name],stdout=subprocess.DEVNULL)
                    wait_ready()
                    auth_probe()
                    run(["docker","stop","-t","15",app_name],stdout=subprocess.DEVNULL)
                    if snapshot()!=restart_schema or fingerprints(restart_schema)!=restart_before:
                        raise RuntimeError("Candidate restart changed persisted business records.")
                    candidate_restart_preserved=True
                    authenticated_reads=True
                    authenticated_writes=True
                    if fingerprint(isolated)!=build_fingerprint:
                        raise ValueError("Repair build changed during testing.")
                # Repair and update rehearsals both exercise the previous executable on the same mutated database.
                if compatibility:
                    # Preserve all rows, including the newly issued synthetic invoices, across rollback startup.
                    schema=snapshot()
                    before=fingerprints(schema)
                    # Test previous version on the same migrated database, not a fresh restore.
                    # Copy only its executable build and dependencies, never runtime files.
                    import tempfile
                    import shutil
                    with tempfile.TemporaryDirectory(prefix="ars-old-build-") as temp:
                        old=Path(temp)
                        for part in ("dist","node_modules"):
                            source=project/part
                            if source.resolve(strict=True)!=source or not source.is_dir():
                                raise ValueError("Previous executable tree unavailable.")
                            fingerprint(source)
                            shutil.copytree(source,old/part,symlinks=True)
                            if fingerprint(source)!=fingerprint(old/part):
                                raise ValueError("Previous executable changed during copy.")
                        previous_build=fingerprint(old)
                        if installed is not None and sha(old/"dist/server.cjs")!=installed["previous"]["serverDigest"]:
                            raise ValueError("Isolated previous executable differs.")
                        if repair is not None:
                            prior=json.loads((folder/"restore-test.json").read_text())
                            if prior.get("previousBuildFingerprint")!=previous_build or prior.get("archiveSha256")!=checksum or prior.get("backwardStartupPassed") is not True:
                                raise ValueError("Previous executable does not match existing recovery evidence.")
                        run(["docker","rm","-f","-v",app_name],stdout=subprocess.DEVNULL)
                        app_created=False
                        run(["docker","run","-d","--pull=never","--name",app_name,
                             "--network","container:"+container,"--read-only","--tmpfs","/tmp",
                             "--tmpfs","/app/uploads","--cap-drop","ALL","--security-opt","no-new-privileges",
                             "-v",str(old)+":/app:ro","-w","/app",
                             "-e","NODE_ENV=production","-e","ARS_LISTEN_HOST=127.0.0.1",
                             "-e","PORT=3000","-e","JWT_SECRET="+secrets.token_hex(48),
                             "-e","DATABASE_URL=postgresql://restore_admin:"+password+"@127.0.0.1:5432/ars_update_test",
                             node_image,"node","dist/server.cjs"],stdout=subprocess.DEVNULL)
                        app_created=True
                        try:
                            for _ in range(90):
                                probe=subprocess.run(["docker","exec",app_name,"node","-e","fetch('http://127.0.0.1:3000/api/ready').then(r=>r.json()).then(d=>process.exit(d.ok===true&&d.status==='ready'&&d.database==='reachable'&&d.sourceOfTruth==='normalized'?0:1)).catch(()=>process.exit(1))"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=10)
                                if probe.returncode==0:
                                    break
                                time.sleep(2)
                            else:
                                raise RuntimeError("Previous release cannot start on the migrated database.")
                            auth_probe()
                            run(["docker","stop","-t","15",app_name],stdout=subprocess.DEVNULL)
                            if fingerprints(schema)!=before:
                                raise RuntimeError("Previous release changed historical records on migrated database.")
                            backward_result=True
                            backward_reads=True
                            authenticated_reads=True
                            run(["docker","start",app_name],stdout=subprocess.DEVNULL)
                            wait_ready()
                            write_probe()
                            run(["docker","stop","-t","15",app_name],stdout=subprocess.DEVNULL)
                            authenticated_writes=True
                            backward_writes=True
                            if repair is not None:
                                restart_schema=snapshot()
                                restart_before=fingerprints(restart_schema)
                                run(["docker","start",app_name],stdout=subprocess.DEVNULL)
                                wait_ready()
                                auth_probe()
                                run(["docker","stop","-t","15",app_name],stdout=subprocess.DEVNULL)
                                if snapshot()!=restart_schema or fingerprints(restart_schema)!=restart_before:
                                    raise RuntimeError("Previous version restart changed persisted business records.")
                                previous_restart_preserved=True
                            if fingerprint(old)!=previous_build or any(fingerprint(project/part)!=fingerprint(old/part) for part in ("dist","node_modules")):
                                raise ValueError("Previous executable changed during backward rehearsal.")
                        finally:
                            run(["docker","rm","-f","-v",app_name],stdout=subprocess.DEVNULL)
                            app_created=False
            if sha(dump)!=checksum:
                raise ValueError("Backup changed during restoration test.")
            if repair is not None:
                from repair_test_build import retain_tested_build
                retain_tested_build(repair,isolated,build_fingerprint)
        finally:
            try:
                if app_created:
                    run(["docker","rm","-f","-v",app_name],stdout=subprocess.DEVNULL)
                if created:
                    run(["docker","rm","-f","-v",container],stdout=subprocess.DEVNULL)
            finally:
                if candidate_temp is not None:
                    candidate_temp.cleanup()
        result={"version":metadata["version"],"archive":name,"archiveSha256":checksum,
                "testedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "restoredRowCounts":counts,"restoreTestPassed":True,
                "buildFingerprint":build_fingerprint,"previousBuildFingerprint":previous_build,"backwardStartupPassed":backward_result,"backwardReadsPassed":backward_reads,"backwardWritesPassed":backward_writes,"authenticatedReadsPassed":authenticated_reads,"authenticatedWritesPassed":authenticated_writes,"migrationCompatibilityPassed":compatibility_result,"activationApproved":False}
        if installed is not None:
            verify_inherited_locks(STATE,(3,4))
            if json.loads(context_path.read_text())!=installed or sha(record_path)!=installed["backup"] or sha(dump)!=installed["archiveSha256"]:
                raise ValueError("Final compatibility evidence changed.")
            result.update({"schema":1,"kind":"installed-final-compatibility-native","id":installed["id"],"backup":installed["backup"],"previous":installed["previous"],"candidate":installed["candidate"],"activationAllowed":False})
            with receipt.open("x") as stream:
                json.dump(result,stream,sort_keys=True)
                stream.flush()
                os.fsync(stream.fileno())
            from switch_journal import sync_dir
            sync_dir(receipt.parent)
        elif repair is None:
            temporary=folder/(".restore-"+uuid.uuid4().hex)
            temporary.write_text(json.dumps(result,indent=2)+"\n")
            temporary.replace(receipt)
        else:
            result.update({"kind":"isolated-repair-restore-test","repairSpecificBackwardTested":backward_result and backward_reads and backward_writes,"candidateRestartPreserved":candidate_restart_preserved,"previousRestartPreserved":previous_restart_preserved,"testedBuildRetained":True,"repairApplied":False,"startupAllowed":False,"activationAllowed":False,"continuousExclusionVerified":False})
            with receipt.open("x") as stream:
                json.dump(result,stream,indent=2)
                stream.flush()
                os.fsync(stream.fileno())
        print("Isolated restoration verified:",receipt)
        print("Compatibility check:",compatibility_result,"; activation remains unapproved.")

if __name__=="__main__":
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("--compatibility",action="store_true")
    parser.add_argument("--installed-final",action="store_true")
    args=parser.parse_args()
    try:
        installed=None
        if args.installed_final:
            context=args.folder.parent/"compatibility-request.json"
            if context.is_symlink() or not context.is_file() or not 0<context.stat().st_size<=65536:
                raise ValueError("Invalid installed compatibility request.")
            installed=json.loads(context.read_text())
        test(args.folder,args.compatibility,installed=installed)
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError,zipfile.BadZipFile) as error:
        sys.exit("Restore test failed: "+str(error))
