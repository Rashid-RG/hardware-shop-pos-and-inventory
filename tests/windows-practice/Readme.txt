ARS 1.1.22  |  OFFLINE WINDOWS SANDBOX  |  PRACTICE ONLY

Use after shop hours on Windows 10/11 Pro with Windows Sandbox already enabled.
Use Extract All into a fresh local folder. Run Open-ARS-Test.cmd from that folder.
The launcher checks the Sandbox executable and payload, then opens a disposable
Windows desktop. It does not enable Windows features or install ARS.
If Windows Sandbox is missing or an error appears, stop. Do not open the inner
ZIP, run the program directly, or change security settings to make it run.

Only work INSIDE Windows Sandbox. Wait for PASS and use the temporary login
shown in the blue console there. Minimize the practice app to read the login.
Keep the console open. Look for PRACTICE ONLY in the app. Never enter business
data, real passwords, keys, mail settings or customer contact details.

The isolated database starts with one credit invoice of Rs. 200, a payment of
Rs. 50, TEST Customer owing Rs. 150, and 10 TEST Hammers at Rs. 100 each.
Check the invoice in Customers, then sell one TEST Hammer on credit to TEST
Customer with TEST Sales. Expect stock 9 and outstanding Rs. 250. Register a
Rs. 100 cheque for that new invoice. Before clearance the balance stays Rs. 250.
Deposit into TEST Bank and confirm clearance to see Rs. 150 outstanding again.
Check Payment history and PDF. All of this is disposable practice.

In a fresh session try Manual Entry Center > Sales returns. Select the original
Rs. 200 invoice. Enter 1 for restock and 1 for damaged. Add a reason and review
the Rs. 150 debt reduction and Rs. 50 TEST Cash refund. Confirm only in practice.
Check for 11 sellable hammers, zero customer debt and zero TEST Cash. In General
ledger, check for assets of Rs. 550 and a loss of Rs. 50. The damaged hammer
stays out of sellable stock. The opening ledger uses synthetic stock only.

Close the outer Windows Sandbox window and confirm discard to finish. Reopen
Open-ARS-Test.cmd for a fresh session. No backup or restoration is required.
Network, shared clipboard and printer redirection are disabled. No Docker,
host database, business backup, Drive, live mail, real printer or installed
Windows update/activation test is involved. Windows Sandbox uses RAM and CPU.
Only the sample files are mapped read-only. The app uses the Windows build of
the ERP server, local PostgreSQL and Edge in app mode, not the installed launcher.

Source SOURCE_COMMIT
Practice payload SHA256 PAYLOAD_HASH
