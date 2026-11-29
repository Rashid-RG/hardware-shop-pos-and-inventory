using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Diagnostics;
using System.Windows.Forms;
using System.Collections.Generic;
using System.ComponentModel;
using System.Drawing;

[assembly: AssemblyTitle("ARS Distributors Setup")]
[assembly: AssemblyCompany("RS Nextward")]
[assembly: AssemblyProduct("ARS Distributors")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Setup {
    // Offline builds append the ZIP to a small managed launcher. The compiled
    // launcher pins both the payload offset and SHA-256; no external file is needed.
    static Stream OpenPayload() {
#if ARS_OFFLINE_OVERLAY
        var file = new FileStream(Assembly.GetExecutingAssembly().Location, FileMode.Open, FileAccess.Read, FileShare.Read);
        try {
            if (file.Length != OfflinePayload.Offset + OfflinePayload.Length)
                throw new InvalidDataException("Offline installer length mismatch.");
            file.Position = OfflinePayload.Offset;
            using (var sha = SHA256.Create()) {
                var actual = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
                if (actual != OfflinePayload.Sha256) throw new InvalidDataException("Offline payload checksum mismatch.");
            }
            file.Position = OfflinePayload.Offset;
            return new OverlayStream(file, OfflinePayload.Offset, OfflinePayload.Length);
        } catch { file.Dispose(); throw; }
#else
        return Assembly.GetExecutingAssembly().GetManifestResourceStream("ARS.Payload.zip");
#endif
    }
#if ARS_OFFLINE_OVERLAY
    sealed class OverlayStream : Stream {
        readonly FileStream file;
        readonly long offset, length;
        public OverlayStream(FileStream f, long o, long l) { file=f; offset=o; length=l; }
        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return length; } }
        public override long Position { get { return file.Position-offset; } set { Seek(value, SeekOrigin.Begin); } }
        public override long Seek(long value, SeekOrigin origin) {
            long next=checked((origin==SeekOrigin.Begin?0:origin==SeekOrigin.Current?Position:length)+value);
            if(next<0 || next>length) throw new IOException("Invalid payload seek");
            file.Position=offset+next; return next;
        }
        public override int Read(byte[] buffer,int start,int count) { return file.Read(buffer,start,(int)Math.Min(count,length-Position)); }
        public override void Flush() {}
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer,int start,int count) { throw new NotSupportedException(); }
        protected override void Dispose(bool disposing) { if(disposing)file.Dispose(); base.Dispose(disposing); }
    }
