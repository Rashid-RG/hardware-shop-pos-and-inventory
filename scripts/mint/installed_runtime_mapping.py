"""Map a release to permanent business storage without copying data."""
import os
from pathlib import Path
import stat

NAMES=(".env.local","uploads","backups")

def verify_runtime(runtime):
    runtime=Path(runtime)
    if not runtime.is_absolute() or runtime.resolve(strict=True)!=runtime or not runtime.is_dir() or runtime.stat().st_uid!=os.getuid():
        raise ValueError("Owned permanent runtime required.")
    for name in NAMES:
        path=runtime/name
        info=path.lstat()
        if path.resolve(strict=True)!=path or info.st_uid!=os.getuid() or not (stat.S_ISREG(info.st_mode) if name==".env.local" else stat.S_ISDIR(info.st_mode)):
            raise ValueError("Invalid permanent runtime member: "+name)
    return runtime

def verify_links(project,runtime):
    runtime=verify_runtime(runtime)
    project=Path(project)
    if project.resolve(strict=True)!=project or not project.is_dir():
        raise ValueError("Plain release directory required.")
    for name in NAMES:
        link=project/name
        if not link.is_symlink() or Path(os.readlink(link))!=runtime/name or link.resolve(strict=True)!=runtime/name:
            raise ValueError("Permanent release mapping missing or changed: "+name)
    return True

def map_new_release(project,runtime):
    runtime=verify_runtime(runtime)
    project=Path(project)
    if project.resolve(strict=True)!=project or not project.is_dir() or project.stat().st_uid!=os.getuid() or project==runtime or project.is_relative_to(runtime) or runtime.is_relative_to(project):
        raise ValueError("Distinct owned release and runtime required.")
    # Validate all members before making the first change. No replacements.
    for name in NAMES:
        link=project/name
        if os.path.lexists(link) and (not link.is_symlink() or Path(os.readlink(link))!=runtime/name or not link.exists() or link.resolve(strict=True)!=runtime/name):
            raise ValueError("Existing release storage conflict: "+name)
    for name in NAMES:
        link=project/name
        if not os.path.lexists(link):
            link.symlink_to(runtime/name,target_is_directory=name!=".env.local")
    verify_links(project,runtime)
    fd=os.open(project,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
    return True
