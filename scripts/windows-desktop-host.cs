using System;
using System.Drawing;
using System.Diagnostics;
using System.Threading;
using System.Globalization;
using System.IO;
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
    [STAThread]
    private static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--check-runtime") {
            try { return String.IsNullOrWhiteSpace(CoreWebView2Environment.GetAvailableBrowserVersionString()) ? 1 : 0; }
            catch { return 1; }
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
            using (var windowMutex = new Mutex(false, @"Local\ARSDistributorPOSDesktopWindow")) {
                bool owns;
                try { owns = windowMutex.WaitOne(0); } catch (AbandonedMutexException) { owns = true; }
                if (!owns) return 0;
                try { Application.Run(new ArsWindow(profile, null, false, serverPid, startedTicks)); }
                finally { windowMutex.ReleaseMutex(); }
            }
            return 0;
        } catch (Exception ex) {
            MessageBox.Show(ex.Message, "ARS Distributors | RS Nextward", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
internal sealed class ArsWindow : Form {
    private readonly WebView2 view = new WebView2();
    private readonly string profile;
    private readonly bool popup;
    private readonly CoreWebView2Environment sharedEnvironment;
    private readonly int serverPid;
    private readonly long startedTicks;
    private Process shutdownHelper;
    private bool closing, shutdownComplete;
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
        if (!popup) WindowState = FormWindowState.Maximized;
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
        if (!popup) Shown += async delegate {
            try {
                await InitializeView();
                view.CoreWebView2.Navigate(ArsDesktop.Origin);
            } catch (Exception ex) {
                MessageBox.Show(this, "The ARS desktop window could not start. Verify Microsoft Edge WebView2 Runtime is installed.\n\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        };
    }
    private Process StartGracefulShutdown() {
        var project = Directory.GetParent(Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName).FullName;
        string script = Path.Combine(project, "scripts", "stop-local.ps1");
        if (!File.Exists(script)) throw new IOException("ARS shutdown helper is missing.");
        string powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
        var info = new ProcessStartInfo(powershell);
        info.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\" -WindowClose -ExpectedPid " + serverPid.ToString(CultureInfo.InvariantCulture) + " -ExpectedStartedUtc " + startedTicks.ToString(CultureInfo.InvariantCulture);
        info.WorkingDirectory = project;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        return Process.Start(info);
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        base.OnFormClosing(e);
        if (popup || shutdownComplete || e.Cancel) return;
        e.Cancel = true;
        if (e.CloseReason == CloseReason.WindowsShutDown) {
            // Windows can still force termination. Never pretend a timeout is
            // a completed drain, and never remove the retained control record.
            try {
                ShutdownBlockReasonCreate(Handle, "ARS is finishing database operations. Close the POS safely before restarting Windows.");
                if (shutdownHelper == null) shutdownHelper = StartGracefulShutdown();
                if (shutdownHelper.WaitForExit(4000) && shutdownHelper.ExitCode == 0) {
                    shutdownComplete = true; e.Cancel = false;
                    ShutdownBlockReasonDestroy(Handle);
                }
            } catch { }
            return;
        }
        if (closing) return;
        closing = true;
        Enabled = false;
        Text = "ARS Distributors | Finishing database operations...";
        FinishGracefulShutdown();
    }
    private async void FinishGracefulShutdown() {
        try {
            if (shutdownHelper == null) shutdownHelper = StartGracefulShutdown();
            Process helper = shutdownHelper;
            int result = await Task.Run(() => { helper.WaitForExit(); return helper.ExitCode; });
            if (result != 0) throw new IOException("The POS could not verify graceful shutdown. No process was forcibly stopped. Use Maintenance Center to review the session.");
            shutdownComplete = true;
            if (IsHandleCreated) ShutdownBlockReasonDestroy(Handle);
            Close();
        } catch (Exception ex) {
            MessageBox.Show(this, ex.Message, "ARS Distributors", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        } finally {
            if (shutdownHelper != null && shutdownHelper.HasExited) { shutdownHelper.Dispose(); shutdownHelper = null; }
            closing = false;
            if (!IsDisposed) { Enabled = true; Text = "ARS Distributors"; }
        }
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