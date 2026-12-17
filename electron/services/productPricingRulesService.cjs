const crypto = require('node:crypto');

const { assertPermission } = require('./authorizationService.cjs');

const VALUE_SCALE = 1_000_000n;
const MAX_SAFE_SCALED = BigInt(Number.MAX_SAFE_INTEGER);
const CUSTOMER_GROUPS = new Set(['retail', 'wholesale', 'partner']);

function normalizeNumber(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632))
    .replace(/[٫]/g, '.')
    .replace(/[٬,\s]/g, '')
    .trim();
}

function parseScaled(value, label) {
  const text = normalizeNumber(value);
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) {
    throw new Error(`${label} باید عددی نامنفی با حداکثر شش رقم اعشار باشد.`);
  }
  const scaled = BigInt(match[1]) * VALUE_SCALE
    + BigInt((match[2] || '').padEnd(6, '0') || '0');
  if (scaled > MAX_SAFE_SCALED) {
    throw new Error(`${label} از محدوده مجاز بیشتر است.`);
  }
  return Number(scaled);
}

function parseBasisPoints(value) {
  const text = normalizeNumber(value);
  const match = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const result = BigInt(match[1]) * 100n
    + BigInt((match[2] || '').padEnd(2, '0') || '0');
  return result <= 100_000n ? Number(result) : null;
}

function getCategoryPricingSettings(database, actor) {
  assertPermission(database, actor, 'products.pricing_rules.manage');

  const baseCurrency = database.prepare(
    'SELECT setting_value FROM app_settings WHERE setting_key = ?'
  ).get('base_currency_code');

  const categories = database.prepare(`
    SELECT id, name
    FROM categories
    WHERE is_active = 1
    ORDER BY name COLLATE NOCASE ASC
  `).all().map((row) => ({ id: row.id, name: row.name }));

  const rules = database.prepare(`
    SELECT
      rule.id,
      rule.category_id AS categoryId,
      category.name AS categoryName,
      rule.customer_group AS customerGroup,
      rule.minimum_cost_scaled AS minimumCostScaled,
      rule.adjustment_type AS adjustmentType,
      rule.adjustment_value AS adjustmentValue,
      rule.created_at AS createdAt
    FROM category_pricing_rules AS rule
    JOIN categories AS category ON category.id = rule.category_id
    ORDER BY category.name COLLATE NOCASE ASC,
      rule.customer_group ASC,
      rule.minimum_cost_scaled DESC
  `).all().map((row) => ({
    ...row,
    minimumCostScaled: Number(row.minimumCostScaled),
    adjustmentValue: Number(row.adjustmentValue),
    minimumCost: Number(row.minimumCostScaled) / Number(VALUE_SCALE),
    adjustmentAmount: row.adjustmentType === 'fixed'
      ? Number(row.adjustmentValue) / Number(VALUE_SCALE)
      : null,
    adjustmentPercent: row.adjustmentType === 'percentage'
      ? Number(row.adjustmentValue) / 100
      : null,
  }));

  return {
    baseCurrencyCode: baseCurrency?.setting_value?.toUpperCase() || 'AFN',
    categories,
    customerGroups: [
      { code: 'retail', name: 'مشتری عادی و تکی' },
      { code: 'wholesale', name: 'عمده‌فروش' },
      { code: 'partner', name: 'همکار' },
    ],
    rules,
  };
}

function saveCategoryPricingRules(database, actor, input) {
  assertPermission(database, actor, 'products.pricing_rules.manage');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('اطلاعات قواعد قیمت‌گذاری معتبر نیست.');
  }

  const categoryId = typeof input.categoryId === 'string'
    ? input.categoryId.trim()
    : '';
  const customerGroup = input.customerGroup;
  if (!categoryId) throw new Error('دسته‌بندی را انتخاب کنید.');
  if (!CUSTOMER_GROUPS.has(customerGroup)) {
    throw new Error('گروه مشتری معتبر نیست.');
  }
  if (!Array.isArray(input.rules) || input.rules.length > 100) {
    throw new Error('فهرست قواعد باید آرایه‌ای با حداکثر ۱۰۰ ردیف باشد.');
  }

  const category = database.prepare(
    'SELECT id, name FROM categories WHERE id = ? AND is_active = 1'
  ).get(categoryId);
  if (!category) throw new Error('دسته‌بندی انتخاب‌شده فعال یا معتبر نیست.');

  const seenThresholds = new Set();
  const rules = input.rules.map((rule, index) => {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      throw new Error(`قاعده شماره ${index + 1} معتبر نیست.`);
    }
    const minimumCostScaled = parseScaled(rule.minimumCost, `آستانه قیمت ردیف ${index + 1}`);
    if (seenThresholds.has(minimumCostScaled)) {
      throw new Error('آستانه‌های یک گروه نباید تکراری باشند.');
    }
    seenThresholds.add(minimumCostScaled);

    if (!['percentage', 'fixed'].includes(rule.adjustmentType)) {
      throw new Error(`نوع افزایش قیمت در ردیف ${index + 1} معتبر نیست.`);
    }
    const adjustmentValue = rule.adjustmentType === 'percentage'
      ? parseBasisPoints(rule.adjustmentValue)
      : parseScaled(rule.adjustmentValue, `مبلغ افزایش ردیف ${index + 1}`);
    if (adjustmentValue === null) {
      throw new Error('درصد افزایش باید بین صفر تا ۱۰۰۰ و حداکثر دو رقم اعشار باشد.');
    }
    return { minimumCostScaled, adjustmentType: rule.adjustmentType, adjustmentValue };
  }).sort((a, b) => a.minimumCostScaled - b.minimumCostScaled);

  const createdAt = new Date().toISOString();
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare(`
      DELETE FROM category_pricing_rules
      WHERE category_id = ? AND customer_group = ?
    `).run(categoryId, customerGroup);

    const insert = database.prepare(`
      INSERT INTO category_pricing_rules (
        id, category_id, customer_group, minimum_cost_scaled,
        adjustment_type, adjustment_value, created_at, created_by_user_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const rule of rules) {
      insert.run(
        crypto.randomUUID(), categoryId, customerGroup,
        rule.minimumCostScaled, rule.adjustmentType, rule.adjustmentValue,
        createdAt, actor.id
      );
    }

    database.prepare(`
      INSERT INTO audit_logs (
        id, actor_user_id, actor_username, actor_display_name,
        action_key, entity_type, entity_id, details_json, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(), actor.id, actor.username, actor.displayName,
      'products.pricing_rules.updated', 'category', categoryId,
      JSON.stringify({
        categoryName: category.name, customerGroup, ruleCount: rules.length, rules,
      }),
      createdAt
    );
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* best effort */ }
    throw error;
  }
  return getCategoryPricingSettings(database, actor);
}

module.exports = { getCategoryPricingSettings, saveCategoryPricingRules };
