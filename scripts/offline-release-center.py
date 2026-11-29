#!/usr/bin/env python3
"""RS Nextward owner-only release preparation UI. Not a customer installer."""
import os
from pathlib import Path
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

ROOT=Path(__file__).resolve().parents[1]
PYTHON=sys.executable
def main():
    window=tk.Tk()
    window.title("RS Nextward | Offline Release Center")
    window.geometry("780x440")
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
    for title,action in (("1. Collect locked npm dependencies",collect),("2. Sign reviewed dependency bundle",sign),("3. Verify signed npm and PostgreSQL payload",verify)):
        button=ttk.Button(frame,text=title,command=action)
        button.pack(fill="x",pady=4)
        buttons.append(button)
    ttk.Label(frame,text="Requires Python/Tk, Node.js and local OpenSSL. Docker and PostgreSQL collection remain separate release preparation steps. Never publish an internal Docker Desktop bundle.",wraplength=660).pack(anchor="w",pady=16)
    def close():
        if busy:
            messagebox.showinfo("Release Center","Finish the current operation before closing.")
        else:
            window.destroy()
    window.protocol("WM_DELETE_WINDOW",close)
    window.mainloop()
if __name__=="__main__":
    main()
