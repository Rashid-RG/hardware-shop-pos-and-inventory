import type {QueryResult} from 'pg';
import type {Product,ProductVariant,Supplier,Customer,Employee,SalesTransaction,PurchaseOrder,StockLog,ActivityLog,Role,StoreSettings,ManualExpense,UserAccount,SupplierPayment,Quotation,CashShift,CustomerCreditPayment,InvoicePrintLog,InvoiceCopyType} from '../src/types';
import {normalizedHydrationQueries,hydrationQueryEvidence,hydrationObservationDigest} from '../scripts/normalized-hydration-queries.mjs';

export interface DBState {
  users: UserAccount[];
  products: Product[];
  suppliers: Supplier[];
  customers: Customer[];
  employees: Employee[];
  transactions: SalesTransaction[];
  purchaseOrders: PurchaseOrder[];
  stockLogs: StockLog[];
  activityLogs: ActivityLog[];
  settings: StoreSettings;
  manualExpenses: ManualExpense[];
  supplierPayments: SupplierPayment[];
  quotations: Quotation[];
  cashShifts: CashShift[];
  customerCreditPayments: CustomerCreditPayment[];
  invoicePrintLogs: InvoicePrintLog[];
}
const seedUsers = (): UserAccount[] => [];

export const normalizeState = (state: DBState): DBState => ({
  ...state,
  settings: (() => {
    const rawProfiles = Array.isArray(state.settings?.shopProfiles) ? state.settings.shopProfiles : [];
    const fallbackProfile = {
      id: 'shop-main',
      name: state.settings?.storeName || 'ARS Distributors',
      logoUrl: state.settings?.logoUrl || '',
      address: state.settings?.address || '',
      phone: state.settings?.phone || '',
      taxRate: Number(state.settings?.taxRate || 0),
      invoicePrefix: state.settings?.invoicePrefix || 'SL-INV',
      printFormat: 'a4' as const,
    };

    const shopProfiles = (rawProfiles.length > 0 ? rawProfiles : [fallbackProfile]).map((shop, index) => ({
      id: String(shop.id || `shop-${index + 1}`),
      name: String(shop.name || `Shop ${index + 1}`),
      logoUrl: String(shop.logoUrl || ''),
      address: String(shop.address || ''),
      phone: String(shop.phone || ''),
      taxRate: Number(shop.taxRate || state.settings?.taxRate || 0),
      ...('profileInvoiceSeries' in shop && shop.profileInvoiceSeries===true?{profileInvoiceSeries:true}:{}),
      invoicePrefix: String(shop.invoicePrefix || state.settings?.invoicePrefix || 'SL-INV'),
      printFormat: (shop.printFormat === 'thermal' ? 'thermal' : 'a4') as 'a4' | 'thermal',
      invoiceCompanyMeta: {
        companyLegalName: String(shop?.invoiceCompanyMeta?.companyLegalName || ''),
        companyTagline: String(shop?.invoiceCompanyMeta?.companyTagline || 'Imports & Wholesale Distribution'),
        businessRegistrationNo: String(shop?.invoiceCompanyMeta?.businessRegistrationNo || ''),
        vatRegistrationNo: String(shop?.invoiceCompanyMeta?.vatRegistrationNo || ''),
        tinNo: String(shop?.invoiceCompanyMeta?.tinNo || ''),
        supportPhone: String(shop?.invoiceCompanyMeta?.supportPhone || ''),
        supportEmail: String(shop?.invoiceCompanyMeta?.supportEmail || ''),
        websiteUrl: String(shop?.invoiceCompanyMeta?.websiteUrl || ''),
        socialLinks: String(shop?.invoiceCompanyMeta?.socialLinks || ''),
      },
    }));

    const requestedActiveId = String(state.settings?.activeShopId || shopProfiles[0].id);
    const activeShop = shopProfiles.find((shop) => shop.id === requestedActiveId) || shopProfiles[0];
    const productCategories = Array.from(
      new Set(
        [
          'Construction Materials',
          'Plumbing',
          'Electrical',
          'Tools',
          'Paints',
          'Safety Equipment',
          ...(Array.isArray(state.settings?.productCategories) ? state.settings.productCategories : []),
        ]
          .map((category) => String(category || '').trim())
          .filter(Boolean)
      )
    ).sort((left, right) => left.localeCompare(right));

    return {
      taxRate: Number(activeShop.taxRate || state.settings?.taxRate || 0),
      storeName: activeShop.name,
      currency: 'LKR',
      invoicePrefix: String(activeShop.invoicePrefix || 'SL-INV'),
      logoUrl: String(activeShop.logoUrl || ''),
      address: String(activeShop.address || state.settings?.address || ''),
      phone: String(activeShop.phone || state.settings?.phone || ''),
      shopQRData: String(state.settings?.shopQRData || ''),
      activeShopId: activeShop.id,
      productCategories,
      shopProfiles,
    };
  })(),
  products: Array.isArray(state.products) ? state.products.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  suppliers: Array.isArray(state.suppliers) ? state.suppliers.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  customers: Array.isArray(state.customers) ? state.customers.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  employees: Array.isArray(state.employees) ? state.employees.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  transactions: Array.isArray(state.transactions) ? state.transactions.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  purchaseOrders: Array.isArray(state.purchaseOrders) ? state.purchaseOrders.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  stockLogs: Array.isArray(state.stockLogs) ? state.stockLogs.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  activityLogs: Array.isArray(state.activityLogs) ? state.activityLogs.map((item) => ({ ...item, shopId: item.shopId || state.settings?.activeShopId || 'shop-main' })) : [],
  manualExpenses: Array.isArray(state.manualExpenses) ? state.manualExpenses : [],
  supplierPayments: Array.isArray(state.supplierPayments) ? state.supplierPayments : [],
  quotations: Array.isArray(state.quotations) ? state.quotations : [],
  cashShifts: Array.isArray(state.cashShifts) ? state.cashShifts : [],
  customerCreditPayments: Array.isArray(state.customerCreditPayments) ? state.customerCreditPayments : [],
  invoicePrintLogs: Array.isArray(state.invoicePrintLogs) ? state.invoicePrintLogs : [],
  users: Array.isArray(state.users)
    ? state.users.map((user, index) => ({
        id: String(user.id || `user-${index + 1}`),
        email: String(user.email || '').trim().toLowerCase(),
        name: String(user.name || user.email || `User ${index + 1}`),
        role: (['Super Admin', 'Store Manager', 'Cashier', 'Inventory Staff'].includes(user.role) ? user.role : 'Cashier') as Role,
        passwordHash: String(user.passwordHash || ''),
        createdAt: user.createdAt || new Date().toISOString(),
        updatedAt: user.updatedAt || new Date().toISOString(),
      }))
    : seedUsers(),
});

