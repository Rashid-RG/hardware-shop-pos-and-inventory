import {execFile} from 'node:child_process';
import {win32} from 'node:path';

// Only the signed server supplies PDFs. Never interpolate user data into the command.
// The same native check runs for setup and before every print. No SetPrinter,
// SetDefaultPrinter or global form registration, even on driver rejection.
export const validEpsonPaper=p=>p==='ARS-240x270'||p==='A4';
export const validEpsonQueue=q=>typeof q==='string'&&/^[a-f0-9]{64}$/.test(q);
export const epsonMessage=code=>({
  missing:'Connect the Epson LQ-310 and install its Windows driver.',
  multiple:'More than one local LQ-310 found. Use PDF preview to select a printer.',
  changed:'Epson queue changed. Check the printer again.',
  paper:'The driver did not confirm the requested paper size. Check the Epson driver and paper support. Nothing was sent.',
  offline:'The Epson is offline or needs attention. Check paper and connection.',
  render:'Could not prepare the invoice for the Epson. Check the print queue before trying again.',
  uncertain:'Print status uncertain. Check the Epson queue and paper before printing a copy.'
})[code]||'Epson setup unavailable. Use PDF preview or check the installed Windows driver.';

export function runEpson(paper,queue='',pdf=null,diagnostic=false){
  if(!validEpsonPaper(paper)||(!diagnostic&&(pdf!==null?!validEpsonQueue(queue):queue!==''))||
    (pdf!==null&&(!Buffer.isBuffer(pdf)||pdf.length>32*1024*1024||pdf.subarray(0,5).toString()!=='%PDF-')))
    throw Error('Invalid print request');
  if(process.platform!=='win32')throw Error('Windows only');
  const exe=win32.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const data=JSON.stringify({paper,queue,diagnostic,pdf:pdf?.toString('base64')||''});
  return new Promise(resolve=>{
    const fallback={ok:false,code:pdf?'uncertain':'unavailable'};
    const child=execFile(exe,['-NoProfile','-NonInteractive','-MTA','-Command',program],
      {windowsHide:true,timeout:pdf?120000:30000,maxBuffer:32768},(error,stdout,stderr)=>{
        if(diagnostic&&error)return resolve({...fallback,diagnostic:String(stderr).slice(0,800)});
        if(error)return resolve(fallback);
        try{
          const result=JSON.parse(String(stdout).trim());
          if(result.ok===false&&typeof result.code==='string')return resolve(result);
          if(result.ok===true&&validEpsonQueue(result.queue)&&result.paper===paper&&
            (diagnostic||!pdf||result.queue===queue)&&result.sent===(!!pdf&&!diagnostic))return resolve(result);
        }catch{}
        resolve(fallback);
      });
    child.stdin.on('error',()=>resolve(fallback));
    child.stdin.end(data);
  });
}

