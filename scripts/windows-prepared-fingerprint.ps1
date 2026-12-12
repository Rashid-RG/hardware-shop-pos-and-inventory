# Local prepared-release integrity record. Not a substitute for a signed release or trusted build.
# The compiled scanner computes the same canonical digest, with full-content
# SHA-256, stable read handles, metadata checks and refusal of reparse points.
function Initialize-ArsPreparedIntegrity {
 if ('ArsPreparedIntegrityV1' -as [type]) {return}
 $source = @'
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;

public static class ArsPreparedIntegrityV1 {
    private static string Hex(byte[] value) {
        return BitConverter.ToString(value).Replace("-", "").ToLowerInvariant();
    }
    private static void CheckDirectory(DirectoryInfo directory) {
        directory.Refresh();
        if (!directory.Exists || (directory.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new IOException("Invalid or linked directory.");
    }
    public sealed class Result {
        public int Files { get; set; }
        public string Digest { get; set; }
    }
    public static Result Scan(string path) {
        string root = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
        DirectoryInfo rootDirectory = new DirectoryInfo(root);
        for (DirectoryInfo parent = rootDirectory; parent != null; parent = parent.Parent)
            CheckDirectory(parent);
        var queue = new Queue<DirectoryInfo>();
        var records = new List<string>();
        queue.Enqueue(rootDirectory);
        using (SHA256 sha = SHA256.Create()) {
            while (queue.Count > 0) {
                DirectoryInfo directory = queue.Dequeue();
                CheckDirectory(directory);
                foreach (FileSystemInfo item in directory.EnumerateFileSystemInfos()) {
                    if ((item.Attributes & FileAttributes.ReparsePoint) != 0)
                        throw new IOException("Prepared release contains a reparse point.");
                    string relative = item.FullName.Substring(root.Length + 1).Replace('\\', '/');
                    if (relative.IndexOfAny(new char[] {'\r','\n','\t'}) >= 0)
                        throw new IOException("Invalid fingerprint path.");
                    if (relative == ".ars-prepared-fingerprint.json") {
                        if ((item.Attributes & FileAttributes.Directory) != 0)
                            throw new IOException("Invalid fingerprint record.");
                        continue;
                    }
                    if ((item.Attributes & FileAttributes.Directory) != 0) {
                        queue.Enqueue((DirectoryInfo)item);
                        continue;
                    }
                    if (records.Count >= 200000)
                        throw new IOException("Prepared release exceeds fingerprint file limit.");
                    var file = (FileInfo)item;
                    long length = file.Length;
                    DateTime modified = file.LastWriteTimeUtc;
                    using (var stream = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.SequentialScan)) {
                        if (stream.Length != length)
                            throw new IOException("Prepared file length changed.");
                        string hash = Hex(sha.ComputeHash(stream));
                        file.Refresh();
                        if (!file.Exists || file.Length != length || file.LastWriteTimeUtc != modified || stream.Length != length || (file.Attributes & FileAttributes.ReparsePoint) != 0)
                            throw new IOException("Prepared file changed.");
                        records.Add(relative + "\t" + length.ToString(CultureInfo.InvariantCulture) + "\t" + hash);
                    }
                }
                CheckDirectory(directory);
            }
            records.Sort(StringComparer.Ordinal);
            return new Result { Files = records.Count, Digest = Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(string.Join("\n", records.ToArray())))) };
        }
    }

    private static void CheckAncestors(string path) {
        for (DirectoryInfo parent = new DirectoryInfo(path); parent != null; parent = parent.Parent)
            CheckDirectory(parent);
    }
    private static string StableFileHash(string path, SHA256 sha) {
        CheckAncestors(Path.GetDirectoryName(path));
        FileInfo file = new FileInfo(path);
        if (!file.Exists || (file.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new IOException("Invalid or linked signed source file.");
        long length = file.Length;
        DateTime modified = file.LastWriteTimeUtc;
        using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.SequentialScan)) {
            if (stream.Length != length) throw new IOException("Signed source file length changed.");
            string hash = Hex(sha.ComputeHash(stream));
            file.Refresh();
            if (!file.Exists || file.Length != length || stream.Length != length || file.LastWriteTimeUtc != modified ||
                (file.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Signed source file changed.");
            return hash;
        }
    }
    // The clean directory is an independently signature- and archive-verified
    // publisher snapshot. Verify every source byte and reject unexpected files.
    public static void VerifyPublisherTree(string cleanPath, string projectPath) {
        string clean = Path.GetFullPath(cleanPath).TrimEnd(Path.DirectorySeparatorChar);
        string project = Path.GetFullPath(projectPath).TrimEnd(Path.DirectorySeparatorChar);
        CheckAncestors(clean);
        CheckAncestors(project);
        var allowed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var queue = new Queue<DirectoryInfo>();
        queue.Enqueue(new DirectoryInfo(clean));
        using (SHA256 sha = SHA256.Create()) {
            while (queue.Count > 0) {
                DirectoryInfo directory = queue.Dequeue();
                CheckDirectory(directory);
                foreach (FileSystemInfo item in directory.EnumerateFileSystemInfos()) {
                    if ((item.Attributes & FileAttributes.ReparsePoint) != 0)
                        throw new IOException("Linked publisher snapshot entry.");
                    if ((item.Attributes & FileAttributes.Directory) != 0) {
                        queue.Enqueue((DirectoryInfo)item);
                        continue;
                    }
                    string relative = item.FullName.Substring(clean.Length+1);
                    if (!allowed.Add(relative) || allowed.Count > 25000 ||
                        StableFileHash(Path.Combine(project, relative), sha) != StableFileHash(item.FullName, sha))
                        throw new IOException("Signed source file differs.");
                }
                CheckDirectory(directory);
            }
            queue.Enqueue(new DirectoryInfo(project));
            var reserved = new HashSet<string>(StringComparer.Ordinal) {
                ".ars-release.zip", ".ars-release-manifest.json",
                ".ars-release-manifest.sig", ".ars-prepared-fingerprint.json"
            };
            while (queue.Count > 0) {
                DirectoryInfo directory = queue.Dequeue();
                CheckDirectory(directory);
                foreach (FileSystemInfo item in directory.EnumerateFileSystemInfos()) {
                    if ((item.Attributes & FileAttributes.ReparsePoint) != 0)
                        throw new IOException("Linked prepared release entry.");
                    string relative = item.FullName.Substring(project.Length+1);
                    if ((item.Attributes & FileAttributes.Directory) != 0) {
                        if (relative == "dist" || relative == "node_modules") continue;
                        queue.Enqueue((DirectoryInfo)item);
                    } else if (!reserved.Contains(relative) && !allowed.Contains(relative)) {
                        throw new IOException("Unexpected prepared source file.");
                    }
                }
                CheckDirectory(directory);
            }
        }
    }
}
'@
 Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop
}
function Get-ArsPreparedFingerprint([string]$Root) {
 Initialize-ArsPreparedIntegrity
 $actual=[ArsPreparedIntegrityV1]::Scan($Root)
 [pscustomobject]@{schema=1;algorithm='sha256';files=$actual.Files;digest=$actual.Digest}
}
function Assert-ArsPublisherTree([string]$Clean,[string]$Project) {
 Initialize-ArsPreparedIntegrity
 [ArsPreparedIntegrityV1]::VerifyPublisherTree($Clean,$Project)
}
function Assert-ArsPreparedFingerprint([string]$Root) {
  $path = Join-Path $Root '.ars-prepared-fingerprint.json'
  $item = Get-Item -LiteralPath $path -Force
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -gt 4096) { throw 'Invalid prepared fingerprint record.' }
  $record = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
  $actual = Get-ArsPreparedFingerprint $Root
  if ($record.schema -ne 1 -or $record.algorithm -cne 'sha256' -or $record.files -ne $actual.files -or $record.digest -cne $actual.digest) { throw 'Prepared release fingerprint mismatch. Do not activate.' }
  return $actual
}

