#!/usr/bin/env python3
"""RS Nextward owner-only release preparation UI. Not a customer installer."""
import os
from pathlib import Path
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, simpledialog, ttk

ROOT=Path(__file__).resolve().parents[1]
PYTHON=sys.executable
def main():
    window=tk.Tk()
    window.title("RS Nextward | Offline Release Center")
    window.geometry("780x700")
    window.minsize(680,400)
    frame=ttk.Frame(window,padding=24)
    frame.pack(fill="both",expand=True)
    ttk.Label(frame,text="RS Nextward",font=("TkDefaultFont",20,"bold")).pack(anchor="w")
    ttk.Label(frame,text="ARS Distributors · Owner-only release preparation").pack(anchor="w",pady=(0,16))
    status=tk.StringVar(value="Select an operation. No software or database will be installed.")
    ttk.Label(frame,textvariable=status,wraplength=660).pack(anchor="w",pady=12)
    buttons=[]
    busy=False
    def finished(error):
        nonlocal busy
        busy=False
        for button in buttons:
            button.configure(state="normal")
        status.set("Operation failed. Review the local console." if error else "Operation completed. Output retained locally.")
        if error:
            messagebox.showerror("Release Center",str(error))
    def run(command):
        nonlocal busy
        if busy:
            return
        busy=True
        for button in buttons:
            button.configure(state="disabled")
        status.set("Operation running. Follow any local console prompts. Do not close the window.")
        def work():
            error=None
            try:
                subprocess.run(command,cwd=ROOT,check=True)
            except (OSError,subprocess.CalledProcessError) as exc:
                error=exc
            window.after(0,lambda:finished(error))
        threading.Thread(target=work,daemon=False).start()
    platform=tk.StringVar(value="win32" if os.name=="nt" else "linux")
    ttk.Combobox(frame,textvariable=platform,values=("win32","linux"),state="readonly",width=16).pack(anchor="w")
    def collect():
        parent=filedialog.askdirectory(title="Choose parent folder for new offline-npm directory")
        if parent:
            run(["node",str(ROOT/"scripts/collect-offline-npm.mjs"),str(Path(parent)/"offline-npm"),platform.get()])
    def collect_docker():
        if os.name=="nt":
            if not messagebox.askyesno("Authorization","Confirm that you have appropriate authorization to bundle Docker Desktop for internal use. This does not authorize public distribution."):
                return
            installer=filedialog.askopenfilename(title="Choose official Docker Desktop installer",filetypes=[("Windows executable","*.exe")])
            if not installer:
                return
            digest=simpledialog.askstring("Publisher checksum","Enter independently verified publisher SHA-256 (64 hexadecimal characters):")
            if not digest:
                return
            parent=filedialog.askdirectory(title="Choose parent directory for new internal Docker payload")
            if parent:
                run(["powershell.exe","-NoProfile","-File",str(ROOT/"scripts/collect-windows-offline-docker.ps1"),"-OfficialInstaller",installer,"-ExpectedSha256",digest.strip().lower(),"-OutputDirectory",str(Path(parent)/"internal-docker"),"-ConfirmInternalUse"])
        else:
            if not messagebox.askyesno("Reference environment","Use only a clean, compatible Linux Mint reference computer with current authenticated APT indexes. Continue?"):
                return
            parent=filedialog.askdirectory(title="Choose parent directory for new Mint Docker collection")
            if parent:
                run([PYTHON,str(ROOT/"scripts/mint/collect-offline-docker.py"),str(Path(parent)/"mint-docker-collection")])
    def sign():
        bundle=filedialog.askdirectory(title="Choose reviewed unsigned bundle")
        if not bundle:
            return
        key=filedialog.askopenfilename(title="Choose owner private key (never uploaded)",filetypes=[("PEM key","*.pem")])
        if not key:
            return
        openssl=filedialog.askopenfilename(title="Choose trusted OpenSSL executable")
        if not openssl:
            return
        if not messagebox.askyesno("Release authorization","Have you independently reviewed publisher provenance and exact archive contents? The private key passphrase will be requested in the local console."):
            return
        run([PYTHON,str(ROOT/"scripts/sign-offline-bundle.py"),bundle,key,"--openssl",openssl,"--confirm-reviewed"])
    def verify():
        folder=filedialog.askdirectory(title="Choose signed payload parent directory")
        if folder:
            run(["node",str(ROOT/"scripts/verify-offline-release-payload.mjs"),folder,platform.get()])
    def assemble():
        target=platform.get()
        folder=filedialog.askdirectory(title="Choose signed npm and PostgreSQL payload parent")
        if not folder:
            return
        output=filedialog.askdirectory(title="Choose empty release output directory")
        if not output:
            return
        if any(Path(output).iterdir()):
            messagebox.showerror("Release Center","Use an empty output directory.")
            return
        runtime=None
        if target=="linux":
            runtime=filedialog.askopenfilename(title="Choose independently verified Linux Node runtime archive")
            if not runtime:
                return
        try:
            commit=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip()
        except (OSError,subprocess.CalledProcessError):
            messagebox.showerror("Release Center","A trusted Git release checkout is required.")
            return
        command=[PYTHON,str(ROOT/"scripts/package-shop-pilot.py"),commit,output]
        if runtime:
            command.append(runtime)
        run(command+["--offline-payload",folder,"--platform",target])
    def mint_native():
        if os.name=="nt":
            messagebox.showerror("Release Center","Build the DEB on a trusted Linux release workstation.")
            return
        source=filedialog.askdirectory(title="Choose verified offline release archive directory")
        if not source:
            return
        docker=filedialog.askdirectory(title="Choose signed Mint offline Docker package directory")
        if not docker:
            return
        output=filedialog.askdirectory(title="Choose native installer output directory")
        if not output:
            return
        run([PYTHON,str(ROOT/"scripts/package-mint-deb.py"),source,output,docker])
    def windows_native():
        if os.name!="nt":
            messagebox.showerror("Release Center","Build the EXE on a trusted Windows release workstation.")
            return
        if not messagebox.askyesno("Internal use only","Confirm you are authorized to bundle Docker Desktop for internal use. Do not distribute this installer publicly."):
            return
        source=filedialog.askopenfilename(title="Choose verified Windows offline release ZIP",filetypes=[("ZIP archive","*.zip")])
        if not source:
            return
        docker=filedialog.askdirectory(title="Choose authorized internal Docker payload parent")
        if not docker:
            return
        webview=filedialog.askdirectory(title="Choose verified Microsoft WebView2 standalone payload parent")
        if not webview:
            return
        output=filedialog.askdirectory(title="Choose empty installer output directory")
        if not output:
            return
        if any(Path(output).iterdir()):
            messagebox.showerror("Release Center","Use an empty output directory.")
            return
        run(["powershell.exe","-NoProfile","-File",str(ROOT/"scripts/package-windows-internal-offline.ps1"),"-SourceZip",source,"-DockerPayload",docker,"-WebViewPayload",webview,"-OutputDirectory",output,"-ConfirmAuthorizedInternalUse"])
    for title,action in (("1. Collect locked npm dependencies",collect),("2. Collect Docker prerequisites",collect_docker),("3. Sign reviewed dependency bundle",sign),("4. Verify signed npm and PostgreSQL payload",verify),("5. Assemble verified offline release archive",assemble),("6. Build Linux Mint native DEB",mint_native),("7. Build Windows internal native EXE",windows_native)):
        button=ttk.Button(frame,text=title,command=action)
        button.pack(fill="x",pady=4)
        buttons.append(button)
    ttk.Label(frame,text="Requires Python/Tk, Node.js and local OpenSSL. PostgreSQL can be collected through the existing release workflow. Never publish an internal Docker Desktop bundle.",wraplength=660).pack(anchor="w",pady=16)
    def close():
        if busy:
            messagebox.showinfo("Release Center","Finish the current operation before closing.")
        else:
            window.destroy()
    window.protocol("WM_DELETE_WINDOW",close)
    window.mainloop()
if __name__=="__main__":
    main()
