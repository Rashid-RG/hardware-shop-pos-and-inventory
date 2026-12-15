import path from 'node:path';
import type {Client} from 'pg';

// Reserved names for new, independently provisioned runtimes only. Do not
// reinterpret the established Windows/Mint installation or recovery bindings.
const prefix='rsn_biz_';
const valid=/^rsn_biz_[0-9a-f]{32}$/;
export function businessDatabaseName(root:string,external:boolean,connection:string){
 const folder=path.basename(root);
 const url=new URL(connection);
 const database=decodeURIComponent(url.pathname.slice(1)),role=decodeURIComponent(url.username);
 if(![folder,database,role].some(value=>value.toLowerCase().startsWith(prefix)))return null;
 if(!external||!valid.test(folder)||folder!==database||folder!==role||
    !['postgresql:','postgres:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||url.search||url.hash)
   throw Error('Business runtime and database configuration do not match.');
 return folder;
}

export async function verifyBusinessDatabase(client:Pick<Client,'query'>,expected:string|null){
 if(expected===null)return;
 if(!valid.test(expected))throw Error('Invalid business database identifier.');
 const {rows}=await client.query(`SELECT current_database() AS database, current_user AS login,
    d.datdba=r.oid AS owns_database,
    NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls) AS limited,
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid) AS standalone,
    NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a
      WHERE a.grantee<>r.oid AND a.privilege_type='CONNECT') AS private
    FROM pg_catalog.pg_database d JOIN pg_catalog.pg_roles r ON r.rolname=current_user
    WHERE d.datname=current_database()`);
 const row=rows[0];
 if(rows.length!==1||row.database!==expected||row.login!==expected||row.owns_database!==true||
   row.limited!==true||row.standalone!==true||row.private!==true)
   throw Error('Business database ownership or access policy could not be verified.');
}
