"""Space planning for the unmodified 1.1.8 Windows CI 3700 Setup."""
import ctypes,os,string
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

class SpacePlan:
    def __init__(self,system,local,plain):
        self.win=system.drive.upper()
        self.local=local.drive.upper()
        self.default=local
        self.parent=local
        self.plain=plain
    def initial(self):
        print('Read-only drive check. Setup space includes extraction and file copies.')
        print('Windows drive '+self.win+'  |  Profile drive '+self.local)
        print('Database backup space will be measured separately.')
        return options(space_info(),self.win,self.local,EXESIZE)
    def choose(self,estimate,reply):
        disks=space_info()
        print('Estimated database archive '+amount(estimate)+'. Docker also needs space for a restored copy.')
        choices=options(disks,self.win,self.local,EXESIZE+estimate)
        if not choices:return False
        if self.local in choices:
            self.parent=self.default
        else:
            print('The recommended installation folder does not fit. Available app drives: '+' '.join(choices))
            print('Choose an existing private folder on a fixed drive that will stay connected.')
            print('You must choose that same folder again in Windows Setup.')
            if reply('Type SELECT to pick a folder, or Enter to finish without changes > ')!='SELECT':return False
            from tkinter.filedialog import askdirectory
            s=askdirectory(title='Choose an existing parent folder for ARS Distributor',initialdir=choices[0]+chr(92),mustexist=True)
            if not s:return False
            p=self.plain(Path(s),True)
            must(p.drive.upper() in choices and p.parent!=p and len(str(p))<=100,'Choose a short, private folder on a listed drive.')
            self.parent=p
        self.check(EXESIZE+estimate)
        self.instructions()
        return True
    def instructions(self):
        if self.parent==self.default:print('In Setup use the recommended installation folder.')
        else:
            print('IMPORTANT - In Setup choose this parent folder, not the recommended location:')
            print(str(self.parent))
            print('Setup adds the ARS Distributor subfolder.')
    def check(self,extra=0):
        disks=space_info()
        req=need(disks,self.win,self.local,self.parent.drive.upper(),extra)
        if missing(disks,req):
            report(disks,req)
            raise ValueError('Insufficient space for the selected plan. Keep the original installation and any backup.')
        if self.parent!=self.default:
            self.plain(self.parent,True)
            must(not os.path.lexists(self.parent/'ARS Distributor') and can_create_subfolder(self.parent),'The selected folder is occupied or not writable.')
