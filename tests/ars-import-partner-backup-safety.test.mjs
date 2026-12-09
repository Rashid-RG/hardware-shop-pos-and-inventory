import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const backup=readFileSync(new URL('../scripts/backup-local-postgres.ps1',import.meta.url),'utf8');
const restore=readFileSync(new URL('../scripts/restore-local-postgres-test.ps1',import.meta.url),'utf8');
const sidebar=readFileSync(new URL('../src/components/Sidebar.tsx',import.meta.url),'utf8');
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');

test('backup uses the active configured database, not a default demo database',()=>{
  assert.match(backup,/DATABASE_URL/);
  assert.match(backup,/\$Database = \$configuredDb/);
  assert.match(backup,/\$Database -cne \$configuredDb/);
  assert.match(backup,/pg_dump -U \$DbUser -d \$Database -Fc/);
  assert.match(backup,/pg_restore --list/);
  assert.match(backup,/SHA256/);
  assert.match(backup,/docker port \$Container/);
});
test('restore refuses operational database and validates archive integrity',()=>{
  assert.match(restore,/\$TargetDatabase -eq \$activeDb/);
  assert.match(restore,/ars_restore_test_/);
  assert.match(restore,/Target database already exists/);
  const verifier=readFileSync(new URL('../scripts/verify-backup.mjs',import.meta.url),'utf8');
  assert.match(restore,/verify-backup\.mjs/);
  assert.match(restore,/Backup set failed checksum verification/);
  assert.match(verifier,/createHash\('sha256'\)/);
  assert.match(verifier,/Checksum mismatch/);
  assert.match(restore,/pg_restore -U \$DbUser --no-owner --no-acl --single-transaction --exit-on-error/);
  assert.match(restore,/\$confirm -cne 'RESTORE TEST'/);
  assert.doesNotMatch(restore,/DROP DATABASE|dropdb|--clean|--create/);
});
test('backup recovery and company profile are separate restricted business workspaces',()=>{
  assert.match(sidebar,/id: 'backup-recovery', label: 'Backup & Recovery'.*Super Admin/);
  assert.match(sidebar,/id: 'company-profile', label: 'Company Profile'/);
  assert.match(app,/<BackupRecoveryView/);
  assert.match(app,/<PartnerCapitalView/);
  assert.match(app,/<ImportShipmentView/);
});
test('partner and import modules use isolated PostgreSQL tables, not whole-db overwrite',()=>{
  const shipmentSchema=readFileSync(new URL('../backend/importShipmentSchema.ts',import.meta.url),'utf8');
  const receiving=readFileSync(new URL('../backend/partialReceiving.ts',import.meta.url),'utf8');
  assert.match(shipmentSchema,/CREATE TABLE IF NOT EXISTS ars_import_shipments/);
  assert.match(shipmentSchema,/UNIQUE\(shop_id, purchase_order_id\)/);
  assert.match(shipmentSchema,/UNIQUE\(shop_id, shipment_reference\)/);
  assert.match(server,/import \{initImportShipmentTables\} from '\.\/backend\/importShipmentSchema'/);
  assert.match(server,/await initImportShipmentTables\(database\)/);
  assert.match(receiving,/import \{initImportShipmentTables\} from '\.\/importShipmentSchema'/);
  assert.match(receiving,/await initImportShipmentTables\(pool\)/);
  assert.ok(receiving.indexOf('await initImportShipmentTables(pool)')<receiving.indexOf('await initLandedCostTables(pool)'));
  assert.match(server,/CREATE TABLE IF NOT EXISTS ars_business_partners/);
  assert.match(server,/CREATE TABLE IF NOT EXISTS ars_partner_capital_entries/);
  assert.match(server,/api\/ars\/import-shipments\/\:id\/receive/);
  assert.match(server,/api\/ars\/purchases\/\:id\/receipts/);
  assert.match(server,/await receivePartialOrder\(pool/);
  assert.match(server,/legacy full-shipment receipt is disabled/i);
  assert.match(server,/api\/ars\/partner-capital',requireRole\(\['Super Admin'\]\)/);
});
