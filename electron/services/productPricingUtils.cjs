const VALUE_SCALE = 1_000_000n;
const MAX_SAFE_SCALED = BigInt(Number.MAX_SAFE_INTEGER);

// محاسبه بهای موزون واحد پایه از لایه‌های FIFO باقی‌مانده در یک تاریخ مشخص.
function getProductUnitCosts(database, productIds, asOfValue = new Date().toISOString()) {
  if (!Array.isArray(productIds) || productIds.length === 0) return new Map();

  const parsedAsOf = new Date(asOfValue);
  if (!Number.isFinite(parsedAsOf.getTime())) {
    throw new Error('تاریخ محاسبه بهای تمام‌شده معتبر نیست.');
  }
  const asOf = parsedAsOf.toISOString();
  const placeholders = productIds.map(() => '?').join(', ');

  const layerRows = database.prepare(`
    SELECT
      layer.product_id AS productId,
      layer.valuation_currency_code AS currencyCode,
      layer.unit_cost_scaled AS unitCostScaled,
      layer.original_quantity_base_scaled
        - COALESCE(SUM(
            CASE
              WHEN outbound_document.status = 'posted'
                AND outbound_movement.movement_at IS NOT NULL
                AND date(outbound_movement.movement_at) <= date(?)
                THEN allocation.allocated_quantity_base_scaled
              ELSE 0
            END
          ), 0) AS remainingQuantityScaled
    FROM inventory_cost_layers AS layer
    JOIN inventory_movements AS inbound_movement
      ON inbound_movement.id = layer.source_movement_id
    JOIN inventory_documents AS inbound_document
      ON inbound_document.id = inbound_movement.document_id
      AND inbound_document.status = 'posted'
    LEFT JOIN inventory_fifo_allocations AS allocation
      ON allocation.cost_layer_id = layer.id
    LEFT JOIN inventory_movements AS outbound_movement
      ON outbound_movement.id = allocation.outbound_movement_id
    LEFT JOIN inventory_documents AS outbound_document
      ON outbound_document.id = outbound_movement.document_id
    WHERE layer.product_id IN (${placeholders})
      AND date(inbound_movement.movement_at) <= date(?)
    GROUP BY layer.id
    HAVING remainingQuantityScaled > 0
    ORDER BY layer.received_at ASC, layer.created_at ASC, layer.id ASC
  `).all(asOf, ...productIds, asOf);

  const groups = new Map();
  for (const row of layerRows) {
    if (
      !Number.isSafeInteger(row.remainingQuantityScaled) ||
      !Number.isSafeInteger(row.unitCostScaled)
    ) {
      throw new Error('مقادیر لایه‌های بهای تمام‌شده خارج از محدوده مجاز است.');
    }

    const quantity = BigInt(row.remainingQuantityScaled);
    const unitCost = BigInt(row.unitCostScaled);
    if (quantity <= 0n || unitCost < 0n) continue;

    const key = `${row.productId}|${row.currencyCode}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        productId: row.productId,
        currencyCode: row.currencyCode,
        weightedCostNumerator: 0n,
        remainingQuantityScaled: 0n,
      };
      groups.set(key, group);
    }
    group.weightedCostNumerator += unitCost * quantity;
    group.remainingQuantityScaled += quantity;
  }

  const latestRows = database.prepare(`
    WITH ranked_layers AS (
      SELECT
        layer.product_id AS productId,
        layer.valuation_currency_code AS currencyCode,
        layer.unit_cost_scaled AS unitCostScaled,
        ROW_NUMBER() OVER (
          PARTITION BY layer.product_id, layer.valuation_currency_code
          ORDER BY layer.received_at DESC, layer.created_at DESC, layer.id DESC
        ) AS layer_rank
      FROM inventory_cost_layers AS layer
      JOIN inventory_movements AS inbound_movement
        ON inbound_movement.id = layer.source_movement_id
      JOIN inventory_documents AS inbound_document
        ON inbound_document.id = inbound_movement.document_id
        AND inbound_document.status = 'posted'
      WHERE layer.product_id IN (${placeholders})
        AND date(inbound_movement.movement_at) <= date(?)
    )
    SELECT productId, currencyCode, unitCostScaled
    FROM ranked_layers
    WHERE layer_rank = 1
  `).all(...productIds, asOf);

  const result = new Map();
  const append = (productId, value) => {
    if (!result.has(productId)) result.set(productId, []);
    result.get(productId).push(value);
  };

  for (const group of groups.values()) {
    const unitCostScaled = (
      group.weightedCostNumerator
      + group.remainingQuantityScaled / 2n
    ) / group.remainingQuantityScaled;
    if (unitCostScaled > MAX_SAFE_SCALED) {
      throw new Error('میانگین بهای تمام‌شده یکی از کالاها خارج از محدوده مجاز است.');
    }
    append(group.productId, {
      currencyCode: group.currencyCode,
      unitCostScaled: Number(unitCostScaled),
      unitCost: Number(unitCostScaled) / Number(VALUE_SCALE),
      remainingQuantityScaled: Number(group.remainingQuantityScaled),
      isWeightedAverage: true,
      isLastKnown: false,
    });
  }

  // برای کالای تمام‌شده، آخرین بهای ثبت‌شده فقط به‌عنوان مرجع نمایش داده می‌شود.
  for (const row of latestRows) {
    const key = `${row.productId}|${row.currencyCode}`;
    if (groups.has(key)) continue;

    const unitCostScaled = Number(row.unitCostScaled);
    if (!Number.isSafeInteger(unitCostScaled)) {
      throw new Error('آخرین بهای تمام‌شده یکی از کالاها معتبر نیست.');
    }
    append(row.productId, {
      currencyCode: row.currencyCode,
      unitCostScaled,
      unitCost: unitCostScaled / Number(VALUE_SCALE),
      remainingQuantityScaled: 0,
      isWeightedAverage: false,
      isLastKnown: true,
    });
  }

  return result;
}

// محاسبه قیمت فروش از بهای تمام‌شده با سود افزوده بر بهای تمام‌شده.
// حاشیه سود با واحد صدم درصد (basis points) ذخیره می‌شود.
function calculateSalePriceScaled(unitCostScaled, profitMarginBasisPoints = 0) {
  const cost = BigInt(unitCostScaled);
  const margin = BigInt(profitMarginBasisPoints);
  if (cost < 0n || margin < 0n || margin > 100_000n) {
    throw new Error('بهای تمام‌شده یا درصد سود معتبر نیست.');
  }
  const salePrice = (cost * (10_000n + margin) + 5_000n) / 10_000n;
  if (salePrice > MAX_SAFE_SCALED) {
    throw new Error('قیمت فروش محاسبه‌شده خارج از محدوده مجاز است.');
  }
  return Number(salePrice);
}

// دریافت قواعد فعال دسته‌بندی‌ها به شکل Map دسته‌بندی ← آستانه‌ها.
function getCategoryPricingRules(database, categoryIds) {
  const ids = [...new Set((categoryIds || []).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => '?').join(', ');
  const rows = database.prepare(`
    SELECT
      id,
      category_id AS categoryId,
      customer_group AS customerGroup,
      minimum_cost_scaled AS minimumCostScaled,
      adjustment_type AS adjustmentType,
      adjustment_value AS adjustmentValue
    FROM category_profit_rules
    WHERE is_active = 1
      AND category_id IN (${placeholders})
    ORDER BY category_id, customer_group, minimum_cost_scaled ASC
  `).all(...ids);
  const result = new Map();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.minimumCostScaled) || !Number.isSafeInteger(row.adjustmentValue)) {
      throw new Error('یکی از قواعد قیمت‌گذاری خارج از محدوده مجاز است.');
    }
    const rules = result.get(row.categoryId) || [];
    rules.push({
      id: row.id,
      customerGroup: row.customerGroup,
      minimumCostScaled: row.minimumCostScaled,
      adjustmentType: row.adjustmentType,
      adjustmentValue: row.adjustmentValue,
    });
    result.set(row.categoryId, rules);
  }
  return result;
}

// انتخاب بالاترین آستانه‌ای که بهای تمام‌شده به آن رسیده است.
function getApplicableCategoryPricingRule(rules, customerGroup, costScaled) {
  const cost = BigInt(costScaled);
  return (rules || [])
    .filter((rule) =>
      rule.customerGroup === customerGroup &&
      BigInt(rule.minimumCostScaled) <= cost
    )
    .sort((first, second) =>
      first.minimumCostScaled === second.minimumCostScaled
        ? 0
        : first.minimumCostScaled > second.minimumCostScaled ? -1 : 1
    )[0] || null;
}

// محاسبه قیمت پیشنهادی از روی یک قاعده درصدی یا مبلغ ثابت.
function calculateCategorySalePriceScaled(unitCostScaled, rule) {
  const cost = BigInt(unitCostScaled);
  if (!rule) return null;
  let result;
  if (rule.adjustmentType === 'percentage') {
    result = (cost * (10_000n + BigInt(rule.adjustmentValue)) + 5_000n) / 10_000n;
  } else if (rule.adjustmentType === 'fixed') {
    result = cost + BigInt(rule.adjustmentValue);
  } else {
    throw new Error('نوع افزایش قیمت معتبر نیست.');
  }
  if (result < 0n || result > MAX_SAFE_SCALED) {
    throw new Error('قیمت فروش محاسبه‌شده خارج از محدوده مجاز است.');
  }
  return Number(result);
}

module.exports = {
  getProductUnitCosts,
  calculateSalePriceScaled,
  getCategoryPricingRules,
  getApplicableCategoryPricingRule,
  calculateCategorySalePriceScaled,
};
