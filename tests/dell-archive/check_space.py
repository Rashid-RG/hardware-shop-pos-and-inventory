import ctypes,os,io,zipfile
from pathlib import Path, PurePosixPath
from contextlib import redirect_stdout
from unittest.mock import patch
import space as s
from space import GiB, MiB
def disks(c,d=None):
    r={'C:':(int(c*GiB),4096)}
    if d is not None:r['D:']=(int(d*GiB),4096)
    return r
def options(c,d=None,local='C:',backup=0):
    return s.options(disks(c,d),'C:',local,s.EXESIZE+backup,False)
def checks():
    assert options(11.6)==['C:']
    assert options(11)==[]
    assert options(8.5,4)==['D:']
    assert options(7.9,90)==[]
    assert options(8,4,local='D:')==['D:']
    assert options(8,3,local='D:')==[]
    assert options(8.5,3)==[]
    assert options(11.6,5,backup=MiB*512)==['D:']
    assert options(8.5,4,backup=MiB*512)==[]
    assert options(12,15)==['C:','D:']
    assert options(11.6,5,local='D:')==['D:']
    for unit,size in s.ALLOC.items():
        extra=s.rounded(s.EXESIZE,unit)
        minc=2*size+11*GiB+extra
        for off in (0,1,-1):
            assert s.fits({'C:':(minc+off,unit)},'C:','C:','C:',s.EXESIZE)==(off>=0)
    assert s.amount(1)=='0.01 GB'
    out=io.StringIO()
    with redirect_stdout(out):
        assert not s.options(disks(6,10),'C:','C:',s.EXESIZE)
    assert 'SPACE C:' in out.getvalue() and 'SPACE D:' in out.getvalue() and 'need ' in out.getvalue()
    print('PASS - Below 12 GB, split drives, insufficient Windows space, archive estimate, exact boundaries and all allocation units.')
def media(p):
    raw=p.read_bytes()
    zipdata=raw[raw.index(b'PK\x03\x04'):raw.rindex(b'PK\x05\x06')+22]
    z=zipfile.ZipFile(io.BytesIO(zipdata))
    assert len(raw)==s.EXESIZE
    dirs={p for n in z.namelist() for p in PurePosixPath(n).parents}
    assert sum(i.file_size for i in z.infolist())==s.EXPANDED
    for unit,n in s.ALLOC.items():
        assert unit*len(dirs)+sum(s.rounded(i.file_size,unit) for i in z.infolist())==n
    def read(path):
        return z.read('ARS-Distributor/scripts/'+path).decode('utf-8-sig')
    assert 'Assert-ArsSetupDiskSpace $env:WINDIR 8GB' in read('setup-wizard.ps1')
    assert 'if ($sameVolume) {11GB} else {3GB}' in read('setup-wizard.ps1')
    assert '($copyBytes+$reserve)' in read('windows-setup-destination.ps1')
    assert 'bytes+Math.Max(256L*1024*1024,bytes/10)' in read('windows-native-setup.cs')
    print('PASS - Matched space rules and payload sizes to actual native CI 3700 media.')
def windows(tmp):
    disks=s.space_info()
    drive=tmp.drive.upper()
    assert drive in disks and disks[drive][0]>0
    assert s.can_create_subfolder(tmp) and not s.can_create_subfolder(tmp/'does-not-exist')
    print('PASS - Native Windows volume detection, free bytes, cluster size, writable parent and missing folder.')
class Room:
    def __init__(self,scenario):self.scenario=scenario;self.calls=0
    def check(self,*args):
        self.calls+=1
        if self.scenario=='low-space' and self.calls==3:raise ValueError('Low space')
        if self.scenario=='last-check' and self.calls==5:raise ValueError('Last check')
    def instructions(self):pass
