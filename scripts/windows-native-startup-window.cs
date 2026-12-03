using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

// A responsive, indeterminate startup screen. It does not authorize startup,
// perform database operations, or cancel the protected launcher process.
internal sealed class ArsStartupWindow : Form {
    private readonly Label stage = new Label(), elapsed = new Label();
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly Timer timer = new Timer();
    private Process worker;
    private bool finished;
    private volatile bool reportedFailure;
    private readonly string project;
    private static readonly Dictionary<string,string> stages = new Dictionary<string,string>{
        {"installation","Checking installation and recovery evidence"},
        {"docker","Preparing Docker Desktop"},
        {"database","Connecting to PostgreSQL"},
        {"verify","Verifying the registered database"},
        {"recovery","Reviewing the previous POS session"},
        {"server","Preparing the business workspace"},
        {"window","Opening ARS Distributors"},
        {"failed","Startup stopped. Review the ARS message."}
    };
    internal ArsStartupWindow(string root) {
        project=root;
        Text="RS Nextward | ARS Distributors";
        Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;
        ClientSize=new Size(540,245);
        FormBorderStyle=FormBorderStyle.FixedDialog;
        MaximizeBox=false; MinimizeBox=true; ControlBox=true;
        BackColor=Color.White;
        var brand=new Label {Text="RS Nextward",Font=new Font("Segoe UI",24,FontStyle.Bold|FontStyle.Italic),ForeColor=Color.FromArgb(16,76,121),AutoSize=true,Location=new Point(28,20)};
        var title=new Label {Text="ARS Distributors",Font=new Font("Segoe UI",16,FontStyle.Bold),AutoSize=true,Location=new Point(30,75)};
        stage.Text="Starting the application";stage.Font=new Font("Segoe UI",11);stage.Location=new Point(30,120);stage.Size=new Size(480,34);
        var bar=new ProgressBar {Style=ProgressBarStyle.Marquee,MarqueeAnimationSpeed=28,Location=new Point(30,160),Size=new Size(480,14)};
        elapsed.Text="Elapsed: 0 s";elapsed.ForeColor=Color.DimGray;elapsed.Font=new Font("Segoe UI",10);elapsed.AutoSize=true;elapsed.Location=new Point(30,192);
        Controls.AddRange(new Control[]{brand,title,stage,bar,elapsed});
        timer.Interval=250;
        timer.Tick+=delegate {elapsed.Text="Elapsed: "+((int)clock.Elapsed.TotalSeconds).ToString(CultureInfo.InvariantCulture)+" s";};
        Shown+=async delegate {timer.Start();await RunLauncher();};
    }
    private void Observe(string line) {
        if (String.IsNullOrEmpty(line)||line.Length>100||IsDisposed) return;
        Match match=Regex.Match(line,@"\AARS_STARTUP_STAGE ([a-z]+) ([0-9]{1,12})\z");
        string label;
        if(!match.Success||!stages.TryGetValue(match.Groups[1].Value,out label))return;
        if(match.Groups[1].Value=="failed")reportedFailure=true;
        try {BeginInvoke((Action)(()=>{if(!IsDisposed)stage.Text=label;}));}catch(InvalidOperationException){}
    }
    private async Task RunLauncher() {
        try {
            string script=Path.Combine(project,"scripts","start-local.ps1");
            if (!File.Exists(script))throw new IOException("ARS startup files are missing.");
            string executable=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),@"WindowsPowerShell\v1.0\powershell.exe");
            var info=new ProcessStartInfo(executable,"-NoProfile -ExecutionPolicy Bypass -File \""+script+"\" -DesktopLaunch");
            info.WorkingDirectory=project;info.UseShellExecute=false;info.CreateNoWindow=true;
            info.RedirectStandardOutput=true;info.RedirectStandardError=true;
            worker=new Process {StartInfo=info};
            worker.OutputDataReceived+=delegate(object sender,DataReceivedEventArgs e){Observe(e.Data);};
            // Drain stderr, never display arbitrary content or credentials.
            worker.ErrorDataReceived+=delegate{};
            if(!worker.Start())throw new IOException("ARS startup could not begin.");
            worker.BeginOutputReadLine();worker.BeginErrorReadLine();
            // Do not wait indefinitely on a redirected pipe inherited by a
            // long-lived child. The launcher process itself is the boundary.
            int code=await Task.Run(()=>{while(!worker.WaitForExit(250)){} return worker.ExitCode;});
            if(code!=0&&!reportedFailure)MessageBox.Show(this,"Startup could not complete. Open the RS Nextward Maintenance Center to review the installation.",Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);
            // Launcher already presents specific actionable errors.
        } catch(Exception ex) {
            MessageBox.Show(this,ex.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Error);
        } finally {
            timer.Stop();if(worker!=null)worker.Dispose();finished=true;if(!IsDisposed)Close();
        }
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        base.OnFormClosing(e);
        // Never terminate a launcher half way through recovery or initialization.
        if(!finished && e.CloseReason==CloseReason.UserClosing)e.Cancel=true;
    }
}