# Recovery script integrity observation, separate from prepared-build evidence.
function Get-ArsRecoveryToolsFingerprint([string]$Root) {
  $rootPath=[IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar)
  $cursor=$rootPath
  while ($cursor) {
    $item=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid recovery directory.'}
    $cursor=Split-Path -Parent $cursor
  }
  $queue=New-Object 'System.Collections.Generic.Queue[string]'
  $queue.Enqueue($rootPath)
  $records=New-Object 'System.Collections.Generic.List[string]'
  while ($queue.Count) {
    foreach ($item in Get-ChildItem -LiteralPath ($queue.Dequeue()) -Force -ErrorAction Stop) {
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Recovery tools contain a reparse point.'}
      $relative=$item.FullName.Substring($rootPath.Length+1).Replace('\','/')
      if ($relative -match '[\r\n\t]' -or $records.Count -ge 200000) {throw 'Invalid recovery inventory.'}
      if ($item.PSIsContainer) {
        if ($item.Name -ceq '__pycache__') {continue}
        $records.Add("D	$relative")
        $queue.Enqueue($item.FullName)
        continue
      }
      if ($item.Extension -in @('.pyc','.pyo')) {throw 'Unexpected standalone bytecode.'}
      $stream=[IO.File]::Open($item.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
      $sha=[Security.Cryptography.SHA256]::Create()
      try {
        $length=$stream.Length
        $hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()
        $after=Get-Item -LiteralPath $item.FullName -Force -ErrorAction Stop
        if ($length -ne $item.Length -or $after.Length -ne $length -or $after.LastWriteTimeUtc -ne $item.LastWriteTimeUtc -or ($after.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Recovery file changed.'}
        $records.Add("F	$relative	$length	$hash")
      } finally {$sha.Dispose();$stream.Dispose()}
    }
  }
  $lines=$records.ToArray()
  [Array]::Sort($lines,[StringComparer]::Ordinal)
  $sha=[Security.Cryptography.SHA256]::Create()
  try {
    $digest=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(("ars-recovery-tools-v1"+[char]10+($lines -join [char]10))))).Replace('-','').ToLowerInvariant()
    return $digest
  } finally {$sha.Dispose()}
}
