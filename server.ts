import {registrationPriceIssue} from './src/utils/productPricing.ts';
import {shiftCash} from './backend/shiftCash';
import {workspaceRecords} from './backend/workspaceAccess';
import {arrangementLabel} from './src/utils/receiptMetrics';
// Load the permanent configuration before any dependency snapshots process.env.
import { AsyncLocalStorage } from 'node:async_hooks';
import { runtimePaths } from './backend/runtimeConfiguration';
import {businessActivation,windowsPilotActivation} from './backend/businessActivation.mjs';
import {businessDatabaseName,verifyBusinessDatabase} from './backend/businessDatabase';
import {initShopRegister,saveRecord,RegisterError} from './backend/shopRegister';
import {initOperationalDatabaseIndexes} from './backend/operationalDatabaseAudit';
import {initWhatsAppReminders,listReminderQueue,saveReminderConsent,runWhatsAppReminders} from './backend/whatsappReminders';
import {initCustomerEmailStatements} from './backend/services/customerEmailStatements.mjs';
import {initCustomerEmailPreferences,readCustomerEmailPreferences,saveCustomerEmailPreferences} from './backend/services/customerEmailPreferences.mjs';
import {scheduleInvoiceLink,processInvoiceLink,retryInvoiceLink} from './backend/services/invoiceEmailLinks.mjs';
import {runManagedCustomerVerification} from './backend/services/managedCustomerVerification.mjs';
import {inspectCustomerConsentReview,validConsentReviewKind} from './backend/services/customerConsentReview.mjs';
import {readCustomerDeliveryHistory,createCustomerRecoveryStage} from './backend/services/customerEmailStatus.mjs';
import {createCustomerDeliveryBinding,openCustomerDeliveryGuard,retainCustomerConsentRevocation} from './backend/services/customerEmailReplayGuard.mjs';
import {recoverInterruptedCustomerDelivery,productionInvoiceWorkDue} from './backend/services/customerEmailWorker.mjs';
import {syncCustomerRevocations} from './backend/services/customerConsentSync.mjs';
import {createCustomerEmailRuntimeStage} from './backend/services/customerEmailRuntimeStage.mjs';
import {runCustomerEmailWorker} from './backend/services/customerEmailWorker.mjs';
import {createCustomerFinancialAdapter} from './backend/services/managedCustomerFinancialAdapter.mjs';
import {prepareCustomerInvoiceOrReceipt} from './backend/customerEmailPreparation';
import {createCustomerEmailPlanningStage,nextHeldStatementCustomer} from './backend/services/customerEmailPlanningStage.mjs';
import {initCustomerEmailReminders,prepareHeldCustomerReminders} from './backend/services/customerEmailReminders.mjs';
import {prepareHeldMonthlyCustomerStatement} from './backend/customerEmailStatements';
import {initCustomerEmailDelivery,customerEmailHeldStaging,holdCustomerQuotationEmail} from './backend/services/customerEmailDelivery.mjs';
import {invoiceEmail,passwordRecoveryEmail,validNotificationEmail,ownerVerificationEmail,registrationEmail,recoveryConnectionTestEmail} from './backend/services/businessEmail.mjs';
import {initBusinessEmailOutbox,enqueueInvoiceOwnerEmail,enqueueBusinessOwnerEvent,quarantinePreviousOwnerJobs,enqueueManagedWelcome,enqueueSystemNotification} from './backend/services/businessEmailOutbox.mjs';
import {runInvoiceEmailWorker} from './backend/services/businessEmailWorker.mjs';
import {senderIdentity, validSenderPair} from './backend/services/emailSenderRouting.mjs';
import {observedSystemEvents} from './backend/services/systemNotificationEvents.mjs';
import {createEmailDeliveryBinding,openEmailDeliveryGuard,replaceEmailDeliveryBinding} from './backend/services/businessEmailReplayGuard.mjs';
import {queueDailyBusinessDigests} from './backend/services/businessEmailDigest.mjs';
import {inspectDriveBackupHealth} from './scripts/drive-backup-health.mjs';
import {installedCloudBackupDecision,nextDailyCapture,managedArchiveCaptureTime} from './scripts/installed-cloud-backup-policy.mjs';
import {inspectInstalledBackupStorage} from './scripts/installed-backup-storage.mjs';
import {inspectInstalledCloudQuota,cloudBackupCapacity} from './scripts/installed-cloud-quota.mjs';
import {observeBusinessBackupChanges,retainBusinessBackupBaseline,inspectBusinessBackupChanges} from './scripts/installed-backup-change-tracking.mjs';
import {frequentIntervalMs,frequentBackupDecision,recentCloudAttemptCount} from './scripts/installed-frequent-backup-policy.mjs';
import {initOutstandingReports,outstandingSchedule,setOutstandingSchedule,readOutstandingSnapshot,runOutstandingSchedules} from './backend/outstandingReports';
import {initCollectionAssignments} from './backend/collectionAssignments';
import {initFifoCollections} from './backend/fifoCollections';
import {initCustomerAdvances} from './backend/customerAdvances';
import {heldRevision,moveInvoiceDraft,initInvoiceDraftStore,resolvePreparedInvoice,readInvoiceDraft,saveInvoiceDraft,discardInvoiceDraft,parseEditableInvoiceDraft,validInvoiceDraftRevision,invoiceDraftShopAllowed} from './backend/invoiceDraftStore.mjs';
import {normalizeCheckoutCheque,normalizeCheckoutCheques,planChequeAllocation,type CheckoutCheque,type CheckoutChequeAllocation} from './src/utils/checkoutCheque';
import {normalizeImmediateCheckoutPayments,planMixedCheckout,type ImmediateCheckoutPayment} from './src/utils/mixedCheckout';
import {postFifoCollection} from './backend/fifoCollections';
import {assignCollection,collectionAssignments} from './backend/collectionAssignments';
import {readOverdueCreditPolicy,setOverdueCreditPolicy} from './backend/receivableAging';
import { homedir } from 'node:os';
import {createDesktopDownload} from './scripts/desktop-update-download.mjs';
import {resolveBackupRcloneArgs,recoveryOnlyConnection,assertCloudUploadAllowed} from './scripts/backup-rclone.mjs';
import {driveWizardRequest,runDriveAuthorization,savedDriveOwner,freshDriveSetupStatus,configureFreshDrive,verifyRecoveryDrive,managedReconnectStatus,reconnectManagedDrive,withVerifiedManagedRecoveryKeys,checkSavedRecoveryKit} from './scripts/drive-setup.mjs';
import {createAccountBrokerClient} from './scripts/account-broker-client.mjs';
import {maintainDevice,withDeviceReceipts} from './scripts/device-maintenance.mjs';
import {createWindowsAccountCredentialStore,accountIdValid} from './scripts/windows-account-credentials.mjs';
import {createManagedMailClient} from './scripts/managed-mail-client.mjs';
import {createManagedRegistration} from './scripts/managed-registration.mjs';
import {enrollManagedInstallation} from './scripts/managed-mail-enrollment.mjs';
import {invoiceDeliveryStatus} from './backend/services/invoiceDeliveryStatus.mjs';
import {readProductionInvoiceOwner} from './backend/services/productionInvoiceOwner.mjs';
import {notificationConsent,invoiceSetupStep,openProductionInvoices,retainProductionWithdrawal} from './backend/services/productionInvoiceEnrollment.mjs';
import {desktopRecoveryProfile,installedTestReconnect} from './scripts/desktop-recovery-profile.mjs';
import {desktopInvoiceProfile} from './backend/services/desktopInvoiceProfile.mjs';
import {queueProductionInvoiceAtSale,productionInvoiceCycle} from './backend/services/productionInvoice.mjs';
import {queueTestInvoiceAtSale,requestTestInvoice} from './backend/services/testCustomerInvoice.mjs';
import {testOwnerProfile} from './scripts/test-owner-notifications.mjs';
import {activateManagedMail} from './scripts/managed-mail-activation.mjs';
import {createManagedMailBindingStore} from './scripts/managed-mail-binding.mjs';
import {createManagedOutboxAdapter} from './backend/services/managedOutboxAdapter.mjs';
import {listEncryptedRecoverySets,downloadEncryptedRecoverySet,firstCloudBackupVerified,listDownloadedRecoveryCopies,describeRecoverySets,inspectEncryptedCloudRetention} from './scripts/cloud-recovery-download.mjs';
import {testDownloadedCloudRecovery} from './scripts/cloud-recovery-isolated-test.mjs';
import {prepareGuidedCloudRecovery} from './scripts/cloud-recovery-guided.mjs';
import {discoverAccountRecoveryBackups} from './scripts/account-recovery-discovery.mjs';
import {retainCloudMaintenanceRequest} from './scripts/cloud-recovery-maintenance-request.mjs';
import {readCloudDrillReceipt,observeLocalRecoveryTarget,describeRecoveryPreflight} from './scripts/cloud-recovery-preflight.mjs';
import {prepareCloudRecoveryRollback} from './scripts/cloud-recovery-rollback-preparation.mjs';
import { checkDesktopFeed, startDesktopUpdateMonitor } from './scripts/desktop-update-monitor.mjs';
import { createAutomaticDesktopUpdate,supportsManagedAutomaticPreparation } from './scripts/automatic-desktop-update.mjs';
import {operationalBackgroundAllowed,runOperationalStages,desktopBackgroundCycleAllowed,DESKTOP_BACKGROUND_INITIAL_DELAY_MS} from './scripts/operational-background-guard.mjs';
import {captureManagedDesktopSessionBinding,observeLiveManagedDesktopBinding} from './scripts/windows-managed-desktop-session-binding.mjs';
import {captureDesktopSessionBinding,observeProtectedDesktopSessionBinding,readDesktopEvidence,parseDesktopEvidence,checkpointName,createDesktopSessionCheckpoint,verifyDesktopSessionDatabase,hasRetainedDesktopCommitIntent} from './scripts/windows-desktop-session-checkpoint.mjs';
import {createDesktopCommitEvidence} from './scripts/windows-desktop-commit-evidence.mjs';
import { writerCommitReadDeadlineMs, classifyWriterFailure } from './scripts/writer-startup-probe.mjs';
import { createBackgroundCompletion, waitForBackgroundCompletion, confirmIdleWriterHeartbeat, confirmRegisteredIdleWriterHeartbeat, desktopWriterCheckDue, createWriterReadSingleFlight } from './scripts/writer-heartbeat-recheck.mjs';
import { inspectWriterLoss } from './scripts/writer-loss-inspection.mjs';
import {classifyWriterLossObservation,retainWriterLossObservation} from './scripts/writer-loss-activity-observation.mjs';
import {verifyReadinessDatabase} from './scripts/desktop-readiness-database.mjs';
import {establishWriterContinuity} from './scripts/writer-continuity-guard.mjs';
import {createWriterContinuityLifecycle} from './scripts/writer-continuity-lifecycle.mjs';
import {createContinuityStartupRetry} from './scripts/writer-continuity-startup-retry.mjs';
import {observeContinuityProtectedCandidate,transferLiveContinuityWriter} from './scripts/continuity-protected-candidate.mjs';
import {observeLiveFullOutagePublication,prepareLiveFullOutagePublication,finalizeLiveFullOutagePublication,retainLiveFullOutageSettlement,observeIdlePublicationProtection,prepareLiveIdleOperationalPublication,finalizeLiveIdleOperationalPublication,retainLiveIdlePublicationSettlement} from './scripts/idle-operational-publication.mjs';
import {allowLiveIdleOperationalPublication,allowLiveFullOutageWriterTransfer} from './scripts/writer-loss-closure-policy.mjs';
import {validateLiveIdleIncident,assertLiveIdleIncidentUnchanged} from './scripts/live-idle-incident-evidence.mjs';
import {transferLiveFullOutageWriter,observeFullOutageIdleDatabase,retryIdleOutageObservationWhileEligible} from './scripts/full-outage-idle-review.mjs';
import {captureIdleTableEvidence,captureIdleCatalogEvidence} from './scripts/idle-table-content-evidence.mjs';
import {captureIdleProjection,readIdleProjectionBaseline} from './scripts/desktop-idle-projection-baseline.mjs';
import {idleWriterLossOrigin,isDuplicateIdleWriterLoss} from './scripts/writer-loss-notification.mjs';
import {inspectCheckoutDisposition} from './scripts/windows-desktop-restart-protection.mjs';
import {beginDatabaseCommand,createReplyStore} from './scripts/desktop-transaction-recovery.mjs';
import {transactionRoute,operationId} from './scripts/desktop-transaction-routes.mjs';
import {initTransactionReceipts} from './scripts/desktop-transaction-receipt.mjs';
import {isCalculationRequest,isLockingPreview} from './scripts/preview-requests.mjs';
import {createMutationAdmissionTracker, bindAdmittedDesktopResponse, isAuditedDesktopReadRequest, withAuditedDesktopReadScope, desktopReadScopeActive, isDeviceMaintenanceRequest, withDeviceMaintenanceScope} from './scripts/mutation-admission-evidence.mjs';
import {observeRecoveryWriter} from './scripts/recovery-writer-identity.mjs';
import { drainIncidentSession, INCIDENT_DRAIN_EXIT } from './scripts/writer-loss-drain.mjs';
import { inspectIncidentDrainRequest } from './scripts/writer-loss-drain-request.mjs';
import {installedTestMail} from './scripts/installed-test-mail.mjs';
import {homedir as mailOwnerHome} from 'node:os';
import buildPackage from './package.json';
import { installTransactionFence } from './backend/transactionFence';
import { verifyTransactionFenceOwnership, runRecoverySchemaTransaction } from './backend/transactionFenceOwnership.mjs';
import {normalizedHydrationQueries} from './scripts/normalized-hydration-queries.mjs';
import {canAccessBackup,visibleSettings} from './src/utils/businessScope';
import {setupLogo} from './backend/setupLogo.mjs';
import {businessPhones,businessEmail} from './src/utils/billContacts';
import {firstBusiness,type FirstBusiness} from './src/utils/firstBusiness';
import {normalizeState,reconstructNormalizedState,reconstructProtectedState,type DBState} from './backend/normalizedState';
import {postPayrollAction,payrollOptions,PayrollConflict,type PayrollOperation} from './backend/payrollPosting';
import {payrollAccountingOverview} from './backend/payrollAccountingOverview';
import {reconcileSalaryPayable} from './backend/salaryPayableReconciliation';
import {reconcileStatutoryControls} from './backend/statutoryControlReconciliation';
import {reconcileEmployeeAdvances} from './backend/employeeAdvanceReconciliation';
import {reconcilePayroll} from './backend/payrollReconciliation';
import {renderMonthlyPayrollPdf} from './backend/monthlyPayrollPdf';
import {monthlyPayrollReport} from './backend/monthlyPayrollReport';
import { initGeneralLedger } from './backend/generalLedger';
import {recordImportChargeRecovery,importRecoveryAvailability} from './backend/importChargeRecoveries';
import {recordSupplierRefund,supplierRefundAvailability} from './backend/supplierRefunds';
import {recordPurchaseReturn} from './backend/purchaseReturns';
import {settleImportCreditor} from './backend/importSettlements';
import {listImportObligations,submitImportObligation,reviewImportObligation} from './backend/importObligations';
import {supplierReconciliation} from './backend/supplierReconciliation';
import {ledgerStatements,ledgerActivity} from './backend/ledgerReports';
import { renderArsDisbursementVoucherPdf } from './src/utils/arsDisbursementVoucherPdf';
import { renderArsHandoverVoucherPdf } from './src/utils/arsHandoverVoucherPdf';
import { inReportPeriod, reportDay, reportTime, saleProfit } from './src/utils/reporting';
import { renderBusinessReportPdf } from './src/utils/businessReportPdf';
import {printCalibration} from './backend/printerTest.mjs';
import {runEpson,validEpsonPaper,validEpsonQueue,epsonMessage} from './backend/epsonInvoice.mjs';
import { renderArsInvoicePdf } from './src/utils/arsInvoicePdf';
import {receiptNumber} from './src/utils/receiptReference';
import { renderArsPaymentReceiptPdf } from './src/utils/arsPaymentReceiptPdf';
import { purchaseVariant } from './backend/purchaseVariant';
import { parseNewPackaging, parsePackagingDraft, initPackagingDrafts, activatePackaging, checkPackagingActivation, getPackagingDraft, savePackagingDraft, updatePackagingPrices, convertLegacyPackaging, listLegacyInvoiceLines, sharedStockActivationEnabled } from './backend/packagingDrafts';
import { initSharedStockSchema } from './backend/sharedStock';
import {parseRules,lineDiscount,paperEntry,measures,measuredLabel} from './src/utils/hardwareSales';
import {recordPartialSalesReturn,ReturnRejected} from './backend/salesReturns';
import {mapNewAccount} from './backend/automaticAccounts';
import {catalogRate,checkBillRate,checkSaleMode,cashTender,isBillingMode} from './src/utils/billingMode';
import { baseQuantity, sellingTierRate } from './src/utils/unitConversion';
import { initPartialReceivingTables, receivePartialOrder } from './backend/partialReceiving';
import {initImportShipmentTables} from './backend/importShipmentSchema';
import { initLandedCostTables, previewLandedCost, approveLandedCost } from './backend/landedCost';
import {createImportRateLookup} from './backend/importExchangeRate';
import { inventoryValuation, inventoryCostHistory } from './backend/inventoryValuation';
import { initReceivableAging, receivableAging, receivableActivity, registerInvoiceDueDate } from './backend/receivableAging';
import {initHistoricalReceivables,listHistoricalReceivables,registerHistoricalReceivable,reviewHistoricalReceivable,activateHistoricalReceivable,collectHistoricalReceivable,listHistoricalPayments} from './backend/historicalReceivables';
import {initHistoricalPayables,listHistoricalPayables,registerHistoricalPayable,reviewHistoricalPayable,activateHistoricalPayable,settleHistoricalPayable,listHistoricalSupplierPayments} from './backend/historicalPayables';
import { initPayableAging, supplierPayableAging, registerSupplierDueDate } from './backend/payableAging';
import { financialPosition } from './backend/financialPosition';
import { openingReconciliation } from './backend/openingReconciliation';
import { cutoverReadiness } from './backend/cutoverReadiness';
import { listDocumentaryReviews, submitDocumentaryReview } from './backend/documentaryReconciliation';
import { createLedgerMapping, listLedgerMappings } from './backend/ledgerMappings';
import { postPartnerCapital } from './backend/partnerCapitalPosting';
import { reviewHistoricalCapital, listHistoricalCapitalReviews } from './backend/partnerCapitalReview';
import { partnerCapitalStatement, exportPartnerCapitalStatement } from './backend/partnerCapitalStatement';
import { preparePayroll, reviewPayroll, listPayrollProposals } from './backend/payrollPreparation';
import { calculatePayroll, calculateStatutoryPayroll } from './backend/payrollCalculation';
import { proposePayrollPolicy, reviewPayrollPolicy, listPayrollPolicies, effectivePayrollPolicy } from './backend/payrollPolicies';
import { proposePayrollEligibility, reviewPayrollEligibility, listPayrollEligibility, effectivePayrollEligibility } from './backend/payrollEligibility';
import { prepareEmployeeAdvance, reviewEmployeeAdvance, listEmployeeAdvanceRequests, listEmployeeAdvanceBalances } from './backend/employeeAdvances';
import { listSalaryBalances, listSalaryPayments } from './backend/salaryPayments';
import { readPostedPayslip, renderPostedPayslip } from './backend/payslip';
import { listMonthlyStatutoryLiabilities, listStatutorySettlementHistory } from './backend/statutoryRegister';
import { listStatutoryBankAvailability } from './backend/statutoryBankAvailability';
import { reconcileStatutoryContributions } from './backend/statutoryReconciliation';
import { submitOpeningProposal, listOpeningProposals, reviewOpeningProposal } from './backend/openingBalances';
import { listLedgerAccounts, createLedgerAccount, updateLedgerAccount, seedWholesaleAccounts, ledgerAccountAudit } from './backend/chartOfAccounts';
import { initPositionRegisters, listPositionRegisters, recordPositionBalance, positionKinds, type PositionKind } from './backend/positionRegisters';
import { listImportExpenseReview, linkImportExpense } from './backend/importExpenseReconciliation';
import { initFinancialAccounts, listFinancialAccounts, createFinancialAccount, registerFinancialOpeningBalance, recordFinancialTransfer, registerCustomerCheque, customerChequeHistory, listCustomerCheques, transitionCustomerCheque, registerSupplierCheque, listSupplierCheques, transitionSupplierCheque, recordFinancialReconciliation, listFinancialReconciliations, listFinancialMovements, recordPaidExpense, assignRepresentativeAccount, listRepresentativeAccounts, linkRepresentativeLogin, resolveRepresentativeFinancialIdentity, requestCashHandover, decideCashHandover, financialCashFlow, financialProfitReport, correctHistoricalInvoiceCost, type FinancialAccountKind } from './backend/financialAccounts';
import { initArsProfitLedger, recordArsProfitAllocation, recordArsOwnershipAgreement } from './backend/partnerProfit';
import {reviewTestRecords,applyTestRecord} from './backend/testRecordCleanup.mjs';
import { pool, checkoutTransaction, refundInTransaction, refundTransaction, previewMixedInvoiceRefund, createPurchaseOrder, allocateTradeDocumentNumber, receivePurchaseOrder, updatePurchaseOrderStatus, updateCustomerCreditLimit, updateCustomerContact, addCustomerCreditPayment, insertSupplierPayment, insertSupplier, insertCustomer, createProductWithIntake, updateProductWithAudit, archiveProduct } from './backend/db';
import {quotationIssue} from './src/utils/quotationRates';
import { invoiceTotals, roundMoney, moneyPercent, appliedInvoiceDiscount, invoiceLinePricing, moneyTimesQuantity, sumMoney, validStoredMoney } from './src/utils/invoiceTotals';
import {parseSupplierContact,updateSupplierContact} from './backend/supplierContact.mjs';
import {parseStaffContact,updateStaffContact} from './backend/staffContact.mjs';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { assertOrdinaryStartupAllowed, assertNoWriterLoss, assertNoMaintenanceEvidence, recordWriterLoss } from './backend/maintenanceStartupGuard';
import {assertOperationalStartup} from './scripts/installed-operational-restart.mjs';
import {installedStartupLocations} from './scripts/installed-startup-evidence.mjs';
import {localRecoveryRuntimeAllowed} from './scripts/local-recovery-runtime-policy.mjs';
import {captureRecoveryColdStart,verifyRecoveryColdStartDatabase} from './scripts/writer-loss-cold-start.mjs';
import { nativeHandoffRequested, receiveNativeStartupHandoff, assertNativeCoordinatorGate, assertNativeChildWriter, confirmNativeWriterTransfer, installedHandoffRequested, assertInstalledStartupStillBound, incidentHandoffRequested, assertIncidentStartupStillBound } from './backend/nativeStartupHandoff';
import { execFile } from 'node:child_process';
import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { Client, Pool, PoolClient } from 'pg';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import nodemailer from 'nodemailer';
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
} from './src/types';



let recoveryColdStart: ReturnType<typeof captureRecoveryColdStart> = null;
let recoveryBusinessReleased=false;
const recoveryBusinessAllowed=()=>{
  if(!recoveryColdStart||recoveryBusinessReleased)return true;
  try{if(recoveryColdStart.businessReleased(process.pid)){recoveryBusinessReleased=true;return true;}}catch{}
  return false;
};

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PRODUCTION = NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const SHUTDOWN_WARNING_MS = 10_000;
let shutdownRequested = false;
let desktopCheckpoint: ReturnType<typeof createDesktopSessionCheckpoint>|undefined;
let managedDesktopCheckpoint=false;
let verifiedOperationalRelease=false;
let desktopCommitEvidence: ReturnType<typeof createDesktopCommitEvidence>|undefined;
let desktopUpdateMonitor: ReturnType<typeof startDesktopUpdateMonitor> | undefined;
let automaticDesktopUpdate: ReturnType<typeof createAutomaticDesktopUpdate> | undefined;
let desktopUpdateDownload:ReturnType<typeof createDesktopDownload>|undefined;
const PROCESS_STARTED_AT = Date.now();

const parseCsvList = (value?: string) => (value || '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

const DEV_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

const configuredCorsOrigins = parseCsvList(process.env.CORS_ALLOWED_ORIGINS);
const CORS_ALLOWED_ORIGINS = configuredCorsOrigins.length > 0
  ? configuredCorsOrigins
  : (IS_PRODUCTION ? [] : DEV_ALLOWED_ORIGINS);

const CORS_ALLOW_CREDENTIALS = String(process.env.CORS_ALLOW_CREDENTIALS || 'true').toLowerCase() !== 'false';
const CORS_ALLOWED_HEADERS = parseCsvList(process.env.CORS_ALLOWED_HEADERS).length > 0
  ? parseCsvList(process.env.CORS_ALLOWED_HEADERS)
  : ['Authorization', 'Content-Type', 'X-Shop-Id'];
const CORS_ALLOWED_METHODS = parseCsvList(process.env.CORS_ALLOWED_METHODS).length > 0
  ? parseCsvList(process.env.CORS_ALLOWED_METHODS)
  : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

const cspExtraConnectSrc = parseCsvList(process.env.CSP_EXTRA_CONNECT_SRC);
const CSP_CONNECT_SRC = IS_PRODUCTION
  ? Array.from(new Set(["'self'", ...cspExtraConnectSrc]))
  : Array.from(new Set(["'self'", 'http:', 'https:', 'ws:', ...cspExtraConnectSrc]));
const CSP_SCRIPT_SRC = IS_PRODUCTION
  ? "script-src 'self'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
const CSP_STYLE_SRC = "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com";
const CSP_FONT_SRC = "font-src 'self' data: https://fonts.gstatic.com";
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  CSP_SCRIPT_SRC,
  CSP_STYLE_SRC,
  "img-src 'self' data: blob: https:",
  CSP_FONT_SRC,
  `connect-src ${CSP_CONNECT_SRC.join(' ')}`,
  "form-action 'self'",
].join('; ');

const isCorsOriginAllowed = (origin: string) => CORS_ALLOWED_ORIGINS.includes(origin);

// Allow OS-assigned ports only for loopback integration servers using isolated CI databases.
const isolatedEphemeralPort = (() => {
  if (PORT !== 0 || process.env.ARS_LISTEN_HOST !== '127.0.0.1') return false;
  try {
    const url = new URL(process.env.DATABASE_URL || '');
    return ['127.0.0.1','localhost'].includes(url.hostname) &&
      /^\/hardware_pos_(?:ci|bootstrap_ci_[a-f0-9]{12})$/.test(url.pathname);
  } catch { return false; }
})();
if (!Number.isInteger(PORT) || (PORT <= 0 && !isolatedEphemeralPort) || PORT > 65535) {
  throw new Error('PORT must be a valid TCP port between 1 and 65535.');
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  const origin = String(req.headers.origin || '').trim();
  if (origin && isCorsOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', CORS_ALLOWED_METHODS.join(', '));
    res.setHeader('Access-Control-Allow-Headers', CORS_ALLOWED_HEADERS.join(', '));
    if (CORS_ALLOW_CREDENTIALS) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  }

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  next();
});

// Reject new requests before parsing bodies or admitting writes once shutdown starts.
app.use((_req, res, next) => {
  if (!shutdownRequested) return next();
  res.setHeader('Connection', 'close');
  res.setHeader('Retry-After', '60');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(503).json({ ok: false, status: 'maintenance', error: 'Application is shutting down. Retry only after checking the original transaction status.' });
});
// Controlled test startup is a readiness-only candidate, never a billing server.
app.use((req,res,next)=>{
  if((!nativeHandoffRequested()&&recoveryBusinessAllowed())||(req.method==='GET'&&req.path==='/api/ready'))return next();
  res.setHeader('Cache-Control','no-store');
  return res.status(503).json({ok:false,status:'maintenance',error:'Protected startup verification in progress.'});
});
// Early admission checks run before parsing. Durable activity begins only
// at business-handler admission below, including GETs that may write audit
// or session state. Parsing and waiting in the write queue cannot mutate it.
const mutationAdmission=createMutationAdmissionTracker();
app.use('/api', (req,res,next)=>{
  // These two endpoints are diagnostic reads, never business mutations. A 503
  // readiness response is not an interrupted write. Writer-loss handlers still
  // invalidate the checkpoint independently if ownership is actually lost.
  if(req.method==='GET' && (req.path==='/health'||req.path==='/ready'))return next();
  if(verifyingTransaction)return res.status(503).set('Cache-Control','no-store').json({error:'Confirming the original transaction.',code:'DATABASE_CONNECTION_CHECKING'});
  // Refuse a temporarily paused request before it enters durable activity.
  // The later admission guards remain in place to cover changes during parsing.
  if(registeredDesktopNeedsWriterCheck()&&singleWriterLease)void verifyWriterRead(singleWriterLease,true);
  if(writerHeartbeatRetrying && !interruptedWriteRequiresReview){
    return res.status(503).set('Retry-After','5').json({error:'Checking database connection. No new operation was accepted.',code:'DATABASE_CONNECTION_CHECKING'});
  }
  // These requests were rejected before entering business handling. Do not
  // create additional activity or fault a durable checkpoint for a refusal.
  if(interruptedWriteRequiresReview)return res.status(503).json({error:'Database recovery required. Reconcile interrupted operations before restarting.',code:'DATABASE_RECOVERY_REQUIRED'});
  if(shutdownRequested)return res.status(503).json({error:'Application is shutting down. No new operation was accepted.'});
  next();
});
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  if (IS_PRODUCTION) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const UPLOADS_ROOT_DIR = runtimePaths.uploads;
const PRODUCT_UPLOADS_DIR = path.join(UPLOADS_ROOT_DIR, 'products');
const SHOP_UPLOADS_DIR = path.join(UPLOADS_ROOT_DIR, 'shops');
const ALLOWED_UPLOAD_IMAGE_TYPES = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
]);
const getUploadImageExtension = (file: Express.Multer.File, fallback = '.jpg') => {
  return ALLOWED_UPLOAD_IMAGE_TYPES.get(file.mimetype) || fallback;
};
if (!fs.existsSync(PRODUCT_UPLOADS_DIR)) {
  fs.mkdirSync(PRODUCT_UPLOADS_DIR, { recursive: true });
}
if (!fs.existsSync(SHOP_UPLOADS_DIR)) {
  fs.mkdirSync(SHOP_UPLOADS_DIR, { recursive: true });
}
app.use('/uploads', express.static(UPLOADS_ROOT_DIR));

// Never accept the historical example password for a real account.
// The legacy demo password is rejected, never used for authentication.
const isRejectedLegacyDemoPassword = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex') === '9a4aabf0e5cf71cae2cea646613ce7e2a5919fa758e56819704be25a3a2c1f0b';

const requireConfiguredSecret = (name: string, value?: string, minimumLength = 32) => {
  const normalized = String(value || '').trim();
  const weakSecretPattern = /(change[_-]?me|replace[_-]?with|example|password)/i;
  if (normalized.length < minimumLength || weakSecretPattern.test(normalized)) {
    throw new Error(`${name} must be a non-placeholder secret at least ${minimumLength} characters long.`);
  }
  return normalized;
};

const JWT_SECRET = requireConfiguredSecret('JWT_SECRET', process.env.JWT_SECRET);

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Refusing to start without PostgreSQL.');
}

const DB_STATE_KEY = 'default';
// Share the backend/db pool so imported business operations enter the same
// desktop activity, transaction fence and durable commit checks as routes.

// The legacy Windows server holds mutable state in process memory and replaces
// normalized tables during saves. Only one instance may own a PostgreSQL
// database until all writes have migrated to targeted SQL transactions.
// Session-level advisory lock stays held on this dedicated non-pooled connection.
const SINGLE_WRITER_LOCK_CLASS = 1642958133;
const SINGLE_WRITER_LOCK_ID = 1;
const DATABASE_HANDOFF_GATE_ID = 2;
const DATABASE_TRANSACTION_FENCE_ID = 3;
let singleWriterLease: Client | null = null;
let writerContinuity=createWriterContinuityLifecycle();
let continuityStartupRetry:ReturnType<typeof createContinuityStartupRetry>|undefined;
type IdlePublicationBinding={incidentDigest:string;activityDigest:string;handoffDigest:string;handoffName:string;fullOutage?:boolean};
type ContinuityIncident={digest:string;primary:Client;observed:boolean;candidateObserved:boolean;epoch:bigint;publication?:IdlePublicationBinding;outageObserved?:boolean;outageReviewRunning?:boolean;idleReviewRunning?:boolean};
const liveIdleRecoveryEnabled=()=>allowLiveIdleOperationalPublication(runtimePaths.root);
let continuityIncident: ContinuityIncident|null=null;
let startupGateHeld = false;
let writerLeaseWatchdog: ReturnType<typeof setInterval> | null = null;
let writerHeartbeatRetrying = false;
let lastWriterVerificationAt=0;
let idleProjectionRunning=false,lastIdleProjectionAttempt=-Infinity,lastIdleProjectionDigest='';
const singleFlightWriterRead=createWriterReadSingleFlight();
let pendingMutationRequests=0;
let backgroundMutationActive=false;
// A receipt for one completed scheduler cycle. Never a recovery credential.
let settledBackgroundEpoch:bigint|undefined;
const requestScope=new AsyncLocalStorage<{open:boolean;wakeRead:boolean;verifyCheckout?:(xid:string,digest:string)=>Promise<boolean>;command?:ReturnType<typeof beginDatabaseCommand>}>();
const operationReplies=createReplyStore();
let verifyingTransaction=false;
const stageScope=new AsyncLocalStorage<{cycle:ReturnType<typeof createBackgroundCompletion>;name:string;open:boolean;wakeRead:boolean}>();
let backgroundCompletion:ReturnType<typeof createBackgroundCompletion>|undefined;
// A completed operation must not disappear from an in-flight timeout check.
let writerActivityEpoch=0n;
const invalidateDesktopCheckpoint=()=>{continuityStartupRetry?.stop();continuityIncident=null;try{desktopCheckpoint?.invalidate();}catch(error){console.error('Desktop checkpoint could not be invalidated.',error);}};
const desktopCheckpointFailure=(error:unknown)=>{
  databaseWriteHealthy=false;interruptedWriteRequiresReview=true;
  invalidateDesktopCheckpoint();
  try{recordWriterLoss(runtimePaths.root,'interrupted-write');}catch{}
  console.error('Desktop session evidence persistence failed.',error);
};
const beginDesktopActivity=(category:'database'|'request'|'background'='database')=>{
  let finish: ((ok?:boolean,requestFailure?:unknown)=>void)|undefined;
  try{finish=desktopCheckpoint?.enter(category,requestScope.getStore(),category==='database'&&desktopReadScopeActive());}catch(error){desktopCheckpointFailure(error);throw error;}
  if(!finish)return undefined;
  return (ok=true,requestFailure?:unknown)=>{try{finish!(ok,requestFailure);}catch(error){desktopCheckpointFailure(error);}};
};

// Non-authorizing diagnostics: fixed categories only, never exception text,
 // SQL, connection URLs, credentials, or a new recovery authorization.
const retainManagedWriterFailure=(error:unknown,origin:'transport'|'heartbeat'|'commit'|'startup',prior?:{activity:string;checkpointDigest?:string;sequence?:number})=>{
  if(!desktopCheckpoint||process.platform!=='win32')return;
  // Fresh desktop sessions previously retained only the activity observation.
  // Capture uncertain losses separately, never as managed recovery evidence.
  const ordinaryLoss=!managedDesktopCheckpoint;
  if(ordinaryLoss&&prior?.activity!=='unsettled-or-unknown')return;
  try{
    const loc=installedStartupLocations(),pipe=(process.env.ARS_DESKTOP_SHUTDOWN_PIPE||'').split('\\').pop()||'';
    if(!/^ars-pos-[a-f0-9]{32}$/.test(pipe)||fs.realpathSync(loc.control).toLowerCase()!==loc.control.toLowerCase())return;
    const checkpoint=readDesktopEvidence(path.join(loc.control,checkpointName(pipe)));
    const r=parseDesktopEvidence(checkpoint);
    if(r.pid!==process.pid||r.pipe!==pipe)return;
    const file=path.join(loc.control,'session-diagnostic-'+pipe.slice(8)+'-writer-cause.json');
    if(ordinaryLoss){
      const marker=parseDesktopEvidence(readDesktopEvidence(path.join(loc.runtime,'.ars-writer-loss.json'),8192));
      if(marker.schema!==1||marker.pid!==process.pid||marker.reason!=='writer-lease-lost'||marker.reconciliationRequired!==true)return;
      const report={schema:1,kind:'windows-desktop-writer-observation',origin,
        classification:classifyWriterFailure(error),recordedAt:new Date().toISOString(),
        startupGateHeld,shutdownRequested,backgroundMutationActive,manualBackupRunning,
        pendingMutation:pendingMutationRequests>0,heartbeatRetrying:writerHeartbeatRetrying,
        backgroundStage:stageScope.getStore()?.open?stageScope.getStore()?.name:null,
        startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false};
      const target=path.join(loc.control,'session-diagnostic-'+pipe.slice(8)+'-writer-observation.json');
      const data=Buffer.from(JSON.stringify(report)+'\n');
      const out=fs.openSync(target,'wx',0o600);
      try{if(fs.writeSync(out,data)!==data.length)throw Error('Incomplete writer observation.');fs.fsyncSync(out);}
      finally{fs.closeSync(out);}
      return;
    }
    // Preserve the previous idle digest only for an adjacent, same-session
    // transition. Never create a publication or restart record here.
    let beforeLoss;
    if(origin==='heartbeat'&&!startupGateHeld&&prior?.activity==='idle-observed'&&
       typeof prior.sequence==='number'&&r.phase==='busy'&&r.sequence===prior.sequence+1){
      const previous=JSON.stringify({...r,sequence:prior.sequence,phase:'idle'})+'\n';
      if(createHash('sha256').update(previous).digest('hex')===prior.checkpointDigest){
        const marker=readDesktopEvidence(path.join(loc.runtime,'.ars-writer-loss.json'),8192);
        const loss=parseDesktopEvidence(marker);
        if(loss.pid===process.pid&&loss.reason==='writer-lease-lost'&&loss.reconciliationRequired===true){
          beforeLoss={incidentDigest:marker.digest,idleDigest:prior.checkpointDigest,sequence:prior.sequence};
        }
      }
    }
    // Managed installations use this record instead of the ordinary observation.
    // Keep stage labels and flags separate from the evidence used for recovery.
    const stage=stageScope.getStore();
    const bytes=Buffer.from(JSON.stringify({schema:1,kind:'windows-writer-failure-diagnostic',pid:process.pid,pipe,checkpointDigest:checkpoint.digest,origin,classification:classifyWriterFailure(error),startupGateHeld,beforeLoss,
      backgroundMutationActive,manualBackupRunning,pendingMutation:pendingMutationRequests>0,
      heartbeatRetrying:writerHeartbeatRetrying,backgroundStage:stage?.open?stage.name:null,
      recordedAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false})+'\n');
    const fd=fs.openSync(file,'wx',0o600);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }catch{/* Original writer marker and checkpoint remain authoritative. */}
};
let managedLiveBinding:Awaited<ReturnType<typeof captureManagedDesktopSessionBinding>>|undefined;
const hasLiveDesktopBinding=()=>!managedDesktopCheckpoint||!!managedLiveBinding;
function liveSessionBinding(loc:ReturnType<typeof installedStartupLocations>,protectedIncident:boolean){
  if(!managedDesktopCheckpoint)return protectedIncident?observeProtectedDesktopSessionBinding(loc,process.cwd(),buildPackage.version):captureDesktopSessionBinding(loc,process.cwd(),buildPackage.version);
  assertOrdinaryStartupAllowed();
  if(!protectedIncident)assertNoWriterLoss(loc.runtime);
  return observeLiveManagedDesktopBinding(loc,process.cwd(),buildPackage.version,managedLiveBinding,protectedIncident);
}
const flagWriterLeaseLoss = (client:Client, error:unknown, origin:'transport'|'heartbeat'|'commit'|'startup') => {
  if(singleWriterLease!==client)return;
  // Multiple reports of the same durable idle incident must not invalidate
  // its checkpoint twice. A commit or initialization failure is distinct.
  if(isDuplicateIdleWriterLoss({origin,incident:continuityIncident,client,epoch:writerActivityEpoch,healthy:databaseWriteHealthy,interrupted:interruptedWriteRequiresReview,assertCurrent:assertContinuityIncidentLocal}))return;
  const firstLoss=databaseWriteHealthy&&!interruptedWriteRequiresReview;
  const observation=classifyWriterLossObservation(desktopCheckpoint,{
    eligible:idleWriterLossOrigin(origin)&&firstLoss&&!shutdownRequested&&!startupGateHeld&&pendingMutationRequests===0&&!backgroundMutationActive&&!manualBackupRunning
  });
  // The observation is not recovery authority. No await or admission before
  // invalidating the old writer and retaining the existing incident marker.
  databaseWriteHealthy=false;
  interruptedWriteRequiresReview=true;
  invalidateDesktopCheckpoint();
  try {
    recordWriterLoss(runtimePaths.root);
    if(firstLoss)retainManagedWriterFailure(error,origin,observation);
    if(firstLoss&&desktopCheckpoint&&hasLiveDesktopBinding()){
      retainWriterLossObservation(runtimePaths.root,process.pid,observation);
      if(observation.activity==='idle-observed'){
        const saved=readDesktopEvidence(path.join(runtimePaths.root,'.ars-writer-loss.json'),8192);
        const marker=parseDesktopEvidence(saved);
        if(marker.schema===1&&marker.pid===process.pid&&marker.reason==='writer-lease-lost'&&marker.reconciliationRequired===true){
          const incident:ContinuityIncident={digest:saved.digest,primary:client,observed:false,candidateObserved:false,epoch:writerActivityEpoch};
          continuityIncident=incident;
          incident.idleReviewRunning=true;
          // Automatically prepare a candidate only for this exact idle incident.
          // Observation remains the default; only the separate idle publication policy can permit protected adoption.
          void inspectIdleContinuityCandidate(incident).catch(error=>console.warn('Protected candidate observation unavailable; recovery hold retained.',error instanceof Error?error.message:'Unknown candidate failure.')).then(async()=>{
            // A full outage loses the independent witness. Its replacement
            // cannot be called continuous. Use separate non-authorizing
            // maintenance review before a separately fenced replacement.
            if(!incident.candidateObserved&&!incident.publication)await inspectFullOutageIdleCandidate(incident);
          }).catch(()=>console.warn('Protected outage observation unavailable; recovery hold retained.'))
            .finally(()=>{incident.idleReviewRunning=false;});
        }
      }
    }
  } catch (recordError) { console.error('Writer loss evidence could not be fully persisted. Do not restart before reconciliation.', recordError); }
  console.error('Dedicated writer ownership unavailable; reconciliation required.',error);
};
// Local incident eligibility is rechecked throughout the observation. The
// normal pool is not ended or replaced: wait only for its idle clients to
// expire. A surviving pool client, old writer or foreign session blocks review.
function assertContinuityIncidentLocal(incident:ContinuityIncident){
  if(continuityIncident!==incident||singleWriterLease!==incident.primary||writerActivityEpoch!==incident.epoch||shutdownRequested||startupGateHeld||pendingMutationRequests!==0||backgroundMutationActive||manualBackupRunning||databaseWriteHealthy||!interruptedWriteRequiresReview)return false;
  assertOrdinaryStartupAllowed();
  if(incident.publication){
    if(!liveIdleRecoveryEnabled()||incident.publication.incidentDigest!==incident.digest)return false;
    const proof=incident.publication.fullOutage?observeLiveFullOutagePublication(runtimePaths.root,incident.publication):observeIdlePublicationProtection(runtimePaths.root,incident.publication);
    return proof.incidentDigest===incident.digest&&proof.businessTrafficAllowed===false;
  }
  assertNoMaintenanceEvidence(runtimePaths.root,['.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json']);
  const saved=readDesktopEvidence(path.join(runtimePaths.root,'.ars-writer-loss.json'),8192);
  return saved.digest===incident.digest;
}
// Optional observation runs only in a settled registered session. It does
// not change readiness, hold an exclusive transaction fence, or delay
// foreground admission. A new activity invalidates the checkpoint proof.
async function captureCurrentIdleProjection(primary:Client){
  if(!hasLiveDesktopBinding()||idleProjectionRunning||performance.now()-lastIdleProjectionAttempt<5000||!desktopCheckpoint||singleWriterLease!==primary||!databaseWriteHealthy||interruptedWriteRequiresReview||shutdownRequested||startupGateHeld||writerHeartbeatRetrying||pendingMutationRequests!==0||backgroundMutationActive||manualBackupRunning||pool.waitingCount!==0||pool.totalCount!==pool.idleCount)return;
  const checkpoint=desktopCheckpoint.peekSettledCheckpoint();
  if(!checkpoint||checkpoint.checkpointDigest===lastIdleProjectionDigest)return;
  const session=desktopCheckpoint;
  const assertLocal=()=>desktopCheckpoint===session&&singleWriterLease===primary&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld&&!writerHeartbeatRetrying&&pendingMutationRequests===0&&!backgroundMutationActive&&!manualBackupRunning&&pool.waitingCount===0&&pool.totalCount===pool.idleCount&&session.peekSettledCheckpoint()?.checkpointDigest===checkpoint.checkpointDigest;
  idleProjectionRunning=true;lastIdleProjectionAttempt=performance.now();
  try{
    const loc=installedStartupLocations();
    const binding=liveSessionBinding(loc,false);
    const owner=await primary.query<{pid:number;started:string}>('SELECT pg_backend_pid() AS pid,backend_start::text AS started FROM pg_stat_activity WHERE pid=pg_backend_pid()');
    if(owner.rows.length!==1||!assertLocal())return;
    const receipt=await captureIdleProjection({control:loc.control,checkpoint,binding,client:new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true}),writerOwner:owner.rows[0],assertLocal,reconstruct:reconstructProtectedState,captureTables:captureIdleTableEvidence,captureCatalog:captureIdleCatalogEvidence});
    if(receipt&&assertLocal())lastIdleProjectionDigest=checkpoint.checkpointDigest;
  }catch{/* Optional diagnostic never changes operational readiness. */}
  finally{idleProjectionRunning=false;}
}
async function inspectFullOutageIdleCandidate(incident:ContinuityIncident){
  if(!assertContinuityIncidentLocal(incident)||await writerContinuity.assertContinuous())return;
  const loc=installedStartupLocations();
  const binding=liveSessionBinding(loc,true);
  const pipe=(process.env.ARS_DESKTOP_SHUTDOWN_PIPE||'').split('\\').pop()||'';
  const snapshot=()=>{
    const marker=readDesktopEvidence(path.join(loc.runtime,'.ars-writer-loss.json'),8192);
    const activity=readDesktopEvidence(path.join(loc.runtime,'writer-loss-observation-'+incident.digest+'.json'),98304);
    const instance=readDesktopEvidence(path.join(loc.control,'instance.json'),8192);
    const checkpoint=readDesktopEvidence(path.join(loc.control,checkpointName(pipe)));
    if(marker.digest!==incident.digest)throw Error('Outage incident changed.');
    return validateLiveIdleIncident({incident:parseDesktopEvidence(marker),observation:parseDesktopEvidence(activity),instance:parseDesktopEvidence(instance),invalidatedCheckpoint:parseDesktopEvidence(checkpoint),binding,pid:process.pid,pipe,incidentDigest:marker.digest,observationDigest:activity.digest,instanceDigest:instance.digest,checkpointDigest:checkpoint.digest});
  };
  const evidence=snapshot();
  const eligible=()=>{
    try{return assertContinuityIncidentLocal(incident)&&!incident.publication&&!incident.candidateObserved&&!hasRetainedDesktopCommitIntent(loc.control)&&pool.waitingCount===0&&pool.totalCount===pool.idleCount&&assertLiveIdleIncidentUnchanged(evidence,snapshot());}catch{return false;}
  };
  const baseline=readIdleProjectionBaseline({control:loc.control,checkpoint:{checkpointDigest:evidence.idleCheckpointDigest,sequence:evidence.sequence,pid:evidence.pid,pipe:evidence.pipe},binding});
  if(!eligible()||incident.outageReviewRunning)return;
  incident.outageReviewRunning=true;
  try{
    let lastFailure='';
    const result=await retryIdleOutageObservationWhileEligible({eligible,onFailure:error=>{
      // Only fixed, non-sensitive categories are logged; no SQL, paths or credentials.
      const message=error instanceof Error?error.message:'';
      const reason=/budget exhausted/.test(message)?'evidence-budget':/session exclusion|Other database clients/.test(message)?'unexpected-database-session':/registration|context changed/.test(message)?'local-context':/lock|lease|gate|owner/i.test(message)?'ownership':/timeout|connect|terminated/i.test(message)?'connection-or-timeout':'protected-review';
      if(reason!==lastFailure){lastFailure=reason;console.warn('Protected outage observation retry:',reason);}
    },observe:async()=>{
      if(!eligible()||pool.totalCount!==0||await writerContinuity.assertContinuous())return null;
      const assertLocal=()=>eligible()&&pool.totalCount===0;
      // This path is observation-only. Keep exact checkpoint/incident checks
      // at every query, and rehash the complete registered release at the
      // protected review boundaries rather than for every individual query.
      const assertRegistration=()=>assertLocal()&&JSON.stringify(liveSessionBinding(loc,true))===JSON.stringify(binding);
      return observeFullOutageIdleDatabase({client:new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true}),binding,evidence,assertLocal,assertRegistration,reconstruct:reconstructProtectedState,baseline});
    }});
    if(!result||!eligible()||pool.totalCount!==0||JSON.stringify(liveSessionBinding(loc,true))!==JSON.stringify(binding))return;
    const file=path.join(loc.runtime,'full-outage-observation-'+incident.digest+'-'+randomUUID()+'.json');
    const raw=Buffer.from(JSON.stringify({...result,recordedAt:new Date().toISOString()})+'\n');
    const fd=fs.openSync(file,'wx',0o600);
    try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    if(!readDesktopEvidence(file).raw.equals(raw)||!eligible())throw Error('Outage observation retention failed.');
    incident.outageObserved=true;
    if(allowLiveFullOutageWriterTransfer(loc.runtime)&&baseline&&result.preOutageProjectionMatched===true&&result.publicTableBaselineStatus==='matched'&&result.catalogBaselineStatus==='matched'&&result.structuralReview?.state==='structural-checks-matched'){
      await adoptFullOutageReplacement(incident,loc,binding,evidence,baseline,pipe,eligible);
    }
  }finally{incident.outageReviewRunning=false;}
}
// Full outage is deliberately distinct from a surviving original guardian.
// Revalidate the baseline under exclusive ownership before any publication.
async function adoptFullOutageReplacement(incident:ContinuityIncident,loc:ReturnType<typeof installedStartupLocations>,binding:ReturnType<typeof observeProtectedDesktopSessionBinding>,evidence:ReturnType<typeof validateLiveIdleIncident>,baseline:NonNullable<ReturnType<typeof readIdleProjectionBaseline>>,pipe:string,eligible:()=>boolean){
  if(!allowLiveFullOutageWriterTransfer(loc.runtime)||!desktopCheckpoint||!eligible()||pool.totalCount!==0)return;
  const checkpoint=desktopCheckpoint,previousLifecycle=writerContinuity,nextLifecycle=createWriterContinuityLifecycle();
  const replacement=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true});
  const guardian=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true});
  let failed=false,installed=false,expectedCheckpoint=evidence.checkpointDigest;
  let rearmed:ReturnType<typeof checkpoint.rearmAfterProtectedIdlePublication>|undefined;
  const registration=()=>JSON.stringify(liveSessionBinding(loc,true))===JSON.stringify(binding)&&readDesktopEvidence(path.join(loc.control,'instance.json'),8192).digest===evidence.instanceDigest;
  const local=(checkCheckpoint=true)=>!failed&&desktopCheckpoint===checkpoint&&pool.totalCount===0&&pool.waitingCount===0&&assertContinuityIncidentLocal(incident)&&!hasRetainedDesktopCommitIntent(loc.control)&&(!checkCheckpoint||readDesktopEvidence(path.join(loc.control,checkpointName(pipe))).digest===expectedCheckpoint);
  const lose=(error:unknown)=>{failed=true;if(singleWriterLease===replacement)flagWriterLeaseLoss(replacement,error,'transport');};
  replacement.on('error',lose);replacement.on('end',()=>lose(Error('Recovered writer ended.')));
  try{
    const outcome=await transferLiveFullOutageWriter({client:replacement,guardian,binding,evidence,baseline,reconstruct:reconstructProtectedState,
      // Before publication, eligible already checks the incident, checkpoint,
      // original observation and instance. Avoid duplicate file reads on every query.
      assertLocal:()=>incident.publication?local():!failed&&desktopCheckpoint===checkpoint&&pool.totalCount===0&&eligible(),
      assertAdopted:()=>{
        if(singleWriterLease!==replacement||shutdownRequested||startupGateHeld)return false;
        if(databaseWriteHealthy&&!interruptedWriteRequiresReview)return JSON.stringify(liveSessionBinding(loc,false))===JSON.stringify(binding);
        const later=continuityIncident;
        return !!later&&later!==incident&&later.primary===replacement&&assertContinuityIncidentLocal(later)&&registration();
      },
      exerciseReplacement:async({witness,handoff,signal,verify})=>{
        await verify();
        if(!registration()||!eligible())throw Error('Full outage registration changed.');
        const file=path.join(loc.runtime,'full-outage-handoff-'+incident.digest+'-'+randomUUID()+'.json');
        const raw=Buffer.from(JSON.stringify({...handoff,liveIdleEvidence:evidence,recordedAt:new Date().toISOString()})+'\n');
        const fd=fs.openSync(file,'wx',0o600);
        try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
        const retained=readDesktopEvidence(file,98304);
        if(!retained.raw.equals(raw))throw Error('Full outage handoff not retained.');
        const publicationBinding:IdlePublicationBinding={incidentDigest:incident.digest,activityDigest:evidence.observationDigest,handoffDigest:retained.digest,handoffName:path.basename(file),fullOutage:true};
        incident.publication=publicationBinding;
        const publication=await prepareLiveFullOutagePublication(loc.runtime,publicationBinding,{signal,assertProtected:async()=>{await verify();return local()&&registration();}});
        await verify();
        rearmed=checkpoint.rearmAfterProtectedIdlePublication({evidence,publication,assertProtected:()=>local(false)&&registration()&&observeLiveFullOutagePublication(loc.runtime,publicationBinding).state==='publication-hold-retained'});
        expectedCheckpoint=rearmed.checkpointDigest;
        if(!await nextLifecycle.start(async()=>witness,()=>local()&&registration()))throw Error('Recovered guardian adoption unavailable.');
        await verify();return local()&&registration();
      }
    },({client,state,signal})=>{
      if(client!==replacement||!rearmed||!incident.publication||!local()||!registration()||signal.aborted)return false;
      const finalized=finalizeLiveFullOutagePublication(loc.runtime,incident.publication,rearmed,{signal,assertProtected:()=>local()&&registration(),assertRearmedCheckpoint:record=>{
        const saved=readDesktopEvidence(path.join(loc.control,checkpointName(pipe))),data=parseDesktopEvidence(saved);
        return saved.digest===record.checkpointDigest&&data.phase==='busy'&&data.sequence===record.sequence&&data.pid===process.pid&&data.pipe===pipe&&data.activationAllowed===false;
      }});
      if(finalized.state!=='full-outage-publication-finalized'||failed||shutdownRequested||continuityIncident!==incident||writerActivityEpoch!==incident.epoch||!registration())throw Error('Full outage finalization changed.');
      assertOrdinaryStartupAllowed();
      singleWriterLease=replacement;db=state;databaseWriteHealthy=true;interruptedWriteRequiresReview=false;writerHeartbeatRetrying=false;
      const assertSettled=()=>singleWriterLease===replacement&&!failed&&!shutdownRequested&&registration();
      const settledRearm=rearmed;
      checkpoint.finishProtectedIdlePublication(settledRearm,assertSettled);
      const saved=readDesktopEvidence(path.join(loc.control,checkpointName(pipe))),record=parseDesktopEvidence(saved);
      retainLiveFullOutageSettlement(loc.runtime,finalized,settledRearm,{phase:record.phase,sequence:record.sequence,checkpointDigest:saved.digest},()=>assertSettled()&&readDesktopEvidence(path.join(loc.control,checkpointName(pipe))).digest===saved.digest);
      assertNoWriterLoss(loc.runtime);
      continuityIncident=null;writerContinuity=nextLifecycle;startWriterLeaseWatchdog(replacement);
      installed=true;
      return true;
    });
    if(!installed||outcome.writerOwnershipTransferred!==true)throw Error('Full outage writer transfer incomplete.');
    void previousLifecycle.close().catch(()=>{});
    console.log('Verified full outage replacement writer and state adopted; no operation replayed.');
  }catch(error){
    if(incident.publication||singleWriterLease===replacement)desktopCheckpointFailure(error);
    throw error;
  }finally{
    if(!installed)await nextLifecycle.close().catch(()=>{});
  }
}
async function inspectIdleContinuityCandidate(incident:ContinuityIncident){
  if(!assertContinuityIncidentLocal(incident))return;
  if(!await writerContinuity.assertContinuous())return;
  if(!assertContinuityIncidentLocal(incident))return;
  incident.observed=true;
  // pg-pool normally retires idle connections within ten seconds. Bound
  // this wait and do not forcibly terminate any session.
  const deadline=Date.now()+15000;
  while(pool.totalCount!==0){
    if(!assertContinuityIncidentLocal(incident)||pool.waitingCount!==0||pool.totalCount!==pool.idleCount||Date.now()>=deadline)return;
    await new Promise<void>(resolve=>setTimeout(resolve,250));
  }
  if(!assertContinuityIncidentLocal(incident))return;
  const loc=installedStartupLocations();
  const binding=liveSessionBinding(loc,true);
  const pipe=(process.env.ARS_DESKTOP_SHUTDOWN_PIPE||'').split('\\').pop()||'';
  const snapshot=()=>{
    const marker=readDesktopEvidence(path.join(loc.runtime,'.ars-writer-loss.json'),8192);
    const activity=readDesktopEvidence(path.join(loc.runtime,'writer-loss-observation-'+incident.digest+'.json'),98304);
    const instance=readDesktopEvidence(path.join(loc.control,'instance.json'),8192);
    const checkpoint=readDesktopEvidence(path.join(loc.control,checkpointName(pipe)));
    if(marker.digest!==incident.digest)throw Error('Live incident identity changed.');
    return validateLiveIdleIncident({incident:parseDesktopEvidence(marker),observation:parseDesktopEvidence(activity),instance:parseDesktopEvidence(instance),invalidatedCheckpoint:parseDesktopEvidence(checkpoint),binding,pid:process.pid,pipe,incidentDigest:marker.digest,observationDigest:activity.digest,instanceDigest:instance.digest,checkpointDigest:checkpoint.digest});
  };
  const evidence=snapshot();
  const verifyLocal=()=>pool.totalCount===0&&pool.waitingCount===0&&assertContinuityIncidentLocal(incident)&&assertLiveIdleIncidentUnchanged(evidence,snapshot());
  let retained:{file:string;digest:string}|undefined;
  const previousLifecycle=writerContinuity;
  const checkpoint=desktopCheckpoint;
  const allowTransfer=liveIdleRecoveryEnabled()&&!!checkpoint;
  let staged:{client:Client;state:DBState;observation:{backendPid:number;backendStarted:string;guardianPid:number;guardianStarted:string;incidentDigest:string}}|undefined;
  let stagedFailed=false,installed=false;
  const nextLifecycle=createWriterContinuityLifecycle();
  let nextGuardian:{pid:number;started:string}|undefined;
  const controller=new AbortController();
  const loseStaged=(client:Client,error:unknown)=>{
    stagedFailed=true;controller.abort();
    if(singleWriterLease===client)flagWriterLeaseLoss(client,error,'transport');
    else if(continuityIncident===incident&&incident.publication)desktopCheckpointFailure(error);
  };
  try{
    const result=await previousLifecycle.observeCandidate(scope=>{
      const options={
        ...scope,
        client:new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true}),
        expected:binding.database,incidentDigest:incident.digest,
        assertLocal:verifyLocal,
        reconstruct:reconstructProtectedState,
        observeHandoff:async (observation,verify)=>{
          await verify();
          if(observation.incidentDigest!==incident.digest||observation.writerRetained!==true||observation.transactionFenceReleased!==true||observation.businessTrafficAllowed!==false||!assertContinuityIncidentLocal(incident))throw Error('Continuity handoff observation unavailable.');
          const file=path.join(runtimePaths.root,'continuity-handoff-'+incident.digest+'-'+randomUUID()+'.json');
          const raw=Buffer.from(JSON.stringify({...observation,liveIdleEvidence:evidence,recordedAt:new Date().toISOString()})+'\n');
          const fd=fs.openSync(file,'wx',0o600);
          try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
          const saved=readDesktopEvidence(file);
          if(!saved.raw.equals(raw))throw Error('Continuity handoff record not retained.');
          await verify();
          if(readDesktopEvidence(file).digest!==saved.digest||!verifyLocal())throw Error('Continuity handoff record changed.');
          retained={file,digest:saved.digest};
          return true;
        }
      };
      if(!allowTransfer)return observeContinuityProtectedCandidate(options);
      return transferLiveContinuityWriter({...options,runtime:loc.runtime},({client,state,observation})=>{
        if(!verifyLocal()||!retained||observation.incidentDigest!==incident.digest||observation.businessTrafficAllowed!==false)return false;
        client.on('error',error=>loseStaged(client,error));
        client.on('end',()=>loseStaged(client,Error('Replacement writer session ended.')));
        staged={client,state,observation};
        return true;
      });
    });
    if(result?.state!=='continuity-candidate-observed'||result.incidentDigest!==incident.digest||result.handoffObserved!==true||result.writerRetainedDuringHandoff!==true||result.operationalReady!==false||result.businessTrafficAllowed!==false||!verifyLocal()||!retained||readDesktopEvidence(retained.file).digest!==retained.digest)return;
    incident.candidateObserved=true;
    if(!allowTransfer)return;
    // This path remains policy-locked until native crash/restart acceptance.
    // Never release ordinary incident review or restore/replay a transaction.
    if(!checkpoint||!staged||stagedFailed||result.writerOwnershipTransferred!==true||staged.observation.backendPid!==result.backendPid)throw Error('Replacement writer transfer unavailable.');
    const replacement=staged;
    const publicationBinding={incidentDigest:incident.digest,activityDigest:evidence.observationDigest,handoffDigest:retained.digest,handoffName:path.basename(retained.file)};
    incident.publication=publicationBinding;
    let expectedCheckpointDigest=evidence.checkpointDigest;
    const currentRegistration=()=>JSON.stringify(liveSessionBinding(loc,true))===JSON.stringify(binding)&&readDesktopEvidence(path.join(loc.control,'instance.json'),8192).digest===evidence.instanceDigest;
    const localProtected=(checkCheckpoint=true)=>!stagedFailed&&!controller.signal.aborted&&desktopCheckpoint===checkpoint&&pool.totalCount===0&&pool.waitingCount===0&&assertContinuityIncidentLocal(incident)&&currentRegistration()&&(!checkCheckpoint||readDesktopEvidence(path.join(loc.control,checkpointName(pipe))).digest===expectedCheckpointDigest);
    const verifyReplacement=async()=>{
      if(!localProtected()||!await previousLifecycle.assertContinuous())throw Error('Replacement publication protection unavailable.');
      const client=replacement.client;
      await verifyDesktopSessionDatabase(client,binding);
      await client.query('SELECT pg_catalog.pg_stat_clear_snapshot()');
      const check=await client.query<{pid:number;started:string;owned:boolean;visible:boolean;quiet:boolean}>(
        "SELECT pg_backend_pid() AS pid, backend_start::text AS started, EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()) AS owned, (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible, NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid() AND NOT ((pid=$3::integer AND backend_start=$4::timestamptz AND state='idle') OR (pid=$5::integer AND backend_start=$6::timestamptz AND state='idle'))) AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) AS quiet FROM pg_stat_activity WHERE pid=pg_backend_pid()",
        [SINGLE_WRITER_LOCK_CLASS,SINGLE_WRITER_LOCK_ID,replacement.observation.guardianPid,replacement.observation.guardianStarted,nextGuardian?.pid??0,nextGuardian?.started??'1970-01-01T00:00:00Z']);
      const row=check.rows[0];
      if(check.rows.length!==1||row?.pid!==replacement.observation.backendPid||row.started!==replacement.observation.backendStarted||row.owned!==true||row.visible!==true||row.quiet!==true||!await previousLifecycle.assertContinuous()||!localProtected())throw Error('Replacement writer or exclusive publication context changed.');
      return true;
    };
    const publication=await prepareLiveIdleOperationalPublication(loc.runtime,publicationBinding,{signal:controller.signal,assertProtected:verifyReplacement});
    await verifyReplacement();
    const rearmed=checkpoint.rearmAfterProtectedIdlePublication({evidence,publication,assertProtected:()=>localProtected(false)&&observeIdlePublicationProtection(loc.runtime,publicationBinding).state==='publication-hold-retained'});
    expectedCheckpointDigest=rearmed.checkpointDigest;
    // Establish a fresh independent witness bound to the replacement writer
    // before releasing the old witness. This permits later idle incidents to
    // be treated independently without losing the shared maintenance gate.
    const nextEligible=()=>singleWriterLease===replacement.client&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld;
    const newWitness=await nextLifecycle.start(async()=>{
      const guardian=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true});
      const witness=await establishWriterContinuity({writer:replacement.client,guardian,expected:binding.database,assertLocal:()=>{
        if(nextEligible())return JSON.stringify(liveSessionBinding(loc,false))===JSON.stringify(binding);
        if(continuityIncident===incident)return localProtected();
        const later=continuityIncident;
        return !!later&&later.primary===replacement.client&&assertContinuityIncidentLocal(later)&&JSON.stringify(liveSessionBinding(loc,true))===JSON.stringify(binding);
      }});
      nextGuardian=witness.owner;
      return witness;
    },()=>localProtected());
    if(!newWitness||!await nextLifecycle.assertContinuous())throw Error('Replacement continuity witness unavailable.');
    await verifyReplacement();
    if(!await nextLifecycle.assertContinuous()||!localProtected())throw Error('Replacement release protection unavailable.');
    // The following boundary is synchronous. No request or background job
    // can be admitted between verified hold removal and application adoption.
    const finalized=finalizeLiveIdleOperationalPublication(loc.runtime,publicationBinding,rearmed,{signal:controller.signal,assertProtected:localProtected,assertRearmedCheckpoint:record=>{
      const saved=readDesktopEvidence(path.join(loc.control,checkpointName(pipe))),data=parseDesktopEvidence(saved);
      return saved.digest===record.checkpointDigest&&data.phase==='busy'&&data.sequence===record.sequence&&data.pid===process.pid&&data.pipe===pipe&&data.activationAllowed===false;
    }});
    if(finalized.state!=='idle-publication-finalized'||finalized.incidentDigest!==incident.digest||stagedFailed||shutdownRequested||continuityIncident!==incident||writerActivityEpoch!==incident.epoch||!currentRegistration())throw Error('Finalized idle publication changed.');
    assertOrdinaryStartupAllowed();
    // The unsettled publication archive still blocks any competing startup.
    // Keep admissions synchronous until the settled checkpoint is retained.
    singleWriterLease=replacement.client;
    db=replacement.state;
    databaseWriteHealthy=true;interruptedWriteRequiresReview=false;writerHeartbeatRetrying=false;
    const assertSettled=()=>singleWriterLease===replacement.client&&!stagedFailed&&!shutdownRequested&&currentRegistration();
    checkpoint.finishProtectedIdlePublication(rearmed,assertSettled);
    const settledSaved=readDesktopEvidence(path.join(loc.control,checkpointName(pipe))),settledRecord=parseDesktopEvidence(settledSaved);
    retainLiveIdlePublicationSettlement(loc.runtime,finalized,rearmed,{phase:settledRecord.phase,sequence:settledRecord.sequence,checkpointDigest:settledSaved.digest},()=>assertSettled()&&readDesktopEvidence(path.join(loc.control,checkpointName(pipe))).digest===settledSaved.digest);
    assertNoWriterLoss(loc.runtime);
    continuityIncident=null;
    writerContinuity=nextLifecycle;
    startWriterLeaseWatchdog(replacement.client);
    installed=true;
    void previousLifecycle.close().catch(error=>console.warn('Previous continuity witness cleanup unavailable.',error));
    console.log('Verified idle replacement writer and state adopted; no previous operation replayed.');
  }catch(error){
    if(allowTransfer&&staged)desktopCheckpointFailure(error);
    throw error;
  }finally{
    if(!installed){
      await nextLifecycle.close().catch(()=>{});
      if(staged)await staged.client.end().catch(()=>{});
    }
  }
}
// A clock gap on the registered desktop is not evidence of writer loss. Pause
// new work and re-prove the same session; never reacquire a lost writer here.
const registeredDesktopNeedsWriterCheck=()=>!!desktopCheckpoint&&!!singleWriterLease&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld&&desktopWriterCheckDue(lastWriterVerificationAt);
// A delayed heartbeat is never permission to retry a business operation.
// Pin the recheck to the original session and activity, including any task
// receipt. A successful lock read alone cannot release this pause.
let writerRecheckPending:{
  client:Client;session:NonNullable<typeof desktopCheckpoint>;epoch:bigint;
  cycle:typeof backgroundCompletion;needsCycle:boolean;digest?:string;
  lastCheck:number;
}|undefined;
const verifyWriterRead=(client:Client,pause=false):Promise<boolean>=>{
  if(singleWriterLease!==client||!databaseWriteHealthy||interruptedWriteRequiresReview||shutdownRequested)return Promise.resolve(false);
  if(pause)writerHeartbeatRetrying=true;
  return singleFlightWriterRead(client,async()=>{
    let keepPaused=false;
    let deferRead:undefined|(()=>boolean);
    let delayError:unknown;
    try{
      const session=desktopCheckpoint,epoch=writerActivityEpoch;
      const backgroundOnly=()=>!!session&&session===desktopCheckpoint&&singleWriterLease===client&&
        databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld&&
        pendingMutationRequests===0&&!manualBackupRunning&&writerActivityEpoch===epoch;
      // Freeze new admissions and wait for the specific in-flight task.
      // Neither the task's completion nor a stale reply proves ownership.
      const cycle=backgroundCompletion;
      const beganWithTask=backgroundMutationActive;
      const mayDelay=!!session&&!startupGateHeld&&
        (beganWithTask||pendingMutationRequests>0||manualBackupRunning);
      const evidence=(pending:NonNullable<typeof writerRecheckPending>)=>{
        if(pending.client!==client||singleWriterLease!==client||!databaseWriteHealthy||interruptedWriteRequiresReview||
           shutdownRequested||startupGateHeld||pending.session!==desktopCheckpoint||
           pending.cycle!==backgroundCompletion||pending.epoch!==writerActivityEpoch)
          throw Error('Wake session changed');
        const proof=pending.session.wakeEvidence();
        if(proof.state==='unverified')throw Error('Wake background unverified');
        if(pending.needsCycle&&!backgroundMutationActive&&
           (pending.cycle?.epoch!==pending.epoch||settledBackgroundEpoch!==pending.epoch))
          throw Error('Wake background unverified');
        if(proof.state==='active'||pendingMutationRequests!==0||manualBackupRunning||backgroundMutationActive){
          if(pending.digest)throw Error('Wake activity changed');
          return undefined;
        }
        if(proof.state!=='settled'||typeof proof.digest!=='string'||!/^[a-f0-9]{64}$/.test(proof.digest)||
           (pending.digest&&pending.digest!==proof.digest))throw Error('Wake background unverified');
        pending.digest=proof.digest;
        return proof.digest;
      };
      const pause=()=>{keepPaused=true;writerHeartbeatRetrying=true;return false;};
      let readStarted=0;
      let observedIdle:string|undefined;
      const defer=()=>{
        if(!session||shutdownRequested||startupGateHeld)return false;
        // After the fast retries, a local query deadline still says nothing
        // about ownership. Continue on the watchdog, one bounded read per
        // tick. Only the original settled evidence can enter from idle.
        if(!writerRecheckPending&&!mayDelay&&
           (!observedIdle||session.peekSettledCheckpoint()?.checkpointDigest!==observedIdle))return false;
        const now=Date.now();
        const pending=writerRecheckPending??{client,session,cycle,epoch,needsCycle:beganWithTask,
          lastCheck:readStarted,digest:mayDelay?undefined:observedIdle};
        if(!Number.isFinite(now)||now<pending.lastCheck||now<readStarted)return false;
        evidence(pending);
        pending.lastCheck=now;
        writerRecheckPending=pending;
        pause();
        return true;
      };
      deferRead=defer;
      const settledDigest=()=>{
        if(!session||!backgroundOnly()||backgroundMutationActive||cycle!==backgroundCompletion||
           cycle?.epoch!==epoch||settledBackgroundEpoch!==epoch)return undefined;
        const r=session.observeBeforeWriterLoss();
        return r.activity==='idle-observed'&&typeof r.checkpointDigest==='string'&&
          /^[a-f0-9]{64}$/.test(r.checkpointDigest)?r.checkpointDigest:undefined;
      };
      const settleBackground=async(beforeFirstProbe=false)=>{
        writerHeartbeatRetrying=true;
        const result=await waitForBackgroundCompletion(cycle,epoch);
        if(beforeFirstProbe&&shutdownRequested)return;
        if(result==='expired'){
          // Nothing has failed yet if no probe has run. Keep the original
          // session paused and monitor ownership until this exact job ends.
          if(beforeFirstProbe&&cycle&&cycle===backgroundCompletion&&backgroundOnly()&&backgroundMutationActive){
            cycle.deferWake();
            return;
          }
          const expired=Error('Wake background deadline');
          if(backgroundMutationActive)delayError=expired;
          throw expired;
        }
        if(result!=='finished'||!settledDigest())throw Error('Wake background unverified');
      };
      let preWakeDigest:string|undefined;
      if(!writerRecheckPending&&(cycle?.waitingForWake||
         (backgroundMutationActive&&backgroundOnly()&&cycle?.epoch===epoch&&registeredDesktopNeedsWriterCheck()))){
        writerHeartbeatRetrying=true;
        if(!cycle.waitingForWake)await settleBackground(true);
        if(shutdownRequested)return false;
        if(!backgroundOnly()||cycle!==backgroundCompletion||cycle.epoch!==epoch)throw Error('Wake background unverified');
        if(!backgroundMutationActive){
          preWakeDigest=settledDigest();
          if(!preWakeDigest)throw Error('Wake background unverified');
        }
      }
      const beganDuringBackground=!!session&&backgroundMutationActive&&backgroundOnly()&&cycle?.epoch===epoch;
      let reads=0,stalePositive=false,firstReadAt=0,ownershipDenied=false;
      let suspendedTimeout:unknown;
      const probe=async()=>{
        const started=Date.now();
        if(++reads===1)firstReadAt=started;
        readStarted=started;
        delayError=undefined;
        const result=await client.query<{owned:boolean}>("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()) AS owned",[SINGLE_WRITER_LOCK_CLASS,SINGLE_WRITER_LOCK_ID]).catch((error:unknown)=>{
          if(error instanceof Error&&error.message==='Query read timeout'&&!('code' in error))delayError=error;
          throw error;
        });
        const affirmative=result.rows.length===1&&result.rows[0]?.owned===true;
        const finished=Date.now();
        ownershipDenied=result.rows.length===1&&result.rows[0]?.owned===false;
        stalePositive=affirmative&&finished>started&&desktopWriterCheckDue(started,finished);
        return affirmative;
      };
      if(writerRecheckPending){
        const pending=writerRecheckPending;
        const before=evidence(pending);
        const start=Date.now();
        if(start<pending.lastCheck)throw Error('Wake clock reversed');
        if(!await probe())throw Error('Writer lock absent');
        const end=Date.now();
        if(desktopWriterCheckDue(start,end)){
          if(end>start&&defer())return false;
          throw Error('Wake stale reply');
        }
        const after=evidence(pending);
        pending.lastCheck=end;
        // A job that finished during this probe needs another read bracketed
        // by the same settled checkpoint on the next watchdog tick.
        if(!before||!after)return pause();
        if(before!==after||writerRecheckPending!==pending)throw Error('Wake session changed');
        writerRecheckPending=undefined;
        cycle?.verifiedAfterWake();
        lastWriterVerificationAt=end;
        return true;
      }
      if(cycle?.waitingForWake&&backgroundMutationActive){
        // A fresh affirmative reply proves ownership only. Never publish
        // readiness or refresh the admission timestamp in this branch.
        const start=Date.now();
        if(!await probe())throw Error('Writer lock absent');
        if(desktopWriterCheckDue(start,Date.now())){
          if(stalePositive&&defer())return false;
          throw Error('Wake stale reply');
        }
        if(!backgroundOnly()||cycle!==backgroundCompletion)throw Error('Wake background unverified');
        keepPaused=true;
        return false;
      }
      // Only an already-running read may finish during ordinary close.
      // Keep admission shut and require its exact original idle evidence.
      const heartbeatOptions={
        eligible:()=>singleWriterLease===client&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&(!shutdownRequested||!!observedIdle)&&pendingMutationRequests===0&&!backgroundMutationActive&&!manualBackupRunning&&!startupGateHeld,
        activityEpoch:()=>writerActivityEpoch,
        onRetry:()=>{writerHeartbeatRetrying=true;console.warn('Writer heartbeat delayed; verifying the same session. New requests temporarily paused.');}
      };
      let owned=desktopCheckpoint
        ? await confirmRegisteredIdleWriterHeartbeat(probe,{...heartbeatOptions,lastVerifiedAt:lastWriterVerificationAt,allowSlowWake:()=>!shutdownRequested,
          closingIdle:()=>shutdownRequested&&!!observedIdle,
          idleCheckpoint:()=>{
            if(shutdownRequested)return observedIdle&&desktopCheckpoint?.matchesClosingIdle(observedIdle)?observedIdle:undefined;
            const observed=desktopCheckpoint?.observeBeforeWriterLoss();
            const digest=observed?.activity==='idle-observed'?observed.checkpointDigest:undefined;
            observedIdle??=digest;
            return digest;
          }
        }).catch((error:unknown)=>{
          // The overdue timer can run before or after the stage finishes.
          // If already finished, require a receipt for this exact cycle.
          // Elapsed time alone cannot establish ownership or settlement.
          const elapsed=Date.now()-firstReadAt;
          if(!beganDuringBackground||(!backgroundMutationActive&&settledBackgroundEpoch!==epoch)||!backgroundOnly()||
             reads!==1||firstReadAt<=0||!Number.isFinite(elapsed)||elapsed<=8000||
             !(error instanceof Error)||error.message!=='Query read timeout'||'code' in error)throw error;
          suspendedTimeout=error;
          return false;
        })
        : await confirmIdleWriterHeartbeat(probe,heartbeatOptions);
      // Require a durable idle checkpoint on both sides of one new read.
      // Never repeat a commit, denial, transport failure or business request.
      if(!owned&&beganDuringBackground&&reads===1&&(stalePositive||suspendedTimeout)&&backgroundOnly()){
        await settleBackground();
        const digest=settledDigest();
        if(!digest)throw Error('Wake background unverified');
        const freshStart=Date.now();
        owned=await probe()&&settledDigest()===digest&&!desktopWriterCheckDue(freshStart,Date.now());
      }
      if(preWakeDigest&&settledDigest()!==preWakeDigest)throw Error('Wake background unverified');
      if(!owned&&suspendedTimeout&&reads===1)throw suspendedTimeout;
      if(!owned&&stalePositive&&reads===1&&defer())return false;
      if(!owned){flagWriterLeaseLoss(client,Error(ownershipDenied?'Writer lock absent':stalePositive?'Wake stale reply':'Writer heartbeat ownership not verified.'),'heartbeat');return false;}
      if(singleWriterLease!==client||!databaseWriteHealthy||interruptedWriteRequiresReview||shutdownRequested)return false;
      if(preWakeDigest)cycle?.verifiedAfterWake();
      lastWriterVerificationAt=Date.now();
      return true;
    }catch(error){
      // Only a timeout from this very probe, or expiry while the same
      // scheduler task is running. Never suppress a commit or transport fault.
      if(delayError!==undefined&&error===delayError&&deferRead){
        try{if(deferRead())return false;}catch(proofError){error=proofError;}
      }
      flagWriterLeaseLoss(client,error,'heartbeat');return false;
    }
    finally{if(singleWriterLease===client&&!keepPaused&&!writerRecheckPending)writerHeartbeatRetrying=false;}
  });
};
const stopWriterLeaseWatchdog=()=>{
  writerRecheckPending=undefined;
  continuityStartupRetry?.stop();continuityStartupRetry=undefined;
  if(writerLeaseWatchdog!==null){clearInterval(writerLeaseWatchdog);writerLeaseWatchdog=null;}
  lastWriterVerificationAt=0;
};
const startWriterLeaseWatchdog=(client:Client)=>{
  stopWriterLeaseWatchdog();
  lastWriterVerificationAt=Date.now();
  writerLeaseWatchdog=setInterval(()=>{
    if(singleWriterLease!==client||interruptedWriteRequiresReview||shutdownRequested)return;
    // A delayed wake check owns its retries. Do not stack periodic completion
    // handlers (or subsequent background work) on the same pending read.
    if(singleFlightWriterRead.pending(client)){
      if(registeredDesktopNeedsWriterCheck())writerHeartbeatRetrying=true;
      return;
    }
    void verifyWriterRead(client,registeredDesktopNeedsWriterCheck()).then(owned=>{
      if(owned&&singleWriterLease===client&&!shutdownRequested&&!interruptedWriteRequiresReview){
        try{desktopCheckpoint?.refreshSettledAfterWriterVerification();}
        catch(error){desktopCheckpointFailure(error);return;}
        void continuityStartupRetry?.tick();
        void captureCurrentIdleProjection(client);
      }
    });
  },2000);
  writerLeaseWatchdog.unref();
};
let nativeCoordinator: Awaited<ReturnType<typeof receiveNativeStartupHandoff>> | null = null;

const acquireSingleWriterLease = async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis:5000, query_timeout:5000, keepAlive:true });
  let connectionLost = false;
  client.on('error', (error) => {
    connectionLost = true;
    flagWriterLeaseLoss(client,error,'transport');
  });
  client.on('end',()=>{connectionLost=true;flagWriterLeaseLoss(client,Error('Dedicated writer session ended.'),'transport');});
  try {
    await client.connect();
    await verifyBusinessDatabase(client,businessDatabaseName(runtimePaths.root,runtimePaths.external,process.env.DATABASE_URL!));
    if(nativeHandoffRequested()){
      nativeCoordinator=await receiveNativeStartupHandoff(client,buildPackage.version);
      // The test child may not continue if its private coordinator disappears.
      process.once('disconnect',()=>process.exit(1));
      // IPC alone cannot prove the coordinator still holds its database gate.
      // This hard-stop watchdog is restricted to the disposable CI child.
      const owner=nativeCoordinator;
      let checking=false;
      const watchdog=setInterval(async()=>{
        if(checking)return;
        checking=true;
        const deadline=setTimeout(()=>process.exit(1),5000);
        try{await assertNativeCoordinatorGate(client,owner);}
        catch{process.exit(1);}
        finally{clearTimeout(deadline);checking=false;}
      },250);
      watchdog.unref();
    }else{
      const gate = await client.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1::integer, $2::integer) AS acquired',
        [SINGLE_WRITER_LOCK_CLASS, DATABASE_HANDOFF_GATE_ID]
      );
      if (gate.rows[0]?.acquired !== true) throw new Error('Database maintenance handoff is active. Startup blocked.');
      startupGateHeld = true;
    }
    // Inspect durable local evidence while holding the startup transition gate.
    if(installedHandoffRequested())assertInstalledStartupStillBound();else assertOrdinaryStartupAllowed();
    if(process.platform==='win32'&&!nativeHandoffRequested()){
      const control=installedStartupLocations().control;
      if(fs.existsSync(control)&&hasRetainedDesktopCommitIntent(control))throw Error('Retained database commit intent requires protected review.');
    }
    if(!nativeHandoffRequested()&&['win32','linux'].includes(process.platform)){
      recoveryColdStart=captureRecoveryColdStart(installedStartupLocations(),{project:process.cwd(),runtime:runtimePaths.root,version:buildPackage.version,serverPath:process.argv[1],pid:process.pid,restartPreparationDigest:process.env.ARS_INTERRUPTED_READINESS_PREPARATION});
      if(recoveryColdStart&&(!IS_PRODUCTION||process.env.ARS_LISTEN_HOST!=='127.0.0.1'||PORT!==3000))throw Error('Recovery requires the installed local production listener.');
    }
    if(incidentHandoffRequested())assertIncidentStartupStillBound();else if(recoveryColdStart)recoveryColdStart.assertCurrent();else assertNoWriterLoss(runtimePaths.root);
    if(!nativeHandoffRequested()){
      await assertOperationalStartup(client,{project:process.cwd(),runtime:runtimePaths.root,version:buildPackage.version,serverPath:process.argv[1],coldAuthorizationDigest:recoveryColdStart?.record.authorizationDigest});
    }
    const result = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1::integer, $2::integer) AS acquired',
      [SINGLE_WRITER_LOCK_CLASS, SINGLE_WRITER_LOCK_ID]
    );
    if (!result.rows[0]?.acquired) {
      throw new Error('Another Hardware POS server already owns this database. Stop the duplicate instance before starting.');
    }
    singleWriterLease = client;
    // A replacement writer cannot start while an admitted fenced transaction survives.
    const fence = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1::integer, $2::integer) AS acquired',
      [SINGLE_WRITER_LOCK_CLASS, DATABASE_TRANSACTION_FENCE_ID]
    );
    if (fence.rows[0]?.acquired !== true) throw new Error('Outstanding fenced database transaction. Startup blocked.');
    // Protected CI startup independently verifies both child-owned leases
    // before releasing the exclusive fence for initialization transactions.
    await confirmNativeWriterTransfer(client,nativeCoordinator);
    if(recoveryColdStart)await verifyRecoveryColdStartDatabase(client,recoveryColdStart,()=>!connectionLost&&singleWriterLease===client&&databaseWriteHealthy&&!interruptedWriteRequiresReview);
    const fenceRelease = await client.query<{ released: boolean }>(
      'SELECT pg_advisory_unlock($1::integer, $2::integer) AS released',
      [SINGLE_WRITER_LOCK_CLASS, DATABASE_TRANSACTION_FENCE_ID]
    );
    if (fenceRelease.rows[0]?.released !== true) throw new Error('Transaction fence release not verified.');
    await assertNativeChildWriter(client,nativeCoordinator,false);
    // Keep the transition gate until schema initialization and hydration finish.
    if (connectionLost) throw new Error('Writer lease connection lost during startup.');
    // Ordinary startup uses strict per-transaction checks and transport events.
    // Do not queue a periodic probe on the same writer during initialization.
    if(nativeCoordinator)startWriterLeaseWatchdog(client);
  } catch (error) {
    stopWriterLeaseWatchdog();
    singleWriterLease = null;
    startupGateHeld = false;
    await client.end();
    throw error;
  }
};

// Release only the startup gate after verifying the same writer session still
// owns it. The application writer lease remains held for the entire runtime.
const finishStartupTransition = async () => {
  const client=singleWriterLease;
  if(client&&nativeCoordinator){
    await assertNativeCoordinatorGate(client,nativeCoordinator);
    await assertWriterBeforeCommit();
    if(installedHandoffRequested())assertInstalledStartupStillBound();else assertOrdinaryStartupAllowed();
    if(incidentHandoffRequested())assertIncidentStartupStillBound();else if(recoveryColdStart)recoveryColdStart.assertCurrent();else assertNoWriterLoss(runtimePaths.root);
    return;
  }
  if(!client||!startupGateHeld||!databaseWriteHealthy||interruptedWriteRequiresReview)throw Error('Startup transition protection unavailable.');
  const ownership=await client.query<{owned:boolean}>(
    "SELECT count(DISTINCT objid)=2 AS owned FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid IN (1,2) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()",
    [SINGLE_WRITER_LOCK_CLASS]
  );
  if(ownership.rows[0]?.owned!==true||singleWriterLease!==client||!databaseWriteHealthy||interruptedWriteRequiresReview)throw Error('Startup transition ownership not verified.');
  if(installedHandoffRequested())assertInstalledStartupStillBound();else assertOrdinaryStartupAllowed();
  if(incidentHandoffRequested())assertIncidentStartupStillBound();else if(recoveryColdStart)recoveryColdStart.assertCurrent();else assertNoWriterLoss(runtimePaths.root);
  const selectedReleaseVerified=await assertOperationalStartup(client,{project:process.cwd(),runtime:runtimePaths.root,version:buildPackage.version,serverPath:process.argv[1],coldAuthorizationDigest:recoveryColdStart?.record.authorizationDigest});
  if(recoveryColdStart)recoveryColdStart.recordInitialized(process.pid);
  const released=await client.query<{released:boolean}>('SELECT pg_advisory_unlock($1::integer,$2::integer) AS released',[SINGLE_WRITER_LOCK_CLASS,DATABASE_HANDOFF_GATE_ID]);
  if(released.rows[0]?.released!==true||singleWriterLease!==client||!databaseWriteHealthy||interruptedWriteRequiresReview)throw Error('Startup transition release not verified.');
  startupGateHeld=false;
  verifiedOperationalRelease=selectedReleaseVerified===true;
};

const releaseSingleWriterLease = async () => {
  stopWriterLeaseWatchdog();
  if (!singleWriterLease) return;
  const client = singleWriterLease;
  singleWriterLease = null;
  startupGateHeld = false;
  try {
    const result = await client.query<{ released: boolean }>('SELECT pg_advisory_unlock($1::integer, $2::integer) AS released', [
      SINGLE_WRITER_LOCK_CLASS, SINGLE_WRITER_LOCK_ID,
    ]);
    if (result.rows[0]?.released !== true) throw new Error('Database writer lease release not verified.');
  } finally {
    // Close the independent session even if explicit unlock failed.
    await client.end();
  }
};
// Best-effort pre-commit fence. This does not make a remote session failure atomic with COMMIT.
const assertWriterBeforeCommit = async () => {
  const lease = singleWriterLease;
  if (!lease || !databaseWriteHealthy || interruptedWriteRequiresReview) throw new Error('Database writer lease unavailable; transaction must roll back.');
  const ownershipProbe={
    text: "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()) AS owned",
    values:[SINGLE_WRITER_LOCK_CLASS, SINGLE_WRITER_LOCK_ID],
    query_timeout:writerCommitReadDeadlineMs(managedDesktopCheckpoint&&startupGateHeld)
  };
  // The scheduler can be suspended inside this SELECT while the wake
  // watchdog waits for its stage. Never await the watchdog from that stage.
  const scope=stageScope.getStore(), session=desktopCheckpoint, epoch=writerActivityEpoch;
  const sameStage=()=>!!scope?.open&&!!session&&session===desktopCheckpoint&&
    backgroundMutationActive&&backgroundCompletion===scope.cycle&&scope.cycle.epoch===epoch&&
    writerActivityEpoch===epoch&&stageScope.getStore()===scope&&singleWriterLease===lease&&
    databaseWriteHealthy&&!interruptedWriteRequiresReview&&!startupGateHeld&&!shutdownRequested&&
    !manualBackupRunning&&pendingMutationRequests===0;
  const readOwnership=()=>lease.query<{ owned: boolean }>(ownershipProbe).catch(error=>{flagWriterLeaseLoss(lease,error,'commit');throw error;});
  const request=requestScope.getStore();
  const sameRequest=()=>!scope&&!!request?.open&&requestScope.getStore()===request&&
    !!session&&session===desktopCheckpoint&&singleWriterLease===lease&&writerActivityEpoch===epoch&&
    !backgroundMutationActive&&!manualBackupRunning&&pendingMutationRequests===1&&
    databaseWriteHealthy&&!interruptedWriteRequiresReview&&!startupGateHeld&&!shutdownRequested;
  const current=()=>scope?sameStage():sameRequest()&&session?.wakeEvidence().state==='active';
  const guardedRead=async()=>{
    const start=Date.now(), alreadyStale=registeredDesktopNeedsWriterCheck();
    try{
      const first=await lease.query<{owned:boolean}>(ownershipProbe);
      // Denial or a malformed answer must reach the normal rejection path.
      if(first.rows.length!==1||first.rows[0]?.owned!==true)return first;
      if(!desktopWriterCheckDue(start,Date.now()))return first;
    }catch(error){
      if(!(error instanceof Error)||error.message!=='Query read timeout'||'code' in error)throw error;
      const at=Date.now();
      if(!alreadyStale&&!desktopWriterCheckDue(start,at)){
        // A local deadline can expire before the eight-second wake threshold.
        // Repeat only this ownership SELECT, once, on the original lease.
        // A foreground request must be the sole admitted mutation on a
        // managed desktop. Keep admission paused through durable settlement.
        const owner=scope??request;
        if(!owner||owner.wakeRead||at-start<ownershipProbe.query_timeout||
           (!scope&&!managedDesktopCheckpoint)||!session||writerHeartbeatRetrying||
           writerRecheckPending||!(scope?sameStage():sameRequest())||
           session.wakeEvidence?.().state!=='active')throw error;
        owner.wakeRead=true;
        const pending={client:lease,session,cycle:backgroundCompletion,epoch,needsCycle:!!scope,lastCheck:at};
        writerRecheckPending=pending;
        writerHeartbeatRetrying=true;
        const fresh=await lease.query<{owned:boolean}>({...ownershipProbe,values:[...ownershipProbe.values]});
        if(!(scope?sameStage():sameRequest())||backgroundCompletion!==pending.cycle||
           !writerHeartbeatRetrying||writerRecheckPending!==pending||
           desktopWriterCheckDue(at,Date.now())||session.wakeEvidence().state!=='active')
          throw Error('Desktop ownership unverified');
        return fresh;
      }
    }
    const wake=Date.now();
    const owner=scope??request;
    if(!owner||owner.wakeRead||wake<start||!current()||!registeredDesktopNeedsWriterCheck())
      throw Error('Wake ownership unverified');
    owner.wakeRead=true;
    // Only the read-only lock query is repeated. No transaction is replayed.
    if(scope)void verifyWriterRead(lease,true);
    else{
      // The current request cannot wait for its own response. Keep the
      // gate closed until a later watchdog read brackets settled evidence.
      const prior=writerRecheckPending;
      if(!session||(prior&&(prior.client!==lease||prior.session!==session||prior.epoch!==epoch||
         prior.cycle!==backgroundCompletion||prior.needsCycle||prior.digest||prior.lastCheck>wake)))
        throw Error('Wake request changed');
      writerHeartbeatRetrying=true;
      writerRecheckPending??={client:lease,session,cycle:backgroundCompletion,epoch,needsCycle:false,lastCheck:wake};
    }
    if(!writerHeartbeatRetrying||!current())throw Error('Wake ownership unverified');
    const fresh=await lease.query<{owned:boolean}>({...ownershipProbe,values:[...ownershipProbe.values]});
    if(!current()||!writerHeartbeatRetrying||desktopWriterCheckDue(wake,Date.now()))
      throw Error('Wake background unverified');
    return fresh;
  };
  const result = sameStage()||sameRequest()
    ? await guardedRead().catch(error=>{flagWriterLeaseLoss(lease,error,'commit');throw error;})
    : await readOwnership();
  if (result.rows.length !== 1 || result.rows[0]?.owned !== true || singleWriterLease !== lease || !databaseWriteHealthy || interruptedWriteRequiresReview) {
    databaseWriteHealthy = false;
    interruptedWriteRequiresReview = true;
    // A failed commit boundary must never leave a durable idle checkpoint.
    // Do not classify this path as an idle connection loss or grant replay.
    invalidateDesktopCheckpoint();
    try { recordWriterLoss(runtimePaths.root); retainManagedWriterFailure(Error('Writer ownership denied'),'commit'); } catch (error) { console.error('Writer loss evidence persistence failed.', error); }
    throw new Error('Database writer ownership not verified; transaction must roll back.');
  }
};
// Shared transaction lock survives loss of the separate writer session until rollback or commit.
const acquireTransactionFence = async (client: PoolClient) => {
  const result = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_xact_lock_shared($1::integer, $2::integer) AS acquired',
    [SINGLE_WRITER_LOCK_CLASS, DATABASE_TRANSACTION_FENCE_ID]
  );
  if (result.rows[0]?.acquired !== true) throw new Error('Database transaction fence unavailable.');
  await assertWriterBeforeCommit();
};
installTransactionFence(pool, assertWriterBeforeCommit, acquireTransactionFence, verifyTransactionFenceOwnership,beginDesktopActivity,
  async query=>desktopCommitEvidence?.prepare(query),desktopReadScopeActive);
const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_LOCK_WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map<string, { failedCount: number; lockUntil: number }>();
const INVOICE_COPY_TYPES: InvoiceCopyType[] = [
  'Original Copy',
  'Duplicate Copy',
  'Office Copy',
  'Accounts Copy',
  'Delivery Copy',
  'Store Copy',
  'Reprinted Invoice',
];

// New databases start without login accounts. The first owner is created via secure setup.
const seedUsers = (): UserAccount[] => [];

const normalizeInvoiceCopyType = (value?: string): InvoiceCopyType | undefined => {
  const normalized = String(value || '').trim();
  if (!normalized) {
    return undefined;
  }
  return INVOICE_COPY_TYPES.includes(normalized as InvoiceCopyType)
    ? (normalized as InvoiceCopyType)
    : undefined;
};

const normalizePaymentStatus = (value?: string) => {
  const normalized = String(value || '').trim().toUpperCase();
  const allowed = ['PAID', 'PARTIALLY PAID', 'UNPAID', 'CREDIT SALE', 'CANCELLED'];
  return allowed.includes(normalized) ? normalized : undefined;
};

type InvoicePdfMeta = {
  emailCopy?: boolean;
  copyType: InvoiceCopyType;
  printSequence: number;
  watermarkText: string;
  secondaryWatermarkText?: string;
  printedBy?: string;
  printedAt?: string;
};

type InvoicePrintAuditRow = InvoicePrintLog & {
  transactionStatus: string;
  paymentMethod: string;
  transactionDate: string | null;
  customerName: string;
  totalAmount: number;
};

const resolvePrintableLogoBuffer = (logoUrl?: string): Buffer | null => {
  const normalized = String(logoUrl || '').trim();
  if (!normalized) {
    return null;
  }

  const embedded=normalized.match(/^data:image\/(?:png|jpe?g);base64,([a-z0-9+/=]+)$/i);
  if(embedded && normalized.length<2000000)return Buffer.from(embedded[1],'base64');
  if(!/^\/uploads\/shops\/[a-zA-Z0-9_.-]+$/.test(normalized))return null;
  try {
    const file=path.join(SHOP_UPLOADS_DIR,path.basename(normalized));
    const info=fs.lstatSync(file);
    if(info.isFile()&&!info.isSymbolicLink()&&info.size<=5*1024*1024&&path.dirname(fs.realpathSync(file))===fs.realpathSync(SHOP_UPLOADS_DIR))return fs.readFileSync(file);
  }catch{/* A missing legacy file must not stop invoice printing. */}
  return null;
};

const buildInvoicePdfBuffer = async (
  tx: SalesTransaction,
  activeShopName: string,
  meta: InvoicePdfMeta,
  logoUrl?: string,
  invoiceCompanyMeta?: {
    companyLegalName?: string;
    companyTagline?: string;
    businessRegistrationNo?: string;
    vatRegistrationNo?: string;
    tinNo?: string;
    supportPhone?: string;
    supportEmail?: string;
    websiteUrl?: string;
    socialLinks?: string;
  },
  contact?: { address?: string; phone?: string; email?: string; taxRate?: number },
  useA4Sheet = false,
): Promise<Buffer> => {
  const invoice = {...tx, items: tx.items.map(item => {
    if(item.variantSku) return item;
    const product = db.products.find(p => p.id === item.productId && p.shopId === tx.shopId);
    const sku = item.variantId ? product?.variants?.find(v=>v.id===item.variantId)?.sku : product?.sku;
    return {...item, variantSku:sku || undefined};
  })};
  const logo=resolvePrintableLogoBuffer(logoUrl);
  // Explicit single-sheet previews and Epson jobs override the standard ARS form.
  if(useA4Sheet)return renderArsInvoicePdf(invoice, activeShopName, meta, logo, invoiceCompanyMeta, contact, 'A4');
  return renderArsInvoicePdf(invoice, activeShopName, meta, logo, invoiceCompanyMeta, contact, 'ARS-240x270');
};

const buildInvoicePrintAuditRows = (
  state: DBState,
  activeShopId: string,
  options: {
    fromDateRaw?: string;
    toDateRaw?: string;
    invoiceNumberRaw?: string;
    printedByRaw?: string;
    statusRaw?: string;
    copyTypeRaw?: string;
  }
) => {
  const fromDateRaw = String(options.fromDateRaw || '').trim();
  const toDateRaw = String(options.toDateRaw || '').trim();
  const invoiceNumberRaw = String(options.invoiceNumberRaw || '').trim().toLowerCase();
  const printedByRaw = String(options.printedByRaw || '').trim().toLowerCase();
  const statusRaw = String(options.statusRaw || '').trim();
  const copyTypeRaw = String(options.copyTypeRaw || '').trim();

  const fromDate = fromDateRaw ? new Date(fromDateRaw) : null;
  const toDate = toDateRaw ? new Date(toDateRaw) : null;
  if (fromDate && Number.isNaN(fromDate.getTime())) {
    throw new Error('Invalid fromDate');
  }
  if (toDate && Number.isNaN(toDate.getTime())) {
    throw new Error('Invalid toDate');
  }

  const copyType = normalizeInvoiceCopyType(copyTypeRaw);

  const rows: InvoicePrintAuditRow[] = state.invoicePrintLogs
    .filter((log) => log.shopId === activeShopId)
    .map((log) => {
      const tx = state.transactions.find((item) => item.id === log.transactionId);
      return {
        ...log,
        transactionStatus: tx?.status || 'Completed',
        paymentMethod: tx?.paymentMethod || '-',
        transactionDate: tx?.date || null,
        customerName: tx?.customerName || '-',
        totalAmount: Number(tx?.total || 0),
      };
    })
    .filter((row) => {
      if (!inReportPeriod(row.printedAt, fromDate ? reportDay(fromDate) : '', toDate ? reportDay(toDate) : '')) return false;
      if (copyType && row.copyType !== copyType) {
        return false;
      }
      if (invoiceNumberRaw && !row.invoiceNumber.toLowerCase().includes(invoiceNumberRaw)) {
        return false;
      }
      if (printedByRaw && !row.printedBy.toLowerCase().includes(printedByRaw)) {
        return false;
      }
      if (statusRaw && row.transactionStatus !== statusRaw) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.printedAt === b.printedAt) {
        return b.printSequence - a.printSequence;
      }
      return new Date(b.printedAt).getTime() - new Date(a.printedAt).getTime();
    });

  const uniquePrintedBy = Array.from(new Set(rows.map((row) => row.printedBy))).sort((a, b) => a.localeCompare(b));

  return {
    rows,
    uniquePrintedBy,
    normalizedFilters: {
      fromDate: fromDateRaw || undefined,
      toDate: toDateRaw || undefined,
      invoiceNumber: invoiceNumberRaw || undefined,
      printedBy: printedByRaw || undefined,
      status: statusRaw || undefined,
      copyType: copyType || undefined,
    },
  };
};

const escapeCsvCell = (value: unknown): string => {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
};

pool.on('error', (error) => {
  // pg-pool reports errors from idle clients here, and removes those
  // clients. Do not reset the writer or infer an interrupted transaction.
  // A registered desktop must pause new business admission until the same
  // dedicated writer has been independently checked.
  const writer=singleWriterLease;
  if(desktopCheckpoint&&writer&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld){
    void verifyWriterRead(writer,true);
  }
});

const parseAllowedShops = (value?: string): string[] | undefined => {
  if (!value) {
    return undefined;
  }
  const shops = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return shops.length > 0 ? Array.from(new Set(shops)) : undefined;
};

const parseFixedShopAssignments = (value?: string): Record<string, string> => {
  if (!value) {
    return {};
  }

  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((acc, entry) => {
      const separatorIndex = entry.indexOf('=');
      if (separatorIndex <= 0) {
        return acc;
      }

      const email = entry.slice(0, separatorIndex).trim().toLowerCase();
      const shopId = entry.slice(separatorIndex + 1).trim();
      if (email && shopId) {
        acc[email] = shopId;
      }
      return acc;
    }, {});
};

const FIXED_SHOP_BY_EMAIL = parseFixedShopAssignments(process.env.USER_FIXED_SHOPS);

const getUserFixedShop = (email: string): string | undefined => {
  return FIXED_SHOP_BY_EMAIL[email.trim().toLowerCase()];
};

const ROLE_ALLOWED_SHOPS: Partial<Record<Role, string[]>> = {
  'Super Admin': parseAllowedShops(process.env.SUPER_ADMIN_ALLOWED_SHOPS),
  'Store Manager': parseAllowedShops(process.env.MANAGER_ALLOWED_SHOPS),
  'Cashier': parseAllowedShops(process.env.CASHIER_ALLOWED_SHOPS),
  'Inventory Staff': parseAllowedShops(process.env.INVENTORY_ALLOWED_SHOPS),
};

const getUserAllowedShops = (user: AuthUser): string[] | undefined => {
  const byRole = ROLE_ALLOWED_SHOPS[user.role];
  return Array.isArray(byRole) && byRole.length > 0 ? byRole : undefined;
};

const getUserRecordId = (email: string) => `usr-${email.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

// Users are administered through PostgreSQL. No environment-derived demo users.
type AuthRecord = AuthUser & { passwordHash: string; allowedShopIds?: string[]; fixedShopId?: string };

const resolveUserShopAccess = (user: AuthRecord, requestedShopIdRaw?: string) => {
  const requestedShopId = String(requestedShopIdRaw || '').trim();
  const availableShopIds = (db?.settings?.shopProfiles || []).map((shop) => shop.id);
  const fixedShopId = user.fixedShopId;

  if (fixedShopId && !availableShopIds.includes(fixedShopId)) {
    return { error: 'Assigned fixed shop is not available in system settings', status: 400 as const };
  }

  const configuredShopIds=getUserAllowedShops(user);
  const roleAllowedShopIds = configuredShopIds?.filter((id) => availableShopIds.includes(id));
  if(configuredShopIds?.length&&!roleAllowedShopIds?.length){
    return {error:'Assigned shops are unavailable. Contact your administrator.',status:403 as const};
  }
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

const toAuthRecordFromUser = (user: UserAccount): AuthRecord => ({
  email: user.email,
  name: user.name,
  role: user.role,
  passwordHash: user.passwordHash,
  allowedShopIds: getUserAllowedShops(user),
  fixedShopId: getUserFixedShop(user.email),
});

// Bind JWTs to the current persisted account credentials and role.
const getAuthRevision = (user: UserAccount) => createHash('sha256')
  .update(JSON.stringify([user.id, user.email.toLowerCase(), user.role, user.passwordHash]))
  .digest('hex');

const createAuthToken = async (user: { email: string; name: string; role: Role; scopedShopId?: string; allowedShopIds?: string[]; fixedShopId?: string }) => {
  const currentAccount = db.users.find((account) => account.email.toLowerCase() === user.email.toLowerCase());
  if (!currentAccount) throw new Error('Cannot create session for an unknown account.');
  const sessionId = randomUUID();
  await pool.query(
    "INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '8 hours')",
    [sessionId, currentAccount.id]
  );
  return jwt.sign(
    {
      jti: sessionId,
      authRevision: getAuthRevision(currentAccount),
      email: user.email,
      name: user.name,
      role: user.role,
      scopedShopId: user.scopedShopId,
      allowedShopIds: user.allowedShopIds,
      fixedShopId: user.fixedShopId,
    },
    JWT_SECRET,
    { expiresIn: '8h' }
  );
};

const loginLimiter = rateLimit({
  windowMs: LOGIN_LOCK_WINDOW_MS,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again later.' },
});

const normalizeLoginKey = (email: string, ip: string) => `${email.trim().toLowerCase()}::${ip}`;

const getRequestIp = (req: express.Request) => {
  // Express applies its configured trust-proxy policy to req.ip.
  // Never trust caller-supplied X-Forwarded-For directly for login throttling.
  return req.ip || req.socket.remoteAddress || 'unknown';
};

const productImageStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, PRODUCT_UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = getUploadImageExtension(file, '.jpg');
    cb(null, `prod-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const productImageUpload = multer({
  storage: productImageStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_UPLOAD_IMAGE_TYPES.has(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error('Only PNG, JPG, WEBP, and GIF image files are allowed'));
  },
});

const shopLogoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, SHOP_UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = getUploadImageExtension(file, '.png');
    cb(null, `shop-logo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const shopLogoUpload = multer({
  storage: shopLogoStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_UPLOAD_IMAGE_TYPES.has(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error('Only PNG, JPG, WEBP, and GIF image files are allowed'));
  },
});

// Initialize Gemini Client
let ai: GoogleGenAI | null = null;
if (process.env.GEMINI_API_KEY) {
  try {
    ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    console.log('Gemini AI Client successfully initialized.');
  } catch (err) {
    console.error('Error initializing Gemini AI SDK client:', err);
  }
} else {
  console.warn('Note: GEMINI_API_KEY environment variable is not defined. AI prediction pages will run in advisory sandbox mode.');
}

// QR Code utility functions
const generateQRCode = async (text: string): Promise<string> => {
  try {
    return await QRCode.toDataURL(text, {
      errorCorrectionLevel: 'H',
      type: 'image/png',
      quality: 0.95,
      margin: 1,
      width: 300,
    });
  } catch (err) {
    console.error('Error generating QR code:', err);
    return '';
  }
};

const generateInvoiceQR = async (invoiceNumber: string, total: number, shopName: string): Promise<string> => {
  const qrText = `INV:${invoiceNumber}|AMOUNT:${total}|SHOP:${shopName}`;
  return generateQRCode(qrText);
};

// Initial Seed Data Functions
const getInitialDbState = () => {
  const initialProducts: Product[] = [
    // Construction Materials
    {
      id: 'prod-1',
      name: 'Supercrete Portland Cement (50kg)',
      sku: 'CON-CEM-001',
      barcode: '8901002230012',
      internalCode: 'YMV',
      brand: 'Supercrete',
      category: 'Construction Materials',
      costPrice: 6.5,
      sellingPrice: 9.5,
      quantity: 120,
      reorderLevel: 50,
      warranty: 'No Warranty',
      description: 'Premium general-purpose Portland cement suitable for all concrete masonry.',
      location: 'Aisle 12, Level 1',
    },
    {
      id: 'prod-2',
      name: 'Red Clay Solid Bricks (Pallet of 500)',
      sku: 'CON-BRK-002',
      barcode: '8901002230029',
      internalCode: 'TSK',
      brand: 'ClayWorks',
      category: 'Construction Materials',
      costPrice: 90.0,
      sellingPrice: 145.0,
      quantity: 25,
      reorderLevel: 8,
      warranty: 'No Warranty',
      description: 'High durability outdoor fired structural clay bricks.',
      location: 'Yard Sector B',
    },
    // Plumbing
    {
      id: 'prod-3',
      name: 'PVC Schedule 40 Pipe 2in x 10ft',
      sku: 'PLU-PVC-001',
      barcode: '8901002230111',
      brand: 'Flowtech',
      category: 'Plumbing',
      costPrice: 3.2,
      sellingPrice: 7.9,
      quantity: 85,
      reorderLevel: 30,
      warranty: '5 Years Manufacturer',
      description: 'Rigid PVC pipe for pressurized water systems and drainage.',
      location: 'Aisle 4, Rack A',
    },
    {
      id: 'prod-4',
      name: 'Brass Quarter-Turn Ball Valve 1/2in',
      sku: 'PLU-VAL-002',
      barcode: '8901002230128',
      brand: 'Flowtech',
      category: 'Plumbing',
      costPrice: 4.8,
      sellingPrice: 11.2,
      quantity: 14, // Low stock on purpose
      reorderLevel: 25,
      warranty: '2 Years Manufacturer',
      description: 'Durable full-port brass shut-off valve with handle.',
      location: 'Aisle 5, Drawer 12',
    },
    // Electrical
    {
      id: 'prod-5',
      name: 'Copper Wire 12/2 WG (100ft NM-B)',
      sku: 'ELE-WIR-001',
      barcode: '8901002230210',
      brand: 'Lumina',
      category: 'Electrical',
      costPrice: 38.0,
      sellingPrice: 65.0,
      quantity: 40,
      reorderLevel: 15,
      warranty: '10 Years Limited',
      description: 'Non-metallic sheathed cable for indoor electrical circuits.',
      location: 'Aisle 9, Rack C',
    },
    {
      id: 'prod-6',
      name: '10W LED Cool White Light Bulb (4-Pack)',
      sku: 'ELE-LED-002',
      barcode: '8901002230227',
      brand: 'Lumina',
      category: 'Electrical',
      costPrice: 5.0,
      sellingPrice: 12.9,
      quantity: 130,
      reorderLevel: 40,
      warranty: '3 Years Warranty',
      description: 'Energy-saving, long-life cool white medium-base LED bulbs.',
      location: 'Aisle 6, Level 2',
    },
    {
      id: 'prod-7',
      name: 'Double Socket Wall Power Outlet 15A',
      sku: 'ELE-SOK-003',
      barcode: '8901002230234',
      brand: 'Lumina',
      category: 'Electrical',
      costPrice: 2.1,
      sellingPrice: 4.9,
      quantity: 18, // Low stock on purpose
      reorderLevel: 30,
      warranty: '1 Year Warranty',
      description: 'Standard residential standard tamper-resistant white power outlets.',
      location: 'Aisle 7, Bin 3',
    },
    // Tools
    {
      id: 'prod-8',
      name: 'Professional Clapping Claw Hammer 16oz',
      sku: 'TOL-HAM-001',
      barcode: '8901002230319',
      brand: 'Titan',
      category: 'Tools',
      costPrice: 8.5,
      sellingPrice: 19.9,
      quantity: 35,
      reorderLevel: 10,
      warranty: 'Lifetime Guarantee',
      description: 'One-piece forged steel heavy-duty carpentry master claw hammer.',
      location: 'Aisle 1, Rack B',
    },
    {
      id: 'prod-9',
      name: '20V Wireless Brushless Drill Set',
      sku: 'TOL-DRI-002',
      barcode: '8901002230326',
      brand: 'Titan',
      category: 'Tools',
      costPrice: 42.0,
      sellingPrice: 99.0,
      quantity: 5, // Low stock on purpose
      reorderLevel: 12,
      warranty: '3 Years Manufacturer',
      description: 'High-torque cordless smart drill with 2 Lion batteries and charger.',
      location: 'Aisle 2, Locked Display',
    },
    // Paints
    {
      id: 'prod-10',
      name: 'Ultimate Exterior White Weather Shield (5 Gallon)',
      sku: 'PNT-EXT-001',
      barcode: '8901002230418',
      brand: 'Apex Paint',
      category: 'Paints',
      costPrice: 55.0,
      sellingPrice: 110.0,
      quantity: 16,
      reorderLevel: 15,
      warranty: '15 Years Protection',
      description: 'All-weather, anti-mold protection exterior dynamic latex paint.',
      location: 'Oil Cabin Section F',
    },
    {
      id: 'prod-11',
      name: 'Premium Polyester Paint Brush 3in',
      sku: 'PNT-BRS-002',
      barcode: '8901002230425',
      brand: 'Apex Paint',
      category: 'Paints',
      costPrice: 1.8,
      sellingPrice: 4.5,
      quantity: 90,
      reorderLevel: 25,
      warranty: 'No Warranty',
      description: 'High-pick up filaments, stainless steel ferrule brush for all paint types.',
      location: 'Aisle 3, Bin B',
    },
    // Safety Equipment
    {
      id: 'prod-12',
      name: 'Heavy Duty Pro Safety Steel Helmet',
      sku: 'SAF-HLM-001',
      barcode: '8901002230517',
      brand: 'Optima Safety',
      category: 'Safety Equipment',
      costPrice: 9.5,
      sellingPrice: 22.0,
      quantity: 48,
      reorderLevel: 15,
      warranty: '1 Year Warranty',
      description: 'High impact ABS industrial grade hardhat helmet with chin protective strap.',
      location: 'Aisle 10, Level 1',
    },
    {
      id: 'prod-13',
      name: 'Nitril Coating Grip Gloves (Size L)',
      sku: 'SAF-GLV-002',
      barcode: '8901002230524',
      brand: 'Optima Safety',
      category: 'Safety Equipment',
      costPrice: 1.2,
      sellingPrice: 3.5,
      quantity: 110,
      reorderLevel: 30,
      warranty: 'No Warranty',
      description: 'Excellent tear and abrasion resistance construction grade gloves.',
      location: 'Aisle 10, Drawer 4',
    }
  ];

  const initialSuppliers: Supplier[] = [
    {
      id: 'sup-1',
      name: 'Demo Supplier 1',
      companyName: 'Demo Supplier Company 1',
      phone: '',
      email: 'demo-suppliers-1@example.invalid',
      address: 'Sample address',
      taxNumber: 'DEMO-TAX-1'
    },
    {
      id: 'sup-2',
      name: 'Demo Supplier 2',
      companyName: 'Demo Supplier Company 2',
      phone: '',
      email: 'demo-suppliers-2@example.invalid',
      address: 'Sample address',
      taxNumber: 'DEMO-TAX-2'
    },
    {
      id: 'sup-3',
      name: 'Demo Supplier 3',
      companyName: 'Demo Supplier Company 3',
      phone: '',
      email: 'demo-suppliers-3@example.invalid',
      address: 'Sample address',
      taxNumber: 'DEMO-TAX-3'
    },
    {
      id: 'sup-4',
      name: 'Demo Supplier 4',
      companyName: 'Demo Supplier Company 4',
      phone: '',
      email: 'demo-suppliers-4@example.invalid',
      address: 'Sample address',
      taxNumber: 'DEMO-TAX-4'
    }
  ];

  const initialCustomers: Customer[] = [
    {
      id: 'cust-1',
      name: 'Demo Customer 1',
      phone: '',
      email: 'demo-customers-1@example.invalid',
      address: 'Sample address',
      loyaltyBalance: 120,
      purchaseCount: 14
    },
    {
      id: 'cust-2',
      name: 'Demo Customer 2',
      phone: '',
      email: 'demo-customers-2@example.invalid',
      address: 'Sample address',
      loyaltyBalance: 45,
      purchaseCount: 6
    },
    {
      id: 'cust-3',
      name: 'Demo Customer 3',
      phone: '',
      email: 'demo-customers-3@example.invalid',
      address: 'Sample address',
      loyaltyBalance: 310,
      purchaseCount: 32
    },
    {
      id: 'cust-walkin',
      name: 'Walk-in Customer',
      phone: '',
      email: '',
      address: '',
      loyaltyBalance: 0,
      purchaseCount: 0
    }
  ];

  const initialEmployees: Employee[] = [
    {
      id: 'emp-1',
      name: 'Demo Employee 1',
      role: 'Super Admin',
      phone: '',
      email: 'demo-employees-1@example.invalid',
      salary: 5800,
      attendanceStatus: 'Present',
      performanceScore: 98
    },
    {
      id: 'emp-2',
      name: 'Demo Employee 2',
      role: 'Store Manager',
      phone: '',
      email: 'demo-employees-2@example.invalid',
      salary: 4200,
      attendanceStatus: 'Present',
      performanceScore: 92
    },
    {
      id: 'emp-3',
      name: 'Demo Employee 3',
      role: 'Cashier',
      phone: '',
      email: 'demo-employees-3@example.invalid',
      salary: 3100,
      attendanceStatus: 'Present',
      performanceScore: 89
    },
    {
      id: 'emp-4',
      name: 'Demo Employee 4',
      role: 'Inventory Staff',
      phone: '',
      email: 'demo-employees-4@example.invalid',
      salary: 3100,
      attendanceStatus: 'On Leave',
      performanceScore: 84
    }
  ];

  // Past 14 days of realistic sales history spanning different items
  const initialTransactions: SalesTransaction[] = [
    {
      id: 'tx-1',
      invoiceNumber: 'INV-2026-0001',
      date: '2026-05-18T10:15:00Z',
      customerName: 'Demo Historical Customer 1',
      customerId: 'cust-3',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-1', productName: 'Supercrete Portland Cement (50kg)', quantity: 40, sellingPrice: 9.5, discount: 5 },
        { productId: 'prod-3', productName: 'PVC Schedule 40 Pipe 2in x 10ft', quantity: 20, sellingPrice: 7.9, discount: 0 }
      ],
      subtotal: 538.0,
      tax: 43.04,
      discountAmount: 19.0,
      total: 562.04,
      paymentMethod: 'Bank Transfer'
    },
    {
      id: 'tx-2',
      invoiceNumber: 'INV-2026-0002',
      date: '2026-05-19T14:32:00Z',
      customerName: 'Demo Customer 2',
      customerId: 'cust-2',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-8', productName: 'Professional Clapping Claw Hammer 16oz', quantity: 1, sellingPrice: 19.9, discount: 0 },
        { productId: 'prod-11', productName: 'Premium Polyester Paint Brush 3in', quantity: 2, sellingPrice: 4.5, discount: 0 },
        { productId: 'prod-6', productName: '10W LED Cool White Light Bulb (4-Pack)', quantity: 1, sellingPrice: 12.9, discount: 10 }
      ],
      subtotal: 41.8,
      tax: 3.34,
      discountAmount: 1.29,
      total: 43.85,
      paymentMethod: 'Cash'
    },
    {
      id: 'tx-3',
      invoiceNumber: 'INV-2026-0003',
      date: '2026-05-21T09:12:00Z',
      customerName: 'Demo Customer 1',
      customerId: 'cust-1',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-10', productName: 'Ultimate Exterior White Weather Shield (5 Gallon)', quantity: 4, sellingPrice: 110.0, discount: 8 },
        { productId: 'prod-11', productName: 'Premium Polyester Paint Brush 3in', quantity: 10, sellingPrice: 4.5, discount: 5 }
      ],
      subtotal: 485.0,
      tax: 38.8,
      discountAmount: 37.45,
      total: 486.35,
      paymentMethod: 'Credit Card'
    },
    {
      id: 'tx-4',
      invoiceNumber: 'INV-2026-0004',
      date: '2026-05-23T11:45:00Z',
      customerName: 'Walk-in Customer',
      customerId: 'cust-walkin',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-6', productName: '10W LED Cool White Light Bulb (4-Pack)', quantity: 3, sellingPrice: 12.9, discount: 0 },
        { productId: 'prod-7', productName: 'Double Socket Wall Power Outlet 15A', quantity: 6, sellingPrice: 4.9, discount: 0 }
      ],
      subtotal: 68.1,
      tax: 5.45,
      discountAmount: 0,
      total: 73.55,
      paymentMethod: 'Mobile Wallet'
    },
    {
      id: 'tx-5',
      invoiceNumber: 'INV-2026-0005',
      date: '2026-05-25T16:20:00Z',
      customerName: 'Demo Historical Customer 1',
      customerId: 'cust-3',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-1', productName: 'Supercrete Portland Cement (50kg)', quantity: 30, sellingPrice: 9.5, discount: 5 },
        { productId: 'prod-12', productName: 'Heavy Duty Pro Safety Steel Helmet', quantity: 5, sellingPrice: 22.0, discount: 0 },
        { productId: 'prod-13', productName: 'Nitril Coating Grip Gloves (Size L)', quantity: 12, sellingPrice: 3.5, discount: 10 }
      ],
      subtotal: 437.0,
      tax: 34.96,
      discountAmount: 18.45,
      total: 453.51,
      paymentMethod: 'QR Code'
    },
    {
      id: 'tx-6',
      invoiceNumber: 'INV-2026-0006',
      date: '2026-05-27T10:05:00Z',
      customerName: 'Demo Customer 1',
      customerId: 'cust-1',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-5', productName: 'Copper Wire 12/2 WG (100ft NM-B)', quantity: 5, sellingPrice: 65.0, discount: 0 },
        { productId: 'prod-7', productName: 'Double Socket Wall Power Outlet 15A', quantity: 15, sellingPrice: 4.9, discount: 0 }
      ],
      subtotal: 398.5,
      tax: 31.88,
      discountAmount: 0,
      total: 430.38,
      paymentMethod: 'Credit Card'
    },
    {
      id: 'tx-7',
      invoiceNumber: 'INV-2026-0007',
      date: '2026-05-29T13:40:00Z',
      customerName: 'Walk-in Customer',
      customerId: 'cust-walkin',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-8', productName: 'Professional Clapping Claw Hammer 16oz', quantity: 2, sellingPrice: 19.9, discount: 0 },
        { productId: 'prod-3', productName: 'PVC Schedule 40 Pipe 2in x 10ft', quantity: 10, sellingPrice: 7.9, discount: 0 }
      ],
      subtotal: 118.8,
      tax: 9.50,
      discountAmount: 0,
      total: 128.30,
      paymentMethod: 'Cash'
    },
    {
      id: 'tx-8',
      invoiceNumber: 'INV-2026-0008',
      date: '2026-05-30T15:55:00Z',
      customerName: 'Demo Historical Customer 1',
      customerId: 'cust-3',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-9', productName: '20V Wireless Brushless Drill Set', quantity: 2, sellingPrice: 99.0, discount: 5 },
        { productId: 'prod-12', productName: 'Heavy Duty Pro Safety Steel Helmet', quantity: 6, sellingPrice: 22.0, discount: 0 }
      ],
      subtotal: 330.0,
      tax: 26.40,
      discountAmount: 9.9,
      total: 346.50,
      paymentMethod: 'QR Code'
    },
    {
      id: 'tx-9',
      invoiceNumber: 'INV-2026-0009',
      date: '2026-05-31T07:44:00Z',
      customerName: 'Demo Customer 2',
      customerId: 'cust-2',
      cashierName: 'Demo Employee 3',
      items: [
        { productId: 'prod-3', productName: 'PVC Schedule 40 Pipe 2in x 10ft', quantity: 3, sellingPrice: 7.9, discount: 0 },
        { productId: 'prod-4', productName: 'Brass Quarter-Turn Ball Valve 1/2in', quantity: 2, sellingPrice: 11.2, discount: 0 }
      ],
      subtotal: 46.1,
      tax: 3.69,
      discountAmount: 0,
      total: 49.79,
      paymentMethod: 'Cash'
    }
  ];

  const initialPurchaseOrders: PurchaseOrder[] = [
    {
      id: 'po-1',
      poNumber: 'PO-2026-0001',
      date: '2026-05-15T08:00:00Z',
      supplierId: 'sup-4',
      supplierName: 'Demo Supplier 4',
      items: [
        { productId: 'prod-1', productName: 'Supercrete Portland Cement (50kg)', quantity: 150, costPrice: 6.5 }
      ],
      total: 975.0,
      status: 'Received'
    },
    {
      id: 'po-2',
      poNumber: 'PO-2026-0002',
      date: '2026-05-24T09:30:00Z',
      supplierId: 'sup-1',
      supplierName: 'Demo Supplier 1',
      items: [
        { productId: 'prod-8', productName: 'Professional Clapping Claw Hammer 16oz', quantity: 25, costPrice: 8.5 },
        { productId: 'prod-9', productName: '20V Wireless Brushless Drill Set', quantity: 10, costPrice: 42.0 }
      ],
      total: 632.5,
      status: 'Ordered'
    }
  ];

  const initialStockLogs: StockLog[] = [
    {
      id: 'log-1',
      date: '2026-05-15T14:30:00Z',
      productId: 'prod-1',
      productName: 'Supercrete Portland Cement (50kg)',
      type: 'Stock In',
      quantity: 150,
      reason: 'Purchase order receipt PO-0001',
      user: 'Demo Employee 4'
    },
    {
      id: 'log-2',
      date: '2026-05-18T10:15:00Z',
      productId: 'prod-1',
      productName: 'Supercrete Portland Cement (50kg)',
      type: 'Stock Out',
      quantity: 40,
      reason: 'Point of sale billing, Invoice INV-0001',
      user: 'Demo Employee 3'
    },
    {
      id: 'log-3',
      date: '2026-05-28T09:00:00Z',
      productId: 'prod-4',
      productName: 'Brass Quarter-Turn Ball Valve 1/2in',
      type: 'Stock Adjust',
      quantity: -2,
      reason: 'Bi-weekly stock discrepancy adjustment',
      user: 'Demo Employee 2'
    }
  ];

  const initialActivityLogs: ActivityLog[] = [
    {
      id: 'act-1',
      date: '2026-05-31T06:00:00Z',
      user: 'Demo Employee 1',
      role: 'Super Admin',
      action: 'Log In',
      details: 'Super Admin logged in from system gateway'
    },
    {
      id: 'act-2',
      date: '2026-05-31T07:05:00Z',
      user: 'Demo Employee 4',
      role: 'Inventory Staff',
      action: 'Audited Aisle 4',
      details: 'Conducted manual audit verification of PVC parts'
    }
  ];

  return {
    users: seedUsers(),
    products: initialProducts,
    suppliers: initialSuppliers,
    customers: initialCustomers,
    employees: initialEmployees,
    transactions: initialTransactions,
    purchaseOrders: initialPurchaseOrders,
    stockLogs: initialStockLogs,
    activityLogs: initialActivityLogs,
    settings: {
      taxRate: 0,
      storeName: 'ARS Distributors',
      currency: 'LKR',
      invoicePrefix: 'SL-INV',
      logoUrl: '',
      shopQRData: '',
      activeShopId: 'shop-main',
      productCategories: [
        'Construction Materials',
        'Plumbing',
        'Electrical',
        'Tools',
        'Paints',
        'Safety Equipment',
      ],
      shopProfiles: [
        {
          id: 'shop-main',
          name: 'ARS Distributors',
          logoUrl: '',
          address: '',
          phone: '',
          taxRate: 0,
          invoicePrefix: 'SL-INV',
        },
      ],
    },
    manualExpenses: [
      { id: 'exp-1', desc: 'Electricity monthly bill block', amount: 350.0, date: '2026-05-15', category: 'Utilities' },
      { id: 'exp-2', desc: 'Aisle 3 fluorescent bulb lights restock', amount: 80.0, date: '2026-05-20', category: 'Maintenance' },
      { id: 'exp-3', desc: 'Store floor rent installment', amount: 1500.0, date: '2026-05-01', category: 'Rent' },
    ],
    supplierPayments: [],
    quotations: [],
    cashShifts: [],
    customerCreditPayments: [],
    invoicePrintLogs: [],
  };
};

// Fresh business databases must not inherit demonstration products, people,
// invoices, expenses or old shop branding. Existing databases are never reset
// by this initializer: loadDb invokes it only if no normalized/app_state data exists.
const getCleanBusinessState = () => {
  const demo = getInitialDbState();
  return {
    ...demo,
    users: [],
    products: [],
    suppliers: [],
    customers: [],
    employees: [],
    transactions: [],
    purchaseOrders: [],
    stockLogs: [],
    activityLogs: [],
    manualExpenses: [],
    supplierPayments: [],
    quotations: [],
    cashShifts: [],
    customerCreditPayments: [],
    invoicePrintLogs: [],
    settings: {
      ...demo.settings,
      storeName: 'ARS Distributors',
      logoUrl: '',
      address: '',
      phone: '',
      taxRate: 0,
      invoicePrefix: 'ARS-INV',
      shopProfiles: [{
        id: 'shop-main',
        name: 'ARS Distributors',
        logoUrl: '',
        address: '',
        phone: '',
        taxRate: 0,
        invoicePrefix: 'ARS-INV',
        printFormat: 'a4' as const,
      }],
    },
  };
};

// Database state accessor
let db: DBState;



const getRequestedShopId = (req?: express.Request): string | null => {
  if (!req) {
    return null;
  }

  const headerValue = req.headers['x-shop-id'];
  if (typeof headerValue !== 'string') {
    return null;
  }

  const normalized = headerValue.trim();
  return normalized.length > 0 ? normalized : null;
};

const getActiveShopContext = (state: DBState, req?: express.Request) => {
  const shopProfiles = state.settings.shopProfiles || [];
  const fallbackShopId = shopProfiles[0]?.id || 'shop-main';
  const settingsActiveShopId = state.settings.activeShopId || fallbackShopId;
  const authScopedShopId = (req as AppRequest | undefined)?.authUser?.scopedShopId;
  const authAllowedShopIds = (req as AppRequest | undefined)?.authUser?.allowedShopIds || [];
  const normalizedAllowedShopIds = authAllowedShopIds.filter((shopId) => shopProfiles.some((shop) => shop.id === shopId));
  const roleFallbackShopId = normalizedAllowedShopIds[0] || settingsActiveShopId;
  const requestedShopId = getRequestedShopId(req);
  const requestedShopAllowed = requestedShopId
    && shopProfiles.some((shop) => shop.id === requestedShopId)
    && (normalizedAllowedShopIds.length === 0 || normalizedAllowedShopIds.includes(requestedShopId));
  const activeShopId = authScopedShopId
    ? authScopedShopId
    : (requestedShopAllowed ? (requestedShopId as string) : roleFallbackShopId);
  const activeShop = shopProfiles.find((shop) => shop.id === activeShopId) || null;
  return {
    activeShopId,
    activeShopName: activeShop?.name || state.settings.storeName,
  };
};

const initPostgres = async (database:Pool|PoolClient=pool) => {
  await initInvoiceDraftStore(database);
  await initBusinessEmailOutbox(database);
  // Startup and recovery may pass their protected connection explicitly.
  await initCustomerEmailPreferences(database);
  await initCustomerEmailDelivery(database);
  await initCustomerEmailReminders(database);
  await initCustomerEmailStatements(database);
  await database.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      id TEXT PRIMARY KEY,
      state JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await database.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      -- Do not FK this to users: legacy full-table saves TRUNCATE users CASCADE.
      -- Auth middleware separately verifies that the account still exists.
      user_id TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS password_recovery (
      user_id TEXT PRIMARY KEY,
      digest TEXT NOT NULL,
      auth_revision TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS offline_owner_recovery (
      user_id TEXT PRIMARY KEY,
      digest TEXT NOT NULL,
      auth_revision TEXT NOT NULL,
      issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      consumed_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS password_recovery_audit (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      event TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
      discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0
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

  await database.query(`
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
  `);

  // New feature tables
  await database.query(`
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
  `);

  await initImportShipmentTables(database);
  // New independent ARS wholesale tables. Never truncate, rewrite, or cascade
  // existing POS business data when creating import or partner records.
  await database.query(`
    CREATE TABLE IF NOT EXISTS ars_business_partners (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      name TEXT NOT NULL,
      ownership_percent NUMERIC(5,2),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE ars_business_partners ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
    CREATE TABLE IF NOT EXISTS ars_partner_ownership_audit (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      partner_id TEXT NOT NULL REFERENCES ars_business_partners(id),
      old_percent NUMERIC(5,2),
      new_percent NUMERIC(5,2),
      change_type TEXT NOT NULL CHECK(change_type IN ('Registered','Updated','Deactivated','Reactivated')),
      reference TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ars_partner_ownership_audit_shop_idx ON ars_partner_ownership_audit(shop_id,changed_at DESC);
    CREATE TABLE IF NOT EXISTS ars_partner_capital_entries (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      partner_id TEXT NOT NULL REFERENCES ars_business_partners(id),
      entry_type TEXT NOT NULL CHECK(entry_type IN ('Contribution','Drawing')),
      amount_lkr NUMERIC(16,2) NOT NULL CHECK(amount_lkr > 0),
      entry_date DATE NOT NULL,
      reference TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ars_import_shipments_shop_idx ON ars_import_shipments(shop_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS ars_partner_capital_shop_idx ON ars_partner_capital_entries(shop_id,entry_date DESC);
  `);

  await database.query(`
    UPDATE products SET shop_id = 'shop-main' WHERE shop_id IS NULL OR shop_id = '';
    ALTER TABLE products DROP CONSTRAINT IF EXISTS products_sku_key;
    DROP INDEX IF EXISTS products_sku_key;
    CREATE UNIQUE INDEX IF NOT EXISTS products_shop_id_sku_key ON products (shop_id, sku);
  `);
  await initShopRegister(database);
  if(receiptBuild&&buildPackage.version==='1.1.22')await initTransactionReceipts(database);
  await initOperationalDatabaseIndexes(database);
};

const saveAppStateMirror = async (client: PoolClient, state: DBState) => {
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

const saveStateToNormalized = async (client: PoolClient, state: DBState) => {
  // Legacy snapshot saves TRUNCATE purchases with CASCADE. Never erase ARS
  // receipt history via a whole-state rewrite after partial receiving begins.
  const protectedReceipts = await client.query(
    'SELECT EXISTS(SELECT 1 FROM ars_receipt_batches) AS has_receipts'
  );
  if (protectedReceipts.rows[0]?.has_receipts) {
    throw new Error('Legacy full-state rewrite blocked: ARS goods-receipt history exists. Use targeted SQL updates.');
  }
  const protectedFunds=await client.query('SELECT EXISTS(SELECT 1 FROM ars_financial_accounts) AS has_accounts');
  if(protectedFunds.rows[0]?.has_accounts)throw Error('Legacy full-state rewrite blocked: financial accounts exist. Use targeted SQL updates.');
  await client.query(`
    TRUNCATE TABLE sales_transaction_items,
      sales_transactions,
      purchase_order_items,
      purchase_orders,
      stock_logs,
      activity_logs,
      manual_expenses,
      store_settings,
      supplier_payments,
      customer_credit_payments,
      invoice_print_logs,
      users,
      quotations,
      cash_shifts,
      products,
      suppliers,
      customers,
      employees
    RESTART IDENTITY CASCADE;
  `);

  const users = Array.isArray(state.users) ? state.users : seedUsers();
  for (let i = 0; i < users.length; i += 1) {
    const user = users[i];
    const userId = getUserRecordId(user.email);
    await client.query(
      `
      INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, COALESCE($6, NOW()), COALESCE($7, NOW()))
      ON CONFLICT (email)
      DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, updated_at = NOW()
      `,
      [userId, user.email, user.name, user.role, user.passwordHash, user.createdAt || null, user.updatedAt || null]
    );
  }

  for (const product of state.products) {
    await client.query(
      `
      INSERT INTO products (id, shop_id, name, sku, barcode, qr_code, internal_code, image_url, images_json, brand, category, cost_price, selling_price, wholesale_price, dealer_price, quantity, reorder_level, warranty, description, long_description, location, status, variants_json, sale_rules)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::jsonb, $24::jsonb)
      `,
      [
        product.id,
        product.shopId || null,
        product.name,
        product.sku,
        product.barcode,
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
        JSON.stringify(product.variants || []), product.saleRules?JSON.stringify(product.saleRules):null,
      ]
    );
  }

  for (const supplier of state.suppliers) {
    await client.query(
      `
      INSERT INTO suppliers (id, shop_id, name, company_name, phone, email, address, tax_number)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [supplier.id, supplier.shopId || null, supplier.name, supplier.companyName, supplier.phone, supplier.email, supplier.address, supplier.taxNumber]
    );
  }

  for (const customer of state.customers) {
    await client.query(
      `
      INSERT INTO customers (id, shop_id, name, phone, email, address, loyalty_balance, purchase_count, credit_limit, credit_balance, billing_mode)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      `,
      [customer.id, customer.shopId || null, customer.name, customer.phone, customer.email, customer.address, customer.loyaltyBalance, customer.purchaseCount, customer.creditLimit || 0, customer.creditBalance || 0, customer.billingMode || null]
    );
  }

  for (const employee of state.employees) {
    await client.query(
      `
      INSERT INTO employees (id, shop_id, name, role, phone, email, salary, attendance_status, performance_score)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [employee.id, employee.shopId || null, employee.name, employee.role, employee.phone, employee.email, employee.salary, employee.attendanceStatus, employee.performanceScore]
    );
  }

  for (const tx of state.transactions) {
    await client.query(
      `
      INSERT INTO sales_transactions (id, shop_id, invoice_number, date, customer_id, customer_name, customer_phone, customer_address, cashier_name, subtotal, tax, discount_amount, total, cash_received, change_due, payment_method, payment_status, wholesale_meta, status, refunded_at, refund_reason, sales_rep_id, sales_rep_name)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, $19, $20, $21, $22, $23)
      `,
      [
        tx.id,
        tx.shopId || null,
        tx.invoiceNumber,
        tx.date,
        tx.customerId || null,
        tx.customerName,
        tx.customerPhone || null,
        tx.customerAddress || null,
        tx.cashierName,
        tx.subtotal,
        tx.tax,
        tx.discountAmount,
        tx.total,
        tx.cashReceived ?? null,
        tx.changeDue ?? null,
        tx.paymentMethod,
        tx.paymentStatus || null,
        tx.wholesaleMeta ? JSON.stringify(tx.wholesaleMeta) : null,
        tx.status || 'Completed',
        tx.refundedAt || null,
        tx.refundReason || null,
        tx.salesRepId || null,
        tx.salesRepName || null,
      ]
    );

    for (const item of tx.items) {
      await client.query(
        `
        INSERT INTO sales_transaction_items (transaction_id, product_id, product_name, quantity, selling_price, discount, discount_amount, cost_price, variant_id, variant_name, variant_unit, variant_sku, variant_barcode, invoice_description)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        `,
        [tx.id, item.productId, item.productName, item.quantity, item.sellingPrice, item.discount, item.discountAmount || 0, item.costPrice || 0, item.variantId || null, item.variantName || null, item.variantUnit || null, item.variantSku || null, item.variantBarcode || null, item.invoiceDescription ?? null]
      );
    }
  }

  for (const po of state.purchaseOrders) {
    await client.query(
      `
      INSERT INTO purchase_orders (id, shop_id, po_number, date, supplier_id, supplier_name, total, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [po.id, po.shopId || null, po.poNumber, po.date, po.supplierId, po.supplierName, po.total, po.status]
    );

    for (const item of po.items) {
      await client.query(
        `
        INSERT INTO purchase_order_items (purchase_order_id, product_id, product_name, quantity, cost_price, variant_id)
        VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [po.id, item.productId, item.productName, item.quantity, item.costPrice, item.variantId || null]
      );
    }
  }

  for (const log of state.stockLogs) {
    await client.query(
      `
      INSERT INTO stock_logs (id, shop_id, date, product_id, product_name, type, quantity, reason, user_name, reference_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `,
      [log.id, log.shopId || null, log.date, log.productId, log.productName, log.type, log.quantity, log.reason, log.user, log.referenceId || null]
    );
  }

  for (const act of state.activityLogs) {
    await client.query(
      `
      INSERT INTO activity_logs (id, shop_id, date, user_name, role, action, details)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [act.id, act.shopId || null, act.date, act.user, act.role, act.action, act.details]
    );
  }

  await client.query(
    `
    INSERT INTO store_settings (id, tax_rate, store_name, currency, invoice_prefix, logo_url, store_address, store_phone, active_shop_id, product_categories, shop_profiles, shop_qr_data, updated_at)
    VALUES ('default', $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, NOW())
    ON CONFLICT (id)
    DO UPDATE SET
      tax_rate = EXCLUDED.tax_rate,
      store_name = EXCLUDED.store_name,
      currency = EXCLUDED.currency,
      invoice_prefix = EXCLUDED.invoice_prefix,
      logo_url = EXCLUDED.logo_url,
      store_address = EXCLUDED.store_address,
      store_phone = EXCLUDED.store_phone,
      active_shop_id = EXCLUDED.active_shop_id,
      product_categories = EXCLUDED.product_categories,
      shop_profiles = EXCLUDED.shop_profiles,
      shop_qr_data = EXCLUDED.shop_qr_data,
      updated_at = NOW()
    `,
    [
      state.settings.taxRate,
      state.settings.storeName,
      state.settings.currency,
      state.settings.invoicePrefix,
      state.settings.logoUrl || '',
      state.settings.address || null,
      state.settings.phone || null,
      state.settings.activeShopId || null,
      JSON.stringify(state.settings.productCategories || []),
      JSON.stringify(state.settings.shopProfiles || []),
      state.settings.shopQRData || null,
    ]
  );

  for (const expense of state.manualExpenses) {
    await client.query(
      `
      INSERT INTO manual_expenses (id, description, amount, date, category, shop_id)
      VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [expense.id, expense.desc, expense.amount, expense.date, expense.category, expense.shopId || null]
    );
  }

  for (const sp of (state.supplierPayments || [])) {
    await client.query(
      `INSERT INTO supplier_payments (id, shop_id, supplier_id, supplier_name, purchase_order_id, amount, payment_method, date, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [sp.id, sp.shopId || null, sp.supplierId, sp.supplierName, sp.purchaseOrderId || null, sp.amount, sp.paymentMethod, sp.date, sp.note || null, sp.createdBy || null]
    );
  }

  for (const q of (state.quotations || [])) {
    await client.query(
      `INSERT INTO quotations (id, shop_id, quote_number, date, valid_until, customer_id, customer_name, customer_phone, items, subtotal, tax, discount_amount, total, status, notes, created_by, converted_to_tx_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [q.id, q.shopId || null, q.quoteNumber, q.date, q.validUntil || null, q.customerId || null, q.customerName, q.customerPhone || null, JSON.stringify(q.items), q.subtotal, q.tax, q.discountAmount, q.total, q.status, q.notes || null, q.createdBy || null, q.convertedToTxId || null]
    );
  }

  for (const cs of (state.cashShifts || [])) {
    await client.query(
      `INSERT INTO cash_shifts (id, shop_id, cashier_name, opened_at, closed_at, opening_float, closing_cash, expected_cash, cash_difference, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [cs.id, cs.shopId || null, cs.cashierName, cs.openedAt, cs.closedAt || null, cs.openingFloat, cs.closingCash ?? null, cs.expectedCash ?? null, cs.cashDifference ?? null, cs.status, cs.notes || null]
    );
  }

  for (const cp of (state.customerCreditPayments || [])) {
    await client.query(
      `INSERT INTO customer_credit_payments (id, shop_id, customer_id, customer_name, amount, date, payment_method, note, created_by, invoice_id, receipt_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
      [cp.id, cp.shopId || null, cp.customerId, cp.customerName, cp.amount, cp.date, cp.paymentMethod, cp.note || null, cp.createdBy || null, cp.invoiceId || null, cp.receiptSnapshot ? JSON.stringify(cp.receiptSnapshot) : null]
    );
  }

  for (const log of (state.invoicePrintLogs || [])) {
    await client.query(
      `INSERT INTO invoice_print_logs (id, shop_id, transaction_id, invoice_number, copy_type, print_sequence, printed_by, printed_at, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        log.id,
        log.shopId || null,
        log.transactionId,
        log.invoiceNumber,
        log.copyType,
        log.printSequence,
        log.printedBy,
        log.printedAt,
        log.reason || null,
      ]
    );
  }
};

const loadStateFromNormalized = async (database:Pool|PoolClient=pool): Promise<DBState | null> => {
  const results=await Promise.all(normalizedHydrationQueries.map(sql=>database.query(sql)));
  return reconstructNormalizedState(results);
};

const syncNormalizedFromState = async (state: DBState) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await saveStateToNormalized(client, state);
    await saveAppStateMirror(client, state);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const loadDb = async () => {
  const normalizedState = await loadStateFromNormalized();
  if (normalizedState) {
    db = normalizedState;
    return;
  }

  const result = await pool.query<{ state: DBState }>('SELECT state FROM app_state WHERE id = $1', [DB_STATE_KEY]);
  if (result.rowCount && result.rows[0]) {
    db = normalizeState(result.rows[0].state);
    await syncNormalizedFromState(db);
    return;
  }

  db = normalizeState(getCleanBusinessState());
  await syncNormalizedFromState(db);
};

// Stop accepting more writes if a save fails and the last committed state
// cannot be recovered. In-memory mutations must never be treated as durable.
let databaseWriteHealthy = true;

const saveDb = async () => {
  if (!databaseWriteHealthy) {
    throw new Error('Database writes are unavailable until the server is restarted and recovery is verified.');
  }
  try {
    const nextState = normalizeState(db);
    await syncNormalizedFromState(nextState);
    db = nextState;
  } catch (saveError) {
    // A failed PostgreSQL write rolls back its transaction. The current
    // in-memory object may already have stock/credit mutations; discard it.
    try {
      const committedState = await loadStateFromNormalized();
      if (!committedState) {
        throw new Error('Cannot reload a committed database state');
      }
      db = committedState;
    } catch (recoveryError) {
      databaseWriteHealthy = false;
      console.error('Database recovery failed: further writes are disabled', recoveryError);
    }
    throw saveError;
  }
};

type AppRequest = express.Request & { authUser?: AuthUser; authSessionId?: string };

const requireAuth: express.RequestHandler = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing bearer token' });
  }

  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthUser & { authRevision?: string; jti?: string };
    const currentAccount = db.users.find((account) => account.email.toLowerCase() === String(decoded.email || '').toLowerCase());
    if (!currentAccount || decoded.authRevision !== getAuthRevision(currentAccount) ||
        decoded.role !== currentAccount.role) {
      return res.status(401).json({ error: 'Session no longer valid. Please sign in again.' });
    }
    if (typeof decoded.jti !== 'string' || !decoded.jti) {
      return res.status(401).json({ error: 'Session has been revoked or is no longer valid.' });
    }
    let activeSession;
    try {
      activeSession = await pool.query(
        'SELECT id FROM auth_sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > NOW()',
        [decoded.jti, currentAccount.id]
      );
    } catch {
      // This middleware has not called next(); no business handler ran.
      res.status(503);
      mutationAdmission.confirmAuthenticationLookupRefusal(res);
      return res.json({ error: 'Cannot verify account session. Please try again.' });
    }
    if (!activeSession.rowCount) {
      return res.status(401).json({ error: 'Session expired or signed out. Please sign in again.' });
    }
    const access = resolveUserShopAccess(toAuthRecordFromUser(currentAccount), decoded.scopedShopId || '');
    if ('error' in access) {
      return res.status(401).json({ error: 'Shop access changed. Please sign in again.' });
    }
    (req as AppRequest).authSessionId = decoded.jti;
    (req as AppRequest).authUser = {
      email: currentAccount.email,
      name: currentAccount.name,
      role: currentAccount.role,
      scopedShopId: access.scopedShopId,
      allowedShopIds: access.allowedShopIds,
      fixedShopId: access.fixedShopId,
    };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
};

const requireRole = (roles: Role[]): express.RequestHandler => {
  return (req, res, next) => {
    const authUser = (req as AppRequest).authUser;
    if (!authUser || !roles.includes(authUser.role)) {
      return res.status(403).json({ error: 'Forbidden: role does not have access to this action' });
    }
    next();
  };
};

// Temporary single-process protection for the legacy in-memory database model.
// Without this queue, two async checkout requests can read the same stock before
// either one persists its result. This is NOT a replacement for row-level
// PostgreSQL transactions and must not be used as a multi-server locking scheme.
let writeQueue: Promise<void> = Promise.resolve();
// A disconnected client is not evidence that its asynchronous mutation finished.
let interruptedWriteRequiresReview = false;
// A lost writer session invalidates the process's in-memory business state.
// Health/readiness remain accessible for diagnosis; all other API methods stop.
app.use('/api', (req, res, next) => {
  if (interruptedWriteRequiresReview && req.path !== '/health' && req.path !== '/ready') {
    return res.status(503).json({ error: 'Database recovery required. Reconcile interrupted operations before restarting.', code: 'DATABASE_RECOVERY_REQUIRED' });
  }
  if (writerHeartbeatRetrying && req.path !== '/health' && req.path !== '/ready') {
    return res.status(503).set('Retry-After','5').json({ error: 'Checking database connection. No new operation was accepted.', code: 'DATABASE_CONNECTION_CHECKING' });
  }
  next();
});
app.use('/api', (req, res, next) => {
  // Body parsing may span a suspend/resume interval. Recheck before any
  // route is admitted, including reads that can persist session/audit state.
  if (res.destroyed || res.writableEnded) return;
  if (req.method==='GET' && (req.path==='/health'||req.path==='/ready')) return next();
  if (shutdownRequested) return res.status(503).json({error:'Application is shutting down. No new operation was accepted.'});
  if(registeredDesktopNeedsWriterCheck()&&singleWriterLease)void verifyWriterRead(singleWriterLease,true);
  if (interruptedWriteRequiresReview) return res.status(503).json({error:'Database recovery required. No new operation was accepted.',code:'DATABASE_RECOVERY_REQUIRED'});
  if (writerHeartbeatRetrying) return res.status(503).set('Retry-After','5').json({error:'Checking database connection. No new operation was accepted.',code:'DATABASE_CONNECTION_CHECKING'});
  // Browser authorization is isolated from the sale queue. These exact
  // routes only read the database. Protected configuration work has its own
  // lifecycle and Drive lock. All authentication and backup gates still run.
  if(driveWizardRequest(req.method,req.path)){
    if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
    return next();
  }
  // A cancelled preview has no business commit to reconcile. Authentication,
  // shop/role checks and the transaction fence still apply. Only simulations
  // that need row locks run outside the SQL READ ONLY scope.
  if(isLockingPreview(req.method,req.path)||isCalculationRequest(req.method,req.path)){
    if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
    if(isCalculationRequest(req.method,req.path))return withAuditedDesktopReadScope(req.method,req.path,next);
    return next();
  }
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    // Only explicitly audited routes have no business side effects beyond
    // their independently fenced database reads. A disconnected HTTP client
    // is not an uncertain transaction for these routes. Pool checkout and
    // commit evidence still track the real database work until it settles.
    if(isAuditedDesktopReadRequest(req.method,req.path)){
      // Read-only lookups are allowed to report failure or be cancelled
      // without inventing a failed business mutation. Their database work
      // still passes the independent transaction fence and checkout tracker.
      // The draft read takes row locks and has its existing audited fence.
      if(req.path==='/invoice-draft'||!desktopCheckpoint)return next();
      return withAuditedDesktopReadScope(req.method,req.path,next);
    }
    // All other methods/routes retain conservative response tracking.
    try {bindAdmittedDesktopResponse(res,mutationAdmission,beginDesktopActivity);} catch {return res.status(503).json({error:'Desktop session protection unavailable.'});}
    return next();
  }
  if (!databaseWriteHealthy) {
    return res.status(503).json({ error: 'Database recovery required. Writes are temporarily disabled.' });
  }

  // Only the installed TEST device renewal may wait on its broker outside
  // the business queue. Keep authentication, owner checks, the account lock,
  // and the database activity fence. SQL is forced READ ONLY at checkout.
  if (desktopCheckpoint && process.platform==='win32' && (testServiceBuild||productionPhoneReady()) &&
      isDeviceMaintenanceRequest(req.method,req.path)) {
    return withDeviceMaintenanceScope(req.method,req.path,next);
  }
  mutationAdmission.queued(res);
  writerActivityEpoch++;
  pendingMutationRequests++;
  let counted=true;
  const settleMutation=()=>{if(counted){counted=false;pendingMutationRequests--;}};
  let releaseWrite!: () => void;
  const held = new Promise<void>((resolve) => { releaseWrite = resolve; });
  const previous = writeQueue;
  writeQueue = held;
  void previous.then(() => {
    // Release exactly once, including cancelled client connections.
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      settleMutation();
      releaseWrite();
    };
    // A request abandoned before admission never executed a mutation.
    if (res.destroyed || res.writableEnded) return release();
    res.once('finish', release);
    res.once('close', () => {
      if (res.writableFinished || mutationAdmission.neverAdmitted(res)) return release();
      mutationAdmission.onInterruptedResponse(res,(confirmed:boolean)=>{
        if(confirmed)return release();
        interruptedWriteRequiresReview = true;
        databaseWriteHealthy = false;
        try { recordWriterLoss(runtimePaths.root, 'interrupted-write'); }
        catch (error) { console.error('Interrupted write evidence persistence failed. Do not restart.',error); }
        console.error('A write connection closed before its response completed. Further writes disabled; reconcile the original operation before restarting.');
        release();
      });
    });
    // A prior queued request may have failed while this request was waiting.
    if (shutdownRequested) {
      mutationAdmission.refused(res);
      res.status(503).json({error:'Application is shutting down. No queued operation was accepted.'});
      return;
    }
    // A queued request may have waited across a suspend/resume gap.
    // Re-prove the current writer before handing it to a business handler.
    if(registeredDesktopNeedsWriterCheck()&&singleWriterLease)void verifyWriterRead(singleWriterLease,true);
    if (writerHeartbeatRetrying) {
      mutationAdmission.refused(res);
      res.status(503).set('Retry-After','5').json({ error: 'Checking database connection. No new operation was accepted.', code: 'DATABASE_CONNECTION_CHECKING' });
      return;
    }
    if (!databaseWriteHealthy || interruptedWriteRequiresReview) {
      mutationAdmission.refused(res);
      res.status(503).json({ error: 'Database recovery required. Writes are temporarily disabled.' });
      return;
    }
    // No handler ran while this request was parsing or waiting. Only now
    // persist busy, before calling next(). A dropped admitted response
    // remains uncertain; the existing transaction fence is independent.
    try {bindAdmittedDesktopResponse(res,mutationAdmission,beginDesktopActivity);} catch {
      mutationAdmission.refused(res);
      res.status(503).json({error:'Desktop session protection unavailable.'});
      return;
    }
    mutationAdmission.admitted(res);
    next();
  }).catch((error) => {
    mutationAdmission.uncertain(res);
    settleMutation();
    releaseWrite();
    next(error);
  });
});

// Only a still-open admitted desktop mutation may recheck its own lock.
app.use('/api',(req,res,next)=>{
  if(!desktopCheckpoint||!['POST','PUT','PATCH','DELETE'].includes(req.method)||driveWizardRequest(req.method,req.path))return next();
  if(isLockingPreview(req.method,req.path)||isCalculationRequest(req.method,req.path))return next();
  if(desktopReadScopeActive()&&isDeviceMaintenanceRequest(req.method,req.path))return next();
  const request={open:true,wakeRead:false};
  const close=()=>{request.open=false;};
  res.once('close',()=>mutationAdmission.onInterruptedResponse(res,close));
  res.once('finish',close);
  requestScope.run(request,next);
});

// --- API Implementation ---

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'alive',
    environment: NODE_ENV,
    uptimeSeconds: Math.floor((Date.now() - PROCESS_STARTED_AT) / 1000),
    shopCount: db?.settings?.shopProfiles?.length || 0,
  });
});

app.get('/api/desktop-update/status', (req, res) => {
  if (!desktopUpdateMonitor || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) {
    return res.status(404).end();
  }
  const {notes:_privateReleaseNotes,...offer}=desktopUpdateMonitor.status();
  const checking=desktopUpdateMonitor.details().checking;
  res.set('Cache-Control', 'no-store').json({...offer,preparedUpdateOnClose:checking?null:(automaticDesktopUpdate?.readyVersion(offer)??null)});
});

// Use exclusively for completed precondition checks, before dispatch.
// Do not call from an exception handler or after starting an operation.
function serviceUnavailableBeforeWork(res:express.Response,error:string){
 res.status(503);
 mutationAdmission.confirmUnavailableBeforeWork(res);
 return res.json({error});
}
const desktopUpdateDetails=()=>({
 installedVersion:buildPackage.version,
 platform:process.platform==='win32'?'Windows':process.platform==='linux'?'Linux Mint':process.platform,
 automaticChecks:!!desktopUpdateMonitor,
 automaticPreparation:!!automaticDesktopUpdate,
 liveInstallationAvailable:false,
 download:desktopUpdateDownload?.status()||null,
 ...(desktopUpdateMonitor?.details()||{state:'unconfigured',checkedAt:null,checking:false,intervalMs:null})
});
app.get('/api/desktop-update/details',requireAuth,requireRole(['Super Admin']),(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 res.set('Cache-Control','no-store').json(desktopUpdateDetails());
});
app.post('/api/desktop-update/check',requireAuth,requireRole(['Super Admin']),async(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 if(shutdownRequested)return serviceUnavailableBeforeWork(res,'Maintenance in progress.');
 await desktopUpdateMonitor?.checkNow();
 res.set('Cache-Control','no-store').json(desktopUpdateDetails());
});
app.post('/api/desktop-update/download',requireAuth,requireRole(['Super Admin']),(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 if(shutdownRequested||!desktopUpdateDownload||!desktopUpdateMonitor)return serviceUnavailableBeforeWork(res,'Desktop update service unavailable.');
 const offer=desktopUpdateMonitor.status() as {state:string;version?:string};
 if(offer.state!=='available'||typeof offer.version!=='string'||req.body?.version!==offer.version)return res.status(409).json({error:'Check for updates and review the offered version first.'});
 if(!desktopUpdateDownload.start(offer.version))return res.status(409).json({error:'A download is already running or verified.'});
 res.set('Cache-Control','no-store').status(202).json(desktopUpdateDetails());
});
app.post('/api/desktop-update/prepare-one-click',requireAuth,requireRole(['Super Admin']),(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 if(!['win32','linux'].includes(process.platform)||shutdownRequested||!desktopUpdateDownload||!desktopUpdateMonitor)return serviceUnavailableBeforeWork(res,'Desktop update preparation unavailable.');
 const offer=desktopUpdateMonitor.status() as {state:string;version?:string};
 if(offer.state!=='available'||typeof offer.version!=='string'||req.body?.version!==offer.version)return res.status(409).json({error:'Check for updates and review the offered version first.'});
 if(!desktopUpdateDownload.prepareOneClick(offer.version))return res.status(409).json({error:'Update preparation is already running or completed.'});
 res.set('Cache-Control','no-store').status(202).json(desktopUpdateDetails());
});
app.post('/api/desktop-update/prepare',requireAuth,requireRole(['Super Admin']),(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 if(shutdownRequested||!desktopUpdateDownload)return serviceUnavailableBeforeWork(res,'Desktop update service unavailable.');
 if(typeof req.body?.version!=='string'||!desktopUpdateDownload.prepare(req.body.version))return res.status(409).json({error:'A verified download is required, or preparation is already running.'});
 res.set('Cache-Control','no-store').status(202).json(desktopUpdateDetails());
});
app.post('/api/desktop-update/prepare-build',requireAuth,requireRole(['Super Admin']),(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 if(shutdownRequested||!desktopUpdateDownload)return serviceUnavailableBeforeWork(res,'Desktop update service unavailable.');
 if(typeof req.body?.version!=='string'||!desktopUpdateDownload.prepareBuild(req.body.version))return res.status(409).json({error:'Verified Windows source staging is required.'});
 res.set('Cache-Control','no-store').status(202).json(desktopUpdateDetails());
});
app.post('/api/desktop-update/preflight-backup',requireAuth,requireRole(['Super Admin']),(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 if(!canAccessBackup((req as AppRequest).authUser,req.socket.remoteAddress))return res.sendStatus(403);
 if(shutdownRequested||!desktopUpdateDownload||!databaseWriteHealthy||!installedBackupMode())return serviceUnavailableBeforeWork(res,'Verified installed database required.');
 if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
 if(req.body?.confirmation!=='CREATE PREFLIGHT BACKUP'||typeof req.body?.version!=='string')return res.status(400).json({error:'Explicit preflight backup approval required.'});
 writerActivityEpoch++;manualBackupRunning=true;
 const started=desktopUpdateDownload.prepareBackup(req.body.version,async({state,project,platform,version})=>{
  try{
   await assertWriterBeforeCommit();
   const identity=await activeBackupIdentity();
   const output=platform==='windows'
    ?await runBackupTool('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(project,'scripts','prepare-windows-update-backup.ps1'),'-Version',version,'-ApprovedManagedBackup','-ExpectedSystemIdentifier',identity.system_identifier,'-ExpectedDatabaseOid',identity.database_oid])
    :await runBackupTool('/usr/bin/python3',[path.join(project,'scripts','mint','prepare-update-backup.py'),version,identity.system_identifier,identity.database_oid]);
   const receipts=output.split(/\r?\n/).filter(l=>l.startsWith('ARS_PREFLIGHT_RECOVERY='));
   if(receipts.length!==1)throw Error('Missing preflight receipt.');
   const name=receipts[0].slice('ARS_PREFLIGHT_RECOVERY='.length).trim();
   if(!/^[a-zA-Z0-9_.-]{1,220}$/.test(name)||!name.startsWith(version+'-'))throw Error('Invalid recovery receipt.');
   const folder=path.join(state,'update-recovery',name);
   const info=await fs.promises.lstat(folder);
   if(!info.isDirectory()||info.isSymbolicLink())throw Error('Invalid recovery folder.');
   const meta=JSON.parse((await fs.promises.readFile(path.join(folder,'recovery.json'),'utf8')).replace(/^\uFEFF/,''));
   if(meta.version!==version||meta.activationApproved!==false||meta.restoreTestPassed!==false||meta.quiesced!==false||typeof meta.archive!=='string'||!managedBackupName.test(meta.archive))throw Error('Invalid preflight metadata.');
   await runBackupTool(process.execPath,[path.join(project,'scripts','verify-backup.mjs'),path.join(folder,meta.archive)]);
   await assertWriterBeforeCommit();
   const after=await activeBackupIdentity();
   if(JSON.stringify(after)!==JSON.stringify(identity))throw Error('Database identity changed.');
   return {backupAt:new Date().toISOString(),recoveryFolder:name,quiesced:false,activationApproved:false};
  }finally{manualBackupRunning=false;}
 });
 if(!started){manualBackupRunning=false;return res.status(409).json({error:'Prepare the exact release build before creating its backup.'});}
 res.set('Cache-Control','no-store').status(202).json(desktopUpdateDetails());
});
app.post('/api/desktop-update/cancel-download',requireAuth,requireRole(['Super Admin']),(req,res)=>{
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||''))return res.status(404).end();
 if(!desktopUpdateDownload?.cancel())return res.status(409).json({error:'No download is running.'});
 res.set('Cache-Control','no-store').status(202).json(desktopUpdateDetails());
});
app.get('/api/ready', async (req, res) => {
  if (shutdownRequested) return res.status(503).json({ ok: false, status: 'maintenance' });
  if (!databaseWriteHealthy || interruptedWriteRequiresReview || !singleWriterLease) {
    return res.status(503).json({
      ok: false,
      status: 'degraded',
      database: 'recovery-required',
      ...(['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')&&continuityIncident?.idleReviewRunning===true?{automaticIdleReviewInProgress:true}:{}),
      ...(['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')&&continuityIncident?.observed===true?{independentContinuityObservedAtIdleLoss:true,protectedCandidateObservedAtIdleLoss:continuityIncident.candidateObserved}:{}),
      ...(['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')&&continuityIncident?.outageReviewRunning===true?{automaticOutageReviewInProgress:true}:{}),
      ...(['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')&&continuityIncident?.outageObserved===true&&!continuityIncident.outageReviewRunning?{returnedDatabaseObservedAfterIdleOutage:true}:{}),
    });
  }
  if(verifyingTransaction)return res.status(503).set('Cache-Control','no-store').json({ok:false,status:'checking',database:'connection-checking'});
  // A foreground poll can be the first event after resume. Pause admission
  // synchronously and report progress without tying up a readiness request.
  if(!writerHeartbeatRetrying&&singleWriterLease&&registeredDesktopNeedsWriterCheck())void verifyWriterRead(singleWriterLease,true);
  if (writerHeartbeatRetrying) return res.status(503).set('Cache-Control','no-store').json({ok:false,status:'checking',database:'connection-checking'});
  try {
    // Readiness polling must use the same bounded idle verification as the
    // watchdog. Actual transaction admission and commit remain strictly fenced.
    const lease=singleWriterLease;
    await verifyReadinessDatabase({
      registeredDesktop:!!desktopCheckpoint,
      verifyWriter:async()=>await verifyWriterRead(lease,registeredDesktopNeedsWriterCheck()),
      probePool:()=>pool.query('SELECT 1')
    });
    // Recheck after the asynchronous diagnostic, including a concurrent
    // incident, rather than reporting stale readiness to the launcher.
    if(singleWriterLease!==lease||!databaseWriteHealthy||interruptedWriteRequiresReview)throw Error('Writer readiness unavailable.');
    if(nativeCoordinator&&singleWriterLease)await assertNativeCoordinatorGate(singleWriterLease,nativeCoordinator);
    if (shutdownRequested) return res.status(503).json({ ok: false, status: 'maintenance' });
    const operationalReady=!nativeHandoffRequested()&&recoveryBusinessAllowed();
    const localProof=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'');
    // Protected readiness exposes only the identity of its own writer lease,
    // never connection credentials. The native reviewer independently checks it.
    // Only the local reviewer can correlate this response with the exact
    // restart record consumed by this process. Never include the record itself.
    const restartAcknowledgement=operationalReady&&localProof?recoveryColdStart?.releasedAcknowledgement():undefined;
    const recoveryWriter=recoveryColdStart&&!operationalReady&&localProof?await observeRecoveryWriter(lease,{ownSession:true}):undefined;
    if(singleWriterLease!==lease||!databaseWriteHealthy||interruptedWriteRequiresReview||shutdownRequested)throw Error('Writer readiness unavailable.');
    if(writerHeartbeatRetrying||writerRecheckPending||registeredDesktopNeedsWriterCheck())
      return res.status(503).set('Cache-Control','no-store').json({ok:false,status:'checking',database:'connection-checking'});
    res.setHeader('Cache-Control','no-store');
    res.json({
      ok: true,
      status: 'ready',
      database: 'reachable',
      sourceOfTruth: 'normalized',
      operationalReady,
      businessTrafficAllowed:operationalReady,
      ...(['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')
        ? { buildVersion: buildPackage.version, processId: process.pid, ...(restartAcknowledgement?{restartAcknowledgement}:{}), ...(recoveryColdStart&&!operationalReady?{...recoveryColdStart.readinessProof(),recoveryWriter}:{}) }
        : {}),
    });
  } catch (error) {
    console.error('Readiness check failed:', error);
    res.status(503).json({
      ok: false,
      status: 'degraded',
      database: interruptedWriteRequiresReview||!databaseWriteHealthy?'recovery-required':'unreachable',
    });
  }
});

// One-time setup is only available on a machine's loopback connection.
// PostgreSQL is checked directly rather than trusting the in-memory mirror.
const requireLocalSetup: express.RequestHandler = (req, res, next) => {
  // Reverse proxies can forward external traffic with a loopback peer address.
  // Hosted containers disable HTTP bootstrap entirely; use trusted console setup.
  if (process.env.ARS_DISABLE_HTTP_FIRST_ADMIN_SETUP === 'true') {
    return res.status(403).json({ error: 'HTTP administrator setup is disabled on this hosted server.' });
  }
  const remote = req.socket.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
    return res.status(403).json({ error: 'Initial administrator setup is only available on localhost.' });
  }
  next();
};

const pilotActivation=()=>businessActivation(runtimePaths.root,
  businessDatabaseName(runtimePaths.root,runtimePaths.external,process.env.DATABASE_URL!),process.env.RSN_TEST_ISSUER_SPKI)
  ?? (process.platform==='win32'&&fs.existsSync(runtimePaths.config)
    ?windowsPilotActivation(runtimePaths.root,dotenv.parse(fs.readFileSync(runtimePaths.config)),process.env.DATABASE_URL,process.platform):null);

app.get('/api/auth/setup-status', requireLocalSetup, async (_req, res) => {
  res.set('Cache-Control','private, no-store');
  try {
    const users = await pool.query('SELECT EXISTS(SELECT 1 FROM users) AS has_users');
    const setupRequired=users.rows[0]?.has_users===false;
    const activation=setupRequired?pilotActivation():null;
    return res.json({setupRequired,...(activation?{activation:await activation.setupStatus()}:{})});
  } catch {
    return res.status(503).json({ error: 'Could not verify administrator setup state.' });
  }
});

app.post('/api/auth/setup-license',requireLocalSetup,loginLimiter,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  const activation=pilotActivation();
  if(!activation)return res.sendStatus(404);
  if(!req.is('application/json')||Buffer.byteLength(JSON.stringify(req.body??null))>8192)
    return res.status(400).json({state:'invalid'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await client.query('SELECT pg_advisory_xact_lock($1)',[5412927]);
    if((await client.query('SELECT 1 FROM users LIMIT 1')).rowCount){
      await client.query('ROLLBACK');
      return res.status(409).json({state:'closed'});
    }
    await assertWriterBeforeCommit();
    const result=await activation.activate(req.body,assertWriterBeforeCommit);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    return res.status(result.state==='verified'?200:422).json(result);
  }catch{
    await client.query('ROLLBACK').catch(()=>{});
    return res.status(503).json({state:'unavailable'});
  }finally{client.release();}
});

app.post('/api/auth/setup-admin', requireLocalSetup, loginLimiter, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const confirmPassword = String(req.body?.confirmPassword || '');
  if (name.length < 2 || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid administrator name and email address.' });
  }
  if (password.length < 12 || Buffer.byteLength(password,'utf8') > 72 || password !== confirmPassword) {
    return res.status(400).json({ error: 'Use matching administrator passwords of at least 12 characters and at most 72 UTF-8 bytes.' });
  }
  if (/(change.?me|password|example)/i.test(password)) {
    return res.status(400).json({ error: 'Choose a unique password without placeholder words.' });
  }

  // Existing recovery clients create only the local owner. No profile is inferred from an email.
  let business:FirstBusiness|undefined;
  let businessLogo='';
  if(req.body?.business!==undefined){
    try{business=firstBusiness(req.body.business);businessLogo=setupLogo(req.body.businessLogo);}
    catch(e){return res.status(400).json({error:(e as Error).message});}
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    // Serialize all attempts at first-account creation.
    await client.query('SELECT pg_advisory_xact_lock($1)', [5412927]);
    const exists = await client.query('SELECT 1 FROM users LIMIT 1');
    if (exists.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Setup is closed because user accounts already exist. Sign in with an existing administrator.' });
    }
    const activation=await pilotActivation()?.setupStatus();
    if(activation&&activation.state!=='verified'){
      await client.query('ROLLBACK');
      return res.status(403).json({activation,error:'Verify your TEST license before creating the first administrator.'});
    }
    let initialized:DBState['settings']|undefined;
    if(business){
      const seed=normalizeState(getCleanBusinessState()).settings;
      const {email:billEmail,...details}=business;
      const profile={...seed.shopProfiles![0],...details,...(billEmail?{invoiceCompanyMeta:{supportEmail:billEmail}}:{}),logoUrl:businessLogo,profileInvoiceSeries:true};
      const result=await client.query(
        `UPDATE store_settings SET store_name=$1, store_address=$2, store_phone=$3,
           invoice_prefix=$4, shop_profiles=$5::jsonb, logo_url=$10, updated_at=NOW()
         WHERE id='default' AND active_shop_id='shop-main' AND shop_profiles=$6::jsonb
           AND store_name=$7 AND invoice_prefix=$8 AND tax_rate=0 AND currency='LKR'
           AND COALESCE(logo_url,'')='' AND COALESCE(store_address,'')='' AND COALESCE(store_phone,'')=''
           AND COALESCE(shop_qr_data,'')='' AND product_categories=$9::jsonb
           AND NOT EXISTS(SELECT 1 FROM sales_transactions) AND NOT EXISTS(SELECT 1 FROM purchase_orders)
           AND NOT EXISTS(SELECT 1 FROM customers) AND NOT EXISTS(SELECT 1 FROM suppliers)
           AND NOT EXISTS(SELECT 1 FROM employees) AND NOT EXISTS(SELECT 1 FROM products)
           AND NOT EXISTS(SELECT 1 FROM manual_expenses)`,
        [business.name,business.address,business.phone,business.invoicePrefix,JSON.stringify([profile]),
         JSON.stringify(seed.shopProfiles),seed.storeName,seed.invoicePrefix,JSON.stringify(seed.productCategories),businessLogo]);
      if(result.rowCount!==1){
        await client.query('ROLLBACK');
        return res.status(409).json({error:'Existing business settings or records detected. No changes made. Use account recovery or contact support.'});
      }
      initialized={...seed,storeName:business.name,address:business.address,phone:business.phone,
        invoicePrefix:business.invoicePrefix,logoUrl:businessLogo,shopProfiles:[profile]};
    }
    const user: UserAccount = {
      id: getUserRecordId(email),
      email, name, role: 'Super Admin',
      passwordHash: await bcrypt.hash(password, 12),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const created=await client.query(
      "INSERT INTO users (id, email, name, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS created_at_exact,updated_at",
      [user.id, user.email, user.name, user.role, user.passwordHash]
    );
    user.createdAt=created.rows[0].created_at_exact;
    user.updatedAt=created.rows[0].updated_at.toISOString();
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    if(initialized)db.settings=initialized;
    db.users = [user];
    return res.status(201).json({ success: true, message: 'Administrator account created. Please sign in.' });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    return res.status(503).json({ error: 'Administrator setup could not be completed; existing data was not reset.' });
  } finally {
    client.release();
  }
});

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const { email, password, shopId } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const ipAddress = getRequestIp(req);
  const loginKey = normalizeLoginKey(String(email), ipAddress);
  const entry = loginAttempts.get(loginKey);
  if (entry && entry.lockUntil > Date.now()) {
    const retryAfterSeconds = Math.ceil((entry.lockUntil - Date.now()) / 1000);
    return res.status(429).json({ error: `Account temporarily locked. Try again in ${retryAfterSeconds}s.` });
  }

  if (entry && entry.lockUntil <= Date.now()) {
    loginAttempts.delete(loginKey);
  }

  const user = db.users.find((entry) => entry.email.toLowerCase() === String(email).toLowerCase());
  if (!user) {
    const current = loginAttempts.get(loginKey) || { failedCount: 0, lockUntil: 0 };
    current.failedCount += 1;
    if (current.failedCount >= LOGIN_ATTEMPT_LIMIT) {
      current.lockUntil = Date.now() + LOGIN_LOCK_WINDOW_MS;
    }
    loginAttempts.set(loginKey, current);
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const validPassword = await bcrypt.compare(String(password), user.passwordHash);
  if (!validPassword) {
    const current = loginAttempts.get(loginKey) || { failedCount: 0, lockUntil: 0 };
    current.failedCount += 1;
    if (current.failedCount >= LOGIN_ATTEMPT_LIMIT) {
      current.lockUntil = Date.now() + LOGIN_LOCK_WINDOW_MS;
    }
    loginAttempts.set(loginKey, current);
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  loginAttempts.delete(loginKey);

  const access = resolveUserShopAccess(toAuthRecordFromUser(user), typeof shopId === 'string' ? shopId : '');
  if ('error' in access) {
    return res.status(access.status).json({ error: access.error });
  }

  const token = await createAuthToken({
    email: user.email,
    name: user.name,
    role: user.role,
    scopedShopId: access.scopedShopId,
    allowedShopIds: access.allowedShopIds,
    fixedShopId: access.fixedShopId,
  });

  res.json({
    token,
    user: {
      email: user.email,
      name: user.name,
      role: user.role,
      scopedShopId: access.scopedShopId,
      allowedShopIds: access.allowedShopIds,
      fixedShopId: access.fixedShopId,
    },
  });
});

// Do not expose registered shop names, phone numbers, addresses or account/shop
// associations to anonymous users. Branch choice is available after login,
// where the authenticated user's shop permissions are enforced.
app.get('/api/public/shops', (_req, res) => {
  res.status(401).json({ error: 'Sign in to view your authorized branches.' });
});


// Local desktop recovery settings are encrypted with a key derived from the
// existing protected runtime secret. Never return SMTP credentials over HTTP.
const localRecoveryFile = path.join(path.dirname(runtimePaths.config), 'ars-email-recovery.enc');
const localRecoverySupported = () => {
  let managedRuntime=false;
  if(runtimePaths.external&&process.platform==='win32'){
    try{managedRuntime=runtimePaths.root.toLowerCase()===installedStartupLocations().runtime.toLowerCase()&&manualBackupMode()==='windows-installed';}catch{return false;}
  }
  return localRecoveryRuntimeAllowed({
    platform:process.platform,windowsPilot:process.env.ARS_WINDOWS_PILOT==='1',
    bootstrapDisabled:process.env.ARS_DISABLE_HTTP_FIRST_ADMIN_SETUP==='true',external:runtimePaths.external,
    production:IS_PRODUCTION,loopback:PORT===3000&&process.env.ARS_LISTEN_HOST==='127.0.0.1',
    managedRuntime,verifiedDesktop:!!desktopCheckpoint||verifiedOperationalRelease,
    operational:!nativeCoordinator&&!recoveryColdStart&&!startupGateHeld&&!shutdownRequested&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!writerHeartbeatRetrying&&!!singleWriterLease
  });
};
const localRecoveryKey = () => createHmac('sha256', JWT_SECRET).update('ARS local email recovery v1').digest();
type LocalRecoveryConfig = {host:string; user:string; pass:string; from:string; businessFrom?:string; secret:string; port:number; secure:boolean};
function readLocalRecovery(): LocalRecoveryConfig | null {
  if (!localRecoverySupported()) return null;
  try {
    const stat=fs.lstatSync(localRecoveryFile);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384) return null;
    const envelope=JSON.parse(fs.readFileSync(localRecoveryFile,'utf8'));
    const decipher=createDecipheriv('aes-256-gcm',localRecoveryKey(),Buffer.from(envelope.iv,'hex'));
    decipher.setAuthTag(Buffer.from(envelope.tag,'hex'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data,'base64')),decipher.final()]).toString('utf8'));
  } catch { return null; }
}
const recoveryConfig = ():LocalRecoveryConfig|null => {
  const local=readLocalRecovery();
  if (local) return validSenderPair(local.from,local.businessFrom)?local:null;
  const host = process.env.EMAIL_SMTP_HOST?.trim();
  const user = process.env.EMAIL_SMTP_USER?.trim();
  const pass = process.env.EMAIL_SMTP_PASS;
  const from = process.env.EMAIL_FROM?.trim() || user;
  const secret = process.env.PASSWORD_RECOVERY_SECRET || '';
  const port = Number(process.env.EMAIL_SMTP_PORT || 587);
  const secure = port === 465 || process.env.EMAIL_SMTP_SECURE === 'true';
  return process.env.PASSWORD_RECOVERY_ENABLED === 'true' && host && user && pass && from && secret.length >= 32 && Number.isInteger(port) && port > 0 && port <= 65535
    ? { host, user, pass, from, secret, port, secure } : null;
};
const recoveryDigest = (secret: string, id: string, code: string) =>
  createHmac('sha256', secret).update(JSON.stringify([id, code])).digest('hex');
// Managed recovery is an owner-only staging operation on the original
// verified installation. A lost/revoked binding is never an SMTP fallback.
const managedRecoveryAllowed=(req:express.Request)=>managedMailActivationAllowed()&&process.env.ARS_MANAGED_MAIL_STAGING_RECOVERY==='true'&&localRecoverySupported()&&backupChangeObservationAllowed()&&!recoveryColdStart&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'');
async function useManagedRecovery(account:UserAccount,connection:Pool|PoolClient=pool){
  if(managedMailStagingSelected()&&account.role==='Super Admin')return true;
  const result=await connection.query("SELECT 1 FROM ars_business_email_owner WHERE id='owner' AND transport='managed' AND (user_id=$1 OR lower(email)=$2)",[account.id,account.email.toLowerCase()]);
  return !!result.rowCount;
}
async function managedRecoveryContext(req:express.Request,account:UserAccount,connection:Pool|PoolClient=pool,lock=false){
  if(!managedRecoveryAllowed(req)||account.role!=='Super Admin')return null;
  const access=resolveUserShopAccess(toAuthRecordFromUser(account),'');
  if('error' in access||access.scopedShopId||access.fixedShopId||(access.allowedShopIds||[]).length)return null;
  const row=(await connection.query("SELECT o.revision,o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email WHERE o.id='owner' AND o.transport='managed' AND o.enabled AND o.verified_at IS NOT NULL AND u.id=$1 AND u.email=$2 AND u.password_hash=$3 AND u.role='Super Admin'"+(lock?' FOR UPDATE OF u,o':''),[account.id,account.email,account.passwordHash])).rows[0];
  if(!row||!accountIdValid(String(row.revision)))return null;
  const database=(await connection.query("SELECT current_database() AS database,system_identifier::text AS system_identifier,(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid FROM pg_catalog.pg_control_system()")).rows[0];
  if(database?.database!=='hardware_pos_ars'||!/^\d+$/.test(database.system_identifier)||!/^\d+$/.test(database.database_oid))return null;
  const owner={revision:String(row.revision),userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),email:String(row.email),role:'Super Admin',enabled:true,verified:true};
  if(!await openEmailDeliveryGuard(runtimePaths.root,owner.revision,database,'managed')||!managedRecoveryAllowed(req))return null;
  const revision=createHash('sha256').update(JSON.stringify(['ARS managed recovery v1',getAuthRevision(account),owner.revision,owner.userCreatedAt,database.database,database.system_identifier,database.database_oid])).digest('hex');
  const secret=createHmac('sha256',JWT_SECRET).update(JSON.stringify(['ARS managed recovery secret v1',revision])).digest('hex');
  return {owner,database,revision,secret};
}
async function openManagedRecovery(req:express.Request,account:UserAccount){
  const context=await managedRecoveryContext(req,account);
  if(!context)return null;
  const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||'');
  const store=createWindowsAccountCredentialStore(process.cwd());
  const client=createManagedMailClient({origin,store,renewalAllowed:()=>managedRecoveryAllowed(req)});
  const bindingStore=createManagedMailBindingStore({root:runtimePaths.root,origin,store,client});
  const selected=await bindingStore.open(context);
  if(!selected||!managedRecoveryAllowed(req))return null;
  return {context,client,binding:selected.binding};
}
let managedRecoveryBusy=false;
async function requestManagedRecovery(req:express.Request,account:UserAccount){
  if(managedRecoveryBusy||!managedRecoveryAllowed(req))return;
  managedRecoveryBusy=true;
  let c:PoolClient|undefined;
  try{
    const opened=await openManagedRecovery(req,account);
    if(!opened)return;
    const {context,binding,client}=opened;
    const code=String(randomInt(0,1000000)).padStart(6,'0'),challengeId=randomUUID();
    const digest=recoveryDigest(context.secret,account.id,code);
    c=await pool.connect();await c.query('BEGIN');await acquireTransactionFence(c);
    await c.query('SELECT pg_advisory_xact_lock($1)',[5412928]);
    const current=await managedRecoveryContext(req,account,c,true);
    if(current?.revision!==context.revision){await c.query('ROLLBACK');return;}
    const result=await c.query("INSERT INTO password_recovery (user_id,digest,auth_revision,expires_at) VALUES ($1,$2,$3,NOW()+INTERVAL '5 minutes') ON CONFLICT (user_id) DO UPDATE SET digest=EXCLUDED.digest,auth_revision=EXCLUDED.auth_revision,expires_at=EXCLUDED.expires_at,attempts=0,requested_at=NOW() WHERE password_recovery.requested_at<NOW()-INTERVAL '5 minutes' RETURNING user_id",[account.id,digest,context.revision]);
    if(result.rowCount)await c.query("INSERT INTO password_recovery_audit (user_id,event) VALUES ($1,'managed_requested')",[account.id]);
    await assertWriterBeforeCommit();await c.query('COMMIT');c.release();c=undefined;
    if(!result.rowCount)return;
    // No outbound call inside the fenced transaction; recheck the precise
    // challenge and current owner immediately before the one delivery attempt.
    const stillCurrent=async()=>{
      if((await managedRecoveryContext(req,account))?.revision!==context.revision)return false;
      const row=await pool.query("SELECT 1 FROM password_recovery WHERE user_id=$1 AND digest=$2 AND auth_revision=$3 AND expires_at>NOW() AND attempts<5",[account.id,digest,context.revision]);
      return row.rowCount===1&&managedRecoveryAllowed(req);
    };
    await client.deliverRecovery({credentialId:binding.credentialId,expectedEmail:binding.email,expectedOwnerId:binding.ownerId,expectedInstallationId:binding.installationId,challengeId,code,stillCurrent});
  }catch{
    if(c)await c.query('ROLLBACK').catch(()=>{});
    // No code, secret, address, or provider response in logs.
  }finally{c?.release();managedRecoveryBusy=false;}
}
const recoveryLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 12, standardHeaders: true, legacyHeaders: false });
app.get('/api/auth/recovery-status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ emailEnabled: !!recoveryConfig() || managedRecoveryAllowed(req), offlineEnabled: localRecoverySupported() && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') });
});
app.post('/api/auth/recovery/request', recoveryLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const config = recoveryConfig();
  if (!config && !managedRecoveryAllowed(req)) return serviceUnavailableBeforeWork(res,'Email recovery is unavailable.');
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254) return res.status(400).json({error:'Enter a valid email address.'});
  const message = { message: 'If this account is eligible, a verification code will be sent.' };
  const account = db.users.find(u => u.email.toLowerCase() === email);
  // Return the same response for missing accounts and cooldowns.
  if (!account) return res.json(message);
  try {
    if(await useManagedRecovery(account)){
      void requestManagedRecovery(req,account);
      return res.json(message);
    }
    if(!config)return res.json(message);
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    const result = await pool.query(`
      INSERT INTO password_recovery (user_id,digest,auth_revision,expires_at)
      VALUES ($1,$2,$3,NOW()+INTERVAL '5 minutes')
      ON CONFLICT (user_id) DO UPDATE SET digest=EXCLUDED.digest,auth_revision=EXCLUDED.auth_revision,
        expires_at=EXCLUDED.expires_at, attempts=0, requested_at=NOW()
      WHERE password_recovery.requested_at < NOW()-INTERVAL '5 minutes'
      RETURNING user_id`, [account.id,recoveryDigest(config.secret,account.id,code),getAuthRevision(account)]);
    if (result.rowCount) {
      await pool.query("INSERT INTO password_recovery_audit (user_id,event) VALUES ($1,'requested')",[account.id]);
      // Never log the code or SMTP credentials. Require TLS even for STARTTLS.
      const transport = nodemailer.createTransport({host:config.host,port:config.port,secure:config.secure,
        requireTLS:!config.secure,auth:{user:config.user,pass:config.pass},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
      // Delivery is intentionally outside the request response; failures fail closed.
      void transport.sendMail({from:senderIdentity(config,'system'),to:account.email,...passwordRecoveryEmail(code)})
        .catch(() => { console.warn('Password recovery email delivery failed.'); });
    }
  } catch { console.warn('Password recovery request could not be processed.'); }
  return res.json(message);
});
app.post('/api/auth/recovery/complete', recoveryLimiter, async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  const config = recoveryConfig();
  if (!config && !managedRecoveryAllowed(req)) return serviceUnavailableBeforeWork(res,'Email recovery is unavailable.');
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || email.length>254 || !/^\d{6}$/.test(code) || password.length<12 || Buffer.byteLength(password,'utf8')>72 || isRejectedLegacyDemoPassword(password) || password!==req.body?.confirmPassword)
    return res.status(400).json({error:'Enter a six-digit code and matching new passwords (at least 12 characters, at most 72 UTF-8 bytes).'});
  const invalid = {error:'Invalid or expired verification code.'};
  const account = db.users.find(u=>u.email.toLowerCase()===email);
  if (!account) return res.status(400).json(invalid);
  let client: PoolClient | undefined;
  try {
    const managed=await useManagedRecovery(account);
    const opened=managed?await openManagedRecovery(req,account):null;
    if(managed?!opened:!config)return res.status(400).json(invalid);
    const revision=opened?.context.revision??getAuthRevision(account);
    const secret=opened?.context.secret??config?.secret;
    if(!secret)return res.status(400).json(invalid);
    client = await pool.connect();
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await client.query('SELECT pg_advisory_xact_lock($1)',[5412928]);
    if(await useManagedRecovery(account,client)!==managed||(managed&&(await managedRecoveryContext(req,account,client,true))?.revision!==revision)){
      await client.query('ROLLBACK');return res.status(400).json(invalid);
    }
    const result = await client.query("SELECT digest,auth_revision FROM password_recovery WHERE user_id=$1 AND expires_at>NOW() AND attempts<5 FOR UPDATE",[account.id]);
    const row = result.rows[0];
    if (!row || row.auth_revision!==revision) {
      await client.query('ROLLBACK'); return res.status(400).json(invalid);
    }
    const expected = Buffer.from(row.digest,'hex'), actual = Buffer.from(recoveryDigest(secret,account.id,code),'hex');
    if (expected.length!==actual.length || !timingSafeEqual(expected,actual)) {
      await client.query('UPDATE password_recovery SET attempts=attempts+1 WHERE user_id=$1',[account.id]);
      await client.query("INSERT INTO password_recovery_audit (user_id,event) VALUES ($1,'invalid_code')",[account.id]);
      await assertWriterBeforeCommit();
      await client.query('COMMIT'); return res.status(400).json(invalid);
    }
    const hash = await bcrypt.hash(password,12);
    const updated = await client.query('UPDATE users SET password_hash=$1,updated_at=NOW() WHERE id=$2 AND email=$3 AND password_hash=$4 AND role=$5 RETURNING id,updated_at',[hash,account.id,account.email,account.passwordHash,account.role]);
    if (!updated.rowCount) { await client.query('ROLLBACK'); return res.status(400).json(invalid); }
    await client.query('UPDATE auth_sessions SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL',[account.id]);
    await client.query('UPDATE password_recovery SET expires_at=NOW(), attempts=5 WHERE user_id=$1',[account.id]);
    await client.query("INSERT INTO password_recovery_audit (user_id,event) VALUES ($1,'completed')",[account.id]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    db.users = db.users.map(u=>u.id===account.id?{...u,passwordHash:hash,updatedAt:new Date(updated.rows[0].updated_at).toISOString()}:u);
    return res.json({message:'Password updated. Sign in with your new password.'});
  } catch {
    if (client) await client.query('ROLLBACK').catch(()=>{});
    return res.status(503).json({error:'Recovery could not be completed. Please try again.'});
  } finally { client?.release(); }
});

// A recovery key is a random 256-bit bearer secret, shown once to its owner.
const offlineRecoveryDigest = (id:string,key:string) =>
  createHmac('sha256',JWT_SECRET).update(JSON.stringify(['offline-owner-v1',id,key])).digest('hex');
const offlineRecoveryLocal = (req:express.Request) => localRecoverySupported() &&
  ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
app.post('/api/auth/offline-recovery/complete', recoveryLimiter, async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  if (!offlineRecoveryLocal(req)) return res.status(403).json({error:'Offline recovery is available only on the local Windows installation.'});
  const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():'';
  const key=typeof req.body?.key==='string'?req.body.key.trim().toLowerCase():'';
  const password=typeof req.body?.password==='string'?req.body.password:'';
  if (!email || email.length>254 || !/^[a-f0-9]{64}$/.test(key) || password.length<12 || Buffer.byteLength(password,'utf8')>72 || isRejectedLegacyDemoPassword(password) || /(change.?me|password|example)/i.test(password) || password!==req.body?.confirmPassword)
    return res.status(400).json({error:'Enter your recovery key and matching valid new passwords.'});
  const invalid={error:'Invalid or previously used recovery key.'};
  const account=db.users.find(u=>u.email.toLowerCase()===email && u.role==='Super Admin');
  if (!account) return res.status(400).json(invalid);
  const access=resolveUserShopAccess(toAuthRecordFromUser(account),'');
  if ('error' in access || access.scopedShopId || access.fixedShopId || (access.allowedShopIds||[]).length) return res.status(400).json(invalid);
  let client:PoolClient|undefined;
  try {
    client=await pool.connect();
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    const result=await client.query('SELECT digest,auth_revision FROM offline_owner_recovery WHERE user_id=$1 AND consumed_at IS NULL FOR UPDATE',[account.id]);
    const row=result.rows[0];
    const expected=Buffer.from(row?.digest||'','hex'),actual=Buffer.from(offlineRecoveryDigest(account.id,key),'hex');
    if (!row || row.auth_revision!==getAuthRevision(account) || expected.length!==actual.length || !timingSafeEqual(expected,actual)) {
      await client.query('ROLLBACK');return res.status(400).json(invalid);
    }
    const hash=await bcrypt.hash(password,12);
    const updated=await client.query('UPDATE users SET password_hash=$1,updated_at=NOW() WHERE id=$2 AND email=$3 AND password_hash=$4 AND role=$5 RETURNING id,updated_at',[hash,account.id,account.email,account.passwordHash,account.role]);
    if (!updated.rowCount) {await client.query('ROLLBACK');return res.status(400).json(invalid);}
    await client.query('UPDATE offline_owner_recovery SET consumed_at=NOW() WHERE user_id=$1',[account.id]);
    await client.query('UPDATE auth_sessions SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL',[account.id]);
    await client.query('UPDATE password_recovery SET expires_at=NOW(), attempts=5 WHERE user_id=$1',[account.id]);
    await client.query("INSERT INTO password_recovery_audit (user_id,event) VALUES ($1,'offline_completed')",[account.id]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    db.users=db.users.map(u=>u.id===account.id?{...u,passwordHash:hash,updatedAt:new Date(updated.rows[0].updated_at).toISOString()}:u);
    return res.json({message:'Password reset. Sign in and generate a new offline recovery key.'});
  } catch {
    if(client) await client.query('ROLLBACK').catch(()=>{});
    return res.status(503).json({error:'Offline recovery could not be completed.'});
  } finally {client?.release();}
});

app.use('/api', requireAuth);

// Re-read a lost JSON reply only in the original authenticated shop and
// session. A miss is never permission to send the transaction again.
app.get('/api/desktop-operation-result',(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  const key=req.get('X-ARS-Delivery');
  const session=(req as AppRequest).authSessionId;
  const {activeShopId}=getActiveShopContext(db,req);
  const saved=desktopCheckpoint&&receiptBuild&&operationId(key)&&operationReplies.get(key,session,activeShopId);
  if(!saved)return res.status(404).json({state:'unconfirmed'});
  return res.status(saved.status).set('X-ARS-Delivery',key!).type('application/json').send(saved.bytes);
});
app.use('/api',(req,res,next)=>{
  const owner=requestScope.getStore(),checkpoint=desktopCheckpoint,writer=singleWriterLease;
  if(!owner?.open||!checkpoint||!writer||!receiptBuild||buildPackage.version!=='1.1.22')return next();
  const route=transactionRoute(req.method,req.path);
  if(!route)return next();
  const auth=req as AppRequest;
  const shop=getActiveShopContext(db,req).activeShopId;
  if(!auth.authUser?.email||!auth.authSessionId||!shop)return res.sendStatus(403);
  const key=req.get('X-ARS-Delivery');
  const healthy=()=>desktopCheckpoint===checkpoint&&singleWriterLease===writer&&databaseWriteHealthy&&
    !interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld;
  const verify=async(work:(client:Client)=>Promise<boolean>)=>{
    if(!healthy())return false;
    const client=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:4000,query_timeout:5000});
    let failed=false;
    client.on('error',()=>{failed=true;});
    try{
      await assertWriterBeforeCommit();
      await client.connect();
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query("SET LOCAL statement_timeout='4s'");
      await checkpoint.verifyDatabase(client);
      const result=await work(client);
      await client.query('ROLLBACK');
      await assertWriterBeforeCommit();
      return result&&!failed&&healthy();
    }finally{await client.end().catch(()=>{});}
  };
  // Preserve the dedicated invoice and draft proof on revision-bound sales.
  if(route==='POST /transactions'&&req.body?.recoveryVersion===1&&req.body.requestId===req.body.draftRevision&&validChequeRequestId(req.body.requestId)){
    owner.verifyCheckout=async(xid,digest)=>{
      const proof=checkpoint.checkoutProof(owner,digest);
      if(!proof)return false;
      return await verify(async client=>{
        const outcome=await inspectCheckoutDisposition(client,proof);
        const status=await client.query('SELECT pg_xact_status($1::xid8) AS status',[xid]);
        return outcome.state==='posted'&&outcome.xid===String(BigInt(xid)%4294967296n)&&status.rows[0]?.status==='committed';
      })&&!!checkpoint.checkoutProof(owner,digest);
    };
    return next();
  }
  let remember;
  try{remember=operationReplies.reserve(key,auth.authSessionId,shop);}
  catch{return res.status(409).json({error:'Submission already received. Check the original result.'});}
  try{
    owner.command=beginDatabaseCommand({input:{route,shop,actor:auth.authUser.email,body:req.body,path:req.originalUrl},
      checkpoint,owner,response:res,admission:mutationAdmission,remember,verify,healthy,
      checking:(value:boolean)=>{verifyingTransaction=value;}});
  }catch(error){desktopCheckpointFailure(error);return res.status(503).json({error:'Cannot bind transaction evidence.'});}
  next();
});

// All current and future backup endpoints share this gate, including archive downloads.
app.use('/api/backup',(req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  if(!canAccessBackup((req as AppRequest).authUser,req.socket.remoteAddress)){
    return res.status(403).json({error:'Backup and recovery require an unrestricted administrator on the database computer.'});
  }
  next();
});

// Read-only, account-incarnation-scoped key for encrypted working copies.
// No draft data enters this endpoint; no caller-selected account or role.
app.get('/api/work-recovery/key',async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store');
 const auth=(req as AppRequest).authUser,session=(req as AppRequest).authSessionId;
 const shop=req.headers['x-shop-id'];
 const account=db.users.find(u=>u.email.toLowerCase()===auth?.email.toLowerCase());
 if(!auth||!account||!session||typeof shop!=='string'||!shop||!db.settings.shopProfiles?.some(s=>s.id===shop)
    ||(auth.scopedShopId&&auth.scopedShopId!==shop)||(auth.fixedShopId&&auth.fixedShopId!==shop)
    ||(auth.allowedShopIds&&!auth.allowedShopIds.includes(shop))||(getUserAllowedShops(account)&&!getUserAllowedShops(account)!.includes(shop))
    ||(getUserFixedShop(account.email)&&getUserFixedShop(account.email)!==shop))return res.sendStatus(403);
 try{
  const result=await pool.query("SELECT u.id,u.created_at FROM users u JOIN auth_sessions s ON s.user_id=u.id WHERE u.id=$1 AND lower(u.email)=$2 AND u.role=$3 AND u.password_hash=$4 AND s.id=$5 AND s.revoked_at IS NULL AND s.expires_at>NOW()",[account.id,auth.email.toLowerCase(),auth.role,account.passwordHash,session]);
  const row=result.rows[0];
  if(result.rowCount!==1||!(row.created_at instanceof Date))return res.sendStatus(403);
  const identity=JSON.stringify(['ARS device work v1',row.id,row.created_at.toISOString(),auth.role,shop]);
  return res.json({key:createHmac('sha256',JWT_SECRET).update(identity).digest('hex')});
 }catch{return res.sendStatus(503);}
});

// Editable drafts have no invoice number or business posting authority.
// Explicit shop required: never fall back to a different shop on bad input.
const invoiceDraftAccess: express.RequestHandler = (req,res,next)=>{
 const auth=(req as AppRequest).authUser;
 const account=db.users.find(u=>u.email.toLowerCase()===auth?.email.toLowerCase());
 const shop=req.headers['x-shop-id'];
 if(!auth||!account||typeof shop!=='string'||!invoiceDraftShopAllowed(shop,auth,db.settings.shopProfiles?.map(s=>s.id)||[],getUserAllowedShops(account),getUserFixedShop(account.email))){
  return res.status(403).json({error:'Invoice draft shop access denied.'});
 }
 res.setHeader('Cache-Control','no-store');
 next();
};
const invoiceDraftScope=async(client:PoolClient,req:express.Request)=>{
 const auth=(req as AppRequest).authUser!;
 const account=db.users.find(u=>u.email.toLowerCase()===auth.email.toLowerCase());
 const session=(req as AppRequest).authSessionId;
 const shop=req.headers['x-shop-id'];
 if(!account||!session||typeof shop!=='string'||!invoiceDraftShopAllowed(shop,auth,db.settings.shopProfiles?.map(s=>s.id)||[],getUserAllowedShops(account),getUserFixedShop(account.email)))return null;
 // Recheck the persisted account and session inside the same fenced transaction.
 // Millisecond precision matches the normalized user model used by legacy saves.
 const q=await client.query("SELECT u.id,u.created_at FROM users u JOIN auth_sessions s ON s.user_id=u.id WHERE u.id=$1 AND lower(u.email)=$2 AND u.role=$3 AND u.password_hash=$4 AND s.id=$5 AND s.revoked_at IS NULL AND s.expires_at>NOW() FOR SHARE OF u,s",[account.id,auth.email.toLowerCase(),auth.role,account.passwordHash,session]);
 const row=q.rows[0];
 if(q.rows.length!==1||!(row.created_at instanceof Date)||!Number.isFinite(row.created_at.getTime()))return null;
 return {ownerId:row.id,ownerCreatedAt:row.created_at.toISOString(),shopId:shop};
};
const runInvoiceDraftOperation=async(req:express.Request,res:express.Response,operation:(client:PoolClient,scope:{ownerId:string;ownerCreatedAt:string;shopId:string})=>Promise<unknown>)=>{
 let client:PoolClient|undefined;
 try{
  client=await pool.connect();
  await client.query('BEGIN');
  await acquireTransactionFence(client);
  const scope=await invoiceDraftScope(client,req);
  if(!scope){await client.query('ROLLBACK');return res.status(403).json({error:'Invoice draft account or shop access changed.'});}
  const result=await operation(client,scope);
  await assertWriterBeforeCommit(); await client.query('COMMIT');
  if((result as {state?:string}|null)?.state==='conflict')return res.status(409).json({error:'Invoice draft changed. Reload the latest revision before saving or discarding.'});
  return res.json(result);
 }catch{
  if(client)await client.query('ROLLBACK').catch(()=>{});
  return res.status(503).json({error:'Invoice draft operation could not be confirmed. Retain your work and check the latest saved revision.'});
 }finally{client?.release();}
};
app.get('/api/invoice-draft',requireRole(['Super Admin','Store Manager','Cashier']),invoiceDraftAccess,async(req,res)=>{
 return runInvoiceDraftOperation(req,res,async(client,scope)=>{
   const held=await heldRevision(client,scope);
   if(held)res.setHeader('X-Held-Invoice',held);
   return readInvoiceDraft(client,scope);
 });
});
app.post('/api/invoice-draft/resolve',requireRole(['Super Admin','Store Manager','Cashier']),invoiceDraftAccess,async(req,res)=>{
 const id=req.body?.requestId;
 if(!validChequeRequestId(id)||Object.keys(req.body).length!==1)return res.status(400).json({error:'Invalid checkout reference.'});
 return runInvoiceDraftOperation(req,res,(client,scope)=>resolvePreparedInvoice(client,scope,id));
});
app.put('/api/invoice-draft',requireRole(['Super Admin','Store Manager','Cashier']),invoiceDraftAccess,async(req,res)=>{
 const body=req.body;
 if(body&&['hold','resume'].includes(body.move)&&validInvoiceDraftRevision(body.expectedRevision)&&Object.keys(body).length===2){
   return runInvoiceDraftOperation(req,res,(client,scope)=>moveInvoiceDraft(client,scope,body.expectedRevision,body.move));
 }
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['draft','expectedRevision','prepareCheckout'].includes(k))||(body.prepareCheckout!==undefined&&body.prepareCheckout!==true)||(body.expectedRevision!==null&&!validInvoiceDraftRevision(body.expectedRevision)))return res.status(400).json({error:'Expected draft revision and editable invoice required.'});
 let draft:ReturnType<typeof parseEditableInvoiceDraft>;
 try{draft=parseEditableInvoiceDraft(body.draft);}catch{return res.status(400).json({error:'Invalid editable invoice draft. Submitted transactions cannot be saved as drafts.'});}
 return runInvoiceDraftOperation(req,res,(client,scope)=>saveInvoiceDraft(client,scope,draft,body.expectedRevision,body.prepareCheckout===true));
});
app.delete('/api/invoice-draft',requireRole(['Super Admin','Store Manager','Cashier']),invoiceDraftAccess,async(req,res)=>{
 const body=req.body;
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='expectedRevision')||!validInvoiceDraftRevision(body.expectedRevision))return res.status(400).json({error:'Exact draft revision required for discard.'});
 return runInvoiceDraftOperation(req,res,(client,scope)=>discardInvoiceDraft(client,scope,body.expectedRevision));
});

const requireLocalRecoveryOwner: express.RequestHandler = (req,res,next) => {
  const auth=(req as AppRequest).authUser;
  if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') ||
      !auth || auth.role!=='Super Admin' || auth.scopedShopId || auth.fixedShopId || (auth.allowedShopIds||[]).length)
    return res.status(403).json({error:'Recovery configuration requires a local unrestricted administrator.'});
  if(!localRecoverySupported())return res.status(403).json({error:'Recovery settings require a verified, operational Windows installation. Check system readiness and try again.'});
  res.setHeader('Cache-Control','no-store');
  next();
};
app.get('/api/admin/offline-recovery',requireLocalRecoveryOwner,async(req,res)=>{
  const account=db.users.find(u=>u.email.toLowerCase()===(req as AppRequest).authUser!.email.toLowerCase());
  if(!account)return res.status(403).json({error:'Account unavailable.'});
  try {
    const result=await pool.query('SELECT issued_at,auth_revision FROM offline_owner_recovery WHERE user_id=$1 AND consumed_at IS NULL',[account.id]);
    return res.json({active:result.rows[0]?.auth_revision===getAuthRevision(account)});
  } catch {return res.status(503).json({error:'Recovery status unavailable.'});}
});
app.post('/api/admin/offline-recovery',requireLocalRecoveryOwner,recoveryLimiter,async(req,res)=>{
  const account=db.users.find(u=>u.email.toLowerCase()===(req as AppRequest).authUser!.email.toLowerCase());
  const password=typeof req.body?.currentPassword==='string'?req.body.currentPassword:'';
  if(!account || !password || password.length>128 || !await bcrypt.compare(password,account.passwordHash))return res.status(401).json({error:'Current administrator password is incorrect.'});
  const key=randomBytes(32).toString('hex');
  let client:PoolClient|undefined;
  try{
    client=await pool.connect();
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    const current=await client.query('SELECT id FROM users WHERE id=$1 AND email=$2 AND password_hash=$3 AND role=$4 FOR UPDATE',[account.id,account.email,account.passwordHash,account.role]);
    if(!current.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'Account changed. Sign in again.'});}
    await client.query('INSERT INTO offline_owner_recovery (user_id,digest,auth_revision) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET digest=EXCLUDED.digest,auth_revision=EXCLUDED.auth_revision,issued_at=NOW(),consumed_at=NULL',[account.id,offlineRecoveryDigest(account.id,key),getAuthRevision(account)]);
    await client.query("INSERT INTO password_recovery_audit (user_id,event) VALUES ($1,'offline_issued')",[account.id]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    return res.json({key,message:'Store this key securely offline. It will not be shown again. Any previous key is invalid.'});
  }catch{
    if(client)await client.query('ROLLBACK').catch(()=>{});
    return res.status(503).json({error:'Recovery key could not be issued.'});
  }finally{client?.release();}
});
app.get('/api/admin/email-recovery', requireLocalRecoveryOwner, (_req,res) => {
  const local=readLocalRecovery();
  res.json({configured:!!recoveryConfig(),localConfigured:!!local,businessSender:local?.businessFrom||'',separateSenders:!!local?.businessFrom});
});
app.post('/api/admin/email-recovery', requireLocalRecoveryOwner, recoveryLimiter, async (req,res) => {
  const previous=readLocalRecovery();
  const rotate=req.body?.rotate===true;
  if (rotate ? !previous : (fs.existsSync(localRecoveryFile) || recoveryConfig()))
    return res.status(409).json({error:'Recovery configuration changed or is managed externally. Existing settings have been retained.'});
  const auth=(req as AppRequest).authUser!;
  const account=db.users.find(u=>u.email.toLowerCase()===auth.email.toLowerCase());
  const currentPassword=typeof req.body?.currentPassword==='string'?req.body.currentPassword:'';
  if (!account || !currentPassword || currentPassword.length>128 || !await bcrypt.compare(currentPassword,account.passwordHash))
    return res.status(401).json({error:'Current administrator password is incorrect.'});
  const user=typeof req.body?.username==='string'?req.body.username.trim():'';
  const pass=typeof req.body?.smtpKey==='string'?req.body.smtpKey:'';
  const from=typeof req.body?.sender==='string'?req.body.sender.trim():'';
  if (!user || user.length>254 || /[\r\n]/.test(user) || !pass || pass.length>1024 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from) || from.length>254)
    return res.status(400).json({error:'Enter a valid Brevo SMTP username, key and verified sender email.'});
  const businessFrom=req.body?.businessSender===undefined?'':typeof req.body.businessSender==='string'?req.body.businessSender.trim():null;
  if(businessFrom===null||!validSenderPair(from,businessFrom))return res.status(400).json({error:'Enter distinct verified system and business sender addresses, or leave the optional business sender empty.'});
  // A legacy client cannot silently remove a configured business identity.
  if(previous?.businessFrom&&req.body?.businessSender===undefined)return res.status(409).json({error:'Review both sender identities using the current account settings.'});
  const config={host:'smtp-relay.brevo.com',port:587,secure:false,user,pass,from,...(businessFrom?{businessFrom}:{}),secret:randomBytes(48).toString('hex')};
  const transport=nodemailer.createTransport({host:config.host,port:config.port,secure:false,requireTLS:true,auth:{user,pass},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
  try {
    await transport.verify();
    const systemTest=await transport.sendMail({from:senderIdentity(config,'system'),to:account.email,...recoveryConnectionTestEmail()});
    if(!systemTest.accepted.some(value=>String(value).toLowerCase()===account.email.toLowerCase()))throw Error('System sender not accepted.');
    if(businessFrom){
      const businessTest=await transport.sendMail({from:senderIdentity(config,'business'),to:account.email,...recoveryConnectionTestEmail()});
      if(!businessTest.accepted.some(value=>String(value).toLowerCase()===account.email.toLowerCase()))throw Error('Business sender not accepted.');
    }
   } catch {
     // Neither new nor replacement settings have been saved. Mail test
     // acceptance is uncertain, but no settings mutation is pending.
     res.status(502);
     mutationAdmission.confirmEmailSetupTestFailure(res);
     return res.json({error:'Brevo connection or test delivery failed. Check your SMTP key and verified sender.'});
   }
  finally { transport.close(); }
  if (req.aborted || res.destroyed) return;
  if(!localRecoverySupported())return res.status(503).json({error:'Installed recovery protection changed during the connection test. No settings saved.'});
  try {
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',localRecoveryKey(),iv);
    const data=Buffer.concat([cipher.update(JSON.stringify(config),'utf8'),cipher.final()]);
    const envelope=JSON.stringify({iv:iv.toString('hex'),tag:cipher.getAuthTag().toString('hex'),data:data.toString('base64')});
    if (!rotate) {
      fs.writeFileSync(localRecoveryFile,envelope,{flag:'wx',mode:0o600});
    } else {
      // Rotate only after the replacement credentials pass a real delivery test.
      // Preserve the old file on any failed verification or failed rename.
      const observed=readLocalRecovery();
      if (!observed || JSON.stringify(observed)!==JSON.stringify(previous)) return res.status(409).json({error:'Recovery settings changed. Retry configuration.'});
      const temporary=localRecoveryFile+'.'+randomUUID()+'.tmp';
      try {
        fs.writeFileSync(temporary,envelope,{flag:'wx',mode:0o600});
        fs.renameSync(temporary,localRecoveryFile);
      } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    }
    return res.json({configured:true,businessSender:businessFrom,separateSenders:!!businessFrom,message:businessFrom?'Both sender test emails accepted; email recovery enabled.':'Test email accepted and recovery enabled.'});
  } catch { return res.status(503).json({error:'Could not securely save recovery settings. Existing files have been retained.'}); }
});


// Owner notification enrollment is separate from local login. An offline
// installation must not be locked out by a third-party mail outage.
const requireBusinessEmailOwner:express.RequestHandler=(req,res,next)=>{
 const auth=(req as AppRequest).authUser;
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')||!auth||auth.role!=='Super Admin'||auth.scopedShopId||auth.fixedShopId||(auth.allowedShopIds||[]).length)return res.status(403).json({error:'Local unrestricted administrator required.'});
 res.setHeader('Cache-Control','no-store');next();
};
// This TEST entitlement is informational. Never gate billing, login or recovery.
app.get('/api/admin/test-subscription',requireRole(['Super Admin']),requireBusinessEmailOwner,requireLocalSetup,async(_req,res)=>{
 try{
  const pilot=pilotActivation();
  return res.json(pilot?await pilot.subscription():{state:'not-enrolled'});
 }catch{return res.status(503).json({state:'unavailable'});}
});
app.post('/api/admin/test-subscription/:operation',requireRole(['Super Admin']),requireBusinessEmailOwner,requireLocalSetup,async(req,res)=>{
 const action=req.params.operation;
 if(!['preview','apply'].includes(action)||!req.is('application/json')||Buffer.byteLength(JSON.stringify(req.body??null))>8704)
  return res.status(400).json({state:'invalid'});
 const {record,expectedSerial}=req.body??{};
 if(typeof expectedSerial!=='string'||!/^[a-f0-9]{32}$/.test(expectedSerial))return res.status(400).json({state:'invalid'});
 try{
  const pilot=pilotActivation();
  if(!pilot)return res.status(409).json({state:'not-enrolled'});
  if(action==='preview'){
   const preview=await pilot.renewal(record,expectedSerial);
   return res.status(preview.state==='preview'?200:422).json(preview);
  }
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   await acquireTransactionFence(client);
   await client.query('SELECT pg_advisory_xact_lock($1)',[5412927]);
   await assertWriterBeforeCommit();
   const result=await pilot.renewal(record,expectedSerial,assertWriterBeforeCommit);
   await assertWriterBeforeCommit();
   await client.query('COMMIT');
   return res.status(result.state==='verified'?200:422).json(result);
  }catch(err){
   await client.query('ROLLBACK').catch(()=>{});
   throw err;
  }finally{client.release();}
 }catch{return res.status(503).json({state:'unavailable'});}
});
// Staging is explicitly configured by the installed host, not the browser.
// Owner consent is independent of each customer verification and hosted grant.
// Never broaden the general activation, recovery or customer feature flags.
function installedTestOwnerProfile(){
 if(!IS_PRODUCTION||process.platform!=='win32'||!runtimePaths.external||!managedMailStagingSelected())return null;
 return testOwnerProfile({env:process.env,version:buildPackage.version,installed:manualBackupMode()==='windows-installed'});
}
let reviewedInvoices:{revision:string;state:string;checkedAt:number}|null=null;
const signupInvoiceApproved=()=>reviewedInvoices?.state==='approved'&&performance.now()-reviewedInvoices.checkedAt<26*3600000&&testMailSetup?.signup()===true&&reviewedInvoices.revision===testMailSetup.id();
const invoiceTest=()=>(!!installedTestOwnerProfile()||signupInvoiceApproved())&&process.env.ARS_LISTEN_HOST==='127.0.0.1'&&!recoveryColdStart;
const invoiceServiceBuild=Object.hasOwn(buildPackage,'arsWindowsInvoiceProtocol');
const invoiceProfile=desktopInvoiceProfile(buildPackage,process.env);
const productionInvoicesReady=()=>!!invoiceProfile&&invoiceProfile.allowed()&&IS_PRODUCTION&&
 process.platform==='win32'&&manualBackupMode()==='windows-installed'&&!recoveryColdStart&&
 !invoiceTest()&&!managedMailStagingSelected()&&!customerEmailHeldStaging();
function saleNotifications(queueOwner:(client:PoolClient,invoice:SalesTransaction)=>Promise<unknown>){
 return async(client:PoolClient,invoice:SalesTransaction)=>{
  await queueOwner(client,invoice);
  if(invoiceProfile){
   if(productionInvoicesReady())await queueProductionInvoiceAtSale(client,invoice,invoiceProfile.scope);
  }else if(invoiceTest()&&!customerEmailHeldStaging())await queueTestInvoiceAtSale(client,invoice);
 };
}
const testServiceBuild=Reflect.get(buildPackage,'arsWindowsTestMailProtocol')==='staging-owner-v1'&&
 !['arsWindowsInvoiceProtocol','arsWindowsRecoveryProtocol','arsWindowsServiceReview','arsProductionWorkersSubdomain'].some(key=>Object.hasOwn(buildPackage,key));
const receiptBuild=testServiceBuild||(Reflect.get(buildPackage,'arsWindowsRecoveryProtocol')==='production-recovery-v1'&&
 Reflect.get(buildPackage,'arsWindowsInvoiceProtocol')==='production-invoices-v1'&&Reflect.get(buildPackage,'arsWindowsPhoneProtocol')==='recovery-only-v1'&&
 !Object.hasOwn(buildPackage,'arsWindowsTestMailProtocol')&&!Object.hasOwn(buildPackage,'arsWindowsServiceReview'));
const managedMailStagingSelected=()=>testServiceBuild&&process.env.ARS_MANAGED_MAIL_STAGING==='true';
const managedMailActivationAllowed=()=>managedMailStagingSelected()&&process.env.ARS_MANAGED_MAIL_STAGING_ACTIVATION==='true';
const managedMailDeliveryAllowed=()=>managedMailActivationAllowed()&&process.env.ARS_MANAGED_MAIL_STAGING_DELIVERY==='true';
let managedRegistrationBusy=false;
const ownerEmailDigest=(id:string,revision:string,code:string)=>createHmac('sha256',JWT_SECRET).update(JSON.stringify(['ARS business email verification v1',id,revision,code])).digest('hex');
const ownerEmailAccount=(req:express.Request)=>db.users.find(u=>u.email.toLowerCase()===(req as AppRequest).authUser?.email.toLowerCase()&&u.role==='Super Admin');
async function currentEmailDeliveryGuard(revision?:string,transport:'smtp'|'managed'='smtp'){
 if(!installedBackupMode()||!databaseWriteHealthy||shutdownRequested||interruptedWriteRequiresReview)return null;
 try{
  if(!revision){const row=(await pool.query("SELECT revision FROM ars_business_email_owner WHERE id='owner' AND enabled AND transport='smtp'")).rows[0];revision=row?.revision;}
  if(!revision)return null;
  return await openEmailDeliveryGuard(runtimePaths.root,revision,await activeBackupIdentity(),transport);
 }catch{return null;}
}
// Detect only the old pg Date round-trip defect. Never accept this relaxed
// predicate as verified ownership: repair requires fresh password, OTP and
// the original non-archive SMTP delivery binding in the same database.
async function precisionRepairOwner(connection:Pick<PoolClient,'query'>,account:{id:string;email:string},lock=false){
 const row=(await connection.query("SELECT o.revision,o.user_created_at::text AS stored_created_at,u.created_at::text AS exact_created_at FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.email=o.email WHERE o.id='owner' AND u.id=$1 AND u.email=$2 AND u.role='Super Admin' AND o.enabled AND o.verified_at IS NOT NULL AND o.transport='smtp' AND o.user_created_at=date_trunc('milliseconds',u.created_at) AND o.user_created_at<u.created_at"+(lock?' FOR UPDATE OF u,o':''),[account.id,account.email])).rows[0];
 return row||null;
}
// Run inside the existing owner advisory transaction lock. Bind the OTP to
// the exact stored owner revision and destination database, never just email.
async function emailReactivationContext(client:PoolClient,account:{id:string;email:string},createdAt:unknown){
 if(!backupChangeObservationAllowed()||!installedBackupMode()||recoveryColdStart)throw Error('Normal installed recovery context required.');
 const owner=(await client.query("SELECT revision FROM ars_business_email_owner WHERE id='owner' AND user_id=$1 AND email=$2 AND user_created_at=$3 AND enabled AND transport='smtp' FOR UPDATE",[account.id,account.email,createdAt])).rows[0];
 const repair=owner?null:await precisionRepairOwner(client,account,true);
 if(!owner&&!repair)throw Error('Original verified business owner required.');
 if(repair&&repair.exact_created_at!==createdAt)throw Error('Original account identity changed.');
 const identity=(await client.query("SELECT current_database() AS database,system_identifier::text AS system_identifier,(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid FROM pg_catalog.pg_control_system()")).rows[0];
 if(identity?.database!=='hardware_pos_ars'||!/^\d+$/.test(identity.system_identifier)||!/^\d+$/.test(identity.database_oid))throw Error('Database identity unavailable.');
 const revision=String((owner||repair).revision);
 if(!accountIdValid(revision))throw Error('Invalid original owner revision.');
 const guard=await openEmailDeliveryGuard(runtimePaths.root,revision,identity);
 if(repair&&!guard)throw Error('Original notification delivery evidence required for precision repair.');
 if(!repair&&guard)throw Error('Automatic delivery is already protected.');
 return {ownerRevision:revision,identity,repair:repair?{storedCreatedAt:String(repair.stored_created_at),exactCreatedAt:String(repair.exact_created_at)}:null};
}
const emailReactivationRevision=(authRevision:string,context:{ownerRevision:string;identity:unknown;repair?:{storedCreatedAt:string;exactCreatedAt:string}|null})=>createHash('sha256').update(JSON.stringify(context.repair?['email-precision-repair-v1',authRevision,context.ownerRevision,context.identity,context.repair]:['email-reactivation-v1',authRevision,context.ownerRevision,context.identity])).digest('hex');
const ownerEmailTransport=(config:LocalRecoveryConfig)=>nodemailer.createTransport({host:config.host,port:config.port,secure:config.secure,requireTLS:!config.secure,auth:{user:config.user,pass:config.pass},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
// The operator profile only selects the pinned staging service. Neither the
// browser nor this route can issue an invitation or approve the business.
// Opt in only in TEST packages. Patch versions must not strand an existing owner.
const testMailSetup=IS_PRODUCTION&&process.platform==='win32'&&runtimePaths.external&&testServiceBuild
 ?installedTestMail(runtimePaths.root,mailOwnerHome(),process.env):null;
let testMailHeld=false;
// A password check is good for just the matching OTP in this login.
let proofHealth:{revision:string;state:string;expiresAt?:number;checkedAt:number}|null=null;
let signupPrompt:{session:string;revision:string;installation:string;challenge:string;expires:number}|null=null;
function canPrepareTestMail(req:express.Request,signup=false){
 return !!testMailSetup&&!testMailHeld&&!managedMailStagingSelected()&&!recoveryConfig()&&
  cloudWizardAvailable(req)&&backupChangeObservationAllowed()&&!recoveryColdStart&&
  runtimePaths.root.toLowerCase()===installedStartupLocations().runtime.toLowerCase()&&(signup?testMailSetup.signupAvailable():testMailSetup.available());
}
app.post('/api/admin/business-email/prepare-test',requireRole(['Super Admin']),requireBusinessEmailOwner,recoveryLimiter,requireLocalSetup,async(req,res)=>{
 if(!testMailSetup||managedRegistrationBusy||req.body?.consent!==true)return res.status(409).json({error:'Managed setup unavailable.'});
 managedRegistrationBusy=true;
 try{
  const account=ownerEmailAccount(req),password=req.body?.currentPassword;
  if(!account||typeof password!=='string'||!password||password.length>128||!await bcrypt.compare(password,account.passwordHash))
   return res.status(401).json({error:'Check the administrator password.'});
  const result=await pool.query("SELECT 1 FROM users WHERE id=$1 AND email=$2 AND password_hash=$3 AND role='Super Admin' AND NOT EXISTS(SELECT 1 FROM ars_business_email_owner) AND NOT EXISTS(SELECT 1 FROM ars_business_email_outbox) AND NOT EXISTS(SELECT 1 FROM ars_business_email_verification)",[account.id,account.email,account.passwordHash]);
  const signup=req.body?.signup===true;
  if(result.rowCount!==1||(signup?!canPrepareTestMail(req,true):!canPrepareTestMail(req)))return res.status(409).json({error:'Review existing mail settings or history before setup.'});
  if(signup)testMailSetup.prepare(true);else testMailSetup.prepare();
  return res.json({prepared:true});
 }catch{return res.status(409).json({error:'Refresh email status and check the installation. Existing settings are retained.'});}
 finally{managedRegistrationBusy=false;}
});
app.get('/api/admin/business-email',requireRole(['Super Admin']),requireBusinessEmailOwner,async(req,res)=>{
 const account=ownerEmailAccount(req);
 if(!account)return res.status(403).json({error:'Account unavailable.'});
 try{
  const result=await pool.query("SELECT o.enabled,o.verified_at,o.revision,o.transport FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email WHERE o.id='owner' AND u.id=$1 AND u.email=$2 AND u.role='Super Admin'",[account.id,account.email]);
  const counts=result.rowCount===1?await pool.query("SELECT j.state,count(*)::integer AS count FROM ars_business_email_outbox j JOIN ars_business_email_owner o ON o.email=j.recipient JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.user_id=$1 AND o.email=$2 GROUP BY j.state",[account.id,account.email]):null;
  const deliveryGuard=result.rows[0]?.enabled===true?await currentEmailDeliveryGuard(result.rows[0].revision,result.rows[0].transport):null;
  const profile=installedTestOwnerProfile();
  const ownerTestAvailable=!!profile?.account(account.email)&&cloudWizardAvailable(req)&&backupChangeObservationAllowed()&&!recoveryColdStart&&!result.rowCount;
  const ownerTestSelected=!!deliveryGuard&&!!profile?.selected({...result.rows[0],email:account.email});
  const precisionCandidate=!result.rowCount&&!managedMailStagingSelected()&&installedBackupMode()&&!recoveryColdStart&&backupChangeObservationAllowed()?await precisionRepairOwner(pool,account):null;
  const precisionRepairRequired=!!precisionCandidate&&!!await currentEmailDeliveryGuard(precisionCandidate.revision);
  const precisionRepairBlocked=!!precisionCandidate&&!precisionRepairRequired;
  const managedSignup=!result.rowCount&&!precisionRepairRequired&&!precisionRepairBlocked&&
   (testMailSetup?.signup()===true||canPrepareTestMail(req,true));
  const ownerProof=testMailSetup?.signup()&&result.rows[0]?.enabled&&result.rows[0]?.revision===testMailSetup?.id()
   ? (proofHealth?.revision===testMailSetup.id()?proofHealth:{state:'pending'}):undefined;
  const invoiceReview=ownerProof&&reviewedInvoices?.revision===testMailSetup?.id()?(reviewedInvoices?.state==='approved'&&!signupInvoiceApproved()?'unconfirmed':reviewedInvoices?.state):undefined;
  const invoiceSetupId=invoiceProfile&&productionInvoicesReady()&&result.rows[0]?.enabled===true&&
   result.rows[0]?.verified_at&&result.rows[0].transport===invoiceProfile.scope.ownerTransport&&result.rows[0].revision===invoiceProfile.scope.originalOwnerRevision
   ?invoiceProfile.scope.setupId:undefined;
  return res.json({notificationsAvailable:!!invoiceSetupId&&!!invoiceProfile?.notificationId,invoiceSetupId,invoiceReview,ownerProof,managedSignup,managedPrepareAvailable:!managedSignup&&!result.rowCount&&canPrepareTestMail(req),managedSetupId:testMailSetup?.id(),email:account.email,verified:result.rowCount===1,precisionRepairRequired,precisionRepairBlocked,enabled:result.rows[0]?.enabled===true,deliveryProtected:!!deliveryGuard,transportConfigured:!managedMailStagingSelected()&&result.rows[0]?.transport!=='managed'&&!!recoveryConfig(),managedStaging:managedMailStagingSelected()||result.rows[0]?.transport==='managed',managedActivated:result.rows[0]?.transport==='managed',managedEnrollmentAvailable:!managedSignup&&managedMailStagingSelected()&&process.env.ARS_MANAGED_MAIL_STAGING_ENROLLMENT==='true'&&!result.rowCount,ownerTestAvailable,managedActivationAvailable:managedMailActivationAllowed()||ownerTestAvailable,managedDeliverySelected:managedMailDeliveryAllowed()||ownerTestSelected,counts:Object.fromEntries((counts?.rows||[]).map(row=>[row.state,row.count]))});
 }catch{return res.status(503).json({error:'Business email status unavailable.'});}
});
app.post('/api/admin/business-email/invoice-setup',requireRole(['Super Admin']),requireBusinessEmailOwner,recoveryLimiter,async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const profile=invoiceProfile,account=ownerEmailAccount(req),password=req.body?.currentPassword;
 if(!profile||!productionInvoicesReady()||!account||!cloudWizardAvailable(req)||!backupChangeObservationAllowed()||
    req.body?.setupId!==profile.scope.setupId||typeof password!=='string'||!password||password.length>128)
  return res.status(403).json({error:'Verified owner and configured invoice installation required.'});
 if(managedRegistrationBusy||manualBackupRunning)return res.status(409).json({error:'Another setup or backup is running.'});
 managedRegistrationBusy=true;
 try{
  const auth=getAuthRevision(account);
  const allowed=()=>{
   const user=ownerEmailAccount(req);
   return !!user&&getAuthRevision(user)===auth&&productionInvoicesReady()&&cloudWizardAvailable(req)&&
    backupChangeObservationAllowed()&&!manualBackupRunning;
  };
  if(!await bcrypt.compare(password,account.passwordHash)||!allowed())throw Error();
  const revision=profile.scope.originalOwnerRevision;
  const readOwner=()=>readProductionInvoiceOwner(pool,profile.scope,account);
  const row=await readOwner();
  if(!row||!allowed())throw Error();
  const database=await activeBackupIdentity(),owner={revision,userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),
   email:String(row.email),role:'Super Admin',enabled:true,verified:true};
  const stillCurrent=async()=>allowed()&&JSON.stringify(await readOwner())===JSON.stringify(row)&&
   JSON.stringify(await activeBackupIdentity())===JSON.stringify(database)&&allowed();
  const store=createWindowsAccountCredentialStore(process.cwd());
  const client=createManagedMailClient({origin:profile.origin,store,renewalAllowed:allowed});
  const result=await invoiceSetupStep({root:runtimePaths.root,profile,owner,database,store,client,stillCurrent,
   clock:async()=>Number((await pool.query('SELECT ceil(extract(epoch FROM clock_timestamp())*1000) AS ms')).rows[0].ms)},req.body);
  if(!await stillCurrent())throw Error();
  return res.json(result);
 }catch{return res.status(409).json({error:'Invoice setup could not be confirmed. Check the administrator password and current setup status before retrying.'});}
 finally{managedRegistrationBusy=false;}
});
app.post('/api/admin/business-email/request',requireRole(['Super Admin']),requireBusinessEmailOwner,recoveryLimiter,async(req,res)=>{
 if(managedMailStagingSelected())return res.status(409).json({error:'Managed staging is selected. SMTP verification is unavailable.'});
 const account=ownerEmailAccount(req),config=recoveryConfig();
 const password=typeof req.body?.currentPassword==='string'?req.body.currentPassword:'';
 if(!account||!validNotificationEmail(account.email)||!password||password.length>128||!await bcrypt.compare(password,account.passwordHash))return res.status(401).json({error:'Current administrator password is incorrect.'});
 if(!config)return serviceUnavailableBeforeWork(res,'Configure the protected email connection first.');
 const reactivate=req.body?.reactivate===true;
 const code=String(randomInt(0,1000000)).padStart(6,'0'),challenge=randomUUID();let revision=getAuthRevision(account);
 let client:PoolClient|undefined;
 try{
  client=await pool.connect();await client.query('BEGIN');await acquireTransactionFence(client);
  await client.query('SELECT pg_advisory_xact_lock($1)',[5412928]);
  const current=await client.query("SELECT id,created_at::text AS created_at FROM users WHERE id=$1 AND email=$2 AND password_hash=$3 AND role='Super Admin' FOR UPDATE",[account.id,account.email,account.passwordHash]);
  if(current.rowCount!==1){await client.query('ROLLBACK');return res.status(409).json({error:'Account changed. Sign in again.'});}
  if(reactivate){revision=emailReactivationRevision(revision,await emailReactivationContext(client,account,current.rows[0].created_at));}
  else{
   const owner=await client.query("SELECT id FROM ars_business_email_owner WHERE id='owner'");
   if(owner.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'An owner email is already registered. Owner transfer requires a separate protected process.'});}
  }
  const result=await client.query("INSERT INTO ars_business_email_verification(id,user_id,user_created_at,email,auth_revision,challenge_id,digest,expires_at) VALUES('owner',$1,$2,$3,$4,$5,$6,NOW()+INTERVAL '10 minutes') ON CONFLICT(id) DO UPDATE SET user_id=EXCLUDED.user_id,user_created_at=EXCLUDED.user_created_at,email=EXCLUDED.email,auth_revision=EXCLUDED.auth_revision,challenge_id=EXCLUDED.challenge_id,digest=EXCLUDED.digest,requested_at=NOW(),expires_at=EXCLUDED.expires_at,attempts=0 WHERE ars_business_email_verification.requested_at<NOW()-INTERVAL '2 minutes' RETURNING id",[account.id,current.rows[0].created_at,account.email,revision,challenge,ownerEmailDigest(challenge,revision,code)]);
  await assertWriterBeforeCommit(); await client.query('COMMIT');
  if(!result.rowCount)return res.status(429).json({error:'Wait two minutes before requesting another code.'});
 }catch{if(client)await client.query('ROLLBACK').catch(()=>{});return res.status(503).json({error:'Verification could not be prepared.'});}
 finally{client?.release();}
 const transport=ownerEmailTransport(config);
 try{
  await transport.sendMail({from:senderIdentity(config,'system'),to:account.email,...ownerVerificationEmail(code)});
  return res.json({challengeId:challenge,message:'Verification email accepted by mail provider.'});
  }catch{
   // The challenge COMMIT above was acknowledged and the client released.
   // SMTP could not confirm delivery; verification is still pending. Only
   // this completed 502 response can settle request activity; database and
   // transport-disconnect safeguards still apply independently.
   res.status(502);
   mutationAdmission.confirmOwnerOtpDeliveryFailure(res);
   return res.json({error:'Email could not be confirmed. Retry after two minutes.'});
  }
 finally{transport.close();}
});
app.post('/api/admin/business-email/verify',requireRole(['Super Admin']),requireBusinessEmailOwner,recoveryLimiter,async(req,res)=>{
 if(managedMailStagingSelected())return res.status(409).json({error:'Managed staging is selected. SMTP verification is unavailable.'});
 const account=ownerEmailAccount(req),config=recoveryConfig();
 const code=typeof req.body?.code==='string'?req.body.code:'',challenge=typeof req.body?.challengeId==='string'?req.body.challengeId:'';
 let ownerRevision:string=randomUUID();const reactivate=req.body?.reactivate===true;
 if(!account||!config||!/^\d{6}$/.test(code)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(challenge))return res.status(400).json({error:'Invalid verification request.'});
 let client:PoolClient|undefined;
 try{
  client=await pool.connect();await client.query('BEGIN');await acquireTransactionFence(client);
  await client.query('SELECT pg_advisory_xact_lock($1)',[5412928]);
  const current=await client.query("SELECT id,created_at::text AS created_at FROM users WHERE id=$1 AND email=$2 AND password_hash=$3 AND role='Super Admin' FOR UPDATE",[account.id,account.email,account.passwordHash]);
  if(current.rowCount!==1){await client.query('ROLLBACK');return res.status(409).json({error:'Account changed. Sign in again.'});}
  const context=reactivate?await emailReactivationContext(client,account,current.rows[0].created_at):null;
  const revision=context?emailReactivationRevision(getAuthRevision(account),context):getAuthRevision(account);
  const record=await client.query("SELECT digest FROM ars_business_email_verification WHERE id='owner' AND user_id=$1 AND user_created_at=$2 AND email=$3 AND auth_revision=$4 AND challenge_id=$5 AND expires_at>NOW() AND attempts<5 FOR UPDATE",[account.id,current.rows[0].created_at,account.email,revision,challenge]);
  if(!record.rowCount){await client.query('ROLLBACK');return res.status(400).json({error:'Code expired or unavailable. Request a new code.'});}
  const expected=ownerEmailDigest(challenge,revision,code);
  const observed=String(record.rows[0].digest);
  if(!/^[0-9a-f]{64}$/.test(observed)||!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(observed,'hex'))){
   await client.query("UPDATE ars_business_email_verification SET attempts=attempts+1 WHERE id='owner' AND challenge_id=$1",[challenge]);await assertWriterBeforeCommit(); await client.query('COMMIT');return res.status(400).json({error:'Incorrect verification code.'});
  }
  if(context){
   if(req.body?.confirmation!=='RESUME NEW NOTIFICATIONS ONLY'){await client.query('ROLLBACK');return res.status(400).json({error:'Confirm that older notifications will be held for review.'});}
   await quarantinePreviousOwnerJobs(client);
   // A precision-only repair on the same proven database retains its original
   // revision and external intent ledger. A crash cannot split publication
   // across the binding file and PostgreSQL. The OTP and quarantine are atomic.
   if(context.repair)ownerRevision=context.ownerRevision;
   const changed=context.repair
    ?await client.query("UPDATE ars_business_email_owner SET revision=$1,verified_at=NOW(),user_created_at=$3 WHERE id='owner' AND revision=$2 AND user_created_at=$4 AND user_id=$5 AND email=$6 AND enabled AND transport='smtp' RETURNING id",[ownerRevision,context.ownerRevision,context.repair.exactCreatedAt,context.repair.storedCreatedAt,account.id,account.email])
    :await client.query("UPDATE ars_business_email_owner SET revision=$1,verified_at=NOW() WHERE id='owner' AND revision=$2 RETURNING id",[ownerRevision,context.ownerRevision]);
   if(changed.rowCount!==1||!backupChangeObservationAllowed())throw Error('Owner protection changed.');
   // File first, then database commit: either matching new evidence or
   // mismatch and pause. Do not activate on incomplete publication.
   if(context.repair){
    if(!await openEmailDeliveryGuard(runtimePaths.root,ownerRevision,context.identity))throw Error('Original notification delivery evidence changed.');
   }else await replaceEmailDeliveryBinding(runtimePaths.root,ownerRevision,context.identity);
  }else{
   const inserted=await client.query("INSERT INTO ars_business_email_owner(id,user_id,user_created_at,email,verified_at,enabled,revision) VALUES('owner',$1,$2,$3,NOW(),TRUE,$4) ON CONFLICT(id) DO NOTHING RETURNING id",[account.id,current.rows[0].created_at,account.email,ownerRevision]);
   if(!inserted.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'An owner email is already registered.'});}
  }
  await client.query("DELETE FROM ars_business_email_verification WHERE id='owner' AND challenge_id=$1",[challenge]);
  await assertWriterBeforeCommit(); await client.query('COMMIT');
 }catch{if(client)await client.query('ROLLBACK').catch(()=>{});return res.status(503).json({error:'Verification could not be completed.'});}
 finally{client?.release();}
 if(reactivate)return res.json({verified:true,enabled:true,reactivated:true,deliveryProtected:!!await currentEmailDeliveryGuard(ownerRevision)});
 // Never create this binding when a restored owner merely signs in.
 // Enrollment alone can create it; failure pauses automatic delivery.
 let deliveryProtected=false;
 if(installedBackupMode()&&databaseWriteHealthy&&!shutdownRequested&&!interruptedWriteRequiresReview){
  try{await createEmailDeliveryBinding(runtimePaths.root,ownerRevision,await activeBackupIdentity());deliveryProtected=true;}catch{/* verified owner remains; automatic sending stays paused */}
 }
 const transport=ownerEmailTransport(config);
 let welcomeAccepted=false;
 try{await transport.sendMail({from:senderIdentity(config,'system'),to:account.email,...registrationEmail({name:account.name,verified:true})});welcomeAccepted=true;}catch{/* Enrollment is already committed. Never undo it or promise delivery. */}
 finally{transport.close();}
 return res.json({verified:true,enabled:true,welcomeAccepted,deliveryProtected});
});

// Activation is a distinct, explicitly enabled operation for an isolated
// fresh installation. Existing SMTP owners and historical jobs cannot migrate here.
app.post('/api/admin/managed-mail-staging/activate',requireRole(['Super Admin']),requireBusinessEmailOwner,recoveryLimiter,async(req,res)=>{
 const profile=installedTestOwnerProfile();
 const activationAllowed=()=>profile?!!installedTestOwnerProfile()&&profile.consent(req.body):managedMailActivationAllowed();
 if(!activationAllowed()||!cloudWizardAvailable(req)||!backupChangeObservationAllowed()||recoveryColdStart)return res.status(403).json({error:'Managed activation staging is unavailable.'});
 if(managedRegistrationBusy)return res.status(409).json({error:'Another registration operation is running.'});
 managedRegistrationBusy=true;
 try{
  const account=ownerEmailAccount(req),password=req.body?.currentPassword;
  if(!account||typeof password!=='string'||!password||password.length>128||!await bcrypt.compare(password,account.passwordHash))return res.status(401).json({error:'Current administrator password is incorrect.'});
  if(req.body?.confirmation!=='ACTIVATE NEW MANAGED NOTIFICATIONS')return res.status(400).json({error:'Confirm managed notification processing.'});
  const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||''),bootstrapId=String(process.env.ARS_MANAGED_MAIL_BOOTSTRAP_ID||'');
  if(!accountIdValid(bootstrapId))throw Error('Trusted staging installation unavailable.');
  if(profile&&!profile.account(account.email))return res.status(403).json({error:'TEST owner mismatch.'});
  const ownerRevision=profile?.revision??bootstrapId;
  const authRevision=getAuthRevision(account);
  const readOwner=async()=>{
   if(!activationAllowed()||!cloudWizardAvailable(req)||!backupChangeObservationAllowed()||recoveryColdStart)return null;
   const latest=ownerEmailAccount(req);
   if(!latest||getAuthRevision(latest)!==authRevision)return null;
   const row=(await pool.query("SELECT id,email,created_at FROM users WHERE id=$1 AND email=$2 AND password_hash=$3 AND role='Super Admin' AND ((NOT EXISTS(SELECT 1 FROM ars_business_email_owner) AND NOT EXISTS(SELECT 1 FROM ars_business_email_outbox) AND NOT EXISTS(SELECT 1 FROM ars_business_email_verification)) OR EXISTS(SELECT 1 FROM ars_business_email_owner o WHERE o.id='owner' AND o.transport='managed' AND o.enabled AND o.revision=$4 AND o.user_id=users.id AND o.user_created_at=users.created_at AND o.email=users.email))",[account.id,account.email,account.passwordHash,ownerRevision])).rows[0];
   return row?{userId:String(row.id),email:String(row.email),userCreatedAt:new Date(row.created_at).toISOString(),role:'Super Admin'}:null;
  };
  const owner=await readOwner();if(!owner)throw Error('Fresh or exact previously activated owner required.');
  const database=await activeBackupIdentity();
  const stillCurrent=async()=>{
   const current=await readOwner();if(!current||current.userId!==owner.userId||current.email!==owner.email||current.userCreatedAt!==owner.userCreatedAt)return false;
   const identity=await activeBackupIdentity();
   return identity.database===database.database&&identity.system_identifier===database.system_identifier&&identity.database_oid===database.database_oid;
  };
  const store=createWindowsAccountCredentialStore(process.cwd()),client=createManagedMailClient({origin,store});
  const registration=createManagedRegistration({origin,bootstrapId,store,client,stillCurrent});
  const bindingStore=createManagedMailBindingStore({root:runtimePaths.root,origin,store,client});
  const checkedRegistration=profile?{async activationProof(input:any){
   const proof=await registration.activationProof(input);
   if(!profile.proof(proof))throw Error('Unexpected TEST installation.');
   return proof;
  }}:registration;
  const result=await activateManagedMail({root:runtimePaths.root,bootstrapId:ownerRevision,owner,database,consent:true,registration:checkedRegistration,bindingStore,stillCurrent,
   publishOwner:async(selected:any,expectedDatabase:any)=>{
    const c=await pool.connect();
    try{
     await c.query('BEGIN');await acquireTransactionFence(c);
     await c.query('SELECT pg_advisory_xact_lock($1)',[5412928]);
     const identity=(await c.query("SELECT current_database() AS database,system_identifier::text AS system_identifier,(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid FROM pg_catalog.pg_control_system()")).rows[0];
     if(identity?.database!==expectedDatabase.database||identity?.system_identifier!==expectedDatabase.system_identifier||identity?.database_oid!==expectedDatabase.database_oid)throw Error('Database identity changed.');
     const user=(await c.query("SELECT id,created_at::text AS created_at FROM users WHERE id=$1 AND email=$2 AND password_hash=$3 AND role='Super Admin' FOR UPDATE",[account.id,account.email,account.passwordHash])).rows[0];
     if(!user||new Date(user.created_at).toISOString()!==selected.userCreatedAt||selected.userId!==account.id||selected.email!==account.email||selected.revision!==ownerRevision)throw Error('Local owner changed.');
     const existing=(await c.query("SELECT user_id,user_created_at,email,revision,transport,enabled FROM ars_business_email_owner WHERE id='owner' FOR UPDATE")).rows[0];
     if(existing){
      if(existing.transport!=='managed'||existing.enabled!==true||existing.revision!==ownerRevision||existing.user_id!==account.id||existing.email!==account.email||new Date(existing.user_created_at).toISOString()!==selected.userCreatedAt)throw Error('Existing enrollment requires protected migration.');
     }else{
      const history=(await c.query("SELECT EXISTS(SELECT 1 FROM ars_business_email_outbox) OR EXISTS(SELECT 1 FROM ars_business_email_verification) AS present")).rows[0];
      if(history?.present!==false)throw Error('Previous notification history requires review.');
      const created=await c.query("INSERT INTO ars_business_email_owner(id,user_id,user_created_at,email,verified_at,enabled,revision,transport) VALUES('owner',$1,$2,$3,NOW(),TRUE,$4,'managed') ON CONFLICT(id) DO NOTHING RETURNING id",[account.id,user.created_at,account.email,ownerRevision]);
      if(created.rowCount!==1)throw Error('Owner publication conflicted.');
      if(!await enqueueManagedWelcome(c,selected,account.name))throw Error('Welcome notification publication conflicted.');
     }
     if(!activationAllowed()||!backupChangeObservationAllowed()||recoveryColdStart)throw Error('Activation admission changed.');
     await assertWriterBeforeCommit();await c.query('COMMIT');return true;
    }catch{await c.query('ROLLBACK').catch(()=>{});return false;}finally{c.release();}
   }});
  return res.json(result);
 }catch{return res.status(409).json({error:'Managed activation could not be confirmed. Retained evidence is not overwritten. Review the same installation before retrying.'});}
 finally{managedRegistrationBusy=false;}
});

// Staging-only registration. No owner row, delivery binding or outbox is
// activated. Restored or existing SMTP owners require a separate cutover.
app.post('/api/admin/managed-mail-staging/invoice-review',requireRole(['Super Admin']),requireBusinessEmailOwner,recoveryLimiter,async(req,res)=>{
 const revision=testMailSetup?.id(),account=ownerEmailAccount(req),password=req.body?.currentPassword;
 if(!revision||!account||managedRegistrationBusy||!testMailSetup?.signup()||req.body?.consent!==true||
    req.body?.confirmation!=='REQUEST CUSTOMER INVOICES ONLY'||!cloudWizardAvailable(req)||recoveryColdStart||
    !backupChangeObservationAllowed()||typeof password!=='string'||!password||password.length>128)
  return res.status(403).json({error:'A verified TEST owner and explicit invoice consent are required.'});
 managedRegistrationBusy=true;
 try{
  const auth=getAuthRevision(account);
  const allowed=()=>{
   const user=ownerEmailAccount(req);
   return !!user&&getAuthRevision(user)===auth&&testMailSetup?.id()===revision&&testMailSetup?.signup()===true&&
    cloudWizardAvailable(req)&&!recoveryColdStart&&backupChangeObservationAllowed();
  };
  if(!await bcrypt.compare(password,account.passwordHash)||!allowed())throw Error();
  const row=(await pool.query(`SELECT o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o
    JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin'
    WHERE o.id='owner' AND o.enabled AND o.transport='managed' AND o.revision=$1 AND u.id=$2 AND u.email=$3 AND u.password_hash=$4`,
    [revision,account.id,account.email,account.passwordHash])).rows[0];
  if(!row||!allowed())throw Error();
  const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||''),store=createWindowsAccountCredentialStore(process.cwd());
  const client=createManagedMailClient({origin,store,renewalAllowed:allowed});
  const database=await activeBackupIdentity();
  const selected=await createManagedMailBindingStore({root:runtimePaths.root,origin,store,client}).open({
   owner:{revision,userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),email:row.email,role:'Super Admin',enabled:true,verified:true},database});
  if(!selected||selected.binding.installationId!==revision||selected.binding.ownerId!=='self_'+revision||!allowed())throw Error();
  if(!await openCustomerDeliveryGuard(runtimePaths.root,revision,database)){
   // Initial settings may predate the invoice device. Never import a
   // verified recipient, consent proof or delivery attempt from the database.
   const history=await pool.query(`SELECT EXISTS(SELECT 1 FROM ars_customer_email_outbox) OR
     EXISTS(SELECT 1 FROM ars_customer_email_attempts) OR EXISTS(SELECT 1 FROM ars_customer_email_verification)
     OR EXISTS(SELECT 1 FROM ars_customer_email_preflight) AS present,
     EXISTS(SELECT 1 FROM ars_customer_email_preferences) AS preferences`);
   const dir=path.join(runtimePaths.root,'customer-email-delivery-evidence');
   const missing=await fs.promises.lstat(dir).then(()=>false,(e:NodeJS.ErrnoException)=>e.code==='ENOENT');
   if(!allowed())throw Error();
   if(!missing||history.rows[0]?.present!==false||
      (history.rows[0]?.preferences!==false&&req.body?.confirmNewMailboxChecks!==true)){
    return res.status(409).json({error:'This PC needs a review of existing customer email records before setup. Keep the records and request a TEST setup review. No invoice request was sent.'});
   }
   if((await client.invoiceReview(selected.binding)).state!=='off')throw Error();
   if(!allowed())throw Error();
   await createCustomerDeliveryBinding(runtimePaths.root,revision,database);
  }
  if(!await openCustomerDeliveryGuard(runtimePaths.root,revision,database)||!allowed())throw Error();
  const result=await client.invoiceReview(selected.binding,true);
  if(!allowed())throw Error();
  reviewedInvoices={revision,state:result.state,checkedAt:performance.now()};
  return res.json({state:result.state});
 }catch{return res.status(409).json({error:'Could not confirm invoice authorization. Check the administrator password, existing customer history and email setup.'});}
 finally{managedRegistrationBusy=false;}
});
app.post('/api/admin/managed-mail-staging/:action',requireRole(['Super Admin']),requireBusinessEmailOwner,recoveryLimiter,async(req,res)=>{
 if(!managedMailStagingSelected()||!cloudWizardAvailable(req)||!backupChangeObservationAllowed()||recoveryColdStart)return res.status(403).json({error:'Managed registration staging is unavailable.'});
 const action=req.params.action;
 if(!['enroll','request','confirm','inspect'].includes(action))return res.status(404).json({error:'Unsupported registration action.'});
 if(managedRegistrationBusy)return res.status(409).json({error:'Another registration operation is running.'});
 managedRegistrationBusy=true;
 try{
  const account=ownerEmailAccount(req),password=req.body?.currentPassword;
  const session=(req as AppRequest).authSessionId;
  const signup=testMailSetup?.signup()===true;
  if(!account||!session)return res.status(403).json({error:'Administrator sign-in required.'});
  if(signup&&action==='enroll')return res.status(409).json({error:'Use the registered email on this installation.'});
  if(signup&&action==='confirm'){
   if(!signupPrompt||signupPrompt.session!==session||signupPrompt.revision!==getAuthRevision(account)||
      signupPrompt.challenge!==req.body?.challengeId||signupPrompt.installation!==testMailSetup?.id()||signupPrompt.expires<=Date.now())
    return res.status(403).json({error:'Verification expired. Request a new code in this session.'});
  }else if(typeof password!=='string'||!password||password.length>128||!await bcrypt.compare(password,account.passwordHash))
   return res.status(401).json({error:'Current administrator password is incorrect.'});
  if((action==='request'||action==='enroll')&&req.body?.consent!==true)return res.status(400).json({error:'Confirm managed email processing before enrollment or requesting a code.'});
  const authRevision=getAuthRevision(account);
  const readOwner=async()=>{
   if(!managedMailStagingSelected()||!cloudWizardAvailable(req)||!backupChangeObservationAllowed()||recoveryColdStart)return null;
   const latest=ownerEmailAccount(req);
   if(!latest||getAuthRevision(latest)!==authRevision)return null;
   const row=(await pool.query("SELECT id,email,created_at FROM users WHERE id=$1 AND email=$2 AND password_hash=$3 AND role='Super Admin' AND NOT EXISTS(SELECT 1 FROM ars_business_email_owner) AND NOT EXISTS(SELECT 1 FROM ars_business_email_outbox) AND NOT EXISTS(SELECT 1 FROM ars_business_email_verification)",[account.id,account.email,account.passwordHash])).rows[0];
   return row?{userId:String(row.id),email:String(row.email),userCreatedAt:new Date(row.created_at).toISOString(),role:'Super Admin'}:null;
  };
  const owner=await readOwner();
  if(!owner)return res.status(409).json({error:'Fresh local administrator required; existing email enrollment or restored notification records need review.'});
  const database=await activeBackupIdentity();
  const stillCurrent=async()=>{
   const current=await readOwner();if(!current||current.userId!==owner.userId||current.email!==owner.email||current.userCreatedAt!==owner.userCreatedAt)return false;
   const identity=await activeBackupIdentity();
   return identity.database===database.database&&identity.system_identifier===database.system_identifier&&identity.database_oid===database.database_oid;
  };
  const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||''),bootstrapId=String(process.env.ARS_MANAGED_MAIL_BOOTSTRAP_ID||'');
  const store=createWindowsAccountCredentialStore(process.cwd()),client=createManagedMailClient({origin,store});
  if(action==='enroll'){
   if(process.env.ARS_MANAGED_MAIL_STAGING_ENROLLMENT!=='true')return res.status(403).json({error:'Invitation enrollment is not enabled for this installation.'});
   const invitation=req.body?.invitation;
   // Do not retain invitation or password in request data beyond this operation.
   if(req.body&&typeof req.body==='object'){delete req.body.invitation;delete req.body.currentPassword;}
   const result=await enrollManagedInstallation({origin,bootstrapId,owner,database,consent:true,invitation,store,client,stillCurrent:async()=>process.env.ARS_MANAGED_MAIL_STAGING_ENROLLMENT==='true'&&await stillCurrent()});
   if(!await stillCurrent())throw Error('Local identity changed.');
   return res.json(result);
  }
  const registration=createManagedRegistration({origin,bootstrapId,store,client,stillCurrent});
  const result=action==='request'?await registration.request({owner,database,consent:true,signup}):action==='confirm'?await registration.confirm({owner,database,challengeId:req.body?.challengeId,code:req.body?.code}):await registration.inspect({owner,database});
  if(!await stillCurrent())throw Error('Local identity changed.');
  if(signup&&action==='request'&&'challengeId' in result&&typeof result.challengeId==='string'){
   signupPrompt={session,revision:authRevision,installation:bootstrapId,challenge:result.challengeId,expires:Date.now()+600000};
  }
  if(signup&&result.state==='verified-staging')signupPrompt=null;
  return res.json(result);
 }catch{return res.status(409).json({error:'Managed registration could not be confirmed. No local notification owner was activated. Check the protected installation and try status review.'});}
 finally{managedRegistrationBusy=false;}
});

// Safe, read-only support snapshot. Requires an active authorized session and
// deliberately excludes credentials, host names, customer records and tokens.
app.get('/api/support/diagnostics', requireRole(['Super Admin', 'Store Manager']), async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  let database = 'unreachable';
  try {
    await pool.query('SELECT 1');
    database = 'reachable';
  } catch {
    // Do not disclose database connection details or internal errors to clients.
  }
  const ready = database === 'reachable' && databaseWriteHealthy && singleWriterLease !== null;
  res.status(ready ? 200 : 503).json({
    service: 'ARS Distributors POS',
    checkedAt: new Date().toISOString(),
    release: String(process.env.ARS_RELEASE_ID || 'not-configured').slice(0, 64),
    environment: NODE_ENV,
    uptimeSeconds: Math.floor((Date.now() - PROCESS_STARTED_AT) / 1000),
    database,
    writes: databaseWriteHealthy && singleWriterLease !== null ? 'enabled' : 'disabled',
    status: ready ? 'ready' : 'degraded',
    // No request headers, account names, shop IDs, database URL or SQL logs.
  });
});


app.post('/api/auth/logout', async (req, res) => {
  const sessionId = (req as AppRequest).authSessionId;
  if (!sessionId) return res.status(401).json({ error: 'No authenticated session.' });
  try {
    await pool.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL', [sessionId]);
    return res.json({ success: true });
  } catch {
    return res.status(503).json({ error: 'Unable to revoke session. Please try again.' });
  }
});

app.get('/api/profile', (req, res) => {
  const authUser = (req as AppRequest).authUser;
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const user = db.users.find((entry) => entry.email.toLowerCase() === authUser.email.toLowerCase());
  if (!user) {
    return res.status(404).json({ error: 'User profile not found' });
  }

  const access = resolveUserShopAccess(toAuthRecordFromUser(user), authUser.scopedShopId || '');
  if ('error' in access) {
    return res.status(access.status).json({ error: access.error });
  }

  return res.json({
    user: {
      email: user.email,
      name: user.name,
      role: user.role,
      scopedShopId: access.scopedShopId,
      allowedShopIds: access.allowedShopIds,
      fixedShopId: access.fixedShopId,
    },
  });
});

app.put('/api/profile', async (req, res) => {
  const authUser = (req as AppRequest).authUser;
  if (!authUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const user = db.users.find((entry) => entry.email.toLowerCase() === authUser.email.toLowerCase());
  if (!user) {
    return res.status(404).json({ error: 'User profile not found' });
  }

  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'email')) {
    return res.status(400).json({ error: 'Email is not editable through profile settings. Use a protected account migration when available.' });
  }

  const requestedName = String(req.body?.name || '').trim();
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  const wantsPasswordChange = currentPassword.length > 0 || newPassword.length > 0;

  if (requestedName && requestedName.length < 2) {
    return res.status(400).json({ error: 'Name must be at least 2 characters' });
  }

  if (wantsPasswordChange) {
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }
    if (newPassword.length < 12 || Buffer.byteLength(newPassword,'utf8') > 72 || isRejectedLegacyDemoPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 12 characters, at most 72 UTF-8 bytes, and not be the default password' });
    }
    const isCurrentValid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isCurrentValid) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }
  }

  const nextUser: UserAccount = {
    ...user,
    name: requestedName || user.name,
    passwordHash: wantsPasswordChange ? bcrypt.hashSync(newPassword, 10) : user.passwordHash,
    updatedAt: new Date().toISOString(),
  };
  try {
    const persisted = await pool.query(
      'UPDATE users SET name = $1, password_hash = $2, updated_at = NOW() WHERE id = $3 RETURNING id',
      [nextUser.name, nextUser.passwordHash, nextUser.id]
    );
    if (!persisted.rowCount) return res.status(404).json({ error: 'User account no longer exists.' });
  } catch (error) {
    return res.status(409).json({ error: 'Unable to update account profile.' });
  }
  db.users = db.users.map((account) => account.id === nextUser.id ? nextUser : account);

  const access = resolveUserShopAccess(toAuthRecordFromUser(user), authUser.scopedShopId || '');
  if ('error' in access) {
    return res.status(access.status).json({ error: access.error });
  }

  const token = await createAuthToken({
    email: user.email,
    name: nextUser.name,
    role: user.role,
    scopedShopId: access.scopedShopId,
    allowedShopIds: access.allowedShopIds,
    fixedShopId: access.fixedShopId,
  });

  return res.json({
    token,
    user: {
      email: user.email,
      name: nextUser.name,
      role: user.role,
      scopedShopId: access.scopedShopId,
      allowedShopIds: access.allowedShopIds,
      fixedShopId: access.fixedShopId,
    },
  });
});

app.get('/api/users', requireRole(['Super Admin']), (_req, res) => {
  res.json({
    users: db.users.map((user) => {
      const access = resolveUserShopAccess(toAuthRecordFromUser(user), '');
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        scopedShopId: access.scopedShopId,
        allowedShopIds: access.allowedShopIds,
        fixedShopId: access.fixedShopId,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      };
    }),
  });
});

app.post('/api/users', requireRole(['Super Admin']), async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  const role = String(req.body?.role || '').trim() as Role;
  const password = String(req.body?.password || '');

  if (!email || !name || !role || !password) {
    return res.status(400).json({ error: 'Email, name, role, and password are required' });
  }
  if (!['Super Admin', 'Store Manager', 'Cashier', 'Inventory Staff'].includes(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }
  if (password.length < 12 || isRejectedLegacyDemoPassword(password)) {
    return res.status(400).json({ error: 'Password must be at least 12 characters and not be the default password' });
  }
  if (db.users.some((user) => user.email.toLowerCase() === email)) {
    return res.status(409).json({ error: 'A user with this email already exists' });
  }

  const newUser: UserAccount = {
    id: getUserRecordId(email),
    email,
    name,
    role,
    passwordHash: bcrypt.hashSync(password, 10),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  try {
    const created=await pool.query(
      "INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,NOW(),NOW()) RETURNING to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS created_at_exact,updated_at",
      [newUser.id, newUser.email, newUser.name, newUser.role, newUser.passwordHash]
    );
    newUser.createdAt=created.rows[0].created_at_exact;
    newUser.updatedAt=created.rows[0].updated_at.toISOString();
  } catch {
    return res.status(409).json({ error: 'Could not create the account. Check whether the email is already registered.' });
  }
  db.users = [...db.users, newUser];

  const access = resolveUserShopAccess(toAuthRecordFromUser(newUser), '');
  return res.status(201).json({
    user: {
      id: newUser.id,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      scopedShopId: access.scopedShopId,
      allowedShopIds: access.allowedShopIds,
      fixedShopId: access.fixedShopId,
      createdAt: newUser.createdAt,
      updatedAt: newUser.updatedAt,
    },
  });
});

app.put('/api/users/:id', requireRole(['Super Admin']), async (req, res) => {
  const { id } = req.params;
  const existing = db.users.find((user) => user.id === id);
  if (!existing) {
    return res.status(404).json({ error: 'User not found' });
  }

  const nextEmail = String(req.body?.email || existing.email).trim().toLowerCase();
  const nextName = String(req.body?.name || existing.name).trim();
  const nextRole = String(req.body?.role || existing.role).trim() as Role;
  const nextPassword = String(req.body?.password || '');

  if (!nextEmail || !nextName || !nextRole) {
    return res.status(400).json({ error: 'Email, name, and role are required' });
  }
  if (!['Super Admin', 'Store Manager', 'Cashier', 'Inventory Staff'].includes(nextRole)) {
    return res.status(400).json({ error: 'Invalid role' });
  }
  if (nextPassword && (nextPassword.length < 12 || isRejectedLegacyDemoPassword(nextPassword))) {
    return res.status(400).json({ error: 'Password must be at least 12 characters and not be the default password' });
  }
  if (db.users.some((user) => user.email.toLowerCase() === nextEmail && user.id !== id)) {
    return res.status(409).json({ error: 'A user with this email already exists' });
  }

  // Administrator email is a login and cloud recovery identity, not a
  // freely editable contact field. A verified migration must coordinate
  // local credentials, notification ownership and the remote owner binding.
  if (existing.role === 'Super Admin' && nextEmail !== existing.email.toLowerCase()) {
    return res.status(409).json({ error: 'Administrator email changes require protected account migration. The original login and recovery identity are unchanged.' });
  }

  const updatedUser: UserAccount = {
    ...existing,
    email: nextEmail,
    name: nextName,
    role: nextRole,
    passwordHash: nextPassword ? bcrypt.hashSync(nextPassword, 10) : existing.passwordHash,
    updatedAt: new Date().toISOString(),
  };

  if (existing.role === 'Super Admin' && nextRole !== 'Super Admin' &&
      db.users.filter((account) => account.role === 'Super Admin').length <= 1) {
    return res.status(409).json({ error: 'Cannot demote the last System Administrator.' });
  }
  try {
    const persisted = await pool.query(
      'UPDATE users SET email = $1, name = $2, role = $3, password_hash = $4, updated_at = NOW() WHERE id = $5 RETURNING id',
      [updatedUser.email, updatedUser.name, updatedUser.role, updatedUser.passwordHash, id]
    );
    if (!persisted.rowCount) return res.status(404).json({ error: 'Account not found in database.' });
  } catch {
    return res.status(409).json({ error: 'Could not update account. Check whether the email is already registered.' });
  }
  db.users = db.users.map((account) => account.id === id ? updatedUser : account);

  const access = resolveUserShopAccess(toAuthRecordFromUser(updatedUser), '');
  return res.json({
    user: {
      id: updatedUser.id,
      email: updatedUser.email,
      name: updatedUser.name,
      role: updatedUser.role,
      scopedShopId: access.scopedShopId,
      allowedShopIds: access.allowedShopIds,
      fixedShopId: access.fixedShopId,
      createdAt: updatedUser.createdAt,
      updatedAt: updatedUser.updatedAt,
    },
  });
});

app.delete('/api/users/:id', requireRole(['Super Admin']), async (req, res) => {
  const { id } = req.params;
  const existing = db.users.find((user) => user.id === id);
  if (!existing) {
    return res.status(404).json({ error: 'User not found' });
  }

  const currentAuthUser = (req as AppRequest).authUser;
  if (currentAuthUser && currentAuthUser.email.toLowerCase() === existing.email.toLowerCase()) {
    return res.status(400).json({ error: 'You cannot delete your own account while signed in' });
  }

  if (existing.role === 'Super Admin' &&
      db.users.filter((account) => account.role === 'Super Admin').length <= 1) {
    return res.status(409).json({ error: 'Cannot delete the last System Administrator.' });
  }
  try {
    const deleted = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
    if (!deleted.rowCount) return res.status(404).json({ error: 'Account not found in database.' });
  } catch {
    return res.status(409).json({ error: 'Could not delete account.' });
  }
  db.users = db.users.filter((account) => account.id !== id);
  return res.json({ ok: true });
});

app.post(
  '/api/uploads/product-image',
  requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']),
  productImageUpload.single('image'),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Image file is required' });
    }
    res.json({ imageUrl: `/uploads/products/${req.file.filename}` });
  }
);

app.post(
  '/api/uploads/shop-logo',
  requireRole(['Super Admin', 'Store Manager']),
  shopLogoUpload.single('image'),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Image file is required' });
    }
    res.json({ imageUrl: `/uploads/shops/${req.file.filename}` });
  }
);

const allowDestructiveAdminTools = !IS_PRODUCTION && process.env.ENABLE_DESTRUCTIVE_ADMIN_TOOLS === 'true';
const requireExplicitDataReset: express.RequestHandler = (req, res, next) => {
  if (!allowDestructiveAdminTools) {
    return res.status(403).json({ error: 'Database reset tools are disabled. Enable only in an isolated non-production environment.' });
  }
  if (req.body?.confirmation !== 'DELETE ALL TEST DATA') {
    return res.status(400).json({ error: 'Explicit confirmation phrase required: DELETE ALL TEST DATA' });
  }
  next();
};

app.post('/api/db/sync-normalized', requireRole(['Super Admin']), requireExplicitDataReset, async (_req, res) => {
  const appStateResult = await pool.query<{ state: DBState }>('SELECT state FROM app_state WHERE id = $1', [DB_STATE_KEY]);
  if (!appStateResult.rowCount || !appStateResult.rows[0]) {
    return res.status(404).json({ error: 'No app_state row found to sync from' });
  }

  const stateToSync = normalizeState(appStateResult.rows[0].state);
  await syncNormalizedFromState(stateToSync);
  db = stateToSync;
  res.json({ success: true, message: 'Normalized tables synced from app_state' });
});

// Raw SQL table browsing is a development-only diagnostic tool, not a business admin feature.
const requireLocalDatabaseDiagnostics: express.RequestHandler = (_req, res, next) => {
  if (IS_PRODUCTION || process.env.ENABLE_DATABASE_DIAGNOSTICS !== 'true') {
    return res.status(403).json({ error: 'Raw database diagnostics are disabled.' });
  }
  next();
};
// Explicit host opt-in: these fixed commands are never supplied by the browser.
let manualBackupRunning = false;
const manualBackupMode = (): 'windows-installed'|'mint-installed'|'legacy'|null => {
  try {
    const url = new URL(process.env.DATABASE_URL || '');
    const config = dotenv.parse(fs.readFileSync(runtimePaths.config));
    if (!['postgresql:','postgres:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||config.DATABASE_URL!==process.env.DATABASE_URL||process.env.ENABLE_LOCAL_BACKUP_UI==='false') return null;
    // Exact installer-generated credentials and endpoint; never infer a container from an arbitrary URL.
    if(process.platform==='win32'&&config.ARS_WINDOWS_PILOT==='1'&&config.ARS_WINDOWS_DB_PASSWORD&&url.hostname==='127.0.0.1'&&url.port==='5433'&&url.username==='ars'&&decodeURIComponent(url.password)===config.ARS_WINDOWS_DB_PASSWORD&&url.pathname==='/hardware_pos_ars'&&!url.search&&!url.hash)return 'windows-installed';
    if(process.platform==='linux'&&!runtimePaths.external&&config.ARS_MINT_DB_PASSWORD&&url.hostname==='127.0.0.1'&&url.port==='5434'&&url.username==='ars'&&decodeURIComponent(url.password)===config.ARS_MINT_DB_PASSWORD&&url.pathname==='/hardware_pos_ars'&&!url.search&&!url.hash)return 'mint-installed';
    if(!runtimePaths.external&&process.env.ENABLE_LOCAL_BACKUP_UI==='true'&&['win32','linux'].includes(process.platform))return 'legacy';
    return null;
  } catch { return null; }
};
if(testMailSetup&&manualBackupMode()==='windows-installed'){
 try{
  if(runtimePaths.root.toLowerCase()===installedStartupLocations().runtime.toLowerCase())testMailSetup.load();
 }catch{testMailHeld=true;console.warn('Retained TEST mail settings require review.');}
}
const manualBackupAvailable=()=>manualBackupMode()!==null;
const installedBackupMode=()=>['windows-installed','mint-installed'].includes(manualBackupMode()||'');
const backupScheduleAvailable=()=>installedBackupMode()||(manualBackupAvailable()&&!runtimePaths.external);
const activeBackupIdentity=async()=>{
 const row=(await pool.query("SELECT current_database() AS database,system_identifier::text AS system_identifier,(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS database_oid FROM pg_catalog.pg_control_system()")).rows[0];
 if(row?.database!=='hardware_pos_ars'||!/^\d+$/.test(row.system_identifier)||!/^\d+$/.test(row.database_oid))throw Error('Installed backup identity unavailable.');
 return row;
};
const installedWindowsBackupArgs=async()=>{
 if(manualBackupMode()!=='windows-installed')return [];
 const identity=await activeBackupIdentity();
 return ['-Container','ars-windows-pilot-postgres','-Database','hardware_pos_ars','-DbUser','ars','-PreserveExistingArchives','-ExpectedSystemIdentifier',identity.system_identifier,'-ExpectedDatabaseOid',identity.database_oid];
};
app.get('/api/backup/local-status', requireRole(['Super Admin']), (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ enabled: manualBackupAvailable(), running: manualBackupRunning, platform: process.platform, mode:manualBackupMode(), scheduleAvailable:backupScheduleAvailable() });
});
const createVerifiedLocalBackup=async()=>{
  const windows = process.platform === 'win32';
  const executable = windows ? 'powershell.exe' : 'python3';
  const identity=manualBackupMode()==='mint-installed'?await activeBackupIdentity():null;
    const args = windows
      ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('scripts/backup-local-postgres.ps1'), '-OutputArchive', ...await installedWindowsBackupArgs()]
      : [path.resolve('scripts/mint/backup.py'),...(identity?['--retain-all','--protected-cluster',identity.system_identifier,identity.database_oid]:[])];
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(executable, args, { cwd: process.cwd(), windowsHide: true, maxBuffer: 1024 * 1024 }, (error, output) => error ? reject(error) : resolve(output));
    });
    const archive = stdout.split(/\r?\n/).find(line => line.startsWith('ARS_ARCHIVE='))?.slice('ARS_ARCHIVE='.length).trim();
    if (!archive || path.relative(backupRoot,path.dirname(path.resolve(archive))) !== '' || !/^ars-[a-z0-9_-]+\.dump$/i.test(path.basename(archive))) throw new Error('Missing verified archive');
    await new Promise<void>((resolve, reject) => {
      execFile(process.execPath, [path.resolve('scripts/verify-backup.mjs'), path.resolve(archive)], { cwd: process.cwd(), windowsHide: true }, error => error ? reject(error) : resolve());
    });

    return {success:true,archive:path.basename(archive),verifiedAt:new Date().toISOString()};
};
app.post('/api/backup/local-run', requireRole(['Super Admin']), async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Local backup button is not enabled on this database host.' });
  if (manualBackupRunning) return res.status(409).json({ error: 'A manual backup is already running.' });
  writerActivityEpoch++;manualBackupRunning=true;
  try{
    // Refuse only before launching the backup process. The native tool
    // still owns its atomic lock check, including races after this check.
    if(installedBackupMode()){
      const refusal=await localBackupRefusal();
      if(refusal)return res.status(409).json({success:false,...refusal});
    }
    res.json(await createVerifiedLocalBackup());
  }
  catch{res.status(500).json({error:'Backup or verification failed. Check Docker and the database host configuration.'});}
  finally{manualBackupRunning=false;}
});

async function localBackupRefusal(){
 try{
  const names=await fs.promises.readdir(backupRoot);
  if(names.some(name=>['.ars-local-backup.lock','.ars-drive-recovery.lock'].includes(name.toLowerCase())))
   return {code:'BACKUP_HELD',error:'Backup not started. A backup or recovery lock exists. Keep the lock and check backup status.'};
  const disk=await fs.promises.statfs(backupRoot);
  if(disk.bavail<=0)return {code:'LOCAL_CAPACITY',error:'Backup not started. No free space on the database computer.'};
 }catch(error){
  // A fresh installation may rely on the native tool to create backups/.
  if((error as NodeJS.ErrnoException).code!=='ENOENT')return {code:'STORAGE_UNAVAILABLE',error:'Backup not started. Check access to the backup folder.'};
 }
 return null;
}

// Only managed archives and their exact companions can be accessed.
const managedBackupName = /^ars-[a-z0-9_-]+-(?:with-uploads|database-only)\.dump$/i;
const backupRoot = runtimePaths.backups;
async function managedBackupFile(name: string) {
  if (!managedBackupName.test(name)) throw new Error('Invalid archive');
  const file = path.join(backupRoot, name);
  const info = await fs.promises.lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Invalid archive');
  return { file, info };
}
async function backupCompanions(name: string) {
  await managedBackupFile(name);
  const names = [name, name + '.sha256'];
  if(name.includes('-v2-')) names.push(name.slice(0,-5)+'.manifest.json',name.slice(0,-5)+'.manifest.json.sha256');
  if (name.endsWith('-with-uploads.dump')) names.push(name.slice(0,-5) + '-uploads.zip', name.slice(0,-5) + '-uploads.zip.sha256');
  for (const member of names) {
    const info = await fs.promises.lstat(path.join(backupRoot, member));
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Invalid backup companion');
  }
  return names;
}
async function verifyManagedBackup(name: string) {
  await backupCompanions(name);
  await new Promise<void>((resolve, reject) => {
    execFile(process.execPath, [path.resolve('scripts/verify-backup.mjs'), path.join(backupRoot, name)], { cwd: process.cwd(), windowsHide: true }, error => error ? reject(error) : resolve());
  });
}
app.get('/api/backup/local-history', requireRole(['Super Admin']), async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Local backup tools are disabled.' });
  try {
    const entries = await fs.promises.readdir(backupRoot).catch(error => {
      if (error.code === 'ENOENT') return [] as string[];
      throw error;
    });
    const backups = [];
    for (const name of entries.filter(name => managedBackupName.test(name))) {
      try {
        const {info} = await managedBackupFile(name);
        let members:string[]=[];
        try { members=await backupCompanions(name); } catch { /* incomplete sets remain visible */ }
        backups.push({name, bytes: info.size, createdAt: info.mtime.toISOString(), complete:members.length>0, members, includesUploads: name.endsWith('-with-uploads.dump')});
      } catch { /* skip non-regular files */ }
    }
    backups.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ backups: backups.slice(0,100) });
  } catch { res.status(500).json({ error: 'Could not read backup history.' }); }
});
app.post('/api/backup/local-verify', requireRole(['Super Admin']), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Local backup tools are disabled.' });
  if (manualBackupRunning) return res.status(409).json({ error: 'Wait until the current backup operation finishes.' });
  writerActivityEpoch++;manualBackupRunning=true;
  try {
    await verifyManagedBackup(String(req.body?.archive || ''));
    res.json({ success: true, verifiedAt: new Date().toISOString() });
  } catch { res.status(400).json({ error: 'Backup set is missing, incomplete or failed checksum verification.' }); }
  finally { manualBackupRunning = false; }
});
app.get('/api/backup/local-download', requireRole(['Super Admin']), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Local backup tools are disabled.' });
  if (manualBackupRunning) return res.status(409).json({ error: 'Wait until the current backup operation finishes.' });
  const name = String(req.query.archive || '');
  const member = String(req.query.member || '');
  writerActivityEpoch++;manualBackupRunning=true;
  try {
    const members = await backupCompanions(name);
    if (!members.includes(member)) return res.status(400).json({ error: 'Invalid backup member.' });
    await verifyManagedBackup(name);
    await new Promise<void>((resolve, reject) => {
      res.download(path.join(backupRoot, member), member, { headers: { 'Cache-Control': 'no-store' } }, error => error ? reject(error) : resolve());
    });
  } catch {
    if (!res.headersSent) res.status(400).json({ error: 'Backup download unavailable or verification failed.' });
    else res.end();
  } finally { manualBackupRunning = false; }
});

// Installed local backups run independently of cloud connectivity. Existing archives
// are preserved until a separately verified retention policy is available.
let lastDailyLocalAttempt=0,lastDailyLocalDay='';
let dailyLocalStatus:{phase:string;day:string;verifiedAt?:string;archive?:string;includesUploads?:boolean}={phase:'not-run',day:''};
async function dailyInstalledLocalBackup(){
 const mode=manualBackupMode();
 if(!mode||mode==='legacy'||manualBackupRunning||shutdownRequested||!databaseWriteHealthy)return;
 const day=reportDay(new Date());
 if(lastDailyLocalDay===day||Date.now()-lastDailyLocalAttempt<20*60*1000)return;
 // This scheduled stage belongs to the current report cycle. Only an
 // independent operation may advance its activity epoch.
 lastDailyLocalAttempt=Date.now();manualBackupRunning=true;
 try{
  const entries=await fs.promises.readdir(backupRoot);
  for(const name of entries.filter(n=>managedBackupName.test(n)).sort().reverse()){
   // Copying a previous day's dump into the folder changes its mtime.
   // Require today's capture as well as a verified, current local file.
   const captured=managedArchiveCaptureTime(name);
   if(captured===null||captured>Date.now()||reportDay(new Date(captured))!==day)continue;
   try{
    const {info}=await managedBackupFile(name);
    if(reportDay(info.mtime)!==day)continue;
    await verifyManagedBackup(name);
    lastDailyLocalDay=day;
    dailyLocalStatus={phase:'verified',day,archive:name,verifiedAt:new Date().toISOString(),includesUploads:name.endsWith('-with-uploads.dump')};
    return;
   }catch{/* keep damaged evidence; try another archive */}
  }
  dailyLocalStatus={phase:'running',day};
  const result=await createVerifiedLocalBackup();lastDailyLocalDay=day;dailyLocalStatus={phase:'verified',day,archive:result.archive,verifiedAt:result.verifiedAt,includesUploads:result.archive.endsWith('-with-uploads.dump')};
 }catch(e){dailyLocalStatus={phase:'failed',day};console.error('Daily installed local backup failed',e);}
 finally{manualBackupRunning=false;}
}
app.get('/api/backup/daily-local-status',requireRole(['Super Admin']),(_req,res)=>{
 res.set('Cache-Control','no-store');res.json({enabled:['windows-installed','mint-installed'].includes(manualBackupMode()||''),...dailyLocalStatus});
});
app.get('/api/backup/storage-health',requireRole(['Super Admin']),async(_req,res)=>{
 res.set('Cache-Control','no-store');
 if(!manualBackupAvailable())return res.status(403).json({error:'Managed backup storage unavailable.'});
 try{
  const stats=await fs.promises.statfs(backupRoot);
  const total=stats.blocks*stats.bsize,available=stats.bavail*stats.bsize;
  if(!Number.isFinite(total)||total<=0||!Number.isFinite(available)||available<0)throw Error('Invalid storage statistics.');
  const names=await fs.promises.readdir(backupRoot);let archiveBytes=0,archiveCount=0;
  for(const name of names){if(!managedBackupName.test(name))continue;try{const {info}=await managedBackupFile(name);archiveBytes+=info.size;archiveCount++;}catch{/* incomplete sets are retained */}}
  const warning=available<1024**3||available/total<0.1;
  const detail=installedBackupMode()?await inspectInstalledBackupStorage(backupRoot):null;
  return res.json({availableBytes:available,totalBytes:total,databaseArchiveBytes:archiveBytes,archiveCount,warning:warning||detail?.capacity.allowed===false,detail});
 }catch{return res.status(503).json({error:'Storage capacity unavailable.'});}
});
// Fixed host commands only; never accept a command, remote name or executable from a request.
const runBackupTool = (file: string, args: string[]) => new Promise<string>((resolve, reject) => {
  execFile(file, args, { cwd: process.cwd(), windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout));
});
async function readCloudRemoteTypes(){
 const {exe,args}=await resolveBackupRcloneArgs(process.cwd());
 return runBackupTool(exe,[...args,'listremotes','--long']);
}
async function readInstalledCloudSchedule(){
 const row=(await pool.query("SELECT enabled FROM ars_installed_cloud_schedule WHERE id='local'")).rows[0];
 return row?.enabled===true;
}
async function readFrequentCloudSchedule(){
 const row=(await pool.query("SELECT enabled,frequent_enabled FROM ars_installed_cloud_schedule WHERE id='local'")).rows[0];
 return row?.enabled===true&&row?.frequent_enabled===true;
}
const backupChangeObservationAllowed=()=>databaseWriteHealthy&&!shutdownRequested&&!interruptedWriteRequiresReview&&!writerHeartbeatRetrying&&!!singleWriterLease&&recoveryBusinessAllowed();
// Explicit decisions only before starting a fresh archive or upload.
// A rejected promise from a tool, lock or writer guard remains a failure.
async function freshCloudCapacity(){
 const storage=await inspectInstalledBackupStorage(backupRoot).catch(()=>null);
 if(!storage)return {code:'STORAGE_UNAVAILABLE',error:'Backup not started. Check access to the backup folder.'};
 if(storage.retention?.held)return {code:'BACKUP_HELD',error:'Backup not started. A backup or recovery lock exists. Check backup status and keep the lock.'};
 if(!storage.capacity.allowed)return {code:'LOCAL_CAPACITY',error:'Backup not started. Check free space on this computer and try again.'};
 const quota=await inspectInstalledCloudQuota(process.cwd(),backupRoot,backupChangeObservationAllowed,()=>shutdownRequested);
 if(shutdownRequested)return {code:'STOPPING',error:'Backup not started. The application is closing.'};
 if(!quota)return {code:'QUOTA_UNAVAILABLE',error:'Backup not started. Check your Google Drive connection and try again.'};
 if(!cloudBackupCapacity(quota,Math.max(64*1024**2,storage.largestSetBytes)).allowed)
  return {code:'DRIVE_CAPACITY',error:'Backup not started. Check available Google Drive storage and try again.'};
 return null;
}
async function installedCloudRun(){
 await assertCloudUploadAllowed();
 // Retry a retained failed upload first. Otherwise create a fresh protected local set.
 let previous:any=null;
 try{previous=JSON.parse(await fs.promises.readFile(path.join(backupRoot,'drive-status.json'),'utf8'));}
 catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 let archive:string;
 let observation:Awaited<ReturnType<typeof observeBusinessBackupChanges>>=null;
 if(previous?.phase==='upload-failed'){
  archive=previous.archive;await verifyManagedBackup(archive);
 }else{
  if(previous&&!['verified','local-failed'].includes(previous.phase))throw Error('Previous cloud operation requires review.');
  // Check the account's actual remaining quota before creating a fresh copy.
  // Failed uploads retain their existing archive and do not create another.
  const refusal=await freshCloudCapacity();
  if(refusal)return refusal;
  // Observation precedes the archive, so writes after it cannot be
  // incorrectly marked as included. Failure never suppresses daily backup.
  observation=await observeBusinessBackupChanges(pool,backupChangeObservationAllowed);
  if(shutdownRequested)return {code:'STOPPING',error:'Backup not started. The application is closing.'};
  if(!backupChangeObservationAllowed())throw Error('Backup protection changed.');
  archive=(await createVerifiedLocalBackup()).archive;
 }
 await runBackupTool(process.execPath,[path.resolve('scripts/drive-backup.mjs'),'--upload-existing',archive]);
 if(observation)try{await retainBusinessBackupBaseline(backupRoot,archive,observation,backupChangeObservationAllowed);}catch{/* optional baseline only */}
}
let lastCloudAttempt=0,lastFrequentCheck=0;
// Only the scheduler's SELECTs use this deferral. Never infer that an
// unavailable schedule is disabled for account setup or recovery. Pool
// release, commit evidence and writer health are tracked independently.
async function scheduledBackupEnabled(frequent=false){
 try{return frequent?await readFrequentCloudSchedule():await readInstalledCloudSchedule();}
 catch{
  console.warn('Scheduled backup deferred. Schedule could not be read.');
  return false;
 }
}
async function dailyInstalledCloudBackup(){
 if(!installedBackupMode()||manualBackupRunning||shutdownRequested||!databaseWriteHealthy||Date.now()-lastCloudAttempt<frequentIntervalMs)return;
 const startEpoch=writerActivityEpoch;
 if(!await scheduledBackupEnabled())return;
 let status:any=null;
 try{
  const file=path.join(backupRoot,'drive-status.json');
  const info=await fs.promises.lstat(file);
  if(!info.isFile()||info.isSymbolicLink()||info.size>65536)return;
  status=JSON.parse(await fs.promises.readFile(file,'utf8'));
  if(status===null)return;
 }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')return;}
 const normal=installedCloudBackupDecision(status);
 if(!normal.run){
  if(normal.reason!=='current'||recoveryColdStart||Date.now()-lastFrequentCheck<frequentIntervalMs||!await scheduledBackupEnabled(true))return;
  lastFrequentCheck=Date.now();
  const attemptCount=await recentCloudAttemptCount(backupRoot);
  if(attemptCount===null||attemptCount>=4)return;
  const change=await inspectBusinessBackupChanges(pool,backupRoot,()=>backupChangeObservationAllowed()&&!manualBackupRunning);
  if(!frequentBackupDecision({enabled:true,status,change,attemptCount}))return;
 }
 // Failed transfer retries retain the original twenty-minute backoff.
 if(normal.reason==='retry'&&Date.now()-lastCloudAttempt<20*60*1000)return;
 // Do not create another full archive when the disk cannot safely accommodate
 // the estimated set. Retrying an existing failed upload needs no new dump.
 if(status?.phase!=='upload-failed'){
  try{const storage=await inspectInstalledBackupStorage(backupRoot);if(!storage.capacity.allowed)return;}catch{return;}
 }
 // Schedule and status reads above yield to the event loop. Recheck all
 // admission conditions after those reads before starting an actual backup.
 if(manualBackupRunning||interruptedWriteRequiresReview||shutdownRequested||!databaseWriteHealthy||writerHeartbeatRetrying||registeredDesktopNeedsWriterCheck()||!recoveryBusinessAllowed())return;
 // A manual backup or schedule change can finish during a storage check.
 // Discard that decision and retry from fresh evidence on the next cycle.
 if(!await scheduledBackupEnabled(!normal.run))return;
 if(startEpoch!==writerActivityEpoch||manualBackupRunning||!backupChangeObservationAllowed()||registeredDesktopNeedsWriterCheck())return;
 // This scheduled stage belongs to the current report cycle. Only an
 // independent operation may advance its activity epoch.
 lastCloudAttempt=Date.now();manualBackupRunning=true;
 try{
  const refusal=await installedCloudRun();
  if(refusal)console.warn('Scheduled cloud backup deferred:',refusal.code);
 }catch(e){console.error('Installed cloud backup failed; retained archive or recovery evidence available.',e);}
 finally{manualBackupRunning=false;}
}
// Fresh connection only: local operator, verified installed host, no replacement.
function cloudWizardAvailable(req:express.Request){
 const auth=(req as AppRequest).authUser;
 return !!auth&&auth.role==='Super Admin'&&!auth.scopedShopId&&!auth.fixedShopId&&!(auth.allowedShopIds||[]).length&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')&&installedBackupMode()&&process.platform==='win32'&&databaseWriteHealthy&&!shutdownRequested&&!interruptedWriteRequiresReview;
}
async function verifiedCloudOwner(req:express.Request){
 const auth=(req as AppRequest).authUser;
 if(!auth||!cloudWizardAvailable(req))return null;
 const result=await pool.query("SELECT o.email,o.revision FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND u.email=$1",[auth.email]);
 const owner=result.rows[0];
 return owner&&validNotificationEmail(owner.email)?{email:String(owner.email),revision:String(owner.revision)}:null;
}
// Cloud identity is optional and never replaces the existing local POS session.
// The deployment origin is configuration, not caller-provided network input.
const recoveryProfile=desktopRecoveryProfile(buildPackage,process.env)??installedTestReconnect(buildPackage,process.env,{
 installed:()=>testServiceBuild&&process.platform==='win32'&&runtimePaths.external&&IS_PRODUCTION&&PORT===3000&&
   !recoveryColdStart&&localRecoverySupported()&&manualBackupMode()==='windows-installed',
 // Existence selects the pinned profile only. Protected reads, the verified
 // owner and the broker still have to agree before reporting a connection.
 hasRegistration:()=>{
  const folder=path.join(installedStartupLocations().state,'account-credentials');
  const stat=fs.lstatSync(folder);
  if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(folder).toLowerCase()!==folder.toLowerCase())return false;
  return fs.readdirSync(folder).some(name=>name.startsWith('device-')&&name.endsWith('.dpapi')&&accountIdValid(name.slice(7,-6)));
 }
});
const accountBrokerOrigin=recoveryProfile?.origin||'';
const accountBrokerEnabled=()=>process.platform==='win32'&&recoveryProfile?.allowed()===true;
const productionPhoneReady=()=>accountBrokerEnabled()&&recoveryProfile?.registeredProductionAllowed?.()===true&&
  IS_PRODUCTION&&runtimePaths.external&&PORT===3000&&manualBackupMode()==='windows-installed';
const registeredRecoveryTest=()=>testServiceBuild&&accountBrokerEnabled()&&recoveryProfile?.registeredTestAllowed()===true||productionPhoneReady();
const accountBrokerLimiter=rateLimit({windowMs:15*60*1000,max:60,standardHeaders:true,legacyHeaders:false});
let accountOperation=false;
const accountPending=new Map<string,{email:string;revision:string;authRevision:string;expiresAt:number;setupSession?:string}>();
// Short-lived advisory selection. After restart the authorized owner can
// repeat discovery using the saved code, without replacing the connection.
let accountRecoveryCandidate:{driveProof:string;stem:string;deviceId:string;email:string;ownerRevision:string;authRevision:string;database:string;expiresAt:number}|null=null;
app.get('/api/admin/cloud-account/maintenance-status',requireRole(['Super Admin']),async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 try{
  const enabled=registeredRecoveryTest()&&cloudWizardAvailable(req)&&!recoveryColdStart&&!manualBackupRunning&&
   backupChangeObservationAllowed()&&!!await verifiedCloudOwner(req)&&!await recoveryOnlyConnection();
  return res.json({enabled:enabled===true,retry:!enabled&&registeredRecoveryTest()&&manualBackupRunning});
 }catch{return res.json({enabled:false,retry:true});}
});
app.get('/api/admin/cloud-account',requireRole(['Super Admin']),requireBusinessEmailOwner,async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(!accountBrokerEnabled())return res.json({available:false,reason:'not-configured'});
 try{
  const owner=await verifiedCloudOwner(req);
  if(!owner||!backupChangeObservationAllowed())return res.json({available:false,reason:'verify-owner'});
  const store=createWindowsAccountCredentialStore(process.cwd(),{nativeDevice:registeredRecoveryTest()}),now=Math.floor(Date.now()/1000);
  const records=await (registeredRecoveryTest()?withDeviceReceipts(store):store).listDevices();
  const readOnlyDrive=await recoveryOnlyConnection();
  const current=await verifiedCloudOwner(req);
  if(!accountBrokerEnabled()||!backupChangeObservationAllowed()||!current||current.email!==owner.email||current.revision!==owner.revision)
   return res.json({available:false,reason:'verify-owner'});
  return res.json({available:true,productionPhone:productionPhoneReady(),registeredRecoveryTest:registeredRecoveryTest(),deviceSetup:registeredRecoveryTest()&&!readOnlyDrive&&!records.some(d=>d.origin===accountBrokerOrigin&&d.email===owner.email.toLowerCase()),readOnlyDrive,email:owner.email,devices:records.filter(d=>d.origin===accountBrokerOrigin&&d.email===owner.email.toLowerCase()&&d.expiresAt>now).map(d=>({deviceId:d.id,expiresAt:d.expiresAt})),pending:[...accountPending].filter(([,p])=>(!p.setupSession||p.setupSession===(req as AppRequest).authSessionId)&&p.email===owner.email&&p.revision===owner.revision&&p.authRevision===getAuthRevision(ownerEmailAccount(req)!)&&p.expiresAt>now).map(([requestId,p])=>({requestId,expiresAt:p.expiresAt,setup:!!p.setupSession}))});
 }catch{return res.status(503).json({error:'Protected account storage unavailable.'});}
});
app.post('/api/admin/cloud-account/:action',requireRole(['Super Admin']),requireBusinessEmailOwner,accountBrokerLimiter,async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(!accountBrokerEnabled()||!backupChangeObservationAllowed()||!cloudWizardAvailable(req))return res.status(403).json({error:'Account connection is unavailable on this computer.'});
 const action=req.params.action;
 const automation=['setup','complete-setup','maintain'].includes(action);
 if(automation&&(!registeredRecoveryTest()||recoveryColdStart||manualBackupRunning||manualBackupMode()!=='windows-installed'))
  return res.status(403).json({error:'Device setup is unavailable on this installation.'});
 if(!['setup','complete-setup','maintain','start','status','approve','inspect','issue','devices','revoke','register-phone','recover-registered','publish-recovery','retry-recovery','connect-recovery','prepare-discovered-recovery'].includes(action))return res.status(404).json({error:'Unsupported account action.'});
 if(accountOperation)return res.status(409).json({error:'Another account operation is running.'});
 accountOperation=true;
 let ownsBackupOperation=false;
 try{
  const account=ownerEmailAccount(req),owner=await verifiedCloudOwner(req);
  if(!account||!owner)return res.status(403).json({error:'Verify the registered administrator email first.'});
  const authRevision=getAuthRevision(account);
  const sessionId=(req as AppRequest).authSessionId;
  const stillCurrent=async()=>{
   if(!sessionId||!accountBrokerEnabled()||!backupChangeObservationAllowed()||!cloudWizardAvailable(req))return false;
   const current=await verifiedCloudOwner(req),user=ownerEmailAccount(req);
   if(!user||user.id!==account.id)return false;
   const session=await pool.query('SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()',[sessionId,user.id]);
   if(session.rowCount!==1)return false;
   return accountBrokerEnabled()&&!!current&&!!user&&current.email===owner.email&&current.revision===owner.revision&&getAuthRevision(user)===authRevision&&backupChangeObservationAllowed()&&cloudWizardAvailable(req);
  };
  if(action!=='status'&&action!=='inspect'&&action!=='maintain'&&action!=='complete-setup'){
   const password=req.body?.currentPassword;
   if(typeof password!=='string'||!password||password.length>128||!await bcrypt.compare(password,account.passwordHash))return res.status(401).json({error:'Current administrator password is incorrect.'});
  }
  if(!await stillCurrent())throw Error('Owner changed.');
  const protectedStore=createWindowsAccountCredentialStore(process.cwd(),{
   nativeDevice:action==='maintain'||(action==='inspect'&&typeof registeredRecoveryTest==='function'&&registeredRecoveryTest())
  });
  const store=registeredRecoveryTest()&&protectedStore.listLeases?withDeviceReceipts(protectedStore):protectedStore;
  const automationAllowed=()=>registeredRecoveryTest()&&!recoveryColdStart&&!manualBackupRunning&&
   !res.destroyed&&manualBackupMode()==='windows-installed'&&backupChangeObservationAllowed()&&cloudWizardAvailable(req);
  const currentDeviceSession=async()=>automationAllowed()&&!await recoveryOnlyConnection()&&await stillCurrent()&&automationAllowed();
  const broker=automation?createAccountBrokerClient({origin:accountBrokerOrigin,store,allowed:automationAllowed,stillCurrent:currentDeviceSession}):
    createAccountBrokerClient({origin:accountBrokerOrigin,store,allowed:accountBrokerEnabled,stillCurrent});
  const now=Math.floor(Date.now()/1000);
  for(const [id,p] of accountPending)if(p.expiresAt<=now)accountPending.delete(id);
  let result:unknown;
  if(action==='maintain'){
   if(Object.keys(req.body||{}).length||!await currentDeviceSession())throw Error('Maintenance unavailable.');
   result=await maintainDevice({store,broker,owner,origin:accountBrokerOrigin,stillCurrent:currentDeviceSession});
  }else if(action==='setup'){
   if(req.body?.confirmSetup!==true||accountPending.size>=8||!await currentDeviceSession())throw Error('Setup unavailable.');
   const records=await store.listDevices();
   if(records.some(d=>d.email===owner.email.toLowerCase()&&d.origin===accountBrokerOrigin))throw Error('Existing computer.');
   const started=await broker.start({setupEmail:owner.email});
   if(!await currentDeviceSession())throw Error('Owner changed.');
   accountPending.set(started.requestId,{email:owner.email,revision:owner.revision,authRevision,expiresAt:started.expiresAt,setupSession:sessionId});
   result=started;
  }else if(action==='complete-setup'){
   const id=req.body?.requestId,p=accountPending.get(id);
   if(!accountIdValid(id)||!p||!p.setupSession||p.setupSession!==sessionId||p.email!==owner.email||p.revision!==owner.revision||
     p.authRevision!==authRevision||p.expiresAt<=now||Object.keys(req.body).length!==1||!await currentDeviceSession())
    throw Error('A fresh owner request is required.');
   // Password and explicit consent were verified at setup. Only finish the
   // same short-lived request and only after independent broker approval.
   const completion=createAccountBrokerClient({origin:accountBrokerOrigin,store,allowed:automationAllowed,
    stillCurrent:async()=>await currentDeviceSession()&&accountPending.get(id)===p&&p.expiresAt>Math.floor(Date.now()/1000)});
   const device=await completion.approve({requestId:id,expectedEmail:owner.email});
   if(!await currentDeviceSession())throw Error('Owner changed.');
   accountPending.delete(id);
   result={deviceId:device.deviceId,expiresAt:device.expiresAt,operationalRecoveryAuthorized:false};
  }else if(action==='register-phone'||action==='recover-registered'){
   const allowed=()=>registeredRecoveryTest()&&localCloudRecoveryAllowed(req)&&cloudWizardAvailable(req)&&backupChangeObservationAllowed()&&!recoveryColdStart;
   const otp=req.body?.otp;
   if(!allowed()||manualBackupRunning||manualBackupMode()!=='windows-installed'||typeof otp!=='string'||!/^\d{6}$/.test(otp))throw Error();
   writerActivityEpoch++;manualBackupRunning=true;ownsBackupOperation=true;
   accountRecoveryCandidate=null;
   if(action==='register-phone'){
    const deviceId=req.body?.deviceId,seed=req.body?.seed;
    if(req.body?.managedCopyConsent!==true||!accountIdValid(deviceId)||typeof seed!=='string'||!/^[A-Z2-7]{32}$/.test(seed)||await recoveryOnlyConnection())throw Error();
    const args={deviceId,expectedEmail:owner.email};
    const assertCurrent=async()=>{
     if(!allowed()||!await stillCurrent())return false;
     await broker.inspectDevice(args);
     return allowed()&&await stillCurrent();
    };
    result=await withVerifiedManagedRecoveryKeys({project:process.cwd(),backupRoot,expectedOwnerEmail:owner.email,assertCurrent,
     work:(keys:{password:string;salt:string;driveAccountId:string})=>broker.enrollRegistered({...args,...keys,seed,otp})});
   }else{
    const requestId=req.body?.requestId,p=accountPending.get(requestId);
    if(!accountIdValid(requestId)||!p||p.setupSession||p.email!==owner.email||p.revision!==owner.revision||p.authRevision!==authRevision||await readInstalledCloudSchedule())throw Error();
    const rescan=await recoveryOnlyConnection();
    if(!rescan&&!(await freshDriveSetupStatus(process.cwd(),backupRoot)).available)throw Error();
    const database=JSON.stringify(await activeBackupIdentity());
    const {keys,check}=await broker.recoverRegistered({requestId,expectedEmail:owner.email,otp});
    accountPending.delete(requestId);
    const current=async()=>allowed()&&await stillCurrent()&&await check()&&!await readInstalledCloudSchedule()&&
     JSON.stringify(await activeBackupIdentity())===database&&allowed();
    if(!await current()||await recoveryOnlyConnection()!==rescan)throw Error();
    if(!rescan)await configureFreshDrive({project:process.cwd(),backupRoot,password:keys.password,salt:keys.salt,
     recoveryOnly:true,expectedOwnerEmail:owner.email,verifyOwnerStillCurrent:stillCurrent,stillAllowed:allowed,
     expectedRecoveryAccountId:keys.driveAccountId,verifyRecoveryStillCurrent:current});
    const proof=await verifyRecoveryDrive(process.cwd(),keys);
    const assertCurrent=async()=>await current()&&await recoveryOnlyConnection();
    const discovery=await discoverAccountRecoveryBackups({listSets:()=>listEncryptedRecoverySets(process.cwd(),backupRoot),assertCurrent});
    if(discovery.state==='authorization-changed'||await verifyRecoveryDrive(process.cwd())!==proof||!await assertCurrent())throw Error();
    result={connected:true,recoveryOnly:true,discovery,operationalRecoveryAuthorized:false};
   }
  }else if(action==='start'){
   if(accountPending.size>=8)return res.status(409).json({error:'Too many pending sign-in requests.'});
   const code=req.body?.enrollmentCode;
   if(code!==undefined&&typeof code!=='string')return res.status(400).json({error:'Invalid enrollment code.'});
   const started=await broker.start({enrollmentCode:code});
   if(!await stillCurrent())throw Error('Owner changed.');
   accountPending.set(started.requestId,{email:owner.email,revision:owner.revision,authRevision,expiresAt:started.expiresAt});
   result=started;
  }else if(action==='status'||action==='approve'){
   const id=req.body?.requestId,p=accountPending.get(id);
   if(!accountIdValid(id)||!p||(p.setupSession&&(action!=='status'||p.setupSession!==sessionId||!registeredRecoveryTest()))||p.email!==owner.email||p.revision!==owner.revision||p.authRevision!==authRevision)return res.status(403).json({error:'Start a new sign-in request.'});
   if(action==='status')result=await broker.status(id);
   else{
    result=await broker.approve({requestId:id,approvalCode:req.body?.approvalCode,expectedEmail:owner.email});
    if(!await stillCurrent())throw Error('Owner changed.');
    accountPending.delete(id);
   }
  }else{
   const id=req.body?.deviceId;
   if(!accountIdValid(id))return res.status(400).json({error:'Invalid device identifier.'});
   if(action==='inspect')result=await broker.inspectDevice({deviceId:id,expectedEmail:owner.email});
   else if(action==='devices'){
    res.setHeader('Cache-Control','no-store');
    result=await broker.listOtherDevices({deviceId:id,expectedEmail:owner.email});
   }
   else if(action==='revoke'){
    const targetDeviceId=req.body?.targetDeviceId;
    if(!accountIdValid(targetDeviceId)||targetDeviceId===id||req.body?.confirmation!=='REVOKE '+targetDeviceId)
     return res.status(400).json({error:'Confirm the full ID of another device.'});
    if(accountRecoveryCandidate?.deviceId===targetDeviceId)accountRecoveryCandidate=null;
    result=await broker.revokeDevice({deviceId:id,expectedEmail:owner.email,targetDeviceId,stillCurrent});
   }
   else if(action==='issue')result=await broker.issueApproval({deviceId:id,expectedEmail:owner.email,requestId:req.body?.requestId});
   else{
    const args={deviceId:id,expectedEmail:owner.email},code=req.body?.recoveryCode;
    if(action!=='retry-recovery'&&action!=='prepare-discovered-recovery'&&(typeof code!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(code)))return res.status(400).json({error:'Enter a valid saved recovery code.'});
    const rescan=action==='connect-recovery'&&req.body?.confirmation==='FIND EXISTING BACKUPS';
    if(!rescan&&req.body?.confirmation!==(action==='prepare-discovered-recovery'?'PREPARE TRUSTED RECOVERY COPY':action==='connect-recovery'?'CONNECT ORIGINAL READ ONLY':'SAVED OFFLINE RECOVERY CODE'))return res.status(400).json({error:'Confirm the protected recovery action.'});
    if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
    writerActivityEpoch++;manualBackupRunning=true;ownsBackupOperation=true;
    const checkDevice=async()=>{
     if(!await stillCurrent())return false;
     try{await broker.inspectDevice(args);return await stillCurrent();}catch{return false;}
    };
    if(!await checkDevice())throw Error('Device authorization changed.');
    if(action==='prepare-discovered-recovery'){
     const candidate=accountRecoveryCandidate;
     if(!candidate||candidate.stem!==req.body?.stem||candidate.deviceId!==id||candidate.email!==owner.email||candidate.ownerRevision!==owner.revision||candidate.authRevision!==authRevision||candidate.expiresAt<=Date.now()||req.body?.trustedBackupConfirmed!==true||manualBackupMode()!=='windows-installed'||recoveryColdStart||!await recoveryOnlyConnection()||JSON.stringify(await activeBackupIdentity())!==candidate.database)return res.status(409).json({error:'The discovered backup selection expired or changed. Review encrypted backups below.'});
     // Consume only this exact selection before work. Interrupted operations
     // retain existing downloaded copies and receipts for the manual workflow.
     accountRecoveryCandidate=null;
     if(await verifyRecoveryDrive(process.cwd())!==candidate.driveProof)throw Error('Recovery connection changed.');
     const allowed=()=>localCloudRecoveryAllowed(req)&&backupChangeObservationAllowed()&&!recoveryColdStart;
     const assertCurrent=async()=>allowed()&&await checkDevice()&&await recoveryOnlyConnection()&&JSON.stringify(await activeBackupIdentity())===candidate.database&&allowed();
     const discovery=await discoverAccountRecoveryBackups({listSets:()=>listEncryptedRecoverySets(process.cwd(),backupRoot),assertCurrent});
     if(discovery.state!=='candidate-found'||discovery.candidate?.stem!==candidate.stem)return res.status(409).json({error:'The newest backup selection changed or is unavailable. Review encrypted backups below; no replacement was made.'});
     if(!allowed()||await verifyRecoveryDrive(process.cwd())!==candidate.driveProof||!await assertCurrent())throw Error('Recovery connection changed.');
     result=await prepareGuidedCloudRecovery({stem:candidate.stem,stillAllowed:allowed,assertCurrent,
      download:(selected:string)=>downloadEncryptedRecoverySet({project:process.cwd(),backupRoot,stem:selected,stillAllowed:allowed}),
      testCopy:(copy:{stem:string;id:string})=>testDownloadedCloudRecovery({backupRoot,stem:copy.stem,id:copy.id,stillAllowed:allowed,validatePackaging:parsePackagingDraft}),
      readReceipt:(copy:{stem:string;id:string},drillId:string)=>readCloudDrillReceipt(backupRoot,copy.stem,copy.id,drillId),
      observeTarget:()=>observeLocalRecoveryTarget(pool,allowed),describeReview:describeRecoveryPreflight});
    }else if(action==='retry-recovery'){
     // The saved envelope is immutable. A lost publication response can
     // be retried, but no new keys are derived or overwritten.
     result=await broker.retryEnvelopePublication(args);
    }else if(action==='publish-recovery'){
     if(await recoveryOnlyConnection())throw Error('Original writable backup connection required.');
     result=await withVerifiedManagedRecoveryKeys({project:process.cwd(),backupRoot,expectedOwnerEmail:owner.email,assertCurrent:checkDevice,work:async(keys:{password:string;salt:string;driveAccountId:string})=>{
      const envelope=await broker.prepareEnvelope({...args,recoveryCode:code,...keys});
      if(!await checkDevice())throw Error('Device authorization changed.');
      return broker.publishEnvelope({...args,envelope,recoveryCode:code});
     }});
    }else{
     accountRecoveryCandidate=null;
     if(await readInstalledCloudSchedule())throw Error('Existing schedule requires review.');
     const existing=await recoveryOnlyConnection();
     if(rescan!==existing)throw Error('Refresh the Drive connection status.');
     if(!existing&&!(await freshDriveSetupStatus(process.cwd(),backupRoot)).available)throw Error('Existing Drive configuration requires review.');
     const database=JSON.stringify(await activeBackupIdentity());
     const keys=await broker.recoverKeys({...args,recoveryCode:code});
     if(!await checkDevice()||await readInstalledCloudSchedule()||await recoveryOnlyConnection()!==existing)throw Error('Device or Drive changed.');
     if(!rescan){
      await configureFreshDrive({project:process.cwd(),backupRoot,password:keys.password,salt:keys.salt,recoveryOnly:true,expectedOwnerEmail:owner.email,verifyOwnerStillCurrent:stillCurrent,stillAllowed:()=>cloudWizardAvailable(req)&&backupChangeObservationAllowed(),expectedRecoveryAccountId:keys.driveAccountId,verifyRecoveryStillCurrent:checkDevice});
     }
     const driveProof=await verifyRecoveryDrive(process.cwd(),keys);
     const selectionCurrent=async()=>await checkDevice()&&await recoveryOnlyConnection()&&
      JSON.stringify(await activeBackupIdentity())===database&&backupChangeObservationAllowed();
     // Discovery is advisory and read-only. A listing failure does not undo
     // the established connection or justify reconfiguring the original keys.
     const discovery=await discoverAccountRecoveryBackups({
      listSets:()=>listEncryptedRecoverySets(process.cwd(),backupRoot),
      assertCurrent:selectionCurrent
     });
     if(discovery.state==='authorization-changed')throw Error('Recovery authorization changed.');
     if(discovery.state==='candidate-found'&&discovery.candidate){
      if(await verifyRecoveryDrive(process.cwd())!==driveProof||!await selectionCurrent())throw Error('Recovery authorization changed.');
      accountRecoveryCandidate={driveProof,stem:discovery.candidate.stem,deviceId:id,email:owner.email,ownerRevision:owner.revision,authRevision,database,expiresAt:Date.now()+5*60*1000};
     }
     result={connected:true,recoveryOnly:true,operationalRecoveryAuthorized:false,discovery};
    }
   }
  }
  if(!await stillCurrent())throw Error('Owner changed.');
  return res.json(result);
 }catch{
  if(action==='setup')return res.status(409).json({error:'Setup unavailable. If this business already has an account, use the existing sign-in option.'});
  if(action==='complete-setup')return res.status(409).json({error:'Approval could not be saved. Refresh the account before starting again.'});
  if(action==='maintain')return res.status(409).json({error:'Renewal unconfirmed. Your current authorization has not been replaced.'});
  if(action==='recover-registered')return res.status(409).json({error:'Recovery unconfirmed. Check the registered account, phone time and Drive status. Start a fresh sign-in and use a new code. After five attempts wait 15 minutes.'});
  if(action==='register-phone')return res.status(409).json({error:'Setup unconfirmed. Check the original verified backup, authorized device and phone time. Keep the authenticator entry. Existing registrations cannot be replaced.'});
  if(action==='connect-recovery')return res.status(409).json({error:'Could not verify the device, recovery code or original Drive. Refresh account status before retrying. Keep the existing files and settings.'});
  return res.status(409).json({error:'Account operation could not be confirmed. Check the connection and registered account, then retry.'});}
 finally{if(ownsBackupOperation)manualBackupRunning=false;accountOperation=false;}
});
app.get('/api/backup/cloud-reconnect',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!cloudWizardAvailable(req))return res.json({available:false,message:'Reconnect on the installed Windows database computer.'});
 return res.json(await managedReconnectStatus(process.cwd()));
});
app.post('/api/backup/cloud-reconnect',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!cloudWizardAvailable(req)||req.body?.confirmation!=='RECONNECT SAME ACCOUNT')return res.status(403).json({error:'Confirm reconnection on the installed Windows database computer.'});
 if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{
  await runDriveAuthorization(res,beginDesktopActivity,(signal:AbortSignal)=>
   reconnectManagedDrive({project:process.cwd(),backupRoot,signal,stillAllowed:()=>cloudWizardAvailable(req)}));
  return res.json({success:true});
 }catch{return res.status(409).json({error:'Reconnection not confirmed. Use the original Google account and retain the last verified local backup. Existing settings were not replaced.'});}
 finally{manualBackupRunning=false;}
});
app.get('/api/backup/cloud-setup',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!cloudWizardAvailable(req))return res.json({available:false,message:'Connect Google Drive on the installed Windows database computer.'});
 try{const status=await freshDriveSetupStatus(process.cwd(),backupRoot);const owner=await verifiedCloudOwner(req);return res.json({...status,verifiedOwnerEmail:owner?.email||null});}
 catch{return res.json({available:false,message:'Backup utility or configuration requires support review.'});}
});
app.post('/api/backup/cloud-setup',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!cloudWizardAvailable(req))return res.status(403).json({error:'Local verified Windows installation required.'});
 if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
 const recoveryOnly=req.body?.confirmation==='RECOVER ORIGINAL BACKUPS';
 if((!recoveryOnly&&req.body?.confirmation!=='SAVED RECOVERY KEYS')||typeof req.body?.password!=='string'||typeof req.body?.salt!=='string'||! /^[a-f0-9]{64}$/.test(req.body.password)||! /^[a-f0-9]{64}$/.test(req.body.salt)||req.body.password===req.body.salt)return res.status(400).json({error:'Save both generated recovery keys before connecting.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{
  if(await readInstalledCloudSchedule())return res.status(409).json({error:'Existing schedule requires review before a fresh connection.'});
  const owner=recoveryOnly?null:await verifiedCloudOwner(req);
  if(!recoveryOnly&&!owner)return res.status(409).json({error:'Verify your registered business email in Business email & notifications before connecting a new Google Drive backup.'});
  await runDriveAuthorization(res,beginDesktopActivity,(signal:AbortSignal)=>
   configureFreshDrive({project:process.cwd(),backupRoot,signal,password:req.body.password,salt:req.body.salt,recoveryOnly,expectedOwnerEmail:owner?.email,verifyOwnerStillCurrent:async()=>{const current=await verifiedCloudOwner(req);return !!owner&&current?.email===owner.email&&current?.revision===owner.revision;},stillAllowed:()=>cloudWizardAvailable(req)}));
  return res.json({success:true});
 }catch{return res.status(409).json({error:'Connection not confirmed. If Google blocked sign-in, close setup and try later. Refresh connection status before retrying.'});}
 finally{manualBackupRunning=false;}
});
function localCloudRecoveryAllowed(req:express.Request){
 const auth=(req as AppRequest).authUser;
 return !!auth&&auth.role==='Super Admin'&&!auth.scopedShopId&&!auth.fixedShopId&&!(auth.allowedShopIds||[]).length&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')&&installedBackupMode()&&!shutdownRequested&&!interruptedWriteRequiresReview&&databaseWriteHealthy&&!writerHeartbeatRetrying&&recoveryBusinessAllowed();
}
app.get('/api/backup/cloud-recovery-sets',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!localCloudRecoveryAllowed(req))return res.status(403).json({error:'Open recovery on the installed database computer.'});
 if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{const sets=await listEncryptedRecoverySets(process.cwd(),backupRoot);if(!localCloudRecoveryAllowed(req))throw Error('Host protection changed.');return res.json({sets,...describeRecoverySets(sets)});}
 catch{return res.status(409).json({error:'Unable to list encrypted backups. Check the connection or retained backup lock.'});}
 finally{manualBackupRunning=false;}
});
app.get('/api/backup/cloud-retention-review',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!localCloudRecoveryAllowed(req)||!await verifiedCloudOwner(req))return res.status(403).json({error:'Retention review requires the verified business owner on the installed computer.'});
 if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{
  const owner=await verifiedCloudOwner(req);
  if(!owner||await recoveryOnlyConnection())throw Error('Normal owner backup connection required.');
  const result=await inspectEncryptedCloudRetention(process.cwd(),backupRoot,()=>localCloudRecoveryAllowed(req));
  const current=await verifiedCloudOwner(req);
  if(!current||current.email!==owner.email||current.revision!==owner.revision||!localCloudRecoveryAllowed(req))throw Error('Owner protection changed.');
  return res.json(result);
 }catch{return res.status(409).json({error:'Retention review unavailable. No backups were deleted.'});}
 finally{manualBackupRunning=false;}
});
// Check an offline kit on the original machine without replacing any keys,
// enrolling a device, scheduling uploads, or opening a recovery request.
app.post('/api/backup/cloud-recovery-check',requireRole(['Super Admin']),requireBusinessEmailOwner,accountBrokerLimiter,async(req,res)=>{
 res.set('Cache-Control','no-store');
 const {mode,currentPassword,deviceId,recoveryCode,password,salt,confirmation}=req.body||{};
 const codeMode=mode==='code';
 const allowed=()=>!res.destroyed&&!recoveryColdStart&&cloudWizardAvailable(req)&&localCloudRecoveryAllowed(req)&&manualBackupMode()==='windows-installed'&&backupChangeObservationAllowed()&&(!codeMode||accountBrokerEnabled());
 if(!allowed()||accountOperation||manualBackupRunning)return res.status(409).json({error:'Use the original Windows backup computer when backup operations are idle.'});
 if(confirmation!=='CHECK SAVED RECOVERY KIT'||typeof currentPassword!=='string'||!currentPassword||currentPassword.length>128||
    (codeMode?(!accountIdValid(deviceId)||typeof recoveryCode!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(recoveryCode)||password!==undefined||salt!==undefined):
     (mode!=='keys'||deviceId!==undefined||recoveryCode!==undefined||typeof password!=='string'||typeof salt!=='string'||password.length!==64||salt.length!==64)))
  return res.status(400).json({error:'Select one saved recovery method and enter the administrator password.'});
 accountOperation=true;writerActivityEpoch++;manualBackupRunning=true;
 try{
  const account=ownerEmailAccount(req),owner=await verifiedCloudOwner(req),sessionId=(req as AppRequest).authSessionId;
  if(!account||!owner||!sessionId||await recoveryOnlyConnection())throw Error('Original owner required.');
  const revision=getAuthRevision(account);
  if(!await bcrypt.compare(currentPassword,account.passwordHash))throw Error('Owner confirmation failed.');
  const stillCurrent=async()=>{
   if(!allowed())return false;
   const session=await pool.query('SELECT 1 FROM auth_sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>NOW()',[sessionId,account.id]);
   const current=await verifiedCloudOwner(req),user=ownerEmailAccount(req);
   return session.rowCount===1&&!!current&&!!user&&user.id===account.id&&getAuthRevision(user)===revision&&current.email===owner.email&&current.revision===owner.revision&&allowed();
  };
  if(!await stillCurrent())throw Error('Owner changed.');
  const codeStore=codeMode?createWindowsAccountCredentialStore(process.cwd()):null;
  const broker=codeMode?createAccountBrokerClient({origin:accountBrokerOrigin,store:codeStore?.listLeases&&registeredRecoveryTest()?withDeviceReceipts(codeStore):codeStore!,allowed:accountBrokerEnabled,stillCurrent}):null;
  const args={deviceId,expectedEmail:owner.email};
  const assertCurrent=async()=>{
   if(!await stillCurrent()||await recoveryOnlyConnection())return false;
   if(broker&&!(await broker.inspectDevice(args)).envelopeExists)return false;
   return stillCurrent();
  };
  const summary=await checkSavedRecoveryKit({
   mode,submitted:codeMode?null:{password,salt},
   loadRecord:async()=>{if(!broker)throw Error('Approved device required.');return broker.recoverKeys({...args,recoveryCode});},
   verifyOriginal:(work:(keys:{password:string;salt:string;driveAccountId:string})=>Promise<void>)=>
    withVerifiedManagedRecoveryKeys({project:process.cwd(),backupRoot,expectedOwnerEmail:owner.email,assertCurrent,work})
  });
  if(!await assertCurrent())throw Error('Recovery protection changed.');
  return res.json(summary);
 }catch{
  return res.status(409).json({error:'Could not verify this recovery kit. Check the owner, saved credentials and original Drive connection. Keep all existing keys and backups.'});
 }finally{manualBackupRunning=false;accountOperation=false;}
});
app.post('/api/backup/cloud-recovery-prepare',requireRole(['Super Admin']),requireBusinessEmailOwner,async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!localCloudRecoveryAllowed(req)||manualBackupMode()!=='windows-installed'||!backupChangeObservationAllowed()||manualBackupRunning||recoveryColdStart)return res.status(403).json({error:'Installed owner computer required for guided recovery.'});
 const stem=req.body?.stem;
 if(typeof stem!=='string'||req.body?.trustedBackupConfirmed!==true||req.body?.confirmation!=='PREPARE TRUSTED RECOVERY COPY')return res.status(400).json({error:'Confirm the selected trusted business backup.'});
 writerActivityEpoch++;manualBackupRunning=true;
 const allowed=()=>localCloudRecoveryAllowed(req)&&backupChangeObservationAllowed();
 try{
  const result=await prepareGuidedCloudRecovery({stem,stillAllowed:allowed,
   download:(selected:string)=>downloadEncryptedRecoverySet({project:process.cwd(),backupRoot,stem:selected,stillAllowed:allowed}),
   testCopy:(copy:{stem:string;id:string})=>testDownloadedCloudRecovery({backupRoot,stem:copy.stem,id:copy.id,stillAllowed:allowed,validatePackaging:parsePackagingDraft}),
   readReceipt:(copy:{stem:string;id:string},drillId:string)=>readCloudDrillReceipt(backupRoot,copy.stem,copy.id,drillId),
   observeTarget:()=>observeLocalRecoveryTarget(pool,allowed),describeReview:describeRecoveryPreflight});
  if(!allowed())return res.status(409).json({error:'Recovery protection changed. Retained copies remain available for review.'});
  return res.json(result);
 }catch{return res.status(409).json({error:'Guided recovery could not be prepared. Existing data and backups were retained.'});}
 finally{manualBackupRunning=false;}
});
app.post('/api/backup/cloud-recovery-download',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!localCloudRecoveryAllowed(req))return res.status(403).json({error:'Open recovery on the installed database computer.'});
 const latest=req.body?.confirmation==='DOWNLOAD LATEST DATED COPY'&&req.body?.stem===undefined;
 if(!latest&&(req.body?.confirmation!=='DOWNLOAD VERIFIED COPY'||typeof req.body?.stem!=='string'))return res.status(400).json({error:'Select and confirm a backup set.'});
 if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{return res.json({success:true,...await downloadEncryptedRecoverySet({project:process.cwd(),backupRoot,stem:req.body.stem,latest,stillAllowed:()=>localCloudRecoveryAllowed(req)})});}
 catch{return res.status(409).json({error:'Cloud recovery copy was not confirmed. Check Drive access, available storage and backup integrity. Existing data and backups were not replaced.'});}
 finally{manualBackupRunning=false;}
});
app.get('/api/backup/business-changes',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 const auth=(req as AppRequest).authUser;
 if(!auth||auth.scopedShopId||auth.fixedShopId||(auth.allowedShopIds||[]).length||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')||!installedBackupMode()||!backupChangeObservationAllowed()||manualBackupRunning)return res.status(403).json({error:'Business change observation is unavailable.'});
 return res.json({state:await inspectBusinessBackupChanges(pool,backupRoot,()=>backupChangeObservationAllowed()&&!manualBackupRunning),frequentBackupsEnabled:await readFrequentCloudSchedule()});
});
app.get('/api/backup/cloud-quota',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 const auth=(req as AppRequest).authUser;
 if(!auth||auth.scopedShopId||auth.fixedShopId||(auth.allowedShopIds||[]).length||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')||!installedBackupMode()||!databaseWriteHealthy||shutdownRequested||interruptedWriteRequiresReview||!recoveryBusinessAllowed())return res.status(403).json({error:'Cloud storage check requires the installed owner computer.'});
 if(manualBackupRunning)return res.status(409).json({error:'Another backup operation is running.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{
  const quota=await inspectInstalledCloudQuota(process.cwd(),backupRoot,()=>databaseWriteHealthy&&!shutdownRequested&&!interruptedWriteRequiresReview&&recoveryBusinessAllowed(),()=>shutdownRequested);
  const storage=await inspectInstalledBackupStorage(backupRoot);
  if(!quota)return res.status(409).json({error:'Google Drive capacity unavailable. Check the connection and try again.'});
  return res.json({...quota,capacity:cloudBackupCapacity(quota,Math.max(64*1024**2,storage.largestSetBytes))});
 }catch{return res.status(503).json({error:'Google Drive capacity unavailable. Check the connection and try again.'});}
 finally{manualBackupRunning=false;}
});
app.get('/api/backup/cloud-readiness', requireRole(['Super Admin']), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.json({ ready: false, installed: null, configured: false, checked:false, scheduleAvailable:false });
  try {
    const types = await readCloudRemoteTypes();
    const configured = /^ars-drive:\s+drive\s*$/m.test(types) && /^ars-encrypted:\s+crypt\s*$/m.test(types);
    const recoveryOnly=await recoveryOnlyConnection();
    const managed=cloudWizardAvailable(req);
    const owner=managed&&configured&&!recoveryOnly?await verifiedCloudOwner(req).catch(()=>null):null;
    const ownerEmail=owner?await savedDriveOwner(process.cwd(),owner.email):null;
    // A partial or interrupted connection is never a fresh setup.
    const setupAllowed=managed&&!configured&&!recoveryOnly&&!/ars-(drive|encrypted):/i.test(types)
      &&!await readInstalledCloudSchedule()&&(await freshDriveSetupStatus(process.cwd(),backupRoot).catch(()=>null))?.available===true;
    res.json({ ownerEmail, setupAllowed, installed: true, configured, ready: configured, recoveryOnly, checked:true, scheduleAvailable:!recoveryOnly&&backupScheduleAvailable(),schedulePolicy:installedBackupMode()?'rolling-daily':'legacy-fixed',scheduled:installedBackupMode()?await readInstalledCloudSchedule():null,frequentEnabled:installedBackupMode()&&!recoveryOnly?await readFrequentCloudSchedule():false,firstVerified:!recoveryOnly&&configured&&await firstCloudBackupVerified(backupRoot) });
  } catch {
    // A cancelled sign-in can leave an empty ACL-protected directory. Never
    // fall back to legacy credentials when a managed config cannot be read.
    if(cloudWizardAvailable(req)&&!manualBackupRunning){
      try{
        if(!await readInstalledCloudSchedule()&&(await freshDriveSetupStatus(process.cwd(),backupRoot)).available)
          return res.json({installed:true,configured:false,ready:false,checked:true,setupAllowed:true,scheduleAvailable:false});
      }catch{/* Keep setup unavailable when evidence cannot be inspected. */}
    }
    res.json({ installed:false,configured:false,ready:false,checked:true,scheduleAvailable:backupScheduleAvailable() });
  }
});
app.post('/api/backup/cloud-run', requireRole(['Super Admin']), async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Backup tools are disabled.' });
  if (manualBackupRunning) return res.status(409).json({ error: 'Another backup operation is running.' });
  writerActivityEpoch++;manualBackupRunning=true;
  try {
    if(installedBackupMode()){
      if(await recoveryOnlyConnection())return res.status(409).json({error:'Backup not started. This connection is for recovery only.'});
      const refusal=await installedCloudRun();
      if(refusal)return res.status(409).json({success:false,...refusal});
    }else{
      await assertCloudUploadAllowed();
      await runBackupTool(process.execPath, [path.resolve('scripts/drive-backup.mjs')]);
    }
    res.json({ success: true });
  } catch { res.status(500).json({ error: 'Encrypted cloud backup failed. Check the Google Drive setup and backup status.' }); }
  finally { manualBackupRunning = false; }
});
app.post('/api/backup/frequent-schedule',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 const enabled=req.body?.enabled,confirmation=req.body?.confirmation;
 if(typeof enabled!=='boolean'||confirmation!==(enabled?'ENABLE BOUNDED FREQUENT BACKUPS':'DISABLE FREQUENT BACKUPS'))return res.status(400).json({error:'Confirm the backup frequency change.'});
 if(!cloudWizardAvailable(req)||!backupChangeObservationAllowed()||manualBackupRunning||recoveryColdStart)return res.status(403).json({error:'Installed owner computer and normal backup operation required.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{
  if(enabled){
   if(!await verifiedCloudOwner(req)||!await readInstalledCloudSchedule()||!await firstCloudBackupVerified(backupRoot))return res.status(409).json({error:'Verify your business email and enable daily encrypted backup first.'});
   if(await recoveryOnlyConnection())return res.status(409).json({error:'Schedule unchanged. This connection is for recovery only.'});
   await assertCloudUploadAllowed();
   const refusal=await freshCloudCapacity();
   if(refusal)return res.status(409).json({success:false,...refusal});
  }
  if(!backupChangeObservationAllowed()||!cloudWizardAvailable(req))return res.status(409).json({error:'Backup protection changed.'});
  const result=await pool.query("UPDATE ars_installed_cloud_schedule SET frequent_enabled=$1,changed_at=NOW() WHERE id='local' AND ($1=false OR enabled=true) RETURNING id",[enabled]);
  return result.rowCount===1?res.json({success:true,enabled}):res.status(409).json({error:'Daily schedule unavailable.'});
 }catch{return res.status(503).json({error:'Backup frequency could not be changed.'});}
 finally{manualBackupRunning=false;}
});
app.post('/api/backup/cloud-schedule', requireRole(['Super Admin']), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Backup tools are disabled.' });
  if (!backupScheduleAvailable()) return res.status(409).json({error:'External runtime scheduling requires a verified stable launcher.'});
  if(installedBackupMode()&&req.body?.confirmation==='DISABLE DAILY BACKUP'){
    if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
    if(manualBackupRunning)return res.status(409).json({error:'Wait for the active backup to finish.'});
    writerActivityEpoch++;manualBackupRunning=true;
    try{
      await pool.query("INSERT INTO ars_installed_cloud_schedule(id,enabled) VALUES('local',false) ON CONFLICT(id) DO UPDATE SET enabled=false,frequent_enabled=false,changed_at=NOW()");
      return res.json({success:true});
    }finally{manualBackupRunning=false;}
  }
  if (req.body?.confirmation !== 'ENABLE DAILY BACKUP') return res.status(400).json({ error: 'Confirmation required.' });
  if (manualBackupRunning) return res.status(409).json({ error: 'Another backup operation is running.' });
  writerActivityEpoch++;manualBackupRunning=true;
  try {
    const types = await readCloudRemoteTypes().catch(()=>null);
    if (!types || !/^ars-drive:\s+drive\s*$/m.test(types) || !/^ars-encrypted:\s+crypt\s*$/m.test(types)) return res.status(409).json({error:'Schedule unchanged. Check the Google Drive connection.'});
    if(await recoveryOnlyConnection())return res.status(409).json({error:'Schedule unchanged. This connection is for recovery only.'});
    await assertCloudUploadAllowed();
    if(!await firstCloudBackupVerified(backupRoot))return res.status(409).json({error:'Verify the first encrypted backup before enabling automatic cloud backups.'});
    if(installedBackupMode()){
      if(!databaseWriteHealthy)throw Error('Database recovery required.');
      await pool.query("INSERT INTO ars_installed_cloud_schedule(id,enabled) VALUES('local',true) ON CONFLICT(id) DO UPDATE SET enabled=true,changed_at=NOW()");
    }else if (process.platform === 'win32') await runBackupTool('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve('scripts/install-drive-backup.ps1'),'-At','20:00']);
    else await runBackupTool('bash', [path.resolve('scripts/mint/install-drive-backup.sh')]);
    res.json({ success: true });
  } catch { res.status(500).json({ error: 'Schedule installation failed. Check the host user and Drive configuration.' }); }
  finally { manualBackupRunning = false; }
});
app.get('/api/backup/local-package', requireRole(['Super Admin']), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Backup tools are disabled.' });
  if (manualBackupRunning) return res.status(409).json({ error: 'Another backup operation is running.' });
  writerActivityEpoch++;manualBackupRunning=true;
  let temporary: string | undefined;
  try {
    const name = String(req.query.archive || '');
    const members = await backupCompanions(name);
    await verifyManagedBackup(name);
    temporary = await fs.promises.mkdtemp(path.join(backupRoot, '.package-'));
    const output = path.join(temporary, name.slice(0,-5) + '.tar');
    // bsdtar on supported Windows versions; tar on Linux. No shell expansion.
    await runBackupTool('tar', ['-cf', output, '-C', backupRoot, ...members]);
    await new Promise<void>((resolve, reject) => res.download(output, path.basename(output), error => error ? reject(error) : resolve()));
  } catch { if (!res.headersSent) res.status(500).json({ error: 'Package creation or download failed.' }); else res.end(); }
  finally {
    if (temporary) await fs.promises.rm(temporary, {recursive:true, force:true}).catch(() => {});
    manualBackupRunning = false;
  }
});

app.get('/api/backup/downloaded-recovery-copies',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!localCloudRecoveryAllowed(req)||manualBackupMode()!=='windows-installed')return res.status(403).json({error:'Downloaded recovery tests require the installed Windows database host.'});
 try{return res.json({copies:await listDownloadedRecoveryCopies(backupRoot)});}
 catch{return res.status(409).json({error:'Downloaded recovery storage requires review.'});}
});

app.post('/api/backup/cloud-recovery-preflight',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 const copy=req.body?.downloadedCopy,drillId=req.body?.drillId;
 if(!localCloudRecoveryAllowed(req)||manualBackupMode()!=='windows-installed'||!backupChangeObservationAllowed()||manualBackupRunning)return res.status(403).json({error:'Installed owner computer required for recovery review.'});
 if(typeof copy?.stem!=='string'||typeof copy?.id!=='string'||typeof drillId!=='string')return res.status(400).json({error:'Select a tested recovery copy.'});
 writerActivityEpoch++;manualBackupRunning=true;
 const allowed=()=>localCloudRecoveryAllowed(req)&&backupChangeObservationAllowed();
 try{
  const receipt=await readCloudDrillReceipt(backupRoot,copy.stem,copy.id,drillId);
  const currentCounts=await observeLocalRecoveryTarget(pool,allowed);
  if(!allowed())throw Error('Recovery context changed.');
  return res.json({...describeRecoveryPreflight(receipt,currentCounts),copyId:receipt.copyId,stem:receipt.stem});
 }catch{return res.status(409).json({error:'Recovery review unavailable or retained evidence changed. No operational data was modified.'});}
 finally{manualBackupRunning=false;}
});
app.post('/api/backup/cloud-recovery-handoff',requireRole(['Super Admin']),requireBusinessEmailOwner,accountBrokerLimiter,async(req,res)=>{
 res.set('Cache-Control','no-store');
 if(!localCloudRecoveryAllowed(req)||manualBackupMode()!=='windows-installed'||!backupChangeObservationAllowed()||manualBackupRunning||recoveryColdStart)return res.status(403).json({error:'Installed owner computer required for recovery handoff.'});
 const copy=req.body?.downloadedCopy,drillId=req.body?.drillId,password=req.body?.currentPassword;
 if(req.body?.confirmation!=='REQUEST PROTECTED RECOVERY'||typeof copy?.stem!=='string'||!accountIdValid(copy?.id)||!accountIdValid(drillId)||typeof password!=='string'||!password||password.length>128)return res.status(400).json({error:'Confirm the tested backup and enter the current administrator password.'});
 writerActivityEpoch++;manualBackupRunning=true;
 try{
  const account=ownerEmailAccount(req),owner=await verifiedCloudOwner(req);
  if(!account||!owner||!await bcrypt.compare(password,account.passwordHash))return res.status(403).json({error:'Verified business owner and current password required.'});
  const revision=getAuthRevision(account);
  const assertCurrent=async()=>{const current=await verifiedCloudOwner(req),user=ownerEmailAccount(req);return !!current&&!!user&&current.email===owner.email&&current.revision===owner.revision&&getAuthRevision(user)===revision&&localCloudRecoveryAllowed(req)&&backupChangeObservationAllowed();};
  const record=await retainCloudMaintenanceRequest({backupRoot,stem:copy.stem,copyId:copy.id,drillId,readIdentity:activeBackupIdentity,assertCurrent});
  return res.json({requestId:record.requestId,expiresAt:record.expiresAt,shutdownAuthorized:false,operationalRecoveryAuthorized:false});
 }catch{return res.status(409).json({error:'Protected recovery request could not be confirmed. Complete all recovery checks first. No live data was replaced.'});}
 finally{manualBackupRunning=false;}
});
app.post('/api/backup/cloud-recovery-rollback-candidate',requireRole(['Super Admin']),async(req,res)=>{
 res.set('Cache-Control','no-store');
 const copy=req.body?.downloadedCopy,drillId=req.body?.drillId;
 if(!localCloudRecoveryAllowed(req)||manualBackupMode()!=='windows-installed'||!backupChangeObservationAllowed()||manualBackupRunning||recoveryColdStart)return res.status(403).json({error:'Installed owner computer required for rollback preparation.'});
 if(req.body?.confirmation!=='PREPARE ROLLBACK CANDIDATE'||typeof copy?.stem!=='string'||typeof copy?.id!=='string'||typeof drillId!=='string')return res.status(400).json({error:'Confirm preparation for the tested recovery copy.'});
 writerActivityEpoch++;manualBackupRunning=true;
 const allowed=()=>localCloudRecoveryAllowed(req)&&backupChangeObservationAllowed();
 try{
  const storage=await inspectInstalledBackupStorage(backupRoot);
  if(!storage.capacity.allowed)return res.status(409).json({error:'Insufficient estimated local backup capacity.'});
  const result=await prepareCloudRecoveryRollback({backupRoot,stem:copy.stem,id:copy.id,drillId,readIdentity:activeBackupIdentity,createLocalBackup:createVerifiedLocalBackup,stillAllowed:allowed});
  return res.json(result);
 }catch{return res.status(409).json({error:'Rollback candidate could not be verified. Retained backups were not removed; operational data was not replaced.'});}
 finally{manualBackupRunning=false;}
});
app.post('/api/backup/recovery-test', requireRole(['Super Admin']), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({ error: 'Local recovery tools are disabled.' });
  if (req.body?.confirmation !== 'RESTORE TEST') return res.status(400).json({ error: 'Type RESTORE TEST to confirm isolated recovery.' });
  if (manualBackupRunning) return res.status(409).json({ error: 'Another backup operation is running.' });
  writerActivityEpoch++;manualBackupRunning=true;
  try {
    const cloud=req.body?.downloadedCopy;
    let name:string,archive:string;
    if(cloud!==undefined){
      if(!localCloudRecoveryAllowed(req)||manualBackupMode()!=='windows-installed'||req.body?.archive!==undefined||typeof cloud?.stem!=='string'||typeof cloud?.id!=='string'||req.body?.trustedBackupConfirmed!==true)return res.status(403).json({error:'Confirm a trusted downloaded backup on the installed Windows database host.'});
      return res.json(await testDownloadedCloudRecovery({backupRoot,stem:cloud.stem,id:cloud.id,stillAllowed:()=>localCloudRecoveryAllowed(req),validatePackaging:parsePackagingDraft}));
    }else{
      name=String(req.body?.archive||'');
      await verifyManagedBackup(name);
      archive=path.join(backupRoot,name);
    }
    const restoreIdentity=manualBackupMode()==='windows-installed'?await activeBackupIdentity():null;
    const stdout = process.platform === 'win32'
      ? await runBackupTool('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve('scripts/restore-local-postgres-test.ps1'),'-BackupFile',archive,'-Confirmation','RESTORE TEST',...(restoreIdentity?['-Container','ars-windows-pilot-postgres','-DbUser','ars','-ExpectedSystemIdentifier',restoreIdentity.system_identifier,'-ExpectedDatabaseOid',restoreIdentity.database_oid]:[])])
      : await runBackupTool('python3', [path.resolve('scripts/mint/backup.py'),'--restore',archive,'--confirmation','RESTORE TEST']);
    const targets=process.platform==='win32'?Array.from(stdout.matchAll(/^ARS_RESTORE_TARGET=(ars_restore_test_[a-zA-Z0-9_]+)\r?$/gm),m=>m[1]):[];
    const target = process.platform==='win32'?(targets.length===1?targets[0]:undefined):stdout.match(/ars_restore_test_[a-zA-Z0-9_]+/)?.[0];
    if (!target) throw new Error('Recovery database not reported');
    // Return counts from the isolated database, never the original application's credentials or configuration.
    const url = new URL(process.env.DATABASE_URL!);
    if (decodeURIComponent(url.pathname.slice(1)) === target) throw new Error('Unexpected recovery target');
    url.pathname = '/' + target;
    const testPool = new Pool({connectionString:url.toString(), max:1, connectionTimeoutMillis:5000});
    try {
      if(restoreIdentity){
        const observed=(await testPool.query("SELECT current_database() AS database,system_identifier::text AS system_identifier FROM pg_catalog.pg_control_system()")).rows[0];
        if(observed?.database!==target||observed.system_identifier!==restoreIdentity.system_identifier)throw Error('Isolated restore identity mismatch.');
      }
      const counts = await testPool.query('SELECT (SELECT count(*)::text FROM public.products) AS products, (SELECT count(*)::text FROM public.customers) AS customers, (SELECT count(*)::text FROM public.sales_transactions) AS sales');
      // Older archives remain recoverable, but must not be represented as packaging-verified.
      const schema=await testPool.query(`
        SELECT to_regclass('public.ars_packaging_drafts') IS NOT NULL AS drafts,
          EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name='shared_stock_units') AS products,
          (SELECT count(*)=3 FROM information_schema.columns WHERE table_schema='public' AND table_name='sales_transaction_items' AND column_name IN ('selling_unit_id','selling_unit_label','base_units_per_sale_unit')) AS sales,
          (SELECT count(*)=3 FROM information_schema.columns WHERE table_schema='public' AND table_name='purchase_order_items' AND column_name IN ('selling_unit_id','selling_unit_label','base_units_per_purchase_unit')) AS purchases`);
      const shape=schema.rows[0];
      const complete=shape.drafts && shape.products && shape.sales && shape.purchases;
      let packaging;
      if(complete){
        const checks=await testPool.query(`
          SELECT
            (SELECT count(*)::text FROM products WHERE shared_stock_units IS NOT NULL) AS "activeProducts",
            (SELECT count(*)::text FROM ars_packaging_drafts) AS drafts,
            (SELECT count(*)::text FROM sales_transaction_items WHERE selling_unit_id IS NOT NULL) AS "saleLines",
            (SELECT count(*)::text FROM purchase_order_items WHERE selling_unit_id IS NOT NULL) AS "purchaseLines",
            (SELECT count(*)::text FROM sales_transaction_items WHERE
              (selling_unit_id IS NOT NULL OR selling_unit_label IS NOT NULL OR base_units_per_sale_unit IS NOT NULL)
              AND (selling_unit_id IS NULL OR selling_unit_label IS NULL OR base_units_per_sale_unit IS NULL OR base_units_per_sale_unit<=0)) AS "invalidSaleSnapshots",
            (SELECT count(*)::text FROM purchase_order_items WHERE
              (selling_unit_id IS NOT NULL OR selling_unit_label IS NOT NULL OR base_units_per_purchase_unit IS NOT NULL)
              AND (selling_unit_id IS NULL OR selling_unit_label IS NULL OR base_units_per_purchase_unit IS NULL OR base_units_per_purchase_unit<=0)) AS "invalidPurchaseSnapshots"`);
        const configurations=await testPool.query('SELECT shared_stock_units AS configuration FROM products WHERE shared_stock_units IS NOT NULL UNION ALL SELECT configuration FROM ars_packaging_drafts');
        let invalidConfigurations=0;
        for(const row of configurations.rows){try{parsePackagingDraft(row.configuration);}catch{invalidConfigurations++;}}
        const metrics=checks.rows[0];
        packaging={status:invalidConfigurations===0 && Number(metrics.invalidSaleSnapshots)===0 && Number(metrics.invalidPurchaseSnapshots)===0?'structural-check-passed':'invalid',...metrics,invalidConfigurations};
      }else{
        packaging={status:'schema-incomplete',schema:shape};
      }
      res.json({success:true,archive:name, target, counts:counts.rows[0], packaging, includesUploads:name.endsWith('-with-uploads.dump'), verifiedAt:new Date().toISOString(),operationalRecoveryAuthorized:false});
    } finally { await testPool.end(); }
  } catch { res.status(500).json({error:'Recovery test did not complete. Isolated recovery evidence may remain; the operational database connection was not switched.'}); }
  finally { manualBackupRunning = false; }
});

// Fixed read-only backup diagnostics; never accept a client-supplied path or command.
app.get('/api/backup/drive-health', requireRole(['Super Admin']), async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({error:'Managed backup diagnostics are unavailable on this host.'});
  try {
    const raw=await runBackupTool(process.execPath,[path.resolve('scripts/drive-backup.mjs'),'--health']);
    res.json(JSON.parse(raw));
  } catch { res.status(503).json({error:'Backup health unavailable.'}); }
});
app.get('/api/backup/drive-recovery-inspection', requireRole(['Super Admin']), async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!manualBackupAvailable()) return res.status(403).json({error:'Managed backup diagnostics are unavailable on this host.'});
  if (manualBackupRunning) return res.status(409).json({error:'Wait for the current backup operation.'});
  try {
    const raw=await runBackupTool(process.execPath,[path.resolve('scripts/drive-backup.mjs'),'--inspect-recovery']);
    res.json(JSON.parse(raw));
  } catch { res.status(503).json({error:'Recovery inspection unavailable.'}); }
});
app.get('/api/backup/drive-status', requireRole(['Super Admin']), async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const raw = await fs.promises.readFile(path.join(backupRoot, 'drive-status.json'), 'utf8');
    const record=JSON.parse(raw);
    const { phase, attemptedAt, verifiedAt } = record;
    if (!['local', 'upload', 'verified', 'local-failed', 'upload-failed'].includes(phase) ||
        !Number.isFinite(Date.parse(attemptedAt)) || (verifiedAt !== null && !Number.isFinite(Date.parse(verifiedAt)))) {
      throw new Error('Invalid status');
    }
    res.json({ phase, attemptedAt, verifiedAt, nextDailyAt:nextDailyCapture(record) });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return res.json({ phase: 'never', attemptedAt: null, verifiedAt: null });
    }
    res.status(503).json({ error: 'Backup status unavailable.' });
  }
});

app.get('/api/db-admin/tables', requireRole(['Super Admin']), requireLocalDatabaseDiagnostics, async (_req, res) => {
  const result = await pool.query<{ table_name: string }>(
    `
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
    ORDER BY table_name
    `
  );

  const hiddenTables = new Set(['users', 'app_state']);
  res.json({ tables: result.rows.map((r) => r.table_name).filter((name) => !hiddenTables.has(name)) });
});

app.get('/api/db-admin/table/:tableName', requireRole(['Super Admin']), requireLocalDatabaseDiagnostics, async (req, res) => {
  const { tableName } = req.params;
  const requested = String(tableName || '').trim();
  if (!/^[a-z_][a-z0-9_]*$/i.test(requested)) {
    return res.status(400).json({ error: 'Invalid table name' });
  }
  // Sensitive credentials exist in both the user table and the state mirror.
  if (requested === 'users' || requested === 'app_state') {
    return res.status(403).json({ error: 'This table is not available through the data browser' });
  }

  const allowedResult = await pool.query<{ table_name: string }>(
    `
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = $1
    LIMIT 1
    `,
    [requested]
  );

  if (!allowedResult.rowCount) {
    return res.status(404).json({ error: 'Table not found' });
  }

  const rawLimit = String(req.query.limit || '').trim().toLowerCase();
  let limit: number | null = null;
  if (rawLimit && rawLimit !== 'all') {
    const parsedLimit = Number(rawLimit);
    if (!Number.isFinite(parsedLimit) || parsedLimit <= 0) {
      return res.status(400).json({ error: 'Invalid limit value' });
    }
    limit = Math.floor(parsedLimit);
  }

  const parsedOffset = Number(req.query.offset || 0);
  const offset = Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0;

  const countResult = await pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM "${requested}"`);
  const queryParts = [`SELECT * FROM "${requested}"`];
  if (offset > 0) {
    queryParts.push(`OFFSET ${offset}`);
  }
  if (limit !== null) {
    queryParts.push(`LIMIT ${limit}`);
  }
  const rowsResult = await pool.query(queryParts.join(' '));

  res.json({
    table: requested,
    totalRows: Number(countResult.rows[0]?.count || 0),
    limit,
    offset,
    rows: rowsResult.rows,
  });
});

// Get complete database state
// Render only data submitted by the authenticated operator. This endpoint never
// queries or expands business records, nor accepts filesystem paths from the request.
app.post('/api/reports/render-pdf', requireRole(['Super Admin','Store Manager','Cashier','Inventory Staff']), async (req,res) => {
  res.set('Cache-Control','no-store');
  const data=req.body;
  const validText=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max;
  const validCell=(v:unknown)=>validText(v,4000)||(typeof v==='number'&&Number.isFinite(v));
  if(!data || !validText(data.title,200) || !validText(data.period,300) ||
    !Array.isArray(data.headers) || data.headers.length<1 || data.headers.length>16 ||
    !data.headers.every((h:unknown)=>validText(h,120)) ||
    !Array.isArray(data.rows) || data.rows.length>2500 ||
    !data.rows.every((row:unknown)=>Array.isArray(row)&&row.length===data.headers.length&&row.every(validCell)) ||
    (data.summary!==undefined&&(!Array.isArray(data.summary)||data.summary.length>12||!data.summary.every((m:any)=>m&&validText(m.label,150)&&validCell(m.value)))) ||
    (data.moneyColumns!==undefined&&(!Array.isArray(data.moneyColumns)||data.moneyColumns.length>16||!data.moneyColumns.every((i:unknown)=>typeof i==='number'&&Number.isInteger(i)&&i>=0&&i<data.headers.length)))) {
    return res.status(400).json({error:'Report exceeds supported limits or contains invalid values. Use Excel for larger reports.'});
  }
  const {activeShopId,activeShopName}=getActiveShopContext(db,req);
  const profile=db.settings.shopProfiles?.find(s=>s.id===activeShopId);
  const logo=profile?.logoUrl||(!db.settings.shopProfiles?.length?db.settings.logoUrl:'')||'';
  let logoBuffer:Buffer|null=null;
  try {
    if(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logo)&&logo.length<2000000) logoBuffer=resolvePrintableLogoBuffer(logo);
    else if(/^\/uploads\/shops\/[a-zA-Z0-9_.-]+$/.test(logo)){
      const file=path.join(UPLOADS_ROOT_DIR,'shops',path.basename(logo));
      const info=await fs.promises.lstat(file);
      if(info.isFile()&&!info.isSymbolicLink()&&info.size<2000000&&path.dirname(await fs.promises.realpath(file))===path.join(UPLOADS_ROOT_DIR,'shops')) logoBuffer=await fs.promises.readFile(file);
    }
  } catch { /* fall back to company text */ }
  try {
    const pdf=await renderBusinessReportPdf({title:data.title,filename:'ars-report',period:data.period,headers:data.headers,rows:data.rows,summary:data.summary,moneyColumns:data.moneyColumns},
      {name:profile?.name||activeShopName,address:profile?.address||'',phone:profile?.phone||''},logoBuffer);
    res.type('application/pdf').attachment('ars-report.pdf').send(pdf);
  } catch {
    res.status(422).json({error:'PDF could not fit the report. Use Advanced Excel or reduce the report range.'});
  }
});

app.get('/api/db', (req, res) => {
  res.set('Cache-Control','private, no-store');
  const { activeShopId } = getActiveShopContext(db, req);
  const byActiveShop = <T extends { shopId?: string }>(items: T[]) => items.filter((item) => item.shopId === activeShopId);

  // User credentials are only exposed through role-checked user-management APIs.
  // The hydration response must never include password hashes.
  const { users: _privateUsers, ...publicState } = db;
  const records=workspaceRecords((req as AppRequest).authUser!.role,{
    ...publicState,
    settings:visibleSettings(db.settings,activeShopId,(req as AppRequest).authUser!),
    products: byActiveShop(db.products),
    suppliers: byActiveShop(db.suppliers),
    customers: byActiveShop(db.customers),
    employees: byActiveShop(db.employees),
    transactions: byActiveShop(db.transactions),
    purchaseOrders: byActiveShop(db.purchaseOrders),
    stockLogs: byActiveShop(db.stockLogs),
    activityLogs: byActiveShop(db.activityLogs),
    manualExpenses: byActiveShop(db.manualExpenses),
    supplierPayments: db.supplierPayments.filter((sp) => sp.shopId === activeShopId),
    quotations: db.quotations.filter((q) => q.shopId === activeShopId),
    cashShifts: db.cashShifts.filter((s) => s.shopId === activeShopId),
    customerCreditPayments: db.customerCreditPayments.filter((p) => p.shopId === activeShopId),
    invoicePrintLogs: db.invoicePrintLogs.filter((log) => log.shopId === activeShopId),
  });
  res.json({
    ...records,
    _meta: { sourceOfTruth: 'normalized', activeShopId },
  });
});

// Reset database to initial defaults
app.post('/api/db/reset', requireRole(['Super Admin']), requireExplicitDataReset, async (req, res) => {
  db = getInitialDbState();
  await saveDb();
  res.json({ success: true, message: 'Database reset to initial template state successfully', data: db });
});

// Clear all test data (transactions, inventory, suppliers, customers, etc.) but keep users and settings
app.post('/api/db/clear-test-data', requireRole(['Super Admin']), requireExplicitDataReset, async (req, res) => {
  try {
    const currentUsers = db.users || [];
    const currentSettings = db.settings;
    
    // Clear all test collections
    db.products = [];
    db.suppliers = [];
    db.employees = [];
    db.transactions = [];
    db.purchaseOrders = [];
    db.stockLogs = [];
    db.activityLogs = [];
    db.manualExpenses = [];
    db.supplierPayments = [];
    db.quotations = [];
    db.cashShifts = [];
    db.customerCreditPayments = [];
    db.invoicePrintLogs = [];
    
    // Re-insert default Walk-in Customer so POS system has a fallback
    const defaultCustomer = {
      id: 'cust-walkin',
      name: 'Walk-in Customer',
      phone: '-',
      email: '-',
      address: '-',
      loyaltyBalance: 0,
      purchaseCount: 0,
      shopId: 'shop-main'
    };
    db.customers = [defaultCustomer];

    // Retain settings and users
    db.users = currentUsers;
    db.settings = currentSettings;

    // Persist to Postgres database
    await saveDb();
    
    res.json({ success: true, message: 'All test data cleared successfully. System ready for production data.', data: db });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to clear test data' });
  }
});

// QR Code endpoints for product lookup and invoice QR generation
app.post('/api/qr/scan', requireRole(['Super Admin', 'Store Manager', 'Cashier']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const authUser = (req as AppRequest).authUser;
  const { qrData } = req.body;
  if (!qrData || typeof qrData !== 'string') {
    return res.status(400).json({ error: 'Invalid QR data' });
  }

  const products = db.products.filter((p) => p.shopId === activeShopId);
  const canUseInternalCode = authUser?.role === 'Super Admin' || authUser?.role === 'Store Manager';

  // Search by internal code first (exact match, case-insensitive) for admin/manager only
  let match = canUseInternalCode
    ? products.find((p) => p.internalCode?.toUpperCase() === qrData.trim().toUpperCase())
    : undefined;

  // Fallback to barcode search
  if (!match) {
    match = products.find((p) => p.barcode === qrData);
  }

  // Fallback to SKU search
  if (!match) {
    match = products.find((p) => p.sku === qrData);
  }

  if (match) {
    res.json({ found: true, product: match });
  } else {
    res.status(404).json({ found: false, error: `No product found for code: ${qrData}` });
  }
});

// Generate invoice-specific QR code
app.post('/api/qr/generate-invoice', requireRole(['Super Admin', 'Store Manager', 'Cashier']), async (req, res) => {
  const { invoiceNumber, total, shopName } = req.body;
  if (!invoiceNumber || typeof total !== 'number') {
    return res.status(400).json({ error: 'Invalid invoice parameters' });
  }

  const qrData = await generateInvoiceQR(invoiceNumber, total, shopName || 'Shop');
  res.json({ qrData });
});

// Upload and process shop QR code
app.post('/api/shop-qr/upload', requireRole(['Super Admin', 'Store Manager']), shopLogoUpload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  try {
    const fileContent = fs.readFileSync(req.file.path);
    const base64 = fileContent.toString('base64');
    const dataUrl = `data:${req.file.mimetype};base64,${base64}`;

    db.settings.shopQRData = dataUrl;
    await saveDb();

    res.json({ success: true, message: 'Shop QR code uploaded successfully', qrData: dataUrl });
  } catch (err) {
    res.status(500).json({ error: 'Failed to process QR code: ' + String(err) });
  }
});

// Get shop QR code
app.get('/api/shop-qr', (req, res) => {
  const qrData = db.settings.shopQRData || '';
  res.json({ qrData });
});

app.get('/api/settings', (_req, res) => {
  const { activeShopId } = getActiveShopContext(db, _req);
  res.set('Cache-Control','private, no-store');
  res.json(visibleSettings(db.settings,activeShopId,(_req as AppRequest).authUser!));
});

app.put('/api/settings', requireRole(['Super Admin', 'Store Manager']), async (req, res) => {
  if (!databaseWriteHealthy) return res.status(503).json({error:'Database recovery required before settings can be saved.'});
  const payload = req.body || {};
  const {activeShopId} = getActiveShopContext(db, req);
  const auth=(req as AppRequest).authUser;
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Company settings shop access denied.'});
  // A role alone does not grant global configuration privileges.
  const isAdmin=auth?.role==='Super Admin'&&!auth.scopedShopId&&!auth.fixedShopId&&!(auth.allowedShopIds||[]).length;
  const oldProfiles = db.settings.shopProfiles || [];
  if (!isAdmin && payload.shopProfiles !== undefined) {
    // A branch manager may update only their own existing branch, never create
    // another branch or silently alter another branch's company profile.
    const incoming = payload.shopProfiles;
    // Support both a filtered profile list and an unchanged legacy full list.
    const editable=visibleSettings(db.settings,activeShopId,auth!).shopProfiles!;
    const expected=Array.isArray(incoming)&&incoming.length===oldProfiles.length?oldProfiles:editable;
    if (!Array.isArray(incoming) || incoming.length !== expected.length ||
        incoming.some((profile:any) => !profile || typeof profile.id !== 'string') ||
        new Set(incoming.map((profile:any)=>profile.id)).size!==expected.length ||
        expected.some(profile=>!incoming.some((candidate:any)=>candidate.id===profile.id)) ||
        incoming.some((profile:any) => profile.id !== activeShopId &&
          JSON.stringify(profile) !== JSON.stringify(oldProfiles.find(old => old.id === profile.id)))) {
      return res.status(403).json({error:'Shop-scoped administrators and managers may only modify their assigned company profile.'});
    }
  }
  if (!isAdmin && payload.shopProfiles === undefined) {
    return res.status(400).json({error:'Choose your ARS branch profile to save changes.'});
  }
  if(!isAdmin&&['taxRate','storeName','invoicePrefix','logoUrl','address','phone','shopQRData','productCategories'].some(key=>payload[key]!==undefined&&JSON.stringify(payload[key])!==JSON.stringify((db.settings as any)[key]))) {
    return res.status(403).json({error:'Global settings changes require an unrestricted administrator session.'});
  }
  const managerProfiles = !isAdmin && Array.isArray(payload.shopProfiles)
    ? oldProfiles.map(profile => profile.id === activeShopId
      ? payload.shopProfiles.find((candidate:any) => candidate.id === activeShopId) || profile
      : profile)
    : oldProfiles;
  const nextSettings: StoreSettings = {
    taxRate: !isAdmin ? db.settings.taxRate : payload.taxRate === undefined ? db.settings.taxRate : Number(payload.taxRate),
    storeName: isAdmin ? String(payload.storeName ?? db.settings.storeName) : db.settings.storeName,
    currency: 'LKR',
    invoicePrefix: isAdmin ? String(payload.invoicePrefix ?? db.settings.invoicePrefix) : db.settings.invoicePrefix,
    logoUrl: isAdmin ? String(payload.logoUrl ?? db.settings.logoUrl ?? '') : db.settings.logoUrl,
    address: isAdmin ? String(payload.address ?? db.settings.address ?? '') : db.settings.address,
    phone: isAdmin ? String(payload.phone ?? db.settings.phone ?? '') : db.settings.phone,
    shopQRData: isAdmin ? String(payload.shopQRData ?? db.settings.shopQRData ?? '') : db.settings.shopQRData,
    activeShopId: isAdmin ? String(payload.activeShopId ?? db.settings.activeShopId ?? activeShopId) : (db.settings.activeShopId || activeShopId),
    productCategories: isAdmin && Array.isArray(payload.productCategories) ? payload.productCategories : (db.settings.productCategories || []),
    shopProfiles: isAdmin && Array.isArray(payload.shopProfiles) ? payload.shopProfiles : managerProfiles,
  };
  if (!Number.isFinite(nextSettings.taxRate) || nextSettings.taxRate < 0 || nextSettings.taxRate > 100 ||
      !nextSettings.storeName.trim() || !nextSettings.invoicePrefix.trim() ||
      nextSettings.invoicePrefix.length > 30 || nextSettings.storeName.length > 150 ||
      nextSettings.shopProfiles!.length > 50 ||
      nextSettings.shopProfiles!.some(profile => !profile?.id || !profile?.name)) {
    return res.status(400).json({error:'Invalid ARS company settings.'});
  }
  try{
    if(nextSettings.phone!==db.settings.phone)nextSettings.phone=businessPhones(nextSettings.phone||'');
    for(const shop of nextSettings.shopProfiles!){
      const prior=oldProfiles.find(old=>old.id===shop.id);
      if(shop.phone!==prior?.phone)shop.phone=businessPhones(shop.phone??'');
      const meta=shop.invoiceCompanyMeta;
      if(meta&&meta.supportEmail!==prior?.invoiceCompanyMeta?.supportEmail)
        meta.supportEmail=businessEmail(meta.supportEmail??'');
    }
  }catch{return res.status(400).json({error:'Check the business email and up to three phone numbers.'});}
  // Preserve the installation's numbering policy, including for new branches.
  // An older client may omit this marker; a browser cannot opt a legacy shop in.
  const profileSeries=oldProfiles.some(shop=>shop.profileInvoiceSeries===true);
  for(const profile of nextSettings.shopProfiles!){
    if(profileSeries&&(typeof profile.invoicePrefix!=='string'||profile.invoicePrefix.length>16||
       !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(profile.invoicePrefix))){
      return res.status(400).json({error:'Use up to 16 uppercase letters, numbers and single hyphens for the invoice prefix.'});
    }
  }
  nextSettings.shopProfiles=nextSettings.shopProfiles!.map(shop=>({...shop,profileInvoiceSeries:profileSeries}));
  const normalized = normalizeState({...db,settings:nextSettings}).settings;
  try {
    await pool.query(
      `INSERT INTO store_settings
         (id,tax_rate,store_name,currency,invoice_prefix,logo_url,store_address,store_phone,active_shop_id,product_categories,shop_profiles,shop_qr_data,updated_at)
       VALUES ('default',$1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,NOW())
       ON CONFLICT (id) DO UPDATE SET
         tax_rate=EXCLUDED.tax_rate,store_name=EXCLUDED.store_name,currency=EXCLUDED.currency,
         invoice_prefix=EXCLUDED.invoice_prefix,logo_url=EXCLUDED.logo_url,
         store_address=EXCLUDED.store_address,store_phone=EXCLUDED.store_phone,
         active_shop_id=EXCLUDED.active_shop_id,product_categories=EXCLUDED.product_categories,
         shop_profiles=EXCLUDED.shop_profiles,shop_qr_data=EXCLUDED.shop_qr_data,updated_at=NOW()`,
      [normalized.taxRate,normalized.storeName,normalized.currency,normalized.invoicePrefix,
       normalized.logoUrl||'',normalized.address||'',normalized.phone||'',normalized.activeShopId||activeShopId,
       JSON.stringify(normalized.productCategories||[]),JSON.stringify(normalized.shopProfiles||[]),normalized.shopQRData||'']);
  } catch(error) {
    return res.status(409).json({error:'Company settings could not be saved.'});
  }
  try {
    const refreshed=await loadStateFromNormalized();
    if (!refreshed) throw new Error('Settings could not be reloaded.');
    db=refreshed;
    res.set('Cache-Control','private, no-store');
    res.json(visibleSettings(db.settings,isAdmin?(db.settings.activeShopId||activeShopId):activeShopId,auth!));
  } catch(error) {
    databaseWriteHealthy=false;
    console.error('Settings committed but reload failed; writes disabled.',error);
    res.status(503).json({error:'Settings committed but cache refresh failed. Do not resubmit before reconciliation.'});
  }
});

app.get('/api/manual-expenses',requireRole(['Super Admin','Store Manager']),(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Expense shop access denied.'});
  res.json(db.manualExpenses.filter(e=>e.shopId===scope.shopId));
});
app.get('/api/manual-expenses/unassigned',requireRole(['Super Admin']),async(req,res)=>{
  const auth=(req as AppRequest).authUser;
  if(!auth||auth.scopedShopId||auth.fixedShopId||(auth.allowedShopIds||[]).length)return res.status(403).json({error:'Global administrator access required.'});
  res.setHeader('Cache-Control','no-store');
  res.json(db.manualExpenses.filter(e=>!e.shopId));
});

app.get('/api/manual-expenses/:id/pdf',requireRole(['Super Admin','Store Manager']),async(req:express.Request,res:express.Response)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Payment voucher access denied.'});
  if(!req.params.id||req.params.id.length>200)return res.status(400).json({error:'Invalid payment reference.'});
  try{
    const result=await pool.query(`SELECT e.id,e.amount,e.date::text AS day,e.description AS payee,e.category AS reference,CASE a.kind WHEN 'Office Cash' THEN 'Cash' WHEN 'Bank' THEN 'Bank Transfer' END AS method,a.name AS account,m.recorded_by,NULL::text AS note
      FROM manual_expenses e JOIN ars_financial_movements m ON m.shop_id=e.shop_id AND m.source_id=e.id AND m.movement_kind='Expense' AND m.amount=-e.amount
      JOIN ars_financial_accounts a ON a.shop_id=m.shop_id AND a.id=m.account_id
      WHERE e.shop_id=$1 AND e.id=$2`,[scope.shopId,req.params.id]);
    if(result.rowCount!==1)return res.status(404).json({error:'Verified ledger-linked payment voucher not found. Historical unlinked records require reconciliation.'});
    const p=result.rows[0];
    if(!p.method||!Number.isFinite(Number(p.amount))||Number(p.amount)<=0)return res.status(409).json({error:'Payment ledger requires reconciliation.'});
    const {activeShopName}=getActiveShopContext(db,req);
    const profile=(db.settings.shopProfiles||[]).find(s=>s.id===scope.shopId);
    const pdf=await renderArsDisbursementVoucherPdf({id:p.id,kind:'Expense',date:p.day,amount:Number(p.amount),payee:p.payee,reference:p.reference,method:p.method,account:p.account,recordedBy:p.recorded_by,note:p.note||undefined},activeShopName,resolvePrintableLogoBuffer(profile?.logoUrl||''),profile||db.settings);
    res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="voucher-'+p.id.replace(/[^a-zA-Z0-9_-]/g,'-')+'.pdf"');return res.send(pdf);
  }catch(error){console.error('Disbursement voucher generation failed',error);return res.status(500).json({error:'Unable to generate payment voucher.'});}
});
app.post('/api/manual-expenses',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database writes are disabled until recovery.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Expense shop access denied.'});
  const desc=String(req.body?.desc||'').trim();
  const category=String(req.body?.category||'Other').trim();
  const amount=Number(req.body?.amount);
  const {sourceAccountId,requestId,paymentMethod}=req.body||{};
  const linked=sourceAccountId!==undefined;
  if(!desc||desc.length>1000||!category||category.length>100||
     !Number.isFinite(amount)||amount<=0||amount>1_000_000_000||
     Math.abs(amount*100-Math.round(amount*100))>0.00001||
     (linked&&(typeof sourceAccountId!=='string'||!sourceAccountId.trim()||sourceAccountId.length>200||!validChequeRequestId(requestId)||!['Cash','Bank Transfer'].includes(paymentMethod)))){
    return res.status(400).json({error:'Enter valid expense details and a matching payment source.'});
  }
  const expense:ManualExpense={id:'exp-'+(linked?requestId:randomUUID()),shopId:scope.shopId,desc,amount,category,date:reportDay(new Date())};
  try{
    const result=await recordPaidExpense(pool,{...expense,shopId:scope.shopId,recordedBy:scope.recordedBy,role:(req as AppRequest).authUser?.role||'Store Manager',sourceAccountId,paymentMethod});
    expense.date=result.date;
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Invalid expense details.','Expense request identifier already used for different details.','Select an active expense account matching the payment method.','Insufficient recorded funds for expense.'].includes(message))return res.status(409).json({error:message});
    console.error('Expense recording failed',error);return res.status(500).json({error:'Unable to confirm expense. Retry the same request identifier.'});
  }
  try{
    const refreshed=await loadStateFromNormalized();
    if(!refreshed)throw Error('Cannot reload committed expense');
    db=refreshed;
  }catch(error){databaseWriteHealthy=false;console.error('Expense committed but refresh failed; writes disabled',error);}
  return res.status(201).json(expense);
});

// Products Routes
const normalizeVariantAttributes = (raw: unknown): Record<string, string> => {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const entries = Object.entries(raw as Record<string, unknown>)
    .map(([key, value]) => [String(key || '').trim(), String(value || '').trim()] as const)
    .filter(([key, value]) => key.length > 0 && value.length > 0);
  return Object.fromEntries(entries);
};

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const ensureNonNegative = (label: string, value: unknown): string | null => {
  if (!isFiniteNumber(Number(value))) {
    return `${label} must be a valid number`;
  }
  if (Number(value) < 0) {
    return `${label} cannot be negative`;
  }
  return null;
};

const validateVariants = (variants: ProductVariant[] | undefined): string | null => {
  if (!variants || variants.length === 0) {
    return null;
  }

  const skuSet = new Set<string>();
  const barcodeSet = new Set<string>();
  for (let i = 0; i < variants.length; i += 1) {
    const variant = variants[i];
    const label = `Variant ${i + 1}`;
    if (!String(variant.name || '').trim()) {
      return `${label} name is required`;
    }
    if (!String(variant.sku || '').trim()) {
      return `${label} SKU is required`;
    }
    if (!String(variant.barcode || '').trim()) {
      return `${label} barcode is required`;
    }

    const skuKey = String(variant.sku).trim().toLowerCase();
    const barcodeKey = String(variant.barcode).trim().toLowerCase();
    if (skuSet.has(skuKey)) {
      return `${label} SKU must be unique within product variants`;
    }
    if (barcodeSet.has(barcodeKey)) {
      return `${label} barcode must be unique within product variants`;
    }
    skuSet.add(skuKey);
    barcodeSet.add(barcodeKey);

    const numericChecks: Array<[string, unknown]> = [
      [`${label} cost price`, variant.costPrice],
      [`${label} retail price`, variant.sellingPrice],
      [`${label} wholesale price`, variant.wholesalePrice ?? 0],
      [`${label} dealer price`, variant.dealerPrice ?? 0],
      [`${label} stock quantity`, variant.quantity],
      [`${label} reorder level`, variant.reorderLevel],
    ];

    for (const [field, value] of numericChecks) {
      const check = ensureNonNegative(field, value);
      if (check) {
        return check;
      }
    }
  }

  return null;
};

const validateProductPayload = (payload: Omit<Product, 'id' | 'shopId'>): string | null => {
  if (!payload.name.trim()) {
    return 'Product name is required';
  }
  if (!payload.sku.trim()) {
    return 'Product SKU is required';
  }
  if (!payload.barcode.trim()) {
    return 'Product barcode is required';
  }
  if (!payload.category.trim()) {
    return 'Product category is required';
  }

  const numericChecks: Array<[string, unknown]> = [
    ['Cost price', payload.costPrice],
    ['Retail price', payload.sellingPrice],
    ['Wholesale price', payload.wholesalePrice ?? 0],
    ['Dealer price', payload.dealerPrice ?? 0],
    ['Stock quantity', payload.quantity],
    ['Reorder level', payload.reorderLevel],
  ];

  for (const [field, value] of numericChecks) {
    const check = ensureNonNegative(field, value);
    if (check) {
      return check;
    }
  }

  return validateVariants(payload.variants);
};

const validateCheckoutPayload = (cartItems: any[]): string | null => {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    return 'Cart is empty';
  }

  for (let i = 0; i < cartItems.length; i += 1) {
    const item = cartItems[i];
    const label = `Cart item ${i + 1}`;
    if (!item || !item.product || !String(item.product.id || '').trim()) {
      return `${label} is missing product reference`;
    }
    const quantity = Number(item.quantity);
    // Quantities use PostgreSQL INTEGER columns. Do not silently round fractions.
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      return `${label} quantity must be a positive whole number`;
    }
    const discountPct = Number(item.discount || 0);
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100 || roundMoney(discountPct)!==discountPct) {
      return `${label} discount percent must be between 0 and 100 with at most two decimals`;
    }
    const amountDiscount = Number(item.discountAmount || 0);
    if (!validStoredMoney(amountDiscount)) {
      return `${label} discount amount must be valid to two decimal places`;
    }
  }

  return null;
};

const normalizeProductVariants = (rawVariants: unknown, fallback: { name: string; sku: string; barcode: string; costPrice: number; sellingPrice: number; quantity: number; reorderLevel: number; wholesalePrice: number; dealerPrice: number }): ProductVariant[] => {
  if (!Array.isArray(rawVariants) || rawVariants.length === 0) {
    return [];
  }

  return rawVariants.map((variant: any, index) => {
    const variantName = String(variant?.name || `${fallback.name} Variant ${index + 1}`).trim();
    const sku = String(variant?.sku || `${fallback.sku}-V${index + 1}`).trim();
    const barcode = String(variant?.barcode || `${fallback.barcode}${index + 1}`).trim();
    const costPrice = Number(variant?.costPrice ?? fallback.costPrice) || 0;
    const sellingPrice = Number(variant?.sellingPrice ?? fallback.sellingPrice) || 0;
    const quantity = Number(variant?.quantity ?? 0) || 0;
    const reorderLevel = Number(variant?.reorderLevel ?? fallback.reorderLevel) || 0;
    const wholesalePrice = Number(variant?.wholesalePrice ?? 0) || 0;
    const dealerPrice = Number(variant?.dealerPrice ?? 0) || 0;

    return {
      id: String(variant?.id || `var-${Date.now()}-${index + 1}`),
      name: variantName,
      unit: String(variant?.unit || 'Piece').trim() || 'Piece',
      sku,
      barcode,
      qrCode: variant?.qrCode ? String(variant.qrCode) : undefined,
      costPrice,
      sellingPrice,
      wholesalePrice,
      dealerPrice,
      quantity,
      reorderLevel,
      weight: variant?.weight != null ? Number(variant.weight) : undefined,
      attributes: normalizeVariantAttributes(variant?.attributes),
    };
  });
};

const normalizeIncomingProduct = (body: any, previous?: Product): Omit<Product, 'id' | 'shopId'> => {
  const name = String(body?.name || previous?.name || '').trim();
  const sku = String(body?.sku || previous?.sku || '').trim();
  const barcode = String(body?.barcode || previous?.barcode || '').trim();
  const category = String(body?.category || previous?.category || '').trim();
  const brand = String(body?.brand || previous?.brand || '').trim();

  const base = {
    name,
    sku,
    barcode,
    costPrice: Number(body?.costPrice ?? previous?.costPrice ?? 0) || 0,
    sellingPrice: Number(body?.sellingPrice ?? previous?.sellingPrice ?? 0) || 0,
    quantity: Number(body?.quantity ?? previous?.quantity ?? 0) || 0,
    reorderLevel: Number(body?.reorderLevel ?? previous?.reorderLevel ?? 0) || 0,
    wholesalePrice: Number(body?.wholesalePrice ?? previous?.wholesalePrice ?? 0) || 0,
    dealerPrice: Number(body?.dealerPrice ?? previous?.dealerPrice ?? 0) || 0,
  };

  const variants = normalizeProductVariants(body?.variants, base);
  const primaryVariant = variants[0];
  const quantity = variants.length > 0 ? variants.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0) : base.quantity;

  return {
    name,
    sku: primaryVariant?.sku || sku,
    barcode: primaryVariant?.barcode || barcode,
    qrCode: String(body?.qrCode || previous?.qrCode || '').trim() || undefined,
    internalCode: body?.internalCode ? String(body.internalCode).trim().toUpperCase() : previous?.internalCode,
    imageUrl: String(body?.imageUrl || previous?.imageUrl || '').trim() || '',
    images: Array.isArray(body?.images) ? body.images.map((item: unknown) => String(item || '').trim()).filter(Boolean) : (previous?.images || []),
    brand,
    category,
    description: String(body?.description || previous?.description || '').trim(),
    longDescription: String(body?.longDescription || previous?.longDescription || '').trim() || undefined,
    status: body?.status === 'Inactive' ? 'Inactive' : 'Active',
    costPrice: primaryVariant?.costPrice ?? base.costPrice,
    sellingPrice: primaryVariant?.sellingPrice ?? base.sellingPrice,
    wholesalePrice: primaryVariant?.wholesalePrice ?? base.wholesalePrice,
    dealerPrice: primaryVariant?.dealerPrice ?? base.dealerPrice,
    quantity,
    reorderLevel: primaryVariant?.reorderLevel ?? base.reorderLevel,
    warranty: String(body?.warranty || previous?.warranty || 'No Warranty').trim() || 'No Warranty',
    location: String(body?.location || previous?.location || '').trim() || undefined,
    variants: variants.length > 0 ? variants : undefined,
  };
};

const applyProductStockDelta = (product: Product, delta: number): Product => {
  const stockDelta = Number(delta) || 0;
  const nextProduct: Product = {
    ...product,
    variants: Array.isArray(product.variants) ? product.variants.map((variant) => ({ ...variant })) : product.variants,
  };

  if (stockDelta === 0) {
    return nextProduct;
  }

  if (!Array.isArray(nextProduct.variants) || nextProduct.variants.length === 0) {
    nextProduct.quantity = Math.max(0, Number(nextProduct.quantity || 0) + stockDelta);
    return nextProduct;
  }

  if (stockDelta > 0) {
    nextProduct.variants[0].quantity = Math.max(0, Number(nextProduct.variants[0].quantity || 0) + stockDelta);
  } else {
    let remaining = Math.abs(stockDelta);
    for (const variant of nextProduct.variants) {
      if (remaining <= 0) {
        break;
      }

      const currentQty = Math.max(0, Number(variant.quantity || 0));
      const reduction = Math.min(currentQty, remaining);
      variant.quantity = currentQty - reduction;
      remaining -= reduction;
    }
  }

  nextProduct.quantity = nextProduct.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant.quantity || 0)), 0);
  return nextProduct;
};

app.post('/api/admin/sample-records', requireRole(['Super Admin']), async (req, res) => {
  const { activeShopId, activeShopName } = getActiveShopContext(db, req);
  if (req.body?.shopId !== activeShopId) {
    return res.status(409).json({ error: 'Select the test branch again before adding samples.' });
  }
  const actor = (req as AppRequest).authUser!;
  const branchTag = createHash('sha256').update(activeShopId).digest('hex').slice(0, 12);
  const prefix = 'sample-v1-' + branchTag + '-';
  let added = 0;
  let problem = false;
  try {
    const materials = [
      { code: 'TILE', label: 'Floor tiles 2 × 2 ft', unit: 'Box of 4 tiles', cost: 2000, price: 2800, wholesale: 2500, stock: 8 },
      { code: 'BOLT', label: 'M8 hex bolts', unit: 'Box of 100', cost: 950, price: 1500, wholesale: 1250, stock: 40 },
      { code: 'HINGE', label: 'Stainless door hinges', unit: 'Pair', cost: 360, price: 600, wholesale: 490, stock: 60 },
      { code: 'DISC', label: '115 mm cutting discs', unit: 'Pack of 10', cost: 1400, price: 2100, wholesale: 1800, stock: 20 },
    ];
    for (const item of materials) {
      const id = prefix + item.code;
      if (db.products.some(p => p.id === id)) continue;
      const sku = 'TEST-' + item.code + '-' + branchTag;
      const product = normalizeIncomingProduct({
        name: '[TEST] ' + item.label + ' · ' + item.unit, sku, barcode: sku + '-BC',
        brand: 'ARS Test', category: 'Test Hardware', description: item.unit,
        costPrice: item.cost, sellingPrice: item.price, wholesalePrice: item.wholesale,
        quantity: item.stock, reorderLevel: 5, location: 'Test rack A',
      });
      await createProductWithIntake({ ...product, id, shopId: activeShopId }, actor.name, actor.role, activeShopName);
      added++;
    }
    for (const [code, name] of [['north', 'North Road Hardware'], ['central', 'Central Builders Supply']]) {
      const id = prefix + code;
      if (db.customers.some(c => c.id === id)) continue;
      await insertCustomer({ id, shopId: activeShopId, name: '[TEST] ' + name, phone: '', email: '',
        address: 'Sample customer address', creditLimit: 50000, creditBalance: 0, loyaltyBalance: 0, purchaseCount: 0 });
      added++;
    }
    if (!db.suppliers.some(s => s.id === prefix + 'supplier')) {
      await insertSupplier({ id: prefix + 'supplier', shopId: activeShopId, name: '[TEST] Import supplier',
        companyName: '[TEST] Hardware Export Co.', phone: '', email: '', address: 'Sample supplier address', taxNumber: '' });
      added++;
    }
    if (!db.employees.some(e => e.id === prefix + 'rep')) {
      await pool.query(
        `INSERT INTO employees(id,shop_id,name,role,salary,attendance_status,performance_score)
         VALUES($1,$2,$3,'Cashier',0,'Present',85)`,
        [prefix + 'rep', activeShopId, '[TEST] Sales Representative']);
      added++;
    }
  } catch (error) {
    problem = true;
    console.error('Could not finish adding sample records', error);
  }
  // Each ordinary intake commits its own stock and audit records. Refresh even
  // after partial progress so retrying skips completed rows and preserves sales.
  try {
    const fresh = await loadStateFromNormalized();
    if (!fresh) throw new Error('Empty state');
    db = fresh;
  } catch {
    databaseWriteHealthy = false;
    return res.status(503).json({ error: 'Could not reload the database after sample setup.' });
  }
  if (problem) return res.status(409).json({ error: 'Sample setup stopped. Existing records were kept. Check the server log and retry.' });
  return res.json({ added });
});

// Packaging definitions are drafts until shared-stock transaction support is enabled.
app.get('/api/products/:id/packaging-draft', requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  try {
    const configuration = await getPackagingDraft(pool, activeShopId, req.params.id);
    res.json({ configuration, active: false });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});
app.put('/api/products/:id/packaging-draft', requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const authUser = (req as AppRequest).authUser;
  try {
    const configuration = await savePackagingDraft(pool, activeShopId, req.params.id, authUser?.name || 'Inventory Staff', req.body?.configuration);
    res.json({ configuration, active: false });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

app.get('/api/products/:id/packaging-eligibility', requireRole(['Super Admin','Store Manager']), async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try {res.json({...await checkPackagingActivation(pool,activeShopId,req.params.id),pilotEnabled:sharedStockActivationEnabled()});}
  catch(error){res.status(409).json({error:(error as Error).message});}
});
app.put('/api/products/:id/packaging-prices',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const auth=(req as AppRequest).authUser;
  try{
    const configuration=await updatePackagingPrices(pool,activeShopId,req.params.id,auth?.name||'Manager',auth?.role||'',req.body?.expected,req.body?.configuration);
    try{const fresh=await loadStateFromNormalized();if(!fresh)throw Error('Reload failed');db=fresh;}
    catch{databaseWriteHealthy=false;return res.status(503).json({error:'Price change committed but reload failed. Reconcile before retrying.'});}
    res.json({configuration,active:true});
  }catch(error){res.status(409).json({error:(error as Error).message});}
});
app.get('/api/products/:id/packaging-history',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try{
    const product=await pool.query('SELECT id FROM products WHERE id=$1 AND shop_id=$2',[req.params.id,activeShopId]);
    if(!product.rowCount)return res.status(404).json({error:'Product not found in this shop.'});
    res.json({lines:await listLegacyInvoiceLines(pool,activeShopId,req.params.id)});
  }catch(error){res.status(409).json({error:(error as Error).message});}
});
app.post('/api/products/:id/packaging-convert',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const auth=(req as AppRequest).authUser;
  try{
    const conversion=await convertLegacyPackaging(pool,activeShopId,req.params.id,auth?.name||'Manager',auth?.role||'',req.body||{});
    try{const fresh=await loadStateFromNormalized();if(!fresh)throw Error('Reload failed');db=fresh;}
    catch{databaseWriteHealthy=false;return res.status(503).json({error:'Conversion committed but reload failed. Reconcile before retrying.'});}
    res.json({conversion,active:true});
  }catch(error){res.status(409).json({error:(error as Error).message});}
});
app.post('/api/products/:id/packaging-activate',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const auth=(req as AppRequest).authUser;
  try {
    const configuration=await activatePackaging(pool,activeShopId,req.params.id,auth?.name||'Manager',auth?.role||'',req.body?.confirmed);
    try {const fresh=await loadStateFromNormalized();if(!fresh)throw new Error('Reload failed');db=fresh;}
    catch(error){databaseWriteHealthy=false;return res.status(503).json({error:'Activation committed but reload failed. Reconcile before retrying.'});}
    res.json({configuration,active:true});
  }catch(error){res.status(409).json({error:(error as Error).message});}
});

app.post('/api/products', requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']), async (req, res) => {
  const authUser = (req as AppRequest).authUser;
  const { activeShopId, activeShopName } = getActiveShopContext(db, req);
  const normalizedPayload:ReturnType<typeof normalizeIncomingProduct> & Pick<Product,'saleRules'> = normalizeIncomingProduct(req.body);
  try{normalizedPayload.saleRules=parseRules(req.body?.saleRules);}catch(error){return res.status(400).json({error:(error as Error).message});}
  if(req.body?.sharedStockUnits!==undefined){
    if(!['Super Admin','Store Manager'].includes(authUser?.role||''))return res.status(403).json({error:'Manager authorization required for shared stock.'});
    if(!sharedStockActivationEnabled())return res.status(409).json({error:'Shared-stock activation is disabled by system configuration.'});
    try{
      if(typeof req.body.quantity!=='number'||!Number.isSafeInteger(req.body.quantity)||req.body.quantity<0||req.body.quantity>2147483647||
         typeof req.body.costPrice!=='number'||!Number.isFinite(req.body.costPrice)||
         typeof req.body.sellingPrice!=='number'||!Number.isFinite(req.body.sellingPrice))throw Error('Enter valid opening stock and base prices.');
      normalizedPayload.sharedStockUnits=parseNewPackaging(req.body.sharedStockUnits);
    }catch(error){return res.status(400).json({error:(error as Error).message});}
  }
  if(!(normalizedPayload.sellingPrice>0)||normalizedPayload.variants?.some(v=>!(v.sellingPrice>0))||
    normalizedPayload.sharedStockUnits?.units.some(u=>!(u.sellingPrice>0)))
    return res.status(400).json({error:'New products require positive retail prices.'});
  const priceIssue=registrationPriceIssue(req.body,normalizedPayload.sharedStockUnits);
  if(priceIssue)return res.status(400).json({error:priceIssue});
  const payloadError = validateProductPayload(normalizedPayload);
  if (payloadError) {
    return res.status(400).json({ error: payloadError });
  }
  const newProduct: Product = {
    ...normalizedPayload,
    id: 'prod-' + randomUUID(),
    shopId: activeShopId,
    imageUrl: normalizedPayload.imageUrl || '',
    quantity: Number(normalizedPayload.quantity) || 0,
    costPrice: Number(normalizedPayload.costPrice) || 0,
    sellingPrice: Number(normalizedPayload.sellingPrice) || 0,
    reorderLevel: Number(normalizedPayload.reorderLevel) || 10,
  };
  if (!Number.isSafeInteger(newProduct.quantity) || newProduct.quantity < 0 ||
      !Number.isSafeInteger(newProduct.reorderLevel) || newProduct.reorderLevel < 0 ||
      (newProduct.variants || []).some((v) =>
        !Number.isSafeInteger(v.quantity) || v.quantity < 0)) {
    return res.status(400).json({ error: 'Product stock quantities must be nonnegative whole numbers.' });
  }
  try {
    await createProductWithIntake(newProduct, authUser?.name || 'System',
      authUser?.role || 'Inventory Staff', activeShopName);
    if(newProduct.sharedStockUnits){
      const base=newProduct.sharedStockUnits.units.find(u=>u.baseUnits===1)!;
      newProduct.wholesalePrice=base.wholesalePrice||0;newProduct.dealerPrice=base.dealerPrice||0;
    }
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Could not reload committed product');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Product created but state refresh failed; further writes disabled', error);
  }
  res.json(newProduct);
});

app.put('/api/products/:id', requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']), async (req, res) => {
  const { activeShopId, activeShopName } = getActiveShopContext(db, req);
  const authUser = (req as AppRequest).authUser;
  const current = db.products.find((p) => p.id === req.params.id && p.shopId === activeShopId);
  if (!current) return res.status(404).json({ error: 'Product not found in this shop' });
  const expectedStockQuantity=req.body?.expectedStockQuantity;
  const expectedVariantStock=req.body?.expectedVariantStock;
  if(expectedStockQuantity!==undefined&&(!Number.isSafeInteger(expectedStockQuantity)||expectedStockQuantity<0))return res.status(400).json({error:'Invalid original stock quantity.'});
  if(expectedVariantStock!==undefined&&(!Array.isArray(expectedVariantStock)||expectedVariantStock.some((v:any)=>!v||typeof v.id!=='string'||!Number.isSafeInteger(v.quantity)||v.quantity<0)||new Set(expectedVariantStock.map((v:any)=>v.id)).size!==expectedVariantStock.length))return res.status(400).json({error:'Invalid original variant stock.'});
  const normalized = normalizeIncomingProduct(req.body, current);
  const variantsProvided = Array.isArray(req.body?.variants);
  const validation = validateProductPayload(normalized);
  if (validation) return res.status(400).json({ error: validation });

  // Legacy editing could silently spread stock adjustments across variants.
  // Require explicit per-variant quantities when stock of variant-managed SKUs changes.
  const originalVariants = current.variants || [];
  const variants = variantsProvided ? normalized.variants || [] : originalVariants;
  if (originalVariants.length && !variantsProvided &&
      Number(normalized.quantity) !== current.quantity) {
    return res.status(400).json({
      error: 'Edit the individual variants to adjust stock on a variant-managed product.',
    });
  }
  const quantity = variants.length
    ? variants.reduce((sum, v) => sum + Number(v.quantity), 0)
    : Number(normalized.quantity);
  if (!Number.isSafeInteger(quantity) || quantity < 0 ||
      !Number.isSafeInteger(normalized.reorderLevel) || normalized.reorderLevel < 0 ||
      variants.some((v) => !Number.isSafeInteger(v.quantity) || v.quantity < 0)) {
    return res.status(400).json({ error: 'Stock and reorder quantities must be nonnegative whole numbers.' });
  }

  let saleRules=current.saleRules;
  try{if(Object.hasOwn(req.body,'saleRules'))saleRules=parseRules(req.body.saleRules);}catch(error){return res.status(400).json({error:(error as Error).message});}
  const updated: Product = {
    ...current, ...normalized, saleRules, id: current.id, shopId: activeShopId,
    variants: variants.length ? variants : undefined,
    quantity,
  };
  try {
    await updateProductWithAudit(updated, expectedStockQuantity??current.quantity,
      authUser?.name || 'Supervisor', authUser?.role || 'Inventory Staff',
      activeShopName, String(req.body?.reason || 'Manual Product Adjustment').slice(0, 300),expectedVariantStock);
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Could not reload updated product');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Product edit committed but cache refresh failed; writes disabled', error);
  }
  res.json(updated);
});

app.delete('/api/products/:id', requireRole(['Super Admin']), async (req, res) => {
  const authUser = (req as AppRequest).authUser;
  const { activeShopId } = getActiveShopContext(db, req);
  const product = db.products.find((p) => p.id === req.params.id && p.shopId === activeShopId);
  if (!product) return res.status(404).json({ error: 'Product not found in this shop' });
  try {
    // Archive the SKU; deleting it would break historical invoices and stock logs.
    await archiveProduct(product.id, activeShopId,
      authUser?.name || 'Admin', authUser?.role || 'Super Admin');
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  const archived = { ...product, status: 'Inactive' as const };
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot reload archived product');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Product archived but cache refresh failed; writes disabled', error);
  }
  res.json({ success: true, archived: true, id: product.id, product: archived });
});

// POS Transaction Checkout Route
// A lost HTTP response does not establish failure. Only the original
// operator, shop and exact request can obtain a completed invoice number.
app.get('/api/transactions/checkout-outcome',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  res.set('Cache-Control','no-store');
  const scope=chequeShopAccess(req);
  if(!scope||!scope.recordedBy)return res.status(403).json({error:'Invoice shop access denied.'});
  const id=req.get('X-ARS-Request-Id'),hash=req.get('X-ARS-Request-Hash');
  if(!validChequeRequestId(id)||!hash||!/^[a-f0-9]{64}$/.test(hash))return res.status(400).json({error:'Invalid receipt reference.'});
  try{
    const result=await pool.query(`SELECT t.id,t.invoice_number FROM ars_invoice_requests r
      JOIN sales_transactions t ON t.id=r.id AND t.shop_id=r.shop_id
      WHERE r.id=$1 AND r.shop_id=$2 AND r.actor=$3 AND r.fingerprint=$4
      AND t.status='Completed' AND t.refunded_at IS NULL`,['tx-'+id,scope.shopId,scope.recordedBy,hash]);
    const row=result.rows[0];
    if(result.rows.length!==1||!row.invoice_number)return res.json({state:'unconfirmed'});
    return res.json({state:'saved',id:row.id,invoiceNumber:row.invoice_number});
  }catch{return res.status(503).json({state:'unconfirmed'});}
});

app.post('/api/transactions', requireRole(['Super Admin', 'Store Manager', 'Cashier']), async (req, res) => {
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const { destinationAccountId, cartItems, customerId, customerName, customerPhone, customerAddress, cashierName, salesRepId, paymentMethod, paymentStatus, wholesaleMeta, discountAmount, cashReceived } = req.body;
  const requestId=req.body.requestId;
  if(requestId!==undefined&&!validChequeRequestId(requestId))return res.status(400).json({error:'Invalid invoice request identifier.'});
  const draftRevision=req.body.draftRevision;
  if(draftRevision!==undefined&&(!requestId||(draftRevision!==null&&!validInvoiceDraftRevision(draftRevision))))return res.status(400).json({error:'Saved draft checkout requires its exact revision and invoice request identifier.'});
  const txId = requestId ? `tx-${requestId}` : `tx-${randomUUID()}`;
  let financialPayment:{destinationAccountId:string;recordedBy:string;effectiveDate:string}|undefined;
  if(destinationAccountId!==undefined){
    const scope=chequeShopAccess(req);
    const auth=(req as AppRequest).authUser;
    if(!scope||!auth||!['Super Admin','Store Manager'].includes(auth.role))return res.status(403).json({error:'Financial invoice payment access denied.'});
    if(typeof destinationAccountId!=='string'||!destinationAccountId.trim()||destinationAccountId.length>200||!['Cash','Bank Transfer'].includes(paymentMethod))return res.status(400).json({error:'Select a valid cash or bank payment account.'});
    financialPayment={destinationAccountId,recordedBy:scope.recordedBy,effectiveDate:reportDay(new Date())};
  }
  const { activeShopId, activeShopName } = getActiveShopContext(db, req);

  const actor=(req as AppRequest).authUser?.email;
  const request=requestId&&actor?{actor,fingerprint:createHash('sha256').update(JSON.stringify(req.body)).digest('hex')}:undefined;
  let creditTerms:{dueDate:string;evidence:string;recordedBy:string}|undefined;
  if(req.body.creditTerms!==undefined){
    const terms=req.body.creditTerms;
    const auth=(req as AppRequest).authUser;
    if(!request||!auth||!['Super Admin','Store Manager'].includes(auth.role))return res.status(403).json({error:'Credit payment terms require manager authorization and a protected invoice request.'});
    if(paymentMethod!=='Credit Account'||!terms||typeof terms.dueDate!=='string'||typeof terms.evidence!=='string'||!terms.evidence.trim()||terms.evidence.trim().length>500||!/^\d{4}-\d{2}-\d{2}$/.test(terms.dueDate)||!Number.isFinite(Date.parse(terms.dueDate))||new Date(terms.dueDate).toISOString().slice(0,10)!==terms.dueDate)return res.status(400).json({error:'Invalid agreed credit payment terms.'});
    creditTerms={dueDate:terms.dueDate,evidence:terms.evidence.trim(),recordedBy:request.actor};
  }
  if(request){
    const scope=chequeShopAccess(req);
    if(!scope||scope.shopId!==activeShopId)return res.status(403).json({error:'Invoice shop access denied.'});
    const prior=await pool.query('SELECT shop_id,actor,fingerprint FROM ars_invoice_requests WHERE id=$1',[txId]);
    if(prior.rowCount){
      const row=prior.rows[0];
      if(row.shop_id!==activeShopId||row.actor!==actor||row.fingerprint!==request.fingerprint)return res.status(409).json({error:'Invoice request identifier already used for different details.'});
      const saved=await loadStateFromNormalized();
      const existing=saved?.transactions.find(t=>t.id===txId&&t.shopId===activeShopId);
      if(!existing)return res.status(503).json({error:'Invoice recorded but cannot be loaded. Check invoice history.'});
      return res.json(existing);
    }
  }

  let checkoutCheque:CheckoutCheque|undefined;
  let checkoutCheques:CheckoutChequeAllocation[]|undefined;
  if(req.body.checkoutCheque!==undefined&&req.body.checkoutCheques!==undefined)return res.status(400).json({error:'Choose one checkout cheque format.'});
  if(req.body.checkoutCheque!==undefined||req.body.checkoutCheques!==undefined){
    const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
    if(!request||!scope||scope.shopId!==activeShopId||!auth||!['Super Admin','Store Manager'].includes(auth.role))return res.status(403).json({error:'Direct cheque billing requires manager authorization.'});
    if(paymentMethod!=='Credit Account'||financialPayment)return res.status(400).json({error:'A pending cheque must be recorded as customer credit, not cleared funds.'});
    try{if(req.body.checkoutCheques!==undefined)checkoutCheques=normalizeCheckoutCheques(req.body.checkoutCheques,reportDay(new Date()));else checkoutCheque=normalizeCheckoutCheque(req.body.checkoutCheque,reportDay(new Date()));}catch(error){return res.status(400).json({error:(error as Error).message});}
  }
  if(wholesaleMeta&&typeof wholesaleMeta==='object'){
    if(Object.hasOwn(wholesaleMeta,'stockUnitLabels'))return res.status(400).json({error:'Stock labels are server-generated.'});
    for(const field of ['transportCharges','deliveryCharges']){
      const charge=wholesaleMeta[field];
      if(charge!==undefined&&(!Number.isFinite(charge)||charge<0||charge>1e9||Math.round(charge*100)/100!==charge))
        return res.status(400).json({error:'Enter nonnegative transport and delivery amounts with up to two decimals.'});
    }
  }
  if(wholesaleMeta&&typeof wholesaleMeta==='object'&&Object.prototype.hasOwnProperty.call(wholesaleMeta,'checkoutPaymentSummary'))return res.status(400).json({error:'Checkout payment summary is server-generated.'});
  let immediatePayments:ImmediateCheckoutPayment[]|undefined;
  if(req.body.immediatePayments!==undefined){
    const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
    if(!request||!scope||scope.shopId!==activeShopId||!auth||!['Super Admin','Store Manager'].includes(auth.role))return res.status(403).json({error:'Mixed payment requires manager authorization.'});
    if(paymentMethod!=='Credit Account'||financialPayment||checkoutCheque||req.body.immediatePaymentConfirmed!==true||cashReceived!==undefined)return res.status(400).json({error:'Confirm actual mixed-payment receipts and use the credit invoice workflow.'});
    try{immediatePayments=normalizeImmediateCheckoutPayments(req.body.immediatePayments);}catch(error){return res.status(400).json({error:(error as Error).message});}
  }else if(req.body.immediatePaymentConfirmed!==undefined)return res.status(400).json({error:'No mixed payment details supplied.'});
  if(creditTerms&&creditTerms.dueDate<reportDay(new Date()))return res.status(400).json({error:'Due date cannot precede the invoice date.'});

  const mode=wholesaleMeta?.billingMode;
  if(wholesaleMeta?.minimumReason&&((req as AppRequest).authUser?.role!=='Super Admin'||typeof wholesaleMeta.minimumReason!=='string'||wholesaleMeta.minimumReason.length>250))
    return res.status(403).json({error:'Owner approval required.'});
  if(wholesaleMeta?.paperReference||wholesaleMeta?.paperDate){
    if(!request||!['Super Admin','Store Manager'].includes((req as AppRequest).authUser?.role||''))return res.status(403).json({error:'Manager access required for paper bills.'});
    try{Object.assign(wholesaleMeta,paperEntry(wholesaleMeta.paperReference,wholesaleMeta.paperDate,reportDay(new Date())));}
    catch(error){return res.status(400).json({error:(error as Error).message});}
  }
  let walkIn=false;
  try {
    walkIn=checkSaleMode(mode,customerId,paymentMethod,paymentStatus,!!request,
      ['Super Admin','Store Manager'].includes((req as AppRequest).authUser?.role||''));
    if(wholesaleMeta?.receiptFormat!==undefined&&(!mode||!['thermal','thermal58','a4'].includes(wholesaleMeta.receiptFormat)))
      throw Error('Invalid receipt format.');
  }catch(error){return res.status(400).json({error:(error as Error).message});}
  // Sales Representative is explicitly selected from registered ARS staff.
  // The signed-in operator stays separate for internal audit purposes only.
  const rep = db.employees.find(employee =>
    employee.id === String(salesRepId || '') && employee.shopId === activeShopId);
  if ((mode!=='retail'||salesRepId) && (!rep || !rep.name?.trim())) {
    return res.status(400).json({ error: 'Select a registered Sales Representative for this invoice.' });
  }

  // No anonymous debt. Only an explicitly paid retail bill can use the walk-in identity.
  if (!customerId || (customerId === 'cust-walkin'&&!walkIn)) {
    return res.status(400).json({ error: 'Select a registered wholesale customer shop before issuing an invoice.' });
  }
  // Checkout is always tied to the signed-in operator's active shop.
  const checkoutCustomer = customerId && customerId !== 'cust-walkin'
    ? db.customers.find((c) => c.id === customerId && c.shopId === activeShopId)
    : undefined;
  if (customerId && customerId !== 'cust-walkin' && !checkoutCustomer) {
    return res.status(400).json({ error: 'Customer is not available in this shop' });
  }
  const buyerName = walkIn?'Walk-in Customer':checkoutCustomer?.name?.trim();
  if (!buyerName) {
    return res.status(400).json({ error: 'Wholesale buyer requires a valid registered shop name.' });
  }

  if (paymentMethod === 'Credit Account' && !checkoutCustomer) {
    return res.status(400).json({ error: 'A registered customer is required for credit sales' });
  }
  const allowedPaymentMethods = new Set([
    'Cash', 'Credit Card', 'Debit Card', 'QR Code', 'Bank Transfer', 'Mobile Wallet', 'Credit Account',
  ]);
  if (!allowedPaymentMethods.has(paymentMethod)) {
    return res.status(400).json({ error: 'Unsupported payment method' });
  }

  const checkoutError = validateCheckoutPayload(cartItems || []);
  if (checkoutError) {
    return res.status(400).json({ error: checkoutError });
  }

  // Double check and decrease stock for each item
  const completedItems = [];
  const pendingStockUpdates: Array<{ product: Product; variantId?: string; quantity: number }> = [];
  const pendingStockLogs: StockLog[] = [];
  const requestedQtyByStockKey = new Map<string, number>();
  let subtotal = 0;

  for (const item of cartItems) {
    const dbProduct = db.products.find((p) => p.id === item.product.id && p.shopId === activeShopId);
    if (!dbProduct) {
      return res.status(400).json({ error: `Product ${item.product.name} not found in catalog` });
    }
    if (dbProduct.status === 'Inactive') {
      return res.status(409).json({ error: `Product ${dbProduct.name} is archived and cannot be sold` });
    }

    const sellingUnitId = String(item.sellingUnitId || '').trim();
    const shared = dbProduct.sharedStockUnits;
    const sellingUnit = shared?.units.find(unit => unit.id === sellingUnitId);
    if ((shared || sellingUnitId) && (!sellingUnit || item.variantId || dbProduct.variants?.length)) {
      return res.status(400).json({ error: 'Select a valid shared selling unit for ' + dbProduct.name });
    }
    const variantId = String(item.variantId || '').trim();
    const variants = Array.isArray(dbProduct.variants) ? dbProduct.variants : [];
    const targetVariant = variantId
      ? variants.find((variant) => variant.id === variantId)
      : undefined;
    // Never turn a missing/invalid variant into a sale of another stock keeping unit.
    if (variantId && !targetVariant) {
      return res.status(400).json({ error: `Selected variant is not available for ${dbProduct.name}` });
    }
    if (!variantId && variants.length > 0) {
      return res.status(400).json({ error: `Select a variant for ${dbProduct.name} before checkout` });
    }

    const quantity = Number(item.quantity) || 0;
    const availableQty = targetVariant ? Number(targetVariant.quantity || 0) : Number(dbProduct.quantity || 0);
    const stockKey = targetVariant ? `${dbProduct.id}:${targetVariant.id}` : dbProduct.id;
    let stockQuantity: number;
    try { stockQuantity = baseQuantity(quantity, sellingUnit?.baseUnits ?? 1); }
    catch { return res.status(400).json({error:'Invalid selling-unit quantity'}); }
    const requestedQty = (requestedQtyByStockKey.get(stockKey) || 0) + stockQuantity;
    if (!Number.isSafeInteger(requestedQty)) {
      return res.status(400).json({ error: 'Requested stock quantity exceeds supported limits' });
    }
    if (availableQty < requestedQty) {
      const stockLabel = targetVariant ? `${dbProduct.name} (${targetVariant.name})` : dbProduct.name;
      return res.status(400).json({
        error: `Insufficient stock for ${stockLabel}. Available: ${availableQty}, requested: ${requestedQty}`,
      });
    }
    requestedQtyByStockKey.set(stockKey, requestedQty);

    const discountPct = lineDiscount(dbProduct.saleRules,stockQuantity,Math.min(100, Math.max(0, Number(item.discount) || 0)));
    const standardUnitPrice = sellingUnit ? sellingUnit.sellingPrice : targetVariant ? Number(targetVariant.sellingPrice || 0) : Number(dbProduct.sellingPrice || 0);
    const rateSource=sellingUnit??targetVariant??dbProduct;
    if(mode){
      try{checkBillRate(rateSource,mode,item);}
      catch(error){return res.status(409).json({error:dbProduct.name+': '+(error as Error).message});}
    }
    let unitSellingPrice = standardUnitPrice;
    let priceOverride: { standardPrice: number; reason: string; tier?:'wholesale'|'dealer' } | undefined;
    if (item.customUnitPrice !== undefined || item.priceOverrideReason !== undefined || item.priceTier !== undefined) {
      const role = (req as AppRequest).authUser?.role;
      if (!request || !['Super Admin','Store Manager'].includes(role || '')) return res.status(403).json({error:'Custom pricing requires manager authorization.'});
      const price = item.customUnitPrice;
      const reason = typeof item.priceOverrideReason === 'string' ? item.priceOverrideReason.trim() : '';
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price > 1_000_000_000 || roundMoney(price) !== price || (item.priceOverrideReason !== undefined && typeof item.priceOverrideReason !== 'string') || reason.length > 250) return res.status(400).json({error:'Enter a valid custom unit price. Optional reason must be at most 250 characters.'});
      unitSellingPrice = price;
      if(item.priceTier!==undefined){
        if((!sellingUnit&&!mode)||!['wholesale','dealer'].includes(item.priceTier))return res.status(400).json({error:'Invalid configured price tier.'});
        try{if(catalogRate(rateSource,item.priceTier)!==price)throw Error('Configured price changed. Reload product.');}
        catch(error){return res.status(409).json({error:(error as Error).message});}
      }
      priceOverride = { standardPrice: standardUnitPrice, reason,...(item.priceTier!==undefined?{tier:item.priceTier}:{}) };
    }
    const rawCost=targetVariant ? Number(targetVariant.costPrice || 0) : Number(dbProduct.costPrice || 0);
    const unitCostPrice = moneyTimesQuantity(rawCost,sellingUnit?.baseUnits??1);
    const pricing=invoiceLinePricing(unitSellingPrice,quantity,discountPct,Number(item.discountAmount??0));
    if(!validStoredMoney(unitSellingPrice)||!Number.isFinite(rawCost)||rawCost<0||!validStoredMoney(unitCostPrice)||!validStoredMoney(pricing.gross)||!validStoredMoney(pricing.lineTotal))return res.status(400).json({error:'Review line price, quantity or recorded unit cost; amount exceeds stored precision or range.'});
    if(pricing.rupeeDiscount!==Number(item.discountAmount??0))return res.status(400).json({error:'Fixed item discount exceeds the amount after the percentage discount.'});
    const lineDiscountAmount=pricing.rupeeDiscount,lineTotal=pricing.lineTotal;

    pendingStockUpdates.push({ product: dbProduct, variantId: targetVariant?.id, quantity });

    const lineProductName = dbProduct.saleRules?.measure?dbProduct.name+' · '+measuredLabel(dbProduct.saleRules.measure,quantity):targetVariant ? `${dbProduct.name} (${targetVariant.name})` : dbProduct.name;
    // Invoice descriptions are snapshots; never mutate product master records.
    // The product's saved description is used when the cashier does not explicitly edit it.
    if (item.invoiceDescription != null && typeof item.invoiceDescription !== 'string') {
      return res.status(400).json({ error: 'Invoice item description must be text.' });
    }
    const descriptionSource = item.invoiceDescription == null
      ? String(dbProduct.description || dbProduct.longDescription || '')
      : item.invoiceDescription;
    const invoiceDescription = descriptionSource.replace(/[\r\n\t]+/g, ' ').trim();
    if (invoiceDescription.length > 250) {
      return res.status(400).json({ error: 'Invoice description must be 250 characters or less.' });
    }
    completedItems.push({
      productId: dbProduct.id,
      productName: lineProductName,
      invoiceDescription,
      variantId: targetVariant?.id,
      variantName: targetVariant?.name,
      variantUnit: dbProduct.saleRules?.measure?measures[dbProduct.saleRules.measure].base:sellingUnit?.label ?? targetVariant?.unit,
      sellingUnitId: sellingUnit?.id,
      sellingUnitLabel: sellingUnit?.label,
      baseUnitsPerSaleUnit: sellingUnit?.baseUnits,
      variantSku: targetVariant?.sku || dbProduct.sku,
      variantBarcode: targetVariant?.barcode,
      quantity,
      sellingPrice: unitSellingPrice,
      priceOverride,
      costPrice: unitCostPrice,
      discount: discountPct,
      discountAmount: lineDiscountAmount,
    });

    subtotal = sumMoney([subtotal,lineTotal]);
    if(!validStoredMoney(subtotal))return res.status(400).json({error:'Invoice subtotal exceeds supported range.'});

    pendingStockLogs.push({
      id: 'log-' + Date.now() + Math.random().toString(36).substring(2, 5),
      shopId: activeShopId,
      date: new Date().toISOString(),
      productId: dbProduct.id,
      productName: lineProductName,
      type: 'Stock Out',
      quantity: -quantity,
      reason: `Invoice Sale Checkout`,
      user: cashierName || 'Cashier',
      referenceId: txId,
    });
  }

  // Validate the persisted display mode against the server-computed invoice subtotal.
  // A discount label must never misrepresent the actual amount charged.
  if (wholesaleMeta && typeof wholesaleMeta === 'object' && wholesaleMeta.invoiceDiscountMode != null) {
    const mode = wholesaleMeta.invoiceDiscountMode;
    if (mode !== 'amount' && mode !== 'percent') {
      return res.status(400).json({ error: 'Invalid invoice discount type' });
    }
    if (mode === 'percent') {
      const percent = Number(wholesaleMeta.invoiceDiscountPercent);
      if (!validStoredMoney(percent) || percent > 100) {
        return res.status(400).json({ error: 'Invoice discount percentage must be between 0 and 100' });
      }
      const expectedAmount = moneyPercent(subtotal, percent);
      if (roundMoney(Number(discountAmount ?? 0)) !== expectedAmount) {
        return res.status(400).json({ error: 'Invoice percentage discount does not match the discounted amount' });
      }
    }
  }

  // Calculate taxes and totals
  const shopProfile = db.settings.shopProfiles?.find(shop => shop.id === activeShopId);
  const requestedInvoiceDiscount=Number(discountAmount ?? 0);
  if(!Number.isFinite(requestedInvoiceDiscount)||requestedInvoiceDiscount<0||requestedInvoiceDiscount>subtotal||requestedInvoiceDiscount>1_000_000_000||roundMoney(requestedInvoiceDiscount)!==requestedInvoiceDiscount)return res.status(400).json({error:'Enter a discount up to the subtotal with at most two decimal places.'});
  const appliedDiscount=appliedInvoiceDiscount(subtotal,requestedInvoiceDiscount);
  const { tax, total } = invoiceTotals(subtotal, shopProfile?.taxRate ?? db.settings.taxRate, appliedDiscount);
  if(!mode&&req.body.reviewedTotal!==undefined&&req.body.reviewedTotal!==total)return res.status(409).json({error:'Prices changed. Review the bill again.'});
  if(mode){
    if(req.body.reviewedTotal!==total||total<=0)return res.status(409).json({error:'Review the current bill total before payment.'});
    if(paymentMethod==='Cash'){
      try{if(typeof cashReceived!=='number')throw Error('Confirm cash received.');cashTender(String(cashReceived),total);}
      catch(error){return res.status(400).json({error:(error as Error).message});}
    }
  }
  const cashPaid = paymentMethod === 'Cash' ? Math.round(Number(cashReceived ?? total) * 100) / 100 : undefined;
  const cashChange = paymentMethod === 'Cash' ? Math.round(Math.max(0, (cashPaid ?? 0) - total) * 100) / 100 : undefined;
  const normalizedPaymentStatus = (paymentMethod === 'Credit Account' ? 'CREDIT SALE' : normalizePaymentStatus(paymentStatus))
    || (paymentMethod === 'Credit Account'
      ? 'CREDIT SALE'
      : ((cashPaid ?? total) <= 0
        ? 'UNPAID'
        : ((cashPaid ?? total) < total ? 'PARTIALLY PAID' : 'PAID')));

  if (!validStoredMoney(total) || !validStoredMoney(tax)) {
    return res.status(400).json({ error: 'Invalid invoice total or tax exceeds supported range' });
  }
  if (paymentMethod === 'Cash' && (!Number.isFinite(cashPaid) || (cashPaid ?? 0) < total)) {
    return res.status(400).json({ error: `Cash received must be at least Rs.${total.toFixed(2)}.` });
  }

  if(financialPayment&&(normalizedPaymentStatus!=='PAID'||total<=0))return res.status(400).json({error:'Financial account posting requires a positive fully paid invoice.'});
  if((checkoutCheque||checkoutCheques)&&total<=0)return res.status(400).json({error:'Direct cheque billing requires a positive invoice total.'});
  let mixedPlan:ReturnType<typeof planMixedCheckout>|undefined;
  try{if(immediatePayments)mixedPlan=planMixedCheckout(total,immediatePayments,checkoutCheques||[]);else if(checkoutCheques)planChequeAllocation(total,checkoutCheques);}catch(error){return res.status(400).json({error:(error as Error).message});}

  // A configured positive customer credit limit is enforced BEFORE stock changes.
  // A zero limit permits collections and cash sales, but no new customer debt.
  if (paymentMethod === 'Credit Account' && checkoutCustomer) {
    const outstanding = Number(checkoutCustomer.creditBalance || 0);
    const limit = Number(checkoutCustomer.creditLimit || 0);
    if (!Number.isFinite(outstanding) || outstanding < 0 || !Number.isFinite(limit) || limit < 0) {
      return res.status(400).json({ error: 'Customer credit account has invalid balances' });
    }
    if(mixedPlan&&limit<=0)return res.status(409).json({error:'Configure a positive customer credit limit before mixed credit billing.'});
    if (limit <= 0) return res.status(409).json({error:'Credit sale blocked: set a positive limit for this customer or use a fully paid sale.'});
    if (Math.round(outstanding * 100)+(mixedPlan?mixedPlan.outstandingCents:Math.round(total*100)) > Math.round(limit * 100)) {
      return res.status(409).json({
        error: `Credit limit exceeded. Available credit: Rs.${Math.max(0, limit - outstanding).toFixed(2)}.`,
      });
    }
  }

  // The PostgreSQL checkout transaction allocates the permanent invoice number.

  const tx: SalesTransaction = {
    id: txId,
    shopId: activeShopId,
    invoiceNumber: '',
    date: new Date().toISOString(),
    customerName: buyerName,
    customerPhone: checkoutCustomer?.phone || undefined,
    customerAddress: checkoutCustomer?.address || undefined,
    customerId: walkIn?'cust-walkin':checkoutCustomer!.id,
    cashierName: (req as AppRequest).authUser?.name || 'System',
    ...(rep?{salesRepId: rep.id, salesRepName: rep.name}:{}),
    items: completedItems,
    subtotal: Math.round(subtotal * 100) / 100,
    tax: tax,
    discountAmount: appliedDiscount,
    total: total,
    cashReceived: cashPaid,
    changeDue: cashChange,
    paymentMethod: paymentMethod || 'Cash',
    paymentStatus: normalizedPaymentStatus as any,
    wholesaleMeta: {...(wholesaleMeta && typeof wholesaleMeta === 'object' ? wholesaleMeta : {}),lineMathVersion:1},
    status: 'Completed',
  };

  // PostgreSQL is authoritative for checkout: the transaction updates only
  // the affected rows and commits everything together, or rolls back all of it.
  // Do not call saveDb() here: it rewrites all normalized tables.
  let settleCheckout:((invoice?:SalesTransaction)=>void)|undefined;
  try {
    // Consume a saved editable draft in the exact same commit as the sale.
    // Replayed invoice requests never consume a subsequently created draft.
    const retireDraft=draftRevision===undefined?undefined:async(client:PoolClient)=>{
      const scope=await invoiceDraftScope(client,req);
      if(!scope||scope.shopId!==activeShopId)throw Error('Saved invoice draft changed or access denied.');
      // New billing clients explicitly assert either an exact saved revision
      // or no saved draft. A draft created in another window must not be left
      // behind as a misleading unpaid copy after an unrelated sale.
      if(draftRevision===null){
        if(await readInvoiceDraft(client,scope))throw Error('Saved invoice draft changed or access denied.');
        return;
      }
      const retired=await discardInvoiceDraft(client,scope,draftRevision);
      if(retired.state!=='discarded')throw Error('Saved invoice draft changed or access denied.');
    };
    if(desktopCheckpoint&&request&&req.body.recoveryVersion===1&&requestId===draftRevision&&validChequeRequestId(requestId)){
      try{
        if(desktopCheckpoint.markCheckout(requestScope.getStore(),requestId,request.fingerprint,activeShopId,request.actor)){
          settleCheckout=mutationAdmission.trackCheckout(res,requestId,activeShopId);
        }
      }
      catch(error){desktopCheckpointFailure(error);throw error;}
    }
    const result=await checkoutTransaction(tx, (req as AppRequest).authUser?.role || 'Cashier', activeShopName, undefined, financialPayment,request,creditTerms,checkoutCheque,checkoutCheques,immediatePayments,retireDraft,saleNotifications((client,invoice)=>enqueueInvoiceOwnerEmail(client,invoice,activeShopName)));
    if(result.replayed){
      const saved=await loadStateFromNormalized();
      const existing=saved?.transactions.find(t=>t.id===txId&&t.shopId===activeShopId);
      settleCheckout?.(existing);
      if(!existing)return res.status(503).json({error:'Invoice recorded but cannot be loaded. Check invoice history.'});
      return res.json(existing);
    }
  } catch (error) {
    settleCheckout?.();
    if(error instanceof Error&&['Only fully paid cash or bank invoices can post immediate funds.','Select an active invoice payment account matching the payment method.'].includes(error.message))return res.status(409).json({error:error.message});
    if((checkoutCheque||checkoutCheques)&&error instanceof Error&&['Duplicate cheque in this invoice.','Cheque amounts exceed the invoice total.','Enter positive cheque amounts with at most two decimal places.','Cheque already registered for this customer.','Pending cheques plus this cheque exceed customer outstanding balance.','Pending cheques plus this cheque exceed invoice outstanding balance.','Cheque exceeds invoice outstanding balance.','Cheque exceeds customer outstanding balance or customer is unavailable.','Direct cheque requires a protected manager-authorized credit invoice.','Cheque date must be on or after the receipt date.','Enter valid checkout cheque details.'].includes(error.message))return res.status(409).json({error:error.message});
    if(immediatePayments&&error instanceof Error&&['Protected manager-authorized mixed credit invoice required.','Verified positive credit limit and nonnegative balance required for mixed checkout.','Historical unallocated collections require reconciliation before mixed checkout.','Resolve existing pending cheques before mixed checkout.','Select an active matching mixed payment account.','Mixed payment exceeds permitted debt allocation.','Mixed payment customer balance changed.','Cheque amounts exceed remaining invoice debt.'].includes(error.message))return res.status(409).json({error:error.message});
    if(error instanceof Error&&error.message==='Saved invoice draft changed or access denied.')return res.status(409).json({error:error.message});
    if(error instanceof Error&&(error.message.startsWith('Credit sale blocked:')||error.message.startsWith('Credit limit exceeded.')))return res.status(409).json({error:error.message});
    if(error instanceof Error&&error.message==='Invoice request identifier already used for different details.')return res.status(409).json({error:error.message});
    if(error instanceof Error&&['Billing prices changed. Review the invoice again.','Below minimum price. Owner approval required.','This paper bill is already recorded.'].includes(error.message))return res.status(409).json({error:error.message});
    console.error('Checkout database transaction failed:', error);
    return res.status(500).json({error:'Invoice could not be saved. Check the server log and database schema before retrying.'});
  }

  // The transaction has committed. Return success even if the cache refresh
  // fails, otherwise a cashier may retry and create a second paid invoice.
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Could not refresh the committed database state');
    db = refreshed;
    settleCheckout?.(db.transactions.find(t=>t.id===txId&&t.shopId===activeShopId));
  } catch (refreshError) {
    settleCheckout?.();
    databaseWriteHealthy = false;
    console.error('Checkout saved but state hydration failed. Further writes disabled.', refreshError);
  }
  if(creditTerms)tx.creditDueDate=creditTerms.dueDate;
  res.json(tx);
});

// Printing is authorized before creating its immutable audit record. The DB
// transaction locks the invoice to sequence concurrent print requests reliably.
// Paper setup is local to one Windows print job. No renderer paths, printer
// names, executable arguments or PDF bytes are accepted from the browser.
const desktopInvoicePrinting=(req:express.Request)=>process.platform==='win32'&&
  manualBackupMode()==='windows-installed'&&req.is('application/json')&&
  ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'');
app.post('/api/epson/test-page',requireRole(['Super Admin','Store Manager','Cashier']),requireLocalSetup,
  rateLimit({windowMs:60000,max:3}),async(req,res)=>{
    if(!desktopInvoicePrinting(req)||!req.headers['x-shop-id']||req.headers['x-shop-id']!==getActiveShopContext(db,req).activeShopId)
      return res.status(403).json({error:'Use the installed Windows app and current shop.'});
    try{
      const result=await printCalibration(req.body);
      return res.status(result.ok?200:409).json(result);
    }catch{return res.status(503).json({error:'Check the printer queue before retrying.'});}
  });
app.post('/api/epson/check',requireRole(['Super Admin','Store Manager','Cashier']),requireLocalSetup,
  rateLimit({windowMs:60000,max:12}),async(req,res)=>{
    if(!desktopInvoicePrinting(req)||!validEpsonPaper(req.body?.paper))return res.status(400).json({error:'Use the installed Windows app to select Epson paper.'});
    try{
      const result:any=await runEpson(req.body.paper);
      if(!result.ok)return res.status(409).json({error:epsonMessage(result.code)});
      res.json({queue:result.queue,paper:result.paper});
    }catch{return res.status(503).json({error:'Epson setup unavailable.'});}
  });

app.post('/api/transactions/:id/print',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  const epson=req.body?.epson;
  if(epson!==undefined&&(!desktopInvoicePrinting(req)||!validEpsonPaper(epson?.paper)||
    !validEpsonQueue(epson?.queue)||req.headers['x-shop-id']!==getActiveShopContext(db,req).activeShopId))
    return res.status(400).json({error:'Check the local Epson and branch before printing.'});
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database writes are disabled.'});
  const user=(req as AppRequest).authUser;
  const {activeShopId}=getActiveShopContext(db,req);
  const requestedRaw=String(req.body?.copyType||'').trim();
  if(requestedRaw && !INVOICE_COPY_TYPES.includes(requestedRaw as InvoiceCopyType))
    return res.status(400).json({error:'Invalid invoice copy type.'});
  const reason=epson?'Epson LQ-310 print request '+epson.paper:String(req.body?.reason||'').trim();
  if(reason.length>1000)return res.status(400).json({error:'Print reason is too long.'});
  const client=await pool.connect();
  let printLog:InvoicePrintLog|undefined;
  let watermarkText='';
  let secondaryWatermarkText='';
  try {
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    const tx=await client.query('SELECT invoice_number FROM sales_transactions WHERE id=$1 AND shop_id=$2 FOR UPDATE',[req.params.id,activeShopId]);
    if(!tx.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Invoice not found in this branch.'});}
    const count=await client.query('SELECT COALESCE(MAX(print_sequence),0)::integer AS max_sequence FROM invoice_print_logs WHERE transaction_id=$1 AND shop_id=$2',
      [req.params.id,activeShopId]);
    const printSequence=Number(count.rows[0].max_sequence)+1;
    const isFirstPrint=printSequence===1;
    if(!isFirstPrint&&user?.role==='Cashier'&&requestedRaw&&requestedRaw!=='Duplicate Copy'){
      await client.query('ROLLBACK');
      return res.status(403).json({error:'Cashier can only request duplicate copies for reprints.'});
    }
    const copyType:InvoiceCopyType=isFirstPrint?'Original Copy':((requestedRaw as InvoiceCopyType)||'Duplicate Copy');
    watermarkText=isFirstPrint?'ORIGINAL COPY':(copyType==='Reprinted Invoice'?'REPRINTED':copyType.toUpperCase());
    secondaryWatermarkText=copyType==='Reprinted Invoice'?'DUPLICATE COPY':'';
    printLog={id:'ipr-'+randomUUID(),shopId:activeShopId,transactionId:req.params.id,
      invoiceNumber:tx.rows[0].invoice_number,copyType,printSequence,
      printedBy:user?.name||'System',printedAt:new Date().toISOString(),reason:reason||undefined};
    await client.query(
      `INSERT INTO invoice_print_logs(id,shop_id,transaction_id,invoice_number,copy_type,print_sequence,printed_by,printed_at,reason)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [printLog.id,activeShopId,req.params.id,printLog.invoiceNumber,copyType,printSequence,printLog.printedBy,printLog.printedAt,reason||null]);
    await client.query(
      `INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details)
       VALUES($1,$2,NOW(),$3,$4,'Invoice Print Logged',$5)`,
      ['act-'+randomUUID(),activeShopId,printLog.printedBy,user?.role||'Cashier',
        `Invoice ${printLog.invoiceNumber} printed as ${copyType} (sequence ${printSequence}).`]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    return res.status(409).json({error:'Could not record invoice printing.'});
  } finally {client.release();}
  try {
    const refreshed=await loadStateFromNormalized();
    if(!refreshed)throw Error('Invoice print history not refreshed');
    db=refreshed;
    // A spooler failure after the audit commit must never be reported as a
    // failed sale or a database fault. Never retry, print a fallback or change stock.
    let epsonResult:{sent:boolean;message:string}|undefined;
    if(epson){
      try{
        const sale=db.transactions.find(t=>t.shopId===activeShopId&&t.id===req.params.id);
        const shop=db.settings.shopProfiles?.find(s=>s.id===activeShopId);
        if(!sale||!shop||res.destroyed)throw Error('Invoice unavailable');
        const pdf=await buildInvoicePdfBuffer(sale,getActiveShopContext(db,req).activeShopName,{
          copyType:printLog!.copyType,printSequence:printLog!.printSequence,printedAt:printLog!.printedAt,
          printedBy:printLog!.printedBy,watermarkText,secondaryWatermarkText
        },shop.logoUrl||'',shop.invoiceCompanyMeta,shop,epson.paper==='A4');
        if(res.destroyed)throw Error('Disconnected');
        const outcome:any=await runEpson(epson.paper,epson.queue,pdf);
        epsonResult=outcome.ok&&outcome.sent?{sent:true,message:'Invoice queued on Epson LQ-310.'}:
          {sent:false,message:epsonMessage(outcome.code)};
      }catch{epsonResult={sent:false,message:epsonMessage('uncertain')};}
    }
    res.json({printLog,epsonResult,printSummary:{invoiceNumber:printLog!.invoiceNumber,
      totalPrints:printLog!.printSequence,isReprint:printLog!.printSequence>1,
      watermarkText,secondaryWatermarkText}});
  }catch(error){
    databaseWriteHealthy=false;
    console.error('Print audit committed but refresh failed; writes disabled.',error);
    res.status(503).json({error:'Print audit saved but reload failed. Reconcile before retrying.'});
  }
});

app.get('/api/transactions/:id/invoice-delivery',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const {activeShopId}=getActiveShopContext(db,req);
  const tx=db.transactions.find(item=>item.id===req.params.id&&item.shopId===activeShopId);
  if(!invoiceServiceBuild||!tx)return res.status(404).json({state:'unavailable'});
  const state=await invoiceDeliveryStatus(pool,activeShopId,tx.id,productionInvoicesReady()?invoiceProfile?.scope.setupId:null);
  return res.status(state==='unavailable'?503:200).json({state});
});

app.get('/api/transactions/:id/print-logs', requireRole(['Super Admin', 'Store Manager', 'Cashier']), (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const tx = db.transactions.find((item) => item.id === req.params.id && item.shopId === activeShopId);
  if (!tx) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  const logs = db.invoicePrintLogs
    .filter((log) => log.transactionId === tx.id)
    .sort((a, b) => b.printSequence - a.printSequence);
  res.json({ invoiceNumber: tx.invoiceNumber, printCount: logs.length, logs, customerInvoiceTest: invoiceTest(), invoiceServiceBuild });
});

app.get('/api/transactions/:id/pdf', requireRole(['Super Admin', 'Store Manager', 'Cashier']), (req, res) => {
  const { activeShopId, activeShopName } = getActiveShopContext(db, req);
  const activeShopProfile = (db.settings.shopProfiles || []).find((shop) => shop.id === activeShopId) || null;
  const tx = db.transactions.find((item) => item.id === req.params.id && item.shopId === activeShopId);
  if (!tx) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  const copyType = normalizeInvoiceCopyType(String(req.query.copyType || '')) || 'Original Copy';
  const printSequence = Math.max(1, Number(req.query.printSequence) || 1);
  const watermarkText = String(req.query.watermark || '').trim() || (copyType === 'Reprinted Invoice' ? 'REPRINTED' : copyType.toUpperCase());
  const secondaryWatermarkText = String(req.query.secondaryWatermark || '').trim() || (copyType === 'Reprinted Invoice' ? 'DUPLICATE COPY' : '');
  const printedBy = String(req.query.printedBy || '').trim() || undefined;
  const printedAt = String(req.query.printedAt || '').trim() || undefined;
  const filenameCopyType = copyType.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const fileName = `${tx.invoiceNumber}-${filenameCopyType}.pdf`;

  buildInvoicePdfBuffer(tx, activeShopName, {
    copyType,
    printSequence,
    watermarkText,
    secondaryWatermarkText,
    printedBy,
    printedAt,
  }, activeShopProfile?.logoUrl || '', activeShopProfile?.invoiceCompanyMeta, activeShopProfile || db.settings, req.query.paper==='A4').then((pdfBuffer) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(pdfBuffer);
  }).catch(() => {
    res.status(500).json({ error: 'Failed to generate invoice PDF' });
  });
});

const recordInvoiceShareAudit=async(shopId:string,auth:AuthUser|undefined,action:string,details:string)=>{
  if(!databaseWriteHealthy)throw new Error('Database writes are disabled.');
  await pool.query(
    `INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details)
     VALUES($1,$2,NOW(),$3,$4,$5,$6)`,
    ['act-'+randomUUID(),shopId,auth?.name||'System',auth?.role||'Cashier',action,details]);
  try {
    const refreshed=await loadStateFromNormalized();
    if(!refreshed)throw new Error('Cannot refresh audit state');
    db=refreshed;
  } catch(error) {
    databaseWriteHealthy=false;
    throw new Error('Audit recorded but cache refresh failed; business writes disabled.');
  }
};

app.post('/api/transactions/:id/share/email', requireRole(['Super Admin', 'Store Manager', 'Cashier']), async (req, res) => {
  const authUser = (req as AppRequest).authUser;
  const { activeShopId, activeShopName } = getActiveShopContext(db, req);
  const activeShopProfile = (db.settings.shopProfiles || []).find((shop) => shop.id === activeShopId) || null;
  const tx = db.transactions.find((item) => item.id === req.params.id && item.shopId === activeShopId);
  if (!tx) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  const to = String(req.body?.to || '').trim();
  if (!validNotificationEmail(to)) {
    return res.status(400).json({ error: 'Valid recipient email is required' });
  }

  // Recheck even for stale clients and direct requests. A paused or uncertain
  // automatic job must never fall back to a second SMTP submission.
  if(invoiceServiceBuild){
    const state=await invoiceDeliveryStatus(pool,activeShopId,tx.id,null);
    if(state!=='none')return res.status(state==='unavailable'?503:409).json({
      error:'Check invoice email status. No additional email was sent.'});
  }
  if(installedTestOwnerProfile()||testMailSetup?.signup()||req.body?.customerInvoiceTest===true){
    if(!invoiceTest()||req.body?.customerInvoiceTest!==true)return res.status(409).json({error:'Reopen this invoice in the TEST app to check customer email availability.'});
    try{
      const state=await requestTestInvoice(pool,{shopId:activeShopId,invoiceId:tx.id,customerId:tx.customerId,to});
      if(state==='ineligible')return res.status(409).json({error:'Check the saved customer address, Invoice PDF permission, mailbox verification and completed sale. Walk-in sales are excluded.'});
      if(state==='review')return res.status(409).json({error:'A delivery attempt already exists. Check customer email history before taking further action.'});
      return res.status(state==='accepted'?200:202).json({state});
    }catch{return res.status(503).json({error:'Could not confirm the queue status. Check customer email history.'});}
  }
  const copyType = normalizeInvoiceCopyType(String(req.body?.copyType || '')) || 'Duplicate Copy';
  const subject = String(req.body?.subject || '').trim() || `Invoice ${tx.invoiceNumber} - ${copyType}`;
  const customMessage = String(req.body?.message || '').trim();

  // Reuse the owner-configured, encrypted Brevo connection where available.
  const configured=recoveryConfig();
  const smtpHost = configured?.host || String(process.env.EMAIL_SMTP_HOST || '').trim();
  const smtpPort = configured?.port || Number(process.env.EMAIL_SMTP_PORT || 587);
  const smtpSecure = configured?.secure ?? (smtpPort===465 || String(process.env.EMAIL_SMTP_SECURE || 'false').trim().toLowerCase() === 'true');
  const smtpUser = configured?.user || String(process.env.EMAIL_SMTP_USER || '').trim();
  const smtpPass = configured?.pass || String(process.env.EMAIL_SMTP_PASS || '').trim();
  const fromEmail = configured ? senderIdentity(configured,'business') : String(process.env.EMAIL_FROM || smtpUser).trim();
  if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromEmail) {
    return res.status(400).json({ error: 'Email delivery is not configured. Ask the administrator to configure the email connection.' });
  }

  let deliveryCompleted = false;
  try {
    const pdfBuffer = await buildInvoicePdfBuffer(tx, activeShopName, {
      copyType,
      printSequence: Math.max(1, Number(req.body?.printSequence) || 1),
      watermarkText: copyType === 'Reprinted Invoice' ? 'REPRINTED' : copyType.toUpperCase(),
      secondaryWatermarkText: copyType === 'Reprinted Invoice' ? 'DUPLICATE COPY' : '',
    }, (activeShopProfile?.logoUrl || ''), activeShopProfile?.invoiceCompanyMeta, activeShopProfile || db.settings);

    const transporter = nodemailer.createTransport({
      host:smtpHost,port:smtpPort,secure:smtpSecure,requireTLS:!smtpSecure,
      auth:{user:smtpUser,pass:smtpPass},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000
    });
    try {
      await transporter.sendMail({
        from:fromEmail,to,
        ...invoiceEmail({invoice:tx,shopName:activeShopName,copyType,message:customMessage,subject}),
        attachments:[{
          filename:`${tx.invoiceNumber}-${copyType.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`,
          content:pdfBuffer,contentType:'application/pdf'
        }]
      });
    } finally { transporter.close(); }

    deliveryCompleted = true;
    await recordInvoiceShareAudit(activeShopId,authUser,'Invoice Shared via Email',
      `Invoice ${tx.invoiceNumber} (${copyType}) emailed to ${to}.`);

    res.json({ success: true, channel: 'email', invoiceNumber: tx.invoiceNumber, to, copyType });
  } catch (error) {
    res.status(deliveryCompleted ? 503 : 502).json({ error: deliveryCompleted
      ? 'Email was accepted by the mail provider, but audit recording failed. Do not send it again without checking.'
      : 'Could not send invoice email. Check the configured email connection.' });
  }
});

app.post('/api/transactions/:id/share/whatsapp', requireRole(['Super Admin', 'Store Manager', 'Cashier']), async (req, res) => {
  const authUser = (req as AppRequest).authUser;
  const { activeShopId, activeShopName } = getActiveShopContext(db, req);
  const activeShopProfile = (db.settings.shopProfiles || []).find((shop) => shop.id === activeShopId) || null;
  const tx = db.transactions.find((item) => item.id === req.params.id && item.shopId === activeShopId);
  if (!tx) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  const to = String(req.body?.to || '').trim();
  if (!to) {
    return res.status(400).json({ error: 'Recipient WhatsApp number is required' });
  }

  const copyType = normalizeInvoiceCopyType(String(req.body?.copyType || '')) || 'Duplicate Copy';
  const apiUrl = String(process.env.WHATSAPP_API_URL || '').trim();
  const mediaUploadUrl = String(process.env.WHATSAPP_MEDIA_UPLOAD_URL || '').trim();
  const token = String(process.env.WHATSAPP_TOKEN || '').trim();
  if (!apiUrl || !mediaUploadUrl || !token) {
    return res.status(400).json({
      error: 'WhatsApp API configuration is missing. Set WHATSAPP_API_URL, WHATSAPP_MEDIA_UPLOAD_URL, and WHATSAPP_TOKEN.',
    });
  }

  const printSequence = Math.max(1, Number(req.body?.printSequence) || 1);
  const watermarkText = copyType === 'Reprinted Invoice' ? 'REPRINTED' : copyType.toUpperCase();
  const caption = String(req.body?.message || '').trim() || [
    `Invoice ${tx.invoiceNumber}`,
    `Customer: ${tx.customerName}`,
    `Total: Rs.${Number(tx.total).toFixed(2)}`,
    `Copy Type: ${copyType}`,
    `From: ${activeShopName}`,
  ].join('\n');

  let deliveryCompleted = false;
  try {
    const pdfFileName = `${tx.invoiceNumber}-${copyType.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;
    const pdfBuffer = await buildInvoicePdfBuffer(tx, activeShopName, {
      copyType,
      printSequence,
      watermarkText,
      secondaryWatermarkText: copyType === 'Reprinted Invoice' ? 'DUPLICATE COPY' : '',
    }, activeShopProfile?.logoUrl || '', activeShopProfile?.invoiceCompanyMeta, activeShopProfile || db.settings);

    const formData = new FormData();
    formData.append('messaging_product', 'whatsapp');
    formData.append('type', 'application/pdf');
    formData.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), pdfFileName);

    const uploadResponse = await fetch(mediaUploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    });

    const uploadPayload = await uploadResponse.json().catch(() => ({}));
    if (!uploadResponse.ok || !uploadPayload?.id) {
      return res.status(502).json({ error: uploadPayload?.error?.message || 'Failed to upload invoice PDF to WhatsApp media API' });
    }

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'document',
        document: {
          id: uploadPayload.id,
          filename: pdfFileName,
          caption,
        },
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(502).json({ error: payload?.error?.message || 'Failed to send WhatsApp message' });
    }

    deliveryCompleted = true;
    await recordInvoiceShareAudit(activeShopId,authUser,'Invoice Shared via WhatsApp PDF',
      `Invoice ${tx.invoiceNumber} (${copyType}) PDF sent to WhatsApp ${to}.`);

    res.json({ success: true, channel: 'whatsapp', invoiceNumber: tx.invoiceNumber, to, copyType, providerResponse: payload });
  } catch (error) {
    res.status(deliveryCompleted ? 503 : 502).json({ error: deliveryCompleted
      ? 'WhatsApp accepted the document, but audit recording failed. Check delivery before retrying.'
      : `Could not send WhatsApp document: ${String(error)}` });
  }
});

app.get('/api/invoice-print-audit', requireRole(['Super Admin', 'Store Manager']), (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 25));
  try {
    const result = buildInvoicePrintAuditRows(db, activeShopId, {
      fromDateRaw: String(req.query.fromDate || ''),
      toDateRaw: String(req.query.toDate || ''),
      invoiceNumberRaw: String(req.query.invoiceNumber || ''),
      printedByRaw: String(req.query.printedBy || ''),
      statusRaw: String(req.query.status || ''),
      copyTypeRaw: String(req.query.copyType || ''),
    });

    const totalRows = result.rows.length;
    const start = (page - 1) * pageSize;
    const pagedRows = result.rows.slice(start, start + pageSize);

    res.json({
      filters: {
        ...result.normalizedFilters,
        page,
        pageSize,
      },
      summary: {
        totalRows,
        uniqueInvoices: new Set(result.rows.map((row) => row.invoiceNumber)).size,
        uniquePrintedByCount: result.uniquePrintedBy.length,
      },
      uniquePrintedBy: result.uniquePrintedBy,
      rows: pagedRows,
    });
  } catch (error) {
    res.status(400).json({ error: String(error).includes('fromDate') ? 'Invalid fromDate' : 'Invalid toDate' });
  }
});

app.get(['/api/invoice-print-audit/export.csv', '/api/invoice-print-audit/export-report'], requireRole(['Super Admin', 'Store Manager']), (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  try {
    const result = buildInvoicePrintAuditRows(db, activeShopId, {
      fromDateRaw: String(req.query.fromDate || ''),
      toDateRaw: String(req.query.toDate || ''),
      invoiceNumberRaw: String(req.query.invoiceNumber || ''),
      printedByRaw: String(req.query.printedBy || ''),
      statusRaw: String(req.query.status || ''),
      copyTypeRaw: String(req.query.copyType || ''),
    });

    const header = [
      'printed_at',
      'invoice_number',
      'copy_type',
      'print_sequence',
      'printed_by',
      'transaction_status',
      'payment_method',
      'customer_name',
      'total_amount',
      'reason',
    ];
    const csvRows = result.rows.map((row) => [
      reportTime(row.printedAt),
      row.invoiceNumber,
      row.copyType,
      row.printSequence,
      row.printedBy,
      row.transactionStatus,
      row.paymentMethod,
      row.customerName,
      Number(row.totalAmount || 0).toFixed(2),
      row.reason || '',
    ]);
    if (req.path.endsWith('/export-report')) {
      return res.json({
        title: 'Invoice print audit', filename: 'invoice-print-audit',
        period: (result.normalizedFilters.fromDate || 'All dates') + ' to ' + (result.normalizedFilters.toDate || 'today'),
        headers: header, rows: csvRows.map(row => row.map((value, i) => i === 8 ? Number(value) : value)),
        moneyColumns: [8], summary: [{label:'Matching print events', value:csvRows.length}],
      });
    }
    const csv = [header, ...csvRows]
      .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
      .join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="invoice-print-audit-${Date.now()}.csv"`);
    res.send(csv);
  } catch (error) {
    res.status(400).json({ error: String(error).includes('fromDate') ? 'Invalid fromDate' : 'Invalid toDate' });
  }
});

// Read-only reconciliation: a recorded status is not evidence of physical payment.
app.get('/api/transactions/:id/refund-status', requireRole(['Super Admin', 'Store Manager']), async (req,res)=>{
 const {activeShopId}=getActiveShopContext(db,req);
 res.setHeader('Cache-Control','no-store');
 if(!databaseWriteHealthy||interruptedWriteRequiresReview)return res.status(503).json({error:'Database recovery is required before checking refund status.'});
 try{
  const result=await pool.query('SELECT id,invoice_number,status,refunded_at FROM sales_transactions WHERE shop_id=$1 AND id=$2',[activeShopId,req.params.id]);
  const row=result.rows[0];
  if(!row)return res.status(404).json({error:'Invoice not found in this shop.'});
  return res.json({shopId:activeShopId,invoiceId:row.id,invoiceNumber:row.invoice_number,status:row.status,refundedAt:row.refunded_at});
 }catch{return res.status(503).json({error:'Unable to verify recorded refund status.'});}
});

app.get('/api/transactions/:id/mixed-refund-preview', requireRole(['Super Admin', 'Store Manager']), async (req,res)=>{
 const {activeShopId}=getActiveShopContext(db,req);
 const authUser=(req as AppRequest).authUser;
 res.setHeader('Cache-Control','no-store');
 if(!databaseWriteHealthy||interruptedWriteRequiresReview)return res.status(503).json({error:'Database protection is active; refund is unavailable.'});
 try{return res.json(await previewMixedInvoiceRefund(req.params.id,activeShopId,authUser?.name||'Manager'));}
 catch(error){return res.status(409).json({error:(error as Error).message||'Refund review unavailable.'});}
});

app.post('/api/transactions/:id/refund', requireRole(['Super Admin', 'Store Manager']), async (req, res) => {
  const { reason } = req.body || {};
  const authUser = (req as AppRequest).authUser;
  const { activeShopId } = getActiveShopContext(db, req);
  const txIndex = db.transactions.findIndex((t) => t.id === req.params.id && t.shopId === activeShopId);

  if (txIndex === -1) {
    return res.status(404).json({ error: 'Transaction not found' });
  }

  const tx = db.transactions[txIndex];
  if (tx.status === 'Refunded') {
    return res.status(400).json({ error: 'Transaction already refunded' });
  }

  // Validate the entire return before changing any stock or customer balance.
  // A missing SKU/variant must not produce a "refunded" invoice with no restock.
  // PostgreSQL handles the entire refund atomically. Never call the legacy
  // full-state save here; it would truncate invoice and stock history.
  try {
    await refundTransaction(tx.id, activeShopId, String(reason || 'Not provided'),
      authUser?.name || 'Manager', authUser?.role || 'Store Manager', req.body?.refundFundsConfirmed === true, req.body?.refundReviewFingerprint,(client,event)=>enqueueBusinessOwnerEvent(client,event,getActiveShopContext(db,req).activeShopName));
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message || 'Refund could not be completed' });
  }

  // The refund has already COMMITTED: do not return an ambiguous error that
  // might cause an operator to retry a successfully refunded invoice.
  const result = {
    ...tx, status: 'Refunded' as const,
    refundedAt: new Date().toISOString(),
    refundReason: String(reason || 'Not provided'),
  };
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Committed refund could not be reloaded');
    db = refreshed;
  } catch (refreshError) {
    databaseWriteHealthy = false;
    console.error('Refund committed but state refresh failed; further writes disabled.', refreshError);
  }
  res.json(result);
});

// Create Purchase Orders (Suppliers)
app.post('/api/purchases', requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']), async (req, res) => {
  const { supplierId, items, orderUser } = req.body || {};
  const { activeShopId } = getActiveShopContext(db, req);
  const supplier = db.suppliers.find((item) => item.id === supplierId && item.shopId === activeShopId);
  if (!supplier) return res.status(400).json({ error: 'Supplier not found in this shop' });
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Add at least one purchase line' });
  const parts: PurchaseOrder['items'] = [];
  let sum = 0;
  for (const item of items) {
    const product = db.products.find((p) => p.id === item?.productId && p.shopId === activeShopId);
    const quantity = Number(item?.quantity);
    const costPrice = Number(item?.costPrice);
    if (!product || !Number.isSafeInteger(quantity) || quantity <= 0 ||
        !Number.isFinite(costPrice) || costPrice < 0) {
      return res.status(400).json({ error: 'Invalid purchase product, quantity or cost' });
    }
    try {
      const unit = product.sharedStockUnits?.units.find(u=>u.id===item.sellingUnitId);
      if (product.sharedStockUnits || item.sellingUnitId) {
        if (!unit || item.variantId || product.variants?.length) throw new Error('Select a valid purchasing unit.');
        baseQuantity(quantity,unit.baseUnits);
        sum += quantity * costPrice;
        parts.push({productId:product.id,productName:product.name,quantity,costPrice,sellingUnitId:unit.id,sellingUnitLabel:unit.label,baseUnitsPerPurchaseUnit:unit.baseUnits});
        continue;
      }
      const variant = purchaseVariant(product.variants || [], item.variantId, product.name);
      sum += quantity * costPrice;
      parts.push({ productId: product.id, productName: variant ? `${product.name} (${(variant as ProductVariant & { name: string }).name})` : product.name,
        variantId: variant?.id, quantity, costPrice });
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
  }
  if (!Number.isFinite(sum) || sum > 9999999999) return res.status(400).json({ error: 'Invalid purchase total' });
  const po: PurchaseOrder = {
    id: 'po-' + randomUUID(),
    shopId: activeShopId,
    poNumber: '',
    date: new Date().toISOString(),
    supplierId: supplier.id,
    supplierName: supplier.companyName || supplier.name,
    items: parts,
    total: Math.round(sum * 100) / 100,
    status: 'Pending',
  };
  try {
    await createPurchaseOrder(po,(client,event)=>enqueueBusinessOwnerEvent(client,event,getActiveShopContext(db,req).activeShopName));
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot refresh committed purchase');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Purchase committed but refresh failed; writes disabled', error);
  }
  res.json(po);
});

app.put('/api/purchases/:id/status', requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']), async (req, res) => {
  const { status, receiveUser } = req.body || {};
  const { activeShopId } = getActiveShopContext(db, req);
  const po = db.purchaseOrders.find((item) => item.id === req.params.id && item.shopId === activeShopId);
  if (!po) return res.status(404).json({ error: 'Purchase order not found in this shop' });
  if (!['Pending', 'Ordered', 'Cancelled', 'Received'].includes(status)) {
    return res.status(400).json({ error: 'Invalid purchase status' });
  }
  if (po.status === status) return res.json(po);
  try {
    if (status === 'Received') {
      return res.status(409).json({ error: 'Record checked quantities through Warehouse Receiving. Direct full-order stock posting is disabled.' });
    } else {
      await updatePurchaseOrderStatus(po.id, activeShopId, status, receiveUser || 'Inventory Officer');
    }
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  const result = { ...po, status };
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot refresh committed purchase status');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Purchase status committed but refresh failed; writes disabled', error);
  }
  res.json(result);
});

// Suppliers Routes
app.post('/api/suppliers', requireRole(['Super Admin', 'Store Manager', 'Inventory Staff']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Supplier name is required.' });
  const supplier: Supplier = {
    id: 'sup-' + randomUUID(),
    shopId: activeShopId,
    name,
    companyName: String(req.body?.companyName || '').trim(),
    phone: String(req.body?.phone || '').trim(),
    email: String(req.body?.email || '').trim(),
    address: String(req.body?.address || '').trim(),
    taxNumber: String(req.body?.taxNumber || '').trim(),
  };
  try {
    await insertSupplier(supplier);
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot reload committed supplier');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Supplier saved but cache refresh failed; writes disabled', error);
  }
  res.json(supplier);
});

// Supplier profile updates are manager-only and cannot write financial records.
app.put('/api/suppliers/:id/profile', requireRole(['Super Admin', 'Store Manager']), async (req,res)=>{
  if(!databaseWriteHealthy||interruptedWriteRequiresReview)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
  if(!scope||!auth||req.body?.shopId!==scope.shopId)return res.status(403).json({error:'Supplier shop access denied.'});
  if(!req.body||Object.keys(req.body).some(k=>!['shopId','expected','details'].includes(k)))return res.status(400).json({error:'Invalid supplier profile request.'});
  let expected,details;
  try{expected=parseSupplierContact(req.body.expected,true);details=parseSupplierContact(req.body.details);}
  catch(error){return res.status(400).json({error:(error as Error).message});}
  try{
    await updateSupplierContact(pool,{id:req.params.id,shopId:scope.shopId,expected,details,actor:auth.email,role:auth.role});
  }catch(error){
    const message=(error as Error).message;
    if(message==='Supplier not found in this shop.')return res.status(404).json({error:message});
    if(message==='Supplier details changed. Reload the supplier before editing again.')return res.status(409).json({error:message});
    console.error('Supplier contact edit could not be confirmed',error);
    return res.status(500).json({error:'Supplier edit not confirmed. Reload the supplier before editing again.'});
  }
  try{
    const refreshed=await loadStateFromNormalized();
    if(!refreshed)throw Error('Cannot reload updated supplier');
    db=refreshed;
  }catch(error){
    databaseWriteHealthy=false;
    console.error('Supplier edit committed but refresh failed; writes disabled',error);
    return res.status(503).json({error:'Supplier saved, but refresh failed. Reload before editing again.'});
  }
  return res.json({supplier:db.suppliers.find(s=>s.id===req.params.id&&s.shopId===scope.shopId)});
});

// Customers Routes
// Queue locally even when the approved TEST installation is offline.
// Keep imported contacts, walk-ins and existing consent out of this path.
async function scheduleSavedAddress(req:express.Request,shopId:string,customerId:string,email:string){
 try{
  if(!testServiceBuild||!testMailSetup?.signup()||!validNotificationEmail(email))return;
  const actor=ownerEmailAccount(req);
  if(actor)await scheduleInvoiceLink(pool,{shopId,customerId,email,owner:testMailSetup.id(),actor:actor.id});
 }catch{console.warn('Customer saved. Invoice email setup could not be queued.');}
}
app.post('/api/customers', requireRole(['Super Admin', 'Store Manager', 'Cashier']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const name = String(req.body?.name || '').trim();
  const creditLimit = Number(req.body?.creditLimit ?? 0);
  if (!name) return res.status(400).json({ error: 'Customer name is required.' });
  if (!Number.isFinite(creditLimit) || creditLimit < 0 ||
      Math.abs(creditLimit * 100 - Math.round(creditLimit * 100)) > 0.00001) {
    return res.status(400).json({ error: 'Invalid customer credit limit.' });
  }
  const customer: Customer = {
    id: 'cust-' + randomUUID(),
    shopId: activeShopId,
    name,
    phone: String(req.body?.phone || '').trim(),
    email: String(req.body?.email || '').trim(),
    address: String(req.body?.address || '').trim(),
    loyaltyBalance: 0,
    purchaseCount: 0,
    creditLimit: (req as AppRequest).authUser?.role === 'Cashier' ? 0 : creditLimit,
    // Starting debts must be entered through a separately audited migration,
    // not trusted from the customer-creation request.
    creditBalance: 0,
  };
  try {
    await insertCustomer(customer);
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot reload committed customer');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Customer saved but cache refresh failed; writes disabled', error);
  }
  if(databaseWriteHealthy)await scheduleSavedAddress(req,activeShopId,customer.id,customer.email||'');
  res.json(customer);
});

// Retain consent revocation outside PostgreSQL on installed Windows even
// when staging mail flags are disabled. Do not require internet access.
const retainInstalledCustomerConsentRevocation=async(scope:{shopId:string;customerId:string;preferenceRevision:string})=>{
 if(process.platform==='win32'&&manualBackupMode()==='windows-installed'){
  await retainCustomerConsentRevocation(runtimePaths.root,scope);
  await retainProductionWithdrawal(runtimePaths.root,scope);
 }
};
// Desktop TEST only. The normal write queue serializes this with checkout.
// Re-read the actor, session and branch inside the same transaction as cleanup.
app.post('/api/admin/test-records/:operation',requireRole(['Super Admin']),requireBusinessEmailOwner,requireLocalSetup,rateLimit({windowMs:60000,max:20}),async(req,res)=>{
  const apply=req.params.operation==='apply';
  const account=ownerEmailAccount(req);
  const allowed=()=>!!testMailSetup&&manualBackupMode()==='windows-installed'&&
    backupChangeObservationAllowed()&&!manualBackupRunning&&!recoveryColdStart&&cloudWizardAvailable(req);
  if(!account||!allowed()||(!apply&&req.params.operation!=='review')||!req.is('application/json'))
    return res.status(403).json({error:'Available only to the local TEST owner while maintenance is idle.'});
  if(apply){
    const password=req.body?.password;
    if(typeof password!=='string'||!password||password.length>128||!await bcrypt.compare(password,account.passwordHash))
      return res.status(403).json({error:'Current administrator password required.'});
  }
  let c:PoolClient|undefined;
  let committing=false;
  try{
    c=await pool.connect();
    await c.query('BEGIN');
    await acquireTransactionFence(c);
    const scope=await invoiceDraftScope(c,req);
    if(!scope||scope.ownerId!==account.id||ownerEmailAccount(req)?.passwordHash!==account.passwordHash||scope.shopId!==getActiveShopContext(db,req).activeShopId||!allowed())throw Error('Scope changed');
    if(!apply){
      const records=await reviewTestRecords(c,scope);
      await c.query('ROLLBACK');
      return res.json({records});
    }
    await c.query("SET LOCAL lock_timeout='3s'");
    await c.query('LOCK TABLE customers, products, stock_logs, sales_transactions, sales_transaction_items, quotations, ars_editable_invoice_drafts, ars_customer_email_preferences IN SHARE ROW EXCLUSIVE MODE');
    await applyTestRecord(c,scope,req.body,account.name,retainInstalledCustomerConsentRevocation,
      (client:PoolClient,id:string,shop:string,actor:string)=>refundInTransaction(client,id,shop,'TEST cleanup',actor,'Super Admin',
        false,undefined,(dbClient,event)=>enqueueBusinessOwnerEvent(dbClient,event,getActiveShopContext(db,req).activeShopName)));
    const fresh=await loadStateFromNormalized(c);
    if(!fresh||!allowed())throw Error('State unavailable');
    await saveAppStateMirror(c,fresh);
    await assertWriterBeforeCommit();
    committing=true;
    await c.query('COMMIT');
    db=fresh;
    return res.json({success:true});
  }catch{
    if(c)await c.query('ROLLBACK').catch(()=>{});
    if(committing)databaseWriteHealthy=false;
    return res.status(409).json({error:committing?'Commit status uncertain. Stop and review the database before retrying.':
      'Cleanup blocked. Refresh and review the record, linked history and account access.'});
  }finally{c?.release();}
});
// Only managers may change a customer’s default price list.
// Existing invoice snapshots, credit balances and payments are never rewritten.
app.put('/api/customers/:id/profile', requireRole(['Super Admin', 'Store Manager']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const customer = db.customers.find((c) => c.id === req.params.id && c.shopId === activeShopId);
  if (!customer) return res.status(404).json({ error: 'Customer not found in this shop.' });
  if (customer.id === 'cust-walkin') {
    return res.status(400).json({ error: 'Default walk-in customer cannot be edited.' });
  }
  const preference=req.body?.billingMode;
  if(preference!==undefined&&preference!==''&&!isBillingMode(preference))
    return res.status(400).json({error:'Invalid customer price list.'});
  const details = {
    billingMode:preference,
    name: String(req.body?.name ?? '').trim(),
    phone: String(req.body?.phone ?? '').trim(),
    email: String(req.body?.email ?? '').trim(),
    address: String(req.body?.address ?? '').trim(),
  };
  if (!details.name || details.name.length > 160) {
    return res.status(400).json({ error: 'Customer name must be 1–160 characters.' });
  }
  if (details.phone.length > 60 || details.email.length > 254 || details.address.length > 1000) {
    return res.status(400).json({ error: 'Customer contact details exceed the allowed length.' });
  }
  if (details.email && !validNotificationEmail(details.email)) {
    return res.status(400).json({ error: 'Enter a valid email or leave it blank.' });
  }
  try {
    await updateCustomerContact(customer.id, activeShopId, details,
      (req as AppRequest).authUser?.name || 'Manager',
      (req as AppRequest).authUser?.role || 'Store Manager',retainInstalledCustomerConsentRevocation);
    if(details.email!==customer.email)await scheduleSavedAddress(req,activeShopId,customer.id,details.email);
  } catch (error) {
    console.error('Unable to update customer profile:', error);
    return res.status(409).json({ error: (error as Error).message });
  }
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Could not reload updated customer');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Customer edit committed but refresh failed; writes disabled', error);
    return res.status(503).json({ error: 'Customer saved, but refresh failed. Reload before editing again.' });
  }
  return res.json({ customer: db.customers.find((c) => c.id === customer.id) });
});

// Employees Routes
const refreshCommittedEmployeeState = async (res: express.Response) => {
  try {
    const refreshed=await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot reload committed employee data.');
    db=refreshed;
    return true;
  } catch(error) {
    databaseWriteHealthy=false;
    console.error('Staff record committed but reload failed; writes disabled.',error);
    res.status(503).json({error:'Staff change committed but refresh failed. Reconcile before retrying.'});
    return false;
  }
};

const validateEmployee = (raw:any, shopId:string, id:string): Employee | null => {
  const name=String(raw?.name||'').trim();
  const role=String(raw?.role||'');
  const salary=Number(raw?.salary);
  const performanceScore=Number(raw?.performanceScore ?? 85);
  const attendanceStatus=String(raw?.attendanceStatus||'Present');
  if (!name || name.length>160 || !['Super Admin','Store Manager','Cashier','Inventory Staff'].includes(role) ||
      !Number.isFinite(salary) || salary<0 || salary>999999999 ||
      !Number.isSafeInteger(performanceScore) || performanceScore<0 || performanceScore>100 ||
      !['Present','Absent','On Leave'].includes(attendanceStatus)) return null;
  return {id,shopId,name,role:role as Role,phone:String(raw?.phone||'').slice(0,80),
    email:String(raw?.email||'').slice(0,200),salary,attendanceStatus:attendanceStatus as Employee['attendanceStatus'],
    performanceScore};
};
app.post('/api/employees', requireRole(['Super Admin', 'Store Manager']), async (req,res)=>{
  if (!databaseWriteHealthy) return res.status(503).json({error:'Database writes are disabled.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const employee=validateEmployee(req.body,activeShopId,'emp-'+randomUUID());
  if (!employee) return res.status(400).json({error:'Provide a valid staff name, role, salary, attendance and score.'});
  try {
    await pool.query(
      `INSERT INTO employees(id,shop_id,name,role,phone,email,salary,attendance_status,performance_score)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [employee.id,activeShopId,employee.name,employee.role,employee.phone,employee.email,
       employee.salary,employee.attendanceStatus,employee.performanceScore]);
  } catch(error) { return res.status(409).json({error:'Staff record could not be created.'}); }
  if (!(await refreshCommittedEmployeeState(res))) return;
  res.status(201).json(employee);
});
// Staff contact edits intentionally exclude operational roles, salary and attendance.
app.put('/api/employees/:id/profile',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy||interruptedWriteRequiresReview)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
  if(!scope||!auth||req.body?.shopId!==scope.shopId)return res.status(403).json({error:'Staff shop access denied.'});
  if(!req.body||Object.keys(req.body).some(k=>!['shopId','expected','details'].includes(k)))return res.status(400).json({error:'Invalid staff profile request.'});
  let expected,details;
  try{expected=parseStaffContact(req.body.expected,true);details=parseStaffContact(req.body.details);}
  catch(error){return res.status(400).json({error:(error as Error).message});}
  try{await updateStaffContact(pool,{id:req.params.id,shopId:scope.shopId,expected,details,actor:auth.email,role:auth.role});}
  catch(error){
    const message=(error as Error).message;
    if(message==='Staff member not found in this shop.')return res.status(404).json({error:message});
    if(message==='Staff details changed. Reload the staff record before editing again.')return res.status(409).json({error:message});
    console.error('Staff contact edit could not be confirmed',error);
    return res.status(500).json({error:'Staff edit not confirmed. Reload the staff record before editing again.'});
  }
  if(!(await refreshCommittedEmployeeState(res)))return;
  return res.json({id:req.params.id,shopId:scope.shopId,updated:true});
});
app.put('/api/employees/:id',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if (!databaseWriteHealthy) return res.status(503).json({error:'Database writes are disabled.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const current=db.employees.find(item=>item.id===req.params.id && item.shopId===activeShopId);
  if (!current) return res.status(404).json({error:'Staff member not found in this branch.'});
  const employee=validateEmployee({...current,...req.body},activeShopId,current.id);
  if (!employee) return res.status(400).json({error:'Invalid staff details.'});
  let result;
  try {
    result=await pool.query(
      `UPDATE employees SET name=$1,role=$2,phone=$3,email=$4,salary=$5,
       attendance_status=$6,performance_score=$7,updated_at=NOW()
       WHERE id=$8 AND shop_id=$9`,
      [employee.name,employee.role,employee.phone,employee.email,employee.salary,
       employee.attendanceStatus,employee.performanceScore,employee.id,activeShopId]);
  } catch(error) { return res.status(409).json({error:'Staff record could not be updated.'}); }
  if (!result.rowCount) return res.status(404).json({error:'Staff member no longer exists.'});
  if (!(await refreshCommittedEmployeeState(res))) return;
  res.json(employee);
});


// --- Server-Side Gemini AI Endpoints ---

// 1. Demand Forecasting API
app.post('/api/ai/forecast', async (req, res) => {
  if (!ai) {
    return res.json({
      success: false,
      error: 'GEMINI_API_KEY_MISSING',
      advice: 'The server-side GEMINI_API_KEY environment variable is not defined in Secrets settings. Please apply a valid key to see custom real-time predictions. Returning default advisory analytical sandbox projection.',
      aiMarkdownMarkdown: `### ⚠️ AI Engine Running in Sandbox Mode

Please provide your **GEMINI_API_KEY** in the Secrets panel to activate live hardware demand forecasting.

#### 📊 General Hardware Trends (Advisory Simulation):
1. **Seasonal Surge (Construction Materials)**: Portland cement and Red bricks have a predictable summer spike up to **35% additional demand** because outdoor projects double. Auto-reorder level is advised to adjust +15%.
2. **Plumbing Accessories**: PVC valves are highly inelastic but require a higher safety factor due to low supplier frequency.
3. **Paints**: Outdoor white shielding paint has high correlation with weekend sunny forecasts.`
    });
  }

  try {
    const historicalOverview = db.transactions.map(t => ({
      date: reportDay(t.date),
      total: t.total,
      itemCount: t.items.reduce((acc, it) => acc + it.quantity, 0),
      items: t.items.map(it => `${it.productName} (Qty: ${it.quantity})`).join(', ')
    }));

    const catalogDetails = db.products.map(p => ({
      name: p.name,
      category: p.category,
      currentQty: p.quantity,
      reorderLevel: p.reorderLevel,
      sellingPrice: p.sellingPrice
    }));

    const prompt = `You are a professional business intelligence predictive strategist specializing in retail hardware store management.
Analyze our transactional sales logs and product listing data to generate a detailed predictive report. Our current local time is ${new Date().toISOString()}.

DATASET:
---
SALES TRANSACTIONS (Last 14 days):
${JSON.stringify(historicalOverview, null, 2)}

CATALOG STATUS:
${JSON.stringify(catalogDetails, null, 2)}
---

Generate an executive business intelligence breakdown. It MUST be returned in elegant Markdown. Include:
1. **Market Demand Forecast**: Focus on specific products with intense sales spikes or low stock levels.
2. **Category Growth Trends**: Construction vs Tools vs Paints project behavior for the summer season starting now in 2026.
3. **Smart Stock Safety Predictions**: Flag specific SKUs where inventory may soon hit zero.
4. **Actionable Suggestions**: Provide a succinct list of 3-4 structural reorders that the manager should complete immediately.
Keep the advice highly sharp and grounded strictly in the provided logs. Keep the language direct, informative and useful without placeholders.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: prompt,
    });

    const aiMarkdownMarkdown = response.text || 'Predictive model generated an empty response. Please retry.';

    res.json({
      success: true,
      aiMarkdownMarkdown
    });
  } catch (error: any) {
    console.error('Gemini prediction error:', error);
    res.status(500).json({ error: 'AI Prediction failed', details: error.message });
  }
});


// 2. Smart Stock Advice / Reorder Advisor API
app.post('/api/ai/reorder-suggestions', async (req, res) => {
  // Find low stock items
  const lowStockProducts = db.products.filter(p => p.quantity <= p.reorderLevel);

  if (!ai) {
    return res.json({
      success: false,
      error: 'GEMINI_API_KEY_MISSING',
      suggestions: lowStockProducts.map(p => ({
        productId: p.id,
        name: p.name,
        currentQty: p.quantity,
        reorderLevel: p.reorderLevel,
        suggestedQty: Math.max(10, p.reorderLevel * 2),
        priority: p.quantity === 0 ? 'CRITICAL' : 'HIGH',
        reason: 'Manual safety formula calculation: low supply'
      }))
    });
  }

  try {
    const prompt = `You are an inventory optimization engine for a heavy-duty hardware shop.
Given the current set of products that are under or approaching their warning reorder level, recommend a specific suggested order quantity and a priority ('CRITICAL', 'HIGH', 'MEDIUM').
Provide logic for each suggestion based on typical construction/builder cycles.

LOW STOCK ITEMS FOR AUDIT ANALYSIS:
${JSON.stringify(lowStockProducts.map(p => ({
      id: p.id,
      name: p.name,
      category: p.category,
      currentQty: p.quantity,
      reorderLevel: p.reorderLevel,
      brand: p.brand
    })), null, 2)}

Return a strict, valid JSON array containing EXACTLY objects matching the following JSON schema:
[
  {
    "productId": "string",
    "name": "string",
    "suggestedQty": 12,
    "priority": "CRITICAL" | "HIGH" | "MEDIUM",
    "reason": "string describing why this amount is ideal for this product"
  }
]
Do not wrap in markdown tags or include any text other than the pure JSON string.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              productId: { type: Type.STRING },
              name: { type: Type.STRING },
              suggestedQty: { type: Type.INTEGER },
              priority: { type: Type.STRING },
              reason: { type: Type.STRING }
            },
            required: ['productId', 'name', 'suggestedQty', 'priority', 'reason']
          }
        }
      }
    });

    const parsed = JSON.parse(response.text || '[]');
    res.json({
      success: true,
      suggestions: parsed
    });
  } catch (error: any) {
    console.error('Gemini reorder logic failure:', error);
    // Return fallback logic instantly so transactions never block
    res.json({
      success: false,
      suggestions: lowStockProducts.map(p => ({
        productId: p.id,
        name: p.name,
        currentQty: p.quantity,
        reorderLevel: p.reorderLevel,
        suggestedQty: Math.max(15, p.reorderLevel * 3 - p.quantity),
        priority: p.quantity === 0 ? 'CRITICAL' : 'HIGH',
        reason: 'Automated fallback optimization: replenishment safeguard active'
      }))
    });
  }
});


// 3. Complementary Product Purchase Predictor (Checkout helper)
app.post('/api/ai/predict-complementary', async (req, res) => {
  const { currentCartIds } = req.body;

  if (!currentCartIds || currentCartIds.length === 0) {
    return res.json({ suggestions: [] });
  }

  const itemsInCart = db.products.filter(p => currentCartIds.includes(p.id));

  if (!ai) {
    // Provide neat simple local rule-based cross-sell if API key is missing
    const rulesCross: Record<string, string[]> = {
      'Construction Materials': ['Tools', 'Safety Equipment'],
      'Plumbing': ['Tools'],
      'Electrical': ['Tools'],
      'Paints': ['Tools', 'Paints'],
      'Tools': ['Safety Equipment']
    };

    const categoriesInCart = [...new Set(itemsInCart.map(i => i.category as string))];
    const targetCategories = categoriesInCart.flatMap(cat => rulesCross[cat] || ['Tools']);

    const suggestions = db.products
      .filter(p => !currentCartIds.includes(p.id) && targetCategories.includes(p.category))
      .slice(0, 3)
      .map(p => ({
        productId: p.id,
        name: p.name,
        sellingPrice: p.sellingPrice,
        reason: `Frequently purchased with items in your cart (${p.category} essentials)`
      }));

    return res.json({ success: false, suggestions });
  }

  try {
    const prompt = `You are a Sales recommendation engine for a builder's depot hardware store.
The customer currently has these items in their grocery card:
${JSON.stringify(itemsInCart.map(p => ({ name: p.name, category: p.category })), null, 2)}

Our remaining hardware catalog comprises:
${JSON.stringify(db.products.filter(p => !currentCartIds.includes(p.id)).map(p => ({
      id: p.id,
      name: p.name,
      category: p.category,
      sellingPrice: p.sellingPrice
    })), null, 2)}

Suggest EXACTLY up to 3 complementary products from the remaining catalog that would be highly useful for the target contractor/DIY customer. (e.g. if buying Cement -> recommend bricks or safety gloves; if buying paint -> recommend a paint brush).
Return a strict JSON array containing objects matching this schema:
[
  {
    "productId": "string",
    "name": "string",
    "sellingPrice": 12.50,
    "reason": "short explanation of why this matches the active cart"
  }
]
Do not wrap in markdown coding tags.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              productId: { type: Type.STRING },
              name: { type: Type.STRING },
              sellingPrice: { type: Type.NUMBER },
              reason: { type: Type.STRING }
            },
            required: ['productId', 'name', 'sellingPrice', 'reason']
          }
        }
      }
    });

    const parsed = JSON.parse(response.text || '[]');
    res.json({
      success: true,
      suggestions: parsed
    });
  } catch (error) {
    res.json({ success: false, suggestions: [] });
  }
});


// Serve static frontend assets in production and launch Vite middleware in dev
// ── Supplier Payment Routes ──────────────────────────────────────────────────
app.get('/api/supplier-payments', requireRole(['Super Admin','Store Manager']), (_req, res) => {
  const { activeShopId } = getActiveShopContext(db, _req);
  res.json(db.supplierPayments.filter((sp) => sp.shopId === activeShopId));
});

app.get('/api/supplier-payments/:id/pdf',requireRole(['Super Admin','Store Manager']),async(req:express.Request,res:express.Response)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Payment voucher access denied.'});
  if(!req.params.id||req.params.id.length>200)return res.status(400).json({error:'Invalid payment reference.'});
  try{
    const result=await pool.query(`SELECT p.id,p.amount,p.date::text AS day,p.supplier_name AS payee,COALESCE(hd.bill_number,o.po_number,p.purchase_order_id,'Supplier account') AS reference,p.payment_method AS method,a.name AS account,m.recorded_by,p.note
      FROM supplier_payments p JOIN ars_financial_movements m ON m.shop_id=p.shop_id AND m.source_id=p.id AND m.movement_kind='Supplier Payment' AND m.amount=-p.amount
      JOIN ars_financial_accounts a ON a.shop_id=m.shop_id AND a.id=m.account_id
      LEFT JOIN purchase_orders o ON o.shop_id=p.shop_id AND o.id=p.purchase_order_id
      LEFT JOIN ars_historical_payable_payments hp ON hp.shop_id=p.shop_id AND hp.payment_id=p.id LEFT JOIN ars_historical_payable_drafts hd ON hd.shop_id=hp.shop_id AND hd.id=hp.bill_id
      WHERE p.shop_id=$1 AND p.id=$2`,[scope.shopId,req.params.id]);
    if(result.rowCount!==1)return res.status(404).json({error:'Verified ledger-linked payment voucher not found. Historical unlinked records require reconciliation.'});
    const p=result.rows[0];
    if(!p.method||!Number.isFinite(Number(p.amount))||Number(p.amount)<=0)return res.status(409).json({error:'Payment ledger requires reconciliation.'});
    const {activeShopName}=getActiveShopContext(db,req);
    const profile=(db.settings.shopProfiles||[]).find(s=>s.id===scope.shopId);
    const pdf=await renderArsDisbursementVoucherPdf({id:p.id,kind:'Supplier Payment',date:p.day,amount:Number(p.amount),payee:p.payee,reference:p.reference,method:p.method,account:p.account,recordedBy:p.recorded_by,note:p.note||undefined},activeShopName,resolvePrintableLogoBuffer(profile?.logoUrl||''),profile||db.settings);
    res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="voucher-'+p.id.replace(/[^a-zA-Z0-9_-]/g,'-')+'.pdf"');return res.send(pdf);
  }catch(error){console.error('Disbursement voucher generation failed',error);return res.status(500).json({error:'Unable to generate payment voucher.'});}
});
// An error alone cannot distinguish rollback from a lost commit response.
// Serialize the outcome check with the payment writer. Never release a saved
// request if it already exists or if the database cannot confirm absence.
async function paymentFailure(res:express.Response,id:string,kind:'customer'|'supplier',error:unknown){
  const message=error instanceof Error?error.message:'Payment could not be confirmed.';
  let rejected=false;
  try{
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      await acquireTransactionFence(client);
      await client.query("SET LOCAL lock_timeout='4s'");
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
      const existing=await client.query(kind==='customer'
        ?'SELECT 1 FROM customer_credit_payments WHERE id=$1'
        :'SELECT 1 FROM supplier_payments WHERE id=$1',[id]);
      await client.query('ROLLBACK');
      rejected=existing.rowCount===0;
    }catch(e){await client.query('ROLLBACK');throw e;}
    finally{client.release();}
  }catch{/* Outcome unknown. Keep the existing request ID. */}
  return res.status(409).json({error:message,...(rejected?{rejectedPaymentId:id}:{})});
}

app.post('/api/supplier-payments', requireRole(['Super Admin', 'Store Manager']), async (req, res) => {
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const authUser = (req as AppRequest).authUser;
  const { activeShopId } = getActiveShopContext(db, req);
  const { supplierId, purchaseOrderId, amount, paymentMethod, date, note, sourceAccountId, requestId } = req.body || {};
  if(typeof paymentMethod==='string'&&paymentMethod.trim().toLowerCase()==='cheque')return res.status(400).json({error:'Supplier-issued cheques require a separate clearance workflow. Do not record an uncleared cheque as a supplier payment.'});
  if(sourceAccountId===undefined)return res.status(400).json({error:'Select the account used for this payment.'});
  if(sourceAccountId!==undefined){
    const scope=chequeShopAccess(req);
    if(!scope||scope.shopId!==activeShopId)return res.status(403).json({error:'Financial source access denied.'});
    if(typeof sourceAccountId!=='string'||!sourceAccountId.trim()||sourceAccountId.length>200||!validChequeRequestId(requestId)||!['Cash','Bank Transfer'].includes(paymentMethod)||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||date>reportDay(new Date()))return res.status(400).json({error:'Select a valid payment source, payment method, date and request identifier.'});
  }
  const supplier = db.suppliers.find((s) => s.id === supplierId && s.shopId === activeShopId);
  if (!supplier) return res.status(404).json({ error: 'Supplier not found in this shop' });
  const paid = Number(amount);
  if (!Number.isFinite(paid) || paid <= 0 ||
      Math.abs(paid * 100 - Math.round(paid * 100)) > 0.00001) {
    return res.status(400).json({ error: 'Payment must be positive with at most two decimal places' });
  }
  if (purchaseOrderId && !db.purchaseOrders.some((po) =>
    po.id === purchaseOrderId && po.shopId === activeShopId && po.supplierId === supplier.id)) {
    return res.status(400).json({ error: 'Purchase order does not belong to this supplier and shop' });
  }
  const sp: SupplierPayment = {
    id: 'spay-' + (sourceAccountId?requestId:randomUUID()),
    shopId: activeShopId,
    supplierId: supplier.id,
    supplierName: supplier.companyName || supplier.name,
    purchaseOrderId: purchaseOrderId || undefined,
    amount: paid,
    paymentMethod: String(paymentMethod || 'Bank Transfer'),
    date: String(date || reportDay(new Date())),
    note: typeof note === 'string' ? note.slice(0, 500) : undefined,
    createdBy: sourceAccountId?authUser?.email:authUser?.name,
  };
  try {
    await insertSupplierPayment(sp,sourceAccountId,undefined,(client,event)=>enqueueBusinessOwnerEvent(client,event,getActiveShopContext(db,req).activeShopName));
  } catch (error) {
    return paymentFailure(res,sp.id,'supplier',error);
  }
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot reload committed supplier payment');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Supplier payment committed but refresh failed; writes disabled', error);
  }
  res.json(sp);
});

// ── Customer Credit Routes ───────────────────────────────────────────────────
app.put('/api/customers/:id/credit', requireRole(['Super Admin', 'Store Manager']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const creditLimit = Number(req.body?.creditLimit);
  if (!Number.isFinite(creditLimit) || creditLimit < 0 ||
      Math.abs(creditLimit * 100 - Math.round(creditLimit * 100)) > 0.00001) {
    return res.status(400).json({ error: 'Credit limit must be a nonnegative amount with up to two decimal places.' });
  }
  const customer = db.customers.find((c) => c.id === req.params.id && c.shopId === activeShopId);
  if (!customer) return res.status(404).json({ error: 'Customer not found in this shop' });
  try {
    await updateCustomerCreditLimit(customer.id, activeShopId, creditLimit);
  } catch (error) {
    return res.status(409).json({ error: (error as Error).message });
  }
  const result = { ...customer, creditLimit };
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot reload credit limit');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Credit limit saved but refresh failed; writes disabled', error);
  }
  res.json(result);
});

app.post('/api/customers/:id/credit-payment', requireRole(['Super Admin', 'Store Manager', 'Cashier']), async (req, res) => {
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const { activeShopId } = getActiveShopContext(db, req);
  const authUser = (req as AppRequest).authUser;
  const { amount, paymentMethod, note, invoiceId, date, requestId, destinationAccountId: requestedDestination } = req.body || {};
  let destinationAccountId=requestedDestination;
  let representative:{userId:string}|undefined;
  if(authUser?.role==='Cashier'){
    const scope=chequeShopAccess(req);
    const user=db.users.find(u=>u.email.toLowerCase()===authUser.email.toLowerCase()&&u.role==='Cashier');
    if(!scope||!user||!eligibleRepresentativeLogin(user,activeShopId))return res.status(403).json({error:'Representative shop access denied.'});
    const identity=await resolveRepresentativeFinancialIdentity(pool,activeShopId,user.id);
    if(!identity)return res.status(403).json({error:'Ask a Super Admin to link your representative cash account before collecting payments.'});
    if((paymentMethod??'Cash')!=='Cash'||!validChequeRequestId(requestId)||(requestedDestination!==undefined&&requestedDestination!==identity.accountId))return res.status(400).json({error:'Representative collections require cash, a protected request ID and your own assigned account.'});
    destinationAccountId=identity.accountId;
    representative={userId:user.id};
  }
  if(destinationAccountId!==undefined&&!representative){
    const requested=getRequestedShopId(req);
    if(!authUser||!['Super Admin','Store Manager'].includes(authUser.role)||
      !db.settings.shopProfiles?.some(s=>s.id===activeShopId)||
      (requested&&requested!==activeShopId)||
      (authUser.scopedShopId&&authUser.scopedShopId!==activeShopId)||
      (authUser.fixedShopId&&authUser.fixedShopId!==activeShopId)||
      (Array.isArray(authUser.allowedShopIds)&&!authUser.allowedShopIds.includes(activeShopId))){
      return res.status(403).json({error:'Financial destination access denied.'});
    }
    if(typeof destinationAccountId!=='string'||!destinationAccountId.trim()||destinationAccountId.length>200||!requestId){
      return res.status(400).json({error:'Select a financial destination and provide a payment request identifier.'});
    }
  }
  const customer = db.customers.find((c) => c.id === req.params.id && c.shopId === activeShopId);
  if (!customer) return res.status(404).json({ error: 'Customer not found in this shop' });
  const normalizedAmount = Number(amount);
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0 ||
      Math.abs(normalizedAmount * 100 - Math.round(normalizedAmount * 100)) > 0.00001) {
    return res.status(400).json({ error: 'Payment amount must be positive with up to two decimal places.' });
  }
  if(invoiceId!==undefined && (typeof invoiceId!=='string'||!invoiceId.trim()||invoiceId.length>200))return res.status(400).json({error:'Invalid invoice reference.'});
  const method=paymentMethod ?? 'Cash';
  if(['Cash','Bank Transfer'].includes(method)&&destinationAccountId===undefined)return res.status(400).json({error:'Choose a receiving account.'});
  // Previously preserved card/QR requests can only replay an existing receipt.
  if(!['Cash','Bank Transfer','Credit Card','QR Code'].includes(method))return res.status(400).json({error:'Unsupported payment method.'});
  const today=reportDay(new Date());
  const paymentDay=date ?? today;
  if(typeof paymentDay!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(paymentDay)||!Number.isFinite(Date.parse(paymentDay+'T00:00:00Z'))||new Date(paymentDay+'T00:00:00Z').toISOString().slice(0,10)!==paymentDay||paymentDay>today)return res.status(400).json({error:'Enter a valid payment date, not later than today.'});
  if(requestId!==undefined && (typeof requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)))return res.status(400).json({error:'Invalid payment request identifier.'});
  const payment: CustomerCreditPayment = {
    invoiceId: invoiceId || undefined,
    id: 'cpay-' + (requestId || randomUUID()),
    shopId: activeShopId,
    customerId: customer.id,
    customerName: customer.name,
    amount: normalizedAmount,
    date: paymentDay,
    paymentMethod: method,
    note: typeof note === 'string' ? note.slice(0, 500) : undefined,
    createdBy: authUser?.name,
  };
  try {
    payment.receiptSnapshot = await addCustomerCreditPayment(payment,Boolean(requestId),destinationAccountId,undefined,representative,(client,event)=>enqueueBusinessOwnerEvent(client,event,getActiveShopContext(db,req).activeShopName));
  } catch (error) {
    return paymentFailure(res,payment.id,'customer',error);
  }
  const result = { ...customer, creditBalance: Math.round(Math.max(0, customer.creditBalance - normalizedAmount) * 100) / 100 };
  try {
    const refreshed = await loadStateFromNormalized();
    if (!refreshed) throw new Error('Cannot reload committed customer credit payment');
    db = refreshed;
  } catch (error) {
    databaseWriteHealthy = false;
    console.error('Credit payment committed but refresh failed; writes disabled', error);
  }
  res.json({ customer: db.customers.find(c=>c.id===customer.id&&c.shopId===activeShopId) || result, payment });
});

app.get('/api/customer-credit-payments', requireRole(['Super Admin','Store Manager','Cashier']), (_req, res) => {
  const { activeShopId } = getActiveShopContext(db, _req);
  res.json(db.customerCreditPayments.filter((p) => p.shopId === activeShopId));
});

app.get('/api/customer-credit-payments/:id/pdf', requireRole(['Super Admin','Store Manager','Cashier']), async(req,res)=>{
  const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
  if(!scope||!auth)return res.status(403).json({error:'Payment receipt access denied.'});
  const {activeShopId,activeShopName}=getActiveShopContext(db,req);
  const payment=db.customerCreditPayments.find(p=>p.id===req.params.id&&p.shopId===activeShopId);
  if(!payment)return res.status(404).json({error:'Payment not found in this shop.'});
  const profile=(db.settings.shopProfiles||[]).find(s=>s.id===activeShopId);
  try{
    if(auth.role==='Cashier'){
      const user=db.users.find(u=>u.email.toLowerCase()===auth.email.toLowerCase());
      if(!user||!eligibleRepresentativeLogin(user,scope.shopId))return res.status(403).json({error:'Payment receipt access denied.'});
      const identity=await resolveRepresentativeFinancialIdentity(pool,scope.shopId,user.id);
      if(!identity)return res.status(403).json({error:'Payment receipt access denied.'});
      const owned=await pool.query("SELECT 1 FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2 AND movement_kind='Customer Collection' AND source_id=$3 AND recorded_by=$4",[scope.shopId,identity.accountId,payment.id,user.id]);
      if(!owned.rowCount)return res.status(403).json({error:'Only your own recorded collection receipts are available.'});
    }
    const actors=db.users.filter(u=>u.id===payment.createdBy||u.email.toLowerCase()===payment.createdBy?.toLowerCase());
    const actor=actors.length===1?actors[0]:undefined;
    const access=actor&&resolveUserShopAccess(toAuthRecordFromUser(actor),activeShopId);
    const staffName=access&&!('error' in access)&&access.scopedShopId===activeShopId?actor?.name:undefined;
    const cheques=payment.paymentMethod==='Cheque'?await listCustomerCheques(pool,activeShopId,payment.id):[];
    const pdf=await renderArsPaymentReceiptPdf(payment,activeShopName,resolvePrintableLogoBuffer(profile?.logoUrl||''),profile||db.settings,{staffName,cheques});
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition','attachment; filename="'+receiptNumber(payment.id)+'.pdf"');
    res.send(pdf);
  }catch(error){console.error('Payment receipt PDF generation failed',error);res.status(500).json({error:'Failed to generate payment receipt.'});}
});

const eligibleRepresentativeLogin=(user:UserAccount,shopId:string)=>{
  if(user.role!=='Cashier')return false;
  const fixed=getUserFixedShop(user.email);
  const allowed=getUserAllowedShops(user);
  if((fixed&&fixed!==shopId)||(allowed&&!allowed.includes(shopId)))return false;
  const access=resolveUserShopAccess(toAuthRecordFromUser(user),shopId);
  return !('error' in access)&&access.scopedShopId===shopId;
};
app.get('/api/representative/me',requireRole(['Cashier']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  const auth=(req as AppRequest).authUser;
  const user=db.users.find(u=>u.email.toLowerCase()===auth?.email.toLowerCase()&&u.role==='Cashier');
  if(!scope||!user||!eligibleRepresentativeLogin(user,scope.shopId))return res.status(403).json({error:'Representative access denied.'});
  try{
    const identity=await resolveRepresentativeFinancialIdentity(pool,scope.shopId,user.id);
    if(!identity)return res.status(404).json({error:'No assigned representative cash account.'});
    const account=(await listFinancialAccounts(pool,scope.shopId)).find(a=>a.id===identity.accountId);
    if(!account)return res.status(404).json({error:'Assigned cash account unavailable.'});
    res.setHeader('Cache-Control','no-store');return res.json({...identity,balance:account.balance});
  }catch(error){console.error('Representative identity read failed',error);return res.status(500).json({error:'Unable to load your cash account.'});}
});
const customerVerificationAvailable=(req:express.Request)=> (invoiceProfile?productionInvoicesReady():invoiceTest()||(managedMailActivationAllowed()&&process.env.ARS_MANAGED_MAIL_STAGING_CUSTOMER_VERIFICATION==='true'))&&cloudWizardAvailable(req)&&backupChangeObservationAllowed()&&!recoveryColdStart;
app.post('/api/customers/:id/email-verification/:operation',requireRole(['Super Admin']),requireBusinessEmailOwner,async(req,res)=>{
 const scope=chequeShopAccess(req),operation=String(req.params.operation),customerId=String(req.params.id);
 if(!scope||!customerVerificationAvailable(req))return res.status(403).json({state:'unavailable'});
 const body=req.body||{},keys=operation==='confirm'?['revision','challengeId','code']:operation==='status'?['revision','kind']:['revision'];
 const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
 if(!['request','confirm','status'].includes(operation)||(operation==='status'&&!validConsentReviewKind(body.kind))||Object.keys(body).length!==keys.length||Object.keys(body).some(k=>!keys.includes(k))||!uuid(body.revision)||(operation==='confirm'&&(!uuid(body.challengeId)||typeof body.code!=='string'||!/^[0-9]{6}$/.test(body.code)))||customerId==='cust-walkin')return res.status(400).json({state:'not-confirmed'});
 try{
  const account=ownerEmailAccount(req);if(!account)return res.status(403).json({state:'unavailable'});
  const row=invoiceProfile?await readProductionInvoiceOwner(pool,invoiceProfile.scope,account)
   :(await pool.query("SELECT o.revision,o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND o.transport='managed' AND u.id=$1 AND u.email=$2",[account.id,account.email])).rows[0];
  if(!row)return res.status(403).json({state:'unavailable'});
  if(invoiceProfile&&String(row.revision)!==invoiceProfile.scope.originalOwnerRevision)return res.status(403).json({state:'unavailable'});
  const allowed=()=>customerVerificationAvailable(req);
  const origin=invoiceProfile?.origin||String(process.env.ARS_MANAGED_MAIL_ORIGIN||''),store=createWindowsAccountCredentialStore(process.cwd()),client=createManagedMailClient({origin,store,renewalAllowed:allowed});
  const database=await activeBackupIdentity();
  const owner={revision:String(row.revision),userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),
   email:String(row.email),role:'Super Admin',enabled:true,verified:true};
  const current=async()=>allowed()&&JSON.stringify(await activeBackupIdentity())===JSON.stringify(database)&&
   (await verifiedCloudOwner(req))?.revision===owner.revision&&
   (!invoiceProfile||JSON.stringify(await readProductionInvoiceOwner(pool,invoiceProfile.scope,account))===JSON.stringify(row))&&allowed();
  const selected=invoiceProfile
   ?await openProductionInvoices({root:runtimePaths.root,profile:invoiceProfile,owner,database,store,client,stillCurrent:current})
   :await createManagedMailBindingStore({root:runtimePaths.root,origin,store,client}).open({owner,database});
  const guard=invoiceProfile?selected?.guard:await openCustomerDeliveryGuard(runtimePaths.root,String(row.revision),database);
  const testProfile=installedTestOwnerProfile();
  if(testProfile&&(!testProfile.selected({...row,transport:'managed'})||!testProfile.bound(selected?.binding)))return res.status(403).json({state:'unavailable'});
  if(!selected||!guard||!allowed())return res.status(403).json({state:'unavailable'});
  if(operation==='status'){
   res.setHeader('Cache-Control','no-store');
   const review=await inspectCustomerConsentReview({db:pool,shopId:scope.shopId,customerId,revision:body.revision,kind:body.kind,client,binding:selected.binding,allowed,guard});
   return res.status(review.state==='review'?200:409).json(review);
  }
  const result=await runManagedCustomerVerification({db:pool,shopId:scope.shopId,customerId,revision:body.revision,operation,challengeId:body.challengeId,code:body.code,client,binding:selected.binding,allowed,guard,invoiceOnly:!!invoiceProfile||signupInvoiceApproved()});
  return res.status(['accepted','verified'].includes(result.state)?200:result.state==='uncertain'?202:409).json(result);
 }catch{return res.status(503).json({state:'held-for-review'});}
});
app.post('/api/customers/:id/invoice-link',requireRole(['Super Admin']),requireBusinessEmailOwner,async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope||!testMailSetup?.signup()||!databaseWriteHealthy||!customerVerificationAvailable(req)||
    !signupInvoiceApproved()||!req.body?.revision||typeof req.body.revision!=='string')return res.sendStatus(403);
 try{
  const queued=await retryInvoiceLink(pool,{shopId:scope.shopId,customerId:req.params.id,revision:req.body.revision,owner:testMailSetup.id()});
  return res.sendStatus(queued?202:409);
 }catch{return res.sendStatus(503);}
});
// The directory reads only current, shop-scoped evidence for the visible accounts.
app.get('/api/customer-invoice-badges',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.sendStatus(403);
 const ids=Array.isArray(req.query.id)?req.query.id:[req.query.id];
 if(!ids.length||ids.length>40||ids.some(id=>typeof id!=='string'||!id||id.length>200))return res.sendStatus(400);
 res.set('Cache-Control','no-store');
 try{
  const rows=await pool.query(`SELECT c.id,c.email,
    CASE WHEN p.enabled AND p.kinds ? 'invoice' AND v.verified_at IS NOT NULL THEN 'verified'
         WHEN p.link_state IN ('waiting','queued','expired') THEN p.link_state ELSE 'off' END AS state
    FROM customers c
    LEFT JOIN ars_customer_email_preferences p ON p.shop_id=c.shop_id AND p.customer_id=c.id
     AND p.customer_created_at=c.created_at AND p.email=c.email
    LEFT JOIN ars_customer_email_verification v ON v.shop_id=c.shop_id AND v.customer_id=c.id
     AND v.customer_created_at=c.created_at AND v.email=c.email AND v.preference_revision=p.revision
    WHERE c.shop_id=$1 AND c.id=ANY($2::text[]) AND c.id<>'cust-walkin' AND c.email<>''`,[scope.shopId,ids]);
  res.json(rows.rows);
 }catch{res.sendStatus(503);}
});
app.get('/api/customers/:id/email-preferences',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Customer email preferences access denied.'});
 try{res.setHeader('Cache-Control','no-store');return res.json({...await readCustomerEmailPreferences(pool,scope.shopId,req.params.id),invoiceTest:invoiceTest(),verificationAvailable:customerVerificationAvailable(req)});}
 catch(e){const message=e instanceof Error?e.message:'';if(['Select a named customer.','Customer not found.'].includes(message))return res.status(404).json({error:message});return res.status(503).json({error:'Customer email preferences unavailable.'});}
});
app.get('/api/customers/:id/email-delivery-history',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Customer delivery history access denied.'});
 try{
  const exists=await pool.query("SELECT 1 FROM customers WHERE shop_id=$1 AND id=$2 AND id<>'cust-walkin'",[scope.shopId,req.params.id]);
  if(exists.rowCount!==1)return res.status(404).json({error:'Customer not found.'});
  res.setHeader('Cache-Control','no-store');
  return res.json(await readCustomerDeliveryHistory(pool,scope.shopId,req.params.id));
 }catch{return res.status(503).json({error:'Customer delivery history unavailable.'});}
});
app.put('/api/customers/:id/email-preferences',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Customer email review access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 if(!req.body||!Object.hasOwn(req.body,'expectedRevision')||!(req.body.expectedRevision===null||typeof req.body.expectedRevision==='string'&&/^[a-f0-9-]{36}$/.test(req.body.expectedRevision)))return res.status(400).json({error:'Reload customer email preferences before saving.'});
 try{return res.json(await saveCustomerEmailPreferences(pool,scope.shopId,req.params.id,scope.recordedBy,req.body,retainInstalledCustomerConsentRevocation));}
 catch(e){const message=e instanceof Error?e.message:'';if(['Select a named customer.','Customer not found.','Invalid customer email preferences.','Review the customer email address and permission before enabling.','Customer email changed. Review the current address.','Customer email preferences changed. Reload and review again.'].includes(message))return res.status(409).json({error:message});return res.status(503).json({error:'Customer email review not confirmed.'});}
});
app.get('/api/whatsapp-reminders',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Reminder access denied.'});
 try{res.setHeader('Cache-Control','no-store');return res.json(await listReminderQueue(pool,scope.shopId));}catch(e){console.error('Reminder read failed',e);return res.status(503).json({error:'Reminder queue unavailable.'});}
});
app.post('/api/whatsapp-reminders/consent',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Reminder consent access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{return res.json(await saveReminderConsent(pool,scope.shopId,scope.recordedBy,req.body));}catch(e){const msg=e instanceof Error?e.message:'';if(['Invalid reminder consent.','Customer not found.','Customer needs a verified international phone number.'].includes(msg))return res.status(409).json({error:msg});console.error('Reminder consent failed',e);return res.status(503).json({error:'Consent not confirmed.'});}
});
app.get('/api/outstanding-report-schedule',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Report schedule access denied.'});
 try{res.setHeader('Cache-Control','no-store');return res.json(await outstandingSchedule(pool,scope.shopId));}catch(e){console.error('Schedule read failed',e);return res.status(503).json({error:'Report schedule unavailable.'});}
});
app.post('/api/outstanding-report-schedule',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Report schedule access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{return res.json(await setOutstandingSchedule(pool,scope.shopId,scope.recordedBy,req.body));}catch(e){if(e instanceof Error&&e.message==='Invalid report schedule.')return res.status(400).json({error:e.message});console.error('Schedule update failed',e);return res.status(503).json({error:'Report schedule change not confirmed.'});}
});
app.get('/api/outstanding-report-schedule/:day',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Report access denied.'});
 try{const data=await readOutstandingSnapshot(pool,scope.shopId,req.params.day);if(!data)return res.status(404).json({error:'Saved report not found.'});res.setHeader('Cache-Control','no-store');return res.json(data);}catch(e){if(e instanceof Error&&e.message==='Invalid report day.')return res.status(400).json({error:e.message});return res.status(503).json({error:'Saved report unavailable.'});}
});
app.post('/api/fifo-collections',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'FIFO collection access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{const result=await postFifoCollection(pool,scope.shopId,scope.recordedBy,req.body,(client,event)=>enqueueBusinessOwnerEvent(client,event,(db.settings.shopProfiles||[]).find(shop=>shop.id===scope.shopId)?.name||'ARS Distributors'));
 try{const refreshed=await loadStateFromNormalized();if(!refreshed)throw Error('State reload failed');db=refreshed;}catch(e){databaseWriteHealthy=false;console.error('FIFO committed but refresh failed',e);}
 return res.status(result.replayed?200:201).json(result);
 }catch(e){const msg=e instanceof Error?e.message:'';if(['Invalid FIFO collection.','FIFO request already used.','Customer not found.','Resolve pending customer cheques before FIFO allocation.','Reconcile customer account before FIFO allocation.','FIFO amount exceeds outstanding.','FIFO allocation changed. Refresh balances and review again.','Select an active matching receiving account.'].includes(msg))return res.status(409).json({error:msg});console.error('FIFO collection failed',e);return res.status(503).json({error:'Collection not confirmed. Retry exactly the same request.'});}
});
app.get('/api/collection-assignments',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Collection assignment access denied.'});
 try{res.setHeader('Cache-Control','no-store');return res.json(await collectionAssignments(pool,scope.shopId));}catch(e){console.error('Collection assignments read failed',e);return res.status(503).json({error:'Collection assignments unavailable.'});}
});
app.post('/api/collection-assignments',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Collection assignment access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{return res.json(await assignCollection(pool,scope.shopId,scope.recordedBy,req.body));}catch(e){const msg=e instanceof Error?e.message:'';if(['Invalid collection assignment.','Assignment request already used.','Customer not found in this branch.','Select a linked active sales representative.'].includes(msg))return res.status(409).json({error:msg});console.error('Assignment write failed',e);return res.status(503).json({error:'Assignment not confirmed. Retry the same request.'});}
});
app.get('/api/representative/collection-tasks',requireRole(['Cashier']),async(req,res)=>{
 const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
 const user=db.users.find(u=>u.email.toLowerCase()===auth?.email.toLowerCase()&&u.role==='Cashier');
 if(!scope||!user||!eligibleRepresentativeLogin(user,scope.shopId))return res.status(403).json({error:'Representative access denied.'});
 try{const identity=await resolveRepresentativeFinancialIdentity(pool,scope.shopId,user.id);if(!identity)return res.status(403).json({error:'No assigned representative cash account.'});res.setHeader('Cache-Control','no-store');return res.json(await collectionAssignments(pool,scope.shopId,identity.employeeId));}catch(e){console.error('Collection tasks read failed',e);return res.status(503).json({error:'Collection tasks unavailable.'});}
});
app.get('/api/representative/collections',requireRole(['Cashier']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  const auth=(req as AppRequest).authUser;
  const user=db.users.find(u=>u.email.toLowerCase()===auth?.email.toLowerCase()&&u.role==='Cashier');
  if(!scope||!user||!eligibleRepresentativeLogin(user,scope.shopId))return res.status(403).json({error:'Representative access denied.'});
  const day=reportDay(new Date());
  try{
    const identity=await resolveRepresentativeFinancialIdentity(pool,scope.shopId,user.id);
    if(!identity)return res.status(403).json({error:'No assigned representative cash account.'});
    const result=await pool.query(`WITH movements AS (
      SELECT * FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2
    ), recent AS (
      SELECT m.source_id AS id,m.amount,m.effective_date::text AS date,p.customer_name,p.invoice_id,t.invoice_number
      FROM movements m JOIN customer_credit_payments p ON p.id=m.source_id AND p.shop_id=m.shop_id
      LEFT JOIN sales_transactions t ON t.id=p.invoice_id AND t.shop_id=p.shop_id
      WHERE m.movement_kind='Customer Collection' AND m.recorded_by=$3
      ORDER BY m.effective_date DESC,m.recorded_at DESC,m.id DESC LIMIT 100
    )
    SELECT COALESCE(SUM(amount),0) AS balance,
      COALESCE(SUM(amount) FILTER(WHERE movement_kind='Customer Collection' AND recorded_by=$3 AND effective_date=$4::date),0) AS today_collected,
      COUNT(*) FILTER(WHERE movement_kind='Customer Collection' AND recorded_by=$3 AND effective_date=$4::date) AS today_count,
      (SELECT COALESCE(json_agg(recent),'[]'::json) FROM recent) AS recent
    FROM movements`,[scope.shopId,identity.accountId,user.id,day]);
    const row=result.rows[0];
    res.setHeader('Cache-Control','no-store');
    return res.json({...identity,day,balance:Number(row.balance),todayCollected:Number(row.today_collected),todayCount:Number(row.today_count),recent:row.recent.map((r:any)=>({...r,amount:Number(r.amount)}))});
  }catch(error){console.error('Representative collections read failed',error);return res.status(500).json({error:'Unable to load your collections.'});}
});
app.get('/api/cash-handovers',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
  if(!scope||!auth)return res.status(403).json({error:'Cash handover access denied.'});
  const user=db.users.find(u=>u.email.toLowerCase()===auth.email.toLowerCase());
  if(!user)return res.status(403).json({error:'Cash handover access denied.'});
  try{
    const isRep=auth.role==='Cashier';
    const identity=isRep&&eligibleRepresentativeLogin(user,scope.shopId)?await resolveRepresentativeFinancialIdentity(pool,scope.shopId,user.id):null;
    if(isRep&&!identity)return res.status(403).json({error:'No assigned representative cash account.'});
    const result=await pool.query(`SELECT h.id,h.employee_id,e.name AS employee_name,h.from_account_id,f.name AS from_account_name,h.to_account_id,t.name AS to_account_name,h.amount,h.status,h.requested_at,h.request_note,h.decided_by,h.decided_at,h.decision_note,h.effective_date::text AS effective_date
      FROM ars_cash_handovers h LEFT JOIN employees e ON e.id=h.employee_id AND e.shop_id=h.shop_id
      JOIN ars_financial_accounts f ON f.id=h.from_account_id AND f.shop_id=h.shop_id
      JOIN ars_financial_accounts t ON t.id=h.to_account_id AND t.shop_id=h.shop_id
      WHERE h.shop_id=$1 AND ($2::text IS NULL OR (h.user_id=$2 AND h.from_account_id=$3))
      ORDER BY (h.status='Pending') DESC,h.requested_at DESC,h.id DESC LIMIT 200`,[scope.shopId,isRep?user.id:null,identity?.accountId||null]);
    const accounts=await listFinancialAccounts(pool,scope.shopId);
    const officeAccounts=accounts.filter(a=>a.kind==='Office Cash'&&a.active).map(a=>({id:a.id,name:a.name}));
    let balance:number|null=null,pendingAmount:number|null=null;
    if(identity){
      const totals=await pool.query(`SELECT (SELECT COALESCE(SUM(amount),0) FROM ars_financial_movements WHERE shop_id=$1 AND account_id=$2) AS balance,
        (SELECT COALESCE(SUM(amount),0) FROM ars_cash_handovers WHERE shop_id=$1 AND from_account_id=$2 AND status='Pending') AS pending`,[scope.shopId,identity.accountId]);
      balance=Number(totals.rows[0].balance);pendingAmount=Number(totals.rows[0].pending);
    }
    res.setHeader('Cache-Control','no-store');
    return res.json({handovers:result.rows.map(h=>({...h,amount:Number(h.amount)})),officeAccounts,balance,pendingAmount,available:balance===null?null:Math.max(0,balance-(pendingAmount||0))});
  }catch(error){console.error('Cash handover read failed',error);return res.status(500).json({error:'Unable to load cash handovers.'});}
});
app.post('/api/cash-handovers',requireRole(['Cashier']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
  const user=db.users.find(u=>u.email.toLowerCase()===auth?.email.toLowerCase());
  if(!scope||!user||!eligibleRepresentativeLogin(user,scope.shopId))return res.status(403).json({error:'Cash handover access denied.'});
  const {requestId,toAccountId,amount,note}=req.body||{};
  if(!validChequeRequestId(requestId)||typeof toAccountId!=='string'||!toAccountId.trim()||toAccountId.length>200||typeof amount!=='number'||!Number.isFinite(amount)||(note!==undefined&&(typeof note!=='string'||note.length>500)))return res.status(400).json({error:'Invalid cash handover details.'});
  try{
    const result=await requestCashHandover(pool,{id:requestId,shopId:scope.shopId,userId:user.id,toAccountId,amount,note});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Invalid cash handover request.','Representative cash account authorization required.','Handover request identifier already used for different details.','Select an active office cash account in this shop.','Handover exceeds cash balance after pending requests.'].includes(message))return res.status(409).json({error:message});
    console.error('Cash handover request failed',error);return res.status(500).json({error:'Unable to confirm handover request. Retry the same request.'});
  }
});
app.get('/api/cash-handovers/:id/pdf',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
  if(!scope||!auth)return res.status(403).json({error:'Handover voucher access denied.'});
  if(!validChequeRequestId(req.params.id))return res.status(400).json({error:'Invalid handover reference.'});
  try{
    const user=db.users.find(u=>u.email.toLowerCase()===auth.email.toLowerCase());
    if(!user)return res.status(403).json({error:'Handover voucher access denied.'});
    const isRep=auth.role==='Cashier';
    const identity=isRep&&eligibleRepresentativeLogin(user,scope.shopId)?await resolveRepresentativeFinancialIdentity(pool,scope.shopId,user.id):null;
    if(isRep&&!identity)return res.status(403).json({error:'Handover voucher access denied.'});
    const result=await pool.query(`SELECT h.*,h.effective_date::text AS business_day,e.name AS employee_name,f.name AS from_name,t.name AS to_name
      FROM ars_cash_handovers h LEFT JOIN employees e ON e.id=h.employee_id AND e.shop_id=h.shop_id
      JOIN ars_financial_accounts f ON f.id=h.from_account_id AND f.shop_id=h.shop_id
      JOIN ars_financial_accounts t ON t.id=h.to_account_id AND t.shop_id=h.shop_id
      WHERE h.shop_id=$1 AND h.id=$2 AND h.status='Confirmed'
      AND ($3::text IS NULL OR (h.user_id=$3 AND h.from_account_id=$4))`,[scope.shopId,req.params.id,isRep?user.id:null,identity?.accountId||null]);
    const h=result.rows[0];
    if(!h)return res.status(404).json({error:'Confirmed handover voucher not found.'});
    const {activeShopName}=getActiveShopContext(db,req);
    const profile=(db.settings.shopProfiles||[]).find(s=>s.id===scope.shopId);
    const stamp=(value:Date|string)=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Colombo'})+' (Sri Lanka)';
    const pdf=await renderArsHandoverVoucherPdf({id:h.id,amount:Number(h.amount),employeeName:h.employee_name||h.employee_id,fromAccount:h.from_name,toAccount:h.to_name,requestedAt:stamp(h.requested_at),confirmedAt:stamp(h.decided_at),effectiveDate:h.business_day,confirmedBy:h.decided_by,requestNote:h.request_note||undefined,decisionNote:h.decision_note||undefined},activeShopName,resolvePrintableLogoBuffer(profile?.logoUrl||''),profile||db.settings);
    res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="handover-'+h.id+'.pdf"');return res.send(pdf);
  }catch(error){console.error('Handover voucher generation failed',error);return res.status(500).json({error:'Unable to generate handover voucher.'});}
});
app.post('/api/cash-handovers/:id/decision',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req),auth=(req as AppRequest).authUser;
  const user=db.users.find(u=>u.email.toLowerCase()===auth?.email.toLowerCase());
  if(!scope||!user)return res.status(403).json({error:'Cash handover decision access denied.'});
  const {decision,note}=req.body||{};
  if(!validChequeRequestId(req.params.id)||!['Confirmed','Rejected'].includes(decision)||(note!==undefined&&(typeof note!=='string'||note.length>500))||(decision==='Rejected'&&!note?.trim()))return res.status(400).json({error:'Select a valid decision and provide a reason for rejection.'});
  try{
    const result=await decideCashHandover(pool,{id:req.params.id,...scope,managerUserId:user.id,decision,effectiveDate:reportDay(new Date()),note});
    return res.json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Invalid handover decision.','Manager authorization required.','Handover not found in this shop.','A representative cannot approve their own handover.','Handover already decided.','Handover accounts are unavailable.','Insufficient recorded funds to confirm handover.'].includes(message))return res.status(409).json({error:message});
    console.error('Cash handover decision failed',error);return res.status(500).json({error:'Unable to confirm handover decision. Refresh or retry the same decision.'});
  }
});
app.get('/api/representative-logins',requireRole(['Super Admin']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Representative login access denied.'});
  try{
    const links=await pool.query('SELECT employee_id AS "employeeId",user_id AS "userId",linked_by AS "linkedBy",linked_at AS "linkedAt" FROM ars_representative_logins WHERE shop_id=$1',[scope.shopId]);
    const assignments=await listRepresentativeAccounts(pool,scope.shopId);
    const users=db.users.filter(u=>eligibleRepresentativeLogin(u,scope.shopId)).map(u=>({id:u.id,name:u.name,email:u.email}));
    res.setHeader('Cache-Control','no-store');
    return res.json({links:links.rows,assignments,users});
  }catch(error){console.error('Representative login directory failed',error);return res.status(500).json({error:'Unable to load representative logins.'});}
});
app.post('/api/representative-logins',requireRole(['Super Admin']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Representative login access denied.'});
  const {employeeId,userId}=req.body||{};
  if(typeof employeeId!=='string'||!employeeId.trim()||employeeId.length>200||typeof userId!=='string'||!userId.trim()||userId.length>200)return res.status(400).json({error:'Select a representative and login.'});
  const user=db.users.find(u=>u.id===userId);
  if(!user||!eligibleRepresentativeLogin(user,scope.shopId))return res.status(403).json({error:'Login is not authorized for this shop.'});
  try{
    const result=await linkRepresentativeLogin(pool,{...scope,employeeId,userId});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Invalid representative login link.','Select an existing sales representative login.','Select an active representative staff record.','Assign an active representative cash account first.','Login or employee already linked. Administrative reconciliation required.'].includes(message))return res.status(409).json({error:message});
    console.error('Representative login link failed',error);return res.status(500).json({error:'Unable to confirm link. Refresh or retry the same selection.'});
  }
});
app.get('/api/representative-accounts',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Representative account access denied.'});
  try{
    const assignments=await listRepresentativeAccounts(pool,scope.shopId);
    const employees=await pool.query("SELECT id,name FROM employees WHERE shop_id=$1 AND role='Cashier' ORDER BY name,id",[scope.shopId]);
    const accounts=await listFinancialAccounts(pool,scope.shopId);
    res.setHeader('Cache-Control','no-store');
    return res.json({assignments,employees:employees.rows,accounts:accounts.filter(a=>a.kind==='Representative Cash'&&a.active)});
  }catch(error){console.error('Representative account read failed',error);return res.status(500).json({error:'Unable to load representative accounts.'});}
});
app.post('/api/representative-accounts',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Representative account access denied.'});
  const {employeeId,accountId}=req.body||{};
  if(typeof employeeId!=='string'||!employeeId.trim()||employeeId.length>200||typeof accountId!=='string'||!accountId.trim()||accountId.length>200)return res.status(400).json({error:'Select a representative and cash account.'});
  try{
    const result=await assignRepresentativeAccount(pool,{...scope,employeeId,accountId});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Invalid representative assignment.','Select a registered sales representative in this shop.','Select an active representative cash account in this shop.','Representative or cash account already assigned. Reconcile before reassignment.','Assign a new cash account with no recorded movements; historical balances require reconciliation.'].includes(message))return res.status(409).json({error:message});
    console.error('Representative assignment failed',error);return res.status(500).json({error:'Unable to confirm assignment. Reload or retry the same selection.'});
  }
});
app.get('/api/invoice-cost-review',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical cost review access denied.'});
 const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,160):'';
 const missingOnly=req.query.missingOnly==='true';
 const offset=Number(req.query.offset||0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return res.status(400).json({error:'Invalid page.'});
 try{
  const result=await pool.query(`SELECT t.id AS transaction_id,t.invoice_number,(t.date AT TIME ZONE 'Asia/Colombo')::date::text AS day,t.status,
    i.id::text AS item_id,i.product_name,i.quantity,i.variant_unit,i.selling_unit_label,i.cost_price AS original_cost,
    COALESCE(c.corrected_cost,i.cost_price) AS current_cost,c.recorded_at AS corrected_at
    FROM sales_transactions t JOIN sales_transaction_items i ON i.transaction_id=t.id
    LEFT JOIN LATERAL (SELECT corrected_cost,recorded_at FROM ars_invoice_cost_corrections WHERE shop_id=t.shop_id AND transaction_id=t.id AND item_id=i.id AND original_cost=i.cost_price ORDER BY revision DESC LIMIT 1) c ON TRUE
    WHERE t.shop_id=$1 AND t.status IN ('Completed','Refunded') AND ($2='' OR strpos(lower(t.invoice_number),lower($2))>0 OR strpos(lower(i.product_name),lower($2))>0)
    AND (NOT $3::boolean OR COALESCE(c.corrected_cost,i.cost_price)<=0)
    ORDER BY t.date DESC,t.id,i.id LIMIT 101 OFFSET $4`,[scope.shopId,search,missingOnly,offset]);
  res.setHeader('Cache-Control','no-store');
  return res.json({rows:result.rows.slice(0,100).map(r=>({...r,original_cost:Number(r.original_cost),current_cost:Number(r.current_cost),quantity:Number(r.quantity)})),offset,hasMore:result.rows.length>100});
 }catch(error){console.error('Historical cost review failed',error);return res.status(500).json({error:'Unable to load invoice cost review.'});}
});
app.get('/api/invoice-cost-review/:transactionId/:itemId/history',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical cost review access denied.'});
 const {transactionId,itemId}=req.params;
 if(!/^\d{1,18}$/.test(itemId)||transactionId.length>200)return res.status(400).json({error:'Invalid invoice item.'});
 try{
  const line=await pool.query('SELECT 1 FROM sales_transaction_items i JOIN sales_transactions t ON t.id=i.transaction_id WHERE t.shop_id=$1 AND t.id=$2 AND i.id=$3::bigint',[scope.shopId,transactionId,itemId]);
  if(!line.rowCount)return res.status(404).json({error:'Invoice item not found.'});
  const result=await pool.query('SELECT id,original_cost,previous_cost,corrected_cost,evidence,reason,recorded_by,recorded_at,revision::text FROM ars_invoice_cost_corrections WHERE shop_id=$1 AND transaction_id=$2 AND item_id=$3::bigint ORDER BY revision DESC',[scope.shopId,transactionId,itemId]);
  res.setHeader('Cache-Control','no-store');return res.json(result.rows.map(r=>({...r,original_cost:Number(r.original_cost),previous_cost:Number(r.previous_cost),corrected_cost:Number(r.corrected_cost)})));
 }catch(error){console.error('Cost history failed',error);return res.status(500).json({error:'Unable to load correction history.'});}
});
app.post('/api/invoice-cost-review/:transactionId/:itemId/corrections',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical cost correction access denied.'});
 const {transactionId,itemId}=req.params;
 const {requestId,expectedCost,correctedCost,evidence,reason}=req.body||{};
 if(!validChequeRequestId(requestId)||!/^\d{1,18}$/.test(itemId)||transactionId.length>200||typeof expectedCost!=='number'||typeof correctedCost!=='number'||typeof evidence!=='string'||typeof reason!=='string'||evidence.length>500||reason.length>500)return res.status(400).json({error:'Enter a valid cost, reason and evidence reference.'});
 try{
  const result=await correctHistoricalInvoiceCost(pool,{id:requestId,...scope,transactionId,itemId,expectedCost,correctedCost,evidence,reason});
  return res.status(result.replayed?200:201).json(result);
 }catch(error){
  const message=error instanceof Error?error.message:'';
  if(['Invalid historical cost correction.','Correction request identifier already used for different details.','Invoice item not found in this shop.','Historical cost changed. Refresh before correcting.','Corrected cost must differ from the current cost.'].includes(message))return res.status(409).json({error:message});
  console.error('Cost correction failed',error);return res.status(500).json({error:'Unable to confirm correction. Retry the same request.'});
 }
});
app.get('/api/import-expense-reconciliation',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Import expense review access denied.'});
 try{const data=await listImportExpenseReview(pool,scope.shopId);res.setHeader('Cache-Control','no-store');return res.json(data);}
 catch(error){console.error('Import expense review failed',error);return res.status(500).json({error:'Unable to load import expense review.'});}
});
app.post('/api/import-expense-reconciliation',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Import expense approval access denied.'});
 const {requestId,approvalId,expenseId,chargeKind,expectedAmount,evidence}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof approvalId!=='string'||!approvalId||typeof expenseId!=='string'||!expenseId||!['Freight','Customs','Clearance'].includes(chargeKind)||typeof expectedAmount!=='number'||!Number.isFinite(expectedAmount)||expectedAmount<=0||typeof evidence!=='string'||!evidence.trim()||evidence.length>500)return res.status(400).json({error:'Select a verified payment, approved charge and evidence.'});
 try{const result=await linkImportExpense(pool,{id:requestId,shopId:scope.shopId,approvalId,expenseId,chargeKind,expectedAmount,evidence,recordedBy:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Valid verified payment and evidence required.','Reconciliation request identifier already used.','Approved shipment not found in this shop.','Expense missing or amount changed. Refresh before linking.','Expense must have one matching verified financial payment.','Expense already reconciled.','Invalid approved charge amount.','Payment exceeds remaining approved shipment charge.'].includes(message))return res.status(409).json({error:message});console.error('Import expense reconciliation failed',error);return res.status(500).json({error:'Unable to confirm reconciliation. Retry the same request.'});}
});
function importObligationError(res:express.Response,error:unknown){
 const message=error instanceof Error?error.message:'';
 if(['Valid creditor, document, due date and evidence required.','Positive obligation amount required.','Approved shipment not found.','Existing import charges require reconciliation.','Obligation identifier already used.','Obligation exceeds remaining approved charge.','Valid obligation review required.','Import obligation not found.','Independent obligation reviewer required.','Obligation review already recorded.'].includes(message))return res.status(409).json({error:message});
 if((error as any)?.code==='23505')return res.status(409).json({error:'Obligation document or identifier already registered.'});
 console.error('Import obligation operation failed',error);return res.status(500).json({error:'Unable to complete import obligation operation.'});
}
app.get('/api/import-obligations/:approvalId',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import obligation access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listImportObligations(pool,scope.shopId,req.params.approvalId));}catch(error){return importObligationError(res,error);}
});
app.post('/api/import-obligations',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import obligation access denied.'});
 const {requestId,approvalId,chargeKind,creditorName,documentReference,amount,dueDate,evidence}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof amount!=='string'||!/^\d{1,14}(\.\d{1,2})?$/.test(amount)||typeof dueDate!=='string')return res.status(400).json({error:'Valid obligation details required.'});
 try{const result=await submitImportObligation(pool,{id:requestId,shopId:scope.shopId,actor:scope.recordedBy,approvalId,chargeKind,creditorName,documentReference,amount,dueDate,evidence});return res.status(result.replayed?200:201).json(result);}catch(error){return importObligationError(res,error);}
});
app.post('/api/import-obligations/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import obligation approval access denied.'});
 const {decision,evidence}=req.body||{};
 try{return res.json(await reviewImportObligation(pool,{shopId:scope.shopId,id:req.params.id,actor:scope.recordedBy,decision,evidence}));}catch(error){return importObligationError(res,error);}
});
app.post('/api/import-obligations/:id/settlements',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import settlement access denied.'});
 const {requestId,accountId,amount,date,evidence}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof accountId!=='string'||typeof amount!=='string'||!/^\d{1,14}(\.\d{1,2})?$/.test(amount)||typeof date!=='string'||typeof evidence!=='string')return res.status(400).json({error:'Valid settlement details required.'});
 try{const result=await settleImportCreditor(pool,{shopId:scope.shopId,id:requestId,obligationId:req.params.id,accountId,amount,date,evidence,actor:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid creditor settlement details required.','Positive settlement required.','Settlement identifier already used.','Active accounting required for creditor settlement.','Approved creditor obligation required.','Payment exceeds recognized outstanding liability.','Active cash or bank account required.','Insufficient recorded funds.','Missing active settlement accounting mapping.'].includes(message))return res.status(409).json({error:message});
 console.error('Import creditor settlement failed',error);return res.status(500).json({error:'Unable to confirm settlement. Retry the same request.'});}
});
app.get('/api/import-obligations/:id/settlements',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import settlement access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{const result=await pool.query('SELECT s.id,s.amount::text,s.payment_date::text,s.evidence,s.recorded_by,s.journal_id,s.account_id,a.name AS account_name FROM ars_gl_import_settlements s LEFT JOIN ars_financial_accounts a ON a.shop_id=s.shop_id AND a.id=s.account_id WHERE s.shop_id=$1 AND s.obligation_id=$2 ORDER BY s.payment_date DESC,s.id LIMIT 500',[scope.shopId,req.params.id]);return res.json(result.rows);}
 catch(error){console.error('Import settlement history failed',error);return res.status(500).json({error:'Unable to load settlement history.'});}
});
// Read-only return candidates; the posting transaction revalidates every quantity.
app.get('/api/ledger/purchase-returns/:poId/candidates',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Purchase return access denied.'});
 res.setHeader('Cache-Control','no-store');
 const day=typeof req.query.date==='string'?req.query.date:reportDay(new Date());
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||day>reportDay(new Date()))return res.status(400).json({error:'Valid return date required.'});
 try{
 const result=await pool.query(`SELECT i.id AS "itemId",i.product_name AS "productName",i.variant_id AS "variantId",i.selling_unit_label AS "purchaseUnit",i.base_units_per_purchase_unit AS "purchaseFactor",i.cost_price::text AS "purchaseCost",i.quantity AS ordered,p.id AS "productId",p.quantity AS stock,p.shared_stock_units AS packaging,p.variants_json AS variants,
 po.status,cut.posting_enabled,cut.cutover_date::text AS cutover,
 EXISTS(SELECT 1 FROM ars_landed_cost_approvals a WHERE a.shop_id=po.shop_id AND a.purchase_order_id=po.id) AS imported,
 EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=po.shop_id AND j.source_kind='PurchaseReceipt' AND j.source_id=po.id AND j.posting_date<=$3) AS full,
 EXISTS(SELECT 1 FROM ars_receipt_batches b WHERE b.shop_id=po.shop_id AND b.purchase_order_id=po.id AND NOT EXISTS(SELECT 1 FROM ars_gl_journals j WHERE j.shop_id=b.shop_id AND j.source_kind='ReceiptBatch' AND j.source_id=b.id)) AS unposted,
 COALESCE((SELECT sum(ri.quantity) FROM ars_receipt_batch_items ri JOIN ars_receipt_batches b ON b.id=ri.batch_id JOIN ars_gl_journals j ON j.shop_id=b.shop_id AND j.source_kind='ReceiptBatch' AND j.source_id=b.id WHERE b.shop_id=po.shop_id AND b.purchase_order_id=po.id AND ri.purchase_order_item_id=i.id AND j.posting_date<=$3),0)::text AS received,
 COALESCE((SELECT sum(l.base_quantity) FROM ars_gl_purchase_return_lines l JOIN ars_gl_purchase_returns h ON h.shop_id=l.shop_id AND h.id=l.return_id WHERE h.shop_id=po.shop_id AND h.purchase_order_id=po.id AND l.purchase_order_item_id=i.id),0)::text AS returned
 FROM purchase_orders po JOIN purchase_order_items i ON i.purchase_order_id=po.id LEFT JOIN products p ON p.shop_id=po.shop_id AND p.id=i.product_id LEFT JOIN ars_gl_cutover cut ON cut.shop_id=po.shop_id WHERE po.shop_id=$1 AND po.id=$2 ORDER BY i.id`,[scope.shopId,req.params.poId,day]);
 if(!result.rows.length)return res.status(404).json({error:'Purchase order lines not found.'});
 const first=result.rows[0];
 if(!['Received','Partially Received'].includes(first.status)||!first.posting_enabled||day<first.cutover||first.imported||first.unposted)return res.status(409).json({error:'Purchase order requires receipt or accounting reconciliation before return.'});
 const items=result.rows.map(row=>{
 const factor=Number(row.purchaseFactor??1);
 const received=Number(row.full?row.ordered:row.received)*factor;
 const returned=Number(row.returned);
 const variants=Array.isArray(row.variants)?row.variants:[];
 const variant=variants.find((v:any)=>v.id===row.variantId);
 const stock=Number(variant?variant.quantity:row.stock);
 const safe=!!row.productId&&Number.isSafeInteger(factor)&&factor>0&&Number.isSafeInteger(received)&&Number.isSafeInteger(returned)&&Number.isSafeInteger(stock)&&!(row.full&&Number(row.received)>0)&&(!variants.length||!!variant)&&(!row.packaging||(!variants.length&&!!row.purchaseFactor&&!!row.purchaseUnit));
 const units=safe&&row.packaging&&Array.isArray(row.packaging.units)?row.packaging.units.filter((u:any)=>Number.isSafeInteger(u.baseUnits)&&u.baseUnits>0&&typeof u.label==='string').map((u:any)=>({id:u.id,label:u.label,baseUnits:u.baseUnits})):[{id:'base',label:'Base unit',baseUnits:1}];
 return {itemId:Number(row.itemId),productName:row.productName,purchaseUnit:row.purchaseUnit,purchaseFactor:factor,purchaseCost:row.purchaseCost,receivedBaseQuantity:received,returnedBaseQuantity:returned,availableBaseQuantity:safe?Math.max(0,Math.min(stock,received-returned)):0,units};
 });
 return res.json({date:day,items});
 }catch(error){console.error('Purchase return candidates failed',error);return res.status(500).json({error:'Unable to load verified purchase return lines.'});}
});
app.post('/api/ledger/purchase-returns',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Purchase return access denied.'});
 const {requestId,poId,date,reason,evidence,items}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof poId!=='string'||typeof date!=='string'||typeof reason!=='string'||typeof evidence!=='string'||!Array.isArray(items)||items.length<1||items.length>200||items.some((x:any)=>!x||typeof x.supplierCredit!=='string'||!/^\d{1,14}(\.\d{1,2})?$/.test(x.supplierCredit)))return res.status(400).json({error:'Valid purchase return details required.'});
 try{const result=await recordPurchaseReturn(pool,{shopId:scope.shopId,id:requestId,poId,date,reason,evidence,items,actor:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid purchase return details required.','Valid unique return lines required.','Return identifier already used.','Active accounting required for purchase returns.','Received purchase order required.','Import returns require landed charge reconciliation.','Unposted receipt history requires reconciliation.','Return line not found in purchase order.','Returned product unavailable.','Incompatible purchase unit snapshot.','Mixed receipt history requires reconciliation.','Return exceeds received quantity or available stock.','Return credit exceeds verified purchase cost.','Historical supplier payments require reconciliation.','Supplier balances require reconciliation.'].includes(message)||message.startsWith('Missing purchase return accounting mapping:'))return res.status(409).json({error:message});
 console.error('Purchase return failed',error);return res.status(500).json({error:'Unable to confirm purchase return. Retry the same request.'});}
});
app.get('/api/ledger/purchase-returns/:poId',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Purchase return access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{const result=await pool.query(`SELECT h.id,h.return_date::text,h.reason,h.evidence,h.recorded_by,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('itemId',l.purchase_order_item_id,'baseQuantity',l.base_quantity,'inventoryCost',l.inventory_cost::text,'supplierCredit',l.supplier_credit::text) ORDER BY l.purchase_order_item_id) FROM ars_gl_purchase_return_lines l WHERE l.shop_id=h.shop_id AND l.return_id=h.id),'[]'::jsonb) AS items
 FROM ars_gl_purchase_returns h WHERE h.shop_id=$1 AND h.purchase_order_id=$2 ORDER BY h.return_date DESC,h.id LIMIT 500`,[scope.shopId,req.params.poId]);return res.json(result.rows);}
 catch(error){console.error('Purchase return history failed',error);return res.status(500).json({error:'Unable to load purchase returns.'});}
});
app.post('/api/ledger/import-charge-recoveries',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import recovery access denied.'});
 const {requestId,returnId,chargeKind,payer,documentReference,accountId,amount,date,evidence}=req.body||{};
 if(!validChequeRequestId(requestId)||![returnId,payer,documentReference,accountId,evidence].every(v=>typeof v==='string'&&v.trim()&&v.length<=500)||!['Freight','Customs','Clearance'].includes(chargeKind)||typeof amount!=='string'||!/^\d{1,12}(\.\d{1,2})?$/.test(amount)||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>reportDay(new Date()))return res.status(400).json({error:'Valid documented import recovery required.'});
 try{const result=await recordImportChargeRecovery(pool,{shopId:scope.shopId,id:requestId,returnId,chargeKind,payer,documentReference,accountId,amount,date,evidence,actor:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid documented import recovery required.','Valid positive recovery amount required.','Recovery identifier already used.','Active accounting required for import recovery.','Posted import return required before recovery.','Import purchase order not found.','Approved landed charges required.','Verified import return cost records required.','Active return variance account required.','Approved import charge breakdown required.','Import recovery balances require reconciliation.','Recovery date precedes later recovery.','Recovery exceeds documented available import charge loss.','Recovery document already used.','Active cash or bank account required.','Active recovery financial mapping required.','Accounting period is closed'].includes(message))return res.status(409).json({error:message});
 console.error('Import recovery failed',error);return res.status(500).json({error:'Unable to confirm import recovery. Retry the same request.'});}
});
app.get('/api/ledger/import-charge-recoveries/:returnId/availability',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import recovery access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await importRecoveryAvailability(pool,scope.shopId,req.params.returnId));}
 catch(error){const message=error instanceof Error?error.message:'';
 if(message==='Posted import return required before recovery.')return res.status(404).json({error:message});
 if(['Active accounting required for import recovery.','Import purchase order not found.','Approved landed charges required.','Verified import return cost records required.','Active return variance account required.','Approved import charge breakdown required.','Import recovery balances require reconciliation.'].includes(message))return res.status(409).json({error:message});
 console.error('Import recovery availability failed',error);return res.status(500).json({error:'Unable to calculate available import recovery.'});}
});
app.get('/api/ledger/import-charge-recoveries/:returnId',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import recovery access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{
 const h=await pool.query('SELECT id FROM ars_gl_purchase_returns WHERE shop_id=$1 AND id=$2',[scope.shopId,req.params.returnId]);
 if(!h.rowCount)return res.status(404).json({error:'Purchase return not found.'});
 const rows=await pool.query(`SELECT r.id,r.charge_kind,r.payer,r.document_reference,r.amount::text,r.recovery_date::text,r.evidence,r.recorded_by,r.journal_id,r.account_id,a.name AS account_name FROM ars_gl_import_charge_recoveries r LEFT JOIN ars_financial_accounts a ON a.shop_id=r.shop_id AND a.id=r.account_id WHERE r.shop_id=$1 AND r.return_id=$2 ORDER BY r.recovery_date DESC,r.id LIMIT 500`,[scope.shopId,req.params.returnId]);
 return res.json(rows.rows);
 }catch(error){console.error('Import recovery history failed',error);return res.status(500).json({error:'Unable to load import recovery history.'});}
});
app.post('/api/ledger/supplier-refunds',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Supplier refund access denied.'});
 const {requestId,returnId,accountId,amount,date,evidence}=req.body||{};
 if(!validChequeRequestId(requestId)||![returnId,accountId,evidence].every(v=>typeof v==='string'&&v.trim()&&v.length<=500)||typeof amount!=='string'||!/^\d{1,12}(\.\d{1,2})?$/.test(amount)||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>reportDay(new Date()))return res.status(400).json({error:'Valid supplier refund details required.'});
 try{const result=await recordSupplierRefund(pool,{shopId:scope.shopId,id:requestId,returnId,accountId,amount,date,evidence,actor:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid supplier refund details required.','Valid positive refund amount required.','Refund identifier already used.','Active accounting required for supplier refunds.','Posted purchase return required before refund.','Refund date precedes later supplier transactions.','Refund exceeds available supplier return credit.','Active cash or bank account required.','Distinct active refund accounting mapping required.','Supplier order not found.','Historical supplier payments require reconciliation.','Supplier balances require reconciliation.','Accounting period is closed'].includes(message)||message.startsWith('Missing supplier accounting mapping:'))return res.status(409).json({error:message});
 console.error('Supplier refund failed',error);return res.status(500).json({error:'Unable to confirm supplier refund. Retry the same request.'});}
});
app.get('/api/ledger/supplier-refunds/:returnId/availability',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Supplier refund access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await supplierRefundAvailability(pool,scope.shopId,req.params.returnId));}
 catch(error){const message=error instanceof Error?error.message:'';
 if(message==='Posted purchase return required before refund.')return res.status(404).json({error:message});
 if(['Active accounting required for supplier refunds.','Supplier order not found.','Historical supplier payments require reconciliation.','Supplier balances require reconciliation.'].includes(message)||message.startsWith('Missing supplier accounting mapping:'))return res.status(409).json({error:message});
 console.error('Supplier refund availability failed',error);return res.status(500).json({error:'Unable to calculate refundable credit.'});}
});
app.get('/api/ledger/import-charge-recovery-receipts/:id/pdf',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Import recovery receipt access denied.'});
 try{
 const result=await pool.query(`SELECT f.id,f.recovery_date::text AS day,f.amount::text,f.evidence,f.recorded_by,f.payer,f.charge_kind,f.document_reference,h.id AS return_id,p.id AS po_id,a.name AS account,a.kind
 FROM ars_gl_import_charge_recoveries f JOIN ars_gl_purchase_returns h ON h.shop_id=f.shop_id AND h.id=f.return_id
 JOIN purchase_orders p ON p.shop_id=h.shop_id AND p.id=h.purchase_order_id
 JOIN ars_gl_journals j ON j.shop_id=f.shop_id AND j.id=f.journal_id AND j.source_kind='ImportChargeRecovery' AND j.source_id=f.id
 JOIN ars_financial_movements m ON m.shop_id=f.shop_id AND m.source_id=f.id AND m.movement_kind='Import Charge Recovery' AND m.account_id=f.account_id AND m.amount=f.amount AND m.effective_date=f.recovery_date
 JOIN ars_financial_accounts a ON a.shop_id=f.shop_id AND a.id=f.account_id
 WHERE f.shop_id=$1 AND f.id=$2`,[scope.shopId,req.params.id]);
 if(result.rowCount!==1)return res.status(404).json({error:'Verified import recovery receipt not found.'});
 const f=result.rows[0];const amount=Number(f.amount);
 if(!Number.isFinite(amount)||amount<=0||!['Office Cash','Bank'].includes(f.kind))return res.status(409).json({error:'Recovery requires reconciliation.'});
 const {activeShopName}=getActiveShopContext(db,req);
 const profile=(db.settings.shopProfiles||[]).find(s=>s.id===scope.shopId);
 const pdf=await renderArsDisbursementVoucherPdf({id:f.id,kind:'Import Charge Recovery',date:f.day,amount,payee:f.payer,reference:f.po_id+' / '+f.return_id+' / '+f.charge_kind+' / '+f.document_reference,method:f.kind==='Bank'?'Bank Transfer':'Cash',account:f.account,recordedBy:f.recorded_by,note:f.evidence},activeShopName,resolvePrintableLogoBuffer(profile?.logoUrl||''),profile||db.settings);
 res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="import-charge-recovery-'+f.id.replace(/[^a-zA-Z0-9_-]/g,'-')+'.pdf"');return res.send(pdf);
 }catch(error){console.error('Import recovery receipt failed',error);return res.status(500).json({error:'Unable to generate import recovery receipt.'});}
});
app.get('/api/ledger/supplier-refund-receipts/:id/pdf',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Supplier refund receipt access denied.'});
 try{
 const result=await pool.query(`SELECT f.id,f.refund_date::text AS day,f.amount::text,f.evidence,f.recorded_by,h.id AS return_id,p.id AS po_id,p.supplier_name,a.name AS account,a.kind
 FROM ars_gl_supplier_refunds f JOIN ars_gl_purchase_returns h ON h.shop_id=f.shop_id AND h.id=f.return_id
 JOIN purchase_orders p ON p.shop_id=h.shop_id AND p.id=h.purchase_order_id
 JOIN ars_gl_journals j ON j.shop_id=f.shop_id AND j.id=f.journal_id AND j.source_kind='SupplierReturnRefund' AND j.source_id=f.id
 JOIN ars_financial_movements m ON m.shop_id=f.shop_id AND m.source_id=f.id AND m.movement_kind='Supplier Return Refund' AND m.account_id=f.account_id AND m.amount=f.amount AND m.effective_date=f.refund_date
 JOIN ars_financial_accounts a ON a.shop_id=f.shop_id AND a.id=f.account_id
 WHERE f.shop_id=$1 AND f.id=$2`,[scope.shopId,req.params.id]);
 if(result.rowCount!==1)return res.status(404).json({error:'Verified supplier refund receipt not found.'});
 const f=result.rows[0];const amount=Number(f.amount);
 if(!Number.isFinite(amount)||amount<=0||!['Office Cash','Bank'].includes(f.kind))return res.status(409).json({error:'Refund requires reconciliation.'});
 const {activeShopName}=getActiveShopContext(db,req);
 const profile=(db.settings.shopProfiles||[]).find(s=>s.id===scope.shopId);
 const pdf=await renderArsDisbursementVoucherPdf({id:f.id,kind:'Supplier Refund',date:f.day,amount,payee:f.supplier_name,reference:f.po_id+' / '+f.return_id,method:f.kind==='Bank'?'Bank Transfer':'Cash',account:f.account,recordedBy:f.recorded_by,note:f.evidence},activeShopName,resolvePrintableLogoBuffer(profile?.logoUrl||''),profile||db.settings);
 res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="supplier-refund-'+f.id.replace(/[^a-zA-Z0-9_-]/g,'-')+'.pdf"');return res.send(pdf);
 }catch(error){console.error('Supplier refund receipt failed',error);return res.status(500).json({error:'Unable to generate supplier refund receipt.'});}
});
app.get('/api/ledger/supplier-refunds/:returnId',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Supplier refund access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{
 const h=await pool.query('SELECT id FROM ars_gl_purchase_returns WHERE shop_id=$1 AND id=$2',[scope.shopId,req.params.returnId]);
 if(!h.rowCount)return res.status(404).json({error:'Purchase return not found.'});
 const history=await pool.query(`SELECT f.id,f.amount::text,f.refund_date::text,f.evidence,f.recorded_by,f.journal_id,f.account_id,a.name AS account_name FROM ars_gl_supplier_refunds f LEFT JOIN ars_financial_accounts a ON a.shop_id=f.shop_id AND a.id=f.account_id WHERE f.shop_id=$1 AND f.return_id=$2 ORDER BY f.refund_date DESC,f.id LIMIT 500`,[scope.shopId,req.params.returnId]);
 return res.json(history.rows);
 }catch(error){console.error('Supplier refund history failed',error);return res.status(500).json({error:'Unable to load supplier refunds.'});}
});
function ledgerApiError(res:express.Response,error:unknown){
 const message=error instanceof Error?error.message:'';
 if(['Valid account code, name, classification and status required.','Account code already exists.','Account not found in this shop.','Account classification is immutable; create a new account.','Shop and account code required.'].includes(message))return res.status(409).json({error:message});
 console.error('Chart of accounts operation failed',error);return res.status(500).json({error:'Unable to complete accounting account operation.'});
}
app.get('/api/ledger/supplier-orders/:id/reconciliation',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await supplierReconciliation(pool,scope.shopId,req.params.id));}
 catch(error){const message=error instanceof Error?error.message:'';
 if(message==='Valid purchase order required.')return res.status(400).json({error:message});
 if(message==='Purchase order not found.')return res.status(404).json({error:message});
 console.error('Supplier reconciliation failed',error);return res.status(500).json({error:'Unable to load supplier reconciliation.'});}
});
app.get('/api/ledger/statements',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 const asOf=typeof req.query.asOf==='string'?req.query.asOf:'';
 try{return res.json(await ledgerStatements(pool,scope.shopId,asOf));}
 catch(error){if(error instanceof Error&&error.message==='Valid shop and reporting date required.')return res.status(400).json({error:error.message});console.error('Ledger statements failed',error);return res.status(500).json({error:'Unable to load provisional ledger statements.'});}
});
app.get('/api/ledger/activity',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 const from=typeof req.query.from==='string'?req.query.from:'',to=typeof req.query.to==='string'?req.query.to:'';
 const offset=req.query.offset===undefined?0:typeof req.query.offset==='string'&&/^\d{1,6}$/.test(req.query.offset)?Number(req.query.offset):NaN;
 try{const rows=await ledgerActivity(pool,scope.shopId,from,to,offset);return res.json({rows,offset,nextOffset:rows.length===50&&offset<100000?offset+50:null,complete:false,operationallyReconciled:false,note:'Ledger activity only; not proof of operational completeness.'});}
 catch(error){if(error instanceof Error&&error.message==='Valid reporting range and page required.')return res.status(400).json({error:error.message});console.error('Ledger activity failed',error);return res.status(500).json({error:'Unable to load ledger activity.'});}
});
app.get('/api/ledger/opening-proposals',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listOpeningProposals(pool,scope.shopId));}
 catch(error){console.error('Opening proposals failed',error);return res.status(500).json({error:'Unable to load opening proposals.'});}
});
app.post('/api/ledger/opening-proposals',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {id,cutoverDate,evidence,lines}=req.body||{};
 try{const result=await submitOpeningProposal(pool,scope.shopId,scope.recordedBy,{id,cutoverDate,evidence,lines});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid cutover date and supporting evidence required.','A journal needs between 2 and 500 lines.','Invalid ledger account code.','Use a non-negative decimal amount with at most two decimal places.','Each line must have exactly one positive debit or credit.','Journal debits and credits must balance.','Use one opening balance line per account.','Opening proposal identifier already used.','Accounting already active; opening proposal not permitted.','Opening balances require active asset, liability or equity accounts in this shop.'].includes(message))return res.status(409).json({error:message});
 console.error('Opening proposal submission failed',error);return res.status(500).json({error:'Unable to confirm opening proposal. Retry the identical proposal.'});}
});
app.get('/api/ledger/opening-proposals/:id/readiness',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await cutoverReadiness(pool,scope.shopId,req.params.id));}
 catch(error){const message=error instanceof Error?error.message:'';
 if(message==='Valid opening proposal required.')return res.status(400).json({error:message});
 if(message==='Opening proposal not found in this shop.')return res.status(404).json({error:message});
 if(message==='Opening proposal integrity check failed.')return res.status(409).json({error:message});
 console.error('Cutover readiness failed',error);return res.status(500).json({error:'Unable to verify cutover readiness. Accounting activation is unavailable.'});}
});
app.get('/api/ledger/opening-proposals/:id/reconciliation',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await openingReconciliation(pool,scope.shopId,req.params.id));}
 catch(error){const message=error instanceof Error?error.message:'';
 if(message==='Valid opening proposal required.')return res.status(400).json({error:message});
 if(message==='Opening proposal not found in this shop.')return res.status(404).json({error:message});
 if(message==='Opening proposal integrity check failed.')return res.status(409).json({error:message});
 console.error('Opening reconciliation failed',error);return res.status(500).json({error:'Unable to compare opening balances.'});}
});
app.get('/api/ledger/opening-proposals/:id/documents',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listDocumentaryReviews(pool,scope.shopId,req.params.id));}
 catch(error){if(error instanceof Error&&error.message==='Valid opening proposal required.')return res.status(400).json({error:error.message});
 console.error('Documentary history failed',error);return res.status(500).json({error:'Unable to load documentary review history.'});}
});
app.post('/api/ledger/opening-proposals/:id/documents',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {id,snapshotHash,evidence}=req.body||{};
 try{const result=await submitDocumentaryReview(pool,scope.shopId,scope.recordedBy,{id,proposalId:req.params.id,snapshotHash,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid documentary review required.','Document reference and explanation required for each reconciliation row.','Duplicate documentary evidence row.','Documentary review identifier already used.','Reconciliation snapshot changed. Refresh and review the new balances.','Evidence must cover every reconciliation row exactly once.','Opening proposal not found in this shop.','An independent administrator must record documentary review.','Rejected proposal cannot receive a new documentary review.','Accounting already active.','Opening proposal integrity check failed.'].includes(message))return res.status(409).json({error:message});
 console.error('Documentary review failed',error);return res.status(500).json({error:'Unable to confirm documentary review. Retry identical details.'});}
});
app.post('/api/ledger/opening-proposals/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {decision,evidence}=req.body||{};
 try{return res.json(await reviewOpeningProposal(pool,scope.shopId,scope.recordedBy,{id:req.params.id,decision,evidence}));}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid proposal decision and review evidence required.','Opening proposal not found in this shop.','Proposal review already recorded.','An independent administrator must review the opening proposal.','Opening proposal integrity check failed.','Opening accounts changed; submit a corrected proposal.','Accounting already active.','An approved opening proposal already exists; audited supersession is required.'].includes(message))return res.status(409).json({error:message});
 console.error('Opening review failed',error);return res.status(500).json({error:'Unable to confirm review. Retry identical details.'});}
});
app.get('/api/ledger/mappings',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listLedgerMappings(pool,scope.shopId));}
 catch(error){console.error('Ledger mappings failed',error);return res.status(500).json({error:'Unable to load mappings.'});}
});
app.get('/api/ledger/partner-mapping-sources',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json((await pool.query('SELECT id,name FROM ars_business_partners WHERE shop_id=$1 AND is_active ORDER BY name,id',[scope.shopId])).rows);}
 catch(error){console.error('Partner mapping sources failed',error);return res.status(500).json({error:'Unable to load partner mapping sources.'});}
});
app.post('/api/ledger/mappings',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {kind,sourceId,accountCode,evidence}=req.body||{};
 try{const result=await createLedgerMapping(pool,scope.shopId,scope.recordedBy,{kind,sourceId,accountCode,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';
 if(['Valid account mapping and evidence required.','Control mappings require the control source identifier.','Mapping already exists; audited correction required.','Active accounting requires an audited mapping amendment.','Active cash, bank or representative account required.','Active ledger account with matching classification required.','Use a distinct ledger account for each mapping.','Active partner required in this shop.'].includes(message))return res.status(409).json({error:message});
 console.error('Ledger mapping failed',error);return res.status(500).json({error:'Unable to confirm mapping. Retry identical details.'});}
});
app.get('/api/ledger/accounts',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listLedgerAccounts(pool,scope.shopId));}catch(error){return ledgerApiError(res,error);}
});
app.get('/api/ledger/accounts/:code/audit',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await ledgerAccountAudit(pool,scope.shopId,req.params.code));}catch(error){return ledgerApiError(res,error);}
});
app.post('/api/ledger/accounts/defaults',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(req.body?.confirm!==true)return res.status(400).json({error:'Explicit default account setup confirmation required.'});
 try{return res.json(await seedWholesaleAccounts(pool,scope.shopId,scope.recordedBy));}catch(error){return ledgerApiError(res,error);}
});
app.post('/api/ledger/accounts',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {code,name,kind,active}=req.body||{};
 try{return res.status(201).json(await createLedgerAccount(pool,scope.shopId,scope.recordedBy,{code,name,kind,active}));}catch(error){return ledgerApiError(res,error);}
});
app.put('/api/ledger/accounts/:code',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {name,kind,active}=req.body||{};
 try{return res.json(await updateLedgerAccount(pool,scope.shopId,scope.recordedBy,{code:req.params.code,name,kind,active}));}catch(error){return ledgerApiError(res,error);}
});
app.get('/api/position-registers',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting register access denied.'});
 try{const rows=await listPositionRegisters(pool,scope.shopId);res.setHeader('Cache-Control','no-store');return res.json(rows);}
 catch(error){console.error('Position registers failed',error);return res.status(500).json({error:'Unable to load accounting registers.'});}
});
app.post('/api/position-registers',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting register access denied.'});
 const {requestId,reference,kind,label,amount,effectiveDate,evidence}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof reference!=='string'||typeof kind!=='string'||!positionKinds.includes(kind as PositionKind)||typeof label!=='string'||typeof amount!=='number'||typeof effectiveDate!=='string'||typeof evidence!=='string')return res.status(400).json({error:'Valid evidenced carrying balance required.'});
 try{const result=await recordPositionBalance(pool,{id:requestId,shopId:scope.shopId,reference,kind:kind as PositionKind,label,amount,effectiveDate,evidence,recordedBy:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Valid evidenced carrying balance required.','Position request identifier already used.','Future carrying balances are not allowed.','A balance already exists for this reference and date. Audited correction required.'].includes(message))return res.status(409).json({error:message});console.error('Position balance registration failed',error);return res.status(500).json({error:'Unable to confirm balance. Retry the same details.'});}
});
app.get('/api/financial-position',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Financial position access denied.'});
 try{const data=await financialPosition(pool,scope.shopId);res.setHeader('Cache-Control','no-store');return res.json(data);}
 catch(error){console.error('Financial position failed',error);return res.status(500).json({error:'Unable to load financial position.'});}
});
app.get('/api/historical-payables',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical supplier access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listHistoricalPayables(pool,scope.shopId));}catch(error){console.error('Historical supplier read failed',error);return res.status(503).json({error:'Historical supplier register unavailable.'});}
});
app.post('/api/historical-payables',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical supplier access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{const result=await registerHistoricalPayable(pool,scope.shopId,scope.recordedBy,req.body);return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Invalid historical bill details.','Historical request identifier already used.','Historical bill date cannot be in the future.','Supplier not found in this branch.','Bill reference already exists in purchases.','Historical bill already registered.'].includes(message))return res.status(409).json({error:message});console.error('Historical supplier registration failed',error);return res.status(503).json({error:'Registration not confirmed. Retry the same request.'});}
});
app.post('/api/historical-payables/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical supplier access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{const result=await reviewHistoricalPayable(pool,scope.shopId,scope.recordedBy,req.params.id,req.body);return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Invalid historical review.','Historical bill not found.','Historical bill already reviewed.','Supplier not found in this branch.','Bill reference already exists in purchases.'].includes(message))return res.status(409).json({error:message});console.error('Historical supplier review failed',error);return res.status(503).json({error:'Review not confirmed. Retry the same decision.'});}
});
app.post('/api/historical-payables/:id/activate',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical supplier access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{const result=await activateHistoricalPayable(pool,scope.shopId,scope.recordedBy,req.params.id,req.body);return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Explicit opening debt confirmation and evidence required.','Only verified supplier bills can be activated.','Historical supplier bill already activated.','Accounting already active. An audited adjustment is required.','Supplier not found in this branch.','Bill reference already exists in purchases.','Unmatched supplier payments require reconciliation before activation.','Invalid opening amount.'].includes(message))return res.status(409).json({error:message});console.error('Historical supplier activation failed',error);return res.status(503).json({error:'Activation not confirmed. Refresh and retry the same evidence.'});}
});
app.get('/api/historical-payables/:id/payments',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Historical supplier access denied.'});
 try{res.setHeader('Cache-Control','no-store');return res.json(await listHistoricalSupplierPayments(pool,scope.shopId,req.params.id));}catch{return res.status(503).json({error:'Payment history unavailable.'});}
});
app.post('/api/historical-payables/:id/settle',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Historical supplier access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{const result=await settleHistoricalPayable(pool,scope.shopId,scope.recordedBy,req.params.id,req.body,(client,event)=>enqueueBusinessOwnerEvent(client,event,(db.settings.shopProfiles||[]).find(shop=>shop.id===scope.shopId)?.name||'ARS Distributors'));
 try{const refreshed=await loadStateFromNormalized();if(!refreshed)throw Error('Reload failed');db=refreshed;}catch(error){databaseWriteHealthy=false;console.error('Historical settlement committed; writes disabled',error);}
 return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Invalid historical supplier settlement.','Settlement request already used.','Historical supplier settlement after accounting cutover requires a verified opening journal.','Historical supplier bill is not active.','Invalid settlement date.','Supplier not found in this branch.','Payment exceeds historical outstanding balance.','Payment conflicts with issued historical cheques.','Payment conflicts with pending historical cheques.','Select an active matching payment account.','Insufficient recorded funds for supplier payment.'].includes(message))return res.status(409).json({error:message});console.error('Historical settlement failed',error);return res.status(503).json({error:'Settlement not confirmed. Retry exact request.'});}
});
app.get('/api/supplier-payable-aging',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Supplier payable access denied.'});
 try{const data=await supplierPayableAging(pool,scope.shopId);res.setHeader('Cache-Control','no-store');return res.json(data);}
 catch(error){console.error('Supplier payable aging failed',error);return res.status(500).json({error:'Unable to load supplier payable aging.'});}
});
app.post('/api/supplier-payable-aging/:purchaseOrderId/due-date',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Supplier due date access denied.'});
 const {dueDate,evidence}=req.body||{};
 if(typeof dueDate!=='string'||typeof evidence!=='string'||!evidence.trim()||evidence.length>500)return res.status(400).json({error:'Valid supplier due date and evidence required.'});
 try{const result=await registerSupplierDueDate(pool,{shopId:scope.shopId,purchaseOrderId:req.params.purchaseOrderId,dueDate,evidence,recordedBy:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Valid supplier due date and evidence required.','Purchase order not found in this shop.','Supplier due date already registered. An audited amendment is required.','Only received purchase orders can receive verified payable terms.','Due date cannot precede the purchase order date.'].includes(message))return res.status(409).json({error:message});console.error('Supplier due date registration failed',error);return res.status(500).json({error:'Unable to confirm supplier due date. Retry the same details.'});}
});
app.get('/api/customers/:id/payment-destinations',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Payment history access denied.'});
  res.setHeader('Cache-Control','no-store');
  try{
    // Retain the account name only for a single matching collection, including archived accounts.
    const result=await pool.query(`SELECT p.id AS "paymentId",
      CASE WHEN COUNT(*)=1 AND MAX(m.amount)=p.amount AND MAX(m.effective_date)=p.date
        THEN MAX(a.name) END AS "accountName"
      FROM customer_credit_payments p
      JOIN ars_financial_movements m ON m.shop_id=p.shop_id AND m.source_id=p.id
        AND m.movement_kind='Customer Collection'
      LEFT JOIN ars_financial_accounts a ON a.shop_id=m.shop_id AND a.id=m.account_id
      WHERE p.shop_id=$1 AND p.customer_id=$2
      GROUP BY p.id,p.amount,p.date`,[scope.shopId,req.params.id]);
    return res.json({shopId:scope.shopId,customerId:req.params.id,rows:result.rows});
  }catch{
    return res.status(503).json({error:'Cannot verify receiving accounts.'});
  }
});
app.get('/api/customer-return-history',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Customer return history access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{
  const result=await pool.query(`SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.id,'shopId',r.shop_id,'customerId',r.customer_id,'invoiceId',r.invoice_id,'date',r.return_date::text,'reason',r.reason,'receivableReduction',r.receivable_reduction,'total',r.net_revenue+r.tax,'customerCredit',r.customer_credit,
     'allocations',COALESCE((SELECT jsonb_agg(part) FROM ars_gl_sales_return_refunds f
       CROSS JOIN LATERAL jsonb_array_elements(f.receipt_parts) part WHERE f.shop_id=r.shop_id AND f.return_id=r.id),'[]'::jsonb),
     'refunded',COALESCE((SELECT SUM(f.amount) FROM ars_gl_sales_return_refunds f
     JOIN ars_gl_journals pay ON pay.shop_id=f.shop_id AND pay.id=f.journal_id AND pay.source_kind='SalesReturnRefund'
     JOIN ars_financial_movements mov ON mov.id=f.id AND mov.shop_id=f.shop_id AND mov.amount=-f.amount AND mov.account_id=f.account_id
     WHERE f.shop_id=r.shop_id AND f.return_id=r.id AND NOT EXISTS(SELECT 1 FROM ars_gl_journals rev WHERE rev.shop_id=f.shop_id AND rev.source_kind='Reversal' AND rev.source_id=f.journal_id)),0)) ORDER BY r.return_date,r.id) FROM ars_gl_sales_returns r JOIN ars_gl_journals j ON j.shop_id=r.shop_id AND j.id=r.journal_id AND j.source_kind='SalesReturn' AND j.source_id=r.id AND j.posting_date=r.return_date JOIN sales_transactions t ON t.shop_id=r.shop_id AND t.id=r.invoice_id AND t.customer_id=r.customer_id AND t.status='Completed' AND t.payment_method='Credit Account' WHERE r.shop_id=$1 AND NOT EXISTS(SELECT 1 FROM ars_gl_journals v WHERE v.shop_id=r.shop_id AND v.source_kind='Reversal' AND v.source_id IN (r.journal_id,r.original_journal_id))),'[]'::jsonb) AS returns,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',m.id,'shopId',p.shop_id,'customerId',p.customer_id,'invoiceId',p.invoice_id,'paymentId',p.id,'date',m.effective_date::text,'amount',-m.amount) ORDER BY m.effective_date,m.id) FROM ars_financial_movements m JOIN customer_credit_payments p ON p.shop_id=m.shop_id AND p.id=m.source_id WHERE m.shop_id=$1 AND m.movement_kind='Invoice Refund'),'[]'::jsonb) AS refunds,
  (SELECT count(*)::int FROM ars_gl_sales_returns r WHERE r.shop_id=$1 AND NOT EXISTS(SELECT 1 FROM sales_transactions t WHERE t.shop_id=r.shop_id AND t.id=r.invoice_id AND t.payment_method IN ('Cash','Bank Transfer'))) AS return_count`,[scope.shopId]);
  const row=result.rows[0];
  if(!row||row.returns.length!==row.return_count)throw Error('Return journal history incomplete.');
  return res.json({shopId:scope.shopId,returns:row.returns,refunds:row.refunds});
 }catch(error){console.error('Customer return history unavailable',error);return res.status(503).json({error:'Customer return history requires reconciliation.'});}
});
app.get('/api/historical-receivables',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical receivable access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listHistoricalReceivables(pool,scope.shopId));}catch{return res.status(503).json({error:'Historical bills unavailable.'});}
});
app.post('/api/historical-receivables',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical receivable access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{const result=await registerHistoricalReceivable(pool,scope.shopId,scope.recordedBy,req.body);return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Invalid historical bill details.','Historical request identifier already used.','Historical bill date cannot be in the future.','Customer not found in this branch.','Bill number already exists in sales.','Historical bill already registered.'].includes(message))return res.status(409).json({error:message});return res.status(503).json({error:'Historical bill could not be saved. Retry with the same request.'});}
});
app.post('/api/historical-receivables/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical review access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{const result=await reviewHistoricalReceivable(pool,scope.shopId,scope.recordedBy,req.params.id,req.body);return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Invalid historical review.','Historical bill not found.','Historical bill already reviewed.','Customer not found in this branch.','Bill number already exists in sales.'].includes(message))return res.status(409).json({error:message});return res.status(503).json({error:'Historical review could not be confirmed. Retry the same decision.'});}
});
app.post('/api/historical-receivables/:id/activate',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical activation access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{
  const result=await activateHistoricalReceivable(pool,scope.shopId,scope.recordedBy,req.params.id,req.body);
  try{const refreshed=await loadStateFromNormalized();if(!refreshed)throw Error('State reload failed');db=refreshed;}catch(error){databaseWriteHealthy=false;console.error('Historical activation committed but refresh failed; writes disabled',error);}
  return res.status(result.replayed?200:201).json(result);
 }catch(error){const message=error instanceof Error?error.message:'';if(['Opening activation requires explicit confirmation and evidence.','Only verified historical bills can be activated.','Historical bill already activated.','Accounting already active. Use an audited opening adjustment.','Customer not found in this branch.','Bill number already exists in sales.','Customer balance requires reconciliation before opening activation.','Opening amount exceeds supported balance.'].includes(message))return res.status(409).json({error:message});console.error('Historical activation failed',error);return res.status(503).json({error:'Activation could not be confirmed. Retry the same evidence.'});}
});
app.get('/api/historical-receivables/:id/payments',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical payment access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{return res.json(await listHistoricalPayments(pool,scope.shopId,req.params.id));}catch(error){console.error('Historical payment history failed',error);return res.status(503).json({error:'Historical payment history unavailable.'});}
});
app.post('/api/historical-receivables/:id/collect',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Historical payment access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 try{
  const result=await collectHistoricalReceivable(pool,scope.shopId,scope.recordedBy,req.params.id,req.body);
  try{const refreshed=await loadStateFromNormalized();if(!refreshed)throw Error('State reload failed');db=refreshed;}catch(error){databaseWriteHealthy=false;console.error('Historical payment committed but refresh failed; writes disabled',error);}
  return res.status(result.replayed?200:201).json(result);
 }catch(error){const message=error instanceof Error?error.message:'';if(['Invalid historical collection details.','Historical payment request already used.','Historical bill is not active.','Payment date is outside the permitted collection period.','Customer not found in this branch.','Payment exceeds historical outstanding balance.','Payment conflicts with issued historical cheques.','Payment conflicts with pending historical cheques.','Select an active matching receiving account.'].includes(message))return res.status(409).json({error:message});console.error('Historical collection failed',error);return res.status(503).json({error:'Payment could not be confirmed. Retry the same request.'});}
});
app.get('/api/outstanding-credit-policy',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Credit policy access denied.'});
 try{res.setHeader('Cache-Control','no-store');return res.json(await readOverdueCreditPolicy(pool,scope.shopId));}catch(error){console.error('Credit policy read failed',error);return res.status(503).json({error:'Credit policy unavailable.'});}
});
app.post('/api/outstanding-credit-policy',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Credit policy access denied.'});
 const {blockOverdue,evidence}=req.body||{};if(typeof blockOverdue!=='boolean'||typeof evidence!=='string'||!evidence.trim()||evidence.length>500)return res.status(400).json({error:'Valid policy and reason required.'});
 try{return res.json(await setOverdueCreditPolicy(pool,scope.shopId,scope.recordedBy,blockOverdue,evidence));}catch(error){console.error('Credit policy write failed',error);return res.status(503).json({error:'Policy change not confirmed. Refresh before retrying.'});}
});
app.get('/api/receivable-aging',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Receivable aging access denied.'});
 try{const data=await receivableAging(pool,scope.shopId,req.query.includeSettled==='1');res.setHeader('Cache-Control','no-store');return res.json(data);}
 catch(error){console.error('Receivable aging failed',error);return res.status(500).json({error:'Unable to load receivable aging.'});}
});
app.get('/api/receivable-activity',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Receivable history access denied.'});
 const {source,id}=req.query;
 if((source!=='Sale'&&source!=='Historical')||typeof id!=='string'||!id.trim())return res.status(400).json({error:'Select a valid invoice.'});
 try{
  const activity=await receivableActivity(pool,scope.shopId,source,id);
  if(!activity)return res.status(404).json({error:'Invoice unavailable. Refresh receivables.'});
  return res.json(activity);
 }catch{return res.status(500).json({error:'Could not read the invoice history.'});}
});
app.post('/api/receivable-aging/:invoiceId/due-date',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Invoice due date access denied.'});
 const {dueDate,evidence}=req.body||{};
 if(typeof dueDate!=='string'||typeof evidence!=='string'||!evidence.trim()||evidence.length>500)return res.status(400).json({error:'Valid due date and supporting evidence required.'});
 try{const result=await registerInvoiceDueDate(pool,{shopId:scope.shopId,invoiceId:req.params.invoiceId,dueDate,evidence,recordedBy:scope.recordedBy});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Valid due date and supporting evidence required.','Credit invoice not found in this shop.','Due date already registered. An audited amendment is required.','Only completed credit invoices can receive due dates.','Due date cannot precede the invoice date.','Customer not found in this shop.'].includes(message))return res.status(409).json({error:message});console.error('Invoice due date registration failed',error);return res.status(500).json({error:'Unable to confirm due date. Retry the same details.'});}
});
app.get('/api/inventory-valuation',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Inventory valuation access denied.'});
 try{const data=await inventoryValuation(pool,scope.shopId);res.setHeader('Cache-Control','no-store');return res.json(data);}
 catch(error){console.error('Inventory valuation failed',error);return res.status(500).json({error:'Unable to load inventory valuation.'});}
});
app.get('/api/inventory-valuation/:productId/history',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Inventory costing history access denied.'});
 const offset=Number(req.query.offset||0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return res.status(400).json({error:'Invalid history page.'});
 try{const data=await inventoryCostHistory(pool,scope.shopId,req.params.productId,offset);res.setHeader('Cache-Control','no-store');return res.json(data);}
 catch(error){console.error('Inventory costing history failed',error);return res.status(500).json({error:'Unable to load inventory costing history.'});}
});
app.get('/api/financial-profit-report',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Profit report access denied.'});
 const {fromDate,toDate}=req.query;
 if(typeof fromDate!=='string'||typeof toDate!=='string'||toDate>reportDay(new Date()))return res.status(400).json({error:'Select a valid historical period.'});
 try{const result=await financialProfitReport(pool,scope.shopId,fromDate,toDate);res.setHeader('Cache-Control','no-store');return res.json(result);}
 catch(error){if(error instanceof Error&&error.message==='Invalid profit report period.')return res.status(400).json({error:error.message});console.error('Profit report failed',error);return res.status(500).json({error:'Unable to load profit report.'});}
});
app.get('/api/financial-cash-flow',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Cash flow access denied.'});
 const {fromDate,toDate}=req.query;
 if(typeof fromDate!=='string'||typeof toDate!=='string'||toDate>reportDay(new Date()))return res.status(400).json({error:'Select a valid historical business period.'});
 try{const result=await financialCashFlow(pool,scope.shopId,fromDate,toDate);res.setHeader('Cache-Control','no-store');return res.json(result);}
 catch(error){if(error instanceof Error&&error.message==='Invalid cash flow period.')return res.status(400).json({error:error.message});console.error('Cash flow failed',error);return res.status(500).json({error:'Unable to load cash flow.'});}
});
app.get('/api/financial-accounts',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try{res.json(await listFinancialAccounts(pool,activeShopId));}
  catch(error){console.error('Financial account read failed',error);res.status(500).json({error:'Unable to load financial accounts.'});}
});
app.post('/api/financial-accounts',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const authUser=(req as AppRequest).authUser;
  const {name,kind}=req.body||{};
  if(typeof name!=='string'||!name.trim()||name.trim().length>120||!['Office Cash','Bank','Representative Cash','Settlement'].includes(kind))return res.status(400).json({error:'Enter a valid account name and type.'});
  const client=await pool.connect();
  const id='fund-'+randomUUID();
  try{
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await createFinancialAccount(client,{id,shopId:activeShopId,name,kind:kind as FinancialAccountKind,recordedBy:authUser?.name||'Manager'});
    await mapNewAccount(client,activeShopId,id,name,authUser!.email);
    await client.query("INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details) VALUES($1,$2,NOW(),$3,$4,'Financial Account Created',$5)",['act-'+randomUUID(),activeShopId,authUser?.name||'Manager',authUser?.role||'Store Manager',name.trim()+' ('+kind+')']);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    res.status(201).json({id,name:name.trim(),kind,active:true,balance:0});
  }catch(error){await client.query('ROLLBACK').catch(()=>{});console.error('Financial account creation failed',error);res.status(409).json({error:'Unable to create account. Check whether that account name already exists.'});}
  finally{client.release();}
});


app.post('/api/financial-accounts/:id/opening-balance',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const auth=(req as AppRequest).authUser;
  const {activeShopId}=getActiveShopContext(db,req);
  const requested=getRequestedShopId(req);
  if(!auth||!db.settings.shopProfiles?.some(s=>s.id===activeShopId)||
    (requested&&requested!==activeShopId)||
    (auth.scopedShopId&&auth.scopedShopId!==activeShopId)||
    (auth.fixedShopId&&auth.fixedShopId!==activeShopId)||
    (Array.isArray(auth.allowedShopIds)&&!auth.allowedShopIds.includes(activeShopId))){
    return res.status(403).json({error:'Financial account shop access denied.'});
  }
  const {amount,effectiveDate,note}=req.body||{};
  if(typeof amount!=='number'||!Number.isFinite(amount)||amount===0||
    Math.abs(amount)>999999999999.99||Math.abs(amount*100-Math.round(amount*100))>0.001||
    typeof effectiveDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)||
    (note!==undefined&&(typeof note!=='string'||note.length>500))){
    return res.status(400).json({error:'Enter a valid nonzero amount, effective date and optional note.'});
  }
  const date=new Date(effectiveDate+'T00:00:00Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==effectiveDate||effectiveDate>reportDay(new Date())){
    return res.status(400).json({error:'Opening balance date must be valid and not in the future.'});
  }
  const id='fund-movement-'+randomUUID();
  try{
    await registerFinancialOpeningBalance(pool,{id,shopId:activeShopId,accountId:String(req.params.id),amount,effectiveDate,recordedBy:auth.email,note});
    return res.status(201).json({id,accountId:req.params.id,amount,effectiveDate});
  }catch(error){
    if(error instanceof Error&&error.message==='Active financial account not found.')return res.status(404).json({error:error.message});
    if(error instanceof Error&&error.message==='Opening balance requires an account with no recorded movements.')return res.status(409).json({error:error.message});
    console.error('Opening balance registration failed',error);
    return res.status(500).json({error:'Unable to register opening balance. Check the account before retrying.'});
  }
});


app.post('/api/financial-transfers',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const auth=(req as AppRequest).authUser;
  const {activeShopId}=getActiveShopContext(db,req);
  const requested=getRequestedShopId(req);
  if(!auth||!db.settings.shopProfiles?.some(s=>s.id===activeShopId)||
    (requested&&requested!==activeShopId)||
    (auth.scopedShopId&&auth.scopedShopId!==activeShopId)||
    (auth.fixedShopId&&auth.fixedShopId!==activeShopId)||
    (Array.isArray(auth.allowedShopIds)&&!auth.allowedShopIds.includes(activeShopId))){
    return res.status(403).json({error:'Financial account shop access denied.'});
  }
  const {requestId,fromAccountId,toAccountId,amount,effectiveDate,note,handover}=req.body||{};
  if(typeof requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)||
    typeof fromAccountId!=='string'||!fromAccountId||fromAccountId.length>200||
    typeof toAccountId!=='string'||!toAccountId||toAccountId.length>200||fromAccountId===toAccountId||
    typeof amount!=='number'||!Number.isFinite(amount)||amount<=0||amount>999999999999.99||
    Math.abs(amount*100-Math.round(amount*100))>0.001||
    typeof effectiveDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)||
    (handover!==undefined&&typeof handover!=='boolean')||
    (handover&&(typeof note!=='string'||!note.trim()||note.trim().length>460))||
    (note!==undefined&&(typeof note!=='string'||note.length>500))){
    return res.status(400).json({error:'Enter two different accounts, a positive amount, a request ID and a valid transfer date.'});
  }
  try{
    const result=await recordFinancialTransfer(pool,{requestId,shopId:activeShopId,fromAccountId,toAccountId,amount,effectiveDate,recordedBy:auth.email,note,handover,currentBusinessDate:reportDay(new Date())});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Select two active financial accounts in this shop.','Settlement accounts are not supported for fund transfers.','Insufficient recorded funds in source account.','Transfer request identifier already used for different details.','Invalid financial transfer details.','Only previously committed transfers can be retried for earlier dates.','Handover requires a representative cash account and an office cash account.'].includes(message))return res.status(409).json({error:message});
    console.error('Financial transfer failed',error);
    return res.status(500).json({error:'Unable to confirm transfer. Reconcile or retry the same request identifier.'});
  }
});


const chequeShopAccess=(req:express.Request)=>{
  const auth=(req as AppRequest).authUser;
  const {activeShopId}=getActiveShopContext(db,req);
  const requested=getRequestedShopId(req);
  if(!auth||!db.settings.shopProfiles?.some(s=>s.id===activeShopId)||
    (requested&&requested!==activeShopId)||(auth.scopedShopId&&auth.scopedShopId!==activeShopId)||
    (auth.fixedShopId&&auth.fixedShopId!==activeShopId)||
    (Array.isArray(auth.allowedShopIds)&&!auth.allowedShopIds.includes(activeShopId)))return null;
  return {shopId:activeShopId,recordedBy:auth.email};
};
const validChequeRequestId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
app.get('/api/item-returns/:invoice',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Return access denied.'});
 res.setHeader('Cache-Control','no-store');
 try{
   const data=await pool.query(`SELECT t.invoice_number AS invoice, t.status,
      (t.date AT TIME ZONE 'Asia/Colombo')::date::text AS day,
      EXISTS(SELECT 1 FROM ars_gl_cutover g JOIN ars_gl_journals j USING(shop_id)
        WHERE g.shop_id=t.shop_id AND g.posting_enabled AND j.source_kind='Sale' AND j.source_id=t.id) AS posted,
      (SELECT jsonb_agg(jsonb_build_object('lineIndex',s.idx,'name',s.product_name,'variant',s.variant_name,
       'unit',coalesce(s.selling_unit_label,s.variant_unit),'factor',coalesce(s.base_units_per_sale_unit,1),'sold',s.quantity,
       'stockUnit',coalesce(t.wholesale_meta->'stockUnitLabels'->>s.product_id,
         (SELECT min(b.selling_unit_label) FROM sales_transaction_items b
          WHERE b.transaction_id=t.id AND b.product_id=s.product_id AND b.base_units_per_sale_unit=1
          HAVING count(DISTINCT b.selling_unit_label)=1)),
       'returned',coalesce(h.qty,0)) ORDER BY s.idx) FROM
       (SELECT i.*,row_number() OVER(ORDER BY i.id)-1 AS idx FROM sales_transaction_items i WHERE i.transaction_id=t.id) s
        LEFT JOIN LATERAL(SELECT sum(l.returned_base_quantity) AS qty FROM ars_gl_sales_return_lines l
         JOIN ars_gl_sales_returns r ON r.shop_id=l.shop_id AND r.id=l.return_id
         WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id AND l.invoice_line_index=s.idx) h ON true) AS lines,
      (SELECT jsonb_agg(jsonb_build_object('id',r.id,'day',r.return_date,'reason',r.reason,'total',r.net_revenue+r.tax,
       'reduction',r.receivable_reduction,'refund',r.customer_credit,'damaged',(SELECT sum(l.damaged_quantity)
        FROM ars_gl_sales_return_lines l WHERE l.shop_id=r.shop_id AND l.return_id=r.id)) ORDER BY r.recorded_at DESC)
        FROM ars_gl_sales_returns r WHERE r.shop_id=t.shop_id AND r.invoice_id=t.id) AS history
      FROM sales_transactions t WHERE t.shop_id=$1 AND t.id=$2`,[scope.shopId,req.params.invoice]);
   if(data.rowCount!==1)return res.status(404).json({error:'Invoice unavailable in this shop.'});
   return res.json(data.rows[0]);
 }catch{ return res.status(500).json({error:'Unable to verify return history.'}); }
});
app.post('/api/item-returns/:invoice/:action',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Return access denied.'});
 if(!databaseWriteHealthy||interruptedWriteRequiresReview)return res.status(503).json({error:'Database protection is active.'});
 const b=req.body||{},preview=req.params.action==='review';
 if(!validChequeRequestId(b.id)||(!preview&&req.params.action!=='record')||typeof b.reason!=='string'||!b.reason.trim()||
    b.reason.length>300||!Array.isArray(b.items)||b.items.some((r:any)=>!r||typeof r!=='object'))
    return res.status(400).json({error:'Select returned items and enter a reason.'});
 try{
   const result=await recordPartialSalesReturn(pool,{shopId:scope.shopId,actor:scope.recordedBy,invoiceId:req.params.invoice,
     date:reportDay(new Date()),id:b.id,items:b.items,reason:b.reason.trim(),evidence:'Goods inspection '+b.id,preview,
     review:b.review,confirmed:b.confirmed===true});
   if(!preview){
     try{
       const refreshed=await loadStateFromNormalized();
       if(!refreshed)throw Error('Reload failed');
       db=refreshed;
     }catch{
       databaseWriteHealthy=false;
       return res.json({...result,warning:'Return saved. Refresh failed. Check return history before continuing.'});
     }
   }
   return res.json(result);
 }catch(error){
   const rejected=error instanceof ReturnRejected;
   const message=rejected?error.message:'Unable to verify this return. Check return history before retrying.';
   return res.status(409).json({error:message,rejected});
 }
});
app.get('/api/shop-register',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Register access denied.'});
  res.setHeader('Cache-Control','no-store');
  try{
    const result=await pool.query('SELECT entry FROM ars_shop_records WHERE shop_id=$1 ORDER BY updated_at DESC,id',[scope.shopId]);
    return res.json(result.rows.map(row=>row.entry));
  }catch(error){console.error('Register read failed',error);return res.status(500).json({error:'Unable to load register.'});}
});
app.post('/api/shop-register',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Register access denied.'});
  if(!databaseWriteHealthy)return res.status(503).json({error:'Writes paused. Check database health.'});
  try{
    const entry=await saveRecord(pool,{...scope,role:(req as AppRequest).authUser?.role||''},req.body||{});
    if(entry.before!==undefined&&entry.before!==entry.after){
      try{
        const refreshed=await loadStateFromNormalized();
        if(!refreshed)throw Error('Reload failed');
        db=refreshed;
      }catch(error){
        databaseWriteHealthy=false;
        console.error('Stock committed but refresh failed',error);
        return res.json({entry,warning:'Stock saved. Writes paused until the database is refreshed. Do not enter it again.'});
      }
    }
    return res.json({entry});
  }catch(error){
    if(error instanceof RegisterError)return res.status(409).json({error:error.message});
    console.error('Register update failed',error);
    return res.status(500).json({error:'Save unconfirmed. Check the register before retrying.'});
  }
});
app.get('/api/supplier-cheques',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  res.setHeader('Cache-Control','no-store');
  try{return res.json(await listSupplierCheques(pool,scope.shopId));}
  catch(error){console.error('Supplier cheque register read failed',error);return res.status(500).json({error:'Unable to load supplier cheque register.'});}
});
app.get('/api/supplier-cheques/requests/:requestId',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const requestId=req.params.requestId;
  if(!validChequeRequestId(requestId))return res.status(400).json({error:'Invalid request identifier.'});
  res.setHeader('Cache-Control','no-store');
  try{
    const result=await pool.query(`SELECT e.id AS "eventId",e.cheque_id AS "chequeId",e.next_status AS "operation",e.effective_date::text AS "effectiveDate",e.note,c.status,c.payment_id AS "paymentId",c.supplier_id AS "supplierId",c.purchase_order_id AS "purchaseOrderId",c.historical_bill_id AS "historicalBillId",c.bank_account_id AS "bankAccountId",c.cheque_number AS "chequeNumber",c.amount::text AS amount,c.issued_date::text AS "issuedDate",c.due_date::text AS "dueDate"
      FROM ars_supplier_cheque_events e JOIN ars_supplier_cheques c ON c.shop_id=e.shop_id AND c.id=e.cheque_id
      WHERE e.shop_id=$1 AND e.recorded_by=$2 AND e.id=ANY($3::text[])`,[scope.shopId,scope.recordedBy,['supplier-cheque-'+requestId+'-issued','supplier-cheque-event-'+requestId]]);
    if(result.rowCount===0)return res.json({found:false});
    if(result.rowCount!==1)return res.status(409).json({error:'Request identifier matches multiple events. Manager review required.'});
    return res.json({found:true,...result.rows[0]});
  }catch(error){console.error('Supplier cheque request lookup failed',error);return res.status(500).json({error:'Unable to verify supplier cheque request.'});}
});
app.get('/api/supplier-cheques/:id/history',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const chequeId=String(req.params.id);
  if(!chequeId.trim()||chequeId.length>200)return res.status(400).json({error:'Invalid cheque identifier.'});
  res.setHeader('Cache-Control','no-store');
  try{
    const result=await pool.query(`SELECT c.id,c.status,c.payment_id AS "paymentId",
      COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'previousStatus',e.previous_status,'nextStatus',e.next_status,'effectiveDate',e.effective_date::text,'recordedBy',e.recorded_by,'recordedAt',e.recorded_at,'note',e.note) ORDER BY e.recorded_at,e.id) FILTER (WHERE e.id IS NOT NULL),'[]'::jsonb) AS events
      FROM ars_supplier_cheques c LEFT JOIN ars_supplier_cheque_events e ON e.shop_id=c.shop_id AND e.cheque_id=c.id
      WHERE c.shop_id=$1 AND c.id=$2 GROUP BY c.id,c.status,c.payment_id`,[scope.shopId,chequeId]);
    if(!result.rowCount)return res.status(404).json({error:'Supplier cheque not found in this shop.'});
    return res.json(result.rows[0]);
  }catch(error){console.error('Supplier cheque history read failed',error);return res.status(500).json({error:'Unable to load supplier cheque history.'});}
});
app.post('/api/supplier-cheques',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const {requestId,supplierId,purchaseOrderId,historicalBillId,bankAccountId,chequeNumber,amount,issuedDate,dueDate,note}=req.body||{};
  const validId=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=200;
  if(!validChequeRequestId(requestId)||!validId(supplierId)||!validId(bankAccountId)||
    (purchaseOrderId!==undefined&&!validId(purchaseOrderId))||(historicalBillId!==undefined&&(!validId(historicalBillId)||purchaseOrderId!==undefined))||
    typeof chequeNumber!=='string'||chequeNumber.length>80||typeof amount!=='number'||
    typeof issuedDate!=='string'||issuedDate>reportDay(new Date())||typeof dueDate!=='string'||
    (note!==undefined&&(typeof note!=='string'||note.length>500)))return res.status(400).json({error:'Enter valid supplier cheque details.'});
  try{
    const result=await registerSupplierCheque(pool,{...scope,id:'supplier-cheque-'+requestId,supplierId,purchaseOrderId,historicalBillId,bankAccountId,chequeNumber,amount,issuedDate,dueDate,note});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Select a purchase order or historical supplier bill.','Select an active historical supplier bill.','Cheque exceeds available historical supplier balance.','Invalid supplier cheque details.','Supplier cheque request identifier already used for different details.','Select a non-cancelled purchase order belonging to this supplier.','Supplier not found in this shop.','Select an active bank account in this shop.','Supplier cheque number already registered for this bank account.'].includes(message))return res.status(409).json({error:message});
    console.error('Supplier cheque registration failed',error);return res.status(500).json({error:'Unable to confirm supplier cheque registration. Retry the same request identifier.'});
  }
});
app.post('/api/supplier-cheques/:id/status',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const {requestId,nextStatus,effectiveDate,note}=req.body||{};
  const chequeId=String(req.params.id);
  if(!validChequeRequestId(requestId)||!chequeId.trim()||chequeId.length>200||
    !['Cancelled','Dishonoured'].includes(nextStatus)||typeof effectiveDate!=='string'||
    !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)||effectiveDate>reportDay(new Date())||
    typeof note!=='string'||!note.trim()||note.length>500)return res.status(400).json({error:'Enter a valid cancellation or dishonour date and reason. Clearance requires a separate payment workflow.'});
  try{
    const result=await transitionSupplierCheque(pool,{...scope,chequeId,eventId:'supplier-cheque-event-'+requestId,nextStatus,effectiveDate,note});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(message==='Supplier cheque not found in this shop.')return res.status(404).json({error:message});
    if(['Invalid supplier cheque transition details.','Supplier cheque event identifier already used for different details.','Only issued supplier cheques can be cancelled or dishonoured.','Supplier cheque event date precedes its history.'].includes(message))return res.status(409).json({error:message});
    console.error('Supplier cheque status update failed',error);return res.status(500).json({error:'Unable to confirm supplier cheque status. Retry the same request identifier.'});
  }
});
app.post('/api/supplier-cheques/:id/clear',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const {requestId,effectiveDate,evidence}=req.body||{};
  const chequeId=String(req.params.id);
  if(!validChequeRequestId(requestId)||!chequeId.trim()||chequeId.length>200||
    typeof effectiveDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)||
    !Number.isFinite(Date.parse(effectiveDate+'T00:00:00Z'))||new Date(effectiveDate+'T00:00:00Z').toISOString().slice(0,10)!==effectiveDate||
    effectiveDate>reportDay(new Date())||typeof evidence!=='string'||!evidence.trim()||evidence.trim().length>500)
    return res.status(400).json({error:'Enter a valid clearance date and bank evidence reference.'});
  try{
    const c=(await pool.query("SELECT c.*,COALESCE(NULLIF(s.company_name,''),s.name) AS supplier_name FROM ars_supplier_cheques c JOIN suppliers s ON s.shop_id=c.shop_id AND s.id=c.supplier_id WHERE c.shop_id=$1 AND c.id=$2",[scope.shopId,chequeId])).rows[0];
    if(!c)return res.status(404).json({error:'Supplier cheque not found in this shop.'});
    if(!c.purchase_order_id&&!c.historical_bill_id)return res.status(409).json({error:'A linked purchase order is required for supplier cheque clearance.'});
    const payment:SupplierPayment={id:'spay-cheque-'+chequeId,shopId:scope.shopId,supplierId:c.supplier_id,supplierName:c.supplier_name,purchaseOrderId:c.purchase_order_id,amount:Number(c.amount),paymentMethod:'Cheque',date:effectiveDate,note:'Supplier cheque '+c.cheque_number,createdBy:scope.recordedBy};
    await insertSupplierPayment(payment,c.bank_account_id,{chequeId,eventId:'supplier-cheque-event-'+requestId,evidence:evidence.trim()},(client,event)=>enqueueBusinessOwnerEvent(client,event,(db.settings.shopProfiles||[]).find(shop=>shop.id===scope.shopId)?.name||'ARS Distributors'));
    try{const fresh=await loadStateFromNormalized();if(!fresh)throw Error('Unable to reload cleared supplier payment.');db=fresh;}
    catch(error){databaseWriteHealthy=false;console.error('Supplier cheque clearance committed but reload failed; writes disabled.',error);}
    return res.json({id:chequeId,status:'Cleared',paymentId:payment.id});
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Historical supplier bill is not active.','Payment exceeds historical outstanding balance.','Historical supplier settlement after accounting cutover requires a verified opening journal.','Invalid supplier cheque clearance details.','Supplier cheque clearance details do not match the issued cheque.','Supplier cheque already cleared; review original payment.','Only issued supplier cheques can be cleared.','Enable verified accounting before supplier cheque clearance.','Supplier payment request identifier already used for different details.','Supplier not found in this shop.','Purchase order does not belong to this supplier and shop.','Supplier payment exceeds the remaining purchase order balance.','Select an active supplier payment account matching the payment method.','Insufficient recorded funds for supplier payment.','Verified linked supplier order required.','Payment exceeds verified received-order payable.','Supplier cheque clearance state changed.'].includes(message))return res.status(409).json({error:message});
    console.error('Supplier cheque clearance failed',error);return res.status(500).json({error:'Unable to confirm supplier cheque clearance. Review the register or retry the same request.'});
  }
});
/** Read-only lookup. A missing event is never proof that a write was cancelled. */
app.get('/api/customer-cheques/:id/history',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  res.setHeader('Cache-Control','no-store');
  try{
    const data=await customerChequeHistory(pool,scope.shopId,String(req.params.id),scope.recordedBy);
    if(!data)return res.status(404).json({error:'Cheque not found in this shop.'});
    return res.json(data);
  }catch{return res.status(503).json({error:'Unable to verify cheque history. Keep the original request.'});}
});

app.get('/api/customer-cheques',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  try{res.setHeader('Cache-Control','no-store');return res.json(await listCustomerCheques(pool,scope.shopId));}
  catch(error){console.error('Cheque register read failed',error);return res.status(500).json({error:'Unable to load cheque register.'});}
});
app.post('/api/customer-cheques',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const {requestId,customerId,invoiceId,historicalBillId,chequeNumber,issuingBank,drawerName,amount,receivedDate,dueDate,note}=req.body||{};
  if(!validChequeRequestId(requestId)||typeof customerId!=='string'||!customerId.trim()||customerId.length>200||
    (invoiceId!==undefined&&(typeof invoiceId!=='string'||!invoiceId.trim()||invoiceId.length>200))||
    (historicalBillId!==undefined&&(typeof historicalBillId!=='string'||!historicalBillId.trim()||historicalBillId.length>100||invoiceId!==undefined))||
    typeof chequeNumber!=='string'||typeof issuingBank!=='string'||typeof drawerName!=='string'||typeof amount!=='number'||
    typeof receivedDate!=='string'||receivedDate>reportDay(new Date())||typeof dueDate!=='string'||
    (note!==undefined&&typeof note!=='string'))return res.status(400).json({error:'Enter valid cheque details.'});
  try{
    const result=await registerCustomerCheque(pool,{...scope,id:'cheque-'+requestId,customerId,invoiceId,historicalBillId,chequeNumber,issuingBank,drawerName,amount,receivedDate,dueDate,note});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Cheque date cannot precede receipt.','Select an invoice for this customer cheque.','Historical unallocated collections require reconciliation before cheque registration.','Collection date precedes a posted sales return.','Invoice receivable requires reconciliation.','Select an active historical customer bill.','Cheque exceeds available historical bill balance.','Invalid cheque details.','Cheque request identifier already used for different details.','Select a valid customer credit invoice.','Cheque exceeds invoice outstanding balance.','Cheque exceeds customer outstanding balance or customer is unavailable.','Pending cheques plus this cheque exceed customer outstanding balance.','Pending cheques plus this cheque exceed invoice outstanding balance.','Cheque already registered for this customer.'].includes(message))return res.status(409).json({error:message});
    console.error('Cheque registration failed',error);return res.status(500).json({error:'Unable to confirm cheque registration. Retry the same request identifier.'});
  }
});
app.post('/api/customer-cheques/:id/status',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const {requestId,nextStatus,effectiveDate,depositAccountId,note}=req.body||{};
  if(!validChequeRequestId(requestId)||!['Deposited','Bounced','Cancelled','Returned'].includes(nextStatus)||
    typeof effectiveDate!=='string'||effectiveDate>reportDay(new Date())||
    (depositAccountId!==undefined&&(typeof depositAccountId!=='string'||depositAccountId.length>200))||
    (note!==undefined&&typeof note!=='string'))return res.status(400).json({error:'Enter valid cheque transition details. Use the separate bank clearance action to confirm payment.'});
  try{
    const result=await transitionCustomerCheque(pool,{...scope,chequeId:String(req.params.id),eventId:'cheque-event-'+requestId,nextStatus,effectiveDate,depositAccountId,note});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Invalid cheque transition details.','Cheque not found in this shop.','Cheque event identifier already used for different details.','Invalid cheque status transition.','Cheque event date precedes its history.','Post-dated cheque cannot be deposited before its due date.','Select an active bank account in this shop.'].includes(message))return res.status(409).json({error:message});
    console.error('Cheque transition failed',error);return res.status(500).json({error:'Unable to confirm cheque status. Retry the same request identifier.'});
  }
});


app.post('/api/customer-cheques/:id/clear',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Cheque shop access denied.'});
  const {requestId,effectiveDate}=req.body||{};
  if(!validChequeRequestId(requestId)||typeof effectiveDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)||
    !Number.isFinite(Date.parse(effectiveDate+'T00:00:00Z'))||new Date(effectiveDate+'T00:00:00Z').toISOString().slice(0,10)!==effectiveDate||effectiveDate>reportDay(new Date())){
    return res.status(400).json({error:'Enter a valid clearance date and request identifier.'});
  }
  try{
    const result=await pool.query("SELECT c.*,u.name AS customer_name FROM ars_customer_cheques c JOIN customers u ON u.id=c.customer_id AND u.shop_id=c.shop_id WHERE c.shop_id=$1 AND c.id=$2",[scope.shopId,String(req.params.id)]);
    const cheque=result.rows[0];
    if(!cheque)return res.status(404).json({error:'Cheque not found in this shop.'});
    if(!['Deposited','Cleared'].includes(cheque.status)||!cheque.deposit_account_id)return res.status(409).json({error:'Only deposited cheques can be cleared.'});
    const payment:CustomerCreditPayment={
      id:'cpay-cheque-'+cheque.id,shopId:scope.shopId,customerId:cheque.customer_id,customerName:cheque.customer_name,
      invoiceId:cheque.invoice_id||undefined,amount:Number(cheque.amount),date:effectiveDate,paymentMethod:'Cheque',
      note:'Cheque '+cheque.cheque_number+' / '+cheque.issuing_bank,createdBy:scope.recordedBy
    };
    payment.receiptSnapshot=await addCustomerCreditPayment(payment,true,cheque.deposit_account_id,{chequeId:cheque.id,eventId:'cheque-event-'+requestId,recordedBy:scope.recordedBy},undefined,(client,event)=>enqueueBusinessOwnerEvent(client,event,(db.settings.shopProfiles||[]).find(shop=>shop.id===scope.shopId)?.name||'ARS Distributors'));
    try{
      const fresh=await loadStateFromNormalized();
      if(!fresh)throw Error('Unable to reload cleared cheque payment.');
      db=fresh;
    }catch(error){
      databaseWriteHealthy=false;
      console.error('Cheque clearance committed but reload failed; writes disabled.',error);
    }
    return res.json({id:cheque.id,status:'Cleared',payment});
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Historical customer bill is not active.','Payment exceeds historical outstanding balance.','Select a historical bill or invoice for this customer payment.','Cheque clearance details do not match the registered cheque.','Cheque already cleared. Review the original payment.','Only deposited cheques can be cleared.','Clearance date precedes cheque history.','Payment request ID already used for different details.','Payment request ID already used for a different financial destination.','Select an outstanding credit invoice belonging to this customer.','Customer not found in this shop.','Customer has no outstanding credit balance.','Payment exceeds the customer outstanding credit balance.','Historical unallocated payments require reconciliation before invoice-specific collection.','Payment exceeds the invoice outstanding balance.','Select an invoice for this customer payment.','Select an active financial account matching the payment method.','Payment conflicts with pending customer cheques. Resolve the cheques or collect only the uncovered balance.','Cheque clearance state changed.'].includes(message))return res.status(409).json({error:message});
    console.error('Cheque clearance failed',error);
    return res.status(500).json({error:'Unable to confirm cheque clearance. Review the register or retry the same request.'});
  }
});


app.get('/api/financial-reconciliations',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Financial shop access denied.'});
  try{res.setHeader('Cache-Control','no-store');return res.json(await listFinancialReconciliations(pool,scope.shopId));}
  catch(error){console.error('Financial reconciliation read failed',error);return res.status(500).json({error:'Unable to load reconciliation history.'});}
});
app.post('/api/financial-reconciliations',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Financial shop access denied.'});
  const {requestId,accountId,effectiveDate,observedAmount,reference,note}=req.body||{};
  if(!validChequeRequestId(requestId)||typeof accountId!=='string'||!accountId.trim()||accountId.length>200||
    typeof effectiveDate!=='string'||typeof observedAmount!=='number'||typeof reference!=='string'||
    (note!==undefined&&typeof note!=='string'))return res.status(400).json({error:'Enter valid reconciliation details.'});
  try{
    const result=await recordFinancialReconciliation(pool,{...scope,id:'reconcile-'+requestId,accountId,effectiveDate,observedAmount,reference,note,currentBusinessDate:reportDay(new Date())});
    return res.status(result.replayed?200:201).json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(['Invalid reconciliation details.','Reconciliation request identifier already used for different details.','New reconciliations must use the current business date.','Select an active cash or bank account in this shop.','Counted cash cannot be negative.','Explain the discrepancy before saving.'].includes(message))return res.status(409).json({error:message});
    console.error('Financial reconciliation failed',error);return res.status(500).json({error:'Unable to confirm reconciliation. Retry the same request identifier.'});
  }
});


app.get('/api/financial-accounts/:id/statement',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Financial shop access denied.'});
  const {fromDate,toDate,offset='0',limit='100'}=req.query;
  if(typeof fromDate!=='string'||typeof toDate!=='string'||typeof offset!=='string'||typeof limit!=='string'||!/^\d+$/.test(offset)||!/^\d+$/.test(limit))return res.status(400).json({error:'Invalid financial statement filters.'});
  try{
    const result=await listFinancialMovements(pool,{shopId:scope.shopId,accountId:String(req.params.id),fromDate,toDate,offset:Number(offset),limit:Number(limit)});
    res.setHeader('Cache-Control','no-store');return res.json(result);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(message==='Invalid financial statement filters.')return res.status(400).json({error:message});
    if(message==='Financial account not found in this shop.')return res.status(404).json({error:message});
    console.error('Financial statement read failed',error);return res.status(500).json({error:'Unable to load account statement.'});
  }
});

// ── Quotation Routes ─────────────────────────────────────────────────────────
app.get('/api/quotations', requireRole(['Super Admin','Store Manager','Cashier']), (_req, res) => {
  const { activeShopId } = getActiveShopContext(db, _req);
  res.json(db.quotations.filter((q) => q.shopId === activeShopId));
});

const refreshCommittedQuoteState=async(res:express.Response)=>{
  try {
    const fresh=await loadStateFromNormalized();
    if(!fresh)throw new Error('Cannot refresh quotations after a committed write.');
    db=fresh;
    return true;
  }catch(error){
    databaseWriteHealthy=false;
    console.error('Quotation committed but reload failed; writes disabled.',error);
    res.status(503).json({error:'Quotation change committed but reload failed. Reconcile before retrying.'});
    return false;
  }
};

app.post('/api/quotations',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const auth=(req as AppRequest).authUser;
  const customerId=String(req.body?.customerId||'').trim();
  const customer=db.customers.find(row=>row.id===customerId&&row.shopId===activeShopId);
  if(!customer)return res.status(400).json({error:'Select a registered wholesale customer shop.'});
  const items=req.body?.items;
  const discountAmount=Number(req.body?.discountAmount??0);
  const dateRaw=String(req.body?.validUntil||'');
  const notes=String(req.body?.notes||'');
  if(!Array.isArray(items)||!items.length||items.length>100||
     !Number.isFinite(discountAmount)||discountAmount<0||discountAmount>1_000_000_000||
     notes.length>2000||(dateRaw&&(!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)||!Number.isFinite(Date.parse(dateRaw))||
       new Date(dateRaw).toISOString().slice(0,10)!==dateRaw)))
    return res.status(400).json({error:'Invalid quotation items, discount, date, or notes.'});
  let lineSubtotal=0;
  const normalizedItems:Quotation['items']=[];
  for(const raw of items){
    const product=db.products.find(row=>row.id===raw?.productId&&row.shopId===activeShopId);
    const quantity=Number(raw?.quantity);
    const unitPrice=Number(raw?.sellingPrice);
    const discount=Number(raw?.discount??0);
    const discountFixed=Number(raw?.discountAmount??0);
    if(!product||product.status==='Inactive'||product.variants?.length||!Number.isSafeInteger(quantity)||quantity<1||quantity>1_000_000_000||
       !validStoredMoney(unitPrice)||unitPrice>1_000_000_000||
       !Number.isFinite(discount)||discount<0||discount>100||roundMoney(discount)!==discount||
       !validStoredMoney(discountFixed)) {
      return res.status(400).json({error:'Invalid product or quantity, unit price, and discount.'});
    }
    const unit=product.sharedStockUnits?.units.find(u=>u.id===raw.sellingUnitId);
    if(raw.priceTier!==undefined&&(!['wholesale','dealer'].includes(raw.priceTier)||!['Super Admin','Store Manager'].includes(auth?.role||'')))return res.status(403).json({error:'Manager authorization and a configured price tier are required.'});
    if((raw.sellingUnitLabel!==undefined&&raw.sellingUnitLabel!==unit?.label)||
       (raw.baseUnitsPerSaleUnit!==undefined&&raw.baseUnitsPerSaleUnit!==unit?.baseUnits))
      return res.status(409).json({error:'Packaging changed. Add the product again.'});
    if (product.sharedStockUnits || raw.sellingUnitId) {
      try{if (!unit || product.variants?.length || sellingTierRate(unit,raw.priceTier)!==unitPrice)throw Error('Choose a current selling unit and price.');}catch(error){return res.status(400).json({error:(error as Error).message});}
      try {baseQuantity(quantity,unit.baseUnits);} catch {return res.status(400).json({error:'Invalid packaging quantity.'});}
    } else {
      try{
        if(catalogRate(product,raw.priceTier??'retail')!==unitPrice)throw Error('Quotation price changed. Issue a new quotation.');
      }catch(error){return res.status(400).json({error:(error as Error).message});}
    }
    if(lineDiscount(product.saleRules,quantity*(unit?.baseUnits??1),discount)!==discount)
      return res.status(409).json({error:'Bulk discount changed. Review the quotation again.'});
    const pricing=invoiceLinePricing(unitPrice,quantity,discount,discountFixed);
    if(!validStoredMoney(pricing.gross)||pricing.rupeeDiscount!==discountFixed)return res.status(400).json({error:'Line amount or discount exceeds the permitted quotation amount.'});
    lineSubtotal=sumMoney([lineSubtotal,pricing.lineTotal]);
    normalizedItems.push({productId:product.id,productName:product.name,
      quantity,sellingPrice:unitPrice,discount,discountAmount:pricing.rupeeDiscount,lineMathVersion:1,sellingUnitId:unit?.id,sellingUnitLabel:unit?.label,baseUnitsPerSaleUnit:unit?.baseUnits,...(raw.priceTier!==undefined?{priceTier:raw.priceTier}:{})});
  }
  if(!Number.isFinite(lineSubtotal)||lineSubtotal>9_000_000_000)
    return res.status(400).json({error:'Quotation total exceeds allowed range.'});
  const profile=db.settings.shopProfiles?.find(shop=>shop.id===activeShopId);
  const appliedDiscount=appliedInvoiceDiscount(lineSubtotal,discountAmount);
  const {subtotal,tax,total}=invoiceTotals(lineSubtotal,profile?.taxRate??db.settings.taxRate,appliedDiscount);
  const issue=quotationIssue(normalizedItems,subtotal,discountAmount,total,
    id=>db.products.find(p=>p.id===id&&p.shopId===activeShopId)?.saleRules);
  if(issue||!validStoredMoney(tax))return res.status(400).json({error:issue||'Invalid quotation totals.'});
  if(Object.entries({subtotal,tax,total}).some(([key,value])=>req.body[key]!==undefined&&req.body[key]!==value))
    return res.status(409).json({error:'Quotation totals changed. Review the prices and tax before saving.'});
  const quotation:Quotation={
    id:'quo-'+randomUUID(),shopId:activeShopId,quoteNumber:'',
    date:new Date().toISOString(),validUntil:dateRaw||undefined,
    customerId:customer.id,customerName:customer.name,customerPhone:customer.phone||undefined,
    items:normalizedItems,subtotal,tax,discountAmount:appliedDiscount,total,status:'Draft',
    notes:notes||undefined,createdBy:auth?.name||'System'
  };
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    quotation.quoteNumber=await allocateTradeDocumentNumber(client,'QTN',quotation.date);
    await client.query(
      `INSERT INTO quotations(id,shop_id,quote_number,date,valid_until,customer_id,customer_name,customer_phone,
       items,subtotal,tax,discount_amount,total,status,notes,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,'Draft',$14,$15)`,
      [quotation.id,activeShopId,quotation.quoteNumber,quotation.date,quotation.validUntil||null,
       quotation.customerId,quotation.customerName,quotation.customerPhone||null,
       JSON.stringify(quotation.items),quotation.subtotal,quotation.tax,quotation.discountAmount,
       quotation.total,quotation.notes||null,quotation.createdBy]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');return res.status(409).json({error:'Could not save quotation.'});}finally{client.release();}
  if(!(await refreshCommittedQuoteState(res)))return;
  res.status(201).json(quotation);
});

app.put('/api/quotations/:id/status',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const status=String(req.body?.status||'');
  // Conversion always uses the separate atomic sale endpoint.
  const allowed:Record<string,string[]>={Draft:['Sent'],Sent:['Accepted','Expired'],Accepted:['Expired']};
  const client=await pool.connect();
  let changed:Quotation|undefined;
  try{
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    const row=await client.query('SELECT status,customer_id FROM quotations WHERE id=$1 AND shop_id=$2 FOR UPDATE',[req.params.id,activeShopId]);
    if(!row.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Quotation not found.'});}
    if(!(allowed[row.rows[0].status]||[]).includes(status)){
      await client.query('ROLLBACK');
      return res.status(409).json({error:'Invalid quotation state change.'});
    }
    await client.query('UPDATE quotations SET status=$1 WHERE id=$2 AND shop_id=$3',[status,req.params.id,activeShopId]);
    if(status==='Sent'&&testServiceBuild&&customerEmailHeldStaging()&&row.rows[0].customer_id)await holdCustomerQuotationEmail(client,{shopId:activeShopId,customerId:row.rows[0].customer_id,quotationId:req.params.id});
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    return res.status(409).json({error:'Quotation status change failed.'});
  }finally{client.release();}
  if(!(await refreshCommittedQuoteState(res)))return;
  changed=db.quotations.find(q=>q.id===req.params.id&&q.shopId===activeShopId);
  res.json(changed);
});

app.post('/api/quotations/:id/convert',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId,activeShopName}=getActiveShopContext(db,req);
  const auth=(req as AppRequest).authUser;
  const q=db.quotations.find(item=>item.id===req.params.id&&item.shopId===activeShopId);
  if(!q)return res.status(404).json({error:'Quotation not found.'});
  if(q.status!=='Accepted'||q.convertedToTxId)return res.status(409).json({error:'Accept the quotation before invoicing, and do not invoice it twice.'});
  const customer=db.customers.find(row=>row.id===q.customerId&&row.shopId===activeShopId);
  if(!customer)return res.status(409).json({error:'Quotation customer is no longer available.'});
  const salesRep=db.employees.find(employee =>
    employee.id===String(req.body?.salesRepId||'') && employee.shopId===activeShopId);
  if(!salesRep||!salesRep.name?.trim())
    return res.status(400).json({error:'Select a registered Sales Representative before invoicing.'});
  const scope=chequeShopAccess(req);
  if(!scope||scope.shopId!==activeShopId||!auth||!['Super Admin','Store Manager'].includes(auth.role))return res.status(403).json({error:'Manager authorization required for quotation payment.'});
  const paymentMethod=req.body?.paymentMethod;
  if(!['Cash','Bank Transfer','Credit Account'].includes(paymentMethod))
    return res.status(400).json({error:'Select a quotation payment method.'});
  const request={actor:scope.recordedBy,fingerprint:createHash('sha256').update(JSON.stringify([q.id,req.body])).digest('hex')};
  let financialPayment:{destinationAccountId:string;recordedBy:string;effectiveDate:string}|undefined;
  let creditTerms:{dueDate:string;evidence:string;recordedBy:string}|undefined;
  const day=reportDay(new Date());
  if(paymentMethod==='Credit Account'){
    const terms=req.body?.creditTerms;
    if(req.body?.destinationAccountId!==undefined||!terms||typeof terms.dueDate!=='string'||typeof terms.evidence!=='string'||!terms.evidence.trim()||terms.evidence.trim().length>500||!/^\d{4}-\d{2}-\d{2}$/.test(terms.dueDate)||!Number.isFinite(Date.parse(terms.dueDate))||new Date(terms.dueDate).toISOString().slice(0,10)!==terms.dueDate||terms.dueDate<day)return res.status(400).json({error:'Enter valid agreed credit terms without a receiving account.'});
    creditTerms={dueDate:terms.dueDate,evidence:terms.evidence.trim(),recordedBy:request.actor};
  }else{
    const destinationAccountId=req.body?.destinationAccountId;
    if(req.body?.paymentConfirmed!==true||req.body?.creditTerms!==undefined||typeof destinationAccountId!=='string'||!destinationAccountId.trim()||destinationAccountId.length>200||!Number.isFinite(q.total)||q.total<=0)return res.status(400).json({error:'Confirm full payment and select an active receiving account.'});
    financialPayment={destinationAccountId,recordedBy:scope.recordedBy,effectiveDate:day};
  }
  const items:SalesTransaction['items']=[];
  for(const line of q.items){
    const product=db.products.find(p=>p.id===line.productId&&p.shopId===activeShopId);
    if(!product||product.status==='Inactive'||product.variants?.length){
      return res.status(409).json({error:'Product missing, inactive or variant-managed. Use standard checkout for this product.'});
    }
    if(!Number.isSafeInteger(line.quantity)||line.quantity<1||
       !Number.isFinite(line.sellingPrice)||line.sellingPrice<0)
      return res.status(409).json({error:'Quotation contains invalid line quantities or prices.'});
    const unit=product.sharedStockUnits?.units.find(u=>u.id===line.sellingUnitId);
    if(line.priceTier!==undefined&&(!['wholesale','dealer'].includes(line.priceTier)||!['Super Admin','Store Manager'].includes(auth?.role||'')))return res.status(403).json({error:'A manager must convert a quotation with negotiated price tiers.'});
    if (product.sharedStockUnits || line.sellingUnitId) {
      try{if(!unit||unit.baseUnits!==line.baseUnitsPerSaleUnit||unit.label!==line.sellingUnitLabel||sellingTierRate(unit,line.priceTier)!==line.sellingPrice)throw Error('Quotation packaging or price changed. Issue a new quotation.');}
      catch(error){return res.status(409).json({error:(error as Error).message});}
    } else if(line.priceTier!==undefined){
      try{
        if(catalogRate(product,line.priceTier)!==line.sellingPrice)throw Error('Quotation price changed. Issue a new quotation.');
      }catch(error){return res.status(409).json({error:(error as Error).message});}
    }
    items.push({...line,quotationPriceTier:line.priceTier,variantSku:product.sku,variantUnit:unit?.label,costPrice:moneyTimesQuantity(product.costPrice||0,unit?.baseUnits ?? 1)});
  }
  const tx:SalesTransaction={
    id:'tx-quote-'+createHash('sha256').update(JSON.stringify([activeShopId,q.id])).digest('hex'),shopId:activeShopId,
    invoiceNumber:'',
    date:new Date().toISOString(),customerId:customer.id,customerName:customer.name,
    customerPhone:customer.phone||undefined,customerAddress:customer.address||undefined,
    cashierName:auth?.name||'System',salesRepId:salesRep.id,salesRepName:salesRep.name,items,subtotal:q.subtotal,tax:q.tax,
    discountAmount:q.discountAmount,total:q.total,
    wholesaleMeta:q.items.every(line=>line.lineMathVersion===1)?{lineMathVersion:1}:undefined,
    paymentMethod:paymentMethod as SalesTransaction['paymentMethod'],
    cashReceived:paymentMethod==='Cash'?q.total:undefined,
    changeDue:paymentMethod==='Cash'?0:undefined,
    paymentStatus:paymentMethod==='Credit Account'?'CREDIT SALE':'PAID',
    status:'Completed'
  };
  try{
    await checkoutTransaction(tx,auth.role,activeShopName,q.id,financialPayment,request,creditTerms,undefined,undefined,undefined,undefined,saleNotifications((client,invoice)=>enqueueInvoiceOwnerEmail(client,invoice,activeShopName)));
  }catch(error){
    return res.status(409).json({error:(error as Error).message||'Quotation conversion failed.'});
  }
  if(!(await refreshCommittedQuoteState(res)))return;
  const recorded=db.transactions.find(item=>item.id===tx.id&&item.shopId===activeShopId);
  const updated=db.quotations.find(item=>item.id===q.id&&item.shopId===activeShopId);
  res.json({transaction:recorded||tx,quotation:updated});
});

app.delete('/api/quotations/:id',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  let result;
  try{
    result=await pool.query(
      "DELETE FROM quotations WHERE id=$1 AND shop_id=$2 AND status IN ('Draft','Expired') AND converted_to_tx_id IS NULL",
      [req.params.id,activeShopId]);
  }catch(error){return res.status(409).json({error:'Quotation deletion failed.'});}
  if(!result.rowCount)return res.status(409).json({error:'Only an unconverted draft or expired quotation can be removed.'});
  if(!(await refreshCommittedQuoteState(res)))return;
  res.json({success:true});
});

// ── Cash Shift Routes ────────────────────────────────────────────────────────
app.get('/api/shifts', requireRole(['Super Admin','Store Manager','Cashier']), (_req, res) => {
  const { activeShopId } = getActiveShopContext(db, _req);
  res.json(db.cashShifts.filter((s) => s.shopId === activeShopId));
});

app.get('/api/shifts/current', requireRole(['Super Admin','Store Manager','Cashier']), (_req, res) => {
  const { activeShopId } = getActiveShopContext(db, _req);
  const open = db.cashShifts.find((s) => s.shopId === activeShopId && s.status === 'Open');
  res.json(open || null);
});

app.get('/api/shifts/current/cash',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  res.set('Cache-Control','no-store');
  try{
    const {rows}=await pool.query("SELECT id,opened_at,opening_float FROM cash_shifts WHERE shop_id=$1 AND status='Open'",[activeShopId]);
    if(rows.length!==1)return res.status(409).json({error:'Check the current shift.'});
    const shift=rows[0];
    return res.json({id:shift.id,...await shiftCash(pool,activeShopId,shift.opened_at,Number(shift.opening_float))});
  }catch{return res.status(503).json({error:'Cannot verify the current cash count.'});}
});

// Cash shift changes use short transactional SQL writes and serializable shop locks.
// The shift is tied to the cashier who actually signs in, never a user-entered rep.
app.post('/api/shifts/open', requireRole(['Super Admin','Store Manager','Cashier']), async(req,res)=>{
  if(!databaseWriteHealthy) return res.status(503).json({error:'Database writes are disabled.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const authUser=(req as AppRequest).authUser;
  const openingFloat=Number(req.body?.openingFloat);
  if(!Number.isFinite(openingFloat)||openingFloat<0||openingFloat>1_000_000_000||
     Math.abs(openingFloat*100-Math.round(openingFloat*100))>0.00001)
    return res.status(400).json({error:'Opening cash must be a valid nonnegative amount.'});
  const client=await pool.connect();
  let shift:CashShift|undefined;
  try {
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await client.query("SELECT pg_advisory_xact_lock(hashtext('ars-cash-shifts'),hashtext($1))",[activeShopId]);
    const current=await client.query("SELECT id FROM cash_shifts WHERE shop_id=$1 AND status='Open' LIMIT 1",[activeShopId]);
    if(current.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({error:'A cash shift is already open.'});
    }
    shift={id:'shift-'+randomUUID(),shopId:activeShopId,cashierName:authUser?.name||'Cashier',
      openedAt:new Date().toISOString(),openingFloat,status:'Open'};
    await client.query(
      `INSERT INTO cash_shifts(id,shop_id,cashier_name,opened_at,opening_float,status)
       VALUES($1,$2,$3,$4,$5,'Open')`,
       [shift.id,activeShopId,shift.cashierName,shift.openedAt,openingFloat]);
    await client.query(
      `INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details)
       VALUES($1,$2,NOW(),$3,$4,'Shift Opened',$5)`,
      ['act-'+randomUUID(),activeShopId,shift.cashierName,authUser?.role||'Cashier',
       `Shift started with float Rs.${openingFloat.toFixed(2)}.`]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    return res.status(409).json({error:'Unable to open shift safely.'});
  } finally {client.release();}
  try {
    const fresh=await loadStateFromNormalized();
    if(!fresh)throw Error('Refresh failed');
    db=fresh;
    res.status(201).json(shift);
  } catch(error) {
    databaseWriteHealthy=false;
    res.status(503).json({error:'Shift opened but reload failed. Reconcile before retrying.'});
  }
});

app.post('/api/shifts/:id/close',requireRole(['Super Admin','Store Manager','Cashier']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database writes are disabled.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const authUser=(req as AppRequest).authUser;
  const closingCash=Number(req.body?.closingCash);
  const notes=String(req.body?.notes||'');
  if(!Number.isFinite(closingCash)||closingCash<0||closingCash>1_000_000_000||
     Math.abs(closingCash*100-Math.round(closingCash*100))>0.00001||notes.length>2000)
    return res.status(400).json({error:'Invalid closing cash or notes.'});
  const client=await pool.connect();
  let result:CashShift|undefined;
  try {
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await client.query('SELECT pg_advisory_xact_lock(hashtext(\'ars-cash-shifts\'),hashtext($1))',[activeShopId]);
    const rows=await client.query("SELECT * FROM cash_shifts WHERE id=$1 AND shop_id=$2 FOR UPDATE",[req.params.id,activeShopId]);
    if(!rows.rowCount) {await client.query('ROLLBACK');return res.status(404).json({error:'Shift not found in this branch.'});}
    const shift=rows.rows[0];
    if(shift.status!=='Open') {await client.query('ROLLBACK');return res.status(409).json({error:'Shift is already closed.'});}
    const {expected:expectedCash}=await shiftCash(client,activeShopId,shift.opened_at,Number(shift.opening_float));
    if(req.body.expectedCash!==undefined&&req.body.expectedCash!==expectedCash){
      await client.query('ROLLBACK');
      return res.status(409).json({error:'Office cash changed during counting. Refresh and check the count again.'});
    }
    const cashDifference=Math.round((closingCash-expectedCash)*100)/100;
    const closedAt=new Date().toISOString();
    await client.query(
      `UPDATE cash_shifts SET closed_at=$1,closing_cash=$2,expected_cash=$3,
       cash_difference=$4,status='Closed',notes=$5 WHERE id=$6 AND shop_id=$7 AND status='Open'`,
      [closedAt,closingCash,expectedCash,cashDifference,notes,req.params.id,activeShopId]);
    await client.query(
      `INSERT INTO activity_logs(id,shop_id,date,user_name,role,action,details)
       VALUES($1,$2,NOW(),$3,$4,'Shift Closed',$5)`,
      ['act-'+randomUUID(),activeShopId,authUser?.name||'Cashier',authUser?.role||'Cashier',
       `Shift closed. Expected Rs.${expectedCash.toFixed(2)}, actual Rs.${closingCash.toFixed(2)}, difference Rs.${cashDifference.toFixed(2)}.`]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    result={id:shift.id,shopId:activeShopId,cashierName:shift.cashier_name,openedAt:shift.opened_at,
      closedAt,openingFloat:Number(shift.opening_float),closingCash,expectedCash,cashDifference,status:'Closed',notes};
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    return res.status(409).json({error:'Unable to close shift safely.'});
  } finally {client.release();}
  try{
    const fresh=await loadStateFromNormalized();
    if(!fresh)throw Error('Refresh failed');
    db=fresh;
    res.json(result);
  }catch(error){
    databaseWriteHealthy=false;
    res.status(503).json({error:'Shift close committed but reload failed. Reconcile before retrying.'});
  }
});

// ── Reports Route ────────────────────────────────────────────────────────────
app.get('/api/reports/sales', requireRole(['Super Admin','Store Manager']), (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const { from, to } = req.query;
  const first = from ? String(from) : '1970-01-01';
  const last = to ? String(to) : reportDay(new Date());
  const fromDate = new Date(first + 'T00:00:00+05:30');
  const toDate = to ? new Date(last + 'T23:59:59.999+05:30') : new Date();
  if (!Number.isFinite(+fromDate) || !Number.isFinite(+toDate)) return res.status(400).json({error:'Invalid report dates'});
  const filtered = db.transactions.filter(t => t.shopId === activeShopId && new Date(t.date) >= fromDate && new Date(t.date) <= toDate);
  const productCostMap = new Map(db.products.filter(p => p.shopId === activeShopId).map(p => [p.id, p.costPrice]));
  const rows = filtered.map((t) => {
    const profit = saleProfit(t, productCostMap);
    return { invoiceNumber: t.invoiceNumber, date: reportDay(t.date), customer: t.customerName, salesRepresentative: t.salesRepName || 'Not recorded', items: t.items.length, subtotal: t.subtotal, tax: t.tax, discount: t.discountAmount, total: t.total, profit: Math.round(profit * 100) / 100, paymentMethod: arrangementLabel(t), status: t.status || 'Completed' };
  });
  const totals = { revenue: rows.filter((r) => r.status !== 'Refunded').reduce((sum, r) => sum + r.total, 0), profit: rows.reduce((sum, r) => sum + r.profit, 0), transactions: rows.length, refunds: rows.filter((r) => r.status === 'Refunded').length };
  res.json({ rows, totals, from: fromDate, to: toDate });
});

// ARS import shipment register. Each shipment references an existing, shop-scoped
// purchase order. Receiving uses the existing atomic PO receiver, not a second
// stock posting path. Repeat receipt is rejected at the PO row lock.
const lkrAmount = (raw: unknown) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000_000 &&
    Math.abs(n * 100 - Math.round(n * 100)) <= 0.00001 ? n : null;
};

// Goods receipts are append-only, idempotent and stock updates are transactional.
// The existing full-order receipt is forbidden after a partial receipt.
app.get('/api/ars/purchases/:id/receipts',requireRole(['Super Admin','Store Manager','Inventory Staff']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try {
    const order=await pool.query('SELECT id,status FROM purchase_orders WHERE id=$1 AND shop_id=$2',[req.params.id,activeShopId]);
    if(!order.rowCount)return res.status(404).json({error:'Purchase order not found.'});
    const lines=await pool.query(
      `SELECT i.id AS "purchaseOrderItemId",i.product_id AS "productId",i.product_name AS "productName",
         i.quantity AS ordered,i.selling_unit_label AS "sellingUnitLabel",i.base_units_per_purchase_unit AS "baseUnitsPerPurchaseUnit",COALESCE(SUM(ri.quantity),0)::integer AS received
       FROM purchase_order_items i LEFT JOIN ars_receipt_batch_items ri ON ri.purchase_order_item_id=i.id
       WHERE i.purchase_order_id=$1 GROUP BY i.id ORDER BY i.id`,[req.params.id]);
    const batches=await pool.query(
      `SELECT id,request_key,received_by,note,created_at FROM ars_receipt_batches
       WHERE shop_id=$1 AND purchase_order_id=$2 ORDER BY created_at DESC`,[activeShopId,req.params.id]);
    res.json({status:order.rows[0].status,items:lines.rows.map((line:any)=>({
      ...line,ordered:Number(line.ordered),received:Number(line.received),
      remaining:Number(line.ordered)-Number(line.received)
    })),batches:batches.rows});
  }catch(error){res.status(503).json({error:'Unable to load goods receipts.'});}
});
// Read-only GRN evidence: one committed batch, never cumulative quantities.
app.get('/api/ars/purchases/:id/receipts/:batchId/document',requireRole(['Super Admin','Store Manager','Inventory Staff']),async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 const scope=chequeShopAccess(req);if(!scope)return res.status(403).json({error:'Receiving document access denied.'});
 try{
 const result=await pool.query(`SELECT b.id,b.received_by,b.note,b.created_at,p.po_number,p.supplier_name,
 COALESCE(jsonb_agg(jsonb_build_object('productName',i.product_name,'unit',i.selling_unit_label,'quantity',r.quantity,'baseUnitsPerUnit',i.base_units_per_purchase_unit) ORDER BY i.id) FILTER(WHERE i.id IS NOT NULL),'[]'::jsonb) AS items,
 COUNT(r.purchase_order_item_id)::integer AS recorded_count
 FROM ars_receipt_batches b JOIN purchase_orders p ON p.id=b.purchase_order_id AND p.shop_id=b.shop_id
 LEFT JOIN ars_receipt_batch_items r ON r.batch_id=b.id
 LEFT JOIN purchase_order_items i ON i.id=r.purchase_order_item_id AND i.purchase_order_id=p.id
 WHERE b.shop_id=$1 AND p.id=$2 AND b.id=$3
 GROUP BY b.id,p.id`,[scope.shopId,req.params.id,req.params.batchId]);
 const batch=result.rows[0];if(!batch)return res.status(404).json({error:'Receiving batch not found.'});
 if(!batch.items.length||batch.items.length!==batch.recorded_count)return res.status(409).json({error:'Receiving batch requires reconciliation.'});
 const profile=db.settings.shopProfiles?.find(p=>p.id===scope.shopId);
 return res.json({...batch,shopId:scope.shopId,company:{name:profile?.name||'',logoUrl:profile?.logoUrl||'',address:profile?.address||'',phone:profile?.phone||''}});
 }catch(e){console.error('GRN document read failed',e);return res.status(503).json({error:'Unable to load receiving document.'});}
});
app.post('/api/ars/purchases/:id/receipts',requireRole(['Super Admin','Store Manager','Inventory Staff']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database writes are disabled until recovery.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const requestKey=String(req.body?.requestKey||'').trim();
  const note=String(req.body?.note||'');
  const rawItems=req.body?.items;
  if(!Array.isArray(rawItems))return res.status(400).json({error:'Receipt items must be an array.'});
  const items=rawItems.map((item:any)=>({purchaseOrderItemId:Number(item?.purchaseOrderItemId),quantity:Number(item?.quantity)}));
  try {
    const result=await receivePartialOrder(pool,{
      shopId:activeShopId,poId:req.params.id,requestKey,
      user:(req as AppRequest).authUser?.name||'Inventory Staff',note,items
    });
    if(!result.repeated) {
      try {
        const refreshed=await loadStateFromNormalized();
        if(!refreshed)throw new Error('Cannot reload committed goods receipt.');
        db=refreshed;
      } catch(error) {
        databaseWriteHealthy=false;
        console.error('Goods receipt committed but refresh failed; writes disabled.',error);
        return res.status(503).json({error:'Goods receipt committed, but cache refresh failed. Do not retry with a new key; reconcile first.',batchId:result.batchId});
      }
    }
    res.status(result.repeated?200:201).json(result);
  }catch(error){res.status(409).json({error:(error as Error).message});}
});

const importRate = createImportRateLookup();
app.get('/api/ars/import-rate/:currency', requireRole(['Super Admin','Store Manager']), async (req, res) => {
  const {currency} = req.params;
  res.set('Cache-Control','no-store');
  if (currency!=='CNY' && currency!=='USD') return res.status(400).json({error:'Unsupported currency'});
  try {res.json(await importRate(currency));}
  catch {res.status(502).json({error:'Reference rate unavailable. Enter a rate manually.'});}
});

app.get('/api/ars/import-shipments', requireRole(['Super Admin','Store Manager','Inventory Staff']), async (req, res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  try {
    const rows = await pool.query(
      `SELECT s.*, p.po_number, p.supplier_name, p.status AS purchase_status
       FROM ars_import_shipments s
       JOIN purchase_orders p ON p.id=s.purchase_order_id AND p.shop_id=s.shop_id
       WHERE s.shop_id=$1 ORDER BY s.created_at DESC LIMIT 250`, [activeShopId]);
    res.json(rows.rows.map((row) => ({
      ...row,
      status: row.purchase_status === 'Received' ? 'Received' : row.purchase_status === 'Partially Received' ? 'Partially Received' : row.purchase_status === 'Cancelled' ? 'Cancelled' : 'In Transit',
    })));
  } catch { res.status(503).json({error: 'Could not load import shipments.'}); }
});
app.post('/api/ars/import-shipments', requireRole(['Super Admin','Store Manager']), async (req,res) => {
  const { activeShopId } = getActiveShopContext(db, req);
  const poId=String(req.body?.purchaseOrderId||'').trim();
  const reference=String(req.body?.shipmentReference||'').trim();
  const currency=String(req.body?.currency||'CNY').toUpperCase();
  const container=String(req.body?.containerNumber||'').trim();
  const notes=String(req.body?.notes||'').trim();
  const eta=String(req.body?.etaDate||'').trim();
  const fx=Number(req.body?.exchangeRateLkr);
  const charges=[req.body?.freightLkr??0,req.body?.customsLkr??0,req.body?.clearanceLkr??0].map(lkrAmount);
  if (!poId || !reference || reference.length>90 || container.length>80 || notes.length>2000 ||
      !['CNY','USD','LKR'].includes(currency) || !Number.isFinite(fx) || fx<=0 || fx>100000 ||
      charges.some(n=>n===null) || (eta && !/^\d{4}-\d{2}-\d{2}$/.test(eta))) {
    return res.status(400).json({error:'Valid purchase order, shipment reference, currency, exchange rate and expenses are required.'});
  }
  let client:PoolClient|undefined;
  try {
    client=await pool.connect();
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    const po=await client.query('SELECT status FROM purchase_orders WHERE id=$1 AND shop_id=$2 FOR UPDATE',[poId,activeShopId]);
    if (!po.rowCount || !['Pending','Ordered'].includes(po.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({error:'Select an open purchase order belonging to this branch.'});
    }
    const id='shipment-'+randomUUID();
    const auth=(req as AppRequest).authUser!;
    await client.query(`INSERT INTO ars_import_shipments
      (id,shop_id,purchase_order_id,shipment_reference,container_number,eta_date,invoice_currency,exchange_rate_lkr,freight_lkr,customs_lkr,clearance_lkr,notes,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [id,activeShopId,poId,reference,container,eta||null,currency,fx,charges[0],charges[1],charges[2],notes,auth.email]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    res.status(201).json({id,shipmentReference:reference,status:'In Transit'});
  } catch(e:any) {
    if(client)await client.query('ROLLBACK').catch(()=>{});
    res.status(e?.code==='23505'?409:503).json({error:e?.code==='23505'?'Shipment reference or purchase order already registered.':'Could not register import shipment.'});
  } finally { client?.release(); }
});
// Legacy all-at-once receipt has been intentionally disabled. Staff must
// submit a traceable GRN with explicit per-line quantities instead.
app.get('/api/ars/import-shipments/:id/landed-cost',requireRole(['Super Admin','Store Manager']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Shipment cost access denied.'});
 try{const result=await previewLandedCost(pool,scope.shopId,req.params.id);res.setHeader('Cache-Control','no-store');return res.json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(message==='Shipment not found in this shop.')return res.status(404).json({error:message});if(['Review invalid or missing purchase unit cost or conversion.','Purchase order total does not reconcile to line costs.'].includes(message))return res.status(409).json({error:message});console.error('Landed cost preview failed',error);return res.status(500).json({error:'Unable to calculate landed cost.'});}
});
app.post('/api/ars/import-shipments/:id/landed-cost',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Shipment cost approval access denied.'});
 const {requestId,evidence,expectedSnapshot}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof evidence!=='string'||!evidence.trim()||evidence.length>500||!expectedSnapshot||typeof expectedSnapshot!=='object'||Array.isArray(expectedSnapshot))return res.status(400).json({error:'Review the shipment and provide an approval reference.'});
 try{const result=await approveLandedCost(pool,{id:requestId,shopId:scope.shopId,shipmentId:req.params.id,evidence,approvedBy:scope.recordedBy,expectedSnapshot});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(['Shipment not found in this shop.','Review invalid or missing purchase unit cost or conversion.','Purchase order total does not reconcile to line costs.','Approval reference and reviewed cost snapshot are required.','Approval request identifier already used.','Only shipments with open, unreceived purchase orders can be approved.','Existing receipts require a separate historical costing review.','Shipment costs changed. Refresh and review again.','Shipment already has an approved landed cost.'].includes(message))return res.status(409).json({error:message});console.error('Landed cost approval failed',error);return res.status(500).json({error:'Unable to confirm approval. Retry the same request.'});}
});
app.post('/api/ars/import-shipments/:id/receive', requireRole(['Super Admin','Store Manager','Inventory Staff']), (_req,res)=>{
  res.status(409).json({error:'Use Warehouse Receiving to post verified item quantities. The legacy full-shipment receipt is disabled.'});
});

// Recording a profit allocation is not a payout or confirmation of money sent.
// Only the Super Admin may record an allocation supported by approved statements.
// Immutable partner agreements: each applies from its accounting month onward.
app.get('/api/ars/ownership-agreements',requireRole(['Super Admin']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try{
    const rows=await pool.query(
      'SELECT id,effective_period,approval_reference,approved_by,approved_at,shares FROM ars_partner_ownership_agreements WHERE shop_id=$1 ORDER BY effective_period DESC LIMIT 100',
      [activeShopId]);
    res.json(rows.rows);
  }catch{res.status(503).json({error:'Could not load ownership agreements.'});}
});
app.post('/api/ars/ownership-agreements',requireRole(['Super Admin']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  try{
    const result=await recordArsOwnershipAgreement(pool,{
      shopId:activeShopId,
      effectivePeriod:String(req.body?.effectivePeriod||''),
      approvalReference:String(req.body?.approvalReference||''),
      approvedBy:(req as AppRequest).authUser?.email||'System',
      shares:req.body?.shares,
    });
    res.status(201).json(result);
  }catch(error){res.status(409).json({error:(error as Error).message});}
});

app.get('/api/ars/partner-profits',requireRole(['Super Admin']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try {
    const data=await pool.query(
      `SELECT a.id,a.period_key,a.approved_profit_lkr,a.approval_reference,
       a.note,a.approved_by,a.allocated_at,
       COALESCE(jsonb_agg(jsonb_build_object('partnerId',p.id,'name',p.name,
         'ownershipPercent',s.ownership_basis_points / 100.0,'allocatedLkr',s.allocated_lkr)
          ORDER BY p.id) FILTER(WHERE s.partner_id IS NOT NULL),'[]'::jsonb) AS shares
       FROM ars_partner_profit_allocations a
       LEFT JOIN ars_partner_profit_shares s ON s.allocation_id=a.id
       LEFT JOIN ars_business_partners p ON p.id=s.partner_id AND p.shop_id=a.shop_id
       WHERE a.shop_id=$1
       GROUP BY a.id ORDER BY a.period_key DESC LIMIT 120`,[activeShopId]);
    res.json(data.rows);
  }catch(error){res.status(503).json({error:'Could not load confidential partner profit records.'});}
});
app.post('/api/ars/partner-profits',requireRole(['Super Admin']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  try {
    const result=await recordArsProfitAllocation(pool,{
      shopId:activeShopId,
      periodKey:String(req.body?.periodKey||''),
      approvedProfitLkr:Number(req.body?.approvedProfitLkr),
      approvalReference:String(req.body?.approvalReference||''),
      approvedBy:(req as AppRequest).authUser?.email||'System',
      note:String(req.body?.note||''),
    });
    res.status(201).json(result);
  }catch(error){res.status(409).json({error:(error as Error).message});}
});

// Partner records and immutable capital contributions/drawings. Financial
// statements and profit distributions must NOT be inferred from these entries.
app.get('/api/ars/partners',requireRole(['Super Admin']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try {
    const [partners,entries]=await Promise.all([
      pool.query('SELECT * FROM ars_business_partners WHERE shop_id=$1 ORDER BY is_active DESC,created_at,id',[activeShopId]),
      pool.query(`SELECT e.*,m.account_id AS financial_account_id,a.name AS financial_account_name,m.id AS movement_id,j.id AS journal_id,
      CASE WHEN m.id IS NULL AND j.id IS NULL THEN 'Historical'
      WHEN m.id='partner-capital:'||e.id AND j.id='partner-capital:'||e.id
      AND m.amount=CASE WHEN e.entry_type='Contribution' THEN e.amount_lkr ELSE -e.amount_lkr END
      AND m.effective_date=e.entry_date AND j.posting_date=e.entry_date AND m.recorded_by=e.created_by AND j.recorded_by=e.created_by
      AND (SELECT COUNT(*) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id)=2
      AND (SELECT COALESCE(SUM(l.debit),0)=e.amount_lkr AND COALESCE(SUM(l.credit),0)=e.amount_lkr FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id)
      AND (SELECT COUNT(*) FROM ars_financial_movements x WHERE x.shop_id=e.shop_id AND x.source_id=e.id AND x.movement_kind='Partner Capital')=1
      THEN 'Posted' ELSE 'Review required' END AS posting_status
      FROM ars_partner_capital_entries e
      LEFT JOIN LATERAL (SELECT x.* FROM ars_financial_movements x WHERE x.shop_id=e.shop_id AND x.source_id=e.id AND x.movement_kind='Partner Capital' ORDER BY x.id LIMIT 1) m ON TRUE
      LEFT JOIN ars_financial_accounts a ON a.shop_id=e.shop_id AND a.id=m.account_id
      LEFT JOIN ars_gl_journals j ON j.shop_id=e.shop_id AND j.source_kind='PartnerCapital' AND j.source_id=e.id
      WHERE e.shop_id=$1 ORDER BY e.entry_date DESC,e.created_at DESC,e.id DESC LIMIT 500`,[activeShopId])
    ]);
    res.json({partners:partners.rows,entries:entries.rows});
  }catch{res.status(503).json({error:'Could not load confidential partner ledger.'});}
});
app.post('/api/ars/partners',requireRole(['Super Admin']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  const name=String(req.body?.name||'').trim();
  const pctRaw=req.body?.ownershipPercent;
  const pct=pctRaw===null || pctRaw===undefined || pctRaw==='' ? null : Number(pctRaw);
  if(name.length<2||name.length>120 || (pct!==null && (!Number.isFinite(pct)||pct<0||pct>100||Math.abs(pct*100-Math.round(pct*100))>0.00001))) {
    return res.status(400).json({error:'Provide partner name and optional valid ownership percentage.'});
  }
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[activeShopId+':ars-partners']);
    const partners=await client.query('SELECT ownership_percent FROM ars_business_partners WHERE shop_id=$1 FOR UPDATE',[activeShopId]);
    const allocated=partners.rows.reduce((sum,row)=>sum+Number(row.ownership_percent||0),0);
    if(pct!==null && allocated+pct>100.000001){await client.query('ROLLBACK');return res.status(409).json({error:'Total partner ownership cannot exceed 100%.'});}
    const id='partner-'+randomUUID();
    await client.query('INSERT INTO ars_business_partners (id,shop_id,name,ownership_percent,created_by) VALUES ($1,$2,$3,$4,$5)',
      [id,activeShopId,name,pct,(req as AppRequest).authUser!.email]);
    await mapNewAccount(client,activeShopId,id,name,(req as AppRequest).authUser!.email,true);
    await client.query(`INSERT INTO ars_partner_ownership_audit
      (id,shop_id,partner_id,old_percent,new_percent,change_type,reference,changed_by)
      VALUES($1,$2,$3,NULL,$4,'Registered',$5,$6)`,
      ['ownership-audit-'+randomUUID(),activeShopId,id,pct,'New partner registration',(req as AppRequest).authUser!.email]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    res.status(201).json({id,name,ownership_percent:pct});
  }catch{await client.query('ROLLBACK').catch(()=>{});res.status(503).json({error:'Could not register partner.'});}
  finally{client.release();}
});
app.put('/api/ars/partners/:id/ownership',requireRole(['Super Admin']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const reference=String(req.body?.reference||'').trim();
  if(reference.length<3||reference.length>160)
    return res.status(400).json({error:'Ownership changes require an approval or reason reference (3–160 characters).'});
  const hasExpected=Object.prototype.hasOwnProperty.call(req.body||{},'expectedOwnershipPercent');
  const expected=req.body?.expectedOwnershipPercent;
  if(hasExpected&&expected!==null&&(typeof expected!=='number'||!Number.isFinite(expected)||expected<0||expected>100||Math.abs(expected*100-Math.round(expected*100))>0.00001))return res.status(400).json({error:'Invalid original ownership percentage.'});
  const pctRaw=req.body?.ownershipPercent;
  const pct=pctRaw===null||pctRaw===''?null:Number(pctRaw);
  if(pct!==null && (!Number.isFinite(pct)||pct<0||pct>100||Math.abs(pct*100-Math.round(pct*100))>0.00001)) {
    return res.status(400).json({error:'Ownership must be blank or 0–100% with two decimals.'});
  }
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[activeShopId+':ars-partners']);
    const partners=await client.query('SELECT id,ownership_percent,is_active FROM ars_business_partners WHERE shop_id=$1 FOR UPDATE',[activeShopId]);
    const existing=partners.rows.find(p=>p.id===req.params.id);
    if(!existing){await client.query('ROLLBACK');return res.status(404).json({error:'Partner not found.'});}
    if(hasExpected&&(existing.ownership_percent===null?null:Number(existing.ownership_percent))!==expected){await client.query('ROLLBACK');return res.status(409).json({error:'Recorded ownership changed. Refresh and review before updating.'});}
    if(!existing.is_active){await client.query('ROLLBACK');return res.status(409).json({error:'Reactivate this partner before changing ownership.'});}
    const others=partners.rows.filter(p=>p.id!==req.params.id && p.is_active).reduce((sum,p)=>sum+Number(p.ownership_percent||0),0);
    if(pct!==null && others+pct>100.000001){await client.query('ROLLBACK');return res.status(409).json({error:'Total partner ownership cannot exceed 100%.'});}
    await client.query('UPDATE ars_business_partners SET ownership_percent=$1 WHERE id=$2 AND shop_id=$3',[pct,req.params.id,activeShopId]);
    await client.query(`INSERT INTO ars_partner_ownership_audit
      (id,shop_id,partner_id,old_percent,new_percent,change_type,reference,changed_by)
      VALUES($1,$2,$3,$4,$5,'Updated',$6,$7)`,
      ['ownership-audit-'+randomUUID(),activeShopId,req.params.id,existing.ownership_percent,pct,
        reference,(req as AppRequest).authUser!.email]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    res.json({id:req.params.id,ownership_percent:pct});
  }catch{await client.query('ROLLBACK').catch(()=>{});res.status(503).json({error:'Ownership update failed.'});}
  finally{client.release();}
});
// Historical allocations and capital entries always retain the original partner ID.
// A deactivated partner is never deleted and cannot receive new distributions.
app.post('/api/ars/partners/:id/status',requireRole(['Super Admin']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery is required.'});
  const {activeShopId}=getActiveShopContext(db,req);
  const isActive=req.body?.isActive;
  const reference=String(req.body?.reference||'').trim();
  if(typeof isActive!=='boolean'||reference.length<3||reference.length>160)
    return res.status(400).json({error:'Provide partner status and a change reference (3–160 characters).'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await acquireTransactionFence(client);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[activeShopId+':ars-partners']);
    const partner=await client.query(
      'SELECT id,is_active,ownership_percent FROM ars_business_partners WHERE id=$1 AND shop_id=$2 FOR UPDATE',
      [req.params.id,activeShopId]);
    if(!partner.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Partner not found.'});}
    const old=partner.rows[0];
    if(old.is_active===isActive){await client.query('ROLLBACK');return res.status(409).json({error:'Partner already has this status.'});}
    if(!isActive && old.ownership_percent!==null && Number(old.ownership_percent)!==0){
      await client.query('ROLLBACK');
      return res.status(409).json({error:'Set this partner ownership to 0% or unassigned before deactivating. Rebalance active shares first.'});
    }
    await client.query('UPDATE ars_business_partners SET is_active=$1 WHERE id=$2 AND shop_id=$3',
      [isActive,req.params.id,activeShopId]);
    await client.query(`INSERT INTO ars_partner_ownership_audit
      (id,shop_id,partner_id,old_percent,new_percent,change_type,reference,changed_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      ['ownership-audit-'+randomUUID(),activeShopId,req.params.id,old.ownership_percent,
        old.ownership_percent,isActive?'Reactivated':'Deactivated',reference,(req as AppRequest).authUser!.email]);
    await assertWriterBeforeCommit();
    await client.query('COMMIT');
    res.json({id:req.params.id,is_active:isActive});
  }catch{await client.query('ROLLBACK').catch(()=>{});res.status(503).json({error:'Partner status update failed.'});}
  finally{client.release();}
});

app.get('/api/ars/partner-ownership-audit',requireRole(['Super Admin']),async(req,res)=>{
  const {activeShopId}=getActiveShopContext(db,req);
  try{
    const result=await pool.query(`SELECT a.id,a.partner_id,p.name AS partner_name,a.old_percent,a.new_percent,
      a.change_type,a.reference,a.changed_by,a.changed_at
      FROM ars_partner_ownership_audit a JOIN ars_business_partners p ON p.id=a.partner_id
      WHERE a.shop_id=$1 ORDER BY a.changed_at DESC LIMIT 200`,[activeShopId]);
    res.json(result.rows);
  }catch{res.status(503).json({error:'Could not load ownership audit history.'});}
});

const payrollErrors=new Set(['Payroll calculation base salary must match the proposal.','Payroll proposal identifier already used with different calculation.','Payroll calculation integrity verification failed.','Explicit payroll policy and component lists required.','Unique component identifier and supporting evidence required.','Invalid earnings component.','Positive earnings required.','Invalid deduction component.','Positive deduction required.','Invalid contribution party or rate.','Contribution basis exceeds gross earnings.','Payroll deductions exceed gross earnings.','Payroll amount outside supported range.','Invalid payroll snapshot data.','Valid payroll proposal and evidence required.','Positive base salary required.','Use a non-negative decimal amount with at most two decimal places.','Payroll proposal identifier already used with different details.','Employee not found in this shop.','Base salary changed. Refresh and review payroll.','Employee payroll already accrued for this month.','An unresolved or approved payroll proposal already exists for this month.','Valid payroll decision and evidence required.','Payroll proposal not found in this shop.','Payroll proposal already reviewed.','Employee or base salary changed. Reject and prepare a new proposal.','Valid payroll month required.']);
const payrollPolicyErrors=new Set(['Valid payroll policy and documentary evidence required.','Documented eligibility rules required.','Payroll policy identifier already used with different details.','A pending or approved policy already exists for this effective month.','Valid payroll policy review required.','Payroll policy not found in this shop.','Payroll policy already reviewed.','Independent payroll policy reviewer required.','Approved policy already exists for this effective month.','Existing approved detailed payroll requires policy reconciliation before retrospective approval.','Valid payroll month required.','No approved payroll policy for this month.','Conflicting approved payroll policies require reconciliation.']);
app.get('/api/ars/payroll/policies',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await listPayrollPolicies(pool,scope.shopId));}
 catch(error){console.error('Payroll policy listing failed',error);return res.status(503).json({error:'Unable to load payroll policies.'});}
});
app.get('/api/ars/payroll/policies/effective',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;
 if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{return res.json({policy:await effectivePayrollPolicy(pool,scope.shopId,period),statutoryVerified:false,postingEnabled:false});}
 catch(error){const message=error instanceof Error?error.message:'';if(payrollPolicyErrors.has(message))return res.status(409).json({error:message});console.error('Effective payroll policy read failed',error);return res.status(503).json({error:'Unable to confirm effective payroll policy.'});}
});
app.post('/api/ars/payroll/policies',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const {requestId,effectiveMonth,employeeEpfBp,employerEpfBp,employerEtfBp,eligibilityRules,authorityReference,evidence}=req.body||{};
 if(!validChequeRequestId(requestId))return res.status(400).json({error:'Valid payroll policy request identifier required.'});
 try{const result=await proposePayrollPolicy(pool,scope.shopId,scope.recordedBy,{id:requestId,effectiveMonth,employeeEpfBp,employerEpfBp,employerEtfBp,eligibilityRules,authorityReference,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(payrollPolicyErrors.has(message))return res.status(409).json({error:message});console.error('Payroll policy preparation failed',error);return res.status(503).json({error:'Unable to confirm policy preparation. Retry identical request.'});}
});
app.post('/api/ars/payroll/policies/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const id=req.params.id,{decision,evidence}=req.body||{};
 if(!validChequeRequestId(id)||!['Approved','Rejected'].includes(decision)||typeof evidence!=='string')return res.status(400).json({error:'Valid payroll policy review required.'});
 try{const result=await reviewPayrollPolicy(pool,scope.shopId,scope.recordedBy,{id,decision,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(payrollPolicyErrors.has(message))return res.status(409).json({error:message});console.error('Payroll policy review failed',error);return res.status(503).json({error:'Unable to confirm policy review. Retry identical decision.'});}
});
app.get('/api/ars/payroll/proposals',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;
 if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{return res.json(await listPayrollProposals(pool,scope.shopId,period));}
 catch(error){console.error('Payroll listing failed',error);return res.status(503).json({error:'Unable to load payroll proposals.'});}
});
app.get('/api/ars/payroll/statutory-settlements/reconciliation',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;
 if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{return res.json(await reconcileStatutoryContributions(pool,scope.shopId,period));}
 catch(error){console.error('Statutory reconciliation failed',error);return res.status(503).json({error:'Unable to confirm statutory reconciliation.'});}
});
app.get('/api/ars/payroll/statutory-settlements/banks',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{const day=reportDay(new Date());return res.json({day,accounts:await listStatutoryBankAvailability(pool,scope.shopId,day),postingEnabled:false});}
 catch(error){console.error('Statutory bank availability failed',error);return res.status(503).json({error:'Unable to confirm bank availability.'});}
});
app.get('/api/ars/payroll/statutory-settlements/balances',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;
 if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{return res.json(await listMonthlyStatutoryLiabilities(pool,scope.shopId,period));}
 catch(error){console.error('Statutory liability register failed',error);return res.status(503).json({error:'Unable to confirm statutory liabilities.'});}
});
app.get('/api/ars/payroll/statutory-settlements',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;
 if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{return res.json(await listStatutorySettlementHistory(pool,scope.shopId,period));}
 catch(error){console.error('Statutory settlement history failed',error);return res.status(503).json({error:'Unable to confirm statutory settlement history.'});}
});
app.get('/api/ars/payroll/posting-options',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await payrollOptions(pool,scope.shopId));}
 catch{return res.status(503).json({error:'Unable to verify payroll accounts.'});}
});
const payrollHandler=(op:PayrollOperation):import('express').RequestHandler=>async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope){res.status(403).json({error:'Accounting access denied.'});return;}
 if(!databaseWriteHealthy){res.status(503).json({error:'Database recovery required.'});return;}
 try{
  const result=await postPayrollAction(pool,scope.shopId,scope.recordedBy,op,String(req.params.id||''),req.body||{});
  res.status(result.replayed?200:201).json(result);
 }catch(error){
  if(error instanceof PayrollConflict || (error instanceof Error && error.constructor===Error && !('code' in error))){
    res.status(409).json({error:error.message});return;
  }
  if(['23505','23514'].includes(String((error as {code?:string})?.code))){
    res.status(409).json({error:'Review the existing entries, receipt and accounting period.'});return;
  }
  console.error('Payroll posting could not be confirmed',op,(error as {code?:string})?.code);
  res.status(503).json({error:'Posting unconfirmed. Check the register and retry the same request.'});
 }
};
app.post('/api/ars/payroll/statutory-settlements',requireRole(['Super Admin']),payrollHandler('remit'));
app.get('/api/ars/payroll/advances/reconciliation',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await reconcileEmployeeAdvances(pool,scope.shopId));}catch(e){console.error('Employee advance reconciliation failed',e);return res.status(503).json({error:'Unable to verify employee advance reconciliation.'});}
});
app.get('/api/ars/payroll/statutory-settlements/controls',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await reconcileStatutoryControls(pool,scope.shopId));}catch(e){console.error('Statutory control reconciliation failed',e);return res.status(503).json({error:'Unable to verify statutory control balances.'});}
});
app.get('/api/ars/payroll/salary-payable/reconciliation',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await reconcileSalaryPayable(pool,scope.shopId));}catch(e){console.error('Salary payable reconciliation failed',e);return res.status(503).json({error:'Unable to verify salary payable balance.'});}
});
app.get('/api/ars/payroll/accounting-overview',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await payrollAccountingOverview(pool,scope.shopId));}catch(e){console.error('Payroll accounting overview failed',e);return res.status(503).json({error:'Unable to verify payroll accounting overview.'});}
});
app.get('/api/ars/payroll/reconciliation',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{return res.json(await reconcilePayroll(pool,scope.shopId,period));}catch(e){console.error('Payroll reconciliation failed',e);return res.status(503).json({error:'Unable to verify payroll reconciliation.'});}
});
app.get('/api/ars/payroll/monthly-report/pdf',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{
 const {activeShopId,activeShopName}=getActiveShopContext(db,req);if(activeShopId!==scope.shopId)return res.status(403).json({error:'Accounting access denied.'});
 const profile=db.settings.shopProfiles?.find(s=>s.id===activeShopId);
 const report=await monthlyPayrollReport(pool,scope.shopId,period);
 const pdf=await renderMonthlyPayrollPdf(report,{name:profile?.name||activeShopName,address:profile?.address||'',phone:profile?.phone||''});
 return res.type('application/pdf').attachment('ars-payroll-'+period+'.pdf').send(pdf);
 }catch(error){console.error('Payroll PDF export failed',error);return res.status(503).json({error:'Unable to verify or render payroll PDF. Try Advanced Excel.'});}
});
app.get('/api/ars/payroll/monthly-report',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const period=req.query.period;if(typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return res.status(400).json({error:'Valid payroll month required.'});
 try{
 const {activeShopId,activeShopName}=getActiveShopContext(db,req);
 if(activeShopId!==scope.shopId)return res.status(403).json({error:'Accounting access denied.'});
 const profile=db.settings.shopProfiles?.find(s=>s.id===activeShopId);
 return res.json({...await monthlyPayrollReport(pool,scope.shopId,period),company:{name:profile?.name||activeShopName,address:profile?.address||'',phone:profile?.phone||''}});
 }catch(error){if(error instanceof Error&&error.message==='Payroll month exceeds report capacity.')return res.status(422).json({error:error.message});console.error('Monthly payroll report failed',error);return res.status(503).json({error:'Unable to verify monthly payroll report.'});}
});
app.get('/api/ars/payroll/payslips/:id/pdf',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const id=req.params.id;if(typeof id!=='string'||!id.trim()||id.length>200)return res.status(400).json({error:'Valid payroll accrual identifier required.'});
 try{
  const slip=await readPostedPayslip(pool,scope.shopId,id);
  if(!slip)return res.status(404).json({error:'Posted payroll not found.'});
  const {activeShopId,activeShopName}=getActiveShopContext(db,req);
  if(activeShopId!==scope.shopId)return res.status(403).json({error:'Accounting access denied.'});
  const pdf=await renderPostedPayslip(slip,activeShopName,resolvePrintableLogoBuffer(db.settings.shopProfiles?.find(shop=>shop.id===activeShopId)?.logoUrl));
  res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="payslip-'+slip.period+'.pdf"');return res.send(pdf);
 }catch(error){if(error instanceof Error&&error.message==='Payroll requires reconciliation before payslip export.')return res.status(409).json({error:error.message});console.error('Payslip export failed',error);return res.status(503).json({error:'Unable to verify posted payroll for payslip.'});}
});
app.get('/api/ars/payroll/salary-payments/balances',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const employeeId=req.query.employeeId;
 if(employeeId!==undefined&&(typeof employeeId!=='string'||!employeeId.trim()||employeeId.length>200))return res.status(400).json({error:'Valid employee identifier required.'});
 try{return res.json(await listSalaryBalances(pool,scope.shopId,employeeId as string|undefined));}
 catch(error){console.error('Salary balance listing failed',error);return res.status(503).json({error:'Unable to confirm salary balances.'});}
});
app.get('/api/ars/payroll/salary-payments',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const accrualId=req.query.accrualId;
 if(accrualId!==undefined&&(typeof accrualId!=='string'||!accrualId.trim()||accrualId.length>200))return res.status(400).json({error:'Valid payroll accrual identifier required.'});
 try{return res.json(await listSalaryPayments(pool,scope.shopId,accrualId as string|undefined));}
 catch(error){console.error('Salary payment history failed',error);return res.status(503).json({error:'Unable to confirm salary payment history.'});}
});
app.post('/api/ars/payroll/salary-payments',requireRole(['Super Admin']),payrollHandler('salary'));
const employeeAdvanceErrors=new Set(['Valid employee advance request and evidence required.','Positive employee advance amount required.','Advance request identifier already used with different details.','Employee not found in this shop.','Valid employee advance review required.','Advance request not found in this shop.','Advance request already reviewed.','Independent advance reviewer required.','Valid payroll shop required.','Valid payroll shop and employee required.','Use a non-negative decimal amount with at most two decimal places.']);
app.get('/api/ars/payroll/advances',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await listEmployeeAdvanceRequests(pool,scope.shopId));}
 catch(error){console.error('Employee advance register failed',error);return res.status(503).json({error:'Unable to load employee advance requests.'});}
});
app.get('/api/ars/payroll/advances/balances',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const employeeId=req.query.employeeId;
 if(employeeId!==undefined&&(typeof employeeId!=='string'||!employeeId.trim()||employeeId.length>200))return res.status(400).json({error:'Valid payroll shop and employee required.'});
 try{return res.json(await listEmployeeAdvanceBalances(pool,scope.shopId,employeeId as string|undefined));}
 catch(error){console.error('Employee advance balances failed',error);return res.status(503).json({error:'Unable to confirm employee advance balances.'});}
});
app.post('/api/ars/payroll/advances',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const {requestId,employeeId,amount,requestedDate,evidence}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof amount!=='string'||typeof employeeId!=='string'||typeof requestedDate!=='string'||typeof evidence!=='string')return res.status(400).json({error:'Valid employee advance request and evidence required.'});
 try{const result=await prepareEmployeeAdvance(pool,scope.shopId,scope.recordedBy,{id:requestId,employeeId,amount,requestedDate,currentBusinessDate:reportDay(new Date()),evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(employeeAdvanceErrors.has(message))return res.status(409).json({error:message});console.error('Employee advance preparation failed',error);return res.status(503).json({error:'Unable to confirm advance preparation. Retry identical request.'});}
});
app.post('/api/ars/payroll/advances/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const {decision,evidence}=req.body||{},id=req.params.id;
 if(!validChequeRequestId(id)||!['Approved','Rejected'].includes(decision)||typeof evidence!=='string')return res.status(400).json({error:'Valid employee advance review required.'});
 try{const result=await reviewEmployeeAdvance(pool,scope.shopId,scope.recordedBy,{id,decision,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(employeeAdvanceErrors.has(message))return res.status(409).json({error:message});console.error('Employee advance review failed',error);return res.status(503).json({error:'Unable to confirm advance review. Retry identical decision.'});}
});
app.post('/api/ars/payroll/advances/:id/disburse',requireRole(['Super Admin']),payrollHandler('issue'));
app.post('/api/ars/payroll/advances/:id/repay',requireRole(['Super Admin']),payrollHandler('repay'));
const payrollEligibilityErrors=new Set(['Valid employee eligibility proposal and evidence required.','Eligibility request identifier already used with different details.','Employee not found in this shop.','Pending or approved eligibility record already exists for this month.','Valid eligibility review and evidence required.','Eligibility record not found in this shop.','Eligibility record already reviewed.','Independent eligibility reviewer required.','Approved eligibility already exists for this month.','Approved payroll requires eligibility reconciliation before retrospective approval.','Valid payroll shop required.','Valid employee and payroll month required.','No employee eligibility record for this month.','Conflicting eligibility records require reconciliation.','Latest employee eligibility requires independent approval.','Employee requires special statutory review.']);
app.get('/api/ars/payroll/eligibility',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json(await listPayrollEligibility(pool,scope.shopId));}
 catch(error){console.error('Payroll eligibility listing failed',error);return res.status(503).json({error:'Unable to load eligibility records.'});}
});
app.get('/api/ars/payroll/eligibility/effective',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {employeeId,period}=req.query;
 if(typeof employeeId!=='string'||typeof period!=='string')return res.status(400).json({error:'Valid employee and payroll month required.'});
 try{return res.json({eligibility:await effectivePayrollEligibility(pool,scope.shopId,employeeId,period),statutoryVerified:false,postingEnabled:false});}
 catch(error){const message=error instanceof Error?error.message:'';if(payrollEligibilityErrors.has(message))return res.status(409).json({error:message});console.error('Eligibility lookup failed',error);return res.status(503).json({error:'Unable to confirm employee eligibility.'});}
});
app.post('/api/ars/payroll/eligibility',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const {requestId,employeeId,effectiveMonth,classification,authorityReference,evidence}=req.body||{};
 if(!validChequeRequestId(requestId))return res.status(400).json({error:'Valid eligibility request identifier required.'});
 try{const result=await proposePayrollEligibility(pool,scope.shopId,scope.recordedBy,{id:requestId,employeeId,effectiveMonth,classification,authorityReference,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(payrollEligibilityErrors.has(message))return res.status(409).json({error:message});console.error('Eligibility preparation failed',error);return res.status(503).json({error:'Unable to confirm eligibility preparation. Retry identical request.'});}
});
app.post('/api/ars/payroll/eligibility/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const id=req.params.id,{decision,evidence}=req.body||{};
 if(!validChequeRequestId(id)||!['Approved','Rejected'].includes(decision)||typeof evidence!=='string')return res.status(400).json({error:'Valid eligibility review and evidence required.'});
 try{const result=await reviewPayrollEligibility(pool,scope.shopId,scope.recordedBy,{id,decision,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(payrollEligibilityErrors.has(message))return res.status(409).json({error:message});console.error('Eligibility review failed',error);return res.status(503).json({error:'Unable to confirm eligibility review. Retry identical decision.'});}
});
app.post('/api/ars/payroll/calculate-statutory',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {employeeId,period,calculation,eligibilityEvidence}=req.body||{};
 if(typeof employeeId!=='string'||!employeeId.trim()||employeeId.length>200||typeof period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||period>reportDay(new Date()).slice(0,7)||typeof eligibilityEvidence!=='string'||!eligibilityEvidence.trim()||eligibilityEvidence.trim().length>500||!calculation||typeof calculation!=='object'||Array.isArray(calculation))return res.status(400).json({error:'Valid employee, payroll month, calculation and provisional eligibility evidence required.'});
 try{
  const employee=(await pool.query('SELECT salary::text AS salary FROM employees WHERE shop_id=$1 AND id=$2',[scope.shopId,employeeId])).rows[0];
  if(!employee)return res.status(404).json({error:'Employee not found in this shop.'});
  const preliminary=calculatePayroll(calculation);
  if(preliminary.baseSalary!==calculatePayroll({baseSalary:employee.salary,earnings:[],deductions:[],contributions:[],policyReference:'Salary verification'}).baseSalary)return res.status(409).json({error:'Base salary changed. Refresh and review payroll.'});
  const policy=await effectivePayrollPolicy(pool,scope.shopId,period);
  const eligibility=await effectivePayrollEligibility(pool,scope.shopId,employeeId,period);
  const result=calculateStatutoryPayroll(calculation,policy);
  return res.json({employeeId,period,policyId:result.policyId,effectiveMonth:policy.effective_month,eligibilityId:eligibility.id,eligibilityEffectiveMonth:eligibility.effective_month,calculation:result.results,eligibilityEvidence:eligibilityEvidence.trim(),statutoryVerified:false,postingEnabled:false});
 }catch(error){
  const message=error instanceof Error?error.message:'';
  if(payrollErrors.has(message)||payrollPolicyErrors.has(message)||payrollEligibilityErrors.has(message)||['Approved policy terms and payroll without manual contributions required.','Executable statutory eligibility rules required.','Explicit statutory earnings and unpaid leave treatment required.','Statutory contribution basis cannot be negative.'].includes(message))return res.status(409).json({error:message});
  console.error('Statutory payroll preview failed',error);return res.status(503).json({error:'Unable to verify provisional statutory calculation.'});
 }
});
app.post('/api/ars/payroll/calculate',requireRole(['Super Admin']),(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(!chequeShopAccess(req))return res.status(403).json({error:'Accounting access denied.'});
 try{return res.json({calculation:calculatePayroll(req.body),postingEnabled:false,statutoryVerified:false});}
 catch(error){const message=error instanceof Error?error.message:'';return res.status(400).json({error:payrollErrors.has(message)?message:'Invalid payroll calculation inputs.'});}
});
const statutorySnapshotErrors=new Set(["Advance recovery requires a disbursement reference.","Advance recovery requires matching disbursement before payroll date.","Payroll recovery exceeds outstanding employee advance.","Reversed employee advance requires reconciliation.","Valid statutory snapshot request required.","Statutory calculations require verified source bindings.","Statutory policy or eligibility changed. Recalculate payroll.","Statutory calculation changed. Recalculate payroll.","Independent statutory payroll review and intact snapshot required.","Statutory policy or eligibility changed. Reject and prepare a new proposal.","Statutory payroll snapshot integrity verification failed.","Approved policy terms and payroll without manual contributions required.","Executable statutory eligibility rules required.","Explicit statutory earnings and unpaid leave treatment required.","Statutory contribution basis cannot be negative."]);
app.post('/api/ars/payroll/proposals',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const {requestId,employeeId,period,expectedBaseSalary,postingDate,evidence,calculation,statutory}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof employeeId!=='string'||typeof period!=='string'||typeof expectedBaseSalary!=='string'||typeof postingDate!=='string'||typeof evidence!=='string')return res.status(400).json({error:'Valid payroll proposal and evidence required.'});
 try{
  const result=await preparePayroll(pool,scope.shopId,scope.recordedBy,{id:requestId,employeeId,period,expectedBaseSalary,postingDate,evidence,currentBusinessDate:reportDay(new Date()),calculation,statutory});
  return res.status(result.replayed?200:201).json(result);
 }catch(error){const message=error instanceof Error?error.message:'';if(payrollErrors.has(message)||payrollPolicyErrors.has(message)||payrollEligibilityErrors.has(message)||statutorySnapshotErrors.has(message))return res.status(409).json({error:message});console.error('Payroll preparation failed',error);return res.status(503).json({error:'Unable to confirm payroll preparation. Retry identical request.'});}
});
app.post('/api/ars/payroll/proposals/:id/review',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);res.setHeader('Cache-Control','no-store');
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const {decision,evidence}=req.body||{},proposalId=req.params.id;
 if(!validChequeRequestId(proposalId)||!['Approved','Rejected'].includes(decision)||typeof evidence!=='string')return res.status(400).json({error:'Valid payroll decision and evidence required.'});
 try{const result=await reviewPayroll(pool,scope.shopId,scope.recordedBy,{proposalId,decision,evidence});return res.status(result.replayed?200:201).json(result);}
 catch(error){const message=error instanceof Error?error.message:'';if(payrollErrors.has(message)||payrollPolicyErrors.has(message)||payrollEligibilityErrors.has(message)||statutorySnapshotErrors.has(message))return res.status(409).json({error:message});console.error('Payroll review failed',error);return res.status(503).json({error:'Unable to confirm payroll review. Retry identical decision.'});}
});
app.post('/api/ars/payroll/proposals/:id/post',requireRole(['Super Admin']),payrollHandler('accrue'));
app.get('/api/ars/partners/:partnerId/capital-statement/export',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 const {fromDate,toDate}=req.query,partnerId=req.params.partnerId;
 if(typeof partnerId!=='string'||!partnerId.trim()||partnerId.length>200||typeof fromDate!=='string'||typeof toDate!=='string')return res.status(400).json({error:'Invalid partner statement filters.'});
 try{return res.json(await exportPartnerCapitalStatement(pool,{shopId:scope.shopId,partnerId,fromDate,toDate}));}
 catch(error){
  const message=error instanceof Error?error.message:'';
  if(message==='Invalid partner statement filters.')return res.status(400).json({error:message});
  if(message==='Partner not found in this shop.')return res.status(404).json({error:message});
  if(message==='Partner statement exceeds 2500 export rows. Select a shorter date range.')return res.status(422).json({error:message});
  console.error('Partner capital statement export failed',error);return res.status(503).json({error:'Unable to prepare complete partner statement. Retry export.'});
 }
});
app.get('/api/ars/partners/:partnerId/capital-statement',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 const {fromDate,toDate,offset='0',limit='100'}=req.query,partnerId=req.params.partnerId;
 if(typeof partnerId!=='string'||!partnerId.trim()||partnerId.length>200||typeof fromDate!=='string'||typeof toDate!=='string'||typeof offset!=='string'||typeof limit!=='string'||!/^\d+$/.test(offset)||!/^\d+$/.test(limit))return res.status(400).json({error:'Invalid partner statement filters.'});
 try{return res.json(await partnerCapitalStatement(pool,{shopId:scope.shopId,partnerId,fromDate,toDate,offset:Number(offset),limit:Number(limit)}));}
 catch(error){
  const message=error instanceof Error?error.message:'';
  if(message==='Invalid partner statement filters.')return res.status(400).json({error:message});
  if(message==='Partner not found in this shop.')return res.status(404).json({error:message});
  console.error('Partner capital statement failed',error);return res.status(503).json({error:'Unable to load partner capital statement.'});
 }
});
app.get('/api/ars/partner-capital/:entryId/reviews',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 const entryId=req.params.entryId;
 if(typeof entryId!=='string'||!entryId.trim()||entryId.length>200)return res.status(400).json({error:'Invalid capital entry identifier.'});
 try{
  if(!(await pool.query('SELECT 1 FROM ars_partner_capital_entries WHERE shop_id=$1 AND id=$2',[scope.shopId,entryId])).rowCount)return res.status(404).json({error:'Capital entry not found.'});
  return res.json(await listHistoricalCapitalReviews(pool,scope.shopId,entryId));
 }catch(error){console.error('Historical capital review history failed',error);return res.status(503).json({error:'Unable to load capital review history.'});}
});
app.post('/api/ars/partner-capital/:entryId/reviews',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const entryId=req.params.entryId,{requestId,decision,evidence,openingJournalId}=req.body||{};
 if(typeof entryId!=='string'||!entryId.trim()||entryId.length>200||!validChequeRequestId(requestId)||!['Included in opening balances','Discrepancy identified'].includes(decision)||typeof evidence!=='string'||!evidence.trim()||evidence.trim().length>500||(openingJournalId!==undefined&&(typeof openingJournalId!=='string'||!openingJournalId.trim()||openingJournalId.length>200))||(decision==='Included in opening balances')!==!!openingJournalId)return res.status(400).json({error:'Valid historical review details and evidence required.'});
 try{
  const result=await reviewHistoricalCapital(pool,scope.shopId,scope.recordedBy,{requestId,entryId,decision,evidence,openingJournalId});
  return res.status(result.replayed?200:201).json(result);
 }catch(error){
  const message=error instanceof Error?error.message:'';
  if(message==='Historical capital entry not found.')return res.status(404).json({error:message});
  if(['Valid historical capital review and evidence required.','Opening journal required only for inclusion review.','Review request already used with different details.','Linked financial posting requires a different reconciliation workflow.','Approved opening journal at accounting cutover required.'].includes(message))return res.status(409).json({error:message});
  console.error('Historical capital review failed',error);return res.status(503).json({error:'Unable to confirm review. Retry identical details and request identifier.'});
 }
});
app.get('/api/ars/partner-capital/requests/:requestId',requireRole(['Super Admin']),async(req,res)=>{
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 res.setHeader('Cache-Control','no-store');
 if(!validChequeRequestId(req.params.requestId))return res.status(400).json({error:'Invalid capital request identifier.'});
 try{
  const rows=(await pool.query(`SELECT e.id,e.partner_id AS "partnerId",e.entry_type AS "entryType",e.amount_lkr::text AS "amountLkr",e.entry_date::text AS "entryDate",e.reference,e.note,
   m.account_id AS "accountId",m.id AS "movementId",j.id AS "journalId",
   (m.amount=CASE WHEN e.entry_type='Contribution' THEN e.amount_lkr ELSE -e.amount_lkr END AND m.effective_date=e.entry_date AND m.recorded_by=e.created_by AND j.posting_date=e.entry_date AND j.recorded_by=e.created_by
   AND (SELECT COUNT(*) FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id)=2
   AND (SELECT COALESCE(SUM(l.debit),0)=e.amount_lkr AND COALESCE(SUM(l.credit),0)=e.amount_lkr FROM ars_gl_lines l WHERE l.shop_id=j.shop_id AND l.journal_id=j.id)) AS consistent
   FROM ars_partner_capital_entries e LEFT JOIN ars_financial_movements m ON m.shop_id=e.shop_id AND m.source_id=e.id AND m.movement_kind='Partner Capital'
   LEFT JOIN ars_gl_journals j ON j.shop_id=e.shop_id AND j.source_id=e.id AND j.source_kind='PartnerCapital'
   WHERE e.shop_id=$1 AND e.id=$2 AND e.created_by=$3`,[scope.shopId,'capital-'+req.params.requestId,scope.recordedBy])).rows;
  if(!rows.length)return res.json({status:'NotConfirmed'});
  const p=rows[0];
  if(rows.length!==1||p.consistent!==true||p.journalId!=='partner-capital:'+p.id||p.movementId!=='partner-capital:'+p.id)return res.status(409).json({error:'Capital transaction requires accounting reconciliation.'});
  return res.json({status:'Committed',requestId:req.params.requestId,...p});
 }catch(error){console.error('Capital request verification failed',error);return res.status(503).json({error:'Unable to verify capital request.'});}
});
app.post('/api/ars/partner-capital/post',requireRole(['Super Admin']),async(req,res)=>{
 if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
 const scope=chequeShopAccess(req);
 if(!scope)return res.status(403).json({error:'Accounting access denied.'});
 const {requestId,partnerId,accountId,entryType,amountLkr,entryDate,reference,note}=req.body||{};
 if(!validChequeRequestId(requestId)||typeof partnerId!=='string'||typeof accountId!=='string'||!['Contribution','Drawing'].includes(entryType)||typeof amountLkr!=='string'||!/^\d{1,12}(?:\.\d{1,2})?$/.test(amountLkr)||typeof entryDate!=='string'||typeof reference!=='string'||typeof note!=='string')return res.status(400).json({error:'Enter valid capital posting details and request identifier.'});
 try{
  const result=await postPartnerCapital(pool,{id:'capital-'+requestId,shopId:scope.shopId,partnerId,accountId,entryType,amount:amountLkr,date:entryDate,reference,note,actor:scope.recordedBy,currentBusinessDate:reportDay(new Date())});
  return res.status(result.replayed?200:201).json(result);
 }catch(error){
  const message=error instanceof Error?error.message:'';
  if(['Invalid partner capital transaction details.','Invalid partner capital amount.','Capital request already used or requires reconciliation.','Verified accounting required for partner capital posting.','Active partner required in this shop.','Active bank or office cash account required.','Insufficient uncommitted funds for partner drawing.','Missing active accounting mapping: financialAccount','Missing active accounting mapping: partnerCapital','Missing active accounting mapping: partnerDrawings'].includes(message))return res.status(409).json({error:message});
  console.error('Partner capital posting failed',error);return res.status(500).json({error:'Unable to confirm capital posting. Retry the exact original request.'});
 }
});
app.post('/api/ars/partner-capital',requireRole(['Super Admin']),async(req,res)=>{
  if(!databaseWriteHealthy)return res.status(503).json({error:'Database recovery required.'});
  const scope=chequeShopAccess(req);
  if(!scope)return res.status(403).json({error:'Accounting access denied.'});
  try{
    if((await pool.query('SELECT 1 FROM ars_gl_cutover WHERE shop_id=$1 AND posting_enabled',[scope.shopId])).rowCount)return res.status(409).json({error:'Active accounting requires the financial account capital posting workflow.'});
  }catch{return res.status(503).json({error:'Unable to verify accounting status.'});}

  const {activeShopId}=getActiveShopContext(db,req);
  const partnerId=String(req.body?.partnerId||'').trim();
  const entryType=String(req.body?.entryType||'');
  const amount=lkrAmount(req.body?.amountLkr);
  const reference=String(req.body?.reference||'').trim();
  const note=String(req.body?.note||'').trim();
  const date=String(req.body?.entryDate||'').trim();
  if(!['Contribution','Drawing'].includes(entryType)||amount===null||amount<=0||!partnerId||!reference||reference.length>120||
    note.length>1000|| !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({error:'Partner, valid amount, date, reference and contribution/drawing type are required.'});
  }
  try{
    const partner=await pool.query('SELECT id FROM ars_business_partners WHERE id=$1 AND shop_id=$2',[partnerId,activeShopId]);
    if(!partner.rowCount)return res.status(404).json({error:'Partner not found for this branch.'});
    const id='capital-'+randomUUID();
    await pool.query(`INSERT INTO ars_partner_capital_entries
      (id,shop_id,partner_id,entry_type,amount_lkr,entry_date,reference,note,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id,activeShopId,partnerId,entryType,amount,date,reference,note,(req as AppRequest).authUser!.email]);
    res.status(201).json({id,partnerId,entryType,amountLkr:amount});
  }catch{res.status(503).json({error:'Unable to record partner capital entry.'});}
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled request error:', error);
  if (res.headersSent) {
    return;
  }

  if (error instanceof multer.MulterError) {
    res.status(400).json({ error: error.message });
    return;
  }

  if (error instanceof Error) {
    res.status(500).json({ error: IS_PRODUCTION ? 'Internal server error' : error.message });
    return;
  }

  res.status(500).json({ error: 'Internal server error' });
});

async function startServer() {
  // Acquire before any schema creation, seeding, or in-memory hydration.
  await acquireSingleWriterLease();
  if(incidentHandoffRequested()){
    // This recovery-specific child is deliberately read-only at application level.
    // Do not initialize schema, seed records, hydrate or start scheduled jobs.
    if(!nativeCoordinator||!singleWriterLease)throw Error('Private incident coordinator required.');
    await assertNativeChildWriter(singleWriterLease,nativeCoordinator,false);
    assertIncidentStartupStillBound();
    await singleWriterLease.query('SELECT 1');
    await assertNativeChildWriter(singleWriterLease,nativeCoordinator,false);
    assertIncidentStartupStillBound();
    process.send!({schema:1,type:'incident-preflight-ready',token:nativeCoordinator.token,pid:process.pid,version:buildPackage.version,digest:await import('node:crypto').then(({createHash})=>createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'))});
    // The private channel and coordinator-gate watchdog own this child's lifetime.
    return;
  }
  // Signed, completed installed updates require the same durable activity
  // checkpoint, bound to the exact selected receipt and original registration.
  // Protected children and separate repair/cloud recovery stay isolated.
  if(process.platform==='win32'&&IS_PRODUCTION&&runtimePaths.external&&PORT===3000&&process.env.ARS_LISTEN_HOST==='127.0.0.1'&&!nativeCoordinator&&!recoveryColdStart){
    const loc=installedStartupLocations();
    const selected= ['installed-selected-release.json','installed-operational-release.json'].some(name=>fs.existsSync(path.join(loc.control,name)));
    if(!['repair-operational-authorization.json','cloud-operational-restart.json'].some(name=>fs.existsSync(path.join(loc.control,name)))){
      managedDesktopCheckpoint=selected;
      const pipe=(process.env.ARS_DESKTOP_SHUTDOWN_PIPE||'').split('\\').pop()||'';
      if(!/^ars-pos-[a-f0-9]{32}$/.test(pipe)||!/^[a-f0-9]{64}$/.test(process.env.ARS_DESKTOP_SHUTDOWN_SECRET||'')||!singleWriterLease)throw Error('Managed desktop session required.');
      const binding=selected
        ? await captureManagedDesktopSessionBinding(singleWriterLease,loc,process.cwd(),buildPackage.version)
        : captureDesktopSessionBinding(loc,process.cwd(),buildPackage.version);
      if(selected)managedLiveBinding=binding as Awaited<ReturnType<typeof captureManagedDesktopSessionBinding>>;
      await verifyDesktopSessionDatabase(singleWriterLease,binding);
      desktopCheckpoint=createDesktopSessionCheckpoint({file:path.join(loc.control,checkpointName(pipe)),identity:{...binding,pid:process.pid,pipe},mayIdle:()=>databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!!singleWriterLease&&!startupGateHeld});
      desktopCommitEvidence=createDesktopCommitEvidence({control:loc.control,verifyCheckout:(xid:string,digest:string)=>requestScope.getStore()?.verifyCheckout?.(xid,digest),currentCommand:()=>requestScope.getStore()?.command,checkoutDigest:()=>desktopCheckpoint?.checkoutDigest(requestScope.getStore()),identity:{...binding,pid:process.pid,pipe}});
    }
  }
  // Recovery initialization may already have committed a previous stage.
  // Stop at the next boundary if protection changes; never replay the attempt.
  let recoveryInitializationBoundary=0;
  const assertRecoveryInitializationProtected=async(recordBoundary=true)=>{
    if(!recoveryColdStart)return;
    const lease=singleWriterLease;
    if(!lease||!startupGateHeld||shutdownRequested||!databaseWriteHealthy||interruptedWriteRequiresReview)throw Error('Recovery initialization protection unavailable.');
    recoveryColdStart.assertCurrent();
    await assertWriterBeforeCommit();
    const ownership=await lease.query<{owned:boolean}>(
      "SELECT count(DISTINCT objid)=2 AS owned FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid IN (1,2) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()",
      [SINGLE_WRITER_LOCK_CLASS]
    ).catch(error=>{flagWriterLeaseLoss(lease,error,'startup');throw error;});
    if(ownership.rows.length!==1||ownership.rows[0]?.owned!==true||singleWriterLease!==lease||!startupGateHeld||shutdownRequested||!databaseWriteHealthy||interruptedWriteRequiresReview){
      flagWriterLeaseLoss(lease,Error('Recovery initialization ownership not verified.'),'startup');
      throw Error('Recovery initialization ownership not verified.');
    }
    recoveryColdStart.assertCurrent();
    if(!recordBoundary)return;
    if(recoveryInitializationBoundary>0)recoveryColdStart.recordStage(recoveryInitializationBoundary);
    recoveryInitializationBoundary++;
    if(recoveryInitializationBoundary<=21)recoveryColdStart.recordStageIntent(recoveryInitializationBoundary);
    recoveryColdStart.assertCurrent();
  };
  const runRecoverySchemaStage=async(work:(database:Pool|PoolClient)=>Promise<unknown>)=>{
    if(!recoveryColdStart){await work(pool);return;}
    await runRecoverySchemaTransaction(pool,()=>assertRecoveryInitializationProtected(false),async database=>{
      await work(database);
      await assertRecoveryInitializationProtected(false);
      await recoveryColdStart!.recordSchemaTransaction(database,recoveryInitializationBoundary);
    });
  };
  if(recoveryColdStart?.rehydrationOnly){
    await runRecoverySchemaTransaction(pool,()=>assertRecoveryInitializationProtected(false),async database=>{
      const reconstructed=await reconstructProtectedState(database,()=>assertRecoveryInitializationProtected(false));
      recoveryColdStart!.verifyHydrationObservation(reconstructed.observation);
      await recoveryColdStart!.verifyPriorTransactions(database);
      db=reconstructed.state;
    });
  }else{
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initPostgres(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>database.query(`CREATE TABLE IF NOT EXISTS ars_invoice_counter (
    id TEXT PRIMARY KEY, last_number BIGINT NOT NULL CHECK (last_number >= 10009)
  )`));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initPartialReceivingTables(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initLandedCostTables(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initPackagingDrafts(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initFinancialAccounts(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initReceivableAging(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initHistoricalReceivables(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initHistoricalPayables(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initPayableAging(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initCollectionAssignments(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initFifoCollections(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initOutstandingReports(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initWhatsAppReminders(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(async database=>{
    await database.query("CREATE TABLE IF NOT EXISTS ars_installed_cloud_schedule(id TEXT PRIMARY KEY CHECK(id='local'),enabled BOOLEAN NOT NULL DEFAULT FALSE,changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    await database.query("ALTER TABLE ars_installed_cloud_schedule ADD COLUMN IF NOT EXISTS frequent_enabled BOOLEAN NOT NULL DEFAULT FALSE");
  });
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initPositionRegisters(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initGeneralLedger(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initCustomerAdvances(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initSharedStockSchema(database));
  await assertRecoveryInitializationProtected();
  await runRecoverySchemaStage(database=>initArsProfitLedger(database));
  await assertRecoveryInitializationProtected();
  if(recoveryColdStart){
    await runRecoverySchemaStage(async database=>{
      const normalized=await loadStateFromNormalized(database);
      if(!normalized)throw Error('Recovery requires existing normalized data; automatic seed or mirror rewrite prohibited.');
      db=normalized;
    });
  }else await loadDb();
  await assertRecoveryInitializationProtected();
  }

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  if (interruptedWriteRequiresReview || !singleWriterLease) throw new Error('Writer lease unavailable before listener startup.');
  // Recheck actual PostgreSQL ownership after schema initialization and hydration.
  await assertWriterBeforeCommit();
  if(installedHandoffRequested())assertInstalledStartupStillBound();else assertOrdinaryStartupAllowed();
  if(incidentHandoffRequested())assertIncidentStartupStillBound();else if(recoveryColdStart)recoveryColdStart.assertCurrent();else assertNoWriterLoss(runtimePaths.root);
  if(recoveryColdStart)await runRecoverySchemaTransaction(pool,()=>assertRecoveryInitializationProtected(false),database=>recoveryColdStart!.verifySchemaTransactions(database));
  await finishStartupTransition();
  desktopCheckpoint?.startupFinished();
  if(!nativeCoordinator&&singleWriterLease)startWriterLeaseWatchdog(singleWriterLease);
  // Optional witness for ordinary registered Windows installations only.
  // Existing protection still handles all incidents. Witness failure never
  // relaxes startup checks, and does not delay normal desktop launch.
  if(desktopCheckpoint&&hasLiveDesktopBinding()&&singleWriterLease){
    const primary=singleWriterLease;
    const lifecycle=writerContinuity;
    const eligible=()=>writerContinuity===lifecycle&&singleWriterLease===primary&&databaseWriteHealthy&&!interruptedWriteRequiresReview&&!shutdownRequested&&!startupGateHeld;
    continuityStartupRetry=createContinuityStartupRetry({eligible,keepChecking:true,establish:()=>lifecycle.start(async()=>{
      const loc=installedStartupLocations();
      const binding=liveSessionBinding(loc,false);
      const guardian=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:5000,keepAlive:true});
      return establishWriterContinuity({writer:primary,guardian,expected:binding.database,assertLocal:()=>{
        // Establishment must match the original registered runtime. A future
        // incident-specific recovery must independently validate its marker.
        if(eligible()){
          const current=liveSessionBinding(loc,false);
          return JSON.stringify(current)===JSON.stringify(binding);
        }
        const incident=continuityIncident;
        if(!incident||incident.primary!==primary||!assertContinuityIncidentLocal(incident))return false;
        const current=liveSessionBinding(loc,true);
        return JSON.stringify(current)===JSON.stringify(binding)&&continuityIncident===incident;

      }});
    },eligible),onError:error=>console.warn('Optional writer continuity witness unavailable; existing protection remains active.',error instanceof Error?error.message:'Unknown witness failure.')});
    void continuityStartupRetry.tick();
  }
  const listenHost = process.env.ARS_LISTEN_HOST || '0.0.0.0';
  const server = app.listen(PORT, listenHost, () => {
    const address = server.address();
    const actualPort = address && typeof address === 'object' ? address.port : PORT;
    console.log(`Server fully functional on http://${listenHost}:${actualPort}`);
  });

  const backgroundAllowed=()=>{
    if(registeredDesktopNeedsWriterCheck()&&singleWriterLease){void verifyWriterRead(singleWriterLease,true);return false;}
    return operationalBackgroundAllowed({recoveryBusinessAllowed,nativeCoordinator,shutdownRequested,databaseWriteHealthy,writerHeartbeatRetrying});
  };
  const quietBetweenStages=()=>!desktopCheckpoint||(
    !registeredDesktopNeedsWriterCheck()&&!!singleWriterLease&&!singleFlightWriterRead.pending(singleWriterLease)&&
    desktopBackgroundCycleAllowed({registeredDesktop:true,pendingMutationRequests,manualBackupRunning,
      poolTotalCount:pool.totalCount,poolIdleCount:pool.idleCount,poolWaitingCount:pool.waitingCount})
  );
  const idleForPreparation=()=>!backgroundMutationActive&&!interruptedWriteRequiresReview&&!startupGateHeld&&quietBetweenStages();
  const startOperationalDesktopServices=()=>{
   if (!backgroundAllowed() || desktopUpdateMonitor || desktopUpdateDownload) return;
   if (!nativeCoordinator && IS_PRODUCTION && listenHost === '127.0.0.1') {
    const platform = process.platform === 'win32' ? 'windows' : 'linux-mint';
    const state = platform === 'windows'
      ? (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'RS Nextward', 'ARS Distributor'))
      : path.join(homedir(), '.local', 'share', 'ars-hardware');
    if (state && path.isAbsolute(state) && ['win32', 'linux'].includes(process.platform)) {
      const download=desktopUpdateDownload=createDesktopDownload({state,project:process.cwd(),platform,currentVersion:buildPackage.version});
      // A fresh verified coordinator may continue preparing signed offers
      // after a managed switch. Legacy migrated installations stay guarded.
      const automaticPreparationAllowed=()=>platform==='windows'&&!!desktopCheckpoint&&!shutdownRequested&&backgroundAllowed()&&(!managedDesktopCheckpoint||(verifiedOperationalRelease&&supportsManagedAutomaticPreparation({state,control:path.join(state,'desktop-control'),runtime:path.join(state,'runtime'),platform:'win32'})));
      if(automaticPreparationAllowed())automaticDesktopUpdate=createAutomaticDesktopUpdate({download,allowed:automaticPreparationAllowed,idle:idleForPreparation});
      desktopUpdateMonitor = startDesktopUpdateMonitor(async signal =>{
        if(!backgroundAllowed())return {state:'unavailable'};
        const offer=await checkDesktopFeed(state, process.cwd(), platform, buildPackage.version, signal,{connectOfficial:platform==='windows'&&!!desktopCheckpoint&&!managedDesktopCheckpoint});
        if(!signal.aborted)automaticDesktopUpdate?.observe(offer);
        return offer;
      });
    }
   }
  };
  startOperationalDesktopServices();

  // Use the existing serialized operational scheduler and writer admission.
  // A restored database must receive a separate notification replay policy
  // before automatic recovery activation is implemented.
  let nextMailRefresh=0;
  const deliverInvoiceEmail=async()=>{
    if(!IS_PRODUCTION||listenHost!=='127.0.0.1'||!backgroundAllowed()||recoveryColdStart)return;
    const profile=installedTestOwnerProfile();
    const ownerDeliveryAllowed=()=>profile?!!installedTestOwnerProfile():managedMailDeliveryAllowed();
    if(managedMailStagingSelected()&&!ownerDeliveryAllowed())return;
    const config=recoveryConfig();
    if(!ownerDeliveryAllowed()&&!config&&!(invoiceProfile&&productionAllowed()))return;
    const render=async(invoice:SalesTransaction,shopName:string)=>{
      const shop=(db.settings.shopProfiles||[]).find(item=>item.id===invoice.shopId);
      if(!shop)throw Error('Invoice branch unavailable.');
      return buildInvoicePdfBuffer(invoice,shopName,{emailCopy:true,copyType:'Duplicate Copy',printSequence:1,watermarkText:'DUPLICATE COPY'},shop.logoUrl||'',shop.invoiceCompanyMeta,shop);
    };
    const row=(await pool.query("SELECT o.transport,o.revision,o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled")).rows[0];
    if(!row||!backgroundAllowed())return;
    if(profile&&!profile.selected(row))return;
    if(row.transport==='managed'){
      if(invoiceProfile){
        if(!productionAllowed()||invoiceProfile.scope.ownerTransport!=='managed')return;
        const database=await activeBackupIdentity(),owner={revision:String(row.revision),userId:String(row.user_id),
          userCreatedAt:new Date(row.user_created_at).toISOString(),email:String(row.email),role:'Super Admin',enabled:true,verified:true};
        const readOwner=()=>readProductionInvoiceOwner(pool,invoiceProfile.scope);
        const verified=await readOwner();
        if(!verified||verified.email!==owner.email||String(verified.revision)!==owner.revision||String(verified.user_id)!==owner.userId)return;
        const current=async()=>productionAllowed()&&JSON.stringify(await readOwner())===JSON.stringify(verified)&&
          JSON.stringify(await activeBackupIdentity())===JSON.stringify(database)&&productionAllowed();
        const store=createWindowsAccountCredentialStore(process.cwd());
        const client=createManagedMailClient({origin:invoiceProfile.origin,store,renewalAllowed:productionAllowed});
        const options={root:runtimePaths.root,profile:invoiceProfile,owner,database,store,client,stillCurrent:current};
        const consent=await notificationConsent(options);
        const due=consent&&(await pool.query(`SELECT 1 FROM ars_business_email_outbox WHERE owner_revision=$1 AND recipient=$2
         AND created_at>to_timestamp($3::double precision/1000) AND snapshot->>'schema' IN ('1','2','3')
         AND (state IN ('preparing','sending') OR (state='queued' AND next_attempt_at<=NOW())) LIMIT 1`,
         [owner.revision,owner.email,consent.scope.since])).rowCount;
        if(!due&&Date.now()<nextMailRefresh)return;
        nextMailRefresh=Date.now()+3600000;
        const live=await openProductionInvoices(options);
        if(!live||!await current())return;
        if(!consent){await client.renewOwnerProof(live.binding);return;}
        const id=invoiceProfile.notificationId,channel=await client.ownerChannel(live.binding,id);
        if(!channel||!due||!await current())return;
        const binding={...live.binding,credentialId:id,installationId:id};
        await runInvoiceEmailWorker({db:pool,allowed:productionAllowed,transport:null,from:undefined,
          managed:createManagedOutboxAdapter({client:channel,binding}),scope:consent.scope,
          reserveDelivery:async job=>await current()&&(await notificationConsent(options))?.scope.since===consent.scope.since&&await consent.guard.reserve(job),render});
        return;
      }
      // A staging registration has no SMTP fallback.
      if(!ownerDeliveryAllowed()||process.platform!=='win32'||!installedBackupMode())return;
      const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||'');
      try{
        const store=createWindowsAccountCredentialStore(process.cwd()),client=createManagedMailClient({origin,store,renewalEnabled:process.env.ARS_MANAGED_MAIL_STAGING_RENEWAL==='true',renewalAllowed:()=>backgroundAllowed()&&ownerDeliveryAllowed()});
        const bindingStore=createManagedMailBindingStore({root:runtimePaths.root,origin,store,client});
        const selected=await bindingStore.open({owner:{revision:String(row.revision),userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),email:String(row.email),role:'Super Admin',enabled:true,verified:true},database:await activeBackupIdentity()});
        if(!selected||!backgroundAllowed()||!ownerDeliveryAllowed())return;
        if(profile&&!profile.bound(selected.binding))return;
        await runInvoiceEmailWorker({db:pool,allowed:()=>backgroundAllowed()&&ownerDeliveryAllowed(),transport:null,from:undefined,managed:createManagedOutboxAdapter({client,binding:selected.binding}),reserveDelivery:job=>selected.guard.reserve(job),render});
      }catch{/* No automatic transport fallback. Retained intent remains authoritative. */}
      return;
    }
    if(row.transport!=='smtp'||managedMailStagingSelected())return;
    if(!config)return;
    const guard=await currentEmailDeliveryGuard(row.revision);
    if(!guard||!backgroundAllowed())return;
    await runInvoiceEmailWorker({db:pool,allowed:backgroundAllowed,transport:ownerEmailTransport(config),from:senderIdentity(config,'business'),systemFrom:senderIdentity(config,'system'),reserveDelivery:job=>guard.reserve(job),render});
  };
  // Independent startup recovery; the opt-in customer runtime also requires
  // identity-bound recovery before the first submission for each shop.
  const customerRecoveryAllowed=()=>IS_PRODUCTION&&listenHost==='127.0.0.1'&&process.platform==='win32'&&installedBackupMode()&&(invoiceTest()||(managedMailActivationAllowed()&&process.env.ARS_CUSTOMER_EMAIL_HELD_STAGING==='true'&&process.env.ARS_CUSTOMER_EMAIL_STAGING_RECOVERY==='true'))&&!recoveryColdStart&&backgroundAllowed();
  const recoverCustomerEmail=createCustomerRecoveryStage({
   allowed:customerRecoveryAllowed,
   shops:async()=>(db.settings.shopProfiles||[]).map(s=>s.id),
   openGuard:async()=>{
    if(!customerRecoveryAllowed())return null;
    const row=(await pool.query("SELECT o.revision FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND o.transport='managed'")).rows[0];
    return row&&customerRecoveryAllowed()?openCustomerDeliveryGuard(runtimePaths.root,String(row.revision),await activeBackupIdentity()):null;
   },
   recover:(shopId:string)=>recoverInterruptedCustomerDelivery(pool,shopId)
  });
  // Withdrawal sync is independent of customer financial sending flags.
  const customerRevocationAllowed=()=>IS_PRODUCTION&&listenHost==='127.0.0.1'&&process.platform==='win32'&&installedBackupMode()&&managedMailStagingSelected()&&!recoveryColdStart&&backgroundAllowed();
  const syncHostedCustomerRevocations=async()=>{
   if(!customerRevocationAllowed())return;
   try{
    const row=(await pool.query("SELECT o.revision,o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND o.transport='managed'")).rows[0];
    if(!row||!customerRevocationAllowed())return;
    const database=await activeBackupIdentity(),databaseKey=JSON.stringify(database),owner=customerOwnerFingerprint(row),guard=await openCustomerDeliveryGuard(runtimePaths.root,String(row.revision),database);
    const current=async()=>customerRevocationAllowed()&&customerOwnerFingerprint(await customerOwnerRow())===owner&&JSON.stringify(await activeBackupIdentity())===databaseKey&&customerRevocationAllowed();
    if(!guard||!await current())return;
    const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||''),store=createWindowsAccountCredentialStore(process.cwd()),client=createManagedMailClient({origin,store,renewalAllowed:customerRevocationAllowed});
    const selected=await createManagedMailBindingStore({root:runtimePaths.root,origin,store,client}).open({owner:{revision:String(row.revision),userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),email:String(row.email),role:'Super Admin',enabled:true,verified:true},database});
    if(selected&&await current())await syncCustomerRevocations({guard,client,binding:selected.binding,allowed:customerRevocationAllowed,current,limit:1});
   }catch{/* Revocations remain retained for a later authorized cycle. */}
  };
  // Held scheduling is separate from all transport and recovery flags.
  const customerPlanningAllowed=()=>testServiceBuild&&IS_PRODUCTION&&listenHost==='127.0.0.1'&&process.platform==='win32'&&installedBackupMode()&&customerEmailHeldStaging()&&process.env.ARS_CUSTOMER_EMAIL_STAGING_PLANNING==='true'&&!recoveryColdStart&&backgroundAllowed();
  const planCustomerEmail=createCustomerEmailPlanningStage({
   allowed:customerPlanningAllowed,
   shops:async()=>(db.settings.shopProfiles||[]).map(s=>s.id),
   readDay:async()=>(await pool.query("SELECT (NOW() AT TIME ZONE 'Asia/Colombo')::date::text AS day")).rows[0]?.day,
   planReminders:(shopId:string,allowed:()=>boolean)=>prepareHeldCustomerReminders(pool,shopId,receivableAging,allowed),
   nextStatement:(shopId:string,cursor:string|null,day:string)=>nextHeldStatementCustomer(pool,shopId,cursor,day),
   planStatement:(shopId:string,customerId:string,allowed:()=>boolean)=>prepareHeldMonthlyCustomerStatement(pool,shopId,customerId,allowed)
  });
  // Staging delivery remains explicitly disabled by default. Reuse the
  // operational writer lifecycle and protected native credential binding.
  const customerDeliveryAllowed=()=>customerRecoveryAllowed()&&(invoiceTest()||(managedMailDeliveryAllowed()&&process.env.ARS_CUSTOMER_EMAIL_STAGING_DELIVERY==='true'))&&pendingMutationRequests===0&&!manualBackupRunning;
  const customerOwnerRow=async()=>(await pool.query("SELECT o.revision,o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND o.transport='managed'")).rows[0];
  const customerOwnerFingerprint=(r:any)=>r?JSON.stringify([String(r.revision),String(r.user_id),new Date(r.user_created_at).toISOString(),String(r.email)]):null;
  const productionAllowed=()=>!managedRegistrationBusy&&productionInvoicesReady()&&listenHost==='127.0.0.1'&&backgroundAllowed()&&pendingMutationRequests===0&&!manualBackupRunning;
  const deliverCustomerEmail=invoiceProfile?productionInvoiceCycle({
   db:pool,scope:invoiceProfile.scope,allowed:productionAllowed,
   shops:async()=>db.settings.shopProfiles||[],
   currentShop:(shop:any)=>(db.settings.shopProfiles||[]).find(s=>s.id===shop.id),
   logo:(shop:any)=>resolvePrintableLogoBuffer(shop.logoUrl||''),
   openContext:async()=>{
    if(!productionAllowed())return null;
    const readOwner=()=>readProductionInvoiceOwner(pool,invoiceProfile.scope);
    const row=await readOwner();
    if(!row||String(row.revision)!==invoiceProfile.scope.originalOwnerRevision)return null;
    const database=await activeBackupIdentity(),owner=customerOwnerFingerprint(row),databaseKey=JSON.stringify(database);
    const current=async()=>productionAllowed()&&customerOwnerFingerprint(await readOwner())===owner&&
     JSON.stringify(await activeBackupIdentity())===databaseKey&&productionAllowed();
    if(!await current())return null;
    const store=createWindowsAccountCredentialStore(process.cwd());
    const client=createManagedMailClient({origin:invoiceProfile.origin,store,renewalAllowed:productionAllowed});
    const selected=await openProductionInvoices({root:runtimePaths.root,profile:invoiceProfile,store,client,stillCurrent:current,
     workDue:()=>productionInvoiceWorkDue(pool,invoiceProfile.scope.setupId),
     owner:{revision:String(row.revision),userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),
      email:String(row.email),role:'Super Admin',enabled:true,verified:true},database});
    if(!selected||!await current())return null;
    const guard=selected.guard;
    return {identity:JSON.stringify([owner,databaseKey,invoiceProfile.scope.setupId]),ownerRevision:String(row.revision),
     current,guard,client,binding:selected.binding};
   }
  }):createCustomerEmailRuntimeStage({
   allowed:customerDeliveryAllowed,
   shops:async()=>db.settings.shopProfiles||[],
   openContext:async()=>{
    if(!customerDeliveryAllowed())return null;
    const row=await customerOwnerRow();
    if(!row||!customerDeliveryAllowed())return null;
    const database=await activeBackupIdentity(),owner=customerOwnerFingerprint(row),databaseKey=JSON.stringify(database);
    const guard=await openCustomerDeliveryGuard(runtimePaths.root,String(row.revision),database);
    if(!guard||!customerDeliveryAllowed())return null;
    const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||''),store=createWindowsAccountCredentialStore(process.cwd()),client=createManagedMailClient({origin,store,renewalAllowed:customerDeliveryAllowed});
    const selected=await createManagedMailBindingStore({root:runtimePaths.root,origin,store,client}).open({owner:{revision:String(row.revision),userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),email:String(row.email),role:'Super Admin',enabled:true,verified:true},database});
    if(!selected||!customerDeliveryAllowed())return null;
    const testProfile=installedTestOwnerProfile();
    if(testProfile&&(!testProfile.selected({...row,transport:'managed'})||!testProfile.bound(selected.binding)))return null;
    const current=async()=>customerDeliveryAllowed()&&customerOwnerFingerprint(await customerOwnerRow())===owner&&JSON.stringify(await activeBackupIdentity())===databaseKey&&customerDeliveryAllowed();
    if(!await current())return null;
    return {identity:JSON.stringify([owner,databaseKey,selected.binding.ownerId,selected.binding.installationId]),current,guard,client,binding:selected.binding};
   },
   recover:(shopId:string)=>recoverInterruptedCustomerDelivery(pool,shopId),
   syncRevocations:(context:any,allowed:()=>boolean)=>syncCustomerRevocations({guard:context.guard,client:context.client,binding:context.binding,allowed,current:context.current,limit:1}),
   run:async({context,shop,guard,allowed}:any)=>{
    const profile=(db.settings.shopProfiles||[]).find(s=>s.id===shop.id);
    if(!profile||!allowed())return 'paused';
    const snapshot=JSON.stringify(profile),profileCurrent=()=>allowed()&&JSON.stringify((db.settings.shopProfiles||[]).find(s=>s.id===shop.id))===snapshot;
    const adapter=createCustomerFinancialAdapter({client:context.client,binding:context.binding,shop:profile});
    const delivery=await runCustomerEmailWorker({invoiceOnly:invoiceTest(),db:pool,shop:profile,allowed:profileCurrent,guard,prepare:(job:any)=>prepareCustomerInvoiceOrReceipt(pool,job.id,profile,resolvePrintableLogoBuffer(profile.logoUrl||''),invoiceTest()),inspect:adapter.inspect,submit:adapter.submit});
    const linksAllowed=()=>profileCurrent()&&signupInvoiceApproved()&&context.guard.installationRevision===testMailSetup?.id();
    if(linksAllowed())await processInvoiceLink({db:pool,shopId:shop.id,context,allowed:linksAllowed}).catch(()=>undefined);
    return delivery;
   }
  });
  let lastDigestAttempt=0;
  const queueOwnerDigest=async()=>{
    if(!IS_PRODUCTION||listenHost!=='127.0.0.1'||!backgroundAllowed()||recoveryColdStart||Date.now()-lastDigestAttempt<15*60*1000)return;
    lastDigestAttempt=Date.now();
    const health=await inspectDriveBackupHealth(backupRoot);
    if(!backgroundAllowed())return;
    await queueDailyBusinessDigests(pool,db.settings.shopProfiles||[],health,backgroundAllowed);
  };
  // Observe authoritative internal status, not user-submitted email content.
  // Alert production is independently gated by the original SMTP owner binding.
  let lastSystemNotificationAttempt=0;
  const queueSystemNotifications=async()=>{
   if(!IS_PRODUCTION||listenHost!=='127.0.0.1'||!installedBackupMode()||!backgroundAllowed()||recoveryColdStart||managedMailStagingSelected()||Date.now()-lastSystemNotificationAttempt<15*60*1000)return;
   lastSystemNotificationAttempt=Date.now();
   if(!recoveryConfig())return;
   const owner=(await pool.query("SELECT o.revision FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND o.transport='smtp' AND o.verified_at IS NOT NULL")).rows[0];
   if(!owner||!await currentEmailDeliveryGuard(owner.revision)||!backgroundAllowed())return;
   const day=reportDay(new Date());
   const cloudScheduled=await readInstalledCloudSchedule();
   const cloud=cloudScheduled?await inspectDriveBackupHealth(backupRoot):null;
   const events=observedSystemEvents({day,local:dailyLocalStatus,cloud,cloudScheduled,update:desktopUpdateMonitor?.details(),download:desktopUpdateDownload?.status()});
   const recovered=(await pool.query("SELECT EXISTS(SELECT 1 FROM password_recovery_audit a JOIN ars_business_email_owner o ON o.user_id=a.user_id JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin' WHERE o.id='owner' AND o.enabled AND o.transport='smtp' AND a.event IN ('completed','offline_completed') AND a.created_at>=o.verified_at AND a.created_at<=NOW() AND (a.created_at AT TIME ZONE 'Asia/Colombo')::date=$1::date) AS present",[day])).rows[0];
   if(recovered?.present===true)events.push({kind:'password-recovery-completed',day});
   for(const event of events){if(!backgroundAllowed())return;await enqueueSystemNotification(pool,event);}
  };
  let nextProofCheck=0;
  const refreshOwnerProof=async()=>{
    const revision=testMailSetup?.id();
    const allowed=()=>!!revision&&testMailSetup?.signup()===true&&testMailSetup?.id()===revision&&
      !managedRegistrationBusy&&!recoveryColdStart&&installedBackupMode()&&backgroundAllowed()&&backupChangeObservationAllowed();
    if(!revision||!allowed()||performance.now()<nextProofCheck)return;
    nextProofCheck=performance.now()+60000;
    try{
      const row=(await pool.query(`SELECT o.user_id,o.user_created_at,o.email FROM ars_business_email_owner o
        JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email AND u.role='Super Admin'
        WHERE o.id='owner' AND o.enabled AND o.transport='managed' AND o.revision=$1`,[revision])).rows[0];
      if(!row){reviewedInvoices=null;return;}
      if(!allowed())return;
      const origin=String(process.env.ARS_MANAGED_MAIL_ORIGIN||''),store=createWindowsAccountCredentialStore(process.cwd());
      const client=createManagedMailClient({origin,store,renewalAllowed:allowed});
      const bindings=createManagedMailBindingStore({root:runtimePaths.root,origin,store,client});
      const selected=await bindings.open({owner:{revision,userId:String(row.user_id),userCreatedAt:new Date(row.user_created_at).toISOString(),
        email:String(row.email),role:'Super Admin',enabled:true,verified:true},database:await activeBackupIdentity()});
      if(!allowed())return;
      if(!selected||selected.binding.installationId!==revision||selected.binding.ownerId!=='self_'+revision)throw Error('Owner binding unavailable.');
      const result=await client.renewOwnerProof(selected.binding);
      if(!allowed())return;
      if(!('expiresAt' in result)||typeof result.expiresAt!=='number')throw Error('Owner status unavailable.');
      proofHealth={revision,state:result.state,expiresAt:result.expiresAt,checkedAt:Date.now()};
      nextProofCheck=performance.now()+(result.state==='current'?24:1)*3600000;
      if(await openCustomerDeliveryGuard(runtimePaths.root,revision,await activeBackupIdentity())&&allowed()){
        const invoice=await client.invoiceReview(selected.binding);
        if(!allowed())return;
        reviewedInvoices={revision,state:invoice.state,checkedAt:performance.now()};
        if(invoice.state!=='approved')nextProofCheck=performance.now()+15*60000;
      }else if(allowed())reviewedInvoices=null;
    }catch{
      // A relay interruption must never turn into a failed database activity.
      nextProofCheck=performance.now()+15*60000;
      reviewedInvoices=null;
      proofHealth={revision,state:'unavailable',checkedAt:Date.now()};
    }
  };
  const observedBackgroundStage=(name:string,work:()=>Promise<unknown>)=>async()=>{
    desktopCheckpoint?.setBackgroundStage(name);
    const scope=backgroundCompletion?{cycle:backgroundCompletion,name,open:true,wakeRead:false}:undefined;
    try{return await (scope?stageScope.run(scope,work):work());}
    catch(error){desktopCheckpoint?.recordDiagnostic('background-stage-failed');throw error;}
    finally{if(scope)scope.open=false;desktopCheckpoint?.setBackgroundStage(null);}
  };
  let reportWork:Promise<void>|null=null;
  let deferredReport=false;
  const reportTick=()=>{
    // Avoid starting a scheduled write during an outstanding writer probe.
    if(desktopCheckpoint&&singleWriterLease&&singleFlightWriterRead.pending(singleWriterLease)){
      if(!deferredReport&&!shutdownRequested){
        deferredReport=true;
        setTimeout(()=>{try{if(!shutdownRequested)reportTick();}finally{deferredReport=false;}},750).unref();
      }
      return;
    }
    if(nativeCoordinator||!recoveryBusinessAllowed()||!backgroundAllowed()||reportWork)return;
    if(!desktopBackgroundCycleAllowed({registeredDesktop:!!desktopCheckpoint,pendingMutationRequests,manualBackupRunning,poolTotalCount:pool.totalCount,poolIdleCount:pool.idleCount,poolWaitingCount:pool.waitingCount}))return;
    startOperationalDesktopServices();
    let finish: ((ok?:boolean)=>void)|undefined;
    try{finish=beginDesktopActivity('background');}catch{return;}
    let settled=true;
    writerActivityEpoch++;backgroundMutationActive=true;
    const cycleEpoch=writerActivityEpoch;
    settledBackgroundEpoch=undefined;
    const completion=desktopCheckpoint?createBackgroundCompletion(cycleEpoch):undefined;
    backgroundCompletion=completion;
    let deferredLookup=false;
    const scheduledReports=async()=>{
      const ready=await runOutstandingSchedules(pool,()=>backgroundAllowed()&&quietBetweenStages());
      if(ready===false)deferredLookup=true;
    };
    reportWork=runOperationalStages(backgroundAllowed,[observedBackgroundStage('outstanding-schedules',scheduledReports),observedBackgroundStage('local-backup',()=>dailyInstalledLocalBackup()),observedBackgroundStage('cloud-backup',()=>dailyInstalledCloudBackup()),observedBackgroundStage('whatsapp-reminders',()=>runWhatsAppReminders(pool,backgroundAllowed)),observedBackgroundStage('owner-digest',queueOwnerDigest),observedBackgroundStage('system-notifications',queueSystemNotifications),observedBackgroundStage('invoice-email',deliverInvoiceEmail),observedBackgroundStage('customer-email-recovery',recoverCustomerEmail),observedBackgroundStage('customer-consent-revocation',syncHostedCustomerRevocations),observedBackgroundStage('customer-email-planning',planCustomerEmail),observedBackgroundStage('customer-email-delivery',deliverCustomerEmail),observedBackgroundStage('owner-proof',refreshOwnerProof)],()=>!deferredLookup&&quietBetweenStages())
      .then(()=>undefined).catch(e=>{settled=false;console.error('Outstanding schedule failed',e);})
      .finally(()=>{
        reportWork=null;backgroundMutationActive=false;finish?.(settled);
        if(finish&&settled&&cycleEpoch===writerActivityEpoch&&databaseWriteHealthy&&
           !interruptedWriteRequiresReview&&!shutdownRequested)
          settledBackgroundEpoch=cycleEpoch;
        completion?.finish(settledBackgroundEpoch===cycleEpoch);
        // Settle the previous stage before checking a stale writer, so a
        // completed background task does not masquerade as an active write.
        if(!settled||shutdownRequested||interruptedWriteRequiresReview)return;
        if(deferredLookup&&desktopCheckpoint&&singleWriterLease){void verifyWriterRead(singleWriterLease,true);return;}
        if(registeredDesktopNeedsWriterCheck()&&singleWriterLease){void verifyWriterRead(singleWriterLease,true);return;}
        if(desktopUpdateMonitor&&automaticDesktopUpdate?.takeDeferredCheck(desktopUpdateMonitor.details())){
          void desktopUpdateMonitor.checkNow();
        }
      });
  };
  const outstandingReportTimer=setInterval(reportTick,60000);
  outstandingReportTimer.unref();
  // Allow the managed Windows desktop to establish readiness and load its
  // initial screen before competing with scheduled backup/report work.
  const initialDesktopReportTimer=desktopCheckpoint?setTimeout(reportTick,DESKTOP_BACKGROUND_INITIAL_DELAY_MS):null;
  initialDesktopReportTimer?.unref();
  if(!initialDesktopReportTimer)reportTick();
  const shutdown = (signal: string, incidentDigest?: string) => {
    if (shutdownRequested) return;
    shutdownRequested = true;
    desktopUpdateMonitor?.stop();
    const downloadStopped=desktopUpdateDownload?.stop();
    clearInterval(outstandingReportTimer);
    if(initialDesktopReportTimer)clearTimeout(initialDesktopReportTimer);
    console.log(`${signal} received. Rejecting new requests and closing application listener.`);
    // A slow request is not permission to terminate the process during business operations.
    const warning = setTimeout(() => {
      console.error('Graceful shutdown is still pending. Do not force-stop PostgreSQL or start another application instance.');
    }, SHUTDOWN_WARNING_MS);
    server.close(async (closeError) => {
      if (closeError) {
        clearTimeout(warning);
        console.error('HTTP shutdown failed; application remains in maintenance mode.', closeError);
        process.exitCode = 1;
        return;
      }
      try {
        await writeQueue;
        await reportWork;
        await downloadStopped;
        // Drain the existing same-session check before releasing its lease.
        // The quarantine path must remain independent of ordinary close.
        if(!incidentDigest&&desktopCheckpoint&&singleWriterLease){
          await singleFlightWriterRead.waitForPending(singleWriterLease);
        }
        if (incidentDigest) {
          // A distinct quarantine exit is never a successful maintenance handoff.
          await drainIncidentSession(runtimePaths.root,process.pid,incidentDigest,{
            drainPool:()=>pool.end(),
            closeWriter:async()=>{
              stopWriterLeaseWatchdog();
              await writerContinuity.close();
              const client=singleWriterLease;
              if(client)await client.end();
              singleWriterLease=null;startupGateHeld=false;
            }
          });
          console.error('Database sessions drained for incident review. Incident retained; startup remains blocked.');
          process.exit(INCIDENT_DRAIN_EXIT);
        }
        if (interruptedWriteRequiresReview) {
          // Keep the writer lease and pool alive; a closed socket is not proof
          // that the transaction settled. No successful maintenance handoff.
          console.error('Shutdown blocked: an interrupted write requires operator reconciliation. Do not stop PostgreSQL or activate an update.');
          process.exitCode = 1;
          return;
        }
        await pool.end();
        if (interruptedWriteRequiresReview) throw new Error('Writer loss during pool drain requires reconciliation.');
        await writerContinuity.close();
        if(interruptedWriteRequiresReview)throw Error('Writer loss during continuity shutdown requires reconciliation.');
        await releaseSingleWriterLease();
        if(desktopCheckpoint&&!desktopCheckpoint.finishShutdown(databaseWriteHealthy&&!interruptedWriteRequiresReview)){
          // The database was closed, but ordinary shutdown is not proven.
          // Preserve the managed instance/checkpoint for the restart reviewer.
          console.error('Database sessions closed; durable desktop shutdown evidence not verified.');
          process.exit(1);
        }
        console.log('Application listener and PostgreSQL pool closed.');
        process.exit(0);
      } catch (error) {
        console.error('Database shutdown failed; maintenance remains unverified:', error);
        process.exitCode = 1;
      } finally {
        clearTimeout(warning);
      }
    });
    server.closeIdleConnections();
  };

  // Windows desktop launcher may opt into a private, per-process control channel.
  // No HTTP route, no browser-accessible token, and no remote listener.
  const controlPath = process.env.ARS_DESKTOP_SHUTDOWN_PIPE;
  if (process.platform === 'win32' && controlPath && /^\\\\\.\\pipe\\ars-pos-[a-f0-9]{32}$/.test(controlPath) && listenHost === '127.0.0.1') {
    const controlSecret = process.env.ARS_DESKTOP_SHUTDOWN_SECRET || '';
    if (!/^[a-f0-9]{64}$/.test(controlSecret)) throw new Error('Invalid desktop shutdown secret.');
    const { createServer: createControlServer } = await import('node:net');
    const { timingSafeEqual } = await import('node:crypto');
    const control = createControlServer(socket => {
      let received = '';
      let handled=false;
      socket.setTimeout(3000, () => socket.destroy());
      socket.on('error', () => socket.destroy());
      socket.on('data', chunk => {
        if(handled)return socket.destroy();
        received += chunk.toString('utf8');
        if (received.length > 80) return socket.destroy();
        if (!received.endsWith('\n')) return;
        handled=true;
        const [token,action,...extra] = received.slice(0, -1).split(':');
        if (extra.length||!/^[a-f0-9]{64}$/.test(token) || !timingSafeEqual(Buffer.from(token), Buffer.from(controlSecret))) return socket.destroy();
        if(action==='INCIDENT_DRAIN'){
          if(!interruptedWriteRequiresReview||shutdownRequested||nativeCoordinator)return socket.end('REVIEW_REQUIRED\n');
          void inspectWriterLoss(runtimePaths.root).then(incident=>{
            if(incident.state!=='reconciliation-required'||!('pid' in incident)||incident.pid!==process.pid||!('incidentDigest' in incident)||typeof incident.incidentDigest!=='string'||!/^[a-f0-9]{64}$/.test(incident.incidentDigest)||shutdownRequested)return socket.end('REVIEW_REQUIRED\n');
            const incidentDigest=incident.incidentDigest;
            socket.end('INCIDENT_DRAIN_REQUESTED\n',()=>{
              control.close();
              shutdown('Desktop incident review',incidentDigest);
            });
          }).catch(()=>socket.destroy());
          return;
        }
        if(action!==undefined)return socket.destroy();
        if (interruptedWriteRequiresReview) return socket.end('REVIEW_REQUIRED\n');
        socket.end('SHUTDOWN_REQUESTED\n', () => {
          control.close();
          shutdown('Desktop maintenance');
        });
      });
    });
    control.on('error', error => console.error('Desktop shutdown channel unavailable:', error.message));
    control.listen(controlPath);
  }

  // Mint desktop uses a same-user, incident-bound file request; no process signals,
  // HTTP authorization, force-stop, or normal-maintenance handoff.
  if(process.platform==='linux'&&IS_PRODUCTION&&listenHost==='127.0.0.1'&&!nativeCoordinator){
    const state=path.join(homedir(),'.local','share','ars-hardware');
    let checkingDrain=false;
    const timer=setInterval(async()=>{
      if(checkingDrain||shutdownRequested||!interruptedWriteRequiresReview)return;
      checkingDrain=true;
      try{
        const request=await inspectIncidentDrainRequest(state,process.cwd(),runtimePaths.root,process.pid);
        if(request&&interruptedWriteRequiresReview&&!shutdownRequested){
          clearInterval(timer);
          shutdown('Mint desktop incident review',request.incidentDigest);
        }
      }catch(error){console.error('Incident drain request rejected; protection retained.');}
      finally{checkingDrain=false;}
    },2000);
    timer.unref();
  }
  // Repeated signals must not bypass the in-progress shutdown.
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// A registered desktop must not keep accepting business writes after an
// unhandled runtime failure. Record fixed categories, retain the checkpoint
// and quarantine; never infer that the interrupted work was settled.
process.on('unhandledRejection', (error) => {
  if(desktopCheckpoint){
    desktopCheckpoint.recordDiagnostic('unhandled-rejection');
    desktopCheckpointFailure(error);
  }else console.error('Unhandled promise rejection:', error);
});

// Fatal errors cannot resume in this process. Preserve an already settled
// checkpoint only when it still agrees with the live counters and disk.
// Exit 74 is a UI retry hint only. Ordinary startup must independently
// exclude the old writer, inspect the checkpoint and verify the database.
function canExitFromSettledDesktop(){
  try{
    if(!desktopCheckpoint||!singleWriterLease||!databaseWriteHealthy||interruptedWriteRequiresReview||
       shutdownRequested||startupGateHeld||nativeCoordinator||recoveryColdStart||continuityIncident||
       writerHeartbeatRetrying||singleFlightWriterRead.pending(singleWriterLease)||idleProjectionRunning||
       pendingMutationRequests!==0||backgroundMutationActive||manualBackupRunning||
       pool.waitingCount!==0||pool.totalCount!==pool.idleCount)return false;
    assertOrdinaryStartupAllowed();
    assertNoWriterLoss(runtimePaths.root);
    return desktopCheckpoint.peekSettledCheckpoint()?.pid===process.pid;
  }catch{return false;}
}

process.on('uncaughtException', (error) => {
  if(desktopCheckpoint){
    if(desktopCheckpoint.recordDiagnostic('uncaught-exception')&&canExitFromSettledDesktop()){
      databaseWriteHealthy=false;
      shutdownRequested=true;
      return process.exit(74);
    }
    desktopCheckpointFailure(error);
  }else console.error('Uncaught exception:', error);
});

startServer().catch(async (error) => {
  console.error('Server startup failed:', error);
  try {
    await writerContinuity.close();
    await pool.end();
    await releaseSingleWriterLease();
  } catch (shutdownError) {
    console.error('Cleanup after failed startup failed:', shutdownError);
  }
  process.exit(1);
});
