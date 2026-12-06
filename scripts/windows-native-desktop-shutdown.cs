// Ordinary window shutdown only. Never starts another process, kills a
// process, stops PostgreSQL, or clears an incident/update marker.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

public sealed class ArsRecoveryRequiredException : IOException {
    public ArsRecoveryRequiredException() : base("Business data protection is active. No further transactions can be accepted until the incident is reviewed.") {}
}

public static class ArsNativeShutdown {
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool GetNamedPipeServerProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe, out uint pid);

    private static void Plain(string p) {
        for (string current = p; !String.IsNullOrEmpty(current); current = Path.GetDirectoryName(current)) {
            if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Unexpected linked desktop control path.");
        }
    }
    private static byte[] ReadRecord(string p) {
        Plain(p);
        using (var stream = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.Read)) {
            if (stream.Length < 1 || stream.Length > 8192) throw new IOException("Invalid desktop control record.");
            byte[] raw = new byte[(int)stream.Length];
            int offset = 0;
            while (offset < raw.Length) {
                int n = stream.Read(raw, offset, raw.Length-offset);
                if (n == 0) throw new IOException("Desktop record changed.");
                offset += n;
            }
            return raw;
        }
    }
    private static string Digest(byte[] bytes) {
        using (var sha = SHA256.Create()) return Convert.ToBase64String(sha.ComputeHash(bytes));
    }
    private static string Field(Dictionary<string,object> record, string key) {
        object value;
        if (!record.TryGetValue(key,out value) || !(value is string)) throw new IOException("Invalid desktop record field.");
        return (string)value;
    }
    private static void AssertNoListener() {
        foreach (var endpoint in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners())
            if (endpoint.Port == 3000) throw new IOException("Port 3000 is still listening. Shutdown evidence retained.");
    }
    private static byte[] DecodeSecret(string encoded) {
        // Windows PowerShell ConvertFrom-SecureString with no key uses
        // DPAPI CurrentUser and serializes the protected UTF-16 bytes as hex.
        if (encoded.Length < 2 || encoded.Length > 4096 || encoded.Length % 2 != 0 || !Regex.IsMatch(encoded,@"\A[0-9a-fA-F]+\z"))
            throw new IOException("Invalid protected desktop credential.");
        byte[] cipher = new byte[encoded.Length/2], clear = null;
        try {
            for (int i=0;i<cipher.Length;i++) cipher[i]=Byte.Parse(encoded.Substring(i*2,2),NumberStyles.HexNumber,CultureInfo.InvariantCulture);
            clear=ProtectedData.Unprotect(cipher,null,DataProtectionScope.CurrentUser);
            if (clear.Length != 128) throw new IOException("Invalid desktop shutdown credential length.");
            byte[] command=new byte[65];
            for(int i=0;i<64;i++){
                byte b=clear[i*2];
                if(clear[i*2+1]!=0 || !((b>=48&&b<=57)||(b>=97&&b<=102))) {
                    Array.Clear(command,0,command.Length); throw new IOException("Invalid desktop shutdown credential.");
                }
                command[i]=b;
            }
            command[64]=10;
            return command;
        } finally {
            Array.Clear(cipher,0,cipher.Length);
            if(clear!=null)Array.Clear(clear,0,clear.Length);
        }
    }
    public static void Close(string project, string localAppData, int expectedPid, long expectedTicks) {
        if (expectedPid<1 || expectedTicks<1 || !Path.IsPathRooted(project) || !Path.IsPathRooted(localAppData)) throw new IOException("Exact desktop identity required.");
        project=Path.GetFullPath(project).TrimEnd(Path.DirectorySeparatorChar);
        string control=Path.Combine(localAppData,"RS Nextward","ARS Distributor","desktop-control");
        string recordPath=Path.Combine(control,"instance.json");
        using(var mutex=new Mutex(false,@"Local\ARSDistributorPOSLauncher")) {
            bool owns=false;
            try {
                try {owns=mutex.WaitOne(5000);} catch(AbandonedMutexException){owns=true;throw new IOException("Interrupted startup requires review.");}
                if(!owns)throw new IOException("ARS startup or maintenance is in progress.");
                byte[] raw=ReadRecord(recordPath);
                string hash=Digest(raw);
                var record=new JavaScriptSerializer {MaxJsonLength=8192,RecursionLimit=8}.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(raw).TrimStart('\uFEFF'));
                object schema,pid;
                if(record==null || !record.TryGetValue("schema",out schema) || !(schema is int) || (int)schema!=1 ||
                    !record.TryGetValue("pid",out pid) || !(pid is int) || (int)pid!=expectedPid ||
                    !String.Equals(Field(record,"project"),project,StringComparison.OrdinalIgnoreCase) ||
                    Field(record,"startedUtc")!=expectedTicks.ToString(CultureInfo.InvariantCulture))
                    throw new IOException("Desktop window belongs to a different session.");
                string pipeName=Field(record,"pipe");
                if(!Regex.IsMatch(pipeName,@"\Aars-pos-[a-f0-9]{32}\z"))throw new IOException("Invalid desktop pipe identity.");
                using(var process=Process.GetProcessById(expectedPid)){
                    // Cache a real process handle while it is alive.
                    if(process.Handle==IntPtr.Zero || process.HasExited ||
                       process.StartTime.ToUniversalTime().Ticks!=expectedTicks ||
                       !String.Equals(process.ProcessName,"node",StringComparison.OrdinalIgnoreCase))
                        throw new IOException("Desktop process identity mismatch.");
                    using(var pipe=new NamedPipeClientStream(".",pipeName,PipeDirection.InOut,PipeOptions.Asynchronous)){
                        pipe.Connect(3000);
                        uint pipePid;
                        if(!GetNamedPipeServerProcessId(pipe.SafePipeHandle,out pipePid)||pipePid!=(uint)expectedPid||process.HasExited||Digest(ReadRecord(recordPath))!=hash)
                            throw new IOException("Desktop shutdown pipe identity mismatch.");
                        byte[] command=DecodeSecret(Field(record,"protectedSecret"));
                        try {pipe.Write(command,0,command.Length);pipe.Flush();}
                        finally {Array.Clear(command,0,command.Length);}
                        using(var reader=new StreamReader(pipe,Encoding.UTF8,false,256,true)){
                            var reply=reader.ReadLineAsync();
                            if(!reply.Wait(5000))throw new IOException("ARS did not confirm shutdown. Keep PostgreSQL running and open the Maintenance Center for review.");
                            if(reply.Result=="REVIEW_REQUIRED")throw new ArsRecoveryRequiredException();
                            if(reply.Result!="SHUTDOWN_REQUESTED")throw new IOException("Shutdown acknowledgement not verified. Existing business records remain protected.");
                        }
                    }
                    if(!process.WaitForExit(120000)||process.ExitCode!=0)throw new IOException("Graceful POS exit not verified. Shutdown evidence retained.");
                    AssertNoListener();
                    if(Digest(ReadRecord(recordPath))!=hash)throw new IOException("Desktop session evidence changed.");
                    File.Move(recordPath,Path.Combine(control,"closed-instance-"+Guid.NewGuid().ToString("N")+".json"));
                }
            } finally {if(owns)mutex.ReleaseMutex();}
        }
    }
}
