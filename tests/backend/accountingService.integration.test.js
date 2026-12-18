import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import databaseModule from '../../electron/database.cjs';
import authService from '../../electron/services/authService.cjs';
import categoryService from '../../electron/services/categoryService.cjs';
import productService from '../../electron/services/productService.cjs';
import inventoryService from '../../electron/services/inventoryService.cjs';
import salesService from '../../electron/services/salesService.cjs';
import accountingService from '../../electron/services/accountingService.cjs';

const { openDatabase, SCHEMA_VERSION } = databaseModule;
const { createInitialAdmin } = authService;
const { createCategory } = categoryService;
const { createProduct } = productService;
const { createInventoryEntryDraft, postInventoryDocument } = inventoryService;
const { createSalesDraft, postSalesDocument } = salesService;
const {
  createCustomAccount,
  createFinancialVoucher,
  createMoneyLocation,
  getAccounts,
  getFinancialReports,
  getDashboardData,
  getJournalEntries,
  getMoneyLocations,
  getMoneyLocationLedger,
  getOverview,
  reverseJournalEntry,
} = accountingService;

const adminInput = {
  displayName: 'مدیر آزمایشی',
  username: 'financeadmin',
  password: 'TestPassword123!',
  confirmPassword: 'TestPassword123!',
};

let temporaryDirectory;
let database;
let admin;

beforeEach(() => {
  temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'hesabyar-finance-test-'));
  database = openDatabase(path.join(temporaryDirectory, 'hesabyar-test.sqlite'));
  admin = createInitialAdmin(database, adminInput).user;
});

