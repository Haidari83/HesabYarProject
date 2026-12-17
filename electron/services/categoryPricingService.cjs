const crypto = require('node:crypto');

const { assertPermission } = require('./authorizationService.cjs');

const CUSTOMER_GROUPS = new Set(['retail', 'wholesale', 'partner']);
const MAX_SCALED = BigInt(Number.MAX_SAFE_INTEGER);
const PRICE_SCALE = 1_000_000n;

function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[٫]/g, '.')
    .replace(/[٬,\s]/g, '')
    .trim();
}

function parseScaledAmount(value, label) {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(normalizeDigits(value));
  if (!match) throw new Error(`${label} باید عددی نامنفی با حداکثر شش رقم اعشار باشد.`);
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] || '').padEnd(6, '0') || '0');
  const scaled = whole * PRICE_SCALE + fraction;
  if (scaled > MAX_SCALED) throw new Error(`${label} از محدوده مجاز بیشتر است.`);
  return Number(scaled);
}

function parsePercentage(value) {
  const match = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(normalizeDigits(value));
  if (!match) throw new Error('درصد افزایش باید عددی بین صفر تا ۱۰۰۰ با حداکثر دو رقم اعشار باشد.');
  const result = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0') || 0);
  if (!Number.isSafeInteger(result) || result > 100_000) {
    throw new Error('درصد افزایش باید بین صفر تا ۱۰۰۰ باشد.');
  }
  return result;
}

function getCategoryPricingSettings(database, actor) {
  assertPermission(database, actor, 'products.prices.manage');
  const baseCurrency = database.prepare(
    'SELECT setting_value FROM app_settings WHERE setting_key = ?'
  ).get('base_currency_code');
  const categories = database.prepare(`
    SELECT id, name
    FROM categories
    WHERE is_active = 1
    ORDER BY name COLLATE NOCASE ASC
  `).all();
  const rows = database.prepare(`
    SELECT id, category_id, customer_group, minimum_cost_scaled,
      adjustment_type, adjustment_value
    FROM category_profit_rules
    WHERE is_active = 1
    ORDER BY category_id, customer_group, minimum_cost_scaled ASC
  `).all();
  const currencies = database.prepare(`
    SELECT code, name, symbol, minor_unit_digits
    FROM currencies
    WHERE is_active = 1
    ORDER BY code ASC
  `).all().map((currency) => ({
    code: currency.code,
    name: currency.name,
    symbol: currency.symbol || '',
    minorUnitDigits: Number(currency.minor_unit_digits),
  }));
  return {
    baseCurrencyCode: baseCurrency?.setting_value?.toUpperCase() || 'AFN',
    currencies,
    categories: categories.map((item) => ({ id: item.id, name: item.name })),
    rules: rows.map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      customerGroup: row.customer_group,
      minimumCostScaled: Number(row.minimum_cost_scaled),
      minimumCost: Number(row.minimum_cost_scaled) / Number(PRICE_SCALE),
      adjustmentType: row.adjustment_type,
      adjustmentValue: row.adjustment_type === 'percentage'
        ? Number(row.adjustment_value) / 100
        : Number(row.adjustment_value) / Number(PRICE_SCALE),
    })),
  };
}