#endif
    static Form SetupForm(string title, int height) {
        var form = new Form();
        form.Text = title;
        form.StartPosition = FormStartPosition.CenterScreen;
        form.FormBorderStyle = FormBorderStyle.FixedDialog;
        form.MaximizeBox = false;
        form.MinimizeBox = false;
        form.AutoScaleMode = AutoScaleMode.Dpi;
        form.ClientSize = new Size(560, height);
        form.BackColor = Color.White;
        form.Font = new Font("Segoe UI", 10F);
        return form;
    }
    static Label TextLabel(string value, int x, int y, int width, int height, float size, bool bold, Color color) {
        return new Label { Text = value, Location = new Point(x,y), Size = new Size(width,height),
            Font = new Font("Segoe UI",size,bold ? FontStyle.Bold : FontStyle.Regular), ForeColor = color };
    }
    static readonly Color Ink = Color.FromArgb(24,39,58);
    static readonly Color Muted = Color.FromArgb(82,96,112);
    static readonly Color Accent = Color.FromArgb(25,79,137);
    static bool Welcome() {
        using (var form = SetupForm("RS Nextward | ARS Distributors Setup", 342)) {
            form.Controls.Add(TextLabel("RS NEXTWARD",28,24,504,30,13,true,Accent));
            form.Controls.Add(TextLabel("Welcome to ARS Distributors",28,70,504,42,22,true,Ink));
#if ARS_OFFLINE_OVERLAY
            string edition = "Offline installation package";
            string description = "Major prerequisites are included. Windows system requirements may still need an internet connection or a restart.";
#else
            string edition = "Smart online installation package";
            string description = "Setup downloads missing prerequisites when needed. An internet connection may be required.";
#endif
            form.Controls.Add(TextLabel(edition,28,125,504,28,12,true,Ink));
            form.Controls.Add(TextLabel(description,28,162,504,65,10,false,Muted));
            form.Controls.Add(TextLabel("Continue to prepare the setup wizard. No business database is changed at this stage.",28,230,504,50,10,false,Muted));
            var next = new Button { Text="Continue", Location=new Point(410,292), Size=new Size(122,34), DialogResult=DialogResult.OK, BackColor=Accent, ForeColor=Color.White, FlatStyle=FlatStyle.Flat };
            var cancel = new Button { Text="Cancel", Location=new Point(276,292), Size=new Size(122,34), DialogResult=DialogResult.Cancel };
            form.Controls.Add(next); form.Controls.Add(cancel);
            form.AcceptButton=next; form.CancelButton=cancel;
            return form.ShowDialog()==DialogResult.OK;
        }
    }
    static string PrepareWithProgress() {
        using (var form = SetupForm("RS Nextward | Preparing Setup", 230))
        using (var worker = new BackgroundWorker()) {
            form.ControlBox=false;
            form.Controls.Add(TextLabel("RS NEXTWARD",28,22,504,30,13,true,Accent));
            form.Controls.Add(TextLabel("Preparing your installation",28,65,504,38,19,true,Ink));
            var status=TextLabel("Checking package integrity...",28,116,504,30,10,false,Muted);
            var bar=new ProgressBar { Location=new Point(28,155), Size=new Size(504,20), Style=ProgressBarStyle.Marquee };
            form.Controls.Add(status); form.Controls.Add(bar);
            form.Controls.Add(TextLabel("Please keep this window open.",28,185,504,30,9,false,Muted));
            string root=null; Exception failure=null; bool done=false;
            worker.WorkerReportsProgress=true;
            worker.DoWork += delegate(object sender, DoWorkEventArgs e) {
                e.Result=Prepare(false,delegate(int percent,string message) { worker.ReportProgress(percent,message); });
            };
            worker.ProgressChanged += delegate(object sender, ProgressChangedEventArgs e) {
                status.Text=(string)e.UserState;
                if(e.ProgressPercentage>=0) { bar.Style=ProgressBarStyle.Continuous; bar.Value=e.ProgressPercentage; }
            };
            worker.RunWorkerCompleted += delegate(object sender, RunWorkerCompletedEventArgs e) {
                failure=e.Error; if(failure==null) root=(string)e.Result;
                done=true; form.Close();
            };
            form.FormClosing += delegate(object sender, FormClosingEventArgs e) { if(!done) e.Cancel=true; };
            form.Shown += delegate { worker.RunWorkerAsync(); };
            form.ShowDialog();
            if(failure!=null) throw failure;
            return root;
        }
    }
    static string Prepare(bool verify, Action<int,string> report) {
            using (var stream = OpenPayload())
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var item in zip.Entries) {
                    var name = item.FullName;
                    if (!name.StartsWith("ARS-Distributor/", StringComparison.Ordinal) ||
                        name.IndexOfAny(new char[] {'\\', ':', '\0', '*', '?', '"', '<', '>', '|'}) >= 0 ||
                        !names.Add(name)) throw new InvalidDataException("Invalid embedded package path.");
                    foreach (var part in name.Split('/')) {
                        if (part.Length == 0 || part == "." || part == ".." || part.EndsWith(".") || part.EndsWith(" "))
                            throw new InvalidDataException("Invalid embedded package path.");
                    }
                    using (var input = item.Open()) { input.CopyTo(Stream.Null); }
                }
                foreach (var required in new string[] {"Setup-ARS-Distributor.vbs", "PILOT-FILES.json", "scripts/setup-wizard.ps1"})
                    if (!names.Contains("ARS-Distributor/" + required)) throw new InvalidDataException("Missing embedded setup file.");
                if (verify) return null;
                report(0,"Extracting installation files...");
                // Keep the extracted source across restart; do not use an auto-deleted temp folder.
                string baseFolder = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string folder = Path.Combine(baseFolder, "ARS-Pilot-Setup-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(folder);
                int extracted=0;
                foreach (var item in zip.Entries) {
                    string target = Path.GetFullPath(Path.Combine(folder, item.FullName));
                    if (!target.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Package path escapes setup folder.");
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (var input = item.Open())
                    using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write)) input.CopyTo(output);
                    extracted++;
                    report((int)(100L*extracted/zip.Entries.Count),"Extracting installation files ("+extracted+" / "+zip.Entries.Count+")");
                }
                return Path.Combine(folder, "ARS-Distributor");
            }
    }
    [STAThread]
    static int Main(string[] args) {
        bool verify = args.Length == 1 && args[0] == "--verify-payload";
        try {
            if (verify) { Prepare(true,null); return 0; }
            if (args.Length != 0) throw new ArgumentException("Unsupported setup argument.");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (!Welcome()) return 0;
            string root=PrepareWithProgress();
                var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "wscript.exe"));
                info.Arguments = "\"" + Path.Combine(root, "Setup-ARS-Distributor.vbs") + "\"";
                info.WorkingDirectory = root;
                info.UseShellExecute = false;
                using (var process = Process.Start(info)) {
                    if (process == null) throw new InvalidOperationException("Unable to launch Setup.");
                    process.WaitForExit();
                    return process.ExitCode;
                }
        } catch (Exception error) {
            if (!verify) MessageBox.Show("Setup could not complete. Existing business data has not been removed.\n\n" + error.Message, "RS Nextward | Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
