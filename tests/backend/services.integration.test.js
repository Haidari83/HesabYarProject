import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import inventoryService from '../../electron/services/inventoryService.cjs';
import productService from '../../electron/services/productService.cjs';
import salesService from '../../electron/services/salesService.cjs';

import databaseModule from '../../electron/database.cjs'
import authService from '../../electron/services/authService.cjs'
import categoryService from '../../electron/services/categoryService.cjs'
import accountingService from '../../electron/services/accountingService.cjs'

const { createFinancialVoucher, getMoneyLocations } = accountingService
const { openDatabase, SCHEMA_VERSION } = databaseModule
const { createInitialAdmin, authenticateUser } = authService
const { createCategory, createCategories, getCategories } = categoryService

const {
  createInventoryEntryDraft,
  getInventoryEntryPaymentSummary,
  postInventoryDocument,
  getInventoryStockList,
} = inventoryService;

const { createProduct, getProducts, saveProductPrices } = productService;
const { getSalesFormOptions } = salesService;


const adminInput = {
  displayName: 'مدیر آزمایشی',
  username: 'qaadmin',
  password: 'TestPassword123!',
  confirmPassword: 'TestPassword123!',
}

let temporaryDirectory
let database

beforeEach(() => {
  temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'hesabyar-test-'))
  database = openDatabase(path.join(temporaryDirectory, 'hesabyar-test.sqlite'))
})

afterEach(() => {
  if (database) {
    database.close()
    database = null
  }

  if (temporaryDirectory) {
    rmSync(temporaryDirectory, { recursive: true, force: true })
    temporaryDirectory = null
  }
})

