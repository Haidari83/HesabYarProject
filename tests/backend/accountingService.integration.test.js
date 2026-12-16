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
  getJournalEntries,
  getMoneyLocations,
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
  it('مهاجرت نسخه ۲ را با ساختار حساب‌ها و صندوق اصلی ایجاد می‌کند', () => {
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
    expect(version).toBe(4);
    const inventoryColumns = database.prepare('PRAGMA table_info(inventory_documents)').all();
    expect(inventoryColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
      'payment_account_id',
      'payment_exchange_rate_num',
      'payment_exchange_rate_den',
      'payment_base_amount_scaled',
      'has_outstanding_balance',
    ]));
    expect(database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inventory_document_charges'"
    ).get()?.name).toBe('inventory_document_charges');
    expect(accountCount).toBeGreaterThanOrEqual(60);
    expect(mainCash).toMatchObject({ name: 'صندوق اصلی', currencyCode: 'AFN' });
    expect(publicSupplier?.id).toBe('system-party-public-supplier');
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

    const sale = createSalesDraft(database, admin, {
      documentDate: '2026-12-14',
      customerName: '',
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
