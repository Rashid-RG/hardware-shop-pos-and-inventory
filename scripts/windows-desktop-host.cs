using System;
using System.Drawing;
using System.Diagnostics;
using System.Threading;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("ARS Distributors")]
[assembly: System.Reflection.AssemblyProduct("ARS Distributors POS")]
[assembly: System.Reflection.AssemblyCompany("RS Nextward")]

internal static class ArsDesktop {
    internal const string AppId = "RSNextward.ARSDistributors.POS";
    internal const string Origin = "http://localhost:3000";
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);
    // Retry only the ordinary launcher. This code grants no permission to
    // open the database, install an update or replay the previous request.
    internal const string RetryVariable = "ARS_DESKTOP_IDLE_RELAUNCHED";
    internal static bool ShouldRetry(int code, bool ending, bool updating, bool maintenance, string prior) {
        return code == 74 && !ending && !updating && !maintenance && String.IsNullOrEmpty(prior);
    }
    private static void RelaunchOnce() {
        var info = new ProcessStartInfo(Application.ExecutablePath, "--launch") {
            UseShellExecute=false, WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory
        };
        foreach (var key in new[]{"NODE_OPTIONS","NODE_PATH","NODE_CHANNEL_FD","NODE_UNIQUE_ID","ARS_RUNTIME_ROOT","ARS_DESKTOP_SHUTDOWN_PIPE","ARS_DESKTOP_SHUTDOWN_SECRET"})
            info.EnvironmentVariables.Remove(key);
        info.EnvironmentVariables[RetryVariable]="1";
        using (var child=Process.Start(info)) {
            if(child==null)throw new IOException("Open ARS again to check the previous session.");
        }
    }
    [STAThread]
    private static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--recovery-pipe") return ArsDevicePipe.Run();
        if (args.Length == 1 && args[0] == "--check-runtime") {
            try { return String.IsNullOrWhiteSpace(CoreWebView2Environment.GetAvailableBrowserVersionString()) ? 1 : 0; }
            catch { return 1; }
        }
        if (args.Length == 1 && args[0] == "--launch") {
            try {
                Marshal.ThrowExceptionForHR(SetCurrentProcessExplicitAppUserModelID(AppId));
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                string project=Directory.GetParent(Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName).FullName;
                // An existing window already owns the authenticated WebView.
                // No navigation, session copy or second server is needed.
                if (ArsWindow.RequestForeground()) return 0;
                using(var mutex=new Mutex(false,@"Local\ARSDistributorPOSStartupWindow")) {
                    bool owns;
                    try{owns=mutex.WaitOne(Environment.GetEnvironmentVariable(RetryVariable)=="1" ? 10000 : 0);}catch(AbandonedMutexException){owns=true;}
                    if(!owns)return 0;
                    try{Application.Run(new ArsStartupWindow(project));}finally{mutex.ReleaseMutex();}
                }
                return 0;
            } catch(Exception ex) {
                MessageBox.Show(ex.Message,"ARS Distributors",MessageBoxButtons.OK,MessageBoxIcon.Error);
                return 1;
            }
        }
        int serverPid; long startedTicks;
        if (args.Length != 2 || !Int32.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out serverPid) || serverPid < 1 || !Int64.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out startedTicks) || startedTicks < 1) return 2;
        try {
            Marshal.ThrowExceptionForHR(SetCurrentProcessExplicitAppUserModelID(AppId));
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RS Nextward", "ARS Distributor", "webview2-profile");
            Directory.CreateDirectory(profile);
            for (DirectoryInfo d = new DirectoryInfo(profile); d != null; d = d.Parent)
                if ((d.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("Unexpected linked ARS desktop profile.");
            // At most one main desktop window can own a shutdown request.
            bool retry = false;
            using (var windowMutex = new Mutex(false, @"Local\ARSDistributorPOSDesktopWindow")) {
                bool owns;
                try { owns = windowMutex.WaitOne(0); } catch (AbandonedMutexException) { owns = true; }
                if (!owns) return 0;
                try {
                    using(var window=new ArsWindow(profile, null, false, serverPid, startedTicks)) {
                        Application.Run(window);
                        retry=window.RetryOrdinaryLaunch;
                    }
                }
                finally { windowMutex.ReleaseMutex(); }
            }
            if(retry)RelaunchOnce();
            return 0;
        } catch (Exception ex) {
            MessageBox.Show(ex.Message, "ARS Distributors | RS Nextward", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
internal sealed class ArsWindow : Form {
    private const string ForegroundSignal = @"Local\ARSDistributorPOSForegroundV1";
    private EventWaitHandle foreground;
    internal static bool RequestForeground() {
        try {
            using (EventWaitHandle signal = EventWaitHandle.OpenExisting(ForegroundSignal)) {
                return signal.Set();
            }
        } catch (WaitHandleCannotBeOpenedException) { return false; }
          catch (UnauthorizedAccessException) { return false; }
          catch (IOException) { return false; }
    }
    private void CheckForeground() {
        if (foreground == null || !foreground.WaitOne(0) || closing || windowsSessionEnding ||
            boundServerExited || shutdownComplete || updateOnCloseInProgress || IsDisposed ||
            !Visible || !Enabled || boundServer == null || boundServer.HasExited) return;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Maximized;
        BringToFront();
        Activate();
    }
    private readonly WebView2 view = new WebView2();
    private readonly string profile;
    private readonly bool popup;
    private readonly CoreWebView2Environment sharedEnvironment;
    private readonly int serverPid;
    private readonly long startedTicks;
    private Task shutdownTask;
    private Process boundServer;
    private System.Windows.Forms.Timer serverMonitor;
    private bool closing, shutdownComplete, boundServerExited, windowsSessionEnding, updateOnCloseInProgress;
    private Process maintenanceWindow;
    private bool automaticSleepPrevented;
    private DateTime nextPowerPolicyCheck=DateTime.MinValue;
    private const uint ES_CONTINUOUS=0x80000000, ES_SYSTEM_REQUIRED=0x00000001;
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern uint SetThreadExecutionState(uint flags);
    // Windows ends higher-priority application processes first. Let the
    // bound desktop request and verify Node shutdown while the backend is
    // still available (default process level is 0x280). No NORETRY flag.
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool SetProcessShutdownParameters(uint level, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern bool ShutdownBlockReasonCreate(IntPtr window, string reason);
    [DllImport("user32.dll")]
    private static extern bool ShutdownBlockReasonDestroy(IntPtr window);
    internal ArsWindow(string profilePath, CoreWebView2Environment environment = null, bool isPopup = false, int boundPid = 0, long boundTicks = 0) {
        profile = profilePath; sharedEnvironment = environment; popup = isPopup;
        serverPid = boundPid; startedTicks = boundTicks;
        if (!popup && (serverPid < 1 || startedTicks < 1)) throw new ArgumentException("Managed server identity required.");
        Text = popup ? "ARS Distributors | Document preview" : "ARS Distributors";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        ShowIcon = true;
        ShowInTaskbar = !popup;
        StartPosition = FormStartPosition.CenterScreen;
        Width = 1280; Height = 850; MinimumSize = new Size(640, 480);
        if (!popup) {
            WindowState = FormWindowState.Maximized;
            // Track the real process object, not a PID that could be reused.
            try {boundServer=Process.GetProcessById(serverPid);}
            catch(ArgumentException) {throw new IOException("The previous POS session has ended. Open ARS Distributors again to verify recovery.");}
            try {
                if(boundServer.Handle==IntPtr.Zero||boundServer.HasExited||
                   boundServer.StartTime.ToUniversalTime().Ticks!=startedTicks||
                   !String.Equals(boundServer.ProcessName,"node",StringComparison.OrdinalIgnoreCase))
                    throw new IOException("The POS window no longer matches the running server.");
                // Best effort: if the operating system refuses the priority,
                // preserve the existing verified shutdown/reboot fallback.
                SetProcessShutdownParameters(0x380, 0);
                serverMonitor=new System.Windows.Forms.Timer {Interval=250};
                serverMonitor.Tick+=delegate {ObserveBoundServer();RefreshAutomaticSleepPolicy();CheckForeground();};
                serverMonitor.Start();
            } catch {boundServer.Dispose();boundServer=null;throw;}
        }
        view.Dock = DockStyle.Fill;
        view.Margin = System.Windows.Forms.Padding.Empty;
        if (popup) {
            Controls.Add(view);
        } else {
            // Explicit rows prevent the native menu from covering the web header
            // regardless of docking order, window size or display scaling.
            var layout = new TableLayoutPanel {
                Dock = DockStyle.Fill, Margin = System.Windows.Forms.Padding.Empty, Padding = System.Windows.Forms.Padding.Empty,
                ColumnCount = 1, RowCount = 2, GrowStyle = TableLayoutPanelGrowStyle.FixedSize
            };
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
            var menu = new MenuStrip { Dock = DockStyle.Fill, Margin = System.Windows.Forms.Padding.Empty };
            var maintenance = new ToolStripMenuItem("Maintenance Center") {
                Alignment = ToolStripItemAlignment.Right,
                AccessibleName = "Maintenance Center",
                ToolTipText = "Open system health, updates and recovery tools"
            };
            maintenance.Click += delegate { OpenMaintenanceCenter(); };
            menu.ShowItemToolTips = true;
            menu.Items.Add(maintenance);
            layout.Controls.Add(menu, 0, 0);
            layout.Controls.Add(view, 0, 1);
            Controls.Add(layout);
            MainMenuStrip = menu;
        }
        if (!popup) Shown += async delegate {
            RefreshAutomaticSleepPolicy();
            try {
                await InitializeView();
                if(!IsDisposed&&!boundServerExited) view.CoreWebView2.Navigate(ArsDesktop.Origin);
                if(!IsDisposed&&!boundServerExited&&!closing) {
                    try { foreground = new EventWaitHandle(false, EventResetMode.AutoReset, ForegroundSignal); }
                    catch (UnauthorizedAccessException) { }
                    catch (IOException) { }
                    catch (WaitHandleCannotBeOpenedException) { }
                }
            } catch (Exception ex) {
                if(IsDisposed||boundServerExited)return;
                MessageBox.Show(this, "The ARS desktop window could not start. Verify Microsoft Edge WebView2 Runtime is installed.\n\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        };
    }
    // A thread-local, temporary Windows power request. It leaves the display
    // timeout unchanged, does not block explicit Sleep or lid-close, and never
    // modifies the user's power plan. Battery operation is left untouched.
    private void RefreshAutomaticSleepPolicy() {
        if (popup || IsDisposed) return;
        if (boundServerExited || shutdownComplete || windowsSessionEnding) {
            ReleaseAutomaticSleepPolicy();
            return;
        }
        var now=DateTime.UtcNow;
        if (now<nextPowerPolicyCheck && nextPowerPolicyCheck-now<TimeSpan.FromSeconds(10)) return;
        nextPowerPolicyCheck=now.AddSeconds(5);
        bool onAC;
        try {onAC=SystemInformation.PowerStatus.PowerLineStatus==PowerLineStatus.Online;} catch {onAC=false;}
        if (!onAC) {ReleaseAutomaticSleepPolicy();return;}
        if (!automaticSleepPrevented) {
            try {automaticSleepPrevented=SetThreadExecutionState(ES_CONTINUOUS|ES_SYSTEM_REQUIRED)!=0;}
            catch {automaticSleepPrevented=false;}
        }
    }
    private void ReleaseAutomaticSleepPolicy() {
        if (!automaticSleepPrevented) return;
        try {if(SetThreadExecutionState(ES_CONTINUOUS)!=0)automaticSleepPrevented=false;}
        catch { /* Windows clears the thread-local request when the thread exits. */ }
    }
    internal bool RetryOrdinaryLaunch { get; private set; }
    private void ObserveBoundServer() {
        if (boundServer==null||boundServerExited||shutdownComplete||closing) return;
        // External maintenance owns its own authenticated shutdown receipt.
        // Closing a dead server's UI is not a shutdown/recovery authorization.
        bool exited;
        try {exited=boundServer.HasExited;} catch {return;}
        if(!exited)return;
        boundServerExited=true;
        serverMonitor.Stop();
        Close();
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
        if(foreground!=null){foreground.Dispose();foreground=null;}
        if(!popup)ReleaseAutomaticSleepPolicy();
        if(serverMonitor!=null){serverMonitor.Stop();serverMonitor.Dispose();serverMonitor=null;}
        if(boundServerExited && !closing && !shutdownComplete && boundServer!=null &&
           e.CloseReason!=CloseReason.WindowsShutDown && shutdownTask==null) {
            try {
                RetryOrdinaryLaunch=ArsDesktop.ShouldRetry(boundServer.ExitCode,windowsSessionEnding,
                    updateOnCloseInProgress,maintenanceWindow!=null&&!maintenanceWindow.HasExited,
                    Environment.GetEnvironmentVariable(ArsDesktop.RetryVariable));
            } catch { RetryOrdinaryLaunch=false; }
        }
        if(boundServer!=null){boundServer.Dispose();boundServer=null;}
        // The maintenance UI may outlive the billing window. Never terminate
        // its process merely because an update stopped the bound server.
        if(maintenanceWindow!=null){maintenanceWindow.Dispose();maintenanceWindow=null;}
        base.OnFormClosed(e);
    }
    private void StartGracefulShutdown() {
        if (shutdownTask != null) return;
        var project = Directory.GetParent(Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName).FullName;
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        // No child process is created once Windows begins ending the session.
        shutdownTask = Task.Run(() => ArsNativeShutdown.Close(project, local, serverPid, startedTicks));
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        base.OnFormClosing(e);
        if (popup || shutdownComplete || e.Cancel) return;
        if(boundServerExited) return;
        e.Cancel = true;
        if(updateOnCloseInProgress)return;
        if (e.CloseReason == CloseReason.WindowsShutDown) {
            windowsSessionEnding = true;
            ReleaseAutomaticSleepPolicy();
            try {
                ShutdownBlockReasonCreate(Handle, "ARS is finishing database operations.");
                StartGracefulShutdown();
                if (shutdownTask.Wait(4000)) {
                    shutdownComplete = true; e.Cancel = false;
                    ShutdownBlockReasonDestroy(Handle);
                    return;
                }
            } catch { }
            // If Windows cancels the restart, continue waiting in the same
            // native process. Never launch PowerShell during session ending.
        }
        if (closing) return;
        closing = true;
        Enabled = false;
        Text = "ARS Distributors | Finishing database operations...";
        if (windowsSessionEnding) FinishGracefulShutdown();
        else ConfirmWorkThenShutdown();
    }
    // WM_POWERBROADCAST is a hint to pause the UI. Never wait for WebView
    // or the database in a Windows power notification.
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x0218) {
            long code = m.WParam.ToInt64();
            if (code == 4 || code == 7 || code == 18) NotifyPowerChange(code == 4);
        }
        base.WndProc(ref m);
    }
    private async void NotifyPowerChange(bool suspend) {
        try {
            if (popup || closing || windowsSessionEnding || boundServerExited || IsDisposed || view == null) return;
            var core = view.CoreWebView2;
            if (core == null || !Allowed(core.Source, false)) return;
            await core.ExecuteScriptAsync(suspend
                ? "window.dispatchEvent(new Event('ars-system-suspend'))"
                : "window.dispatchEvent(new Event('ars-system-resume'))");
        } catch (Exception) {
            // The independent timer and server checks still run if WebView is unavailable.
        }
    }

    private async Task<string> ReadCloseReply(string script) {
        var core=view.CoreWebView2;
        if(core==null||!Allowed(core.Source,false))return "unavailable";
        var request=core.ExecuteScriptAsync(script);
        if(await Task.WhenAny(request,Task.Delay(3000))!=request)return "unavailable";
        if(IsDisposed||boundServerExited||core!=view.CoreWebView2||!Allowed(core.Source,false))return "unavailable";
        string reply=await request;
        // Accept only the fixed JSON-string vocabulary, not arbitrary page data.
        foreach(string token in new[]{"clean","dirty","busy","unconfirmed","offscreen","unavailable","accepted","rejected","verified","failed"})
            if(reply=="\""+token+"\"")return token;
        return "unavailable";
    }
    private string AskCloseChoice() {
        using(var dialog=new Form {Text="ARS Distributors",StartPosition=FormStartPosition.CenterParent,FormBorderStyle=FormBorderStyle.FixedDialog,MinimizeBox=false,MaximizeBox=false,ShowInTaskbar=false,AutoScaleMode=AutoScaleMode.Dpi,ClientSize=new Size(470,155)}) {
            var message=new Label {Text="Save changes to your unfinished invoice?\n\nYou can continue a saved draft the next time you open Billing.",AutoSize=false,Location=new Point(16,16),Size=new Size(438,77)};
            var save=new Button {Text="Save && Exit",DialogResult=DialogResult.Yes,Location=new Point(16,105),Size=new Size(140,32)};
            var discard=new Button {Text="Don't Save",DialogResult=DialogResult.No,Location=new Point(165,105),Size=new Size(140,32)};
            var cancel=new Button {Text="Cancel",DialogResult=DialogResult.Cancel,Location=new Point(314,105),Size=new Size(140,32)};
            dialog.Controls.AddRange(new Control[]{message,save,discard,cancel});dialog.AcceptButton=save;dialog.CancelButton=cancel;
            var result=dialog.ShowDialog(this);
            return result==DialogResult.Yes?"save":result==DialogResult.No?"discard":"cancel";
        }
    }
    private async void ConfirmWorkThenShutdown() {
        bool proceed=false;
        try {
            string state=await ReadCloseReply("window.__arsDesktopClose ? window.__arsDesktopClose.inspect() : 'unavailable'");
            if(state=="clean")proceed=true;
            else if(state=="dirty") {
                string choice=AskCloseChoice();
                if(choice=="cancel")return;
                string id=Guid.NewGuid().ToString("N");
                string accepted=await ReadCloseReply("window.__arsDesktopClose ? window.__arsDesktopClose.begin('"+choice+"','"+id+"') : 'unavailable'");
                if(accepted=="accepted") {
                    var timer=Stopwatch.StartNew();
                    while(timer.ElapsedMilliseconds<15000&&!IsDisposed&&!boundServerExited) {
                        string result=await ReadCloseReply("window.__arsDesktopClose ? window.__arsDesktopClose.poll('"+id+"') : 'unavailable'");
                        if(result=="verified"){proceed=true;break;}
                        if(result!="busy")break;
                        await Task.Delay(100);
                    }
                }
                if(!proceed)MessageBox.Show(this,"The draft operation could not be verified. Your application is still open; check the draft in Billing.","ARS Distributors",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            } else {
                string message=state=="offscreen"?"Open Billing in the shop and account containing your unfinished invoice, then save or discard it.":state=="unconfirmed"?"An invoice payment or checkout is not yet confirmed. Resolve it in Billing before closing.":state=="busy"?"Finish the current operation or close the open dialog before closing ARS.":"ARS could not verify unfinished work. The application remains open.";
                MessageBox.Show(this,message,"ARS Distributors",MessageBoxButtons.OK,MessageBoxIcon.Information);
            }
        } catch {
            if(!IsDisposed)MessageBox.Show(this,"ARS could not verify unfinished work. The application remains open.","ARS Distributors",MessageBoxButtons.OK,MessageBoxIcon.Warning);
        } finally {
            if(proceed&&!IsDisposed&&!boundServerExited)FinishCloseWithPreparedUpdate();
            else if(!IsDisposed){closing=false;Enabled=true;Text="ARS Distributors";}
        }
    }
    private async void FinishGracefulShutdown() {
        try {
            StartGracefulShutdown();
            await shutdownTask;
            shutdownComplete = true;
            if (IsHandleCreated) ShutdownBlockReasonDestroy(Handle);
            if (!IsDisposed) Close();
        } catch (ArsRecoveryRequiredException ex) {
            if (IsHandleCreated) ShutdownBlockReasonDestroy(Handle);
            if (!IsDisposed && !windowsSessionEnding &&
                MessageBox.Show(this, ex.Message + "\n\nOpen the Database Recovery Center now? No records will be restored or changed by opening it.", "ARS Distributors", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes) {
                try { OpenRecoveryCenter(); }
                catch { MessageBox.Show(this, "Recovery Center could not open. Open RS Nextward Maintenance Center from the Start menu.", "ARS Distributors", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
            }
        } catch (Exception ex) {
            if (IsHandleCreated) ShutdownBlockReasonDestroy(Handle);
            // The retained process handle proves only that the old window
            // can retire; it grants no authority to clear shutdown evidence.
            bool exited=false;
            try {exited=boundServer!=null&&boundServer.HasExited;} catch {}
            if(exited&&!IsDisposed) {
                boundServerExited=true;
                if(serverMonitor!=null)serverMonitor.Stop();
                // Do not present an unsuccessful graceful exit as a normal close.
                if (!windowsSessionEnding) MessageBox.Show(this,
                    "ARS closed, but safe completion of the previous session could not be verified. Your database and recovery records are retained. Open Maintenance Center for review.",
                    "ARS Distributors", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                Close();
            } else if (!IsDisposed) MessageBox.Show(this, ex.Message, "ARS Distributors", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        } finally {
            shutdownTask = null;
            closing = false;
            windowsSessionEnding = false;
            if (!IsDisposed) { Enabled = true; Text = "ARS Distributors"; }
        }
    }
    // Untrusted local status is only a hint to open the independently
    // verified native update dialog. It never grants installation authority.
    private static string PreparedUpdateVersion() {
        try {
            var request=(HttpWebRequest)WebRequest.Create("http://127.0.0.1:3000/api/desktop-update/status");
            request.Proxy=null;request.AllowAutoRedirect=false;request.Timeout=1500;request.ReadWriteTimeout=1500;
            using(var response=(HttpWebResponse)request.GetResponse()) {
                if(response.StatusCode!=HttpStatusCode.OK)return null;
                using(var stream=response.GetResponseStream()) {
                    byte[] bytes=new byte[4097];int count=0,n;
                    while(count<bytes.Length&&(n=stream.Read(bytes,count,bytes.Length-count))>0)count+=n;
                    if(count==0||count>4096)return null;
                    var status=new JavaScriptSerializer {MaxJsonLength=4096,RecursionLimit=5}.Deserialize<Dictionary<string,object>>(System.Text.Encoding.UTF8.GetString(bytes,0,count));
                    object state,version,prepared;
                    if(status==null||!status.TryGetValue("state",out state)||!Object.Equals(state,"available")||
                       !status.TryGetValue("version",out version)||!status.TryGetValue("preparedUpdateOnClose",out prepared)||
                       !(prepared is string)||!Object.Equals(version,prepared)||!Regex.IsMatch((string)prepared,@"\A(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\z"))return null;
                    return (string)prepared;
                }
            }
        } catch {return null;}
    }
    private async void FinishCloseWithPreparedUpdate() {
        string version=await Task.Run(()=>PreparedUpdateVersion());
        if(IsDisposed||boundServerExited)return;
        if(windowsSessionEnding||version==null){FinishGracefulShutdown();return;}
        if(maintenanceWindow!=null&&!maintenanceWindow.HasExited){closing=false;Enabled=true;Text="ARS Distributors";return;}
        Process worker=null;
        try {
            var project=Directory.GetParent(Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName).FullName;
            var script=Path.Combine(project,"scripts","open-windows-registered-maintenance.ps1");
            var powershell=Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe");
            if(!File.Exists(script)||!File.Exists(powershell))throw new IOException("Verified update entry unavailable.");
            var info=new ProcessStartInfo(powershell,"-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File \""+script+"\" -InstallPreparedVersion "+version) {
                WorkingDirectory=project,UseShellExecute=false,CreateNoWindow=true
            };
            foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","NODE_CHANNEL_FD","NODE_UNIQUE_ID","ARS_RUNTIME_ROOT"})info.EnvironmentVariables.Remove(key);
            updateOnCloseInProgress=true;
            worker=Process.Start(info);
            if(worker==null)throw new IOException("Update dialog unavailable.");
            // Allow the normal external maintenance observer to retire this
            // window if the verified coordinator stops its bound server.
            closing=false;
            Text="ARS Distributors | Checking prepared update...";
            int code=await Task.Run(()=>{worker.WaitForExit();return worker.ExitCode;});
            if(IsDisposed||boundServerExited)return;
            updateOnCloseInProgress=false;
            if(code==10){closing=true;FinishGracefulShutdown();return;}
            // An attempted update can retain maintenance evidence. Never
            // run an ordinary shutdown or start a second installation here.
            ObserveBoundServer();
            if(!IsDisposed&&!boundServerExited){Enabled=true;Text="ARS Distributors";}
        } catch {
            if(!IsDisposed&&!boundServerExited){
                MessageBox.Show(this,"The prepared update could not be opened. Use Maintenance Center for review. Your existing records are retained.",Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);
                Enabled=true;Text="ARS Distributors";
            }
        } finally {
            if(worker!=null)worker.Dispose();
            updateOnCloseInProgress=false;
            if(shutdownTask==null)closing=false;
        }
    }
    private void OpenMaintenanceCenter() {
        if (closing || windowsSessionEnding || boundServerExited) return;
        try {
            if (maintenanceWindow != null) {
                if (!maintenanceWindow.HasExited) {
                    // A second click must not spawn another verification or dialog.
                    return;
                }
                maintenanceWindow.Dispose(); maintenanceWindow=null;
            }
            var project=Directory.GetParent(Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName).FullName;
            var script=Path.Combine(project,"scripts","open-windows-registered-maintenance.ps1");
            var powershell=Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe");
            if(!File.Exists(script)||!File.Exists(powershell))throw new IOException("Maintenance Center entry is unavailable.");
            var info=new ProcessStartInfo(powershell,"-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File \""+script+"\"") {
                WorkingDirectory=project,UseShellExecute=false,CreateNoWindow=true
            };
            // Do not allow inherited Node loader or IPC settings to affect
            // the independent PowerShell maintenance verification process.
            foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","NODE_CHANNEL_FD","NODE_UNIQUE_ID"})
                info.EnvironmentVariables.Remove(key);
            maintenanceWindow=Process.Start(info);
            if(maintenanceWindow==null)throw new IOException("Maintenance Center could not open.");
        } catch {
            MessageBox.Show(this,"Maintenance Center could not open. Contact RS Nextward support. No update was requested and no database was changed.",Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);
        }
    }
    private static void OpenRecoveryCenter() {
        var project = Directory.GetParent(Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName).FullName;
        var script=Path.Combine(project,"scripts","show-windows-recovery-center.ps1");
        var powershell=Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe");
        if(!File.Exists(script)||!File.Exists(powershell))throw new IOException("Recovery Center unavailable.");
        var info=new ProcessStartInfo(powershell,"-NoProfile -STA -ExecutionPolicy Bypass -File \""+script+"\"") {
            WorkingDirectory=project,UseShellExecute=false,CreateNoWindow=false
        };
        using(var launched=Process.Start(info)) { if(launched==null)throw new IOException("Recovery Center unavailable."); }
    }
    private static bool Allowed(string value, bool allowBlank) {
        if (allowBlank && (value == "about:blank" || value.StartsWith("blob:" + ArsDesktop.Origin + "/", StringComparison.Ordinal))) return true;
        Uri uri;
        return Uri.TryCreate(value, UriKind.Absolute, out uri) && uri.Scheme == "http" && uri.Host == "localhost" && uri.Port == 3000 && String.IsNullOrEmpty(uri.UserInfo);
    }
    internal async Task InitializeView() {
        CoreWebView2Environment env = sharedEnvironment ?? await CoreWebView2Environment.CreateAsync(null, profile);
        await view.EnsureCoreWebView2Async(env);
        CoreWebView2 core = view.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsWebMessageEnabled = false;
        core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) {
            if (!Allowed(e.Uri, true)) e.Cancel = true;
        };
        core.NewWindowRequested += async delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) {
            e.Handled = true;
            if (!Allowed(e.Uri, true)) return;
            CoreWebView2Deferral deferral = e.GetDeferral();
            ArsWindow child = null;
            try {
                child = new ArsWindow(profile, env, true);
                child.Show(this);
                await child.InitializeView();
                e.NewWindow = child.view.CoreWebView2;
            } catch {
                if (child != null) child.Dispose();
                MessageBox.Show(this, "Unable to open document preview.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            } finally { deferral.Complete(); }
        };
        core.WindowCloseRequested += delegate { if (popup) Close(); };
    }
}
// The installed server supplies a bounded request through inherited pipes.
// No window, network access, arbitrary path, command-line secret or shell.
// Preserve the on-disk format of existing per-user account records.
internal static class ArsDevicePipe {
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int index);
    [DllImport("kernel32.dll")] static extern uint GetFileType(IntPtr handle);
    static readonly System.Text.UTF8Encoding Utf8 = new System.Text.UTF8Encoding(false,true);
    static void Require(bool ok) { if (!ok) throw new IOException(); }
    static void Clear(byte[] value) { if (value != null) Array.Clear(value,0,value.Length); }
    static void VerifyItem(string name, bool root, System.Security.Principal.SecurityIdentifier user) {
        FileAttributes attrs=File.GetAttributes(name);
        Require((attrs & FileAttributes.ReparsePoint)==0);
        bool dir=(attrs & FileAttributes.Directory)!=0;
        Require(dir==root);
        System.Security.AccessControl.FileSystemSecurity acl=dir
            ? (System.Security.AccessControl.FileSystemSecurity)Directory.GetAccessControl(name)
            : File.GetAccessControl(name);
        Require(user.Equals(acl.GetOwner(typeof(System.Security.Principal.SecurityIdentifier))));
        Require(!root || acl.AreAccessRulesProtected);
        bool full=false;
        var rights=System.Security.AccessControl.FileSystemRights.FullControl;
        foreach (System.Security.AccessControl.FileSystemAccessRule rule in acl.GetAccessRules(true,true,typeof(System.Security.Principal.SecurityIdentifier))) {
            bool own=user.Equals(rule.IdentityReference);
            Require((own || rule.IdentityReference.Value=="S-1-5-18") &&
                rule.AccessControlType==System.Security.AccessControl.AccessControlType.Allow);
            if (own && (rule.FileSystemRights & rights)==rights &&
                (rule.PropagationFlags & System.Security.AccessControl.PropagationFlags.InheritOnly)==0) full=true;
        }
        Require(full);
    }
    static void VerifyFolder(string folder,System.Security.Principal.SecurityIdentifier user) {
        for(var current=new DirectoryInfo(folder);current!=null;current=current.Parent)
            Require(current.Exists && (current.Attributes & FileAttributes.ReparsePoint)==0);
        VerifyItem(folder,true,user);
        int count=0;
        foreach(string item in Directory.EnumerateFileSystemEntries(folder)) {
            Require(++count<=2000);
            VerifyItem(item,false,user);
        }
    }
    static void SaveLease(string file,byte[] cipher,System.Security.Principal.SecurityIdentifier user) {
        var acl=new System.Security.AccessControl.FileSecurity();
        acl.SetOwner(user);
        acl.SetAccessRuleProtection(true,false);
        foreach(var sid in new[]{user,new System.Security.Principal.SecurityIdentifier("S-1-5-18")})
            acl.AddAccessRule(new System.Security.AccessControl.FileSystemAccessRule(sid,
                System.Security.AccessControl.FileSystemRights.FullControl,System.Security.AccessControl.AccessControlType.Allow));
        using(var stream=new FileStream(file,FileMode.CreateNew,System.Security.AccessControl.FileSystemRights.FullControl,
            FileShare.None,4096,FileOptions.WriteThrough,acl)) {
            stream.Write(cipher,0,cipher.Length);
            stream.Flush(true);
        }
    }
    internal static int Run() {
        byte[] buffer=new byte[4300],plain=null;
        try {
            Require(GetFileType(GetStdHandle(-10))==3 && GetFileType(GetStdHandle(-11))==3);
            int n=0,read;
            using(var input=Console.OpenStandardInput()) {
                while(n<buffer.Length && (read=input.Read(buffer,n,buffer.Length-n))>0)n+=read;
            }
            int split=Array.IndexOf(buffer,(byte)10,0,n);
            Require(n<buffer.Length && split>0 && split<64);
            var match=Regex.Match(Utf8.GetString(buffer,0,split),
                @"\A(Read|Write) ((device|lease)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\z");
            Require(match.Success);
            string key=match.Groups[2].Value;
            bool writing=match.Groups[1].Value=="Write";
            int len=n-split-1;
            Require(writing ? key.StartsWith("lease-",StringComparison.Ordinal) && len>0 && len<=4096 : len==0);
            string local=Environment.GetEnvironmentVariable("LOCALAPPDATA");
            Require(!String.IsNullOrEmpty(local) && Regex.IsMatch(local,@"^[A-Za-z]:[\\/]"));
            string folder=Path.Combine(local,"RS Nextward","ARS Distributor","account-credentials");
            string file=Path.Combine(folder,key+".dpapi");
            var entropy=Utf8.GetBytes("RS Nextward ARS account record v1:"+key);
            var scope=System.Security.Cryptography.DataProtectionScope.CurrentUser;
            using(var identity=System.Security.Principal.WindowsIdentity.GetCurrent()) {
                var user=identity.User;
                VerifyFolder(folder,user);
                if(writing) {
                    plain=new byte[len];
                    Buffer.BlockCopy(buffer,split+1,plain,0,len);
                    var cipher=System.Security.Cryptography.ProtectedData.Protect(plain,entropy,scope);
                    SaveLease(file,cipher,user);
                    VerifyItem(file,false,user);
                } else {
                    VerifyItem(file,false,user);
                    long size=new FileInfo(file).Length;
                    Require(size>0 && size<=65536);
                    plain=System.Security.Cryptography.ProtectedData.Unprotect(File.ReadAllBytes(file),entropy,scope);
                    Require(plain.Length>0 && plain.Length<=4096);
                }
            }
            byte[] reply=writing?Utf8.GetBytes("saved"):plain;
            using(var output=Console.OpenStandardOutput()) {
                output.Write(reply,0,reply.Length);
                output.Flush();
            }
            return 0;
        } catch { return 1; }
        finally { Clear(buffer); Clear(plain); }
    }
}
