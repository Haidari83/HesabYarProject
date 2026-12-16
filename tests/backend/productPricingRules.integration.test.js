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
import pricingRulesService from '../../electron/services/productPricingRulesService.cjs';
import pricingUtils from '../../electron/services/productPricingUtils.cjs';

const { openDatabase } = databaseModule;
const { createInitialAdmin } = authService;
const { createCategory } = categoryService;
const { getCategoryPricingSettings, saveCategoryPricingRules } = pricingRulesService;
const { getCategoryPricingRules, calculateAutomaticSalePriceScaled } = pricingUtils;

let temporaryDirectory;
let database;
let admin;
let category;

beforeEach(() => {
  temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'hesabyar-pricing-rules-test-'));
  database = openDatabase(path.join(temporaryDirectory, 'pricing-rules.sqlite'));
  admin = createInitialAdmin(database, {
    displayName: 'مدیر آزمون',
    username: 'pricingadmin',
    password: 'TestPassword123!',
    confirmPassword: 'TestPassword123!',
  }).user;
  category = createCategory(database, admin, {
    name: 'مواد غذایی آزمون',
    description: 'آزمون قواعد سود دسته‌بندی',
  });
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

describe('قواعد سود و قیمت‌گذاری دسته‌بندی', () => {
  it('بالاترین آستانه برقرار را برای هر گروه مستقل اعمال می‌کند و درصدی و مبلغ ثابت را می‌شناسد', () => {
    saveCategoryPricingRules(database, admin, {
      categoryId: category.id,
      customerGroup: 'retail',
      rules: [
        { minimumCost: '0', adjustmentType: 'percentage', adjustmentValue: '20' },
        { minimumCost: '500', adjustmentType: 'percentage', adjustmentValue: '10' },
        { minimumCost: '1000', adjustmentType: 'fixed', adjustmentValue: '50' },
      ],
    });

    saveCategoryPricingRules(database, admin, {
      categoryId: category.id,
      customerGroup: 'wholesale',
      rules: [
        { minimumCost: '0', adjustmentType: 'percentage', adjustmentValue: '5' },
      ],
    });

    const rulesByCategory = getCategoryPricingRules(database, [category.id]);
    const rules = rulesByCategory.get(category.id);

    expect(calculateAutomaticSalePriceScaled({
      unitCostScaled: 400_000_000,
      categoryPricingRules: rules,
      customerGroup: 'retail',
    })).toBe(480_000_000);

    expect(calculateAutomaticSalePriceScaled({
      unitCostScaled: 800_000_000,
      categoryPricingRules: rules,
      customerGroup: 'retail',
    })).toBe(880_000_000);

    expect(calculateAutomaticSalePriceScaled({
      unitCostScaled: 1_200_000_000,
      categoryPricingRules: rules,
      customerGroup: 'retail',
    })).toBe(1_250_000_000);

    expect(calculateAutomaticSalePriceScaled({
      unitCostScaled: 400_000_000,
      categoryPricingRules: rules,
      customerGroup: 'wholesale',
    })).toBe(420_000_000);

    expect(calculateAutomaticSalePriceScaled({
      unitCostScaled: 400_000_000,
      categoryPricingRules: rules,
      customerGroup: 'partner',
    })).toBe(400_000_000);
  });

  it('ذخیره دوباره یک گروه، قواعد دو گروه دیگر را تغییر نمی‌دهد', () => {
    saveCategoryPricingRules(database, admin, {
      categoryId: category.id,
      customerGroup: 'retail',
      rules: [{ minimumCost: '0', adjustmentType: 'percentage', adjustmentValue: '12' }],
    });
    saveCategoryPricingRules(database, admin, {
      categoryId: category.id,
      customerGroup: 'partner',
      rules: [{ minimumCost: '0', adjustmentType: 'fixed', adjustmentValue: '25' }],
    });
    saveCategoryPricingRules(database, admin, {
      categoryId: category.id,
      customerGroup: 'retail',
      rules: [{ minimumCost: '100', adjustmentType: 'percentage', adjustmentValue: '8' }],
    });

    const settings = getCategoryPricingSettings(database, admin);
    expect(settings.rules).toEqual(expect.arrayContaining([
      expect.objectContaining({ customerGroup: 'retail', minimumCost: 100, adjustmentPercent: 8 }),
      expect.objectContaining({ customerGroup: 'partner', adjustmentAmount: 25 }),
    ]));
    expect(settings.rules.some((rule) => rule.customerGroup === 'retail' && rule.minimumCost === 0)).toBe(false);
  });

  it('آستانه تکراری در یک گروه را نمی‌پذیرد', () => {
    expect(() => saveCategoryPricingRules(database, admin, {
      categoryId: category.id,
      customerGroup: 'retail',
      rules: [
        { minimumCost: '100', adjustmentType: 'percentage', adjustmentValue: '5' },
        { minimumCost: '100.000000', adjustmentType: 'fixed', adjustmentValue: '10' },
      ],
    })).toThrow('آستانه‌های یک گروه نباید تکراری باشند.');
  });

  it('سود اختصاصی محصول بر قواعد دسته‌بندی اولویت دارد', () => {
    expect(calculateAutomaticSalePriceScaled({
      unitCostScaled: 200_000_000,
      targetProfitMarginBasisPoints: 1500,
      targetProfitMarginIsCustom: true,
      categoryPricingRules: [{
        customerGroup: 'retail',
        minimumCostScaled: 0,
        adjustmentType: 'fixed',
        adjustmentValue: 90_000_000,
      }],
      customerGroup: 'retail',
    })).toBe(230_000_000);
  });
});
