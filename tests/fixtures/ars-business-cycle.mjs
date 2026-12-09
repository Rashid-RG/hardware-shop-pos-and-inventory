// Synthetic business-cycle fixture. No live data, database calls or activation.
export function buildBusinessCycle(h,assert){
 const {moneyCents,validateJournal,allocateSupplierPayment,allocateSupplierReceipt,allocateReceiptCost,weightedAverageReceiptCost,buildImportLiabilityReceiptJournal,buildSalesJournal,allocateSalesReturn,weightedSalesReturnCost,buildSalesReturnJournal,buildImportPurchaseReturnJournal,planAdvanceAllocation,planDetailedPayrollJournal,ledgerStatementIntegrity}=h;
 const dec=n=>String(n/100n)+'.'+String(n%100n).padStart(2,'0');
 const accounts=[['1000','Bank','Asset'],['1100','Receivables','Asset'],['1200','Inventory','Asset'],['1250','Supplier advances','Asset'],['2000','Supplier payable','Liability'],['2100','Customer advances','Liability'],['2200','Salary payable','Liability'],['2210','EPF payable','Liability'],['2220','ETF payable','Liability'],['2300','Import payable','Liability'],['3000','Capital','Equity'],['4000','Sales','Revenue'],['5000','COGS','Expense'],['5100','Operating expense','Expense'],['5200','Return variance','Expense'],['5300','Salary','Expense'],['5400','Employer contributions','Expense'],['5500','Inventory rounding','Expense']];
 const d=(accountCode,n)=>({accountCode,debit:dec(n),credit:'0.00'}),c=(accountCode,n)=>({accountCode,debit:'0.00',credit:dec(n)});
 const events=[],nets=new Map(accounts.map(([code])=>[code,0n]));
 const post=(id,kind,lines)=>{
  validateJournal(lines);events.push({id,kind,lines});
  for(const l of lines){assert.ok(nets.has(l.accountCode));nets.set(l.accountCode,nets.get(l.accountCode)+moneyCents(l.debit)-moneyCents(l.credit));}
 };
 const balance=(code,n)=>assert.equal(nets.get(code),n,code);
 post('opening','Opening',[d('1000',10000000n),c('3000',10000000n)]);
 const advance=allocateSupplierPayment(2000000n,0n);
 post('supplier-advance','SupplierPayment',[d('1250',advance.advance),c('1000',2000000n)]);
 post('freight','Expense',[d('5100',1000000n),c('1000',1000000n)]);
 let quantity=0,unitCost=0,remainingAdvance=advance.advance;
 for(const received of [60,40]){
  const amount=allocateReceiptCost({landedTotal:70000,orderedQuantity:100,previouslyReceived:quantity,receivingQuantity:received});
  const w=weightedAverageReceiptCost({existingQuantity:quantity,existingUnitCost:unitCost,receivedBaseQuantity:received,receivedTotalCost:amount});
  const goods=BigInt(received)*60000n,allocation=allocateSupplierReceipt(goods,remainingAdvance);
  remainingAdvance-=allocation.applied;
  const credits=[...(allocation.applied?[c('1250',allocation.applied)]:[]),...(allocation.payable?[c('2000',allocation.payable)]:[])];
  post('receipt-'+received,'ReceiptBatch',buildImportLiabilityReceiptJournal({goods,landed:moneyCents(amount.toFixed(2)),rounding:BigInt(Math.round(w.roundingDifference*100)),fundedRemaining:moneyCents((amount-received*600).toFixed(2)),approvedUnpaidRemaining:0n,goodsCredits:credits,inventoryAccount:'1200',expenseAccount:'5100',roundingAccount:'5500',importPayableAccount:'2300'}));
  quantity=w.quantity;unitCost=w.unitCost;
 }
 assert.equal(quantity,100);assert.equal(unitCost,700);balance('1200',7000000n);balance('1250',0n);balance('2000',-4000000n);balance('5100',0n);
 const payment=allocateSupplierPayment(2500000n,4000000n);
 post('supplier-payment','SupplierPayment',[d('2000',payment.applied),c('1000',2500000n)]);
 post('customer-advance','CustomerAdvanceReceipt',[d('1000',500000n),c('2100',500000n)]);
 post('sale','Sale',buildSalesJournal({total:'40000.00',tax:'0',items:[{quantity:4,costPerSellingUnit:'7000.00'}]},{destination:'1100',sales:'4000',tax:'',inventory:'1200',costOfGoods:'5000'}));
 quantity-=40;balance('1200',4200000n);
 const application=planAdvanceAllocation(500000n,500000n,4000000n);
 post('advance-allocation','CustomerAdvanceAllocation',[d('2100',500000n),c('1100',500000n)]);
 assert.equal(application.invoiceRemaining,3500000n);balance('2100',0n);
 // Journal-level collection only; real cheque state transitions have separate integration tests.
 post('collection','CustomerCollection',[d('1000',2000000n),c('1100',2000000n)]);
 const returned=allocateSalesReturn({soldQuantity:4,unitsPerSaleUnit:10,previousReturnedBaseQuantity:0,returnBaseQuantity:5,netRevenue:'40000.00',tax:'0',inventoryCost:'28000.00'});
 const restored=weightedSalesReturnCost({existingQuantity:quantity,existingUnitCost:unitCost,returnedBaseQuantity:5,originalCost:returned.cost});
 post('customer-return','SalesReturn',buildSalesReturnJournal({netRevenue:dec(returned.revenue),tax:dec(returned.tax),inventoryCost:dec(returned.cost),outstandingReceivable:'15000.00',salesAccount:'4000',taxAccount:'',inventoryAccount:'1200',costOfGoodsAccount:'5000',receivablesAccount:'1100',customerCreditsAccount:'2100',inventoryRounding:restored.rounding,roundingAccount:'5500'}));
 quantity=restored.newQuantity;unitCost=restored.newUnitCost;
 post('supplier-return','PurchaseReturn',buildImportPurchaseReturnJournal({inventoryCost:'7000.00',supplierCredit:'6000.00',outstandingPayable:'15000.00',inventoryAccount:'1200',payableAccount:'2000',advanceAccount:'1250',varianceAccount:'5200',historicalGoodsCost:'6000.00',historicalImportCharges:'1000.00',importVarianceAccount:'5200'}).lines);
 quantity-=10;
 post('expense','Expense',[d('5100',200000n),c('1000',200000n)]);
 const payroll=planDetailedPayrollJournal({baseSalary:'5000.00',earnings:[],deductions:[],contributions:[{id:'statutory-employee-epf',party:'Employee',basis:'5000.00',rateBasisPoints:800,evidence:'Synthetic fixture'},{id:'statutory-employer-epf',party:'Employer',basis:'5000.00',rateBasisPoints:1200,evidence:'Synthetic fixture'},{id:'statutory-employer-etf',party:'Employer',basis:'5000.00',rateBasisPoints:300,evidence:'Synthetic fixture'}],policyReference:'statutory-policy:synthetic'});
 const codes={salary:'5300',employerContributions:'5400',salaryPayable:'2200',epfPayable:'2210',etfPayable:'2220'};
 post('payroll','PayrollAccrual',payroll.lines.map(l=>({accountCode:codes[l.control],debit:l.debit,credit:l.credit})));
 post('salary-payment','SalaryPayment',[d('2200',moneyCents(payroll.netSalary)),c('1000',moneyCents(payroll.netSalary))]);
 // Independent worked closing balances, not derived from the journal helper outputs.
 assert.equal(quantity,55);assert.equal(unitCost,700);
 for(const [code,n] of Object.entries({'1000':6340000n,'1100':1000000n,'1200':3850000n,'1250':0n,'2000':-900000n,'2100':0n,'2200':0n,'2210':-100000n,'2220':-15000n,'3000':-10000000n,'4000':-3500000n,'5000':2450000n,'5100':200000n,'5200':100000n,'5300':500000n,'5400':75000n,'5500':0n}))balance(code,n);
 const totals={debit:0n,credit:0n,trialDebit:0n,trialCredit:0n,assets:0n,liabilities:0n,equity:0n,profit:0n};
 for(const e of events)for(const l of e.lines){totals.debit+=moneyCents(l.debit);totals.credit+=moneyCents(l.credit);}
 for(const [code,,kind] of accounts){const n=nets.get(code);if(n>0n)totals.trialDebit+=n;else totals.trialCredit-=n;
 if(kind==='Asset')totals.assets+=n;else if(kind==='Liability')totals.liabilities-=n;else if(kind==='Equity')totals.equity-=n;else totals.profit-=n;}
 assert.equal(totals.assets,11190000n);assert.equal(totals.liabilities,1015000n);assert.equal(totals.profit,175000n);
 assert.equal(ledgerStatementIntegrity(totals).balanced,true);
 return {accounts,events,totals,nets,quantity,unitCost};
}