export const reconstructNormalizedState = (results:QueryResult<any>[]): DBState | null => {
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
  ] = results;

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
    store_address: '',
    store_phone: '',
    shop_qr_data: '',
    active_shop_id: 'shop-main',
    shop_profiles: [
      {
        id: 'shop-main',
        name: 'ARS Distributors',
        logoUrl: '',
        address: '',
        phone: '',
        taxRate: 18,
        invoicePrefix: 'SL-INV',
      },
    ],
  };

  const loadedState: DBState = {
    users: usersRes.rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role as Role,
      passwordHash: row.password_hash,
      // Account incarnation is an identity, not a display date. Retain all six PostgreSQL fractional digits.
      createdAt: typeof row.created_at_exact === 'string' ? row.created_at_exact : row.created_at instanceof Date ? row.created_at.toISOString() : undefined,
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
      salesRepId: row.sales_rep_id || undefined,
      salesRepName: row.sales_rep_name || undefined,
      items: (txItemsByTransaction.get(row.id) || []).map((item) => ({
        productId: item.product_id,
        productName: item.product_name,
        invoiceDescription: item.invoice_description ?? undefined,
        variantId: item.variant_id || undefined,
        variantName: item.variant_name || undefined,
        variantUnit: item.variant_unit || undefined,
        sellingUnitId: item.selling_unit_id ?? undefined,
        sellingUnitLabel: item.selling_unit_label ?? undefined,
        baseUnitsPerSaleUnit: item.base_units_per_sale_unit ?? undefined,
        variantSku: item.variant_sku || undefined,
        variantBarcode: item.variant_barcode || undefined,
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

  return normalizeState(loadedState);
};

// Compare the exact loader's output to its input identities; no accounting
// reconciliation or publication of reconstructed records is implied.
export async function reconstructProtectedState(client:{query:(sql:string)=>Promise<QueryResult<any>>},assertProtected:()=>Promise<unknown>){
 if(typeof client?.query!=='function'||typeof assertProtected!=='function')throw Error('Protected state reconstruction required.');
 const rows:QueryResult<any>[]=[];
 const evidence=[];
 for(const sql of normalizedHydrationQueries){
  await assertProtected();
  const r=await client.query(sql);
  evidence.push(hydrationQueryEvidence(r));
  rows.push(r);
 }
 const state=reconstructNormalizedState(rows);
 if(!state)throw Error('Existing normalized business state required.');
 const lists=[state.users,state.products,state.suppliers,state.customers,state.employees,state.transactions,null,state.purchaseOrders,null,state.stockLogs,state.activityLogs,null,state.manualExpenses,state.supplierPayments,state.quotations,state.cashShifts,state.customerCreditPayments,state.invoicePrintLogs];
 for(let i=0;i<lists.length;i++){
  const list=lists[i];if(!list)continue;
  const ids=rows[i].rows.map(r=>r.id);
  if(list.length!==ids.length||ids.some((id,j)=>typeof id!=='string'||!id||list[j].id!==id)||new Set(ids).size!==ids.length)throw Error('Normalized identity or count changed during reconstruction.');
 }
 if(state.transactions.reduce((n,r)=>n+r.items.length,0)!==rows[6].rowCount||state.purchaseOrders.reduce((n,r)=>n+r.items.length,0)!==rows[8].rowCount)throw Error('Orphaned or missing document items.');
 if(state.transactions.some((r,i)=>r.invoiceNumber!==rows[5].rows[i].invoice_number)||state.purchaseOrders.some((r,i)=>r.poNumber!==rows[7].rows[i].po_number))throw Error('Trade document identity changed.');
 function validate(value:unknown):void{
  if(typeof value==='number'&&!Number.isFinite(value))throw Error('Invalid numeric state.');
  if(value instanceof Date){if(!Number.isFinite(value.getTime()))throw Error('Invalid date state.');return;}
  if(value&&typeof value==='object')for(const child of Object.values(value))validate(child);
 }
 validate(state);
 await assertProtected();
 const observation=Object.freeze({state:'hydration-state-reconstruction-verified',queryCount:rows.length,stateReconstructed:true,observationVersion:2,observationDigest:hydrationObservationDigest(evidence),applicationHydrated:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false});
 return {state,observation};
}
export async function rehearseReconstructedState(client:{query:(sql:string)=>Promise<QueryResult<any>>},assertProtected:()=>Promise<unknown>){
 return (await reconstructProtectedState(client,assertProtected)).observation;
}
