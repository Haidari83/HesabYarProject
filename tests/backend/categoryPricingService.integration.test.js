import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import databaseModule from '../../electron/database.cjs';
import authService from '../../electron/services/authService.cjs';
import categoryService from '../../electron/services/categoryService.cjs';
import categoryPricingService from '../../electron/services/categoryPricingService.cjs';
import productService from '../../electron/services/productService.cjs';
import inventoryService from '../../electron/services/inventoryService.cjs';
import salesService from '../../electron/services/salesService.cjs';

const { openDatabase } = databaseModule;
const { createInitialAdmin } = authService;
const { createCategory } = categoryService;
const { createProduct, getProducts } = productService;
const { saveCategoryPricingSettings, getCategoryPricingSettings } = categoryPricingService;
const { createInventoryEntryDraft, postInventoryDocument } = inventoryService;
const { getSalesFormOptions, createSalesDraft } = salesService;

const adminInput = {
  displayName: 'مدیر آزمون قیمت‌گذاری',
  username: 'pricingadmin',
  password: 'TestPassword123!',
  confirmPassword: 'TestPassword123!',
};

let directory;
let database;

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'hesabyar-category-pricing-'));
  database = openDatabase(path.join(directory, 'pricing.sqlite'));
});

afterEach(() => {
  if (database) {
    database.close();
    database = null;
  }
  if (directory) {
    rmSync(directory, { recursive: true, force: true });
    directory = null;
  }
});

