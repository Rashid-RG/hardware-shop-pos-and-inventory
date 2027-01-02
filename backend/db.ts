import {newProductPriceIssue} from '../src/utils/productPricing.ts';
import {randomUUID} from 'node:crypto';
import {reportDay} from '../src/utils/reporting';
import {parseRules,lineDiscount,underMinimum,paperEntry} from '../src/utils/hardwareSales';
import {catalogRate,checkBillRate,checkSaleMode,cashTender} from '../src/utils/billingMode';
import {allocateInvoiceNumber} from './invoiceSeries.mjs';
import {initShopRegister} from './shopRegister';
import {initOperationalDatabaseIndexes} from './operationalDatabaseAudit';
import {assertClearedCustomerChequeEvidence} from './customerChequeEvidence';
import {postPurchaseReceipt,postSaleRefund} from './purchaseJournal';
import {weightedSalesReturnCost} from './salesReturnCosting';
import {moneyCents} from './generalLedger';
import {assertSupplierOrderCommitment} from './supplierAdvance';
import {assertNoPriorPartialSalesReturn} from './salesReturnProtection';
import {readInvoiceReturnReduction, invoiceReceivableCents} from './returnAwareReceivables';
import { postFinancialJournal } from './financialJournalPosting';
import { Pool, PoolClient, types } from 'pg';
import { purchaseVariant } from './purchaseVariant';
import { initReceivableAging, enforceOverdueCreditPolicy, receivableAging } from './receivableAging';
import {holdSettledCollection} from './services/customerSettledEmail.mjs';
import {initHistoricalReceivables} from './historicalReceivables';
import {initHistoricalPayables} from './historicalPayables';
import {initWhatsAppReminders} from './whatsappReminders';
import {initCustomerEmailPreferences,invalidateChangedCustomerEmail} from './services/customerEmailPreferences.mjs';
import {initCustomerEmailDelivery,customerEmailHeldStaging,holdCustomerInvoiceEmail,holdCustomerPaymentEmail,holdCustomerChequeEmail,holdCustomerCancellationEmail,holdCustomerRefundPaymentEmail} from './services/customerEmailDelivery.mjs';
import {initCustomerEmailReminders} from './services/customerEmailReminders.mjs';
import {initCustomerEmailStatements} from './services/customerEmailStatements.mjs';
import {initOutstandingReports} from './outstandingReports';
import {initFifoCollections} from './fifoCollections';
import {initCollectionAssignments} from './collectionAssignments';
import { initPayableAging } from './payableAging';
import { initPositionRegisters } from './positionRegisters';
import { initGeneralLedger } from './generalLedger';
import { postInvoiceJournal } from './salesPosting';
import {registerCustomerChequeInTransaction} from './financialAccounts';
import {normalizeImmediateCheckoutPayments,planMixedCheckout,checkoutPaymentSummary,type ImmediateCheckoutPayment} from '../src/utils/mixedCheckout';
import {recordImmediateCheckoutPayments} from './mixedCheckout';
import {refundOriginalMixedCollections} from './mixedCheckoutRefund';
import {normalizeCheckoutCheque,normalizeCheckoutCheques,planChequeAllocation,type CheckoutCheque,type CheckoutChequeAllocation} from '../src/utils/checkoutCheque';
import { baseQuantity, sellingTierRate } from '../src/utils/unitConversion';
import { invoiceLinePricing, sumMoney, validStoredMoney } from '../src/utils/invoiceTotals';
import { deductSharedSale, restoreSharedSale, type SharedSaleSnapshot } from './sharedStock';
import { getLegacyReturnFactor, parseNewPackaging, sharedStockActivationEnabled } from './packagingDrafts';
import bcrypt from 'bcryptjs';
import { DATABASE_URL, DB_STATE_KEY } from './config';
import {
  Product,
  ProductVariant,
  Supplier,
  Customer,
  Employee,
  SalesTransaction,
  PurchaseOrder,
  StockLog,
  ActivityLog,
  Role,
  StoreSettings,
  ManualExpense,
  AuthUser,
  UserAccount,
  SupplierPayment,
  Quotation,
  CashShift,
  CustomerCreditPayment,
  InvoicePrintLog,
  InvoiceCopyType,
} from '../src/types';

// PostgreSQL DATE is a calendar day, independent of the server time zone.
types.setTypeParser(types.builtins.DATE, day => day);

export const pool = new Pool({ connectionString: DATABASE_URL });

pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error:', error);
});

// Helper functions for user mapping
export const parseAllowedShops = (value?: string): string[] | undefined => {
  if (!value) return undefined;
  const shops = value.split(',').map((item) => item.trim()).filter(Boolean);
  return shops.length > 0 ? Array.from(new Set(shops)) : undefined;
};

export const parseFixedShopAssignments = (value?: string): Record<string, string> => {
  if (!value) return {};
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((acc, entry) => {
      const sep = entry.indexOf('=');
      if (sep <= 0) return acc;
      const email = entry.slice(0, sep).trim().toLowerCase();
      const shopId = entry.slice(sep + 1).trim();
      if (email && shopId) acc[email] = shopId;
      return acc;
    }, {});
};

export const FIXED_SHOP_BY_EMAIL = parseFixedShopAssignments(process.env.USER_FIXED_SHOPS);
export const getUserFixedShop = (email: string): string | undefined => {
  return FIXED_SHOP_BY_EMAIL[email.trim().toLowerCase()];
};

export const ROLE_ALLOWED_SHOPS: Partial<Record<Role, string[]>> = {
  'Super Admin': parseAllowedShops(process.env.SUPER_ADMIN_ALLOWED_SHOPS),
  'Store Manager': parseAllowedShops(process.env.MANAGER_ALLOWED_SHOPS),
  'Cashier': parseAllowedShops(process.env.CASHIER_ALLOWED_SHOPS),
  'Inventory Staff': parseAllowedShops(process.env.INVENTORY_ALLOWED_SHOPS),
};

export const getUserAllowedShops = (user: { role: Role }): string[] | undefined => {
  const byRole = ROLE_ALLOWED_SHOPS[user.role];
  return Array.isArray(byRole) && byRole.length > 0 ? byRole : undefined;
};