function saveCategoryPricingSettings(database, actor, input) {
  assertPermission(database, actor, 'products.prices.manage');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('اطلاعات قواعد قیمت‌گذاری معتبر نیست.');
  }
  const requestedCategoryIds = Array.isArray(input.categoryIds)
    ? input.categoryIds
    : [input.categoryId];
  const categoryIds = [...new Set(requestedCategoryIds
    .filter((id) => typeof id === 'string')
    .map((id) => id.trim())
    .filter(Boolean))];
  if (categoryIds.length === 0) {
    throw new Error('حداقل یک دسته‌بندی را انتخاب کن.');
  }
  if (categoryIds.length > 1000) {
    throw new Error('تعداد دسته‌بندی‌های انتخاب‌شده بیش از حد مجاز است.');
  }
  const rawRules = input.rules;
  if (!Array.isArray(rawRules) || rawRules.length > 300) {
    throw new Error('فهرست قواعد قیمت‌گذاری معتبر نیست.');
  }
  const categoryPlaceholders = categoryIds.map(() => '?').join(', ');
  const categories = database.prepare(`
    SELECT id, name, is_active
    FROM categories
    WHERE id IN (${categoryPlaceholders})
  `).all(...categoryIds);
  if (
    categories.length !== categoryIds.length ||
    categories.some((category) => !category.is_active)
  ) {
    throw new Error('یک یا چند دسته‌بندی انتخاب‌شده فعال یا معتبر نیست.');
  }

  const seen = new Set();
  const validated = rawRules.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`قاعده شماره ${index + 1} معتبر نیست.`);
    }
    if (!CUSTOMER_GROUPS.has(item.customerGroup)) {
      throw new Error(`گروه مشتری در قاعده شماره ${index + 1} معتبر نیست.`);
    }
    if (!['percentage', 'fixed'].includes(item.adjustmentType)) {
      throw new Error(`نوع افزایش قیمت در قاعده شماره ${index + 1} معتبر نیست.`);
    }
    const minimumCostScaled = parseScaledAmount(item.minimumCost, 'آستانه هزینه تهیه هر واحد');
    const adjustmentValue = item.adjustmentType === 'percentage'
      ? parsePercentage(item.adjustmentValue)
      : parseScaledAmount(item.adjustmentValue, 'مبلغ افزایش');
    if (item.adjustmentType === 'fixed' && adjustmentValue <= 0) {
      throw new Error('مبلغ افزایش ثابت باید بیشتر از صفر باشد.');
    }
    const key = `${item.customerGroup}:${minimumCostScaled}`;
    if (seen.has(key)) throw new Error('برای هر گروه مشتری، آستانه تکراری مجاز نیست.');
    seen.add(key);
    return {
      id: crypto.randomUUID(),
      customerGroup: item.customerGroup,
      minimumCostScaled,
      adjustmentType: item.adjustmentType,
      adjustmentValue,
    };
  });

  const createdAt = new Date().toISOString();
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare(`
      DELETE FROM category_profit_rules
      WHERE category_id IN (${categoryPlaceholders})
    `).run(...categoryIds);

    const insert = database.prepare(`
      INSERT INTO category_profit_rules (
        id, category_id, customer_group, minimum_cost_scaled,
        adjustment_type, adjustment_value, is_active, created_at,
        created_by_user_id, updated_at, updated_by_user_id
      )
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, NULL, NULL)
    `);
    const audit = database.prepare(`
      INSERT INTO audit_logs (
        id, actor_user_id, actor_username, actor_display_name,
        action_key, entity_type, entity_id, details_json, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const auditRules = validated.map(({
      customerGroup, minimumCostScaled, adjustmentType, adjustmentValue,
    }) => ({
      customerGroup, minimumCostScaled, adjustmentType, adjustmentValue,
    }));

    for (const category of categories) {
      for (const rule of validated) {
        insert.run(
          crypto.randomUUID(), category.id, rule.customerGroup,
          rule.minimumCostScaled, rule.adjustmentType, rule.adjustmentValue,
          createdAt, actor.id
        );
      }
      audit.run(
        crypto.randomUUID(), actor.id, actor.username, actor.displayName,
        'products.category_pricing.updated', 'category', category.id,
        JSON.stringify({
          categoryName: category.name,
          appliedToCategoryCount: categories.length,
          ruleCount: validated.length,
          rules: auditRules,
        }),
        createdAt
      );
    }
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* بازگشت تراکنش در صورت شکست */ }
    throw error;
  }
  return getCategoryPricingSettings(database, actor);
}

module.exports = { getCategoryPricingSettings, saveCategoryPricingSettings };
