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
const { createProduct } = productService;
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
      '2026-12-18T00:00:00.000Z'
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
