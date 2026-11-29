using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Diagnostics;
using System.Windows.Forms;
using System.Collections.Generic;

[assembly: AssemblyTitle("ARS Distributor Setup")]
[assembly: AssemblyCompany("RS Nextward")]
[assembly: AssemblyProduct("ARS Distributor")]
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
    [STAThread]
    static int Main(string[] args) {
        bool verify = args.Length == 1 && args[0] == "--verify-payload";
        try {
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
                if (verify) return 0;
                if (args.Length != 0) throw new ArgumentException("Unsupported setup argument.");
                if (MessageBox.Show("Thank you for choosing RS Nextward.\n\nExtract the ARS Distributor pilot setup files and open Setup? Internet access may be required.", "RS Nextward | ARS Distributor Setup", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return 0;
                // Keep the extracted source across restart; do not use an auto-deleted temp folder.
                string baseFolder = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string folder = Path.Combine(baseFolder, "ARS-Pilot-Setup-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(folder);
                foreach (var item in zip.Entries) {
                    string target = Path.GetFullPath(Path.Combine(folder, item.FullName));
                    if (!target.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Package path escapes setup folder.");
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (var input = item.Open())
                    using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write)) input.CopyTo(output);
                }
                string root = Path.Combine(folder, "ARS-Distributor");
                var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "wscript.exe"));
                info.Arguments = "\"" + Path.Combine(root, "Setup-ARS-Distributor.vbs") + "\"";
                info.WorkingDirectory = root;
                info.UseShellExecute = false;
                using (var process = Process.Start(info)) {
                    if (process == null) throw new InvalidOperationException("Unable to launch Setup.");
                    process.WaitForExit();
                    return process.ExitCode;
                }
            }
        } catch (Exception error) {
            if (!verify) MessageBox.Show("Setup could not complete. Existing business data has not been removed.\n\n" + error.Message, "RS Nextward | Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