afterEach(() => {
  if (database) {
    database.close();
    database = null;
  }
  if (temporaryDirectory) {
    rmSync(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

function normalizePartyName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u200c\u200d]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function addParty({ id, code, name, role }) {
  const createdAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO parties (
      id, party_code, party_type, name, normalized_name,
      system_code, is_active, created_at, created_by_user_id
    ) VALUES (?, ?, 'person', ?, ?, NULL, 1, ?, ?)
  `).run(id, code, name, normalizePartyName(name), createdAt, admin.id);
  database.prepare(`
    INSERT INTO party_role_assignments (
      id, party_id, role_code, is_active, created_at, created_by_user_id
    ) VALUES (?, ?, ?, 1, ?, ?)
  `).run(`${id}-role`, id, role, createdAt, admin.id);
}

function addExchangeRate(id, date, rate) {
  const createdAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO exchange_rates (
      id, from_currency_code, to_currency_code,
      rate_num, rate_den, effective_at, source, note,
      created_at, created_by_user_id
    ) VALUES (?, 'USD', 'AFN', ?, 1, ?, 'integration-test', NULL, ?, ?)
  `).run(id, rate, `${date}T00:00:00.000Z`, createdAt, admin.id);
}

function createTestProduct(name = 'کالای آزمون') {
  const category = createCategory(database, admin, {
    name: `دسته ${name}`,
    description: 'دسته آزمایش حسابداری',
  });
  const baseUnit = database.prepare(`
    SELECT id FROM units WHERE code = 'KG' AND is_active = 1 LIMIT 1
  `).get();
  const product = createProduct(database, admin, {
    name,
    categoryId: category.id,
    baseUnitId: baseUnit.id,
    unitOptions: [],
    prices: [{
      unitId: baseUnit.id,
      currencyCode: 'AFN',
      priceType: 'purchase',
      unitPrice: '10',
    }],
  });
  return {
    product,
    productUnitId: product.units.find((unit) => unit.isBaseUnit).productUnitId,
  };
}

describe('موتور حسابداری یکپارچه', () => {

  it('روند ماهانه داشبورد را بر اساس مرز ماه‌های شمسی افغانستان گروه‌بندی می‌کند', () => {
    const incomeAccount = createCustomAccount(database, admin, {
      accountType: 'revenue',
      name: 'درآمد آزمون تقویم شمسی',
    });
    const cash = getMoneyLocations(database, admin)[0];

    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-03-20',
      moneyLocationId: cash.id,
      amount: '1000',
      memo: 'تأمین وجه آزمون تقویم',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'income',
      entryDate: '2026-03-21',
      moneyLocationId: cash.id,
      categoryAccountId: incomeAccount.id,
      amount: '100',
      memo: 'درآمد اول حمل',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'income',
      entryDate: '2026-04-21',
      moneyLocationId: cash.id,
      categoryAccountId: incomeAccount.id,
      amount: '200',
      memo: 'درآمد اول ثور',
    });

    const dashboard = getDashboardData(database, admin, {
      fromDate: '2026-03-21',
      toDate: '2026-04-21',
      groupBy: 'month',
    });

    expect(dashboard.trends.points.map((point) => point.bucketStart)).toEqual([
      '2026-03-21',
      '2026-04-21',
    ]);
    expect(dashboard.trends.points.map((point) => point.revenue)).toEqual([100, 200]);
  });

  it('پایگاه داده نسخه ۲ را بدون حذف اطلاعات تا آخرین نسخه مهاجرت می‌دهد', () => {
    // ستون‌های نسخه‌های ۵ و ۶ حذف می‌شوند تا هر دو مهاجرت افزایشی آزمایش شوند.
    database.exec('ALTER TABLE journal_entries DROP COLUMN loan_id');
    database.exec('ALTER TABLE journal_entries DROP COLUMN loan_due_date');

    // پایگاه داده آماده‌شده را از نظر ساختار داده به شکل یک نصب نسخه ۲ شبیه‌سازی می‌کنیم.
    database.prepare(`
      DELETE FROM account_mappings
      WHERE mapping_key IN (
        'short_term_loan_receivable',
        'long_term_loan_receivable',
        'short_term_loans',
        'long_term_loans'
      )
    `).run();

    // در نسخه ۲ نقش‌های ویژه قرض هنوز وجود نداشتند؛ محدودیت حذف فقط در fixture برداشته می‌شود.
    database.exec('DROP TRIGGER IF EXISTS prevent_party_role_delete');
    database.prepare(`
      DELETE FROM party_roles
      WHERE role_code IN ('loan_lender', 'loan_borrower')
    `).run();

    // حساب‌های سیستمی در شبیه‌سازی نسخه ۲ هم باقی می‌مانند.
    database.exec('PRAGMA user_version = 2');
    database.close();
    database = openDatabase(path.join(temporaryDirectory, 'hesabyar-test.sqlite'));

    const version = Number(database.prepare('PRAGMA user_version').get().user_version);
    const accountCount = Number(database.prepare('SELECT COUNT(*) AS count FROM chart_of_accounts').get().count);
    const mainCash = getMoneyLocations(database, admin).find((item) => item.id === 'money-location-main-afn');
    const publicSupplier = database.prepare(`
      SELECT party.id
      FROM parties AS party
      JOIN party_role_assignments AS assignment ON assignment.party_id = party.id
      WHERE party.id = 'system-party-public-supplier'
        AND assignment.role_code = 'supplier'
        AND assignment.is_active = 1
    `).get();

    expect(version).toBe(SCHEMA_VERSION);
    const inventoryColumns = database.prepare('PRAGMA table_info(inventory_documents)').all();
    expect(inventoryColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
      'payment_amount_scaled',
      'payment_currency_code',
      'money_location_id',
      'payment_account_id',
      'payment_exchange_rate_num',
      'payment_exchange_rate_den',
      'payment_base_amount_scaled',
      'has_outstanding_balance',
    ]));
    expect(database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inventory_document_charges'"
    ).get()?.name).toBe('inventory_document_charges');
    const journalColumns = database.prepare('PRAGMA table_info(journal_entries)').all();
    expect(journalColumns.some((column) => column.name === 'loan_due_date')).toBe(true);
    expect(journalColumns.some((column) => column.name === 'loan_id')).toBe(true);
    expect(database.prepare("SELECT role_name FROM party_roles WHERE role_code = 'loan_lender'").get()?.role_name).toBe('قرض‌دهنده');
    expect(database.prepare("SELECT role_name FROM party_roles WHERE role_code = 'loan_borrower'").get()?.role_name).toBe('قرض‌گیرنده');
    expect(database.prepare('SELECT id FROM chart_of_accounts WHERE code = ?').get('1109')?.id).toBe('account-1109');
    expect(database.prepare('SELECT id FROM chart_of_accounts WHERE code = ?').get('1203')?.id).toBe('account-1203');
    expect(database.prepare('SELECT account_id FROM account_mappings WHERE mapping_key = ?').get('short_term_loans')?.account_id).toBe('account-2106');
    expect(database.prepare('SELECT account_id FROM account_mappings WHERE mapping_key = ?').get('long_term_loans')?.account_id).toBe('account-2201');
    expect(database.prepare('SELECT account_id FROM account_mappings WHERE mapping_key = ?').get('short_term_loan_receivable')?.account_id).toBe('account-1109');
    expect(database.prepare('SELECT account_id FROM account_mappings WHERE mapping_key = ?').get('long_term_loan_receivable')?.account_id).toBe('account-1203');
    expect(accountCount).toBeGreaterThanOrEqual(60);
    expect(mainCash).toMatchObject({ name: 'صندوق اصلی', currencyCode: 'AFN' });
    expect(publicSupplier?.id).toBe('system-party-public-supplier');
  });

  it('مهاجرت نسخه ۷ تا آخرین نسخه را بدون تغییر اسناد ثبت‌شده و لغوشده انجام می‌دهد', () => {
    const now = new Date().toISOString();
    const insertLegacyDocument = database.prepare(`
      INSERT INTO inventory_documents (
        id,
        document_number,
        document_type,
        document_date,
        status,
        payment_amount_scaled,
        payment_currency_code,
        money_location_id,
        created_at,
        created_by_user_id,
        posted_at,
        posted_by_user_id,
        cancelled_at,
        cancelled_by_user_id
      ) VALUES (
        ?, ?, 'purchase', '2026-12-15', ?,
        10000000, 'AFN', 'money-location-main-afn',
        ?, ?, ?, ?, ?, ?
      )
    `);

    insertLegacyDocument.run(
      'migration-v8-draft',
      'MIG-V8-DRAFT',
      'draft',
      now,
      admin.id,
      null,
      null,
      null,
      null
    );
    insertLegacyDocument.run(
      'migration-v8-posted',
      'MIG-V8-POSTED',
      'posted',
      now,
      admin.id,
      now,
      admin.id,
      null,
      null
    );
    insertLegacyDocument.run(
      'migration-v8-cancelled',
      'MIG-V8-CANCELLED',
      'cancelled',
      now,
      admin.id,
      null,
      null,
      now,
      admin.id
    );

    // دادهٔ قدیمی نسخه ۷ پس از مهاجرت قبلی، مانده باز را فقط برای پیش‌نویس مشخص می‌کند.
    database.prepare(`
      UPDATE inventory_documents
      SET has_outstanding_balance = 1
      WHERE id = 'migration-v8-draft'
    `).run();

    // شبیه‌سازی دیتابیس نسخه ۷؛ مهاجرت‌های پس از آن باید اسناد ثبت‌شده را دست‌نخورده بگذارند.
    database.exec('PRAGMA user_version = 7');
    database.close();
    database = openDatabase(path.join(temporaryDirectory, 'hesabyar-test.sqlite'));

    const migratedVersion = Number(
      database.prepare('PRAGMA user_version').get().user_version
    );
    const readPaymentFields = database.prepare(`
      SELECT
        status,
        payment_account_id,
        payment_exchange_rate_num,
        payment_exchange_rate_den,
        payment_base_amount_scaled,
        has_outstanding_balance
      FROM inventory_documents
      WHERE id = ?
    `);

    expect(migratedVersion).toBe(SCHEMA_VERSION);
    expect(readPaymentFields.get('migration-v8-draft')).toMatchObject({
      status: 'draft',
      payment_account_id: 'account-1101',
      payment_exchange_rate_num: 1,
      payment_exchange_rate_den: 1,
      payment_base_amount_scaled: 10000000,
      has_outstanding_balance: 1,
    });
    expect(readPaymentFields.get('migration-v8-posted')).toMatchObject({
      status: 'posted',
      payment_account_id: null,
      payment_exchange_rate_num: null,
      payment_exchange_rate_den: null,
      payment_base_amount_scaled: 0,
      has_outstanding_balance: 0,
    });
    expect(readPaymentFields.get('migration-v8-cancelled')).toMatchObject({
      status: 'cancelled',
      payment_account_id: null,
      payment_exchange_rate_num: null,
      payment_exchange_rate_den: null,
      payment_base_amount_scaled: 0,
      has_outstanding_balance: 0,
    });

    expect(() => database.prepare(`
      UPDATE inventory_documents
      SET notes = 'نباید تغییر کند'
      WHERE id = ?
    `).run('migration-v8-posted')).toThrow(
      'Posted or cancelled inventory documents are immutable.'
    );
  });

  it('سند هزینه را تراز می‌کند، مانده‌ها را محاسبه می‌کند و برگشت تکراری را نمی‌پذیرد', () => {
    const expenseAccount = createCustomAccount(database, admin, {
      accountType: 'expense',
      name: 'هزینه آزمایشی',
    });
    const cash = getMoneyLocations(database, admin)[0];

    expect(() => createFinancialVoucher(database, admin, {
      transactionType: 'expense',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      categoryAccountId: expenseAccount.id,
      amount: '10',
      memo: 'هزینه بدون موجودی',
    })).toThrow('موجودی');

    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      amount: '500',
      memo: 'تأمین وجه اولیه',
    });

    const expense = createFinancialVoucher(database, admin, {
      transactionType: 'expense',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      categoryAccountId: expenseAccount.id,
      amount: '125.50',
      memo: 'هزینه آزمایشی',
    });

    const beforeReverse = getOverview(database, admin);
    expect(beforeReverse.moneyAvailableBase).toBe(374.5);
    expect(beforeReverse.yearExpensesBase).toBe(125.5);

    const reversal = reverseJournalEntry(database, admin, expense.id, 'ثبت اشتباه');
    const afterReverse = getOverview(database, admin);
    const expenseBalance = getAccounts(database, admin).find((account) => account.id === expenseAccount.id);
    const entries = getJournalEntries(database, admin);

    expect(reversal.reversedEntryNumber).toBe(expense.entryNumber);
    expect(afterReverse.moneyAvailableBase).toBe(500);
    expect(afterReverse.yearExpensesBase).toBe(0);
    expect(expenseBalance.balanceBase).toBe(0);
    expect(entries.find((entry) => entry.id === expense.id).isReversed).toBe(true);
    expect(entries.find((entry) => entry.id === reversal.id).isReversal).toBe(true);
    expect(() => reverseJournalEntry(database, admin, expense.id, 'برگشت مجدد')).toThrow('قبلاً برگشت');

    const foreignKeyErrors = database.prepare('PRAGMA foreign_key_check').all();
    expect(foreignKeyErrors).toHaveLength(0);
  });

  it('قرض دریافتی، قرض پرداخت‌شده و بازپرداخت‌ها را مستقل از درآمد و هزینه ثبت می‌کند', () => {
    addParty({ id: 'loan-lender', code: 'PTY-LOAN-01', name: 'قرض‌دهنده آزمون', role: 'loan_lender' });
    addParty({ id: 'loan-borrower', code: 'PTY-LOAN-02', name: 'قرض‌گیرنده آزمون', role: 'loan_borrower' });
    addParty({ id: 'loan-wrong-role', code: 'PTY-LOAN-03', name: 'مشتری بدون نقش قرض', role: 'customer' });
    const cash = getMoneyLocations(database, admin)[0];

    expect(() => createFinancialVoucher(database, admin, {
      transactionType: 'loan_received',
      dueDate: '2027-01-14',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'loan-wrong-role',
      amount: '10',
      memo: 'نقش اشتباه برای قرض',
    })).toThrow('نقش لازم را ندارد');

    expect(() => createFinancialVoucher(database, admin, {
      transactionType: 'loan_received',
      dueDate: '2027-01-14',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'system-party-public-customer',
      amount: '10',
      memo: 'مشتری عمومی نباید قرض‌دهنده باشد',
    })).toThrow('نقش لازم را ندارد');

    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      amount: '1000',
      memo: 'سرمایه اولیه آزمون قرض',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'loan_received',
      dueDate: '2027-01-14',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'loan-lender',
      amount: '300',
      memo: 'دریافت قرض اول',
    });
    const firstBorrowedLoanId = database.prepare(
      "SELECT loan_id FROM journal_entries WHERE memo = 'دریافت قرض اول'"
    ).get()?.loan_id;
    createFinancialVoucher(database, admin, {
      transactionType: 'loan_received',
      dueDate: '2027-01-14',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'loan-lender',
      amount: '80',
      memo: 'دریافت قرض دوم با همان سررسید',
    });
    const secondBorrowedLoanId = database.prepare(
      "SELECT loan_id FROM journal_entries WHERE memo = 'دریافت قرض دوم با همان سررسید'"
    ).get()?.loan_id;
    expect(firstBorrowedLoanId).toBeTruthy();
    expect(secondBorrowedLoanId).toBeTruthy();
    expect(firstBorrowedLoanId).not.toBe(secondBorrowedLoanId);

    createFinancialVoucher(database, admin, {
      transactionType: 'loan_repayment_made',
      loanId: firstBorrowedLoanId,
      loanDueDate: '2027-01-14',
      loanAccountCode: '2106',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'loan-lender',
      amount: '100',
      memo: 'بازپرداخت بخشی از قرض دریافتی',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'loan_given',
      dueDate: '2027-01-14',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'loan-borrower',
      amount: '200',
      memo: 'پرداخت قرض به طرف‌حساب',
    });
    const lentLoanId = database.prepare(
      "SELECT loan_id FROM journal_entries WHERE memo = 'پرداخت قرض به طرف‌حساب'"
    ).get()?.loan_id;
    createFinancialVoucher(database, admin, {
      transactionType: 'loan_repayment_received',
      loanId: lentLoanId,
      loanDueDate: '2027-01-14',
      loanAccountCode: '1109',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'loan-borrower',
      amount: '50',
      memo: 'دریافت بخشی از قرض پرداخت‌شده',
    });

    const dashboard = getDashboardData(database, admin, {
      fromDate: '2026-01-01',
      toDate: '2026-12-14',
      groupBy: 'month',
    });
    const borrowedAccount = getAccounts(database, admin).find((account) => account.code === '2106');
    const lentAccount = getAccounts(database, admin).find((account) => account.code === '1109');

    expect(borrowedAccount.balanceBase).toBe(280);
    expect(lentAccount.balanceBase).toBe(150);
    expect(dashboard.position.cash).toBe(1130);
    expect(dashboard.position.borrowedLoans).toBe(280);
    expect(dashboard.position.lentLoans).toBe(150);
    const openBorrowedLoans = dashboard.outstandingLoans.filter((loan) => loan.direction === 'borrowed');
    expect(openBorrowedLoans).toHaveLength(2);
    expect(openBorrowedLoans).toEqual(expect.arrayContaining([
      expect.objectContaining({
        loanId: firstBorrowedLoanId,
        accountCode: '2106',
        partyId: 'loan-lender',
        loanDueDate: '2027-01-14',
        balance: 200,
      }),
      expect.objectContaining({
        loanId: secondBorrowedLoanId,
        accountCode: '2106',
        partyId: 'loan-lender',
        loanDueDate: '2027-01-14',
        balance: 80,
      }),
    ]));
    expect(dashboard.outstandingLoans).toEqual(expect.arrayContaining([
      expect.objectContaining({
        direction: 'lent',
        accountCode: '1109',
        partyId: 'loan-borrower',
        loanDueDate: '2027-01-14',
        balance: 150,
      }),
    ]));
    expect(dashboard.performance.revenue).toBe(0);
    expect(dashboard.performance.expenses).toBe(0);
    expect(dashboard.balanceSheet.difference).toBe(0);
    expect(dashboard.transactionHistory.length).toBe(6);
    expect(dashboard.trends.points).toHaveLength(12);
  });

  it('انتقال بین صندوق و بانک مانده هر محل را تغییر می‌دهد، نه درآمد یا جریان نقدی خالص را', () => {
    const cash = getMoneyLocations(database, admin)[0];
    const bank = createMoneyLocation(database, admin, {
      name: 'بانک آزمون انتقال',
      locationType: 'bank',
      currencyCode: 'AFN',
      bankName: 'بانک آزمون',
    });

    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      amount: '500',
      memo: 'تأمین وجه آزمون انتقال',
    });

    const transfer = createFinancialVoucher(database, admin, {
      transactionType: 'transfer',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      destinationMoneyLocationId: bank.id,
      amount: '125',
      memo: 'انتقال وجه از صندوق به بانک',
    });

    const dashboard = getDashboardData(database, admin, {
      fromDate: '2026-01-01',
      toDate: '2026-12-14',
      groupBy: 'month',
    });
    const balances = getMoneyLocations(database, admin);
    const cashBalance = balances.find((item) => item.id === cash.id);
    const bankBalance = balances.find((item) => item.id === bank.id);
    const sourceLedger = getMoneyLocationLedger(database, admin, {
      moneyLocationId: cash.id,
      toDate: '2026-12-14',
    });
    const destinationLedger = getMoneyLocationLedger(database, admin, {
      moneyLocationId: bank.id,
      toDate: '2026-12-14',
    });

    expect(transfer.entryNumber).toBeTruthy();
    expect(cashBalance.balance).toBe(375);
    expect(bankBalance.balance).toBe(125);
    expect(dashboard.position.cash).toBe(500);
    expect(dashboard.performance.revenue).toBe(0);
    expect(dashboard.performance.expenses).toBe(0);
    expect(dashboard.cashFlow.inflow).toBe(500);
    expect(dashboard.cashFlow.outflow).toBe(0);
    expect(dashboard.trends.totals.cashInflow).toBe(500);
    expect(dashboard.trends.totals.cashOutflow).toBe(0);
    expect(sourceLedger.transactions.some((row) =>
      row.eventType === 'transfer' && row.side === 'credit'
    )).toBe(true);
    expect(destinationLedger.transactions.some((row) =>
      row.eventType === 'transfer' && row.side === 'debit'
    )).toBe(true);
    expect(dashboard.balanceSheet.difference).toBe(0);
  });

  it('مبلغ اضافه در وصول مشتری را بدون تأیید به پیش‌دریافت تبدیل نمی‌کند', () => {
    addParty({ id: 'customer-extra', code: 'CUS-EXTRA-01', name: 'مشتری اضافه‌پرداخت', role: 'customer' });
    const cash = getMoneyLocations(database, admin)[0];

    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      amount: '100',
      memo: 'تأمین وجه آزمون پیش‌دریافت',
    });

    expect(() => createFinancialVoucher(database, admin, {
      transactionType: 'customer_receipt',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'customer-extra',
      amount: '20',
      memo: 'دریافت بیشتر از طلب',
    })).toThrow('تأیید کن');

    createFinancialVoucher(database, admin, {
      transactionType: 'customer_receipt',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'customer-extra',
      amount: '20',
      memo: 'دریافت بیشتر از طلب با تأیید',
      confirmExcessAdvance: true,
    });

    const reports = getFinancialReports(database, admin, {
      fromDate: '2026-01-01',
      toDate: '2026-12-14',
    });
    expect(reports.partyBalances.find((row) => row.accountCode === '2102')?.balance).toBe(20);
  });

  it('پیش‌پرداخت تأمین‌کننده و پیش‌دریافت مشتری را هنگام ثبت فاکتور تخصیص می‌دهد', () => {
    addParty({ id: 'supplier-prepay', code: 'SUP-PREPAY-01', name: 'تأمین‌کننده پیش‌پرداخت', role: 'supplier' });
    addParty({ id: 'customer-advance', code: 'CUS-ADVANCE-01', name: 'مشتری پیش‌پرداخت', role: 'customer' });

    const cash = getMoneyLocations(database, admin)[0];
    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      amount: '500',
      memo: 'سرمایه اولیه آزمون پیش‌پرداخت',
    });

    createFinancialVoucher(database, admin, {
      transactionType: 'supplier_advance',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'supplier-prepay',
      amount: '40',
      memo: 'پیش‌پرداخت خرید کالا',
    });

    const { product, productUnitId } = createTestProduct('کالای دارای پیش‌پرداخت');
    const purchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-14',
          hasOutstandingBalance: true,
          paymentAmount: '0',
          paymentCurrencyCode: 'AFN',
          paymentAccountId: 'account-1101',
      sourcePartyName: 'تأمین‌کننده پیش‌پرداخت',
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '10',
        unitPrice: '10',
        currencyCode: 'AFN',
      }],
    });
    postInventoryDocument(database, admin, purchase.id);

    createFinancialVoucher(database, admin, {
      transactionType: 'customer_advance',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'customer-advance',
      amount: '30',
      memo: 'پیش‌دریافت بابت فروش آتی',
    });

    const sale = createSalesDraft(database, admin, {
      documentDate: '2026-12-14',
      customerName: 'مشتری پیش‌پرداخت',
      customerPartyId: 'customer-advance',
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '2',
        unitPrice: '70',
        currencyCode: 'AFN',
      }],
    });
    postSalesDocument(database, admin, sale.id);

    const reports = getFinancialReports(database, admin, {
      fromDate: '2026-01-01',
      toDate: '2026-12-14',
    });
    const partyBalance = (accountCode, partyId) =>
      reports.partyBalances.find((row) =>
        row.accountCode === accountCode && row.partyId === partyId
      )?.balance || 0;

    expect(partyBalance('2101', 'supplier-prepay')).toBe(60);
    expect(partyBalance('1106', 'supplier-prepay')).toBe(0);
    expect(partyBalance('1104', 'customer-advance')).toBe(110);
    expect(partyBalance('2102', 'customer-advance')).toBe(0);
    expect(reports.profitLoss.revenue).toBe(140);
    expect(reports.profitLoss.expenses).toBe(20);
    expect(reports.balanceSheet.difference).toBe(0);
    expect(reports.trialBalance.difference).toBe(0);
  });

  it('خرید و فروش موجودی را در همان تراکنش با حسابداری و FIFO ثبت می‌کند', () => {
    const { product, productUnitId } = createTestProduct();
    const purchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-14',
          hasOutstandingBalance: true,
          paymentAmount: '0',
          paymentCurrencyCode: 'AFN',
          paymentAccountId: 'account-1101',
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '10',
        unitPrice: '10',
        currencyCode: 'AFN',
      }],
    });

    postInventoryDocument(database, admin, purchase.id);

    addParty({ id: 'customer-stock-sale', code: 'CUS-STOCK-SALE', name: 'مشتری فروش موجودی', role: 'customer' });
    const sale = createSalesDraft(database, admin, {
      documentDate: '2026-12-14',
      customerName: 'مشتری فروش موجودی',
      customerPartyId: 'customer-stock-sale',
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '2',
        unitPrice: '70',
        currencyCode: 'AFN',
      }],
    });
    postSalesDocument(database, admin, sale.id);

    const overview = getOverview(database, admin);
    const entries = getJournalEntries(database, admin);
    const totals = database.prepare(`
      SELECT
        SUM(entry.total_debit_base_scaled) AS debit,
        SUM(entry.total_credit_base_scaled) AS credit
      FROM journal_entries AS entry
    `).get();

    expect(overview.inventoryValueBase).toBe(80);
    expect(overview.receivablesBase).toBe(140);
    expect(overview.yearRevenueBase).toBe(140);
    expect(overview.yearProfitBase).toBe(120);
    expect(entries).toHaveLength(2);
    expect(totals.debit).toBe(totals.credit);

    const reports = getFinancialReports(database, admin, {
      fromDate: '2026-01-01',
      toDate: '2026-12-14',
    });
    expect(reports.profitLoss.netProfit).toBe(120);
    expect(reports.balanceSheet.difference).toBe(0);
    expect(reports.trialBalance.difference).toBe(0);
    expect(reports.inventoryValuation[0].remainingQuantity).toBe(8);
  });


  it('بهای تمام‌شده فروش را به‌عنوان هزینه ثبت و تاریخچه و اسناد قدیمی اشتباه را اصلاح می‌کند', () => {
    const { product, productUnitId } = createTestProduct('کالای آزمون اصلاح بهای تمام‌شده');
    const purchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-14',
      hasOutstandingBalance: true,
      paymentAmount: '0',
      paymentCurrencyCode: 'AFN',
      paymentAccountId: 'account-1101',
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '10',
        unitPrice: '10',
        currencyCode: 'AFN',
      }],
    });
    postInventoryDocument(database, admin, purchase.id);

    addParty({
      id: 'customer-cogs-classification',
      code: 'CUS-COGS-CLASSIFICATION',
      name: 'مشتری آزمون بهای تمام‌شده',
      role: 'customer',
    });
    const sale = createSalesDraft(database, admin, {
      documentDate: '2026-12-14',
      customerName: 'مشتری آزمون بهای تمام‌شده',
      customerPartyId: 'customer-cogs-classification',
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '2',
        unitPrice: '70',
        currencyCode: 'AFN',
      }],
    });
    postSalesDocument(database, admin, sale.id);

    const saleJournal = database.prepare(`
      SELECT id, entry_number
      FROM journal_entries
      WHERE source_type = 'sales_document'
        AND source_id = ?
        AND event_type = 'sales.invoice'
      LIMIT 1
    `).get(sale.id);
    const saleJournalListEntry = getJournalEntries(database, admin, { limit: 100 })
      .find((entry) => entry.id === saleJournal.id);
    expect(saleJournalListEntry.totalBase).toBe(140);

    const cogsLine = database.prepare(`
      SELECT account.code AS accountCode,
        account.account_type AS accountType,
        line.side,
        line.amount_scaled AS amountScaled,
        line.base_amount_scaled AS baseAmountScaled
      FROM journal_lines AS line
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE line.journal_entry_id = ?
        AND line.description = 'بهای تمام‌شده کالای فروش‌رفته'
      LIMIT 1
    `).get(saleJournal.id);

    expect(cogsLine).toMatchObject({
      accountCode: '5101',
      accountType: 'expense',
      side: 'debit',
      amountScaled: 20_000_000,
      baseAmountScaled: 20_000_000,
    });

    const beforeMigration = getDashboardData(database, admin, {
      fromDate: '2026-01-01',
      toDate: '2026-12-14',
      groupBy: 'day',
    });
    const saleHistory = beforeMigration.transactionHistory.find((row) => row.id === saleJournal.id);
    expect(beforeMigration.performance).toMatchObject({
      revenue: 140,
      expenses: 20,
      netProfit: 120,
    });
    expect(saleHistory).toMatchObject({
      amountBase: 160,
      revenueAmountBase: 140,
      expenseAmountBase: 20,
      inventoryMovementBase: -20,
      netProfitImpactBase: 120,
    });

    // وضعیت یک داده قدیمی معیوب را شبیه‌سازی می‌کنیم:
    // بهای تمام‌شده به‌جای حساب هزینه 5101 به حساب درآمد 4101 متصل شده است.
    const cogsLineId = database.prepare(`
      SELECT id
      FROM journal_lines
      WHERE journal_entry_id = ?
        AND description = 'بهای تمام‌شده کالای فروش‌رفته'
      LIMIT 1
    `).get(saleJournal.id).id;
    database.exec('DROP TRIGGER prevent_journal_line_update');
    database.prepare('UPDATE journal_lines SET account_id = ? WHERE id = ?')
      .run('account-4101', cogsLineId);
    database.exec(`
      CREATE TRIGGER prevent_journal_line_update
      BEFORE UPDATE ON journal_lines BEGIN
        SELECT RAISE(ABORT, 'Posted journal lines are immutable.');
      END;
    `);
    database.prepare(`
      UPDATE account_mappings
      SET account_id = 'account-4101'
      WHERE mapping_key = 'cost_of_goods_sold'
    `).run();

    // پایگاه داده نسخه ۱۵ را بازسازی می‌کنیم تا مهاجرت اصلاحی واقعی اجرا شود.
    const databasePath = path.join(temporaryDirectory, 'hesabyar-test.sqlite');
    database.exec('PRAGMA user_version = 15');
    database.close();
    database = openDatabase(databasePath);

    const repairedMapping = database.prepare(`
      SELECT account_id
      FROM account_mappings
      WHERE mapping_key = 'cost_of_goods_sold'
    `).get();
    const correction = database.prepare(`
      SELECT entry.id, entry.total_debit_base_scaled AS amountScaled
      FROM journal_entries AS entry
      WHERE entry.source_type = 'accounting_migration'
        AND entry.event_type = 'accounting.migration.cogs_reclassify.v16'
      LIMIT 1
    `).get();
    const correctionAccountCodes = correction
      ? database.prepare(`
          SELECT account.code AS code
          FROM journal_lines AS line
          JOIN chart_of_accounts AS account ON account.id = line.account_id
          WHERE line.journal_entry_id = ?
          ORDER BY line.line_number ASC
        `).all(correction.id).map((row) => row.code)
      : [];

    expect(Number(database.prepare('PRAGMA user_version').get().user_version)).toBe(16);
    expect(repairedMapping?.account_id).toBe('account-5101');
    expect(correction).toMatchObject({ amountScaled: 20_000_000 });
    expect(correctionAccountCodes).toEqual(['4101', '5101']);

    const repairedReport = getFinancialReports(database, admin, {
      fromDate: '2026-01-01',
      toDate: '2026-12-14',
    });
    expect(repairedReport.profitLoss).toMatchObject({
      revenue: 140,
      expenses: 20,
      netProfit: 120,
    });
    expect(repairedReport.balanceSheet.difference).toBe(0);
    expect(repairedReport.trialBalance.difference).toBe(0);

    // اگر پس از مهاجرت هم نگاشت به حساب درآمد تغییر داده شود، ثبت فروش تازه باید متوقف شود.
    const guardedDraft = createSalesDraft(database, admin, {
      documentDate: '2026-12-15',
      customerName: 'مشتری آزمون جلوگیری از نگاشت نادرست',
      customerPartyId: 'customer-cogs-classification',
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '1',
        unitPrice: '70',
        currencyCode: 'AFN',
      }],
    });
    database.prepare(`
      UPDATE account_mappings
      SET account_id = 'account-4101'
      WHERE mapping_key = 'cost_of_goods_sold'
    `).run();
    expect(() => postSalesDocument(database, admin, guardedDraft.id))
      .toThrow(/باید از نوع/);
    expect(database.prepare(
      'SELECT status FROM inventory_documents WHERE id = ?'
    ).get(guardedDraft.id)?.status).toBe('draft');
    expect(database.prepare(
      'SELECT COUNT(*) AS total FROM inventory_movements WHERE document_id = ?'
    ).get(guardedDraft.id).total).toBe(0);
  });

  it('تفاوت نرخ ارز در زمان تسویه دریافتنی را به سود تحقق‌یافته تبدیل می‌کند', () => {
    addExchangeRate('usd-afn-70', '2026-12-01', 70);
    addExchangeRate('usd-afn-72', '2026-12-14', 72);
    addParty({ id: 'customer-fx', code: 'CUS-FX-01', name: 'مشتری ارزی', role: 'customer' });

    const { product, productUnitId } = createTestProduct('کالای ارزی');
    const purchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-01',
          hasOutstandingBalance: true,
          paymentAmount: '0',
          paymentCurrencyCode: 'AFN',
          paymentAccountId: 'account-1101',
      items: [{ productId: product.id, productUnitId, quantity: '2', unitPrice: '10', currencyCode: 'AFN' }],
    });
    postInventoryDocument(database, admin, purchase.id);

    const sale = createSalesDraft(database, admin, {
      documentDate: '2026-12-01',
      customerName: 'مشتری ارزی',
      customerPartyId: 'customer-fx',
      items: [{ productId: product.id, productUnitId, quantity: '1', unitPrice: '100', currencyCode: 'USD' }],
    });
    postSalesDocument(database, admin, sale.id);

    const usdCash = createMoneyLocation(database, admin, {
      name: 'صندوق دالری',
      locationType: 'cash',
      currencyCode: 'USD',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'customer_receipt',
      entryDate: '2026-12-14',
      moneyLocationId: usdCash.id,
      partyId: 'customer-fx',
      amount: '100',
      memo: 'تسویه دریافتنی ارزی',
    });

    const fxGain = getAccounts(database, admin).find((account) => account.code === '4301');
    const customerReceivable = database.prepare(`
      SELECT COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS balance
      FROM journal_lines AS line
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE account.code = '1104' AND line.party_id = 'customer-fx' AND line.currency_code = 'USD'
    `).get();

    expect(fxGain.balanceBase).toBe(200);
    expect(customerReceivable.balance).toBe(0);

    addParty({ id: 'supplier-fx', code: 'SUP-FX-01', name: 'تأمین‌کننده ارزی', role: 'supplier' });
    const { product: supplierProduct, productUnitId: supplierProductUnitId } = createTestProduct('کالای خرید ارزی');
    const foreignPurchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-01',
          hasOutstandingBalance: true,
          paymentAmount: '0',
          paymentCurrencyCode: 'AFN',
          paymentAccountId: 'account-1101',
      sourcePartyName: 'تأمین‌کننده ارزی',
      items: [{
        productId: supplierProduct.id,
        productUnitId: supplierProductUnitId,
        quantity: '2',
        unitPrice: '50',
        currencyCode: 'USD',
      }],
    });
    postInventoryDocument(database, admin, foreignPurchase.id);

    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-14',
      moneyLocationId: usdCash.id,
      amount: '100',
      memo: 'تأمین وجه برای آزمون پرداخت ارزی',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'supplier_payment',
      entryDate: '2026-12-14',
      moneyLocationId: usdCash.id,
      partyId: 'supplier-fx',
      amount: '100',
      memo: 'تسویه بدهی ارزی تأمین‌کننده',
    });

    const fxLoss = getAccounts(database, admin).find((account) => account.code === '5301');
    const supplierPayable = database.prepare(`
      SELECT COALESCE(SUM(CASE WHEN line.side = 'credit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS balance
      FROM journal_lines AS line
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE account.code = '2101' AND line.party_id = 'supplier-fx' AND line.currency_code = 'USD'
    `).get();

    expect(fxLoss.balanceBase).toBe(200);
    expect(supplierPayable.balance).toBe(0);
  });

  it('پرداخت خرید را با ارز مستقل و از حساب دارایی انتخاب‌شده ثبت می‌کند', () => {
    addExchangeRate('usd-afn-inventory-payment', '2026-12-10', 70);

    const { product, productUnitId } = createTestProduct('کالای خرید با پرداخت دلاری');
    const usdCash = createMoneyLocation(database, admin, {
      name: 'صندوق دالری پرداخت خرید',
      locationType: 'cash',
      currencyCode: 'USD',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-10',
      moneyLocationId: usdCash.id,
      amount: '100',
      memo: 'تأمین وجه دلاری برای پرداخت خرید',
    });

    const paymentAccountId = database.prepare(
      'SELECT account_id AS accountId FROM money_locations WHERE id = ?'
    ).get(usdCash.id).accountId;

    const purchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-10',
      sourcePartyId: 'system-party-public-supplier',
      hasOutstandingBalance: true,
      paymentAmount: '50',
      paymentCurrencyCode: 'USD',
      paymentAccountId,
      items: [{
        productId: product.id,
        productUnitId,
        quantity: '10',
        unitPrice: '500',
        currencyCode: 'AFN',
      }],
    });
    postInventoryDocument(database, admin, purchase.id);

    const document = database.prepare(`
      SELECT payment_currency_code AS paymentCurrencyCode,
        payment_amount_scaled AS paymentAmountScaled,
        payment_base_amount_scaled AS paymentBaseAmountScaled
      FROM inventory_documents WHERE id = ?
    `).get(purchase.id);
    expect(document).toMatchObject({
      paymentCurrencyCode: 'USD',
      paymentAmountScaled: 50_000_000,
      paymentBaseAmountScaled: 3_500_000_000,
    });

    const journalLines = database.prepare(`
      SELECT account.code AS accountCode, line.account_id AS accountId,
        line.side, line.amount_scaled AS amountScaled,
        line.currency_code AS currencyCode
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE entry.source_type = 'inventory_document' AND entry.source_id = ?
    `).all(purchase.id);

    expect(journalLines).toContainEqual(expect.objectContaining({
      accountId: paymentAccountId,
      side: 'credit',
      amountScaled: 50_000_000,
      currencyCode: 'USD',
    }));

    const payableNetCredit = journalLines
      .filter((line) => line.accountCode === '2101' && line.currencyCode === 'AFN')
      .reduce((sum, line) => sum + (line.side === 'credit' ? line.amountScaled : -line.amountScaled), 0);
    expect(payableNetCredit).toBe(1_500_000_000);
  });
  it('خرید را از صندوق و بانک به‌صورت دو پرداخت مستقل تسویه می‌کند', () => {
    const { product, productUnitId } = createTestProduct('کالای پرداخت دوگانه');
    const cash = getMoneyLocations(database, admin)[0];
    const bank = createMoneyLocation(database, admin, {
      name: 'بانک آزمون پرداخت ترکیبی',
      locationType: 'bank',
      currencyCode: 'AFN',
      bankName: 'بانک آزمون',
    });
    for (const [location, memo] of [[cash, 'وجه صندوق'], [bank, 'وجه بانک']]) {
      createFinancialVoucher(database, admin, {
        transactionType: 'owner_contribution',
        entryDate: '2026-12-14',
        moneyLocationId: location.id,
        amount: '100',
        memo,
      });
    }

    const purchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-14',
      hasOutstandingBalance: false,
      paymentAllocations: [
        { sourceId: cash.id, sourceType: 'money_location', currencyCode: 'AFN', amount: '30' },
        { sourceId: bank.id, sourceType: 'money_location', currencyCode: 'AFN', autoAmount: true },
      ],
      items: [{ productId: product.id, productUnitId, quantity: '10', unitPrice: '10', currencyCode: 'AFN' }],
    });
    postInventoryDocument(database, admin, purchase.id);

    const credits = database.prepare(`
      SELECT line.money_location_id AS locationId, line.amount_scaled AS amountScaled
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      WHERE entry.source_type = 'inventory_document'
        AND entry.source_id = ? AND line.side = 'credit'
        AND line.money_location_id IS NOT NULL
    `).all(purchase.id);
    expect(credits).toEqual(expect.arrayContaining([
      { locationId: cash.id, amountScaled: 30_000_000 },
      { locationId: bank.id, amountScaled: 70_000_000 },
    ]));
    expect(database.prepare(
      'SELECT COUNT(*) AS count FROM inventory_document_payments WHERE document_id = ?'
    ).get(purchase.id).count).toBe(2);
  });

  it('پیش‌پرداخت تأمین‌کننده را فقط به‌صورت انتخاب‌شده مصرف می‌کند', () => {
    addParty({ id: 'supplier-split-pay', code: 'SUP-SPLIT-PAY', name: 'تأمین‌کننده تسویه ترکیبی', role: 'supplier' });
    const cash = getMoneyLocations(database, admin)[0];
    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      amount: '100',
      memo: 'وجه اولیه آزمون پیش‌پرداخت',
    });
    createFinancialVoucher(database, admin, {
      transactionType: 'supplier_advance',
      entryDate: '2026-12-14',
      moneyLocationId: cash.id,
      partyId: 'supplier-split-pay',
      amount: '40',
      memo: 'پیش‌پرداخت تأمین‌کننده',
    });

    const { product, productUnitId } = createTestProduct('کالای تسویه با پیش‌پرداخت');
    const purchase = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-14',
      sourcePartyId: 'supplier-split-pay',
      hasOutstandingBalance: false,
      paymentAllocations: [
        { sourceId: 'supplier-advance', sourceType: 'supplier_advance', currencyCode: 'AFN', amount: '40' },
        { sourceId: cash.id, sourceType: 'money_location', currencyCode: 'AFN', autoAmount: true },
      ],
      items: [{ productId: product.id, productUnitId, quantity: '10', unitPrice: '10', currencyCode: 'AFN' }],
    });
    postInventoryDocument(database, admin, purchase.id);

    const advanceAccountId = database.prepare(
      "SELECT account_id AS id FROM account_mappings WHERE mapping_key = 'supplier_advances'"
    ).get().id;
    const advanceBalance = database.prepare(`
      SELECT COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS balance
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      WHERE line.account_id = ? AND line.party_id = ? AND line.currency_code = 'AFN'
        AND entry.status = 'posted'
    `).get(advanceAccountId, 'supplier-split-pay');
    expect(advanceBalance.balance).toBe(0);

    const paidFromCash = database.prepare(`
      SELECT line.amount_scaled AS amount
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      WHERE entry.source_type = 'inventory_document' AND entry.source_id = ?
        AND line.money_location_id = ? AND line.side = 'credit'
    `).get(purchase.id, cash.id);
    expect(paidFromCash.amount).toBe(60_000_000);
  });



});
