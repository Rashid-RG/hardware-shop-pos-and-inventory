"""Offline cold backup and verification for the one Dell TEST pilot."""
import hashlib,json,subprocess,time,os,uuid,tarfile,shutil
from pathlib import Path

NAME='ars-windows-pilot-postgres'
VOLUME='ars-windows-pilot_pilot_pgdata'
DATA='/var/lib/postgresql/data'
DB='hardware_pos_ars'
PROJECT='ars-windows-pilot'
def must(ok,msg):
    if not ok:raise ValueError(msg)
def checksum(path):
    with path.open('rb') as inp:return hashlib.file_digest(inp,'sha256').hexdigest()
def save(path,data):
    with path.open('xb') as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
def record(path,value):
    save(path,(json.dumps(value,sort_keys=True)+'\n').encode())

class Pilot:
    def __init__(self,exe,context,endpoint):
        self.exe=exe
        self.context=context
        self.endpoint=endpoint
        self.stage='Local Docker context'
        self.copied=None
        self.stopped=False
        self.retiring=False
    def run(self,*args,stdout=subprocess.PIPE,stdin=subprocess.DEVNULL,timeout=150,context=True):
        ctx=['--context',self.context] if context else []
        done=subprocess.run([str(self.exe),*ctx,*args],stdin=stdin,stdout=stdout,stderr=subprocess.PIPE,timeout=timeout)
        must(done.returncode==0,'Docker could not complete this step. Keep Docker Desktop running and leave the archive in place.')
        return (done.stdout or b'').decode('utf-8').strip()
    def one(self,*args,**opts):
        items=json.loads(self.run(*args,**opts))
        must(isinstance(items,list) and len(items)==1,'Expected one matching Docker resource.')
        return items[0]
    def local(self):
        must(self.run('context','show',context=False)==self.context,'Docker context changed.')
        c=self.one('context','inspect',self.context,context=False)
        must(c['Name']==self.context and c['Endpoints']['docker']['Host']==self.endpoint,'Docker endpoint changed.')
    def volume(self):
        v=self.one('volume','inspect',VOLUME)
        lab=v['Labels']
        must(v['Name']==VOLUME and v['Driver']=='local' and v.get('Scope')=='local' and not v.get('Options') and v.get('CreatedAt') and lab['com.docker.compose.project']==PROJECT and lab['com.docker.compose.volume']=='pilot_pgdata','Unexpected volume identity.')
        return v
    def owner(self,attached=True):
        ids=self.run('ps','-a','--no-trunc','--filter','volume='+VOLUME,'--format','{{.ID}}').splitlines()
        must(ids==([self.cid] if attached else []),'Another container uses the original volume or the binding changed.')
    def inspect(self,on):
        self.local()
        v=self.volume()
        c=self.one('container','inspect',NAME)
        lab=c['Config']['Labels']
        mounts=c['Mounts']
        ports=c['HostConfig']['PortBindings']
        must(c['Name']=='/'+NAME and lab['com.docker.compose.project']==PROJECT and lab['com.docker.compose.service']=='postgres','Unexpected database container.')
        must(len(mounts)==1 and mounts[0]['Type']=='volume' and mounts[0]['Name']==VOLUME and mounts[0]['Destination']==DATA and mounts[0]['RW'] is True,'The PostgreSQL mount is not the dedicated pilot volume.')
        must(ports=={'5432/tcp':[{'HostIp':'127.0.0.1','HostPort':'5433'}]},'Unexpected PostgreSQL port mapping.')
        must(c['State']['Running'] is on and not c['State']['Paused'] and not c['State']['Restarting'],'The old Dell PostgreSQL container must be running for the initial backup. Do not remove it.')
        if not on:must(c['State']['Status']=='exited' and c['State']['ExitCode']==0 and not c['State']['OOMKilled'],'The database did not close normally.')
        identity=(c['Id'],c['Image'],c['State']['StartedAt'],v)
        if not hasattr(self,'first'):
            import re
            must(on and re.fullmatch('[a-f0-9]{64}',c['Id']) and re.fullmatch('sha256:[a-f0-9]{64}',c['Image']),'Invalid Docker identity.')
            self.first=identity
            self.cid,self.image,self.created,self.original=identity
        must(identity==self.first,'Container, startup or volume identity changed.')
        self.owner()
    def sql(self,cid,restored=False):
        # Compare the actual cluster, database and all ordinary public table row counts.
        sql="""BEGIN READ ONLY;
SELECT system_identifier::text || ':' || (SELECT oid::text FROM pg_database WHERE datname=current_database()) FROM pg_control_system();
SELECT current_setting('server_version_num')::int/10000;
SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid();
SELECT count(*) FROM pg_prepared_xacts;
SELECT count(*) FROM pg_database WHERE NOT datistemplate AND datname NOT IN ('postgres','hardware_pos_ars');
SELECT count(*) FROM pg_tablespace WHERE spcname NOT IN ('pg_default','pg_global');
SELECT count(*) FROM pg_class WHERE relpersistence='u' AND relkind='r';
SELECT format('SELECT %L, count(*) FROM %I.%I;',tablename,schemaname,tablename)
 FROM pg_tables WHERE schemaname='public' ORDER BY tablename
\\gexec
COMMIT;
"""
        raw=self.run('exec','-i',cid,'psql',*(['-h','/tmp'] if restored else []),'-X','-w','-U','ars','-d',DB,'-v','ON_ERROR_STOP=1','-qAt',stdin=self.sqlinput(sql))
        lines=raw.splitlines()
        must(len(lines)>=8 and lines[0]==self.dbid and lines[1]=='16','The running database does not match the registered PostgreSQL 16 cluster.')
        must(lines[2]=='0','Another database session is active. Close the ERP and any database tools first.')
        must(lines[3:7]==['0']*4,'Unresolved transactions or extra databases, storage or temporary tables were found.')
        must(all(x.rsplit('|',1)[-1].isdigit() for x in lines[7:]),'Unexpected table inventory.')
        return {'tables':len(lines)-7,'rowInventory':hashlib.sha256(raw.encode()).hexdigest()}
    def sqlinput(self,sql):
        import tempfile
        if hasattr(self,'_in'):self._in.close()
        self._in=tempfile.TemporaryFile()
        self._in.write(sql.encode());self._in.seek(0)
        return self._in
    def begin(self,binding):
        self.stage='Verify the original Docker and PostgreSQL identity'
        self.dbid=str(binding['systemIdentifier'])+':'+str(binding['databaseOid'])
        self.inspect(True)
        self.inventory=self.sql(self.cid)
        must(self.run('exec',self.cid,'sh','-c','test "$PGDATA" = "/var/lib/postgresql/data" && test -f "$PGDATA/PG_VERSION" && echo yes')=='yes','Unexpected data directory.')
        other=[v for v in self.run('volume','ls','--format','{{.Name}}').splitlines() if v!=VOLUME and ('ars-windows-pilot' in v or 'ars-mint' in v)]
        must(not other,'Additional pilot storage exists. Fresh setup cannot proceed safely.')
        return self.inventory['tables']
    def mounted(self,volume,tool,*args,readonly=True,interactive=False,**options):
        mount='type=volume,src='+volume+',dst='+DATA+(',readonly' if readonly else '')
        return self.run('run',*(['-i'] if interactive else []),'--rm','--pull=never','--network','none','--read-only','--mount',mount,'--entrypoint',tool,self.image,*args,timeout=900,**options)
    def tar(self,archive):
        with archive.open('xb') as out:
            self.mounted(VOLUME,'tar','-C',DATA,'-cf','-','.',stdout=out)
            out.flush();os.fsync(out.fileno())
        with tarfile.open(archive,'r:') as src:
            keys=set()
            for it in src:
                must((it.isfile() or it.isdir()) and not it.name.startswith('/') and '..' not in it.name.split('/'),'The backup contains an unexpected file or link.')
                keys.add(it.name.removeprefix('./'))
            must({'PG_VERSION','global/pg_control','postgresql.conf'}<=keys and 'postmaster.pid' not in keys,'A complete stopped database backup was not produced.')
        return checksum(archive)
    def stop(self,cid):
        self.run('stop','--time','-1',cid,timeout=240)
    def verify_copy(self,archive,folder):
        suffix=uuid.uuid4().hex
        self.clone='dell-erp-archive-'+suffix
        must(self.clone not in self.run('volume','ls','--format','{{.Name}}').splitlines(),'An archive already exists.')
        must(self.run('volume','create','--label','ars.cold-copy='+suffix,self.clone)==self.clone,'Archive creation failed.')
        self.copyInfo=self.one('volume','inspect',self.clone)
        must(self.copyInfo['Name']==self.clone and self.copyInfo['Labels']['ars.cold-copy']==suffix and self.copyInfo['Driver']=='local' and not self.copyInfo.get('Options'),'Archive volume identity changed.')
        with archive.open('rb') as f:self.mounted(self.clone,'tar','-C',DATA,'-xpf','-',readonly=False,stdin=f,interactive=True)
        self.stage='Start and verify a restored copy with no network'
        cid=self.run('run','-d','--pull=never','--network','none','--name','dell-check-'+suffix,'--mount','type=volume,src='+self.clone+',dst='+DATA,'--user','postgres','--entrypoint','postgres',self.image,'-D',DATA,'-c','listen_addresses=','-c','unix_socket_directories=/tmp','-c','default_transaction_read_only=on','-c','autovacuum=off')
        import re
        must(re.fullmatch('[a-f0-9]{64}',cid),'Restore test did not start.')
        try:
            check=self.one('container','inspect',cid)
            must(check['Name']=='/dell-check-'+suffix and check['HostConfig']['NetworkMode']=='none' and len(check['Mounts'])==1 and check['Mounts'][0]['Name']==self.clone,'Unexpected test database mount.')
            for trial in range(60):
                if self.run('exec',cid,'sh','-c','pg_isready -h /tmp -U ars -d hardware_pos_ars >/dev/null 2>&1 && echo yes || echo waiting')=='yes':break
                time.sleep(1)
            else:raise ValueError('The isolated restore did not become ready.')
            must(self.sql(cid,restored=True)==self.inventory,'Restored database verification did not match.')
        finally:
            self.stop(cid)
        must(self.one('container','inspect',cid)['State']['ExitCode']==0,'Restore test did not close cleanly.')
        self.run('rm',cid)
        save(folder/'archive-volume.txt',(self.clone+'\n').encode())
    def estimate(self):
        self.stage='Estimate the space needed for the original archive'
        info=self.run('exec',self.cid,'sh','-ec','cd "$PGDATA"; du -sk .; find . | wc -l').splitlines()
        # Before stopping PostgreSQL the size can change. Measure the exact
        # stopped tar stream below before writing any database backup.
        must(len(info)==2 and info[0].split()[0].isdigit() and info[1].strip().isdigit(),'Could not measure the test database.')
        return int(info[0].split()[0])*1024+int(info[1])*512+1024
    def backup(self,folder,room):
        self.stage='Clean shutdown of the verified Dell test database'
        self.inspect(True)
        must(self.sql(self.cid)==self.inventory,'Database changed before shutdown.')
        self.stop(self.cid)
        self.stopped=True
        self.inspect(False)
        self.stage='Measure the stopped database before writing the backup'
        n=int(self.mounted(VOLUME,'sh','-ec','set -o pipefail; cd /var/lib/postgresql/data; tar -cf - . | wc -c'))
        must(n>0,'Empty database backup stream.')
        room(n)
        self.stage='Write the cold PostgreSQL archive'
        archive=folder/'cluster.tar'
        self.archive=archive
        self.copied=self.tar(archive)
        must(archive.stat().st_size==n,'The source changed during the backup.')
        room()
        self.verify_copy(archive,folder)
        self.stage='Verify the source is unchanged'
        self.validate()
        record(folder/'backup-verified.json',{'archive':archive.name,'sha256':self.copied,'dbid':self.dbid,'dockerCopy':self.clone,'originalImage':self.image,**self.inventory})
    def validate(self):
        self.inspect(False)
        must(self.copied and checksum(self.archive)==self.copied,'Local backup changed.')
        must(self.one('volume','inspect',self.clone)==self.copyInfo,'Archive volume changed.')
        must(not self.run('ps','-a','--filter','volume='+self.clone,'--format','{{.ID}}'),'The archive is in use.')
        must(self.mounted(VOLUME,'sh','-ec','set -o pipefail; cd /var/lib/postgresql/data; tar -cf - . | sha256sum').split()[0]==self.copied,'Database changed after the backup.')
        self.inspect(False)
    def retire(self,confirmation,room):
        must(confirmation=="CLEAN DELL TEST","Explicit test reset confirmation required.")
        self.stage='Retire the exact stopped Dell TEST container and volume'
        self.validate()
        room()
        self.retiring=True
        self.run('rm',self.cid)
        self.local()
        self.owner(False)
        must(self.volume()==self.original,'Original volume identity changed.')
        self.run('volume','rm',VOLUME)
        must(VOLUME not in self.run('volume','ls','--format','{{.Name}}').splitlines(),'Previous volume still exists.')
    def resume_original(self):
        if self.stopped and not self.retiring:
            self.inspect(False)
            self.run('start',self.cid)
            self.stopped=False