export const getUserRecordId = (email: string) => `usr-${email.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

export const toAuthRecordFromUser = (user: UserAccount) => ({
  email: user.email,
  name: user.name,
  role: user.role,
  passwordHash: user.passwordHash,
  allowedShopIds: getUserAllowedShops(user),
  fixedShopId: getUserFixedShop(user.email),
});

export const resolveUserShopAccess = (user: ReturnType<typeof toAuthRecordFromUser>, requestedShopIdRaw?: string, shopProfiles: any[] = []) => {
  const requestedShopId = String(requestedShopIdRaw || '').trim();
  const availableShopIds = shopProfiles.map((shop) => shop.id);
  const fixedShopId = user.fixedShopId;

  if (fixedShopId && !availableShopIds.includes(fixedShopId)) {
    return { error: 'Assigned fixed shop is not available in system settings', status: 400 as const };
  }

  const roleAllowedShopIds = getUserAllowedShops(user)?.filter((id) => availableShopIds.includes(id));
  let allowedShopIds = roleAllowedShopIds && roleAllowedShopIds.length > 0 ? roleAllowedShopIds : undefined;
  if (fixedShopId) {
    if (allowedShopIds && !allowedShopIds.includes(fixedShopId)) {
      return { error: 'Role shop policy conflicts with fixed shop assignment', status: 403 as const };
    }
    allowedShopIds = [fixedShopId];
  }

  if (requestedShopId.length > 0 && !availableShopIds.includes(requestedShopId)) {
    return { error: 'Invalid shop selected at login', status: 400 as const };
  }
  if (fixedShopId && requestedShopId && requestedShopId !== fixedShopId) {
    return { error: 'This account is fixed to another shop', status: 403 as const };
  }
  if (allowedShopIds && requestedShopId && !allowedShopIds.includes(requestedShopId)) {
    return { error: 'Your role is not allowed for the selected shop', status: 403 as const };
  }

  const scopedShopId = fixedShopId || (requestedShopId.length > 0
    ? requestedShopId
    : (allowedShopIds && allowedShopIds.length === 1 ? allowedShopIds[0] : undefined));

  return {
    scopedShopId,
    allowedShopIds,
    fixedShopId,
  };
};

export const initDbTables = async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Create normalized tables
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        name TEXT NOT NULL,
        sku TEXT NOT NULL,
        barcode TEXT,
        internal_code TEXT,
        image_url TEXT,
        brand TEXT NOT NULL,
        category TEXT NOT NULL,
        cost_price NUMERIC(12,2) NOT NULL,
        selling_price NUMERIC(12,2) NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 0,
        reorder_level INTEGER NOT NULL DEFAULT 0,
        warranty TEXT NOT NULL,
        description TEXT NOT NULL,
        location TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        name TEXT NOT NULL,
        company_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT,
        address TEXT,
        tax_number TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        address TEXT,
        loyalty_balance INTEGER NOT NULL DEFAULT 0,
        purchase_count INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        salary NUMERIC(12,2) NOT NULL,
        attendance_status TEXT NOT NULL,
        performance_score INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sales_transactions (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        invoice_number TEXT UNIQUE NOT NULL,
        date TIMESTAMPTZ NOT NULL,
        customer_id TEXT,
        customer_name TEXT NOT NULL,
        customer_phone TEXT,
        customer_address TEXT,
        cashier_name TEXT NOT NULL,
        subtotal NUMERIC(12,2) NOT NULL,
        tax NUMERIC(12,2) NOT NULL,
        discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        total NUMERIC(12,2) NOT NULL,
        cash_received NUMERIC(12,2),
        change_due NUMERIC(12,2),
        payment_method TEXT NOT NULL,
        payment_status TEXT,
        wholesale_meta JSONB,
        status TEXT NOT NULL DEFAULT 'Completed',
        refunded_at TIMESTAMPTZ,
        refund_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        FOREIGN KEY (customer_id) REFERENCES customers(id)
      );

      CREATE TABLE IF NOT EXISTS sales_transaction_items (
        id BIGSERIAL PRIMARY KEY,
        transaction_id TEXT NOT NULL REFERENCES sales_transactions(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id),
        product_name TEXT NOT NULL,
        invoice_description TEXT,
        quantity INTEGER NOT NULL,
        selling_price NUMERIC(12,2) NOT NULL,
        discount NUMERIC(5,2) NOT NULL DEFAULT 0,
        discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        cost_price NUMERIC(12,2) NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS purchase_orders (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        po_number TEXT UNIQUE NOT NULL,
        date TIMESTAMPTZ NOT NULL,
        supplier_id TEXT NOT NULL REFERENCES suppliers(id),
        supplier_name TEXT NOT NULL,
        total NUMERIC(12,2) NOT NULL,
        status TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS purchase_order_items (
        id BIGSERIAL PRIMARY KEY,
        purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id),
        product_name TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        cost_price NUMERIC(12,2) NOT NULL
      );

      ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS variant_id TEXT;
      ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS selling_unit_id TEXT;
      ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS selling_unit_label TEXT;
      ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS base_units_per_purchase_unit INTEGER;

      CREATE TABLE IF NOT EXISTS stock_logs (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        date TIMESTAMPTZ NOT NULL,
        product_id TEXT NOT NULL REFERENCES products(id),
        product_name TEXT NOT NULL,
        type TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        reason TEXT NOT NULL,
        user_name TEXT NOT NULL,
        reference_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        date TIMESTAMPTZ NOT NULL,
        user_name TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        details TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS store_settings (
        id TEXT PRIMARY KEY DEFAULT 'default',
        tax_rate NUMERIC(5,2) NOT NULL,
        store_name TEXT NOT NULL,
        currency TEXT NOT NULL,
        invoice_prefix TEXT NOT NULL,
        logo_url TEXT,
        store_address TEXT,
        store_phone TEXT,
        active_shop_id TEXT,
        product_categories JSONB,
        shop_profiles JSONB,
        shop_qr_data TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS manual_expenses (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL,
        date DATE NOT NULL,
        category TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // Column extensions/alterations
    await client.query(`
      ALTER TABLE products ADD COLUMN IF NOT EXISTS shop_id TEXT;
      ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS shop_id TEXT;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS shop_id TEXT;
      ALTER TABLE employees ADD COLUMN IF NOT EXISTS shop_id TEXT;
      ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS shop_id TEXT;
    ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS sales_rep_id TEXT;
    ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS sales_rep_name TEXT;
      ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS shop_id TEXT;
      ALTER TABLE stock_logs ADD COLUMN IF NOT EXISTS shop_id TEXT;
      ALTER TABLE stock_logs ADD COLUMN IF NOT EXISTS refund_costing_snapshot JSONB;
      ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS shop_id TEXT;
      ALTER TABLE manual_expenses ADD COLUMN IF NOT EXISTS shop_id TEXT;
      CREATE INDEX IF NOT EXISTS manual_expenses_shop_date ON manual_expenses(shop_id,date);
      ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS logo_url TEXT;
      ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS store_address TEXT;
      ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS store_phone TEXT;
      ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS active_shop_id TEXT;
      ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS product_categories JSONB;
      ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS shop_profiles JSONB;
      ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS shop_qr_data TEXT;
      ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS cash_received NUMERIC(12,2);
      ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS change_due NUMERIC(12,2);
      ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS customer_phone TEXT;
      ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS customer_address TEXT;
      ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS payment_status TEXT;
      ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS wholesale_meta JSONB;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS invoice_description TEXT;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS cost_price NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS variant_id TEXT;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS variant_name TEXT;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS variant_unit TEXT;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS variant_sku TEXT;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS variant_barcode TEXT;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS billing_mode TEXT CHECK (billing_mode IN ('retail','wholesale','dealer'));
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS credit_balance NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS internal_code TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS qr_code TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS images_json JSONB;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS long_description TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS status TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS sale_rules JSONB;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS dealer_price NUMERIC(12,2) NOT NULL DEFAULT 0;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS variants_json JSONB;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS shared_stock_units JSONB;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS selling_unit_id TEXT;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS selling_unit_label TEXT;
      ALTER TABLE sales_transaction_items ADD COLUMN IF NOT EXISTS base_units_per_sale_unit INTEGER;
    `);

    // Additional tables
    await client.query(`
      CREATE TABLE IF NOT EXISTS supplier_payments (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        supplier_id TEXT NOT NULL,
        supplier_name TEXT NOT NULL,
        purchase_order_id TEXT,
        amount NUMERIC(12,2) NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'Bank Transfer',
        date DATE NOT NULL,
        note TEXT,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS quotations (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        quote_number TEXT UNIQUE NOT NULL,
        date TIMESTAMPTZ NOT NULL,
        valid_until DATE,
        customer_id TEXT,
        customer_name TEXT NOT NULL,
        customer_phone TEXT,
        items JSONB NOT NULL DEFAULT '[]',
        subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
        tax NUMERIC(12,2) NOT NULL DEFAULT 0,
        discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
        total NUMERIC(12,2) NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Draft',
        notes TEXT,
        created_by TEXT,
        converted_to_tx_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cash_shifts (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        cashier_name TEXT NOT NULL,
        opened_at TIMESTAMPTZ NOT NULL,
        closed_at TIMESTAMPTZ,
        opening_float NUMERIC(12,2) NOT NULL DEFAULT 0,
        closing_cash NUMERIC(12,2),
        expected_cash NUMERIC(12,2),
        cash_difference NUMERIC(12,2),
        status TEXT NOT NULL DEFAULT 'Open',
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS customer_credit_payments (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        customer_id TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL,
        date DATE NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'Cash',
        note TEXT,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE customer_credit_payments ADD COLUMN IF NOT EXISTS invoice_id TEXT;
    ALTER TABLE customer_credit_payments ADD COLUMN IF NOT EXISTS receipt_snapshot JSONB;

    CREATE TABLE IF NOT EXISTS invoice_print_logs (
        id TEXT PRIMARY KEY,
        shop_id TEXT,
        transaction_id TEXT NOT NULL REFERENCES sales_transactions(id) ON DELETE CASCADE,
        invoice_number TEXT NOT NULL,
        copy_type TEXT NOT NULL,
        print_sequence INTEGER NOT NULL,
        printed_by TEXT NOT NULL,
        printed_at TIMESTAMPTZ NOT NULL,
        reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS app_state (
        id TEXT PRIMARY KEY,
        state JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
      UPDATE products SET shop_id = 'shop-main' WHERE shop_id IS NULL OR shop_id = '';
      ALTER TABLE products DROP CONSTRAINT IF EXISTS products_sku_key;
      DROP INDEX IF EXISTS products_sku_key;
      CREATE UNIQUE INDEX IF NOT EXISTS products_shop_id_sku_key ON products (shop_id, sku);
    `);

    await client.query(`CREATE TABLE IF NOT EXISTS ars_invoice_counter (
      id TEXT PRIMARY KEY,
      last_number BIGINT NOT NULL CHECK (last_number >= 10009)
    )`);
    await initShopRegister(client);
    await initOperationalDatabaseIndexes(client);
    await initReceivableAging(client);
    await initHistoricalReceivables(client);
    await initHistoricalPayables(client);
    await initPayableAging(client);
    await initCollectionAssignments(client);
    await initFifoCollections(client);
    await initOutstandingReports(client);
    await initWhatsAppReminders(client);
    await initCustomerEmailPreferences(client);
    await initCustomerEmailDelivery(client);
    await initCustomerEmailReminders(client);
    await initCustomerEmailStatements(client);
    await initPositionRegisters(client);
    await initGeneralLedger(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Database migration error:', error);
    throw error;
  } finally {
    client.release();
  }
};

export const loadStateFromNormalized = async (): Promise<any> => {
  const [
    usersRes,
    productsRes,
    suppliersRes,
    customersRes,
    employeesRes,
    txRes,
    txItemsRes,
    poRes,
    poItemsRes,
    stockLogsRes,
    activityLogsRes,
    settingsRes,
    expensesRes,
    supplierPaymentsRes,
    quotationsRes,
    cashShiftsRes,
    creditPaymentsRes,
    printLogsRes,
  ] = await Promise.all([
    pool.query('SELECT * FROM users ORDER BY email'),
    pool.query('SELECT * FROM products ORDER BY id'),
    pool.query('SELECT * FROM suppliers ORDER BY id'),
    pool.query('SELECT * FROM customers ORDER BY id'),
    pool.query('SELECT * FROM employees ORDER BY id'),
    pool.query('SELECT t.*, d.due_date::text AS credit_due_date FROM sales_transactions t LEFT JOIN ars_invoice_due_dates d ON d.shop_id=t.shop_id AND d.invoice_id=t.id ORDER BY t.date DESC'),
    pool.query('SELECT * FROM sales_transaction_items ORDER BY id DESC'),
    pool.query('SELECT * FROM purchase_orders ORDER BY date DESC'),
    pool.query('SELECT * FROM purchase_order_items ORDER BY id DESC'),
    pool.query('SELECT * FROM stock_logs ORDER BY date DESC'),
    pool.query('SELECT * FROM activity_logs ORDER BY date DESC'),
    pool.query(`SELECT * FROM store_settings WHERE id = 'default' LIMIT 1`),
    pool.query('SELECT * FROM manual_expenses ORDER BY date DESC'),
    pool.query('SELECT * FROM supplier_payments ORDER BY date DESC'),
    pool.query('SELECT * FROM quotations ORDER BY date DESC'),
    pool.query('SELECT * FROM cash_shifts ORDER BY opened_at DESC'),
    pool.query('SELECT * FROM customer_credit_payments ORDER BY date DESC'),
    pool.query('SELECT * FROM invoice_print_logs ORDER BY printed_at DESC'),
  ]);

  const hasAnyDomainData =
    usersRes.rowCount ||
    productsRes.rowCount ||
    suppliersRes.rowCount ||
    customersRes.rowCount ||
    employeesRes.rowCount ||
    txRes.rowCount ||
    poRes.rowCount;

  if (!hasAnyDomainData) {
    return null;
  }

  const txItemsByTransaction = new Map<string, any[]>();
  // Both hydration queries read descending IDs. Checkout inserts lines in invoice order.
  for (let i=txItemsRes.rows.length-1; i>=0; i--) {
    const row=txItemsRes.rows[i];
    const group = txItemsByTransaction.get(row.transaction_id) || [];
    group.push(row);
    txItemsByTransaction.set(row.transaction_id, group);
  }

  const poItemsByOrder = new Map<string, any[]>();
  for (const row of poItemsRes.rows) {
    const group = poItemsByOrder.get(row.purchase_order_id) || [];
    group.push(row);
    poItemsByOrder.set(row.purchase_order_id, group);
  }

  const settingsRow = settingsRes.rows[0] || {
    tax_rate: 18,
    store_name: 'ARS Distributors',
    currency: 'LKR',
    invoice_prefix: 'SL-INV',
    logo_url: '',
    store_address: '150 Galle Road, Colombo 03, Sri Lanka',
    store_phone: '+94 11 234 5678',
    shop_qr_data: '',
    active_shop_id: 'shop-main',
    shop_profiles: [
      {
        id: 'shop-main',
        name: 'ARS Distributors',
        logoUrl: '',
        address: '150 Galle Road, Colombo 03, Sri Lanka',
        phone: '+94 11 234 5678',
        taxRate: 18,
        invoicePrefix: 'SL-INV',
      },
    ],
  };

  return {
    users: usersRes.rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role as Role,
      passwordHash: row.password_hash,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : undefined,
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : undefined,
    })),
    products: productsRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      name: row.name,
      sku: row.sku,
      barcode: row.barcode,
      qrCode: row.qr_code || undefined,
      internalCode: row.internal_code || undefined,
      imageUrl: row.image_url || undefined,
      images: Array.isArray(row.images_json) ? row.images_json : undefined,
      brand: row.brand,
      category: row.category,
      costPrice: Number(row.cost_price),
      saleRules: row.sale_rules || undefined,
      sellingPrice: Number(row.selling_price),
      wholesalePrice: Number(row.wholesale_price || 0),
      dealerPrice: Number(row.dealer_price || 0),
      quantity: Number(row.quantity),
      reorderLevel: Number(row.reorder_level),
      longDescription: row.long_description || undefined,
      status: (row.status === 'Inactive' ? 'Inactive' : 'Active') as 'Active' | 'Inactive',
      warranty: row.warranty,
      description: row.description,
      location: row.location || undefined,
      variants: Array.isArray(row.variants_json) ? row.variants_json as ProductVariant[] : undefined,
      sharedStockUnits: row.shared_stock_units ?? undefined,
    })),
    suppliers: suppliersRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      name: row.name,
      companyName: row.company_name,
      phone: row.phone,
      email: row.email,
      address: row.address,
      taxNumber: row.tax_number,
    })),
    customers: customersRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      name: row.name,
      phone: row.phone,
      email: row.email,
      address: row.address,
      loyaltyBalance: Number(row.loyalty_balance),
      purchaseCount: Number(row.purchase_count),
      billingMode: row.billing_mode || undefined,
      creditLimit: Number(row.credit_limit || 0),
      creditBalance: Number(row.credit_balance || 0),
    })),
    employees: employeesRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      name: row.name,
      role: row.role,
      phone: row.phone,
      email: row.email,
      salary: Number(row.salary),
      attendanceStatus: row.attendance_status,
      performanceScore: Number(row.performance_score),
    })),
    transactions: txRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      invoiceNumber: row.invoice_number,
      creditDueDate: row.credit_due_date || undefined,
      date: row.date,
      customerName: row.customer_name,
      customerPhone: row.customer_phone || undefined,
      customerAddress: row.customer_address || undefined,
      customerId: row.customer_id || undefined,
      cashierName: row.cashier_name,
      items: (txItemsByTransaction.get(row.id) || []).map((item) => ({
        productId: item.product_id,
        productName: item.product_name,
        invoiceDescription: item.invoice_description ?? undefined,
        variantUnit: item.variant_unit ?? undefined,
        sellingUnitId: item.selling_unit_id ?? undefined,
        sellingUnitLabel: item.selling_unit_label ?? undefined,
        baseUnitsPerSaleUnit: item.base_units_per_sale_unit ?? undefined,
        quantity: Number(item.quantity),
        sellingPrice: Number(item.selling_price),
        costPrice: item.cost_price == null ? undefined : Number(item.cost_price),
        discount: Number(item.discount),
        discountAmount: Number(item.discount_amount || 0),
      })),
      subtotal: Number(row.subtotal),
      tax: Number(row.tax),
      discountAmount: Number(row.discount_amount),
      total: Number(row.total),
      cashReceived: row.cash_received != null ? Number(row.cash_received) : undefined,
      changeDue: row.change_due != null ? Number(row.change_due) : undefined,
      paymentMethod: row.payment_method,
      paymentStatus: row.payment_status || undefined,
      wholesaleMeta: row.wholesale_meta || undefined,
      status: row.status,
      refundedAt: row.refunded_at || undefined,
      refundReason: row.refund_reason || undefined,
    })),
    purchaseOrders: poRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      poNumber: row.po_number,
      date: row.date,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      items: (poItemsByOrder.get(row.id) || []).map((item) => ({
        variantId: item.variant_id || undefined,
        sellingUnitId: item.selling_unit_id ?? undefined,
        sellingUnitLabel: item.selling_unit_label ?? undefined,
        baseUnitsPerPurchaseUnit: item.base_units_per_purchase_unit ?? undefined,
        productId: item.product_id,
        productName: item.product_name,
        quantity: Number(item.quantity),
        costPrice: Number(item.cost_price),
      })),
      total: Number(row.total),
      status: row.status,
    })),
    stockLogs: stockLogsRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      date: row.date,
      productId: row.product_id,
      productName: row.product_name,
      type: row.type,
      quantity: Number(row.quantity),
      reason: row.reason,
      user: row.user_name,
      referenceId: row.reference_id || undefined,
    })),
    activityLogs: activityLogsRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      date: row.date,
      user: row.user_name,
      role: row.role,
      action: row.action,
      details: row.details,
    })),
    settings: {
      taxRate: Number(settingsRow.tax_rate),
      storeName: settingsRow.store_name,
      currency: settingsRow.currency,
      invoicePrefix: settingsRow.invoice_prefix,
      logoUrl: settingsRow.logo_url || '',
      address: settingsRow.store_address || '',
      phone: settingsRow.store_phone || '',
      activeShopId: settingsRow.active_shop_id || undefined,
      productCategories: Array.isArray(settingsRow.product_categories) ? settingsRow.product_categories : [],
      shopProfiles: Array.isArray(settingsRow.shop_profiles) ? settingsRow.shop_profiles : [],
      shopQRData: settingsRow.shop_qr_data || undefined,
    },
    manualExpenses: expensesRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      desc: row.description,
      amount: Number(row.amount),
      date: row.date,
      category: row.category,
    })),
    supplierPayments: supplierPaymentsRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      purchaseOrderId: row.purchase_order_id || undefined,
      amount: Number(row.amount),
      paymentMethod: row.payment_method,
      date: row.date,
      note: row.note || undefined,
      createdBy: row.created_by || undefined,
    })),
    quotations: quotationsRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      quoteNumber: row.quote_number,
      date: row.date,
      validUntil: row.valid_until || undefined,
      customerId: row.customer_id || undefined,
      customerName: row.customer_name,
      customerPhone: row.customer_phone || undefined,
      items: Array.isArray(row.items) ? row.items : [],
      subtotal: Number(row.subtotal),
      tax: Number(row.tax),
      discountAmount: Number(row.discount_amount),
      total: Number(row.total),
      status: row.status,
      notes: row.notes || undefined,
      createdBy: row.created_by || undefined,
      convertedToTxId: row.converted_to_tx_id || undefined,
    })),
    cashShifts: cashShiftsRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      cashierName: row.cashier_name,
      openedAt: row.opened_at,
      closedAt: row.closed_at || undefined,
      openingFloat: Number(row.opening_float),
      closingCash: row.closing_cash != null ? Number(row.closing_cash) : undefined,
      expectedCash: row.expected_cash != null ? Number(row.expected_cash) : undefined,
      cashDifference: row.cash_difference != null ? Number(row.cash_difference) : undefined,
      status: row.status,
      notes: row.notes || undefined,
    })),
    customerCreditPayments: creditPaymentsRes.rows.map((row) => ({
      id: row.id,
      invoiceId: row.invoice_id || undefined,
      receiptSnapshot: row.receipt_snapshot || undefined,
      shopId: row.shop_id || undefined,
      customerId: row.customer_id,
      customerName: row.customer_name,
      amount: Number(row.amount),
      date: row.date,
      paymentMethod: row.payment_method,
      note: row.note || undefined,
      createdBy: row.created_by || undefined,
    })),
    invoicePrintLogs: printLogsRes.rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id || undefined,
      transactionId: row.transaction_id,
      invoiceNumber: row.invoice_number,
      copyType: row.copy_type as InvoiceCopyType,
      printSequence: Number(row.print_sequence || 0),
      printedBy: row.printed_by,
      printedAt: row.printed_at instanceof Date ? row.printed_at.toISOString() : String(row.printed_at),
      reason: row.reason || undefined,
    })),
  };
};

export const saveAppStateMirror = async (client: PoolClient, state: any) => {
  await client.query(
    `
    INSERT INTO app_state (id, state, updated_at)
    VALUES ($1, $2::jsonb, NOW())
    ON CONFLICT (id)
    DO UPDATE SET state = EXCLUDED.state, updated_at = NOW()
    `,
    [DB_STATE_KEY, JSON.stringify(state)]
  );
};

// Seeding DB helper
export const seedDatabase = async (initialState: any) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Users
    for (const u of initialState.users) {
      await client.query(
        `INSERT INTO users (id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING`,
        [u.id, u.email, u.name, u.role, u.passwordHash]
      );
    }

    // Products
    for (const p of initialState.products) {
      await client.query(
        `INSERT INTO products (id, shop_id, name, sku, barcode, qr_code, internal_code, image_url, images_json, brand, category, cost_price, selling_price, quantity, reorder_level, warranty, description, location, status, variants_json, sale_rules, wholesale_price, dealer_price)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21::jsonb, $22, $23) ON CONFLICT (id) DO NOTHING`,
        [
          p.id,
          p.shopId || 'shop-main',
          p.name,
          p.sku,
          p.barcode,
          p.qrCode || null,
          p.internalCode || null,
          p.imageUrl || null,
          JSON.stringify(p.images || []),
          p.brand,
          p.category,
          p.costPrice,
          p.sellingPrice,
          p.quantity,
          p.reorderLevel,
          p.warranty,
          p.description,
          p.location || null,
          p.status || 'Active',
          JSON.stringify(p.variants || []), p.saleRules?JSON.stringify(p.saleRules):null, p.wholesalePrice||0,p.dealerPrice||0,
        ]
      );
    }

    // Suppliers
    for (const s of initialState.suppliers) {
      await client.query(
        `INSERT INTO suppliers (id, shop_id, name, company_name, phone, email, address, tax_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
        [s.id, s.shopId || 'shop-main', s.name, s.companyName, s.phone, s.email || null, s.address || null, s.taxNumber || null]
      );
    }

    // Customers
    for (const c of initialState.customers) {
      await client.query(
        `INSERT INTO customers (id, shop_id, name, phone, email, address, loyalty_balance, purchase_count, credit_limit, credit_balance, billing_mode)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING`,
        [c.id, c.shopId || 'shop-main', c.name, c.phone || null, c.email || null, c.address || null, c.loyaltyBalance, c.purchaseCount, c.creditLimit || 0, c.creditBalance || 0, c.billingMode || null]
      );
    }

    // Employees
    for (const e of initialState.employees) {
      await client.query(
        `INSERT INTO employees (id, shop_id, name, role, phone, email, salary, attendance_status, performance_score)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING`,
        [e.id, e.shopId || 'shop-main', e.name, e.role, e.phone || null, e.email || null, e.salary, e.attendanceStatus, e.performanceScore]
      );
    }

    // Settings
    const set = initialState.settings;
    await client.query(
      `INSERT INTO store_settings (id, tax_rate, store_name, currency, invoice_prefix, logo_url, store_address, store_phone, active_shop_id, product_categories, shop_profiles, shop_qr_data)
       VALUES ('default', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING`,
      [
        set.taxRate,
        set.storeName,
        set.currency,
        set.invoicePrefix,
        set.logoUrl || null,
        set.address || null,
        set.phone || null,
        set.activeShopId || 'shop-main',
        JSON.stringify(set.productCategories || []),
        JSON.stringify(set.shopProfiles || []),
        set.shopQRData || null,
      ]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Failed to seed database:', error);
    throw error;
  } finally {
    client.release();
  }
};

// Incremental Write Helpers
async function accountingActive(client:import('pg').PoolClient,shopId:string){
  return (await client.query('SELECT posting_enabled FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shopId])).rows[0]?.posting_enabled===true;
}

/** Archive instead of deleting product rows referenced by invoices and stock history. */
export const archiveProduct = async (
  productId: string, shopId: string, archivedBy: string, actorRole: string
) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'SELECT id, name, status, quantity FROM products WHERE id = $1 AND shop_id = $2 FOR UPDATE',
      [productId, shopId]
    );
    if (!result.rowCount) throw new Error('Product not found in this shop.');
    if (Number(result.rows[0].quantity)>0 && await accountingActive(client,shopId)) throw Error('Reconcile remaining stock before archiving a product.');
    if (result.rows[0].status === 'Inactive') {
      throw new Error('Product is already archived.');
    }
    await client.query(
      "UPDATE products SET status = 'Inactive', updated_at = NOW() WHERE id = $1 AND shop_id = $2",
      [productId, shopId]
    );
    await client.query(
      `INSERT INTO activity_logs (id,shop_id,date,user_name,role,action,details)
       VALUES ($1,$2,NOW(),$3,$4,'Archived Product',$5)`,
      ['archive-' + productId + '-' + Date.now(), shopId, archivedBy, actorRole,
       `Archived ${result.rows[0].name}; historical invoices and stock remain unchanged.`]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

/**
 * Serialize product-code writes per shop and validate the complete product/variant
 * code set inside the same database transaction as the product mutation.
 * Unlike an API-only check, concurrent ARS saves cannot both pass this guard.
 * All writes through createProductWithIntake and updateProductWithAudit use it.
 */
const assertUniqueProductCodes = async (
  client: PoolClient,
  product: Product
) => {
  if (!product.shopId) throw new Error('Product must belong to a shop.');
  await client.query('SELECT pg_advisory_xact_lock(61421, hashtext($1::text))', [product.shopId]);
  const existing = await client.query(
    'SELECT id, name, sku, barcode, variants_json FROM products WHERE shop_id = $1 AND id <> $2',
    [product.shopId, product.id]
  );
  const normalizeCode = (value: unknown) => String(value ?? '').trim().toLowerCase();
  const candidateCodes = [
    product.sku,
    product.barcode,
    ...(product.variants || []).flatMap((variant) => [variant.sku, variant.barcode]),
  ].map(normalizeCode).filter(Boolean);
  for (const row of existing.rows) {
    const variants: Array<{ sku?: string; barcode?: string }> =
      Array.isArray(row.variants_json) ? row.variants_json : [];
    const existingCodes = [
      row.sku, row.barcode,
      ...variants.flatMap((variant) => [variant.sku, variant.barcode]),
    ].map(normalizeCode);
    if (candidateCodes.some((code) => existingCodes.includes(code))) {
      throw new Error(`Product code already used by "${row.name}". Find and edit the existing product, or choose another code.`);
    }
  }
};

/** Atomically edit a single SKU, its stock ledger and its audit record. */
export const updateProductWithAudit = async (
  product: Product, expectedQuantity: number, actor: string, role: string,
  shopName: string, reason: string, expectedVariantStock?:readonly {id:string;quantity:number}[]
) => {
  if (!product.shopId || !Number.isSafeInteger(product.quantity) || product.quantity < 0) {
    throw new Error('Invalid shop or product stock quantity.');
  }
  const variants = product.variants || [];
  if (variants.some((v) => !Number.isSafeInteger(v.quantity) || v.quantity < 0)) {
    throw new Error('Variant stock must be a nonnegative whole number.');
  }
  if (variants.length && variants.reduce((sum, v) => sum + v.quantity, 0) !== product.quantity) {
    throw new Error('Product stock must equal the total of its variants.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      'SELECT quantity, cost_price, status, variants_json, shared_stock_units, sale_rules, selling_price, wholesale_price, dealer_price FROM products WHERE id = $1 AND shop_id = $2 FOR UPDATE',
      [product.id, product.shopId]
    );
    if (!locked.rowCount) throw new Error('Product not found in this shop.');
    if (locked.rows[0].shared_stock_units && variants.length) throw new Error('Shared-stock products cannot have independent variants.');
    if (Boolean(locked.rows[0].shared_stock_units) !== Boolean(product.sharedStockUnits)) throw new Error('Product packaging mode changed. Reload before editing.');
    const oldRules=parseRules(locked.rows[0].sale_rules);
    const nextRules=parseRules(product.saleRules);
    if(oldRules?.measure!==nextRules?.measure)throw Error('Stock measurement cannot be changed on an existing item.');
    if(JSON.stringify(oldRules)!==JSON.stringify(nextRules)&&!['Store Manager','Super Admin'].includes(role))throw Error('Manager access required for pricing rules.');
    if(nextRules?.measure&&(variants.length||product.sharedStockUnits))throw Error('Measured items require one stock unit.');
    const previousQty = Number(locked.rows[0].quantity);
    if (previousQty !== expectedQuantity) {
      throw new Error('Product stock changed since it was opened. Reload before editing.');
    }
    const oldVariants: ProductVariant[] = Array.isArray(locked.rows[0].variants_json)
      ? locked.rows[0].variants_json : [];
    if(await accountingActive(client,product.shopId)){
      const carryingChanged=previousQty>0 && (Number(locked.rows[0].cost_price)!==product.costPrice ||
        (product.status==='Inactive')!==(locked.rows[0].status==='Inactive') || variants.length!==oldVariants.length);
      if(carryingChanged || previousQty!==product.quantity || oldVariants.some(v=>!variants.some(n=>n.id===v.id &&
        n.quantity===v.quantity && (!v.quantity||n.costPrice===v.costPrice))))
        throw Error('Use purchases or Manual Entry Center for stock changes. Reconcile carrying costs before editing.');
    }
    if(expectedVariantStock&&(oldVariants.length!==expectedVariantStock.length||oldVariants.some(old=>!expectedVariantStock.some(v=>v.id===old.id&&v.quantity===old.quantity))))throw Error('Product variant stock changed since it was opened. Reload before editing.');
    const activePackaging=locked.rows[0].shared_stock_units as Product['sharedStockUnits'];
    if(activePackaging){
      const base=activePackaging.units.find(u=>u.baseUnits===1);
      if(!base||product.sellingPrice!==base.sellingPrice||Number(product.wholesalePrice||0)!==Number(base.wholesalePrice||0)||Number(product.dealerPrice||0)!==Number(base.dealerPrice||0))throw Error('Use Edit selling unit prices to change active packaging prices. Reload before editing.');
    }
    if (oldVariants.length && !variants.length) {
      throw new Error('Cannot erase variants from an existing product. Use a dedicated migration.');
    }
    if (oldVariants.length && (
      oldVariants.length !== variants.length ||
      oldVariants.some((old) => !variants.some((current) => current.id === old.id))
    )) {
      throw new Error('Cannot remove or replace existing variant IDs during product editing.');
    }

    await assertUniqueProductCodes(client, product);

    await client.query(
      `UPDATE products SET
       name=$1,sku=$2,barcode=$3,qr_code=$4,internal_code=$5,image_url=$6,
       images_json=$7::jsonb,brand=$8,category=$9,cost_price=$10,selling_price=$11,
       wholesale_price=$12,dealer_price=$13,quantity=$14,reorder_level=$15,
       warranty=$16,description=$17,long_description=$18,location=$19,status=$20,
       variants_json=$21::jsonb,sale_rules=$24::jsonb,updated_at=NOW()
       WHERE id=$22 AND shop_id=$23`,
      [product.name, product.sku, product.barcode || null, product.qrCode || null,
       product.internalCode || null, product.imageUrl || null, JSON.stringify(product.images || []),
       product.brand, product.category, product.costPrice, product.sellingPrice,
       product.wholesalePrice || 0, product.dealerPrice || 0, product.quantity,
       product.reorderLevel, product.warranty, product.description, product.longDescription || null,
       product.location || null, product.status || 'Active', JSON.stringify(variants),
       product.id, product.shopId, nextRules?JSON.stringify(nextRules):null]
    );
    const rateSnapshot=(p:{sellingPrice:number;wholesalePrice?:number;dealerPrice?:number},rows:ProductVariant[])=>({
      retail:p.sellingPrice,wholesale:p.wholesalePrice||0,dealer:p.dealerPrice||0,
      variants:rows.map(v=>({id:v.id,retail:v.sellingPrice,wholesale:v.wholesalePrice||0,dealer:v.dealerPrice||0})).sort((a,b)=>a.id.localeCompare(b.id))
    });
    const prior=locked.rows[0];
    const before=rateSnapshot({sellingPrice:Number(prior.selling_price),wholesalePrice:Number(prior.wholesale_price),dealerPrice:Number(prior.dealer_price)},oldVariants);
    const after=rateSnapshot(product,variants);
    if(JSON.stringify(before)!==JSON.stringify(after)||JSON.stringify(oldRules)!==JSON.stringify(nextRules)){
      await client.query(
        "INSERT INTO activity_logs (id,shop_id,date,user_name,role,action,details) VALUES ($1,$2,NOW(),$3,$4,'Product prices changed',$5)",
        ['rates-'+product.id+'-'+Date.now(),product.shopId,actor,role,JSON.stringify({productId:product.id,before,after,oldRules,nextRules})]);
    }
    const delta = product.quantity - previousQty;
    if (delta !== 0) {
      await client.query(
        `INSERT INTO stock_logs
         (id,shop_id,date,product_id,product_name,type,quantity,reason,user_name)
         VALUES ($1,$2,NOW(),$3,$4,'Stock Adjust',$5,$6,$7)`,
        ['adjust-' + product.id + '-' + Date.now(), product.shopId, product.id,
         product.name, delta, reason || 'Manual Product Adjustment', actor]
      );
    }
    await client.query(
      `INSERT INTO activity_logs
       (id,shop_id,date,user_name,role,action,details)
       VALUES ($1,$2,NOW(),$3,$4,'Updated Product',$5)`,
      ['edit-' + product.id + '-' + Date.now(), product.shopId, actor, role,
       `Updated ${product.name} in ${shopName}; stock changed by ${delta}.`]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Product intake is a single transaction: catalog row, stock ledger and audit
// either all commit or all roll back. No other normalized tables are rewritten.
export const createProductWithIntake = async (
  product: Product, createdBy: string, role: string, shopName: string
) => {
  if (!product.shopId) throw new Error('Product must belong to a shop.');
  if (!Number.isSafeInteger(product.quantity) || product.quantity < 0) {
    throw new Error('Initial stock must be a nonnegative whole number.');
  }
  // Only new products may enter this path with active packaging. No history can be rewritten.
  const rules=parseRules(product.saleRules);
  if(rules&&!['Store Manager','Super Admin'].includes(role))throw Error('Manager access required for pricing rules.');
  if(rules?.measure&&(product.variants?.length||product.sharedStockUnits))throw Error('Measured items require one stock unit.');
  const shared=product.sharedStockUnits===undefined?null:parseNewPackaging(product.sharedStockUnits);
  if(shared){
    if(!sharedStockActivationEnabled()||!['Super Admin','Store Manager'].includes(role))throw Error('Manager authorization and enabled shared stock are required.');
    if(product.variants?.length||product.status==='Inactive'||shared.units.filter(u=>u.baseUnits===1).length!==1)throw Error('An active product with exactly one base unit and no independent variants is required.');
    if(Number(product.wholesalePrice||0)!==0||Number(product.dealerPrice||0)!==0)throw Error('Legacy wholesale or dealer rates cannot be used for new shared stock.');
    if(shared.units.some(u=>u.sellingPrice>9999999999.99||Math.abs(u.sellingPrice*100-Math.round(u.sellingPrice*100))>0.00001)||
      shared.units.find(u=>u.baseUnits===1)!.sellingPrice!==product.sellingPrice)throw Error('Base selling price must match the product price and all prices must fit currency precision.');
    if(!Number.isFinite(product.costPrice)||product.costPrice<0||product.costPrice>9999999999.99||Math.abs(product.costPrice*100-Math.round(product.costPrice*100))>0.00001)throw Error('Invalid base buying cost.');
    if(product.quantity>2147483647)throw Error('Opening stock exceeds the supported range.');
  }
  const priceIssue=newProductPriceIssue(product);
  if(priceIssue)throw Error(priceIssue);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if((product.quantity>0||product.variants?.some(v=>v.quantity>0)) && await accountingActive(client,product.shopId))
      throw Error('Start new products at zero and receive stock through purchases or Manual Entry Center.');
    await assertUniqueProductCodes(client, product);
    await client.query(
      `INSERT INTO products
       (id, shop_id, name, sku, barcode, qr_code, internal_code, image_url,
        images_json, brand, category, cost_price, selling_price, wholesale_price,
        dealer_price, quantity, reorder_level, warranty, description,
        long_description, location, status, variants_json, shared_stock_units, sale_rules)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24::jsonb,$25::jsonb)`,
      [product.id, product.shopId, product.name, product.sku, product.barcode || null,
       product.qrCode || null, product.internalCode || null, product.imageUrl || null,
       JSON.stringify(product.images || []), product.brand, product.category,
       product.costPrice, product.sellingPrice, shared ? shared.units.find(u=>u.baseUnits===1)!.wholesalePrice||0 : product.wholesalePrice || 0,
       shared ? shared.units.find(u=>u.baseUnits===1)!.dealerPrice||0 : product.dealerPrice || 0, product.quantity, product.reorderLevel,
       product.warranty, product.description, product.longDescription || null,
       product.location || null, product.status || 'Active',
       JSON.stringify(product.variants || []),shared?JSON.stringify(shared):null,rules?JSON.stringify(rules):null]
    );
    if (product.quantity > 0) {
      await client.query(
        `INSERT INTO stock_logs
         (id, shop_id, date, product_id, product_name, type, quantity, reason, user_name)
         VALUES ($1,$2,NOW(),$3,$4,'Stock In',$5,'Initial Product Registration Intake',$6)`,
        ['initial-stock-' + product.id, product.shopId, product.id,
         product.name, product.quantity, createdBy]
      );
    }
    await client.query(
      `INSERT INTO activity_logs
       (id, shop_id, date, user_name, role, action, details)
       VALUES ($1,$2,NOW(),$3,$4,'Added Product',$5)`,
      ['product-created-' + product.id, product.shopId, createdBy, role,
       `Added ${product.name} (SKU: ${product.sku}) to ${shopName}.`+(shared?' Shared stock: '+JSON.stringify(shared)+'; opening base quantity '+product.quantity+'.':'')]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const insertProduct = async (product: Omit<Product, 'id'> & { id: string }) => {
  await pool.query(
    `INSERT INTO products (id, shop_id, name, sku, barcode, qr_code, internal_code, image_url, images_json, brand, category, cost_price, selling_price, wholesale_price, dealer_price, quantity, reorder_level, warranty, description, long_description, location, status, variants_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::jsonb)`,
    [
      product.id,
      product.shopId || null,
      product.name,
      product.sku,
      product.barcode || null,
      product.qrCode || null,
      product.internalCode || null,
      product.imageUrl || null,
      JSON.stringify(product.images || []),
      product.brand,
      product.category,
      product.costPrice,
      product.sellingPrice,
      product.wholesalePrice || 0,
      product.dealerPrice || 0,
      product.quantity,
      product.reorderLevel,
      product.warranty,
      product.description,
      product.longDescription || null,
      product.location || null,
      product.status || 'Active',
      JSON.stringify(product.variants || []),
    ]
  );
};

export const updateProduct = async (id: string, product: Partial<Product>) => {
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  const mapping: Record<string, string> = {
    shopId: 'shop_id',
    name: 'name',
    sku: 'sku',
    barcode: 'barcode',
    qrCode: 'qr_code',
    internalCode: 'internal_code',
    imageUrl: 'image_url',
    brand: 'brand',
    category: 'category',
    costPrice: 'cost_price',
    sellingPrice: 'selling_price',
    wholesalePrice: 'wholesale_price',
    dealerPrice: 'dealer_price',
    quantity: 'quantity',
    reorderLevel: 'reorder_level',
    warranty: 'warranty',
    description: 'description',
    longDescription: 'long_description',
    location: 'location',
    status: 'status',
  };

  for (const [key, dbCol] of Object.entries(mapping)) {
    if ((product as any)[key] !== undefined) {
      fields.push(`${dbCol} = $${idx++}`);
      values.push((product as any)[key]);
    }
  }

  if (product.images !== undefined) {
    fields.push(`images_json = $${idx++}`);
    values.push(JSON.stringify(product.images));
  }
  if (product.variants !== undefined) {
    fields.push(`variants_json = $${idx++}`);
    values.push(JSON.stringify(product.variants));
  }

  if (fields.length === 0) return;

  values.push(id);
  const sql = `UPDATE products SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${idx}`;
  await pool.query(sql, values);
};

export const deleteProduct = async (id: string) => {
  await pool.query('DELETE FROM products WHERE id = $1', [id]);
};

export const insertUser = async (user: UserAccount) => {
  await pool.query(
    `INSERT INTO users (id, email, name, role, password_hash)
     VALUES ($1, $2, $3, $4, $5)`,
    [user.id, user.email, user.name, user.role, user.passwordHash]
  );
};

export const updateUser = async (id: string, user: Partial<UserAccount>) => {
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (user.email !== undefined) { fields.push(`email = $${idx++}`); values.push(user.email); }
  if (user.name !== undefined) { fields.push(`name = $${idx++}`); values.push(user.name); }
  if (user.role !== undefined) { fields.push(`role = $${idx++}`); values.push(user.role); }
  if (user.passwordHash !== undefined) { fields.push(`password_hash = $${idx++}`); values.push(user.passwordHash); }

  if (fields.length === 0) return;
  values.push(id);
  const sql = `UPDATE users SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${idx}`;
  await pool.query(sql, values);
};

export const deleteUser = async (id: string) => {
  await pool.query('DELETE FROM users WHERE id = $1', [id]);
};

export const insertSupplier = async (s: Supplier) => {
  await pool.query(
    `INSERT INTO suppliers (id, shop_id, name, company_name, phone, email, address, tax_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [s.id, s.shopId || null, s.name, s.companyName, s.phone, s.email, s.address, s.taxNumber]
  );
};

export const insertCustomer = async (c: Customer) => {
  await pool.query(
    `INSERT INTO customers (id, shop_id, name, phone, email, address, loyalty_balance, purchase_count, credit_limit, credit_balance, billing_mode)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [c.id, c.shopId || null, c.name, c.phone, c.email, c.address, c.loyaltyBalance || 0, c.purchaseCount || 0, c.creditLimit || 0, c.creditBalance || 0, c.billingMode || null]
  );
};

/** Edit contacts and the default price list only; financial balances and historical invoice snapshots are immutable here. */
export const updateCustomerContact = async (
  customerId: string,
  shopId: string,
  details: Pick<Customer, 'name' | 'phone' | 'email' | 'address'> & {billingMode?:Customer['billingMode']|''},
  actor: string,
  role: string,
  retainRevocation?:(scope:{shopId:string;customerId:string;preferenceRevision:string})=>Promise<unknown>
) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE customers SET name=$1, phone=$2, email=$3, address=$4, updated_at=NOW(),
         billing_mode=CASE WHEN $7::text IS NULL THEN billing_mode ELSE NULLIF($7,'') END
       WHERE id=$5 AND shop_id=$6 RETURNING id`,
      [details.name, details.phone, details.email, details.address, customerId, shopId, details.billingMode??null]
    );
    if (!updated.rowCount) throw new Error('Customer not found in this shop.');
    await invalidateChangedCustomerEmail(client,shopId,customerId,details.email,actor,retainRevocation);
    await client.query(
      `INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
       VALUES ($1,$2,NOW(),$3,$4,'Updated Customer',$5)`,
      ['customer-edit-' + customerId + '-' + Date.now(), shopId, actor, role,
       'Updated customer contact details: ' + customerId + (details.billingMode===undefined?'':' · Price list '+(details.billingMode||'manual'))]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const updateCustomerCreditLimit = async (customerId: string, shopId: string, creditLimit: number) => {
  if (!Number.isFinite(creditLimit) || creditLimit < 0 || Math.abs(creditLimit * 100 - Math.round(creditLimit * 100)) > 0.00001) {
    throw new Error('Invalid credit limit.');
  }
  const result = await pool.query(
    'UPDATE customers SET credit_limit = $1, updated_at = NOW() WHERE id = $2 AND shop_id = $3 RETURNING id',
    [creditLimit, customerId, shopId]
  );
  if (!result.rowCount) throw new Error('Customer not found in this shop.');
};

export const addCustomerCreditPayment = async (p: CustomerCreditPayment, replaySafe = false, destinationAccountId?: string, chequeClearance?: {chequeId:string;eventId:string;recordedBy:string}, representative?:{userId:string},queuePaymentEmail?:(client:PoolClient,event:{kind:string;id:string;shopId:string;reference:string;customerName:string;date:string;amount:number;method:string;invoiceNumber?:string;balanceAfter:number})=>Promise<unknown>) => {
  if (!p.shopId || !Number.isFinite(p.amount) || p.amount <= 0 ||
      !Number.isSafeInteger(Math.round(p.amount * 100)) ||
      Math.abs(p.amount * 100 - Math.round(p.amount * 100)) > 0.00001) {
    throw new Error('Payment amount must be positive and have at most two decimal places.');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if(representative){
      if(!replaySafe||p.paymentMethod!=='Cash'||!destinationAccountId||chequeClearance)throw Error('Representative collections require a protected cash payment.');
      const identity=await client.query(`SELECT r.account_id FROM ars_representative_logins l
        JOIN users u ON u.id=l.user_id AND u.role='Cashier'
        JOIN employees e ON e.id=l.employee_id AND e.shop_id=l.shop_id AND e.role='Cashier'
        JOIN ars_representative_accounts r ON r.shop_id=l.shop_id AND r.employee_id=l.employee_id
        JOIN ars_financial_accounts a ON a.id=r.account_id AND a.shop_id=r.shop_id AND a.active AND a.kind='Representative Cash'
        WHERE l.shop_id=$1 AND l.user_id=$2`,[p.shopId,representative.userId]);
      if(identity.rows[0]?.account_id!==destinationAccountId)throw Error('Representative cash account authorization changed.');
    }
    let historicalBillId:string|undefined;
    let alreadyCleared=false;
    if(chequeClearance){
      const chequeResult=await client.query("SELECT *,received_date::text AS received_day,due_date::text AS due_day FROM ars_customer_cheques WHERE shop_id=$1 AND id=$2 FOR UPDATE",[p.shopId,chequeClearance.chequeId]);
      const cheque=chequeResult.rows[0];
      if(!cheque||cheque.customer_id!==p.customerId||(cheque.invoice_id||null)!==(p.invoiceId||null)||Number(cheque.amount)!==p.amount||cheque.deposit_account_id!==destinationAccountId||!destinationAccountId||p.paymentMethod!=='Cheque'||p.id!=='cpay-cheque-'+chequeClearance.chequeId)throw Error('Cheque clearance details do not match the registered cheque.');
      historicalBillId=cheque.historical_bill_id||undefined;
      if(cheque.status==='Cleared'){
        alreadyCleared=true;
        await assertClearedCustomerChequeEvidence(client,p.shopId,chequeClearance.chequeId);
        const event=await client.query("SELECT id,effective_date::text AS day,recorded_by FROM ars_customer_cheque_events WHERE shop_id=$1 AND cheque_id=$2 AND next_status='Cleared'",[p.shopId,chequeClearance.chequeId]);
        if(cheque.payment_id!==p.id||event.rowCount!==1||event.rows[0].id!==chequeClearance.eventId||event.rows[0].day!==p.date||event.rows[0].recorded_by!==chequeClearance.recordedBy)throw Error('Cheque already cleared. Review the original payment.');
      }else{
        if(cheque.status!=='Deposited')throw Error('Only deposited cheques can be cleared.');
        const latest=await client.query('SELECT MAX(effective_date)::text AS day FROM ars_customer_cheque_events WHERE shop_id=$1 AND cheque_id=$2',[p.shopId,chequeClearance.chequeId]);
        if(p.date<cheque.due_day||p.date<cheque.received_day||(latest.rows[0]?.day&&p.date<latest.rows[0].day))throw Error('Clearance date precedes cheque history.');
      }
    }else if(p.paymentMethod==='Cheque')throw Error('Cheque payments require registered cheque clearance.');
    if(replaySafe){
      // Serialize identical request IDs, including when the original invoice is already settled.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[p.id]);
      const existing=await client.query('SELECT shop_id,customer_id,invoice_id,amount,date::text AS payment_date,payment_method,note,created_by,receipt_snapshot FROM customer_credit_payments WHERE id=$1',[p.id]);
      const row=existing.rows[0];
      if(row){
        if(chequeClearance&&!alreadyCleared)throw Error('Cheque payment exists without a completed clearance. Reconciliation required.');
        if(row.shop_id!==p.shopId||row.customer_id!==p.customerId||(row.invoice_id||null)!==(p.invoiceId||null)||Number(row.amount)!==p.amount||row.payment_date!==p.date||row.payment_method!==p.paymentMethod||(row.note||null)!==(p.note||null)||(row.created_by||null)!==(p.createdBy||null)||!row.receipt_snapshot)throw Error('Payment request ID already used for different details.');
        if(destinationAccountId){
          const movement=await client.query("SELECT account_id FROM ars_financial_movements WHERE shop_id=$1 AND movement_kind='Customer Collection' AND source_id=$2",[p.shopId,p.id]);
          if(movement.rows[0]?.account_id!==destinationAccountId)throw Error('Payment request ID already used for a different financial destination.');
        }
        await client.query('COMMIT');
        return row.receipt_snapshot as NonNullable<CustomerCreditPayment['receiptSnapshot']>;
      }
    }
    // Legacy receipts remain replayable, but new collections require a supported rail.
    if(!['Cash','Bank Transfer','Cheque'].includes(p.paymentMethod))throw Error('Choose cash or bank transfer, or register a cheque.');
    if(alreadyCleared)throw Error('Cleared cheque payment evidence requires reconciliation.');
    const historical=historicalBillId?(await client.query(`SELECT a.opening_amount,d.bill_number,d.original_amount,d.previously_paid FROM ars_historical_receivable_activations a JOIN ars_historical_receivable_drafts d ON d.shop_id=a.shop_id AND d.id=a.id WHERE a.shop_id=$1 AND a.id=$2 AND a.customer_id=$3 FOR UPDATE OF a`,[p.shopId,historicalBillId,p.customerId])).rows[0]:null;
    if(historicalBillId&&!historical)throw Error('Historical customer bill is not active.');
    // Match refund lock ordering: invoice first, then customer.
    let invoiceTotalCents=0;
    let invoiceNumber: string | undefined;
    if(p.invoiceId){
      const invoice=await client.query("SELECT total,payment_method,status,invoice_number FROM sales_transactions WHERE id=$1 AND shop_id=$2 AND customer_id=$3 FOR UPDATE",[p.invoiceId,p.shopId,p.customerId]);
      const row=invoice.rows[0];
      if(!row||row.payment_method!=='Credit Account'||row.status!=='Completed')throw Error('Select an outstanding credit invoice belonging to this customer.');
      invoiceTotalCents=Math.round(Number(row.total)*100);
      invoiceNumber=row.invoice_number;
    }
    const result = await client.query(
      'SELECT name, credit_balance FROM customers WHERE id = $1 AND shop_id = $2 FOR UPDATE',
      [p.customerId, p.shopId]
    );
    if (!result.rowCount) throw new Error('Customer not found in this shop.');
    const outstanding = Number(result.rows[0].credit_balance);
    if (!Number.isFinite(outstanding) || outstanding <= 0) {
      throw new Error('Customer has no outstanding credit balance.');
    }
    if (Math.round(p.amount * 100) > Math.round(outstanding * 100)) {
      throw new Error('Payment exceeds the customer outstanding credit balance.');
    }
    let invoicePaidCents=0;
    let invoiceReturnCents=0;
    if(historical){
      const paid=(await client.query('SELECT COALESCE(SUM(p.amount),0) AS paid FROM ars_historical_receivable_payments h JOIN customer_credit_payments p ON p.shop_id=h.shop_id AND p.id=h.payment_id WHERE h.shop_id=$1 AND h.bill_id=$2',[p.shopId,historicalBillId])).rows[0];
      invoicePaidCents=Math.round(Number(paid.paid)*100)+Math.round(Number(historical.previously_paid)*100);
      invoiceTotalCents=Math.round(Number(historical.original_amount)*100);invoiceNumber=historical.bill_number;
      if(Math.round(p.amount*100)>invoiceTotalCents-invoicePaidCents)throw Error('Payment exceeds historical outstanding balance.');
    }else if(p.invoiceId){
      const unallocated=await client.query('SELECT 1 FROM customer_credit_payments p WHERE shop_id=$1 AND customer_id=$2 AND invoice_id IS NULL AND NOT EXISTS(SELECT 1 FROM ars_historical_receivable_payments h WHERE h.shop_id=p.shop_id AND h.payment_id=p.id) LIMIT 1',[p.shopId,p.customerId]);
      if(unallocated.rowCount)throw Error('Historical unallocated payments require reconciliation before invoice-specific collection.');
      const allocated=await client.query('SELECT COALESCE(SUM(amount),0) AS paid FROM customer_credit_payments WHERE shop_id=$1 AND customer_id=$2 AND invoice_id=$3',[p.shopId,p.customerId,p.invoiceId]);
      invoicePaidCents=Math.round(Number(allocated.rows[0].paid)*100);
      invoiceReturnCents=await readInvoiceReturnReduction(client,p.shopId,p.customerId,p.invoiceId,p.date);
      if(Math.round(p.amount*100)>invoiceReceivableCents(invoiceTotalCents,invoicePaidCents,invoiceReturnCents))throw Error('Payment exceeds the invoice outstanding balance.');
    }else{
      if((await client.query('SELECT 1 FROM ars_historical_receivable_activations WHERE shop_id=$1 AND customer_id=$2 LIMIT 1',[p.shopId,p.customerId])).rowCount)throw Error('Select a historical bill or invoice for this customer payment.');
      const linked=await client.query('SELECT 1 FROM customer_credit_payments WHERE shop_id=$1 AND customer_id=$2 AND invoice_id IS NOT NULL LIMIT 1',[p.shopId,p.customerId]);
      if(linked.rowCount||(await client.query('SELECT 1 FROM ars_gl_sales_returns WHERE shop_id=$1 AND customer_id=$2 LIMIT 1',[p.shopId,p.customerId])).rowCount)throw Error('Select an invoice for this customer payment.');
    }
    // The customer row is locked: cheque registration uses the same lock. Preserve
    // pending commitments; the cheque being cleared consumes its own reservation.
    const reserved=(await client.query(`SELECT COALESCE(SUM(amount),0) AS customer_reserved,
      COALESCE(SUM(amount) FILTER (WHERE invoice_id=$3),0) AS invoice_reserved,
      COALESCE(SUM(amount) FILTER (WHERE historical_bill_id=$4),0) AS historical_reserved
      FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2
      AND status IN ('Received','Deposited') AND ($5::text IS NULL OR id<>$5)`,
      [p.shopId,p.customerId,p.invoiceId||null,historicalBillId||null,chequeClearance?.chequeId||null])).rows[0];
    const paidNow=Math.round(p.amount*100),customerReserved=Math.round(Number(reserved.customer_reserved)*100);
    const linkedReserved=Math.round(Number(historical?reserved.historical_reserved:reserved.invoice_reserved)*100);
    if(Math.round(outstanding*100)-paidNow<customerReserved||
      ((p.invoiceId||historical)&&invoiceTotalCents-invoicePaidCents-invoiceReturnCents-paidNow<linkedReserved)||
      (!p.invoiceId&&!historical&&!chequeClearance&&customerReserved>0))
      throw Error('Payment conflicts with pending customer cheques. Resolve the cheques or collect only the uncovered balance.');
    const receiptSnapshot=(p.invoiceId||historical)?{invoiceNumber,invoiceTotal:invoiceTotalCents/100,previousPayments:invoicePaidCents/100,...(invoiceReturnCents?{returnReduction:invoiceReturnCents/100}:{}),balanceAfter:(invoiceTotalCents-invoicePaidCents-invoiceReturnCents-Math.round(p.amount*100))/100}:{balanceAfter:(Math.round(outstanding*100)-Math.round(p.amount*100))/100};
    await client.query(
      `INSERT INTO customer_credit_payments (id, shop_id, customer_id, customer_name, amount, date, payment_method, note, created_by, invoice_id, receipt_snapshot)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
      [p.id, p.shopId, p.customerId, result.rows[0].name, p.amount, p.date, p.paymentMethod, p.note || null, p.createdBy || null, p.invoiceId || null, JSON.stringify(receiptSnapshot)]
    );
    if(historicalBillId)await client.query('INSERT INTO ars_historical_receivable_payments(shop_id,bill_id,payment_id) VALUES($1,$2,$3)',[p.shopId,historicalBillId,p.id]);
    await client.query(
      `UPDATE customers SET credit_balance = credit_balance - $1, updated_at = NOW()
       WHERE id = $2 AND shop_id = $3`,
      [p.amount, p.customerId, p.shopId]
    );
    await client.query(
      `INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
       VALUES ($1, $2, NOW(), $3, 'Cashier', 'Credit Payment', $4)`,
      ['credit-payment-' + p.id, p.shopId, p.createdBy || 'Cashier',
       `Customer ${result.rows[0].name} paid Rs.${p.amount.toFixed(2)} towards credit.`]
    );
    if(p.invoiceId){
      const settled=invoicePaidCents+invoiceReturnCents+Math.round(p.amount*100)===invoiceTotalCents;
      await client.query('UPDATE sales_transactions SET payment_status=$1 WHERE id=$2 AND shop_id=$3',[settled?'PAID':'PARTIALLY PAID',p.invoiceId,p.shopId]);
    }
    if(destinationAccountId){
      const account=await client.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active=TRUE FOR UPDATE',[p.shopId,destinationAccountId]);
      const kind=account.rows[0]?.kind;
      if(!kind||!((p.paymentMethod==='Cash'&&['Office Cash','Representative Cash'].includes(kind))||((p.paymentMethod==='Bank Transfer'||(p.paymentMethod==='Cheque'&&!!chequeClearance))&&kind==='Bank')))throw Error('Select an active financial account matching the payment method.');
      await client.query(`INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note)
        VALUES($1,$2,$3,$4,'Customer Collection',$5,$6,$7,$8)`,['collection-'+p.id,p.shopId,destinationAccountId,p.amount,p.id,representative?representative.userId:p.createdBy||'Unknown',p.date,p.note||null]);
    }
    if(chequeClearance){
      const updated=await client.query("UPDATE ars_customer_cheques SET status='Cleared',payment_id=$1 WHERE shop_id=$2 AND id=$3 AND status='Deposited'",[p.id,p.shopId,chequeClearance.chequeId]);
      if(updated.rowCount!==1)throw Error('Cheque clearance state changed.');
      await client.query("INSERT INTO ars_customer_cheque_events(id,shop_id,cheque_id,previous_status,next_status,effective_date,recorded_by,note) VALUES($1,$2,$3,'Deposited','Cleared',$4,$5,$6)",[chequeClearance.eventId,p.shopId,chequeClearance.chequeId,p.date,chequeClearance.recordedBy,p.note||null]);
    }
    await postFinancialJournal(client,p.shopId,p.id,'CustomerCollection');
    if(customerEmailHeldStaging()&&destinationAccountId)await holdCustomerPaymentEmail(client,{shopId:p.shopId,customerId:p.customerId,paymentId:p.id});
    if(customerEmailHeldStaging()&&chequeClearance)await holdCustomerChequeEmail(client,{shopId:p.shopId,customerId:p.customerId,eventId:chequeClearance.eventId});
    if(customerEmailHeldStaging()&&destinationAccountId&&Math.round(outstanding*100)===Math.round(p.amount*100))await holdSettledCollection(client,{shopId:p.shopId,customerId:p.customerId,collectionId:p.id,sourceKind:'payment',previousBalance:outstanding,collectedAmount:p.amount,afterBalance:0},receivableAging);
    if(queuePaymentEmail)await queuePaymentEmail(client,{kind:'customer-payment',id:p.id,shopId:p.shopId,reference:p.id,customerName:result.rows[0].name,date:p.date,amount:p.amount,method:p.paymentMethod,invoiceNumber,balanceAfter:receiptSnapshot.balanceAfter});
    await client.query('COMMIT');
    return receiptSnapshot;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const insertEmployee = async (e: Employee) => {
  await pool.query(
    `INSERT INTO employees (id, shop_id, name, role, phone, email, salary, attendance_status, performance_score)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [e.id, e.shopId || null, e.name, e.role, e.phone, e.email, e.salary, e.attendanceStatus, e.performanceScore || 0]
  );
};

export const updateEmployee = async (id: string, e: Partial<Employee>) => {
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (e.name !== undefined) { fields.push(`name = $${idx++}`); values.push(e.name); }
  if (e.role !== undefined) { fields.push(`role = $${idx++}`); values.push(e.role); }
  if (e.phone !== undefined) { fields.push(`phone = $${idx++}`); values.push(e.phone); }
  if (e.email !== undefined) { fields.push(`email = $${idx++}`); values.push(e.email); }
  if (e.salary !== undefined) { fields.push(`salary = $${idx++}`); values.push(e.salary); }
  if (e.attendanceStatus !== undefined) { fields.push(`attendance_status = $${idx++}`); values.push(e.attendanceStatus); }
  if (e.performanceScore !== undefined) { fields.push(`performance_score = $${idx++}`); values.push(e.performanceScore); }

  if (fields.length === 0) return;
  values.push(id);
  const sql = `UPDATE employees SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${idx}`;
  await pool.query(sql, values);
};

export const insertManualExpense = async (e: ManualExpense) => {
  await pool.query(
    `INSERT INTO manual_expenses (id, description, amount, date, category, shop_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [e.id, e.desc, e.amount, e.date, e.category, e.shopId || null]
  );
};

export const insertSupplierPayment = async (p: SupplierPayment, sourceAccountId?:string, chequeClearance?:{chequeId:string;eventId:string;evidence:string},queueSupplierEmail?:(client:PoolClient,event:{kind:string;id:string;shopId:string;reference:string;supplierName:string;date:string;amount:number;method?:string})=>Promise<unknown>) => {
  if (!p.shopId || !Number.isFinite(p.amount) || p.amount <= 0 ||
      Math.abs(p.amount * 100 - Math.round(p.amount * 100)) > 0.00001) {
    throw new Error('Supplier payment amount must be positive with at most two decimal places.');
  }
  if(chequeClearance&&(!sourceAccountId||p.paymentMethod!=='Cheque'||!chequeClearance.evidence.trim()||chequeClearance.evidence.trim().length>500||p.id!=='spay-cheque-'+chequeClearance.chequeId||!p.createdBy))throw Error('Invalid supplier cheque clearance details.');
  if(p.paymentMethod==='Cheque'&&!chequeClearance)throw Error('Supplier cheque clearance required.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let historicalBillId:string|undefined;
    if(chequeClearance){
      const c=(await client.query('SELECT *,issued_date::text AS issued_day,due_date::text AS due_day FROM ars_supplier_cheques WHERE shop_id=$1 AND id=$2 FOR UPDATE',[p.shopId,chequeClearance.chequeId])).rows[0];
      if(!c||c.supplier_id!==p.supplierId||(c.purchase_order_id||null)!==(p.purchaseOrderId||null)||c.bank_account_id!==sourceAccountId||Number(c.amount)!==p.amount||(!p.purchaseOrderId&&!c.historical_bill_id)||p.date<c.due_day||p.date<c.issued_day)throw Error('Supplier cheque clearance details do not match the issued cheque.');
      historicalBillId=c.historical_bill_id||undefined;
      const prior=(await client.query('SELECT *,effective_date::text AS day FROM ars_supplier_cheque_events WHERE id=$1',[chequeClearance.eventId])).rows[0];
      if(c.status==='Cleared'){
        if(!prior||prior.shop_id!==p.shopId||prior.cheque_id!==c.id||prior.next_status!=='Cleared'||prior.day!==p.date||prior.recorded_by!==p.createdBy||prior.note!==chequeClearance.evidence.trim()||c.payment_id!==p.id)throw Error('Supplier cheque already cleared; review original payment.');
      }else if(c.status!=='Issued'||prior)throw Error('Only issued supplier cheques can be cleared.');
      const config=(await client.query('SELECT posting_enabled FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[p.shopId])).rows[0];
      if(c.status!=='Cleared'&&historicalBillId&&config?.posting_enabled)throw Error('Historical supplier settlement after accounting cutover requires a verified opening journal.');
      if(c.status!=='Cleared'&&!historicalBillId&&!config?.posting_enabled)throw Error('Enable verified accounting before supplier cheque clearance.');
    }
    if(sourceAccountId){
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[p.id]);
      const previous=await client.query("SELECT p.*,p.date::text AS payment_day,m.account_id FROM supplier_payments p LEFT JOIN ars_financial_movements m ON m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Supplier Payment' WHERE p.id=$1",[p.id]);
      if(previous.rowCount){
        const row=previous.rows[0];
        if(row.shop_id!==p.shopId||row.supplier_id!==p.supplierId||(row.purchase_order_id||null)!==(p.purchaseOrderId||null)||Number(row.amount)!==p.amount||row.payment_method!==p.paymentMethod||row.payment_day!==p.date||(row.note||null)!==(p.note||null)||(row.created_by||null)!==(p.createdBy||null)||row.account_id!==sourceAccountId)throw Error('Supplier payment request identifier already used for different details.');
        await client.query('COMMIT');return;
      }
    }
    const historical=historicalBillId?(await client.query('SELECT opening_amount FROM ars_historical_payable_activations WHERE shop_id=$1 AND id=$2 AND supplier_id=$3 FOR UPDATE',[p.shopId,historicalBillId,p.supplierId])).rows[0]:null;
    if(historicalBillId&&!historical)throw Error('Historical supplier bill is not active.');
    const supplier = await client.query(
      'SELECT id, name, company_name FROM suppliers WHERE id = $1 AND shop_id = $2 FOR UPDATE',
      [p.supplierId, p.shopId]
    );
    if (!supplier.rowCount) throw new Error('Supplier not found in this shop.');

    if (p.purchaseOrderId) {
      const po = await client.query(
        'SELECT id, supplier_id, total FROM purchase_orders WHERE id = $1 AND shop_id = $2 FOR UPDATE',
        [p.purchaseOrderId, p.shopId]
      );
      if (!po.rowCount || po.rows[0].supplier_id !== p.supplierId) {
        throw new Error('Purchase order does not belong to this supplier and shop.');
      }
      await assertSupplierOrderCommitment(client,p.shopId,p.purchaseOrderId,p.supplierId,p.amount,chequeClearance?.chequeId);
    }

    let historicalRemaining=0;
    if(historical){const paid=(await client.query('SELECT COALESCE(SUM(p.amount),0) AS paid FROM ars_historical_payable_payments h JOIN supplier_payments p ON p.shop_id=h.shop_id AND p.id=h.payment_id WHERE h.shop_id=$1 AND h.bill_id=$2',[p.shopId,historicalBillId])).rows[0];historicalRemaining=Math.round(Number(historical.opening_amount)*100)-Math.round(Number(paid.paid)*100)-Math.round(p.amount*100);if(historicalRemaining<0)throw Error('Payment exceeds historical outstanding balance.');}
    const supplierName = supplier.rows[0].company_name || supplier.rows[0].name;
    await client.query(
      `INSERT INTO supplier_payments
       (id, shop_id, supplier_id, supplier_name, purchase_order_id, amount, payment_method, date, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [p.id, p.shopId, p.supplierId, supplierName, p.purchaseOrderId || null, p.amount,
       p.paymentMethod, p.date, p.note || null, p.createdBy || null]
    );
    if(historicalBillId)await client.query('INSERT INTO ars_historical_payable_payments(shop_id,bill_id,payment_id,balance_after) VALUES($1,$2,$3,$4)',[p.shopId,historicalBillId,p.id,historicalRemaining/100]);
    await client.query(
      `INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
       VALUES ($1,$2,NOW(),$3,'Store Manager','Supplier Payment',$4)`,
      ['supplier-payment-' + p.id, p.shopId, p.createdBy || 'Manager',
       `Paid Rs.${p.amount.toFixed(2)} to ${supplierName}.`]
    );
    if(sourceAccountId){
      const account=await client.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active=TRUE FOR UPDATE',[p.shopId,sourceAccountId]);
      const kind=account.rows[0]?.kind;
      if(!((p.paymentMethod==='Cash'&&kind==='Office Cash')||((p.paymentMethod==='Bank Transfer'||(p.paymentMethod==='Cheque'&&!!chequeClearance))&&kind==='Bank')))throw Error('Select an active supplier payment account matching the payment method.');
      const balance=await client.query(`SELECT (SELECT COALESCE(SUM(amount),0) FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2 AND effective_date<=$5::date)-(SELECT COALESCE(SUM(amount),0) FROM ars_supplier_cheques WHERE shop_id=$1 AND bank_account_id=$2 AND status='Issued' AND ($4::text IS NULL OR id<>$4))-(SELECT COALESCE(SUM(amount),0) FROM ars_cash_handovers WHERE shop_id=$1 AND from_account_id=$2 AND status='Pending') >= $3::numeric AS sufficient`,[p.shopId,sourceAccountId,p.amount,chequeClearance?.chequeId||null,p.date]);
      if(!balance.rows[0]?.sufficient)throw Error('Insufficient recorded funds for supplier payment.');
      await client.query(`INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note)
        VALUES($1,$2,$3,-$4::numeric,'Supplier Payment',$5,$6,$7,$8)`,['supplier-out-'+p.id,p.shopId,sourceAccountId,p.amount,p.id,p.createdBy||'Manager',p.date,p.note||null]);
    }
    await postFinancialJournal(client,p.shopId,p.id,'SupplierPayment');
    if(chequeClearance){
      const updated=await client.query("UPDATE ars_supplier_cheques SET status='Cleared',payment_id=$1 WHERE shop_id=$2 AND id=$3 AND status='Issued'",[p.id,p.shopId,chequeClearance.chequeId]);
      if(updated.rowCount!==1)throw Error('Supplier cheque clearance state changed.');
      await client.query("INSERT INTO ars_supplier_cheque_events(id,shop_id,cheque_id,previous_status,next_status,effective_date,recorded_by,note) VALUES($1,$2,$3,'Issued','Cleared',$4,$5,$6)",[chequeClearance.eventId,p.shopId,chequeClearance.chequeId,p.date,p.createdBy,chequeClearance.evidence.trim()]);
    }
    if(sourceAccountId&&queueSupplierEmail)await queueSupplierEmail(client,{kind:'supplier-payment',id:p.id,shopId:p.shopId,reference:p.id,supplierName,date:p.date,amount:p.amount,method:p.paymentMethod});
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

export const insertQuotation = async (q: Quotation) => {
  await pool.query(
    `INSERT INTO quotations (id, shop_id, quote_number, date, valid_until, customer_id, customer_name, customer_phone, items, subtotal, tax, discount_amount, total, status, notes, created_by, converted_to_tx_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [q.id, q.shopId || null, q.quoteNumber, q.date, q.validUntil || null, q.customerId || null, q.customerName, q.customerPhone || null, JSON.stringify(q.items), q.subtotal, q.tax, q.discountAmount, q.total, q.status, q.notes || null, q.createdBy || null, q.convertedToTxId || null]
  );
};

export const updateQuotation = async (id: string, q: Partial<Quotation>) => {
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (q.status !== undefined) { fields.push(`status = $${idx++}`); values.push(q.status); }
  if (q.convertedToTxId !== undefined) { fields.push(`converted_to_tx_id = $${idx++}`); values.push(q.convertedToTxId); }

  if (fields.length === 0) return;
  values.push(id);
  const sql = `UPDATE quotations SET ${fields.join(', ')} WHERE id = $${idx}`;
  await pool.query(sql, values);
};

export const insertCashShift = async (s: CashShift) => {
  await pool.query(
    `INSERT INTO cash_shifts (id, shop_id, cashier_name, opened_at, opening_float, status, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [s.id, s.shopId || null, s.cashierName, s.openedAt, s.openingFloat, s.status, s.notes || null]
  );
};

export const updateCashShift = async (id: string, s: Partial<CashShift>) => {
  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (s.closedAt !== undefined) { fields.push(`closed_at = $${idx++}`); values.push(s.closedAt); }
  if (s.closingCash !== undefined) { fields.push(`closing_cash = $${idx++}`); values.push(s.closingCash); }
  if (s.expectedCash !== undefined) { fields.push(`expected_cash = $${idx++}`); values.push(s.expectedCash); }
  if (s.cashDifference !== undefined) { fields.push(`cash_difference = $${idx++}`); values.push(s.cashDifference); }
  if (s.status !== undefined) { fields.push(`status = $${idx++}`); values.push(s.status); }
  if (s.notes !== undefined) { fields.push(`notes = $${idx++}`); values.push(s.notes); }

  if (fields.length === 0) return;
  values.push(id);
  const sql = `UPDATE cash_shifts SET ${fields.join(', ')} WHERE id = $${idx}`;
  await pool.query(sql, values);
};

export const insertInvoicePrintLog = async (l: InvoicePrintLog) => {
  await pool.query(
    `INSERT INTO invoice_print_logs (id, shop_id, transaction_id, invoice_number, copy_type, print_sequence, printed_by, printed_at, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [l.id, l.shopId || null, l.transactionId, l.invoiceNumber, l.copyType, l.printSequence, l.printedBy, l.printedAt, l.reason || null]
  );
};

export const updateStoreSettings = async (s: StoreSettings) => {
  await pool.query(
    `UPDATE store_settings
     SET tax_rate = $1, store_name = $2, currency = $3, invoice_prefix = $4, logo_url = $5, store_address = $6, store_phone = $7, active_shop_id = $8, product_categories = $9::jsonb, shop_profiles = $10::jsonb, shop_qr_data = $11, updated_at = NOW()
     WHERE id = 'default'`,
    [
      s.taxRate,
      s.storeName,
      s.currency,
      s.invoicePrefix,
      s.logoUrl || null,
      s.address || null,
      s.phone || null,
      s.activeShopId || 'shop-main',
      JSON.stringify(s.productCategories || []),
      JSON.stringify(s.shopProfiles || []),
      s.shopQRData || null,
    ]
  );
};

// TRANSACTIONAL ATOMIC EXECUTORS

/**
 * atomic transaction for checking out POS invoice items:
 * 1) SELECT FOR UPDATE lock on products and variants to block race conditions.
 * 2) Check if stock is sufficient, decrease quantity.
 * 3) Save transaction and transaction items.
 * 4) Add StockLogs.
 * 5) Update Customer credit/loyalty balances.
 * 6) Write ActivityLogs.
 */
export const checkoutTransaction = async (tx: SalesTransaction, cashierRole: string, activeShopName: string, quotationId?: string, financialPayment?:{destinationAccountId:string;recordedBy:string;effectiveDate:string}, request?:{fingerprint:string;actor:string}, creditTerms?:{dueDate:string;evidence:string;recordedBy:string}, checkoutCheque?:CheckoutCheque, checkoutCheques?:CheckoutChequeAllocation[], immediatePayments?:ImmediateCheckoutPayment[], retireDraft?:(client:PoolClient)=>Promise<void>,queueOwnerEmail?:(client:PoolClient,invoice:SalesTransaction)=>Promise<unknown>) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if(request){
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tx.id]);
      const existing=await client.query('SELECT shop_id,actor,fingerprint FROM ars_invoice_requests WHERE id=$1',[tx.id]);
      if(existing.rowCount){
        const saved=existing.rows[0];
        if(saved.shop_id!==tx.shopId||saved.actor!==request.actor||saved.fingerprint!==request.fingerprint)throw Error('Invoice request identifier already used for different details.');
        await client.query('COMMIT');return {replayed:true};
      }
    }
    if(tx.wholesaleMeta?.billingMode){
      checkSaleMode(tx.wholesaleMeta.billingMode,tx.customerId,tx.paymentMethod,tx.paymentStatus,
        !!request,['Super Admin','Store Manager'].includes(cashierRole));
      if(!tx.customerId || tx.total<=0 || tx.wholesaleMeta.lineMathVersion!==1)
        throw Error('Invalid priced invoice.');
      if(tx.paymentMethod==='Cash'&&cashTender(String(tx.cashReceived),tx.total).change!==tx.changeDue)
        throw Error('Cash and change do not reconcile.');
    }
    if(tx.wholesaleMeta?.lineMathVersion===1){
      if(![tx.subtotal,tx.tax,tx.discountAmount,tx.total].every(validStoredMoney)||tx.discountAmount>tx.subtotal||
        tx.items.some(item=>!Number.isSafeInteger(item.quantity)||item.quantity<1||!validStoredMoney(item.sellingPrice)||!validStoredMoney(item.costPrice??0)||!validStoredMoney(item.discount)||item.discount>100||!validStoredMoney(item.discountAmount??0)||
          invoiceLinePricing(item.sellingPrice,item.quantity,item.discount,item.discountAmount).rupeeDiscount!==(item.discountAmount??0))||
        sumMoney(tx.items.map(item=>invoiceLinePricing(item.sellingPrice,item.quantity,item.discount,item.discountAmount).lineTotal))!==tx.subtotal||
        sumMoney([tx.subtotal,tx.tax,-tx.discountAmount])!==tx.total)
        throw Error('Invoice line amounts or totals do not reconcile to stored precision.');
    }
    if(retireDraft&&(!request||quotationId))throw Error('Saved draft checkout requires a protected ordinary invoice request.');
    if(checkoutCheque&&checkoutCheques)throw Error('Choose one checkout cheque format.');
    if((checkoutCheque||checkoutCheques)&&(!request||!['Super Admin','Store Manager'].includes(cashierRole)||financialPayment||quotationId||tx.paymentMethod!=='Credit Account'||tx.paymentStatus!=='CREDIT SALE'||!tx.shopId||!tx.customerId||tx.customerId==='cust-walkin'||!Number.isFinite(tx.total)||tx.total<=0))throw Error('Direct cheque requires a protected manager-authorized credit invoice.');
    let mixedPlan:ReturnType<typeof planMixedCheckout>|undefined;
    let normalizedImmediate:ImmediateCheckoutPayment[]|undefined;
    if(immediatePayments!==undefined){
      if(!request||!['Super Admin','Store Manager'].includes(cashierRole)||financialPayment||quotationId||checkoutCheque||tx.paymentMethod!=='Credit Account'||tx.paymentStatus!=='CREDIT SALE'||!tx.shopId||!tx.customerId||tx.customerId==='cust-walkin')throw Error('Protected manager-authorized mixed credit invoice required.');
      const day=(await client.query("SELECT ($1::timestamptz AT TIME ZONE 'Asia/Colombo')::date::text AS day",[tx.date])).rows[0].day;
      normalizedImmediate=normalizeImmediateCheckoutPayments(immediatePayments);
      const rows=checkoutCheques?normalizeCheckoutCheques(checkoutCheques,day):[];
      mixedPlan=planMixedCheckout(tx.total,normalizedImmediate,rows);
    }
    if (quotationId) {
      // Hold the quote row lock through the sale commit to make conversion
      // exactly once even with simultaneous customer-service requests.
      const quote=await client.query(
        "SELECT *, valid_until < (NOW() AT TIME ZONE 'Asia/Colombo')::date AS is_expired FROM quotations WHERE id=$1 AND shop_id=$2 FOR UPDATE",
        [quotationId,tx.shopId]);
      if(!quote.rowCount)throw new Error('Quotation not found in this branch.');
      const saved=quote.rows[0];
      if(request){
        if(!['Super Admin','Store Manager'].includes(cashierRole))throw Error('Manager authorization required for quotation payment.');
        if(tx.paymentMethod==='Credit Account'){
          if(financialPayment||!creditTerms)throw Error('Agreed credit terms required for quotation conversion.');
        }else if(!financialPayment||creditTerms||financialPayment.recordedBy!==request.actor)throw Error('Confirmed receiving account required for quotation conversion.');
      }
      if(saved.status!=='Accepted'||saved.converted_to_tx_id)
        throw new Error('Only an accepted, unconverted quotation may be invoiced.');
      // An accepted quotation does not override its stated validity.
      // ARS operates in Sri Lanka; check the business date, not UTC midnight.
      if(saved.is_expired) throw new Error('Quotation validity has expired. Issue a new approved quotation.');
      const savedItems=Array.isArray(saved.items)?saved.items:[];
      if((savedItems.length>0&&savedItems.every((row:any)=>row.lineMathVersion===1))!==(tx.wholesaleMeta?.lineMathVersion===1))throw Error('Quotation arithmetic version changed. Reload the quotation.');
      if(savedItems.length!==tx.items.length||Math.round(Number(saved.total)*100)!==Math.round(tx.total*100)||
         Math.round(Number(saved.subtotal)*100)!==Math.round(tx.subtotal*100)||
         Math.round(Number(saved.tax)*100)!==Math.round(tx.tax*100)||
         Math.round(Number(saved.discount_amount)*100)!==Math.round(tx.discountAmount*100)||
         saved.customer_id!==tx.customerId||
         savedItems.some((row:any,i:number)=>row.productId!==tx.items[i].productId||
           Number(row.quantity)!==tx.items[i].quantity||
           Number(row.sellingPrice)!==tx.items[i].sellingPrice||
           (row.sellingUnitId??null)!==(tx.items[i].sellingUnitId??null)||
           (row.baseUnitsPerSaleUnit??null)!==(tx.items[i].baseUnitsPerSaleUnit??null)||
           (row.sellingUnitLabel??null)!==(tx.items[i].sellingUnitLabel??null)||
           (row.priceTier??null)!==(tx.items[i].quotationPriceTier??null)||Number(row.discount??0)!==Number(tx.items[i].discount??0)||Number(row.discountAmount??0)!==Number(tx.items[i].discountAmount??0)))
        throw new Error('Quotation was modified. Reload it before converting.');
    }

    if(tx.wholesaleMeta?.paperReference||tx.wholesaleMeta?.paperDate){
      const entry=paperEntry(tx.wholesaleMeta.paperReference,tx.wholesaleMeta.paperDate,reportDay(new Date()));
      if(!entry||!request||!['Store Manager','Super Admin'].includes(cashierRole))throw Error('Manager access required for paper bills.');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([tx.shopId,entry.paperReference.toUpperCase()])]);
      const duplicate=await client.query("SELECT 1 FROM sales_transactions WHERE shop_id=$1 AND (upper(wholesale_meta->>'paperReference')=upper($2) OR upper(invoice_number)=upper($2)) LIMIT 1",[tx.shopId,entry.paperReference]);
      if(duplicate.rowCount)throw Error('This paper bill is already recorded.');
    }
    const stockLabels=new Map<string,string>();
    const sharedSnapshots = new Map<SalesTransaction['items'][number], SharedSaleSnapshot>();
    // 1) Verify and update stock using SELECT FOR UPDATE to lock rows
    for (const item of tx.items) {
      const productRes = await client.query(
        'SELECT * FROM products WHERE id = $1 AND shop_id = $2 FOR UPDATE',
        [item.productId, tx.shopId]
      );
      if (productRes.rowCount === 0) {
        throw new Error(`Product ${item.productName} not found in catalog.`);
      }

      const dbProduct = productRes.rows[0];
      if (dbProduct.status === 'Inactive') {
        throw new Error(`Product ${dbProduct.name} is archived and cannot be sold.`);
      }
      const variantsList = Array.isArray(dbProduct.variants_json) ? dbProduct.variants_json as ProductVariant[] : [];

      const rules=parseRules(dbProduct.sale_rules);
      if(rules){
        const unit=dbProduct.shared_stock_units?.units?.find((u:any)=>u.id===item.sellingUnitId);
        const units=item.quantity*(unit?.baseUnits??1);
        if(!quotationId&&lineDiscount(rules,units,item.discount)!==item.discount)throw Error('Billing prices changed. Review the invoice again.');
        const net=invoiceLinePricing(item.sellingPrice,item.quantity,item.discount,item.discountAmount).lineTotal;
        if(underMinimum(rules,units,net,tx.subtotal,tx.discountAmount)){
          const reason=tx.wholesaleMeta?.minimumReason;
          if(cashierRole!=='Super Admin'||!request||quotationId||typeof reason!=='string'||!reason.trim()||reason.length>250)
            throw Error('Below minimum price. Owner approval required.');
          await client.query("INSERT INTO activity_logs (id,shop_id,date,user_name,role,action,details) VALUES ($1,$2,NOW(),$3,$4,'Below minimum price',$5)",
            [randomUUID(),tx.shopId,request.actor,cashierRole,JSON.stringify({invoice:tx.id,product:item.productId,minimum:rules.minimum,units,net,reason})]);
        }
      }
      const lockedVariant=variantsList.find(v=>v.id===item.variantId);
      const lockedUnit=dbProduct.shared_stock_units?.units?.find((u:any)=>u.id===item.sellingUnitId);
      const rates=lockedUnit??lockedVariant??{sellingPrice:Number(dbProduct.selling_price),
        wholesalePrice:Number(dbProduct.wholesale_price),dealerPrice:Number(dbProduct.dealer_price)};
      if(tx.wholesaleMeta?.billingMode){
        try{
          if((variantsList.length&&!lockedVariant)||(dbProduct.shared_stock_units&&!lockedUnit))throw Error();
          checkBillRate(rates,tx.wholesaleMeta.billingMode,{
            unitPrice:item.priceOverride?.standardPrice??item.sellingPrice,priceTier:item.priceOverride?.tier,
            customUnitPrice:item.priceOverride?item.sellingPrice:undefined,priceOverrideReason:item.priceOverride?.reason
          });
        }catch{throw Error('Billing prices changed. Review the invoice again.');}
      }
      if (item.priceOverride) {
        const override = item.priceOverride;
        const unit = dbProduct.shared_stock_units?.units?.find((u:any)=>u.id===item.sellingUnitId);
        const variant = variantsList.find(v=>v.id===item.variantId);
        const currentPrice = Number(unit?.sellingPrice ?? variant?.sellingPrice ?? dbProduct.selling_price);
        if (quotationId || !request || !['Super Admin','Store Manager'].includes(cashierRole) || !Number.isFinite(item.sellingPrice) || item.sellingPrice<=0 || item.sellingPrice>1_000_000_000 || Math.round(item.sellingPrice*100)/100!==item.sellingPrice || typeof override.reason!=='string' || override.reason.length>250 || !Number.isFinite(currentPrice) || Math.round(currentPrice*100)!==Math.round(override.standardPrice*100)) throw Error('Custom price authorization or catalog price changed.');
        if(override.tier!==undefined&&((!unit&&!tx.wholesaleMeta?.billingMode)||!['wholesale','dealer'].includes(override.tier)||catalogRate(rates,override.tier)!==item.sellingPrice))throw Error('Configured price tier changed. Reload product.');
      }
      let quoteTierPrice:number|undefined;
      if(item.quotationPriceTier!==undefined){
        const standard=!dbProduct.shared_stock_units&&!variantsList.length&&!item.sellingUnitId&&!item.variantId;
        const unit=lockedUnit??(standard?rates:undefined);
        if(!quotationId||item.priceOverride||!unit||!['Super Admin','Store Manager'].includes(cashierRole)||!['wholesale','dealer'].includes(item.quotationPriceTier))throw Error('Unauthorized quotation price tier.');
        quoteTierPrice=sellingTierRate(unit,item.quotationPriceTier);
        if(quoteTierPrice!==item.sellingPrice)throw Error('Quotation price tier changed. Issue a new quotation.');
      }
      let stockOut = item.quantity;
      const requestedUnit = (item as typeof item & { sellingUnitId?: string }).sellingUnitId;
      if (dbProduct.shared_stock_units || requestedUnit) {
        if (!requestedUnit || item.variantId || !tx.shopId) throw new Error('Shared stock requires an explicit selling unit and direct sale.');
        const snapshot = await deductSharedSale(client, tx.shopId, item.productId, requestedUnit, item.quantity);
        // Totals have already been calculated. Reject stale or untrusted prices rather than rewriting them.
        if (quoteTierPrice===undefined && Math.round((item.priceOverride?.standardPrice ?? item.sellingPrice) * 100) !== Math.round(snapshot.sellingPrice * 100)) throw new Error('Selling-unit price changed. Reload product.');
        if (quotationId && (snapshot.baseUnitsPerSaleUnit!==item.baseUnitsPerSaleUnit || snapshot.sellingUnitLabel!==item.sellingUnitLabel)) throw new Error('Quotation packaging changed. Issue a new quotation.');
        item.costPrice = snapshot.costPrice;
        item.variantUnit = snapshot.sellingUnitLabel;
        const stockLabel=dbProduct.shared_stock_units?.baseUnit;
        if(typeof stockLabel==='string'&&stockLabel.trim())stockLabels.set(item.productId,stockLabel.trim());
        sharedSnapshots.set(item, snapshot);
        stockOut = snapshot.baseQuantity;
      } else if (item.variantId) {
        const variantIndex = variantsList.findIndex((v) => v.id === item.variantId);
        if (variantIndex === -1) {
          throw new Error(`Variant ${item.variantName} not found for product ${dbProduct.name}.`);
        }
        const targetVariant = variantsList[variantIndex];
        const currentQty = Number(targetVariant.quantity || 0);
        if (currentQty < item.quantity) {
          throw new Error(`Insufficient stock for variant ${dbProduct.name} (${targetVariant.name}). Available: ${currentQty}, requested: ${item.quantity}`);
        }

        // Subtract stock from variant
        targetVariant.quantity = Math.max(0, currentQty - item.quantity);
        // Total product quantity is sum of variant quantities
        const totalProductQty = variantsList.reduce((sum, v) => sum + Math.max(0, Number(v.quantity || 0)), 0);

        // Update database row
        await client.query(
          `UPDATE products SET quantity = $1, variants_json = $2::jsonb, updated_at = NOW() WHERE id = $3`,
          [totalProductQty, JSON.stringify(variantsList), dbProduct.id]
        );
      } else {
        const currentQty = Number(dbProduct.quantity || 0);
        if (currentQty < item.quantity) {
          throw new Error(`Insufficient stock for product ${dbProduct.name}. Available: ${currentQty}, requested: ${item.quantity}`);
        }

        // Subtract stock from product
        await client.query(
          `UPDATE products SET quantity = GREATEST(0, quantity - $1), updated_at = NOW() WHERE id = $2`,
          [item.quantity, dbProduct.id]
        );
      }

      // Add Stock Log
      const logId = 'log-' + Date.now() + Math.random().toString(36).substring(2, 5);
      await client.query(
        `INSERT INTO stock_logs (id, shop_id, date, product_id, product_name, type, quantity, reason, user_name, reference_id)
         VALUES ($1, $2, NOW(), $3, $4, 'Stock Out', $5, 'Invoice Sale Checkout', $6, $7)`,
        [logId, tx.shopId, item.productId, item.productName, -stockOut, tx.cashierName, tx.id]
      );
    }

    if (!tx.invoiceNumber) {
      tx.invoiceNumber = await allocateInvoiceNumber(client,tx.shopId,tx.date);
    }

    // The original payment arrangement is derived only from validated transaction inputs.
    if(tx.wholesaleMeta?.checkoutPaymentSummary!==undefined)throw Error('Checkout payment summary is server-generated.');
    let savedWholesaleMeta=tx.wholesaleMeta;
    if(mixedPlan||checkoutCheque||checkoutCheques){
      const day=(await client.query("SELECT ($1::timestamptz AT TIME ZONE 'Asia/Colombo')::date::text AS day",[tx.date])).rows[0].day;
      const rows=checkoutCheques?normalizeCheckoutCheques(checkoutCheques,day):checkoutCheque?[{...normalizeCheckoutCheque(checkoutCheque,day),amount:tx.total}]:[];
      savedWholesaleMeta={...tx.wholesaleMeta,checkoutPaymentSummary:checkoutPaymentSummary(tx.total,normalizedImmediate||[],rows)};
    }
    if(stockLabels.size)savedWholesaleMeta={...savedWholesaleMeta,stockUnitLabels:Object.fromEntries(stockLabels)};
    // 2) Save main Transaction row
    await client.query(
      `INSERT INTO sales_transactions (id, shop_id, invoice_number, date, customer_id, customer_name, customer_phone, customer_address, cashier_name, subtotal, tax, discount_amount, total, cash_received, change_due, payment_method, payment_status, wholesale_meta, status, sales_rep_id, sales_rep_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, 'Completed', $19, $20)`,
      [
        tx.id,
        tx.shopId || null,
        tx.invoiceNumber,
        tx.date,
        tx.customerId==='cust-walkin'&&tx.wholesaleMeta?.billingMode==='retail'?null:tx.customerId || 'cust-walkin',
        tx.customerName,
        tx.customerPhone || null,
        tx.customerAddress || null,
        tx.cashierName,
        tx.subtotal,
        tx.tax,
        tx.discountAmount,
        tx.total,
        tx.cashReceived != null ? tx.cashReceived : null,
        tx.changeDue != null ? tx.changeDue : null,
        tx.paymentMethod,
        tx.paymentStatus || null,
        savedWholesaleMeta ? JSON.stringify(savedWholesaleMeta) : null,
        tx.salesRepId || null,
        tx.salesRepName || null,
      ]
    );

    // 3) Save Transaction items
    for (const item of tx.items) {
      await client.query(
        `INSERT INTO sales_transaction_items (transaction_id, product_id, product_name, quantity, selling_price, discount, discount_amount, cost_price, variant_id, variant_name, variant_unit, variant_sku, variant_barcode, invoice_description, selling_unit_id, selling_unit_label, base_units_per_sale_unit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          tx.id,
          item.productId,
          item.productName,
          item.quantity,
          item.sellingPrice,
          item.discount,
          item.discountAmount || 0,
          item.costPrice || 0,
          item.variantId || null,
          item.variantName || null,
          item.variantUnit || null,
          item.variantSku || null,
          item.variantBarcode || null,
          item.invoiceDescription ?? null,
          sharedSnapshots.get(item)?.sellingUnitId ?? null,
          sharedSnapshots.get(item)?.sellingUnitLabel ?? null,
          sharedSnapshots.get(item)?.baseUnitsPerSaleUnit ?? null,
        ]
      );
    }

    // 4) Update Customer credit and loyalty balances
    if(tx.paymentMethod==='Credit Account'&&(!tx.customerId||tx.customerId==='cust-walkin'))throw Error('Credit sale blocked: select a customer account.');
    if (tx.customerId && tx.customerId !== 'cust-walkin') {
      const customerRes = await client.query(
        'SELECT * FROM customers WHERE id = $1 AND shop_id = $2 FOR UPDATE',
        [tx.customerId, tx.shopId]
      );
      if (customerRes.rowCount > 0) {
        const customer = customerRes.rows[0];
        const currentCredit = Number(customer.credit_balance || 0);
        const creditLimit = Number(customer.credit_limit || 0);

        if (tx.paymentMethod === 'Credit Account') {
          if(mixedPlan){
            if(!Number.isFinite(currentCredit)||currentCredit<0||!Number.isFinite(creditLimit)||creditLimit<=0)throw Error('Verified positive credit limit and nonnegative balance required for mixed checkout.');
            if((await client.query("SELECT 1 FROM customer_credit_payments p WHERE p.shop_id=$1 AND p.customer_id=$2 AND p.invoice_id IS NULL LIMIT 1",[tx.shopId,tx.customerId])).rowCount)throw Error('Historical unallocated collections require reconciliation before mixed checkout.');
            if((await client.query("SELECT 1 FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND status IN ('Received','Deposited') LIMIT 1",[tx.shopId,tx.customerId])).rowCount)throw Error('Resolve existing pending cheques before mixed checkout.');
          }
          if (!Number.isFinite(currentCredit)||currentCredit<0||!Number.isFinite(creditLimit)||!(creditLimit > 0)) {
            throw Error('Credit sale blocked: refresh customer balances and check the approved limit.');
          }
          await enforceOverdueCreditPolicy(client,tx.shopId!,tx.customerId);
          if (Math.round(currentCredit * 100) + (mixedPlan?mixedPlan.outstandingCents:Math.round(tx.total*100)) > Math.round(creditLimit * 100)) {
            throw new Error(`Credit limit exceeded. Outstanding: Rs.${currentCredit.toFixed(2)}, limit: Rs.${creditLimit.toFixed(2)}`);
          }
          await client.query(
            `UPDATE customers SET purchase_count = purchase_count + 1, loyalty_balance = loyalty_balance + $1, credit_balance = credit_balance + $2, updated_at = NOW() WHERE id = $3`,
            [Math.floor(tx.total / 10), tx.total, tx.customerId]
          );
        } else {
          await client.query(
            `UPDATE customers SET purchase_count = purchase_count + 1, loyalty_balance = loyalty_balance + $1, updated_at = NOW() WHERE id = $2`,
            [Math.floor(tx.total / 10), tx.customerId]
          );
        }
      }else if(mixedPlan)throw Error('Customer not found for mixed checkout.');
      else if(tx.paymentMethod==='Credit Account')throw Error('Credit sale blocked: refresh and select a customer in this shop.');
    }

    if(creditTerms){
      const {dueDate,recordedBy}=creditTerms,evidence=creditTerms.evidence.trim();
      if(!request||request.actor!==recordedBy||!['Super Admin','Store Manager'].includes(cashierRole)||tx.paymentMethod!=='Credit Account'||!tx.shopId||!tx.customerId||tx.customerId==='cust-walkin'||!evidence||evidence.length>500||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||Number.isNaN(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate||dueDate>'9999-12-31')throw Error('Invalid agreed credit payment terms.');
      const day=await client.query("SELECT ($1::timestamptz AT TIME ZONE 'Asia/Colombo')::date::text AS day",[tx.date]);
      if(dueDate<day.rows[0].day)throw Error('Due date cannot precede the invoice date.');
      await client.query('INSERT INTO ars_invoice_due_dates(shop_id,invoice_id,due_date,evidence,recorded_by) VALUES($1,$2,$3,$4,$5)',[tx.shopId,tx.id,dueDate,evidence,recordedBy]);
    }

    if(mixedPlan&&normalizedImmediate){
      const receiptDay=(await client.query("SELECT ($1::timestamptz AT TIME ZONE 'Asia/Colombo')::date::text AS day",[tx.date])).rows[0].day;
      // Journal the full original receivable before linked cash/bank collections.
      await postInvoiceJournal(client,tx.shopId!,tx.id,request!.actor);
      await recordImmediateCheckoutPayments(client,{shopId:tx.shopId!,invoiceId:tx.id,customerId:tx.customerId!,actor:request!.actor,day:receiptDay,payments:normalizedImmediate});

    }
    if(checkoutCheque||checkoutCheques){
      const receiptDay=(await client.query("SELECT ($1::timestamptz AT TIME ZONE 'Asia/Colombo')::date::text AS day",[tx.date])).rows[0].day;
      const rows=checkoutCheques?normalizeCheckoutCheques(checkoutCheques,receiptDay):[{...normalizeCheckoutCheque(checkoutCheque,receiptDay),amount:tx.total}];
      if(!mixedPlan)planChequeAllocation(tx.total,rows);
      for(const [index,details] of rows.entries()){
        const registration=await registerCustomerChequeInTransaction(client,{...details,id:'checkout-cheque-'+tx.id+(checkoutCheques?'-'+index:''),shopId:tx.shopId!,customerId:tx.customerId!,invoiceId:tx.id,receivedDate:receiptDay,recordedBy:request!.actor});
        if(registration.replayed)throw Error('Unexpected existing checkout cheque. Reconcile invoice.');
      }
      // Pending cheques and uncovered credit remain receivables until actually paid.
    }

    // 5) Log activity
    const activityId = 'act-' + tx.id;
    await client.query(
      `INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
       VALUES ($1, $2, NOW(), $3, $4, 'Invoice Created', $5)`,
      [activityId, tx.shopId, tx.cashierName, cashierRole, `Billed sales transaction ${tx.invoiceNumber} for ${activeShopName}, total Rs.${tx.total.toFixed(2)}.`]
    );

    for (const [index,item] of tx.items.entries()) {
      if(item.quotationPriceTier){
        await client.query("INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details) VALUES ($1,$2,NOW(),$3,$4,'Quotation Price Tier',$5)",['quote-tier-'+tx.id+'-'+index,tx.shopId,tx.cashierName,cashierRole,JSON.stringify({quotationId,invoice:tx.invoiceNumber,productId:item.productId,unit:item.sellingUnitLabel,tier:item.quotationPriceTier,price:item.sellingPrice})]);
      }
      if (!item.priceOverride) continue;
      await client.query(
        "INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details) VALUES ($1,$2,NOW(),$3,$4,'Invoice Price Override',$5)",
        ['price-'+tx.id+'-'+index,tx.shopId,request?.actor||tx.cashierName,cashierRole,JSON.stringify({invoice:tx.invoiceNumber,productId:item.productId,unit:item.sellingUnitLabel||item.variantUnit,standardPrice:item.priceOverride.standardPrice,customPrice:item.sellingPrice,reason:item.priceOverride.reason,tier:item.priceOverride.tier})]);
    }

    if(financialPayment){
      const {destinationAccountId,recordedBy,effectiveDate}=financialPayment;
      if(!tx.shopId||!recordedBy||!Number.isFinite(tx.total)||tx.total<=0||!['Cash','Bank Transfer'].includes(tx.paymentMethod)||tx.paymentStatus!=='PAID')throw Error('Only fully paid cash or bank invoices can post immediate funds.');
      const account=await client.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active=TRUE FOR UPDATE',[tx.shopId,destinationAccountId]);
      const kind=account.rows[0]?.kind;
      if(!((tx.paymentMethod==='Cash'&&kind==='Office Cash')||(tx.paymentMethod==='Bank Transfer'&&kind==='Bank')))throw Error('Select an active invoice payment account matching the payment method.');
      await client.query(`INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note)
        VALUES($1,$2,$3,$4,'Invoice Payment',$5,$6,$7,$8)`,['invoice-in-'+tx.id,tx.shopId,destinationAccountId,tx.total,tx.id,recordedBy,effectiveDate,tx.invoiceNumber]);
    }
    if (quotationId) {
      const converted=await client.query(
        `UPDATE quotations SET status='Converted',converted_to_tx_id=$1
         WHERE id=$2 AND shop_id=$3 AND status='Accepted' AND converted_to_tx_id IS NULL`,
        [tx.id,quotationId,tx.shopId]);
      if(converted.rowCount!==1)throw new Error('Quotation was already converted.');
    }
    // Accounting is inactive by default. If a cutover is ever enabled, journal failures roll back the entire invoice.
    if(tx.shopId&&!mixedPlan)await postInvoiceJournal(client,tx.shopId,tx.id,request?.actor||financialPayment?.recordedBy||'');
    if(request)await client.query('INSERT INTO ars_invoice_requests(id,shop_id,actor,fingerprint) VALUES($1,$2,$3,$4)',[tx.id,tx.shopId,request.actor,request.fingerprint]);
    // Same transaction as stock, credit, invoice counter and request evidence.
    // Any stale draft revision rolls back the entire sale.
    if(retireDraft)await retireDraft(client);
    // Queue only the final sale snapshot. Existing request replays return above.
    if(customerEmailHeldStaging()&&tx.shopId&&tx.customerId&&tx.customerId!=='cust-walkin')await holdCustomerInvoiceEmail(client,{shopId:tx.shopId,customerId:tx.customerId,invoiceId:tx.id});
    if(queueOwnerEmail)await queueOwnerEmail(client,{...tx,wholesaleMeta:savedWholesaleMeta,paymentStatus:mixedPlan?'PARTIALLY PAID':tx.paymentStatus});
    await client.query('COMMIT');
    tx.wholesaleMeta=savedWholesaleMeta;
    if(mixedPlan)tx.paymentStatus='PARTIALLY PAID';
    return {replayed:false};
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

/**
 * atomic transaction for transaction refund/cancellation:
 * 1) Select transaction FOR UPDATE.
 * 2) Check if status is Refunded. If so, fail.
 * 3) Return items to inventory stock (including variants).
 * 4) Write StockLogs.
 * 5) Deduct customer loyalty and credit outstanding if credit account.
 * 6) Mark status as Refunded.
 * 7) Write ActivityLogs.
 */
/** Non-posting preflight; locks are released before the operator acts. Final posting revalidates. */
export async function previewMixedInvoiceRefund(txId:string,shopId:string,actor:string){
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const invoice=(await client.query('SELECT * FROM sales_transactions WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,txId])).rows[0];
  if(!invoice||invoice.status!=='Completed'||invoice.payment_method!=='Credit Account')throw Error('Completed mixed invoice required.');
  await assertNoPriorPartialSalesReturn(client,shopId,txId);
  const customer=(await client.query('SELECT id FROM customers WHERE shop_id=$1 AND id=$2 FOR UPDATE',[shopId,invoice.customer_id])).rows[0];
  if(!customer)throw Error('Customer account requires reconciliation.');
  const plan=await refundOriginalMixedCollections(client,{shopId,invoice,actor,reason:'Refund preview',confirmed:false,previewOnly:true});
  if(!plan)throw Error('Verified invoice collections required.');
  await client.query('ROLLBACK');
  return {invoiceId:txId,invoiceNumber:invoice.invoice_number,total:Number(invoice.total),refundAmount:plan.receivedCents/100,debtToCancel:plan.outstandingCents/100,destinations:plan.destinations,reviewFingerprint:plan.reviewFingerprint};
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}

export const refundTransaction = async (txId: string, shopId: string, reason: string, cashierName: string, cashierRole: string, refundFundsConfirmed = false, refundReviewFingerprint?:unknown,queueRefundEmail?:(client:PoolClient,event:{kind:string;id:string;shopId:string;reference:string;customerName:string;date:string;amount:number})=>Promise<unknown>) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await refundInTransaction(client,txId,shopId,reason,cashierName,cashierRole,refundFundsConfirmed,refundReviewFingerprint,queueRefundEmail);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Used by the normal refund route and the fenced TEST cleanup transaction.
export const refundInTransaction = async (client:PoolClient, txId: string, shopId: string, reason: string, cashierName: string, cashierRole: string, refundFundsConfirmed = false, refundReviewFingerprint?:unknown,queueRefundEmail?:(client:PoolClient,event:{kind:string;id:string;shopId:string;reference:string;customerName:string;date:string;amount:number})=>Promise<unknown>) => {
    // Transaction row lock prevents simultaneous/double refunds.
    const txRes = await client.query(
      'SELECT * FROM sales_transactions WHERE id = $1 AND shop_id = $2 FOR UPDATE',
      [txId, shopId]
    );
    if (!txRes.rowCount) throw new Error('Transaction not found in this shop.');
    const tx = txRes.rows[0];
    if (tx.status === 'Refunded') throw new Error('Transaction has already been refunded.');
    // The full-refund path restores all original stock and reverses the entire journal.
    // Never run it after a partial return has already restored some of that stock.
    await assertNoPriorPartialSalesReturn(client,shopId,txId);

    const itemsRes = await client.query(
      'SELECT * FROM sales_transaction_items WHERE transaction_id = $1 ORDER BY id',
      [txId]
    );
    if (!itemsRes.rowCount) throw new Error('Cannot refund an invoice with no saved items.');
    // Marked invoices have verified stored cost precision. Active accounting
    // also requires reconciled carrying value even for an older invoice.
    const cutover=(await client.query('SELECT posting_enabled FROM ars_gl_cutover WHERE shop_id=$1 FOR SHARE',[shopId])).rows[0];
    // Advance-funded invoices require explicit allocation restoration. An old
    // liability debit must not be cancelled against unrelated customer debt.
    if(tx.payment_method==='Credit Account'){
      const usedAdvance=await client.query(`SELECT 1 FROM ars_gl_journals j JOIN ars_gl_lines l ON l.shop_id=j.shop_id AND l.journal_id=j.id
        JOIN ars_gl_accounts a ON a.shop_id=l.shop_id AND a.code=l.account_code
        WHERE j.shop_id=$1 AND j.source_kind='Sale' AND j.source_id=$2 AND a.kind='Liability' AND l.debit>0 LIMIT 1`,[shopId,txId]);
      if(usedAdvance.rowCount)throw Error('Advance-funded invoice refund requires allocation reconciliation.');
    }
    const useWeightedCost=!!cutover?.posting_enabled||tx.wholesale_meta?.lineMathVersion===1;
    let refundOriginalCost=0n,refundRounding=0n;

    // All checks and mutations occur under the same PostgreSQL transaction.
    // Any missing variant/product causes a ROLLBACK, not a partial return.
    for (const item of itemsRes.rows) {
      const quantity = Number(item.quantity);
      if (!Number.isSafeInteger(quantity) || quantity <= 0) {
        throw new Error('Cannot refund an invoice with invalid item quantities.');
      }
      const productRes = await client.query(
        'SELECT * FROM products WHERE id = $1 AND shop_id = $2 FOR UPDATE',
        [item.product_id, shopId]
      );
      if (!productRes.rowCount) throw new Error(`Cannot refund: product ${item.product_name} is missing from this shop.`);
      const product = productRes.rows[0];
      const variants: ProductVariant[] = Array.isArray(product.variants_json) ? product.variants_json : [];

      const originalVariant=item.variant_id?variants.find(entry=>entry.id===item.variant_id):undefined;
      const existingQuantity=Number(item.variant_id?originalVariant?.quantity:product.quantity);
      const existingUnitCost=Number(item.variant_id?originalVariant?.costPrice:product.cost_price);
      if(useWeightedCost&&item.variant_id&&(variants.filter(entry=>entry.id===item.variant_id).length!==1||product.shared_stock_units||variants.some(entry=>!Number.isSafeInteger(Number(entry.quantity))||Number(entry.quantity)<0)||variants.reduce((n,entry)=>n+Number(entry.quantity),0)!==Number(product.quantity)))throw Error('Refund variant stock requires reconciliation.');

      let stockReturned = quantity;
      if (item.selling_unit_id || item.base_units_per_sale_unit != null) {
        if (!item.selling_unit_id || !item.base_units_per_sale_unit || item.variant_id) throw new Error('Incomplete shared-unit invoice snapshot.');
        stockReturned = await restoreSharedSale(client, shopId, item.product_id, quantity, Number(item.base_units_per_sale_unit));
      } else if (product.shared_stock_units) {
        if(item.variant_id)throw new Error('Legacy variant invoice requires separate reconciliation.');
        const factor=await getLegacyReturnFactor(client,shopId,item.product_id,item.id);
        stockReturned=await restoreSharedSale(client,shopId,item.product_id,quantity,factor);
      } else if (item.variant_id) {
        const variant = variants.find((entry) => entry.id === item.variant_id);
        if (!variant) throw new Error(`Cannot refund: product variant ${item.variant_name || item.variant_id} is missing.`);
        variant.quantity = Number(variant.quantity || 0) + quantity;
        const stock = variants.reduce((sum, entry) => sum + Number(entry.quantity || 0), 0);
        await client.query(
          'UPDATE products SET quantity = $1, variants_json = $2::jsonb, updated_at = NOW() WHERE id = $3 AND shop_id = $4',
          [stock, JSON.stringify(variants), product.id, shopId]
        );
      } else {
        if (variants.length > 0) {
          throw new Error('Cannot refund invoice without recorded variant on a variant-managed product.');
        }
        await client.query(
          'UPDATE products SET quantity = quantity + $1, updated_at = NOW() WHERE id = $2 AND shop_id = $3',
          [quantity, product.id, shopId]
        );
      }

      let costing:ReturnType<typeof weightedSalesReturnCost>|undefined;
      if(useWeightedCost){
        const savedCost=Number(item.cost_price);
        if(!validStoredMoney(savedCost)||savedCost<=0)throw Error('Verified historical full refund cost required.');
        costing=weightedSalesReturnCost({existingQuantity,existingUnitCost,returnedBaseQuantity:stockReturned,originalCost:moneyCents(savedCost.toFixed(2))*BigInt(quantity)});
        if(item.variant_id){
          if(!originalVariant||Number(originalVariant.quantity)!==costing.newQuantity||variants.reduce((n,entry)=>n+Number(entry.quantity),0)>2147483647)throw Error('Refund variant quantity requires reconciliation.');
          originalVariant.costPrice=costing.newUnitCost;
          await client.query('UPDATE products SET variants_json=$1::jsonb,cost_price=$2,updated_at=NOW() WHERE shop_id=$3 AND id=$4',[JSON.stringify(variants),variants[0].costPrice,shopId,item.product_id]);
        }else{
          await client.query('UPDATE products SET cost_price=$1,updated_at=NOW() WHERE shop_id=$2 AND id=$3',[costing.newUnitCost,shopId,item.product_id]);
        }
        refundOriginalCost+=costing.originalCost;refundRounding+=costing.rounding;
      }

      await client.query(
        `INSERT INTO stock_logs (id, shop_id, date, product_id, product_name, type, quantity, reason, user_name, reference_id)
         VALUES ($1, $2, NOW(), $3, $4, 'Return', $5, $6, $7, $8)`,
        ['return-' + txId + '-' + item.id, shopId, item.product_id, item.product_name, stockReturned,
          reason ? 'Refund processed: ' + reason : 'Refund of invoice ' + tx.invoice_number, cashierName, txId]
      );
      if(costing){
        const evidence={version:1,previousQuantity:costing.previousQuantity,previousUnitCost:costing.previousUnitCost.toFixed(2),returnedBaseQuantity:costing.returnedBaseQuantity,originalCostCents:costing.originalCost.toString(),newQuantity:costing.newQuantity,newUnitCost:costing.newUnitCost.toFixed(2),inventoryIncreaseCents:costing.inventoryIncrease.toString(),roundingCents:costing.rounding.toString()};
        await client.query('UPDATE stock_logs SET refund_costing_snapshot=$1::jsonb WHERE shop_id=$2 AND id=$3',[JSON.stringify(evidence),shopId,'return-'+txId+'-'+item.id]);
      }
    }

    if (tx.customer_id && tx.customer_id !== 'cust-walkin') {
      const customerRes = await client.query(
        'SELECT * FROM customers WHERE id = $1 AND shop_id = $2 FOR UPDATE',
        [tx.customer_id, shopId]
      );
      if (tx.payment_method === 'Credit Account' && !customerRes.rowCount) {
        throw new Error('Cannot refund credit sale: customer account is missing.');
      }
      if (customerRes.rowCount) {
        const total = Number(tx.total);
        const loyalty = Math.floor(total / 10);
        if (tx.payment_method === 'Credit Account') {
          const mixedRefund=await refundOriginalMixedCollections(client,{shopId,invoice:tx,actor:cashierName,reason,confirmed:refundFundsConfirmed,expectedReview:refundReviewFingerprint});
          if(!mixedRefund){
          const payments=await client.query('SELECT 1 FROM customer_credit_payments WHERE shop_id=$1 AND customer_id=$2 AND (invoice_id=$3 OR invoice_id IS NULL) LIMIT 1',[shopId,tx.customer_id,txId]);
          if(payments.rowCount)throw Error('Reconcile customer payments before refunding this credit invoice.');
          }
          const debtToCancel=mixedRefund?mixedRefund.outstandingCents/100:total;
          const pendingCheques=await client.query("SELECT 1 FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND (invoice_id=$3 OR (invoice_id IS NULL AND historical_bill_id IS NULL)) AND status IN ('Received','Deposited') LIMIT 1",[shopId,tx.customer_id,txId]);
          if(pendingCheques.rowCount)throw Error('Resolve pending customer cheques before refunding this credit invoice.');
          // Other invoices' pending cheques also reserve the customer's shared debt.
          // PostgreSQL numeric comparison avoids a floating-point tolerance.
          const exposure=(await client.query("SELECT credit_balance-COALESCE((SELECT SUM(amount) FROM ars_customer_cheques WHERE shop_id=$1 AND customer_id=$2 AND status IN ('Received','Deposited')),0)>=$3::numeric AS sufficient FROM customers WHERE shop_id=$1 AND id=$2",[shopId,tx.customer_id,debtToCancel])).rows[0];
          if (!exposure?.sufficient) {
            throw new Error('Credit balance is below this invoice total or reserved by pending cheques. Reconcile customer payments before refunding.');
          }
          await client.query(
            `UPDATE customers
             SET purchase_count = GREATEST(0, purchase_count - 1),
                 loyalty_balance = GREATEST(0, loyalty_balance - $1),
                 credit_balance = credit_balance - $2, updated_at = NOW()
             WHERE id = $3 AND shop_id = $4`,
            [loyalty, debtToCancel, tx.customer_id, shopId]
          );
        } else {
          await client.query(
            `UPDATE customers SET purchase_count = GREATEST(0, purchase_count - 1),
              loyalty_balance = GREATEST(0, loyalty_balance - $1), updated_at = NOW()
              WHERE id = $2 AND shop_id = $3`,
            [loyalty, tx.customer_id, shopId]
          );
        }
      }
    }

    await client.query(
      `UPDATE sales_transactions SET status = 'Refunded', refunded_at = NOW(), refund_reason = $1
       WHERE id = $2 AND shop_id = $3`,
      [reason || 'Refund Requested', txId, shopId]
    );
    await client.query(
      `INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
       VALUES ($1, $2, NOW(), $3, $4, 'Invoice Refunded', $5)`,
      ['refund-' + txId, shopId, cashierName, cashierRole,
        `Refunded invoice ${tx.invoice_number}. Total: Rs.${Number(tx.total).toFixed(2)}. Reason: ${reason || 'Not supplied'}`]
    );
    // Historical invoices without a linked movement remain historical; never invent a cash refund.
    const financialTable=await client.query("SELECT to_regclass('public.ars_financial_movements') IS NOT NULL AS present");
    if(financialTable.rows[0].present){
      const original=await client.query("SELECT account_id,amount FROM ars_financial_movements WHERE shop_id=$1 AND source_id=$2 AND movement_kind='Invoice Payment'",[shopId,txId]);
      if(original.rowCount){
        const entry=original.rows[0];
        if(original.rowCount!==1||Number(entry.amount)!==Number(tx.total)||!['Cash','Bank Transfer'].includes(tx.payment_method))throw Error('Invoice financial movement requires reconciliation before refund.');
        const account=await client.query('SELECT kind FROM ars_financial_accounts WHERE shop_id=$1 AND id=$2 AND active=TRUE FOR UPDATE',[shopId,entry.account_id]);
        if(!account.rowCount||account.rows[0].kind!==(tx.payment_method==='Cash'?'Office Cash':'Bank'))throw Error('Original invoice payment account is inactive or changed; reconcile before refund.');
        // Match mixed-refund availability: exclude future funds and reserved outflows.
        const balance=await client.query(`SELECT (SELECT COALESCE(SUM(amount),0) FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2 AND effective_date<=(NOW() AT TIME ZONE 'Asia/Colombo')::date)-(SELECT COALESCE(SUM(amount),0) FROM ars_supplier_cheques WHERE shop_id=$1 AND bank_account_id=$2 AND status='Issued')-(SELECT COALESCE(SUM(amount),0) FROM ars_cash_handovers WHERE shop_id=$1 AND from_account_id=$2 AND status='Pending') >= $3::numeric AS sufficient`,[shopId,entry.account_id,entry.amount]);
        if(!balance.rows[0]?.sufficient)throw Error('Insufficient recorded funds in the original invoice payment account.');
        await client.query(`INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date,note)
          VALUES($1,$2,$3,-$4::numeric,'Invoice Refund',$5,$6,(NOW() AT TIME ZONE 'Asia/Colombo')::date,$7)`,['invoice-out-'+txId,shopId,entry.account_id,entry.amount,txId,cashierName,reason||'Invoice refund']);
      }
    }
    await postSaleRefund(client,shopId,txId,cashierName,reason,useWeightedCost?{originalCost:refundOriginalCost,rounding:refundRounding}:undefined);
    if(customerEmailHeldStaging()&&tx.customer_id){
      await holdCustomerCancellationEmail(client,{shopId,customerId:tx.customer_id,invoiceId:txId});
      await holdCustomerRefundPaymentEmail(client,{shopId,customerId:tx.customer_id,invoiceId:txId});
    }
    if(queueRefundEmail)await queueRefundEmail(client,{kind:'invoice-refund',id:txId,shopId,reference:tx.invoice_number,customerName:tx.customer_name,date:new Date().toISOString(),amount:Number(tx.total)});
};

/**
 * atomic transaction for issuing a purchase order
 */

// Allocate a document number in the same transaction as its record.
export async function allocateTradeDocumentNumber(client: PoolClient, kind: 'QTN' | 'PO', date: string): Promise<string> {
  const source = kind === 'QTN' ? 'quotations' : 'purchase_orders';
  const column = kind === 'QTN' ? 'quote_number' : 'po_number';
  const prefix = 'ARS-' + kind + '-';
  const result = await client.query(`
    INSERT INTO ars_invoice_counter (id,last_number)
    SELECT $1, GREATEST(10009, COALESCE(MAX(CASE WHEN ${column} ~ $2
      THEN substring(${column} FROM '[0-9]+$')::bigint END),10009))+1 FROM ${source}
    ON CONFLICT (id) DO UPDATE SET last_number=GREATEST(ars_invoice_counter.last_number+1,EXCLUDED.last_number)
    RETURNING last_number
  `, [kind, '^'+prefix+'([0-9]{2}-)?[0-9]{5,15}$']);
  const year = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Colombo',year:'2-digit'}).format(new Date(date));
  return prefix+year+'-'+result.rows[0].last_number;
}

export const createPurchaseOrder = async (po: PurchaseOrder,queuePurchaseEmail?:(client:PoolClient,event:{kind:string;id:string;shopId:string;reference:string;supplierName:string;date:string;amount:number;method?:string})=>Promise<unknown>) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const supplierRes = await client.query(
      'SELECT id FROM suppliers WHERE id = $1 AND shop_id = $2',
      [po.supplierId, po.shopId]
    );
    if (!supplierRes.rowCount) throw new Error('Supplier is not available in this shop.');
    if (!po.poNumber) po.poNumber = await allocateTradeDocumentNumber(client, 'PO', po.date);
    await client.query(
      `INSERT INTO purchase_orders (id, shop_id, po_number, date, supplier_id, supplier_name, total, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [po.id, po.shopId || null, po.poNumber, po.date, po.supplierId, po.supplierName, po.total, po.status]
    );

    for (const item of po.items) {
      const product = await client.query('SELECT name, variants_json, shared_stock_units FROM products WHERE id = $1 AND shop_id = $2 FOR UPDATE', [item.productId, po.shopId]);
      if (!product.rowCount) throw new Error('Product unavailable in this shop.');
      const p = product.rows[0];
      const unit = p.shared_stock_units?.units?.find((u: {id:string})=>u.id===item.sellingUnitId);
      if (p.shared_stock_units || item.sellingUnitId) {
        if (!unit || item.variantId || p.variants_json?.length) throw new Error('Select a valid purchasing unit.');
        baseQuantity(item.quantity,unit.baseUnits);
        item.sellingUnitLabel=unit.label;
        item.baseUnitsPerPurchaseUnit=unit.baseUnits;
      } else {
        purchaseVariant(p.variants_json || [], item.variantId, p.name);
      }
      await client.query(
        `INSERT INTO purchase_order_items (purchase_order_id, product_id, product_name, quantity, cost_price, variant_id, selling_unit_id, selling_unit_label, base_units_per_purchase_unit)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [po.id, item.productId, item.productName, item.quantity, item.costPrice, item.variantId || null, item.sellingUnitId || null, item.sellingUnitId ? item.sellingUnitLabel : null, item.sellingUnitId ? item.baseUnitsPerPurchaseUnit : null]
      );
    }

    if(queuePurchaseEmail&&po.shopId)await queuePurchaseEmail(client,{kind:'purchase-order-created',id:po.id,shopId:po.shopId,reference:po.poNumber,supplierName:po.supplierName,date:po.date,amount:po.total});
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

/**
 * atomic transaction for receiving a purchase order and incrementing stock quantities
 */
export const receivePurchaseOrder = async (poId: string, shopId: string, receiveUser: string) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1) Verify and lock purchase order
    const poRes = await client.query(
      'SELECT * FROM purchase_orders WHERE id = $1 AND shop_id = $2 FOR UPDATE',
      [poId, shopId]
    );
    if (poRes.rowCount === 0) {
      throw new Error('Purchase order not found.');
    }
    const po = poRes.rows[0];
    if (po.status === 'Received') throw new Error('Purchase order already received.');

    if (po.status !== 'Pending' && po.status !== 'Ordered') throw new Error('Only open orders can be received.');
    // The legacy full-receipt path must not bypass an approved shipment cost.
    const approvalTable=await client.query("SELECT to_regclass('public.ars_landed_cost_approvals') IS NOT NULL AS present");
    if(approvalTable.rows[0].present){
      const approved=await client.query('SELECT 1 FROM ars_landed_cost_approvals WHERE shop_id=$1 AND purchase_order_id=$2 LIMIT 1',[shopId,poId]);
      if(approved.rowCount)throw new Error('Approved import costs require Warehouse Receiving. Use a verified goods receipt.');
    }


    // Load items
    const itemsRes = await client.query(
      'SELECT * FROM purchase_order_items WHERE purchase_order_id = $1',
      [poId]
    );
    const poItems = itemsRes.rows;
    if (!poItems.length) throw new Error('Cannot receive an empty purchase order.');

    // 2) Acknowledge receipt and increase stock
    for (const item of poItems) {
      const productRes = await client.query(
        'SELECT * FROM products WHERE id = $1 AND shop_id = $2 FOR UPDATE',
        [item.product_id, shopId]
      );
      if (!productRes.rowCount) throw new Error('Ordered product unavailable in this shop.');
      if (!Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) <= 0) throw new Error('Invalid purchase quantity.');
      const dbProduct = productRes.rows[0];
      const variantsList: ProductVariant[] = dbProduct.variants_json || [];
      let stockIn = Number(item.quantity);
      if (dbProduct.shared_stock_units || item.selling_unit_id || item.base_units_per_purchase_unit != null) {
        if (!dbProduct.shared_stock_units || !item.selling_unit_id || !item.base_units_per_purchase_unit || variantsList.length || item.variant_id) throw new Error('Incompatible purchasing unit snapshot.');
        stockIn = baseQuantity(stockIn, Number(item.base_units_per_purchase_unit));
      }
      const variant = purchaseVariant(variantsList, item.variant_id, dbProduct.name, true);
      if (variant) {
        variant.quantity = Number(variant.quantity || 0) + Number(item.quantity);
        const totalProductQty = variantsList.reduce((sum, v) => sum + Math.max(0, Number(v.quantity || 0)), 0);
        await client.query(
          `UPDATE products SET quantity = $1, variants_json = $2::jsonb, updated_at = NOW() WHERE id = $3`,
          [totalProductQty, JSON.stringify(variantsList), dbProduct.id]
        );
      } else {
        await client.query(
          `UPDATE products SET quantity = quantity + $1, updated_at = NOW() WHERE id = $2`,
          [stockIn, dbProduct.id]
        );
      }

      // Add Stock Log
      const logId = 'received-' + poId + '-line-' + item.id;
      await client.query(
        `INSERT INTO stock_logs (id, shop_id, date, product_id, product_name, type, quantity, reason, user_name, reference_id)
         VALUES ($1, $2, NOW(), $3, $4, 'Stock In', $5, 'Purchase Order Receipt', $6, $7)`,
        [logId, shopId, item.product_id, item.product_name, stockIn, receiveUser, poId]
      );
    }

    await client.query(
      `INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
       VALUES ($1, $2, NOW(), $3, 'Inventory Staff', 'Received Materials', $4)`,
      ['received-' + poId, shopId, receiveUser, 'Received purchase order ' + po.po_number]
    );
    // 3) Update status to Received
    await client.query(
      `UPDATE purchase_orders SET status = 'Received' WHERE id = $1 AND shop_id = $2`,
      [poId, shopId]
    );

    await postPurchaseReceipt(client,shopId,poId,receiveUser);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

/** Set an open PO status, without writing unrelated business tables. */
export const updatePurchaseOrderStatus = async (
  poId: string, shopId: string, status: 'Pending' | 'Ordered' | 'Cancelled', userName: string
) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'SELECT po_number, status FROM purchase_orders WHERE id = $1 AND shop_id = $2 FOR UPDATE',
      [poId, shopId]
    );
    if (!result.rowCount) throw new Error('Purchase order not found in this shop.');
    const po = result.rows[0];
    if (po.status === 'Received' || po.status === 'Cancelled' || po.status === 'Partially Received') {
      throw new Error('Cannot modify a received or cancelled purchase order.');
    }
    if (status === 'Pending' && po.status !== 'Pending') {
      throw new Error('Cannot move an ordered purchase back to Pending.');
    }
    if (po.status !== status) {
      await client.query(
        'UPDATE purchase_orders SET status = $1 WHERE id = $2 AND shop_id = $3',
        [status, poId, shopId]
      );
      await client.query(
        `INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
         VALUES ($1, $2, NOW(), $3, 'Inventory Staff', 'PO Status Updated', $4)`,
        ['po-status-' + poId + '-' + Date.now(), shopId, userName,
          `Purchase order ${po.po_number} changed to ${status}`]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};