// Windows PowerShell 5.1. Work entirely in memory with the inbox Windows PDF
// renderer. Validate the effective GDI device context before calling StartDoc.
const program=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$stage='unavailable'
$job=$null
try {
  $data=[Console]::In.ReadToEnd() | ConvertFrom-Json
  $a4=$data.paper -eq 'A4'
  Add-Type -AssemblyName System.Drawing
  Add-Type -ReferencedAssemblies System.Drawing.dll -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Printing;
using System.Runtime.InteropServices;
public sealed class ArsEpsonJob : IDisposable {
  [DllImport("winspool.drv",CharSet=CharSet.Unicode)] static extern bool OpenPrinter(string name,out IntPtr h,IntPtr defaults);
  [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv",CharSet=CharSet.Unicode)] static extern int DocumentProperties(IntPtr hwnd,IntPtr h,string name,IntPtr output,IntPtr input,int mode);
  [DllImport("gdi32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateDC(string driver,string device,string output,IntPtr mode);
  [DllImport("gdi32.dll")] static extern int GetDeviceCaps(IntPtr dc,int index);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
  struct Doc { public int size; public string title,output,type; public int flags; }
  [DllImport("gdi32.dll",CharSet=CharSet.Unicode)] static extern int StartDoc(IntPtr dc,ref Doc info);
  [DllImport("gdi32.dll")] static extern int StartPage(IntPtr dc);
  [DllImport("gdi32.dll")] static extern int EndPage(IntPtr dc);
  [DllImport("gdi32.dll")] static extern int EndDoc(IntPtr dc);
  [DllImport("gdi32.dll")] static extern int AbortDoc(IntPtr dc);
  IntPtr dc;
  bool active;
  int width,height;
  public static bool Match(int w,int h,int dx,int dy,bool a4){
    return dx>0 && dy>0 && Math.Abs(w*25.4/dx-(a4?210:240))<=0.6 &&
      Math.Abs(h*25.4/dy-(a4?297:270))<=0.6;
  }
  // DEVMODEW has a fixed public prefix followed by vendor-private bytes.
  // Ask the installed driver to initialize and merge both parts.
  public static void Configure(IntPtr m,bool a4,short form){
    if((ushort)Marshal.ReadInt16(m,68)<102)throw new InvalidOperationException();
    int fields=Marshal.ReadInt32(m,72);
    fields=(fields & ~0x10000) | 1 | 2 | 0x10 | 0x100;
    fields=(a4||form>0)?fields & ~12:fields | 12;
    // Some drivers require DM_PAPERSIZE cleared for a length/width pair.
    if(form<0){ fields &= ~2; form=0; }
    Marshal.WriteInt32(m,72,fields);
    Marshal.WriteInt16(m,76,1);
    Marshal.WriteInt16(m,78,a4?(short)9:form);
    Marshal.WriteInt16(m,80,(short)(a4?2970:2700));
    Marshal.WriteInt16(m,82,(short)(a4?2100:2400));
    Marshal.WriteInt16(m,84,100);
    Marshal.WriteInt16(m,86,1);
  }
  public ArsEpsonJob(string name,bool a4){
    IntPtr h,mode=IntPtr.Zero;
    if(!OpenPrinter(name,out h,IntPtr.Zero))throw new InvalidOperationException();
    try {
      int n=DocumentProperties(IntPtr.Zero,h,name,IntPtr.Zero,IntPtr.Zero,0);
      if(n<102||n>1048576)throw new InvalidOperationException();
      mode=Marshal.AllocHGlobal(n);
      short existing=0;
      if(!a4){
        PrinterSettings settings=new PrinterSettings();
        settings.PrinterName=name;
        foreach(PaperSize p in settings.PaperSizes)
          if(p.RawKind>0 && p.RawKind<=32767 && Match(p.Width,p.Height,100,100,false)){existing=(short)p.RawKind;break;}
      }
      short[] choices=a4?new short[]{0}:existing==0?new short[]{0,-1}:new short[]{existing,0,-1};
      foreach(short form in choices){
        if(DocumentProperties(IntPtr.Zero,h,name,mode,IntPtr.Zero,2)!=1)break;
        Configure(mode,a4,form);
        if(DocumentProperties(IntPtr.Zero,h,name,mode,mode,10)!=1)continue;
        int applied=Marshal.ReadInt32(mode,72);
        if(((applied & 0x100)!=0 && Marshal.ReadInt16(mode,86)!=1) ||
           ((applied & 0x10)!=0 && Marshal.ReadInt16(mode,84)!=100))continue;
        dc=CreateDC("WINSPOOL",name,null,mode);
        if(dc==IntPtr.Zero)continue;
        width=GetDeviceCaps(dc,110); height=GetDeviceCaps(dc,111);
        if(Match(width,height,GetDeviceCaps(dc,88),GetDeviceCaps(dc,90),a4) &&
           GetDeviceCaps(dc,8)>0 && GetDeviceCaps(dc,10)>0)return;
        DeleteDC(dc); dc=IntPtr.Zero;
      }
      throw new InvalidOperationException("paper");
    } finally { if(mode!=IntPtr.Zero)Marshal.FreeHGlobal(mode); ClosePrinter(h); }
  }
  // Decode with the same GDI+ API in CI and on the printer. The probe never opens a DC.
  public static Image DecodePage(System.IO.Stream stream){
    stream.Position=0;
    return Image.FromStream(stream,true,true);
  }
  public static void CheckPage(System.IO.Stream stream,int width,int height){
    using(Image image=DecodePage(stream)){
      if(image.Width!=width || image.Height!=height)throw new InvalidOperationException("Unexpected page dimensions");
    }
  }
  public void Page(System.IO.Stream stream){
    using(Image image=DecodePage(stream)){
      if(!active){
        Doc d=new Doc(); d.size=Marshal.SizeOf(d);d.title="ARS invoice";
        if(StartDoc(dc,ref d)<=0)throw new InvalidOperationException();
        active=true;
      }
      if(StartPage(dc)<=0)throw new InvalidOperationException();
      using(Graphics g=Graphics.FromHdc(dc)){
        g.PageUnit=GraphicsUnit.Pixel;
        g.DrawImage(image,new Rectangle(-GetDeviceCaps(dc,112),-GetDeviceCaps(dc,113),width,height),
          0,0,image.Width,image.Height,GraphicsUnit.Pixel);
      }
      if(EndPage(dc)<=0)throw new InvalidOperationException();
    }
  }
  public void Finish(){
    if(!active||EndDoc(dc)<=0)throw new InvalidOperationException();
    active=false;
  }
  public void Dispose(){
    if(dc!=IntPtr.Zero){if(active)AbortDoc(dc);DeleteDC(dc);dc=IntPtr.Zero;}
  }
}
'@
  function DeviceKey($p){
    $b=[Text.Encoding]::UTF8.GetBytes(($p.Name,$p.DriverName,$p.PortName -join '|'))
    return [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)).Replace('-','').ToLowerInvariant()
  }
  function DriverMatch($p){
    return $p.Local -and !$p.Network -and $p.DriverName -match '(?i)^EPSON\s+LQ[- ]?310(\b|_)' -and
      $p.PortName -match '^(USB\d+|LPT\d+:?|COM\d+:?|DOT4_\d+)$'
  }
  if($data.diagnostic){
    # No real queue, port or printer access during CI.
    $fake=[pscustomobject]@{Name='Test';DriverName='EPSON LQ-310 ESC/P2';PortName='USB001';Local=$true;Network=$false}
    if(!(DriverMatch $fake) -or !( [ArsEpsonJob]::Match(2400,2700,254,254,$false)) -or
      [ArsEpsonJob]::Match(2100,2970,254,254,$false)){throw 'match'}
    $key=DeviceKey $fake
    $fake.DriverName='EPSON LQ-3100'
    if(DriverMatch $fake){throw 'unexpected printer'}
    $m=[Runtime.InteropServices.Marshal]::AllocHGlobal(220)
    try{
      [Runtime.InteropServices.Marshal]::WriteInt16($m,68,220)
      [Runtime.InteropServices.Marshal]::WriteInt32($m,72,65536)
      [ArsEpsonJob]::Configure($m,$a4,0)
      $w=[Runtime.InteropServices.Marshal]::ReadInt16($m,82)
      $h=[Runtime.InteropServices.Marshal]::ReadInt16($m,80)
      if(![ArsEpsonJob]::Match($w,$h,254,254,$a4)){throw 'dimensions'}
    }finally{[Runtime.InteropServices.Marshal]::FreeHGlobal($m)}
  } else {
    $devices=@(Get-CimInstance Win32_Printer | Where-Object {DriverMatch $_})
    if(!$devices.Count){$stage='missing';throw 'missing'}
    if($devices.Count -ne 1){$stage='multiple';throw 'multiple'}
    $p=$devices[0]
    $key=DeviceKey $p
    if($data.queue -and $key -ne $data.queue){$stage='changed';throw 'changed'}
    if($p.WorkOffline -or $p.PrinterStatus -in 6,7){$stage='offline';throw 'offline'}
    $stage='paper'
    $job=[ArsEpsonJob]::new($p.Name,$a4)
  }
  if($data.pdf){
    $stage='render'
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null=[Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
    $null=[Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime]
    $asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
      $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation'+[char]96+'1')
    } | Select-Object -First 1
    $reader=[IO.MemoryStream]::new([Convert]::FromBase64String($data.pdf))
    $source=[IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($reader)
    $op=[Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($source)
    $task=$asTask.MakeGenericMethod([Windows.Data.Pdf.PdfDocument]).Invoke($null,@($op))
    $doc=$task.GetAwaiter().GetResult()
    if(!$doc.PageCount){throw 'empty'}
    for($i=0;$i -lt $doc.PageCount;$i++){
      $page=$doc.GetPage($i)
      $buffer=[IO.MemoryStream]::new()
      $dest=[IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($buffer)
      try {
        if(![ArsEpsonJob]::Match([int]$page.Size.Width,[int]$page.Size.Height,96,96,$a4)){throw 'size'}
        $opt=[Windows.Data.Pdf.PdfPageRenderOptions]::new()
        $opt.DestinationWidth=[uint32]($page.Size.Width*3.75)
        $opt.DestinationHeight=[uint32]($page.Size.Height*3.75)
        $action=$page.RenderToStreamAsync($dest,$opt)
        $asAction=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
          $_.Name -eq 'AsTask' -and !$_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
          $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
        } | Select-Object -First 1
        $null=$asAction.Invoke($null,@($action)).GetAwaiter().GetResult()
        $buffer.Position=0
        if($data.diagnostic){
          [ArsEpsonJob]::CheckPage($buffer,$opt.DestinationWidth,$opt.DestinationHeight)
        }else{
          $stage='uncertain'
          $job.Page($buffer)
        }
      }finally{$dest.Dispose();$buffer.Dispose();$page.Dispose()}
    }
    if(!$data.diagnostic){$job.Finish()}
  }
  @{ok=$true;queue=$key;paper=$data.paper;sent=([bool]$data.pdf -and !$data.diagnostic)} | ConvertTo-Json -Compress
}catch{
  if($data.diagnostic){[Console]::Error.WriteLine($_.Exception.Message+' at line '+$_.InvocationInfo.ScriptLineNumber);exit 1}
  @{ok=$false;code=$stage} | ConvertTo-Json -Compress
}finally{if($job){$job.Dispose()}}
`;