describe('قواعد سود پلکانی دسته‌بندی', () => {
  it('قواعد سه گروه را ذخیره می‌کند و بالاترین آستانه واجد شرایط را در قیمت فروش اعمال می‌کند', () => {
    const admin = createInitialAdmin(database, adminInput).user;
    const category = createCategory(database, admin, {
      name: 'دسته قیمت‌گذاری',
      description: 'آزمون قواعد خرده، عمده و همکار',
    });
    const baseUnit = database.prepare(
      "SELECT id FROM units WHERE code = 'KG' AND is_active = 1"
    ).get();
    const product = createProduct(database, admin, {
      name: 'کالای دارای قواعد پلکانی',
      categoryId: category.id,
      baseUnitId: baseUnit.id,
      unitOptions: [],
      prices: [],
    });
    const productBaseUnit = product.units.find((unit) => unit.isBaseUnit);

    const draft = createInventoryEntryDraft(database, admin, {
      documentType: 'purchase',
      documentDate: '2026-12-17',
      sourcePartyId: 'system-party-public-supplier',
      hasOutstandingBalance: true,
      paymentAmount: '0',
      paymentCurrencyCode: 'AFN',
      paymentAccountId: 'account-1101',
      items: [{
        productId: product.id,
        productUnitId: productBaseUnit.productUnitId,
        quantity: '10',
        unitPrice: '100',
        currencyCode: 'AFN',
      }],
    });
    postInventoryDocument(database, admin, draft.id);

    saveCategoryPricingSettings(database, admin, {
      categoryId: category.id,
      rules: [
        { customerGroup: 'retail', minimumCost: '0', adjustmentType: 'percentage', adjustmentValue: '10' },
        { customerGroup: 'retail', minimumCost: '50', adjustmentType: 'percentage', adjustmentValue: '20' },
        { customerGroup: 'retail', minimumCost: '500', adjustmentType: 'fixed', adjustmentValue: '35' },
        { customerGroup: 'wholesale', minimumCost: '0', adjustmentType: 'percentage', adjustmentValue: '5' },
        { customerGroup: 'partner', minimumCost: '0', adjustmentType: 'fixed', adjustmentValue: '25' },
      ],
    });

    const settings = getCategoryPricingSettings(database, admin);
    expect(settings.rules).toHaveLength(5);
    expect(settings.baseCurrencyCode).toBe('AFN');

    // قیمت‌گذاری تا روز پس از ورود کالا، مستقل از ساعت اجرای CI بررسی می‌شود.
    const options = getSalesFormOptions(
      database,
      admin,
      // زمان واقعی پس از ایجاد قیمت؛ قیمت‌های دارای effective_at بعد از نیمه‌شب نیز در آزمون معتبر می‌مانند.
      new Date(Date.now() + 60_000).toISOString()
    );
    const listedProduct = options.products.find((item) => item.id === product.id);
    expect(listedProduct.unitCosts).toEqual(expect.arrayContaining([
      expect.objectContaining({ currencyCode: 'AFN', unitCost: 100 }),
    ]));
    const listedBaseUnit = listedProduct.productUnits.find((unit) => unit.isBaseUnit);

    const retailPrice = listedBaseUnit.salePricesByGroup.retail.find((price) => price.currencyCode === 'AFN');
    const wholesalePrice = listedBaseUnit.salePricesByGroup.wholesale.find((price) => price.currencyCode === 'AFN');
    const partnerPrice = listedBaseUnit.salePricesByGroup.partner.find((price) => price.currencyCode === 'AFN');

    expect(retailPrice.unitPrice).toBe(120);
    expect(wholesalePrice.unitPrice).toBe(105);
    expect(partnerPrice.unitPrice).toBe(125);

    const saleDraft = createSalesDraft(database, admin, {
      documentDate: '2026-12-17',
      customerName: 'مشتری آزمایشی',
      customerPriceGroup: 'partner',
      paymentAmount: String(partnerPrice.unitPrice),
      paymentMoneyLocationId: 'money-location-main-afn',
      items: [{
        productId: product.id,
        productUnitId: listedBaseUnit.productUnitId,
        quantity: '1',
        unitPrice: String(partnerPrice.unitPrice),
        currencyCode: 'AFN',
      }],
    });
    const savedGroup = database.prepare(
      'SELECT customer_price_group FROM inventory_documents WHERE id = ?'
    ).get(saleDraft.id);
    expect(savedGroup.customer_price_group).toBe('partner');
  });

  it('بهای موجودی اولیه را محاسبه می‌کند اما قیمت اختصاصی دستی را بر قاعده دسته مقدم می‌داند', () => {
    const admin = createInitialAdmin(database, adminInput).user;
    const category = createCategory(database, admin, {
      name: 'دسته موجودی اولیه',
      description: 'آزمون بهای موجودی افتتاحیه و قیمت‌گذاری',
    });
    const baseUnit = database.prepare(
      "SELECT id FROM units WHERE code = 'KG' AND is_active = 1"
    ).get();
    const product = createProduct(database, admin, {
      name: 'کالای موجودی اولیه با قیمت دستی',
      categoryId: category.id,
      baseUnitId: baseUnit.id,
      unitOptions: [],
      prices: [{
        unitId: baseUnit.id,
        currencyCode: 'AFN',
        priceType: 'sale',
        unitPrice: '30',
      }],
    });
    const productBaseUnit = product.units.find((unit) => unit.isBaseUnit);

    const draft = createInventoryEntryDraft(database, admin, {
      documentType: 'opening',
      documentDate: '2026-12-17',
      reason: 'ثبت موجودی اول دوره',
      items: [{
        productId: product.id,
        productUnitId: productBaseUnit.productUnitId,
        quantity: '10',
        unitPrice: '30',
        currencyCode: 'AFN',
      }],
    });
    postInventoryDocument(database, admin, draft.id);

    saveCategoryPricingSettings(database, admin, {
      categoryId: category.id,
      rules: [
        { customerGroup: 'retail', minimumCost: '20', adjustmentType: 'percentage', adjustmentValue: '20' },
      ],
    });

    const products = getProducts(database, admin);
    const listedProduct = products.find((item) => item.id === product.id);
    expect(listedProduct.unitCosts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        currencyCode: 'AFN',
        unitCost: 30,
        isWeightedAverage: true,
      }),
    ]));

    const options = getSalesFormOptions(
      database,
      admin,
      '2026-12-18T00:00:00.000Z'
    );
    const salesProduct = options.products.find((item) => item.id === product.id);
    const listedBaseUnit = salesProduct.productUnits.find((unit) => unit.isBaseUnit);
    const retailPrice = listedBaseUnit.salePricesByGroup.retail.find(
      (price) => price.currencyCode === 'AFN'
    );

    // قیمت اختصاصی ۳۰ افغانی باید از قاعده دسته (۳۶ افغانی) اولویت بالاتری داشته باشد.
    expect(retailPrice.unitPrice).toBe(30);
    expect(retailPrice.isCostBased).not.toBe(true);
  });

  it('یک مجموعه قاعده را هم‌زمان روی چند دسته‌بندی اعمال می‌کند', () => {
    const admin = createInitialAdmin(database, adminInput).user;
    const firstCategory = createCategory(database, admin, {
      name: 'دسته اول گروهی',
      description: 'آزمون اعمال گروهی قواعد',
    });
    const secondCategory = createCategory(database, admin, {
      name: 'دسته دوم گروهی',
      description: 'آزمون اعمال گروهی قواعد',
    });
    const untouchedCategory = createCategory(database, admin, {
      name: 'دسته مستقل',
      description: 'نباید تغییر کند',
    });

    saveCategoryPricingSettings(database, admin, {
      categoryId: untouchedCategory.id,
      rules: [
        { customerGroup: 'retail', minimumCost: '5', adjustmentType: 'percentage', adjustmentValue: '5' },
      ],
    });

    const saved = saveCategoryPricingSettings(database, admin, {
      categoryIds: [firstCategory.id, secondCategory.id],
      rules: [
        { customerGroup: 'retail', minimumCost: '0', adjustmentType: 'percentage', adjustmentValue: '12.5' },
        { customerGroup: 'wholesale', minimumCost: '100', adjustmentType: 'fixed', adjustmentValue: '20' },
      ],
    });

    const rulesByCategory = new Map();
    for (const rule of saved.rules) {
      const current = rulesByCategory.get(rule.categoryId) || [];
      current.push(rule);
      rulesByCategory.set(rule.categoryId, current);
    }

    expect(rulesByCategory.get(firstCategory.id)).toHaveLength(2);
    expect(rulesByCategory.get(secondCategory.id)).toHaveLength(2);
    expect(rulesByCategory.get(firstCategory.id).map((rule) => ({
      customerGroup: rule.customerGroup,
      minimumCost: rule.minimumCost,
      adjustmentType: rule.adjustmentType,
      adjustmentValue: rule.adjustmentValue,
    }))).toEqual(rulesByCategory.get(secondCategory.id).map((rule) => ({
      customerGroup: rule.customerGroup,
      minimumCost: rule.minimumCost,
      adjustmentType: rule.adjustmentType,
      adjustmentValue: rule.adjustmentValue,
    })));
    expect(saved.rules.filter((rule) => rule.categoryId === untouchedCategory.id)).toEqual([
      expect.objectContaining({
        customerGroup: 'retail',
        minimumCost: 5,
        adjustmentValue: 5,
      }),
    ]);
  });

  it('آستانه تکراری در یک گروه را رد می‌کند و آستانه یکسان در گروه دیگر را می‌پذیرد', () => {
    const admin = createInitialAdmin(database, adminInput).user;
    const category = createCategory(database, admin, {
      name: 'دسته اعتبارسنجی',
      description: 'آزمون تکراری نبودن آستانه',
    });

    expect(() => saveCategoryPricingSettings(database, admin, {
      categoryId: category.id,
      rules: [
        { customerGroup: 'retail', minimumCost: '10', adjustmentType: 'percentage', adjustmentValue: '5' },
        { customerGroup: 'retail', minimumCost: '10', adjustmentType: 'fixed', adjustmentValue: '10' },
      ],
    })).toThrow(/آستانه تکراری/);

    expect(() => saveCategoryPricingSettings(database, admin, {
      categoryId: category.id,
      rules: [
        { customerGroup: 'retail', minimumCost: '10', adjustmentType: 'percentage', adjustmentValue: '5' },
        { customerGroup: 'wholesale', minimumCost: '10', adjustmentType: 'fixed', adjustmentValue: '10' },
      ],
    })).not.toThrow();
  });
});
