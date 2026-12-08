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
    static void AddLogo(Form form) {
        // Same recovered RS Nextward wordmark as the installation wizard.
        byte[] bytes = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAUoAAABRAgMAAADJIQd6AAAADFBMVEX///8LRn7ykhCgvtihz+PBAAAFQklEQVR42u2YP4gcVRzHP/vebTIMc16K80BUmCouYjGcHIgQb2zEwmIN7Mbi5E6IWJhiG7uAD7GyslILiw0Ectw1lpJqgk2wkEEwbDlCICGk2CPjMWFvZizevPlzt97tXbbzftXOzJvv+/35/r6/Nwvndm5ztPU8z/MDAPlXb7O8GQB5fjqoPIcFgB/6AONLsKrY37gNwIP+q0BfnA6zL6D2yg2QLjAxN6LTRyxJC0wFGssGyHwAApypb+Xjk4AXqp8ZWAB4QXPfhtn9ybGAlvZTFpcBQSPmZPpb7jGIGTTyiZIKe5siZoWErHC9suTkpGrMfHf3LpAhbsmouelRC4+Bc4g1Zgawp8ChDSPtiqzWNMyb1U8L8CFhGeIqXFOr9cYrqtkvhgZjvc7VmI5JvXco20rfXlu5Bu3eBrJ3bWnI+mKvy2JvQLs3YG3l8wG0e/6aYnFlI2nWKEJB2KiaRwJIl2yARYJNelnRD4AOER6hdOEReEgX7vO8REiKpGmup7u3S6YBsAo8BSQdDqp1EKFWgSwAvoNFBeOmn4FoVMBhX7vCEJgQA0PGUa1vA/yhTnBEh7ADbKE0pocLUqXAo0PMAKTSLCNDoYwbAaCErpen9xg26w7YWEC2GZTcfl1X2YZtCFKQCP9N2I51+SSphB0FBCiU0nJhMJfy/D7LAPs/VhKhEiJIuCgVCsXvtLmHaJXstTIutraK1S34LAJfY0Y86PcVXUZA9oWpeajf9HjIFh4+2ywbUcmAjNghLtrK3v2I3B81Y0f4uvzZwNzxMwL8CEUIuER0m9l2jaAo/ibhgBhRYOoUvgK5AnhoQncJgED4tW0LijkoEkKx08UjBAI83MLDys+nwDtVp0cQVqXV0pGWupII8FB7LV8OQSKoRVFhToBnjw2Hy9aWkOdj7d8BoOPzUojwYf1PhaJS7rTAVJWy/fak0g/f4m1SyPr9LSCGsdEGJ7J0k1xZ0ey1ICj7SwCI3d27RVrv/VoJT1wT0RBRV6RA+yR/qsmVMA0tivztmfXPqm4QjcmZFY3umv2Uha2K/o/rKn50fAc1lbSxnNo0DMrRoVwkMR2wlUlIWuvNzFwt5UFDdFONYO/s7OwovOJBCEhCMlyGvHELAbg6Wj0Wan76l/uqOYQVxLDXarVaPkPwjHBlKN4iRIlvUUfmnqgrpSn41LOCKoa0KrR2hJK0m4s6uBrTqQL2asyywK8Nc1trX1RSHvyMGElatJI0T0UZq9C9JGvpcI2K9q7R4TUTY2qo7Rwe2AGhxkyqeTuBVV0xh1iXIwYkbSKtU0VmrLLOC1iAIiXT8t3kUki2mbrN7IYwYZUYn28OHSIswCGsDkMDGzMIPFxNKAv2P0FrM7imKbJPXVyJuKK5+3XZYsDzrxSxpr3i0Ycc8bNY2C2PRTGoFBLo2qRF9UYm08vEhYuBZkJW51JxAsorkaw9DADh6zGsTBrDo03olvNclNkwVGiXo6Na22aIi29GtZ6fXVKgg6PlYwSiViPTPiOA69XWKfj8AVxH0cUlophovuGO+N4wbB/aU+SDtNc7erL+p3ezuljsbVC/ullfF5x/wp3buc3LWmf8F+HL5vXLLf+FMN+78R/u9c6IOQ2w3QUmvwBXF06NKe80oN6/9ML5fOnn6vcHl+ZRowqx/fF86l5GfSLgzJhPCgVf8efFzyLskitzwNROzhL0rJjayZl9nAXz3cHseZwR80kAXOjOUUPkndOGfSKmvHMGJ4/HFNtncXLq91Fpj0GcBbL8/2+KrXHh6pkEe+GYZ6dj0Ln93+1fWD6gy8gn5sYAAAAASUVORK5CYII=");
        Bitmap bitmap;
        using (var stream = new MemoryStream(bytes))
        using (var original = Image.FromStream(stream)) bitmap = new Bitmap(original);
        var picture = new PictureBox { Location = new Point(28,12), Size = new Size(240,55), SizeMode = PictureBoxSizeMode.Zoom, Image = bitmap };
        form.Controls.Add(picture);
        form.Disposed += delegate { bitmap.Dispose(); };
    }
    static bool Welcome() {
        using (var form = SetupForm("RS Nextward | ARS Distributors Setup", 342)) {
            AddLogo(form);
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
            AddLogo(form);
            form.Controls.Add(TextLabel("Preparing your installation",28,72,504,38,19,true,Ink));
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
    static void CheckExtractionSpace(string path, long bytes) {
        var drive=new DriveInfo(Path.GetPathRoot(Path.GetFullPath(path)));
        long required=checked(bytes+Math.Max(256L*1024*1024,bytes/10));
        if(!drive.IsReady || drive.DriveType!=DriveType.Fixed)
            throw new IOException("A local fixed drive is required for setup staging.");
        long available=drive.AvailableFreeSpace;
        if(available<required)
            throw new IOException(String.Format("Not enough free space on {0} for setup extraction. Required: {1:F2} GB; available: {2:F2} GB. Free space and reopen Setup.",drive.Name,required/1073741824.0,available/1073741824.0));
    }
    // Check every directory before traversing it. Never follow junctions or
    // delete anything except the current launcher's unique staging directory.
    static void AssertUnlinkedTree(string path) {
        if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
            throw new IOException("Linked staging path; files retained.");
        foreach(string child in Directory.GetFileSystemEntries(path)) {
            var attrs=File.GetAttributes(child);
            if((attrs&FileAttributes.ReparsePoint)!=0)throw new IOException("Linked staging entry; files retained.");
            if((attrs&FileAttributes.Directory)!=0)AssertUnlinkedTree(child);
        }
    }
    static void CleanupCompletedStaging(string root) {
        string folder=Path.GetDirectoryName(root);
        string local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if(!String.Equals(Path.GetDirectoryName(folder),local,StringComparison.OrdinalIgnoreCase)||
           !System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(folder),"^AS[0-9a-f]{10}$")||
           Path.GetFileName(root)!="ARS-Distributor")return;
        try {
            for(var d=new DirectoryInfo(folder);d!=null;d=d.Parent)
                if((d.Attributes&FileAttributes.ReparsePoint)!=0)return;
            AssertUnlinkedTree(folder);
            Directory.Delete(folder,true);
        } catch(IOException) {} catch(UnauthorizedAccessException) {}
    }
    static string Prepare(bool verify, Action<int,string> report) {
            using (var stream = OpenPayload())
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                long expandedBytes=0;
                foreach (var item in zip.Entries) {
                    var name = item.FullName;
                    if (!name.StartsWith("ARS-Distributor/", StringComparison.Ordinal) ||
                        name.IndexOfAny(new char[] {'\\', ':', '\0', '*', '?', '"', '<', '>', '|'}) >= 0 ||
                        !names.Add(name)) throw new InvalidDataException("Invalid embedded package path.");
                    foreach (var part in name.Split('/')) {
                        if (part.Length == 0 || part == "." || part == ".." || part.EndsWith(".") || part.EndsWith(" "))
                            throw new InvalidDataException("Invalid embedded package path.");
                    }
                    expandedBytes=checked(expandedBytes+item.Length);
                    using (var input = item.Open()) { input.CopyTo(Stream.Null); }
                }
                foreach (var required in new string[] {"Setup-ARS-Distributor.vbs", "PILOT-FILES.json", "scripts/setup-wizard.ps1"})
                    if (!names.Contains("ARS-Distributor/" + required)) throw new InvalidDataException("Missing embedded setup file.");
                if (verify) return null;
                report(0,"Extracting installation files...");
                // Keep the source across restart, using a short per-user staging
                // path compatible with legacy .NET Framework and PowerShell 5.1.
                string baseFolder = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                CheckExtractionSpace(baseFolder,expandedBytes);
                string folder = Path.Combine(baseFolder, "AS" + Guid.NewGuid().ToString("N").Substring(0,10));
                foreach (var item in zip.Entries) {
                    string target = Path.Combine(folder, item.FullName.Replace('/', Path.DirectorySeparatorChar));
                    if (target.Length >= 260 || target.Substring(0,target.LastIndexOf(Path.DirectorySeparatorChar)).Length >= 248)
                        throw new PathTooLongException("The package contains a path too long for this Windows profile: " + item.FullName + ". Contact RS Nextward support.");
                }
                if (Directory.Exists(folder) || File.Exists(folder)) throw new IOException("Setup staging location already exists. Reopen Setup.");
                Directory.CreateDirectory(folder);
                try {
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
                } catch {
                    // Only remove this attempt’s newly created staging folder.
                    CleanupCompletedStaging(Path.Combine(folder,"ARS-Distributor"));
                    throw;
                }
            }
    }
    [STAThread]
    static int Main(string[] args) {
        bool verify = args.Length == 1 && args[0] == "--verify-payload";
        bool testExtraction = args.Length == 1 && args[0] == "--test-extraction";
        try {
            if (verify) { Prepare(true,null); return 0; }
            if (testExtraction) {
                string extracted=Prepare(false,delegate(int percent,string message) {});
                Directory.Delete(Path.GetDirectoryName(extracted),true);
                return 0;
            }
            if (args.Length != 0) throw new ArgumentException("Unsupported setup argument.");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (!Welcome()) return 0;
            string root=PrepareWithProgress();
                var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "wscript.exe"));
                info.Arguments = "\"" + Path.Combine(root, "Setup-ARS-Distributor.vbs") + "\"";
                info.WorkingDirectory = root;
                info.UseShellExecute = false;
                info.EnvironmentVariables["ARS_NATIVE_SETUP_STAGING"]=root;
                using (var process = Process.Start(info)) {
                    if (process == null) throw new InvalidOperationException("Unable to launch Setup.");
                    process.WaitForExit();
                    // Only a completed wizard explicitly requests cleanup. Exit 0
                    // also represents cancellation or a pending reboot; retain those sources.
                    if(process.ExitCode==23){CleanupCompletedStaging(root);return 0;}
                    return process.ExitCode;
                }
        } catch (Exception error) {
            if (!verify && !testExtraction) MessageBox.Show("Setup could not complete. Existing business data has not been removed.\n\n" + error.Message, "RS Nextward | Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
