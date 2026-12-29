// Fixed Windows forms for the Dell TEST recovery tool. No shell, input
// arguments, file storage, transcript, or clipboard transfer of credentials.
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';

export const ownerFormScript=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$config=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
$form=New-Object System.Windows.Forms.Form
$form.Text='ARS Distributors  |  Dell TEST 1.1.10'
$form.StartPosition='CenterScreen'
$form.AutoScaleMode='Dpi'
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$form.MinimizeBox=$false
$form.TopMost=$true
$form.ClientSize=[Drawing.Size]::new(530,332)
$form.Font=[Drawing.Font]::new('Segoe UI',10)
$form.BackColor=[Drawing.Color]::White
function LabelAt($text,$top,$height){
 $label=New-Object System.Windows.Forms.Label
 $label.SetBounds(24,$top,482,$height)
 $label.Text=$text
 $label.UseMnemonic=$false
 $form.Controls.Add($label)
 return $label
}
function InputAt($top,$hidden,$length){
 $box=New-Object System.Windows.Forms.TextBox
 $box.SetBounds(24,$top,482,30)
 $box.MaxLength=$length
 $box.UseSystemPasswordChar=$hidden
 $form.Controls.Add($box)
 return $box
}
$heading=LabelAt $config.title 18 36
$heading.Font=[Drawing.Font]::new('Segoe UI',14,[Drawing.FontStyle]::Bold)
$heading.ForeColor=[Drawing.Color]::FromArgb(21,45,75)
$info=LabelAt $config.detail 61 85
$first=$null
$second=$null
switch($config.kind){
 'LOGIN' {
  $null=LabelAt 'ARS administrator email' 136 24
  $first=InputAt 161 $false 254
  $null=LabelAt 'ARS password' 198 24
  $second=InputAt 223 $true 128
 }
 'REVIEW' {
  $null=LabelAt 'Type RESUME only if all records are correct.' 174 27
  $first=InputAt 203 $false 20
 }
 'PHONE' {
  $null=LabelAt 'Six-digit authenticator code' 159 27
  $first=InputAt 189 $true 12
 }
 'GOOGLE' { $form.TopMost=$false }
 default {throw 'Unexpected dialog.'}
}
$ok=New-Object System.Windows.Forms.Button
$ok.SetBounds(342,276,164,36)
$ok.Text=$config.button
$ok.DialogResult='OK'
$ok.BackColor=[Drawing.Color]::FromArgb(21,45,75)
$ok.ForeColor=[Drawing.Color]::White
$ok.FlatStyle='Flat'
$form.Controls.Add($ok)
$cancel=New-Object System.Windows.Forms.Button
$cancel.SetBounds(204,276,126,36)
$cancel.Text='Cancel'
$cancel.DialogResult='Cancel'
$form.Controls.Add($cancel)
$form.CancelButton=$cancel
if($config.kind -ne 'GOOGLE'){$form.AcceptButton=$ok}
if($null -ne $first){$form.ActiveControl=$first}
$timer=New-Object System.Windows.Forms.Timer
$timer.Interval=[int]$config.timeout
$timer.Add_Tick({$form.Tag='timeout';$form.Close()})
$timer.Start()
try{
 $answer=$form.ShowDialog()
 $response=@{status='cancel'}
 if($form.Tag -eq 'timeout'){$response.status='timeout'}
 elseif($answer -eq [Windows.Forms.DialogResult]::OK){
  $response.status='ok'
  if($null -ne $first){$response.first=$first.Text}
  if($null -ne $second){$response.second=$second.Text}
 }
 $bytes=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $response -Compress))
 [Console]::Out.Write([Convert]::ToBase64String($bytes))
}finally{
 $timer.Stop()
 $timer.Dispose()
 if($null -ne $first){$first.Clear()}
 if($null -ne $second){$second.Clear()}
 $form.Dispose()
}
`;
function stop(reviewCode){throw Object.assign(Error('Dell owner dialog closed.'),{reviewCode});}
export function dialogConfig(kind,summary){
 const timeout=300000;
 switch(kind){
 case 'LOGIN':return {kind,timeout,title:'Sign in to ARS',button:'Check records',
  detail:'Use your local ARS login. Leave ARS closed and Docker running. The checks may take several minutes.'};
 case 'REVIEW':{
  const {invoices,credit,latest}=summary;
  if(![invoices,credit,latest].every(v=>typeof v==='string'&&/^\d{1,20}(?:\.\d{1,10})?$/.test(v)))stop('TOTALS');
  return {kind,timeout,title:'Check your records',button:'Continue',
   detail:'Credit invoices    '+invoices+'     Total Rs. '+credit+'\r\nLatest invoice    Rs. '+latest+
   '\r\nCancel if a sale, payment or stock change is missing. After verification the interruption will be archived.'};
 }
 case 'GOOGLE':return {kind,timeout:180000,title:'Complete Google sign-in',button:'I signed in',
  detail:'Use your registered Google account in the browser. After sign-in succeeds, return to this window and choose I signed in. If sign-in fails, choose Cancel.'};
 case 'PHONE':return {kind,timeout:90000,title:'Verify your phone',button:'Verify and recover',
  detail:'Enter a fresh code from your existing authenticator app. This uses the one-time approval if verified. Keep ARS closed until you see the result.'};
 default:stop('DIALOG');
 }
}
export function parseDialog(kind,data){
 let result;
 try{result=JSON.parse(Buffer.from(data.trim(),'base64').toString('utf8'));}catch{stop(kind+'-REPLY');}
 if(result?.status==='cancel')stop('CANCELLED');
 if(result?.status==='timeout')stop(kind+'-TIMEOUT');
 if(result?.status!=='ok')stop(kind+'-REPLY');
 switch(kind){
 case 'LOGIN':
  if(typeof result.first!=='string'||!result.first.trim()||typeof result.second!=='string'||!result.second)stop('LOGIN-EMPTY');
  return {email:result.first.trim(),password:result.second};
 case 'REVIEW':return result.first==='RESUME';
 case 'GOOGLE':return true;
 case 'PHONE':
  if(typeof result.first!=='string'||!/^\d{6}$/.test(result.first))stop('PHONE-FORMAT');
  return result.first;
 default:stop('DIALOG');
 }
}
export function ownerDialog(kind,summary){
 const config=dialogConfig(kind,summary);
 if(process.platform!=='win32')stop('WINDOWS');
 const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 let reply;
 try{
  reply=execFileSync(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',ownerFormScript],{
   input:JSON.stringify(config),encoding:'utf8',windowsHide:true,timeout:config.timeout+30000,
   stdio:['pipe','pipe','pipe'],maxBuffer:16384});
 }catch{stop(kind+'-DIALOG');}
 return parseDialog(kind,reply);
}
