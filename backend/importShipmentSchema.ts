import type {Pool,PoolClient} from 'pg';

/** Shared additive import schema for server recovery and isolated receiving. */
export async function initImportShipmentTables(db:Pool|PoolClient){
 await db.query(`
    CREATE TABLE IF NOT EXISTS ars_import_shipments (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      purchase_order_id TEXT NOT NULL,
      shipment_reference TEXT NOT NULL,
      origin_country TEXT NOT NULL DEFAULT 'China',
      container_number TEXT NOT NULL DEFAULT '',
      eta_date DATE,
      invoice_currency TEXT NOT NULL DEFAULT 'CNY',
      exchange_rate_lkr NUMERIC(16,6),
      freight_lkr NUMERIC(16,2) NOT NULL DEFAULT 0,
      customs_lkr NUMERIC(16,2) NOT NULL DEFAULT 0,
      clearance_lkr NUMERIC(16,2) NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(shop_id, purchase_order_id),
      UNIQUE(shop_id, shipment_reference)
    );
 `);
}
