"""Shared verified payload ZIP writer. Caller supplies signature-verified allowlist."""
import hashlib
import pathlib
import shutil
import zipfile

def append_verified_offline_payload(archive, root, entries):
    root=pathlib.Path(root).resolve(strict=True)
    seen=set()
    for entry in entries:
        relative=pathlib.PurePosixPath(entry["path"])
        if len(relative.parts)!=2 or relative.parts[0] not in ("offline-npm","offline-postgres") or ".." in relative.parts or "\\" in entry["path"] or ":" in entry["path"]:
            raise ValueError("Unexpected offline payload path")
        file=root.joinpath(*relative.parts)
        member="ARS-Distributor/installer-runtime/"+str(relative)
        if member.casefold() in seen or member.casefold() in {n.casefold() for n in archive.namelist()} or file.is_symlink() or not file.is_file() or file.resolve()!=file:
            raise ValueError("Unexpected offline payload file")
        seen.add(member.casefold())
        # Explicit ZIP member metadata avoids ZipInfo.from_file's host OS
        # path normalization. ZIP paths must remain POSIX on Windows too.
        info=zipfile.ZipInfo(member,(2026,1,1,0,0,0))
        info.create_system=3
        info.external_attr=0o100644 << 16
        info.compress_type=archive.compression
        with file.open("rb") as source, archive.open(info,"w",force_zip64=True) as dest:
            shutil.copyfileobj(source,dest,1024*1024)
        with archive.open(member) as stream:
            if hashlib.file_digest(stream,"sha256").hexdigest()!=entry["sha256"]:
                raise ValueError("Offline payload changed during packaging")