describe('پایگاه داده و سرویس‌های اصلی', () => {
  it('پایگاه داده خالی را تا آخرین نسخه schema مهاجرت می‌دهد', () => {
    const version = Number(database.prepare('PRAGMA user_version').get().user_version)
    const usersTable = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'"
    ).get()

    expect(version).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBe(15)
    const returnTables = database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sales_return_details', 'sales_return_item_links')"
    ).all().map((row) => row.name)
    expect(returnTables).toEqual(expect.arrayContaining([
      'sales_return_details',
      'sales_return_item_links',
    ]))
    const inventoryColumns = database.prepare('PRAGMA table_info(inventory_documents)').all()
    expect(inventoryColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
      'payment_amount_scaled',
      'payment_currency_code',
      'money_location_id',
      'payment_account_id',
      'payment_exchange_rate_num',
      'payment_exchange_rate_den',
      'payment_base_amount_scaled',
      'has_outstanding_balance',
      'discount_basis_points',
      'discount_type',
      'discount_amount_scaled',
    ]))
    expect(database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inventory_document_charges'"
    ).get()?.name).toBe('inventory_document_charges')
    expect(database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inventory_document_payments'"
    ).get()?.name).toBe('inventory_document_payments')
    expect(usersTable?.name).toBe('users')
  })

  it('پایگاه داده نسخه ۱۱ شاخه مالی را بدون حذف اطلاعات به آخرین نسخه ارتقا می‌دهد', () => {
    const legacyPath = path.join(temporaryDirectory, 'finance-v11.sqlite');
    let legacy = openDatabase(legacyPath);
    const admin = createInitialAdmin(legacy, {
      ...adminInput,
      username: 'migration_admin',
    }).user;
    const category = createCategory(legacy, admin, {
      name: 'دسته پیش از مهاجرت',
      description: 'رکوردی برای اطمینان از حفظ اطلاعات',
    });

    legacy.exec('DROP TABLE category_profit_rules');
    legacy.exec('ALTER TABLE parties DROP COLUMN pricing_group');
    legacy.exec('ALTER TABLE inventory_documents DROP COLUMN customer_price_group');
    legacy.exec('ALTER TABLE products DROP COLUMN target_profit_margin_basis_points');
    legacy.exec('ALTER TABLE products DROP COLUMN has_custom_profit_margin');
    legacy.exec('PRAGMA user_version = 11');
    legacy.close();

    legacy = openDatabase(legacyPath);
    const version = Number(legacy.prepare('PRAGMA user_version').get().user_version);
    const productColumns = legacy.prepare('PRAGMA table_info(products)').all().map((column) => column.name);
    const partyColumns = legacy.prepare('PRAGMA table_info(parties)').all().map((column) => column.name);
    const documentColumns = legacy.prepare('PRAGMA table_info(inventory_documents)').all().map((column) => column.name);
    const migratedCategory = legacy.prepare('SELECT name FROM categories WHERE id = ?').get(category.id);
    const migratedAdmin = legacy.prepare('SELECT username FROM users WHERE id = ?').get(admin.id);

    expect(version).toBe(14);
    expect(productColumns).toEqual(expect.arrayContaining([
      'target_profit_margin_basis_points',
      'has_custom_profit_margin',
    ]));
    expect(partyColumns).toContain('pricing_group');
    expect(documentColumns).toContain('customer_price_group');
    expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'category_profit_rules'").get()?.name)
      .toBe('category_profit_rules');
    expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inventory_document_payments'").get()?.name)
      .toBe('inventory_document_payments');
    expect(migratedCategory?.name).toBe('دسته پیش از مهاجرت');
    expect(migratedAdmin?.username).toBe('migration_admin');
    legacy.close();
  });

  it('قیمت فروش را از تاریخ و ساعت اثرگذاری انتخاب می‌کند و قیمت قبلی را حفظ می‌کند', () => {
    const admin = createInitialAdmin(database, adminInput).user;
    const category = createCategory(database, admin, {
      name: 'کالای زمان‌دار',
      description: 'آزمون تاریخ اثرگذاری قیمت',
    });
    const unit = database.prepare(`
      SELECT id FROM units WHERE code = 'KG' AND is_active = 1
    `).get();
    expect(unit).toBeDefined();

    const product = createProduct(database, admin, {
      name: 'محصول با قیمت زمان‌دار',
      categoryId: category.id,
      baseUnitId: unit.id,
      unitOptions: [],
      prices: [],
    });

    saveProductPrices(database, admin, product.id, {
      effectiveAt: '2026-01-01T00:00:00.000Z',
      prices: [{
        unitId: unit.id, currencyCode: 'AFN', priceType: 'sale', unitPrice: '10',
      }],
      removePrices: [],
    });
    saveProductPrices(database, admin, product.id, {
      effectiveAt: '2026-01-10T00:00:00.000Z',
      prices: [{
        unitId: unit.id, currencyCode: 'AFN', priceType: 'sale', unitPrice: '20',
      }],
      removePrices: [],
    });

    const priceAt = (asOf) => {
      const options = getSalesFormOptions(database, admin, asOf);
      const selectedProduct = options.products.find((item) => item.id === product.id);
      const baseUnit = selectedProduct.productUnits.find((item) => item.isBaseUnit);
      return baseUnit.salePrices.find((price) => price.currencyCode === 'AFN')?.unitPrice;
    };

    expect(priceAt('2026-01-09T23:59:59.000Z')).toBe(10);
    expect(priceAt('2026-01-10T00:00:00.000Z')).toBe(20);

    const savedProduct = getProducts(database, admin).find((item) => item.id === product.id);
    expect(savedProduct.priceHistory).toHaveLength(2);
    expect(savedProduct.priceHistory.map((price) => price.effectiveAt)).toEqual([
      '2026-01-10T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
  });

  it('مدیر اولیه را ایجاد می‌کند و ورود با گذرواژه را می‌پذیرد', async () => {
    const setup = createInitialAdmin(database, adminInput)

    expect(setup.success).toBe(true)
    expect(setup.user.username).toBe('qaadmin')
    expect(setup.user.role).toBe('admin')
    expect(setup.recoveryCode).toMatch(/[A-F0-9]{4}-/)

    const login = await authenticateUser(
      database,
      {
        username: 'QAADMIN',
        method: 'password',
        password: adminInput.password,
      },
      null
    )

    expect(login.success).toBe(true)
    expect(login.user.username).toBe('qaadmin')

    await expect(
      authenticateUser(
        database,
        {
          username: 'qaadmin',
          method: 'password',
          password: 'wrong-password',
        },
        null
      )
    ).resolves.toMatchObject({ success: false })

    expect(() => createInitialAdmin(database, adminInput)).toThrow('مدیر اولیه قبلاً ایجاد شده است.')
  })

  it('ایجاد گروهی دسته‌بندی را در صورت شکست یک ردیف به صورت کامل بازمی‌گرداند', () => {
    const setup = createInitialAdmin(database, adminInput)
    const admin = setup.user

    const existingCategory = createCategory(database, admin, {
      name: 'مواد غذایی',
      description: 'دسته موجود در آزمون',
    })

    expect(existingCategory.name).toBe('مواد غذایی')

    expect(() => createCategories(database, admin, [
      {
        name: 'دسته جدید',
        description: 'این ردیف باید rollback شود',
      },
      {
        name: 'مواد غذایی',
        description: 'نام تکراری',
      },
    ])).toThrow('قبلاً ثبت شده است.')

    const categories = getCategories(database, admin)

    expect(categories).toHaveLength(1)
    expect(categories[0].name).toBe('مواد غذایی')
  })

  it('برای کاربر فاقد مجوز، دریافت دسته‌بندی را رد می‌کند', () => {
    const restrictedUser = {
      id: 'restricted-user',
      username: 'restricted',
      displayName: 'کاربر محدود',
      role: 'user',
    }

    expect(() => getCategories(database, restrictedUser)).toThrow(
      'برای انجام این عملیات مجوز لازم را نداری.'
    )
  })

  it('موجودی را از گردش‌های ثبت‌نهایی‌شده محاسبه می‌کند و پیش‌نویس را نادیده می‌گیرد', () => {

    // ایجاد مدیر آزمایشی با مجوزهای مدیریتی
    const setup = createInitialAdmin(
      database,
      adminInput
    );

    const admin = setup.user;


    // ایجاد دسته‌بندی آزمایشی
    const category = createCategory(
      database,
      admin,
      {
        name: 'مواد غذایی',
        description: 'دسته‌بندی آزمون موجودی',
      }
    );


    // ایجاد واحد پایه کالا
    // استفاده از واحد کیلوگرم پیش‌فرض حساب‌یار
    const unit = database.prepare(`
      SELECT
        id,
        code,
        name,
        symbol
      FROM units
      WHERE code = ?
        AND is_active = 1
      LIMIT 1
    `).get('KG');

    // اطمینان از وجود واحد پایه در پایگاه داده آزمایشی
    expect(unit).toBeDefined();


    // ایجاد کالا همراه با قیمت خرید در ارز مبنا
    const product = createProduct(
      database,
      admin,
      {
        name: 'آرد آزمایشی',
        categoryId: category.id,
        baseUnitId: unit.id,
        unitOptions: [],
        // قیمت خرید باید با ثبت نهایی سند ورود کالا ثبت شود.
        prices: [],
      }
    );


    // دریافت فهرست موجودی پیش از ایجاد سند
    const initialStock = getInventoryStockList(
      database,
      admin
    );


    expect(initialStock.baseCurrencyCode).toBe('AFN');

    expect(initialStock.products).toHaveLength(0);

    // دریافت شناسه نسخه واحد پایه کالا
    const baseProductUnit = product.units.find(
      (item) => item.isBaseUnit
    );

    // تأمین موجودی صندوق برای آزمون پرداخت جزئی خرید
    const mainCash = getMoneyLocations(database, admin).find(
      (location) => location.id === 'money-location-main-afn'
    );
    expect(mainCash).toBeDefined();
    createFinancialVoucher(database, admin, {
      transactionType: 'owner_contribution',
      entryDate: '2026-11-28',
      moneyLocationId: mainCash.id,
      amount: '1000',
      memo: 'سرمایه اولیه آزمون خرید',
    });


    // ساخت پیش‌نویس ورود کالا
    const draft = createInventoryEntryDraft(
      database,
      admin,
      {
        documentType: 'purchase',
        documentDate: '2026-11-28',
        sourcePartyId: 'system-party-public-supplier',
        hasOutstandingBalance: true,
        paymentAmount: '100',
        paymentCurrencyCode: 'AFN',
        paymentAccountId: 'account-1101',
        additionalCosts: [
          { description: 'کرایه حمل', amount: '25', currencyCode: 'AFN' },
        ],
        items: [
          {
            productId: product.id,
            productUnitId: baseProductUnit.productUnitId,
            quantity: '12.5',
            unitPrice: '45',
            currencyCode: 'AFN',
          },
        ],
      }
    );


    // پیش‌نویس نباید موجودی واقعی را تغییر دهد
    const stockAfterDraft = getInventoryStockList(
      database,
      admin
    );

    expect(stockAfterDraft.products).toHaveLength(0);


    // ثبت نهایی سند و ایجاد گردش ورود
    postInventoryDocument(
      database,
      admin,
      draft.id
    );

    // قیمت خرید پس از ثبت نهایی سند باید در سابقه قیمت محصول ظاهر شود.
    const listedProductAfterPurchase = getProducts(database, admin).find(
      (item) => item.id === product.id
    );
    expect(listedProductAfterPurchase.prices).toContainEqual(
      expect.objectContaining({
        productUnitId: baseProductUnit.productUnitId,
        unitId: unit.id,
        currencyCode: 'AFN',
        priceType: 'purchase',
        unitPrice: '45',
      })
    );

    // شبیه‌سازی پایگاه نسخه قبل از اتصال خرید به سابقه قیمت؛
    // مهاجرت باید قیمت را از سند خرید ثبت‌شده بازسازی کند.
    const purchasePriceRecord = database.prepare(`
      SELECT id FROM product_prices
      WHERE product_id = ? AND currency_code = 'AFN'
        AND price_type = 'purchase' AND is_current = 1
    `).get(product.id);
    expect(purchasePriceRecord).toBeDefined();
    database.prepare(
      'UPDATE product_prices SET is_current = 0 WHERE id = ?'
    ).run(purchasePriceRecord.id);
    database.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 4}`);
    database.close();
    database = openDatabase(path.join(temporaryDirectory, 'hesabyar-test.sqlite'));

    const migratedProduct = getProducts(database, admin).find(
      (item) => item.id === product.id
    );
    expect(migratedProduct.prices).toContainEqual(
      expect.objectContaining({
        unitId: unit.id,
        currencyCode: 'AFN',
        priceType: 'purchase',
        unitPrice: '45',
      })
    );

    // پرداخت ۱۰۰ افغانی از صندوق ثبت و مانده بدهی نزد تأمین‌کننده عمومی باقی می‌ماند.
    const payableCode = database.prepare(`
      SELECT account.code
      FROM account_mappings AS mapping
      JOIN chart_of_accounts AS account ON account.id = mapping.account_id
      WHERE mapping.mapping_key = 'payables'
    `).get().code;
    const purchaseLines = database.prepare(`
      SELECT account.code AS accountCode, line.side, line.amount_scaled AS amountScaled,
        line.currency_code AS currencyCode, line.party_id AS partyId,
        line.account_id AS accountId
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE entry.source_type = 'inventory_document' AND entry.source_id = ?
    `).all(draft.id);
    const payableLines = purchaseLines.filter((line) => line.accountCode === payableCode);
    const payableNetCredit = payableLines.reduce(
      (sum, line) => sum + (line.side === 'credit' ? line.amountScaled : -line.amountScaled),
      0
    );
    expect(payableNetCredit).toBe(462_500_000);
    expect(payableLines.every((line) => line.partyId === 'system-party-public-supplier')).toBe(true);
    expect(purchaseLines).toContainEqual(expect.objectContaining({
      accountCode: '1101',
      side: 'credit',
      amountScaled: 100_000_000,
      currencyCode: 'AFN',
      accountId: 'account-1101',
    }));

    // هزینه حمل باید جدا از بدهی تأمین‌کننده ثبت و به ارزش FIFO موجودی افزوده شود.
    expect(purchaseLines).toContainEqual(expect.objectContaining({
      accountCode: '2105',
      side: 'credit',
      amountScaled: 25_000_000,
    }));
    expect(purchaseLines).toContainEqual(expect.objectContaining({
      accountCode: '1105',
      side: 'debit',
      amountScaled: 587_500_000,
    }));
    expect(database.prepare(
      'SELECT COUNT(*) AS total FROM inventory_document_charges WHERE document_id = ?'
    ).get(draft.id).total).toBe(1);


    // دریافت دوباره موجودی پس از ثبت نهایی
    const stockAfterPosting = getInventoryStockList(
      database,
      admin
    );

    // پس از ثبت نهایی، کالا باید وارد فهرست موجودی شود.
    expect(stockAfterPosting.products).toHaveLength(1);

    expect(stockAfterPosting.products[0]).toMatchObject({
      id: product.id,
      name: 'آرد آزمایشی',
      stock: 12.5,
      stockScaled: 12_500_000,
      purchasePrice: 45,
      purchasePriceCurrencyCode: 'AFN',
    });

    const fifoCostLayer = database.prepare(`
      SELECT unit_cost_scaled
      FROM inventory_cost_layers
      WHERE product_id = ?
      ORDER BY received_at DESC
      LIMIT 1
    `).get(product.id);
    expect(fifoCostLayer.unit_cost_scaled).toBe(47_000_000);

    // وقتی گزینه «مانده دارد» خاموش است، مبلغ پرداخت از کاربر گرفته نمی‌شود
    // و کل بدهی همین خرید به‌همراه هزینه بارگیری خودکار تسویه می‌شود.
    const fullSettlementDraft = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-11-28',
      sourcePartyId: 'system-party-public-supplier',
      hasOutstandingBalance: false,
      paymentCurrencyCode: 'AFN',
      paymentAccountId: 'account-1101',
      additionalCosts: [
        { description: 'بارگیری', amount: '5', currencyCode: 'AFN' },
      ],
      items: [{
        productId: product.id,
        productUnitId: baseProductUnit.productUnitId,
        quantity: '1',
        unitPrice: '10',
        currencyCode: 'AFN',
      }],
    });

    const fullPaymentDocument = database.prepare(`
      SELECT payment_amount_scaled AS paymentAmountScaled,
        has_outstanding_balance AS hasOutstandingBalance
      FROM inventory_documents WHERE id = ?
    `).get(fullSettlementDraft.id);
    expect(fullPaymentDocument).toMatchObject({
      paymentAmountScaled: 15_000_000,
      hasOutstandingBalance: 0,
    });

    postInventoryDocument(database, admin, fullSettlementDraft.id);
    const fullPaymentLines = database.prepare(`
      SELECT account.code AS accountCode, line.side,
        line.amount_scaled AS amountScaled, line.currency_code AS currencyCode
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE entry.source_type = 'inventory_document' AND entry.source_id = ?
    `).all(fullSettlementDraft.id);

    expect(fullPaymentLines).toContainEqual(expect.objectContaining({
      accountCode: '1101',
      side: 'credit',
      amountScaled: 15_000_000,
      currencyCode: 'AFN',
    }));

    for (const accountCode of ['2101', '2105']) {
      const accountBalance = fullPaymentLines
        .filter((line) => line.accountCode === accountCode)
        .reduce((sum, line) => sum + (line.side === 'credit' ? line.amountScaled : -line.amountScaled), 0);
      expect(accountBalance).toBe(0);
    }

  });


  it('مجموع پرداخت‌شده و بدهی خرید را با هزینه جانبی و پرداخت خودکار محاسبه می‌کند', () => {
    const admin = createInitialAdmin(database, adminInput).user;
    const category = createCategory(database, admin, {
      name: 'دسته خلاصه پرداخت',
      description: 'آزمون محاسبه مانده سند',
    });
    const unit = database.prepare(
      "SELECT id FROM units WHERE code = 'KG' AND is_active = 1 LIMIT 1"
    ).get();
    const product = createProduct(database, admin, {
      name: 'کالای خلاصه پرداخت',
      categoryId: category.id,
      baseUnitId: unit.id,
      unitOptions: [],
      prices: [{ unitId: unit.id, currencyCode: 'AFN', priceType: 'purchase', unitPrice: '10' }],
    });
    const baseProductUnit = product.units.find((item) => item.isBaseUnit);
    const cash = database.prepare(
      "SELECT id FROM money_locations WHERE id = 'money-location-main-afn' AND is_active = 1"
    ).get();

    const partialSummary = getInventoryEntryPaymentSummary(database, admin, {
      documentDate: '2026-11-28',
      sourcePartyId: 'system-party-public-supplier',
      hasOutstandingBalance: true,
      items: [{
        productId: product.id,
        productUnitId: baseProductUnit.productUnitId,
        quantity: '10',
        unitPrice: '10',
        currencyCode: 'AFN',
      }],
      additionalCosts: [{ description: 'کرایه حمل', amount: '10', currencyCode: 'AFN' }],
      paymentAllocations: [{
        sourceId: cash.id,
        sourceType: 'money_location',
        currencyCode: 'AFN',
        amount: '20',
        autoAmount: false,
      }],
    });

    expect(partialSummary).toMatchObject({
      baseCurrencyCode: 'AFN',
      totalPayableBaseScaled: 110_000_000,
      totalPaidBaseScaled: 20_000_000,
      outstandingBaseScaled: 90_000_000,
      overpaidBaseScaled: 0,
    });

    const automaticSummary = getInventoryEntryPaymentSummary(database, admin, {
      documentDate: '2026-11-28',
      sourcePartyId: 'system-party-public-supplier',
      hasOutstandingBalance: false,
      items: [{
        productId: product.id,
        productUnitId: baseProductUnit.productUnitId,
        quantity: '10',
        unitPrice: '10',
        currencyCode: 'AFN',
      }],
      additionalCosts: [{ description: 'کرایه حمل', amount: '10', currencyCode: 'AFN' }],
      paymentAllocations: [{
        sourceId: cash.id,
        sourceType: 'money_location',
        currencyCode: 'AFN',
        autoAmount: true,
      }],
    });

    expect(automaticSummary).toMatchObject({
      totalPayableBaseScaled: 110_000_000,
      totalPaidBaseScaled: 110_000_000,
      outstandingBaseScaled: 0,
      overpaidBaseScaled: 0,
    });
  });

})
