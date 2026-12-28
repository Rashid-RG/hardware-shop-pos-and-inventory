from pathlib import Path
def edit(file,*ops):
 p=Path(file);s=p.read_text()
 for a,b in ops:
  assert a in s,a
  s=s.replace(a,b)
 p.write_text(s)
edit('server.ts',("const app = express();",'''// Standalone Isolated TEST only. Never load the desktop or an operator-provided connection.
if (process.env.ARS_LISTEN_HOST !== '127.0.0.1' || PORT !== 43111 || !IS_PRODUCTION ||
    !/^postgresql:\\/\\/ars_web:[a-f0-9]{48}@127\\.0\\.0\\.1:45471\\/ars_web_test$/.test(process.env.DATABASE_URL || '') ||
    !/^[a-f0-9]{64}$/.test(process.env.ARS_SAMPLE_KEY || '') || !process.send) throw Error('Use the local TEST launcher.');
const app = express();
app.use((req,res,next)=>{
  const sample = req.headers['x-ars-sample'] === process.env.ARS_SAMPLE_KEY;
  if(req.headers.host !== '127.0.0.1:43111' || (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:43111') ||
     (req.headers['sec-fetch-site'] === 'cross-site') ||
     (!sample && req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== 'http://127.0.0.1:43111'))
    return res.sendStatus(403);
  if(!sample && req.path.toLowerCase().startsWith('/api/auth/setup-') && req.method !== 'GET')
    return res.sendStatus(403);
  if(/\\/(?:share|email-verification)\\//i.test(req.path) || /^\\/api\\/(?:backup\\/|admin\\/(?:cloud|managed|business-email|email-recovery|offline-recovery)|desktop-update\\/|auth\\/(?:recovery\\/|offline-recovery)|db-admin\\/)/i.test(req.path))
    return res.status(403).json({error:'Unavailable in local Isolated TEST.'});
  next();
});'''),("path.join(process.cwd(), 'dist')","path.join(__dirname, 'dist')"),
("console.log(`Server fully functional", "process.send?.('web-test-listening');\n    console.log(`Server fully functional"),
("process.on('SIGTERM', () => shutdown('SIGTERM'));","""process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('message', msg => { if(msg==='web-test-stop') void shutdown('SIGTERM'); });
  process.on('disconnect', () => { if(!shutdownRequested) void shutdown('SIGTERM'); });"""),
('  startOperationalDesktopServices();','  // Desktop services are outside this isolated practice build.'),
(" https://fonts.googleapis.com",""),(" https://fonts.gstatic.com",""),("img-src 'self' data: blob: https:","img-src 'self' data: blob:"))
edit('src/App.tsx',("const [loginEmail, setLoginEmail] = useState('');","const [loginEmail, setLoginEmail] = useState('demo@ars.invalid');"),
('Built for import and distribution','Isolated TEST · 1.1.11'),
('Your business.<br/><span className="text-amber-700">One powerful</span><br/>workspace.','Try a sale.<br/><span className="text-amber-700">Check your stock.</span>'),
('Manage international purchasing, warehouse inventory, wholesale distribution and financial reporting in one secure workspace.','This practice shop runs on this computer. It starts with three sample products. Use fictional information only.'),
('Secure staff access','Separate TEST database'),
('Sign in to your business','Sign in to ARS Isolated TEST'),('Use your business email and password.','Use the test password shown in the launcher window.'),
('!setupRequired&&<label className="flex gap-2 text-xs text-slate-700"','false&&<label className="flex gap-2 text-xs text-slate-700"'))
p=Path('src/index.css');p.write_text(p.read_text().split('\n',1)[1]+'''
@media screen {body::after {content:"ARS ISOLATED TEST  /  LOCAL ONLY"; position:fixed;bottom:0;left:0;z-index:2147483640;pointer-events:none;color:#fff;background:#803600;font:700 10px/17px system-ui;letter-spacing:1px;padding:0 9px;border-radius:0 5px 0 0}}
''')
edit('index.html',('<title>RS Nextward ERP</title>','<title>ARS Isolated TEST | Local</title>'),('    <link rel="manifest" href="/manifest.json" />',''))
