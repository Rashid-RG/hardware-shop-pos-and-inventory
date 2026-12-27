"""Space planning for the unmodified 1.1.8 Windows CI 3700 Setup."""
import ctypes,os,string,uuid
from pathlib import Path
from database import must
GiB=1024**3
MiB=1024**2
EXESIZE=112576000
EXPANDED=181655146
# File size rounded to each allocation unit, with one unit per directory.
# Derived from the pinned native package, including PILOT-FILES.json.
ALLOC={512:182118400,1024:182587392,2048:183556096,4096:185610240,8192:190734336,16384:203325440,32768:230883328,65536:288620544,131072:405798912,262144:640679936,524288:1112014848,1048576:2054160384,2097152:3942645760}
def rounded(n,unit):
    return ((n+unit-1)//unit)*unit
def space_info():
    """Local fixed volumes only. Respect per-user disk quotas."""
    k=ctypes.WinDLL('kernel32',use_last_error=True)
    drives=k.GetLogicalDrives()
    result={}
    for i,l in enumerate(string.ascii_uppercase):
        if not (drives & (1<<i)):continue
        drive=l+':'
        root=ctypes.c_wchar_p(drive+chr(92))
        if k.GetDriveTypeW(root)!=3:continue
        buf=ctypes.create_unicode_buffer(1024)
        if not k.QueryDosDeviceW(ctypes.c_wchar_p(drive),buf,len(buf)) or not buf.value.startswith('\\Device\\'):continue
        free=ctypes.c_ulonglong()
        sector,block,c1,c2=(ctypes.c_uint32() for _ in range(4))
        if not k.GetDiskFreeSpaceExW(root,ctypes.byref(free),None,None):continue
        if not k.GetDiskFreeSpaceW(root,*map(ctypes.byref,(sector,block,c1,c2))):continue
        unit=sector.value*block.value
        if unit in ALLOC:result[drive]=(free.value,unit)
    return result
def need(disks,win,local,target,extra=0):
    must(all(d in disks for d in (win,local,target)),'A required local disk is unavailable. Nothing will be reset.')
    # Native extraction occurs in LocalAppData. The unpacked files stay there
    # while the PowerShell wizard checks Windows and copies to the destination.
    stage=ALLOC[disks[local][1]]
    copy=ALLOC[disks[target][1]]
    target_need=copy+(11 if target==win else 3)*GiB
    req={d:0 for d in (win,local,target)}
    req[win]=8*GiB
    req[target]=max(req[target],target_need)
    req[local]=max(EXPANDED+max(256*MiB,EXPANDED//10),stage+req[local])+rounded(extra,disks[local][1])
    return req
def missing(disks,req):
    return {d:n-disks[d][0] for d,n in req.items() if n>disks[d][0]}
def amount(n):
    return f'{(n*100+GiB-1)//GiB/100:.2f} GB'
def report(disks,req):
    for d,n in req.items():
        free=disks[d][0]
        print(f'SPACE {d}  {free//MiB:,} MiB free  |  {rounded(n,MiB)//MiB:,} MiB planned  |  '+
              ('enough' if free>=n else 'need '+amount(n-free)+' more'))
def fits(disks,win,local,target,extra=0):
    return not missing(disks,need(disks,win,local,target,extra))
def options(disks,win,local,extra=0,show=True):
    req=need(disks,win,local,local,extra)
    if show:
        print('Recommended installation location')
        report(disks,req)
    choices=[]
    for d in [local]+sorted(q for q in disks if q not in (local,win)):
        if d!=local and show:
            print('If installing the app on '+d)
            report(disks,need(disks,win,local,d,extra))
        if fits(disks,win,local,d,extra):choices.append(d)
    return choices

def can_create_subfolder(path):
    k=ctypes.WinDLL('kernel32',use_last_error=True)
    k.CreateFileW.restype=ctypes.c_void_p
    # FILE_ADD_SUBDIRECTORY on an existing directory, OPEN_EXISTING only.
    h=k.CreateFileW(ctypes.c_wchar_p(str(path)),4,7,None,3,0x02000000,None)
    if h==ctypes.c_void_p(-1).value:return False
    k.CloseHandle(ctypes.c_void_p(h))
    return True

class FreshParent:
    """A new child on one fixed volume. No path is created during the preview."""
    def __init__(self,root,plain):
        self.root=root
        self.plain=plain
        self.volume=self.identity(root)
        self.path=root/('ARS-TEST-118-'+uuid.uuid4().hex[:8])
        self.created=None
    def identity(self,path):
        st=self.plain(path,True).stat()
        must(st.st_ino,'Cannot verify the identity of the selected directory.')
        return st.st_dev,st.st_ino
    def check(self):
        must(self.identity(self.root)==self.volume,'Selected drive changed. Keep all files.')
        if self.created is None:
            try:self.path.lstat()
            except FileNotFoundError:pass
            else:raise ValueError('The proposed new parent already exists. No existing folder will be reused.')
            must(can_create_subfolder(self.root),'The Dell account cannot create a new folder on D:.')
        else:
            must(self.identity(self.path)==self.created,'The new installation parent was replaced.')
            must(not any(self.path.iterdir()) and can_create_subfolder(self.path),'The new parent must remain empty and writable.')
    def prepare(self,create_private):
        must(self.created is None,'The destination was already prepared.')
        self.check()
        create_private(self.path)  # mkdir without exist_ok, then restrict permissions
        self.created=self.identity(self.path)
        self.check()

class SpacePlan:
    target='D:'
    def __init__(self,system,local,plain):
        self.win=system.drive.upper()
        self.local=local.drive.upper()
        self.profile=local
        self.plain=plain
        self.destination=None
    def measure(self,extra):
        disks=space_info()
        must(self.target in disks and self.target not in (self.win,self.local),
             'R3 needs a separate local fixed D: drive and the original Windows profile.')
        req=need(disks,self.win,self.local,self.target,extra)
        return disks,req
    def initial(self):
        print('Read-only drive check. The backup and extraction need profile space. The new program uses D:.')
        disks,req=self.measure(EXESIZE)
        report(disks,req)
        if missing(disks,req):return False
        root=Path(self.target+chr(92))
        self.destination=FreshParent(root,self.plain)
        must(self.destination.volume[0]!=self.profile.stat().st_dev,'The profile and D: must be on separate volumes.')
        self.destination.check()
        return True
    def choose(self,estimate):
        print('Estimated database archive '+amount(estimate)+'. Docker also needs room for an isolated restore.')
        disks,req=self.measure(EXESIZE+estimate)
        report(disks,req)
        if missing(disks,req):return False
        self.destination.check()
        self.instructions()
        return True
    def instructions(self):
        print('In Setup, replace the recommended location with this exact parent folder:')
        print(str(self.destination.path))
        print('Setup adds ARS Distributor. Check the full path before choosing Install.')
    def prepare(self,create_private):
        self.destination.prepare(create_private)
    def check(self,extra=0):
        disks,req=self.measure(extra)
        if missing(disks,req):
            report(disks,req)
            raise ValueError('Insufficient space for the selected plan. Keep the original installation and any backup.')
        self.destination.check()
