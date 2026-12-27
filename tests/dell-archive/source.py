"""Read only the pinned Windows Setup from the earlier Dell download as data."""
import io,os,sys,zipfile,hashlib
from pathlib import Path
from database import must
APP='Clean-1.1.8.pyz'
ARCHIVE='ARS-Dell-Clean-1.1.8-TEST.zip'
INNER='0188580ae6570f0967e60bfb0bda6639bb3791f0d0ed5e89d43163c018864ae5'
OUTER='1a84a2eb600512553b7a81fc226989d7486b8072c6a400c718980e38f3d69d56'
def checked(p):
    n=p.stat().st_size
    must(n in (112608047,112609013),'Select the original 1.1.8 clean TEST ZIP or extracted Clean-1.1.8.pyz.')
    with p.open('rb') as f:raw=f.read(n+1)
    must(len(raw)==n,'The installer changed during verification.')
    if n==112609013:
        must(hashlib.sha256(raw).hexdigest()==OUTER,'The original ZIP does not match the Dell TEST package.')
        with zipfile.ZipFile(io.BytesIO(raw)) as z:raw=z.read(APP)
    must(hashlib.sha256(raw).hexdigest()==INNER,'The installer does not match the Dell TEST package.')
    return io.BytesIO(raw)
def find(profile):
    install=Path(sys.argv[0]).absolute().parent
    dl=profile/'Downloads'
    for d in dict.fromkeys([install,install.parent,dl/ARCHIVE[:-4],dl]):
        for f in (APP,ARCHIVE):
            p=d/f
            try:
                if p.is_file() and not p.is_symlink():return checked(p)
            except (ValueError,OSError):pass
    print('Select the ORIGINAL Dell 1.1.8 clean TEST ZIP or its extracted Clean-1.1.8.pyz.')
    try:
        from tkinter.filedialog import askopenfilename
        name=askopenfilename(title='Select the original Dell clean 1.1.8 TEST ZIP or Clean-1.1.8.pyz',filetypes=[('Original Dell Setup','*.zip *.pyz')])
    except Exception:
        raise ValueError('Place the two new files beside the original Clean-1.1.8.pyz, then rerun.')
    if name:return checked(Path(name))
    return None
