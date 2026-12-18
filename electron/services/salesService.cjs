const crypto = require('node:crypto');

const {
  getProductUnitCosts,
  calculateSalePriceScaled,
  getCategoryPricingRules,
  getApplicableCategoryPricingRule,
  calculateCategorySalePriceScaled,
} = require('./productPricingUtils.cjs');

const {
  assertPermission,
} = require('./authorizationService.cjs');

const {
  postSalesDocumentAccounting,
} = require('./accountingService.cjs');


// مقیاس ذخیره مقدار و قیمت در پایگاه داده
const VALUE_SCALE = 1_000_000n;


// محاسبه بزرگ‌ترین مقسوم‌علیه مشترک
function greatestCommonDivisor(first, second) {

  let a = BigInt(first);
  let b = BigInt(second);

  while (b !== 0n) {

    const remainder = a % b;

    a = b;
    b = remainder;

  }

  return a;

}


// بررسی عدد صحیح مثبت و امن
function validatePositiveInteger(value, label) {

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number <= 0
  ) {
    throw new Error(`${label} معتبر نیست.`);
  }

  return number;

}


// محاسبه نسبت تبدیل واحد انتخاب‌شده به واحد پایه کالا
function resolveSalesUnitConversion(row) {

  // واحد پایه همیشه نسبت تبدیل یک به یک دارد.
  if (Number(row.is_base_unit) === 1) {

    return {
      conversionNum: 1,
      conversionDen: 1,
    };

  }


  // واحد بسته‌بندی از ضریب اختصاصی همان کالا استفاده می‌کند.
  if (row.unit_kind === 'package') {

    return {
      conversionNum: validatePositiveInteger(
        row.conversion_num,
        `صورت ضریب تبدیل واحد «${row.unit_name}»`
      ),

      conversionDen: validatePositiveInteger(
        row.conversion_den,
        `مخرج ضریب تبدیل واحد «${row.unit_name}»`
      ),
    };

  }


  // واحد استاندارد باید با واحد پایه هم‌بُعد باشد.
  if (row.unit_kind === 'standard') {

    if (
      row.dimension_code !==
      row.base_unit_dimension_code
    ) {
      throw new Error(
        `واحد «${row.unit_name}» با واحد پایه کالا هم‌بُعد نیست.`
      );
    }


    const unitNum = validatePositiveInteger(
      row.reference_factor_num,
      `ضریب واحد «${row.unit_name}»`
    );

    const unitDen = validatePositiveInteger(
      row.reference_factor_den,
      `مخرج واحد «${row.unit_name}»`
    );

    const baseNum = validatePositiveInteger(
      row.base_reference_factor_num,
      'ضریب واحد پایه'
    );

    const baseDen = validatePositiveInteger(
      row.base_reference_factor_den,
      'مخرج واحد پایه'
    );


    // نسبت تبدیل واحد انتخابی به واحد پایه
    const numerator =
      BigInt(unitNum) * BigInt(baseDen);

    const denominator =
      BigInt(unitDen) * BigInt(baseNum);


    // ساده‌سازی نسبت
    const divisor = greatestCommonDivisor(
      numerator,
      denominator
    );

    const conversionNum = numerator / divisor;
    const conversionDen = denominator / divisor;


    if (
      conversionNum > BigInt(Number.MAX_SAFE_INTEGER) ||
      conversionDen > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      throw new Error(
        `نسبت تبدیل واحد «${row.unit_name}» خارج از محدوده مجاز است.`
      );
    }


    return {
      conversionNum: Number(conversionNum),
      conversionDen: Number(conversionDen),
    };

  }


  throw new Error(
    `نوع واحد «${row.unit_name}» قابل استفاده نیست.`
  );

}



// محاسبه قیمت واحد با حفظ دقت شش‌رقمی و گردکردن نیم‌به‌بالا
function calculateConvertedSalePriceScaled(
  basePriceScaled,
  conversionNum,
  conversionDen
) {
  const numerator =
    BigInt(basePriceScaled) * BigInt(conversionNum);
  const denominator = BigInt(conversionDen);
  const rounded = (
    numerator + denominator / 2n
  ) / denominator;

  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(
      'قیمت محاسبه‌شده واحد کالا از محدوده مجاز بیشتر است.'
    );
  }

  return Number(rounded);
}

// دریافت اطلاعات لازم برای فرم ثبت فروش
function getSalesFormOptions(database, actor, priceAsOfValue = new Date().toISOString()) {

  // بررسی مجوز ثبت فروش
  assertPermission(
    database,
    actor,
    'sales.create'
  );

  const parsedPriceAsOf = new Date(priceAsOfValue);
  if (!Number.isFinite(parsedPriceAsOf.getTime())) {
    throw new Error('زمان مبنای انتخاب قیمت فروش معتبر نیست.');
  }
  const priceAsOf = parsedPriceAsOf.toISOString();


  // دریافت ارز مبنای حساب‌یار
  const baseCurrencySetting = database.prepare(`
    SELECT setting_value
    FROM app_settings
    WHERE setting_key = ?
  `).get('base_currency_code');


  if (!baseCurrencySetting?.setting_value) {
    throw new Error(
      'ارز مبنای حساب‌یار در تنظیمات مشخص نشده است.'
    );
  }


  const baseCurrencyCode =
    baseCurrencySetting.setting_value.toUpperCase();


  // دریافت ارزهای فعال
  const currencies = database.prepare(`
    SELECT
      code,
      name,
      symbol,
      minor_unit_digits
    FROM currencies
    WHERE is_active = 1
    ORDER BY
      CASE WHEN code = ? THEN 0 ELSE 1 END,
      code ASC
  `).all(baseCurrencyCode).map((currency) => ({

    code: currency.code,
    name: currency.name,
    symbol: currency.symbol || '',

    minorUnitDigits: Number(
      currency.minor_unit_digits
    ),

  }));


  // اطمینان از فعال بودن ارز مبنای سیستم
  if (
    !currencies.some(
      (currency) => currency.code === baseCurrencyCode
    )
  ) {
    throw new Error(
      'ارز مبنای حساب‌یار در فهرست ارزهای فعال وجود ندارد.'
    );
  }


  // محاسبه موجودی فعلی از گردش‌های ثبت‌نهایی‌شده
  const stockRows = database.prepare(`
    SELECT

      movement.product_id,

      SUM(
        CASE

          WHEN movement.movement_direction = 'in'
            THEN movement.base_quantity_scaled

          WHEN movement.movement_direction = 'out'
            THEN -movement.base_quantity_scaled

          ELSE 0

        END
      ) AS stock_scaled

    FROM inventory_movements AS movement

    JOIN inventory_documents AS document
      ON document.id = movement.document_id

    WHERE document.status = 'posted'

    GROUP BY movement.product_id
  `).all();


  const stockByProduct = new Map();

  for (const row of stockRows) {

    const stockScaled = Number(
      row.stock_scaled ?? 0
    );

    if (!Number.isSafeInteger(stockScaled)) {
      throw new Error(
        'مقدار موجودی یکی از کالاها خارج از محدوده مجاز است.'
      );
    }

    stockByProduct.set(
      row.product_id,
      stockScaled
    );

  }


  // دریافت کالاهای فعال و واحدهای فعال اختصاصی آن‌ها
  const productRows = database.prepare(`
    SELECT

      product.id AS product_id,
      product.code AS product_code,
      product.name AS product_name,
      product.category_id,
      product.base_quantity_decimal_places,
      product.target_profit_margin_basis_points,
      product.has_custom_profit_margin,

      base_unit.id AS base_unit_id,
      base_unit.name AS base_unit_name,
      base_unit.symbol AS base_unit_symbol,

      base_unit.dimension_code
        AS base_unit_dimension_code,

      base_unit.reference_factor_num
        AS base_reference_factor_num,

      base_unit.reference_factor_den
        AS base_reference_factor_den,

      product_unit.id AS product_unit_id,
      product_unit.unit_id,
      product_unit.is_base_unit,
      product_unit.conversion_num,
      product_unit.conversion_den,
      product_unit.input_decimal_places,

      unit.name AS unit_name,
      unit.symbol AS unit_symbol,
      unit.unit_kind,
      unit.dimension_code,
      unit.reference_factor_num,
      unit.reference_factor_den

    FROM products AS product

    JOIN units AS base_unit
      ON base_unit.id = product.base_unit_id
      AND base_unit.is_active = 1

    JOIN product_units AS product_unit
      ON product_unit.product_id = product.id
      AND product_unit.is_active = 1

    JOIN units AS unit
      ON unit.id = product_unit.unit_id
      AND unit.is_active = 1

    WHERE product.is_active = 1

    ORDER BY
      product.name COLLATE NOCASE ASC,
      product_unit.is_base_unit DESC,
      unit.name COLLATE NOCASE ASC

  `).all();

  const unitCostsByProduct = getProductUnitCosts(
    database,
    Array.from(new Set(productRows.map((row) => row.product_id))),
    priceAsOf
  );
  const categoryPricingRulesByCategory = getCategoryPricingRules(
    database,
    productRows.map((row) => row.category_id)
  );

  // دریافت قیمت فروش مؤثر در زمان فاکتور؛ قیمت‌های آینده زودتر فعال نمی‌شوند
  const priceRows = database.prepare(`
    WITH ranked_prices AS (
      SELECT
        price.product_id, price.product_unit_id, price.currency_code,
        price.unit_price_scaled, price.effective_at, price.is_void,
        currency.name AS currency_name,
        currency.symbol AS currency_symbol,
        currency.minor_unit_digits,
        ROW_NUMBER() OVER (
          PARTITION BY price.product_unit_id, price.currency_code
          ORDER BY price.effective_at DESC, price.created_at DESC, price.id DESC
        ) AS effective_rank
      FROM product_prices AS price
      JOIN product_units AS product_unit
        ON product_unit.id = price.product_unit_id AND product_unit.is_active = 1
      JOIN currencies AS currency
        ON currency.code = price.currency_code AND currency.is_active = 1
      WHERE price.price_type = 'sale'
        AND price.is_current = 1
        AND price.effective_at <= ?
    )
    SELECT * FROM ranked_prices
    WHERE effective_rank = 1 AND is_void = 0
    ORDER BY currency_code ASC
  `).all(priceAsOf);


  // گروه‌بندی قیمت‌ها بر اساس واحد اختصاصی کالا
  const pricesByProductUnit = new Map();

  for (const row of priceRows) {

    const unitPriceScaled = Number(
      row.unit_price_scaled
    );

    if (!Number.isSafeInteger(unitPriceScaled)) {
      throw new Error(
        'یکی از قیمت‌های فروش خارج از محدوده مجاز است.'
      );
    }


    if (!pricesByProductUnit.has(row.product_unit_id)) {
      pricesByProductUnit.set(
        row.product_unit_id,
        []
      );
    }


    pricesByProductUnit.get(
      row.product_unit_id
    ).push({

      currencyCode: row.currency_code,
      currencyName: row.currency_name,
      currencySymbol: row.currency_symbol || '',

      minorUnitDigits: Number(
        row.minor_unit_digits
      ),

      unitPriceScaled,

      unitPrice:
        unitPriceScaled / Number(VALUE_SCALE),

    });

  }


  // گروه‌بندی اطلاعات واحدها بر اساس کالا
  const productsById = new Map();


  for (const row of productRows) {

    // ایجاد اطلاعات اولیه کالا
    if (!productsById.has(row.product_id)) {

      const availableStockScaled =
        stockByProduct.get(row.product_id) ?? 0;


      productsById.set(row.product_id, {

        id: row.product_id,
        code: row.product_code,
        name: row.product_name,
        categoryId: row.category_id,

        baseQuantityDecimalPlaces: Number(
          row.base_quantity_decimal_places
        ),
        targetProfitMarginBasisPoints: Number(
          row.target_profit_margin_basis_points ?? 0
        ),
        hasCustomProfitMargin: Boolean(row.has_custom_profit_margin),
        categoryPricingRules: categoryPricingRulesByCategory.get(row.category_id) || [],
        unitCosts: unitCostsByProduct.get(row.product_id) || [],

        baseUnit: {

          id: row.base_unit_id,
          name: row.base_unit_name,
          symbol: row.base_unit_symbol || '',

        },

        availableStockScaled,

        availableStock:
          availableStockScaled / Number(VALUE_SCALE),

        // کالا فقط در صورت داشتن موجودی مثبت قابل فروش است.
        canSell: availableStockScaled > 0,

        productUnits: [],

      });

    }


    // محاسبه نسبت تبدیل واحد انتخاب‌شده
    const conversion = resolveSalesUnitConversion(row);


    // افزودن واحد و قیمت‌های فروش آن
    productsById.get(row.product_id).productUnits.push({

      productUnitId: row.product_unit_id,
      unitId: row.unit_id,

      name: row.unit_name,
      symbol: row.unit_symbol || '',

      isBaseUnit:
        Number(row.is_base_unit) === 1,

      conversionNum: conversion.conversionNum,
      conversionDen: conversion.conversionDen,

      inputDecimalPlaces: Number(
        row.input_decimal_places
      ),

      salePrices:
        pricesByProductUnit.get(row.product_unit_id) || [],

    });

  }


  const pricingGroups = ['retail', 'wholesale', 'partner'];
  for (const product of productsById.values()) {
    const baseUnit = product.productUnits.find((unit) => unit.isBaseUnit);
    if (!baseUnit) continue;

    const baseCurrencyCost = product.unitCosts.find(
      (cost) => cost.currencyCode === baseCurrencyCode
    );
    const baseCurrency = currencies.find(
      (currency) => currency.code === baseCurrencyCode
    );
    product.salePricesByGroup = {};

    for (const customerGroup of pricingGroups) {
      const basePrices = baseUnit.salePrices.map((price) => ({ ...price }));
      const hasManualBasePrice = basePrices.some(
        (price) => price.currencyCode === baseCurrencyCode
      );
      const applicableRule = baseCurrencyCost
        ? getApplicableCategoryPricingRule(
            product.categoryPricingRules,
            customerGroup,
            baseCurrencyCost.unitCostScaled
          )
        : null;
      const hasCustomMargin = product.hasCustomProfitMargin
        || product.targetProfitMarginBasisPoints > 0;
      // قیمت اختصاصی ثبت‌شده برای کالا همیشه بر سود هدف و قواعد دسته‌بندی اولویت دارد.
      // فقط در نبود قیمت دستیِ ارز مبنا، قیمت از بهای تمام‌شده محاسبه می‌شود.
      const shouldCalculateFromCost = Boolean(baseCurrencyCost) && !hasManualBasePrice;

      if (shouldCalculateFromCost) {

        const unitPriceScaled = hasCustomMargin
          ? calculateSalePriceScaled(
              baseCurrencyCost.unitCostScaled,
              product.targetProfitMarginBasisPoints
            )
          : applicableRule
            ? calculateCategorySalePriceScaled(baseCurrencyCost.unitCostScaled, applicableRule)
            : baseCurrencyCost.unitCostScaled;

        basePrices.push({
          currencyCode: baseCurrencyCode,
          currencyName: baseCurrency?.name || baseCurrencyCode,
          currencySymbol: baseCurrency?.symbol || '',
          minorUnitDigits: baseCurrency?.minorUnitDigits ?? 2,
          unitPriceScaled,
          unitPrice: unitPriceScaled / Number(VALUE_SCALE),
          isDerived: true,
          isCostBased: true,
          pricingGroup: customerGroup,
        });
      }

      product.salePricesByGroup[customerGroup] = {};
      for (const productUnit of product.productUnits) {
        const unitPrices = (productUnit.isBaseUnit ? basePrices : productUnit.salePrices)
          .map((price) => ({ ...price }));
        const existingCurrencies = new Set(unitPrices.map((price) => price.currencyCode));

        if (!productUnit.isBaseUnit) {
          for (const basePrice of basePrices) {
            if (existingCurrencies.has(basePrice.currencyCode)) continue;
            const unitPriceScaled = calculateConvertedSalePriceScaled(
              basePrice.unitPriceScaled,
              productUnit.conversionNum,
              productUnit.conversionDen
            );
            unitPrices.push({
              ...basePrice,
              unitPriceScaled,
              unitPrice: unitPriceScaled / Number(VALUE_SCALE),
              isDerived: true,
            });
          }
        }

        unitPrices.sort((first, second) =>
          first.currencyCode.localeCompare(second.currencyCode)
        );
        product.salePricesByGroup[customerGroup][productUnit.productUnitId] = unitPrices;
      }
    }

    for (const productUnit of product.productUnits) {
      productUnit.salePricesByGroup = Object.fromEntries(
        pricingGroups.map((group) => [
          group,
          product.salePricesByGroup[group][productUnit.productUnitId] || [],
        ])
      );
      productUnit.salePrices = productUnit.salePricesByGroup.retail;
    }
  }

  const customers = database.prepare(`
    SELECT
      party.id,
      party.name,
      party.pricing_group AS pricingGroup
    FROM parties AS party
    JOIN party_role_assignments AS assignment
      ON assignment.party_id = party.id
      AND assignment.role_code = 'customer'
      AND assignment.is_active = 1
    WHERE party.is_active = 1
    ORDER BY party.name COLLATE NOCASE ASC
  `).all().map((party) => ({
    id: party.id,
    name: party.name,
    pricingGroup: party.pricingGroup || 'retail',
  }));

  // فهرست صندوق‌ها و بانک‌های مجاز برای دریافت وجه فروش
  let moneyLocations = [];
  let canReceivePayments = false;
  try {
    assertPermission(database, actor, 'finance.transactions.create');
    canReceivePayments = true;
    moneyLocations = database.prepare(`
      SELECT location.id, location.name, location.location_type AS locationType,
        location.currency_code AS currencyCode, currency.name AS currencyName,
        currency.symbol AS currencySymbol, location.account_id AS accountId
      FROM money_locations AS location
      JOIN currencies AS currency ON currency.code = location.currency_code
      JOIN chart_of_accounts AS account ON account.id = location.account_id
      WHERE location.is_active = 1 AND account.is_active = 1 AND account.is_postable = 1
      ORDER BY location.location_type, location.name
    `).all();
  } catch {
    // مشاهده کالا و قیمت برای کاربری که مجوز دریافت وجه ندارد همچنان ممکن است.
  }

  // نرخ تبدیل ارزهای فعال و صندوق‌ها به ارز مبنای تاریخ فاکتور
  const documentDateForRates = priceAsOf.slice(0, 10);
  const exchangeRatesToBase = {};
  for (const currency of currencies) {
    try {
      exchangeRatesToBase[currency.code] = getSalesExchangeRate(
        database, currency.code, baseCurrencyCode, documentDateForRates
      );
    } catch {
      // فقط ارزهایی که واقعاً در فاکتور استفاده شوند به نرخ معتبر نیاز دارند.
    }
  }
  moneyLocations = moneyLocations.map((location) => {
    try {
      return {
        ...location,
        exchangeRateToBase: getSalesExchangeRate(
          database, location.currencyCode, baseCurrencyCode, documentDateForRates
        ),
      };
    } catch {
      return { ...location, exchangeRateToBase: null };
    }
  });

  // تحویل اطلاعات مرتب‌شده به رابط کاربری
  return {
    baseCurrencyCode,
    currencies,
    customers,
    products: Array.from(productsById.values()),
    moneyLocations,
    exchangeRatesToBase,
    canReceivePayments,
  };

}


// تبدیل ارقام فارسی و عربی و یکسان‌سازی جداکننده اعشار
function normalizeSalesNumber(value) {

  return String(value)
    .replace(/[۰-۹]/g, (digit) =>
      String(digit.charCodeAt(0) - 1776)
    )
    .replace(/[٠-٩]/g, (digit) =>
      String(digit.charCodeAt(0) - 1632)
    )
    .replace(/٫/g, '.')
    .replace(/٬/g, '');

}


// تبدیل عدد اعشاری به عدد صحیح با مقیاس یک میلیون
function parseSalesDecimal(
  value,
  label,
  maximumDecimalPlaces,
  allowZero = false
) {

  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    (typeof value === 'number' && !Number.isFinite(value))
  ) {
    throw new Error(`${label} معتبر نیست.`);
  }


  const text = normalizeSalesNumber(value).trim();

  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);

  if (!match) {
    throw new Error(
      `${label} باید یک عدد معتبر و نامنفی باشد.`
    );
  }


  const fraction = match[2] || '';

  // صفرهای انتهایی در دقت اعشار مؤثر نیستند
  const effectiveFraction = fraction.replace(/0+$/, '');

  if (
    effectiveFraction.length > maximumDecimalPlaces ||
    effectiveFraction.length > 6
  ) {
    throw new Error(
      `${label} حداکثر می‌تواند ${maximumDecimalPlaces} رقم اعشار داشته باشد.`
    );
  }


  // تبدیل مقدار به مقیاس صحیح با استفاده از BigInt
  const decimalPart = BigInt(
    fraction.padEnd(6, '0').slice(0, 6) || '0'
  );

  const scaledValue =
    BigInt(match[1]) * VALUE_SCALE + decimalPart;


  if (!allowZero && scaledValue <= 0n) {
    throw new Error(
      `${label} باید بزرگ‌تر از صفر باشد.`
    );
  }

  if (allowZero && scaledValue < 0n) {
    throw new Error(
      `${label} نمی‌تواند منفی باشد.`
    );
  }


  if (
    scaledValue > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error(
      `${label} از محدوده مجاز بیشتر است.`
    );
  }


  return scaledValue;

}


// اعتبارسنجی تاریخ فاکتور
function validateSalesDate(value) {

  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new Error('تاریخ فاکتور معتبر نیست.');
  }


  const parsedDate = new Date(
    `${value}T00:00:00.000Z`
  );


  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== value
  ) {
    throw new Error('تاریخ واردشده وجود ندارد.');
  }


  return value;

}


// اعتبارسنجی متن‌های اختیاری فاکتور
function getOptionalSalesText(
  value,
  label,
  maximumLength
) {

  if (value === undefined || value === null) {
    return null;
  }


  if (typeof value !== 'string') {
    throw new Error(`${label} معتبر نیست.`);
  }


  const text = value.trim();

  if (text.length > maximumLength) {
    throw new Error(
      `${label} نمی‌تواند بیشتر از ${maximumLength} نویسه باشد.`
    );
  }


  return text || null;

}


// دریافت نرخ تبدیل ارز تا تاریخ فاکتور
function getSalesExchangeRate(
  database,
  fromCurrencyCode,
  toCurrencyCode,
  documentDate
) {

  // تبدیل یک ارز به خودش همیشه یک به یک است
  if (fromCurrencyCode === toCurrencyCode) {

    return {
      rateNum: 1,
      rateDen: 1,
    };

  }


  const findRate = database.prepare(`
    SELECT
      rate_num,
      rate_den,
      effective_at,
      created_at
    FROM exchange_rates
    WHERE from_currency_code = ?
      AND to_currency_code = ?
      AND date(effective_at) <= date(?)
    ORDER BY
      date(effective_at) DESC,
      effective_at DESC,
      created_at DESC
    LIMIT 1
  `);


  // جست‌وجوی نرخ مستقیم
  const directRate = findRate.get(
    fromCurrencyCode,
    toCurrencyCode,
    documentDate
  );


  // جست‌وجوی نرخ معکوس
  const inverseRate = findRate.get(
    toCurrencyCode,
    fromCurrencyCode,
    documentDate
  );


  if (!directRate && !inverseRate) {
    throw new Error(
      `نرخ تبدیل ${fromCurrencyCode} به ${toCurrencyCode} برای تاریخ فاکتور ثبت نشده است.`
    );
  }


  // انتخاب نرخ جدیدتر؛ در صورت برابری، نرخ مستقیم اولویت دارد
  const useDirectRate =
    directRate &&
    (
      !inverseRate ||
      `${directRate.effective_at}|${directRate.created_at}` >=
      `${inverseRate.effective_at}|${inverseRate.created_at}`
    );


  if (useDirectRate) {

    return {
      rateNum: Number(directRate.rate_num),
      rateDen: Number(directRate.rate_den),
    };

  }


  // معکوس‌کردن نرخ
  return {
    rateNum: Number(inverseRate.rate_den),
    rateDen: Number(inverseRate.rate_num),
  };

}


// تولید شماره یکتای فاکتور فروش
function getNextSalesDocumentNumber(
  database,
  documentDate
) {

  const datePart = documentDate.replace(/-/g, '');

  const prefix = `SL-${datePart}-`;


  const documents = database.prepare(`
    SELECT document_number
    FROM inventory_documents
    WHERE document_number LIKE ?
  `).all(`${prefix}%`);


  let maximumNumber = 0;


  for (const document of documents) {

    const match = new RegExp(
      `^SL-${datePart}-(\\d+)$`
    ).exec(document.document_number);


    if (match) {
      maximumNumber = Math.max(
        maximumNumber,
        Number(match[1])
      );
    }

  }


  return (
    prefix +
    String(maximumNumber + 1).padStart(5, '0')
  );

}


// ثبت سابقه عملیات فروش
function writeSalesAudit(
  database,
  actor,
  actionKey,
  documentId,
  details,
  createdAt
) {

  database.prepare(`
    INSERT INTO audit_logs (
      id,
      actor_user_id,
      actor_username,
      actor_display_name,
      action_key,
      entity_type,
      entity_id,
      details_json,
      created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    actor.id,
    actor.username,
    actor.displayName,
    actionKey,
    'sales_document',
    documentId,
    JSON.stringify(details),
    createdAt
  );

}


// ایجاد پیش‌نویس فاکتور فروش
function createSalesDraft(
  database,
  actor,
  input
) {

  // بررسی ساختار اطلاعات دریافتی
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new Error('اطلاعات فاکتور فروش معتبر نیست.');
  }


  // بررسی مجوز ثبت فروش
  assertPermission(
    database,
    actor,
    'sales.create'
  );


  // اعتبارسنجی تاریخ
  const documentDate = validateSalesDate(
    input.documentDate
  );


  // اعتبارسنجی فهرست کالاهای فاکتور
  if (
    !Array.isArray(input.items) ||
    input.items.length === 0
  ) {
    throw new Error(
      'برای ثبت فاکتور حداقل یک کالا باید اضافه شود.'
    );
  }


  if (input.items.length > 200) {
    throw new Error(
      'در هر فاکتور حداکثر ۲۰۰ ردیف کالا قابل ثبت است.'
    );
  }


  // دریافت نام مشتری
  // پشتیبانی از هر دو نام ورودی برای سازگاری رابط فروش
  const customerPartyId = typeof input.customerPartyId === 'string'
    && input.customerPartyId.trim()
    ? input.customerPartyId.trim()
    : null;
  let linkedCustomer = null;
  if (customerPartyId) {
    linkedCustomer = database.prepare(`
      SELECT party.id, party.name, party.pricing_group
      FROM parties AS party
      JOIN party_role_assignments AS assignment
        ON assignment.party_id = party.id
        AND assignment.role_code = 'customer'
        AND assignment.is_active = 1
      WHERE party.id = ? AND party.is_active = 1
      LIMIT 1
    `).get(customerPartyId);
    if (!linkedCustomer) {
      throw new Error('پرونده مشتری انتخاب‌شده فعال یا معتبر نیست.');
    }
  }

  const requestedPricingGroup = input.customerPricingGroup ?? input.customerPriceGroup ?? 'retail';
  if (!['retail', 'wholesale', 'partner'].includes(requestedPricingGroup)) {
    throw new Error('گروه قیمت‌گذاری فاکتور معتبر نیست.');
  }
  const customerPricingGroup = linkedCustomer
    ? (linkedCustomer.pricing_group || 'retail')
    : requestedPricingGroup;

  const customerName = getOptionalSalesText(
    linkedCustomer?.name ?? input.customerName ?? input.sourcePartyName,
    'نام مشتری',
    150
  );


  // شماره مرجع یا فاکتور خارجی
  const sourceInvoiceNumber = getOptionalSalesText(
    input.sourceInvoiceNumber,
    'شماره مرجع فاکتور',
    100
  );


  // توضیحات فاکتور
  const notes = getOptionalSalesText(
    input.notes,
    'یادداشت فاکتور',
    2000
  );


  const createdAt = new Date().toISOString();


  // آغاز تراکنش؛ تمام ردیف‌ها با هم ذخیره یا همگی لغو می‌شوند
  database.exec('BEGIN IMMEDIATE');


  try {

    // دریافت ارز مبنای سیستم
    const baseCurrencySetting = database.prepare(`
      SELECT setting_value
      FROM app_settings
      WHERE setting_key = ?
    `).get('base_currency_code');


    if (!baseCurrencySetting?.setting_value) {
      throw new Error(
        'ارز مبنای حساب‌یار در تنظیمات مشخص نشده است.'
      );
    }


    const baseCurrencyCode =
      baseCurrencySetting.setting_value.toUpperCase();


    // بررسی فعال بودن ارز مبنا
    const baseCurrency = database.prepare(`
      SELECT code, minor_unit_digits
      FROM currencies
      WHERE code = ?
        AND is_active = 1
    `).get(baseCurrencyCode);


    if (!baseCurrency) {
      throw new Error(
        'ارز مبنای حساب‌یار فعال نیست.'
      );
    }


    // دریافت کالا و واحد اختصاصی انتخاب‌شده از پایگاه داده
    const findProductUnit = database.prepare(`
      SELECT

        product.id AS product_id,
        product.code AS product_code,
        product.name AS product_name,

        product.base_quantity_decimal_places,
        product.base_unit_id,

        base_unit.dimension_code
          AS base_unit_dimension_code,

        base_unit.reference_factor_num
          AS base_reference_factor_num,

        base_unit.reference_factor_den
          AS base_reference_factor_den,

        product_unit.id AS product_unit_id,
        product_unit.unit_id,
        product_unit.is_base_unit,
        product_unit.conversion_num,
        product_unit.conversion_den,
        product_unit.input_decimal_places,

        unit.name AS unit_name,
        unit.symbol AS unit_symbol,
        unit.unit_kind,
        unit.dimension_code,
        unit.reference_factor_num,
        unit.reference_factor_den

      FROM products AS product

      JOIN units AS base_unit
        ON base_unit.id = product.base_unit_id
        AND base_unit.is_active = 1

      JOIN product_units AS product_unit
        ON product_unit.product_id = product.id

      JOIN units AS unit
        ON unit.id = product_unit.unit_id

      WHERE product.id = ?
        AND product_unit.id = ?
        AND product.is_active = 1
        AND product_unit.is_active = 1
        AND unit.is_active = 1

      LIMIT 1
    `);


    // دریافت ارز فعال
    const findCurrency = database.prepare(`
      SELECT code
      FROM currencies
      WHERE code = ?
        AND is_active = 1
    `);


    // دریافت موجودی واقعی هر کالا از گردش‌های ثبت‌نهایی‌شده
    const findProductStock = database.prepare(`
      SELECT

        COALESCE(
          SUM(
            CASE

              WHEN movement.movement_direction = 'in'
                THEN movement.base_quantity_scaled

              WHEN movement.movement_direction = 'out'
                THEN -movement.base_quantity_scaled

              ELSE 0

            END
          ),
          0
        ) AS stock_scaled

      FROM inventory_movements AS movement

      JOIN inventory_documents AS document
        ON document.id = movement.document_id

      WHERE movement.product_id = ?
        AND document.status = 'posted'
    `);


    // جلوگیری از دریافت مکرر نرخ یک ارز
    const exchangeRateCache = new Map();


    // اعتبارسنجی تمام ردیف‌ها
    const validatedItems = input.items.map(
      (item, index) => {

        if (
          !item ||
          typeof item !== 'object' ||
          Array.isArray(item)
        ) {
          throw new Error(
            `اطلاعات ردیف ${index + 1} معتبر نیست.`
          );
        }


        // دریافت کالا و واحد از SQLite
        const productUnit = findProductUnit.get(
          item.productId,
          item.productUnitId
        );


        if (!productUnit) {
          throw new Error(
            `کالا یا واحد انتخاب‌شده در ردیف ${index + 1} معتبر یا فعال نیست.`
          );
        }


        // اعتبارسنجی دقت اعشار واحد انتخاب‌شده
        const inputDecimalPlaces = Number(
          productUnit.input_decimal_places
        );

        const baseDecimalPlaces = Number(
          productUnit.base_quantity_decimal_places
        );


        // دریافت تعداد
        const quantityScaled = parseSalesDecimal(
          item.quantity,
          `مقدار ردیف ${index + 1}`,
          inputDecimalPlaces
        );


        // دریافت قیمت فروش
        const unitPriceScaled = parseSalesDecimal(
          item.unitPrice,
          `قیمت فروش ردیف ${index + 1}`,
          6,
          true
        );


        // محاسبه نسبت تبدیل واحد انتخابی به واحد پایه
        const conversion = resolveSalesUnitConversion(
          productUnit
        );


        const conversionNum = conversion.conversionNum;
        const conversionDen = conversion.conversionDen;


        if (
          !Number.isSafeInteger(conversionNum) ||
          !Number.isSafeInteger(conversionDen) ||
          conversionNum <= 0 ||
          conversionDen <= 0
        ) {
          throw new Error(
            `نسبت تبدیل واحد ردیف ${index + 1} معتبر نیست.`
          );
        }


        // تبدیل تعداد به واحد پایه با دقت صحیح
        const baseQuantityNumerator =
          quantityScaled * BigInt(conversionNum);

        const conversionDenominator =
          BigInt(conversionDen);


        // جلوگیری از گردکردن پنهانی مقدار موجودی
        if (
          baseQuantityNumerator % conversionDenominator !== 0n
        ) {
          throw new Error(
            `مقدار ردیف ${index + 1} با نسبت تبدیل این واحد، به‌صورت دقیق قابل ذخیره نیست.`
          );
        }


        const baseQuantityScaled =
          baseQuantityNumerator / conversionDenominator;


        // بررسی دقت مجاز واحد پایه
        const basePrecisionUnit =
          10n ** BigInt(6 - baseDecimalPlaces);


        if (
          baseQuantityScaled % basePrecisionUnit !== 0n
        ) {
          throw new Error(
            `مقدار تبدیل‌شده ردیف ${index + 1} بیشتر از دقت مجاز واحد پایه است.`
          );
        }


        if (
          baseQuantityScaled <= 0n ||
          baseQuantityScaled > BigInt(Number.MAX_SAFE_INTEGER)
        ) {
          throw new Error(
            `مقدار پایه ردیف ${index + 1} خارج از محدوده مجاز است.`
          );
        }


        // تعیین ارز قیمت؛ در صورت عدم ارسال، ارز مبنا استفاده می‌شود
        const currencyCode = (
          typeof item.currencyCode === 'string' &&
            item.currencyCode.trim()
            ? item.currencyCode.trim().toUpperCase()
            : baseCurrencyCode
        );


        // بررسی فعال بودن ارز ردیف
        if (!findCurrency.get(currencyCode)) {
          throw new Error(
            `ارز ردیف ${index + 1} فعال یا معتبر نیست.`
          );
        }


        // دریافت نرخ ارز تا تاریخ فاکتور
        if (!exchangeRateCache.has(currencyCode)) {

          exchangeRateCache.set(
            currencyCode,
            getSalesExchangeRate(
              database,
              currencyCode,
              baseCurrencyCode,
              documentDate
            )
          );

        }


        const exchangeRate =
          exchangeRateCache.get(currencyCode);


        if (
          !Number.isSafeInteger(exchangeRate.rateNum) ||
          !Number.isSafeInteger(exchangeRate.rateDen) ||
          exchangeRate.rateNum <= 0 ||
          exchangeRate.rateDen <= 0
        ) {
          throw new Error(
            `نرخ تبدیل ارز ردیف ${index + 1} معتبر نیست.`
          );
        }


        // یادداشت اختصاصی ردیف
        const itemNotes = getOptionalSalesText(
          item.notes,
          `یادداشت ردیف ${index + 1}`,
          500
        );


        // دریافت موجودی فعلی کالا
        const stockRow = findProductStock.get(
          productUnit.product_id
        );


        const stockScaled = Number(
          stockRow.stock_scaled ?? 0
        );


        if (!Number.isSafeInteger(stockScaled)) {
          throw new Error(
            `موجودی کالای «${productUnit.product_name}» خارج از محدوده مجاز است.`
          );
        }


        return {

          id: crypto.randomUUID(),

          lineNumber: index + 1,

          productId: productUnit.product_id,
          productUnitId: productUnit.product_unit_id,

          productCode: productUnit.product_code,
          productName: productUnit.product_name,

          unitName: productUnit.unit_name,
          unitSymbol: productUnit.unit_symbol || '',

          conversionNum,
          conversionDen,

          quantityScaled: Number(quantityScaled),
          baseQuantityScaled: Number(baseQuantityScaled),

          unitPriceScaled: Number(unitPriceScaled),

          currencyCode,

          valuationCurrencyCode: baseCurrencyCode,

          exchangeRateNum: exchangeRate.rateNum,
          exchangeRateDen: exchangeRate.rateDen,

          notes: itemNotes,

        };

      }
    );


    // جمع مقدار موردنیاز هر کالا برای جلوگیری از عبور
    // مجموع ردیف‌های تکراری از موجودی قابل فروش
    const requiredStockByProduct = new Map();


    for (const item of validatedItems) {

      const currentRequired =
        requiredStockByProduct.get(item.productId) || {
          quantityScaled: 0n,
          productName: item.productName,
        };


      currentRequired.quantityScaled +=
        BigInt(item.baseQuantityScaled);


      requiredStockByProduct.set(
        item.productId,
        currentRequired
      );

    }


    // کنترل مجموع مقدار موردنیاز با موجودی واقعی
    for (const [productId, required] of requiredStockByProduct) {

      const stockRow = findProductStock.get(productId);

      const availableStockScaled = Number(
        stockRow.stock_scaled ?? 0
      );


      if (!Number.isSafeInteger(availableStockScaled)) {
        throw new Error(
          `موجودی کالای «${required.productName}» معتبر نیست.`
        );
      }


      if (
        required.quantityScaled >
        BigInt(availableStockScaled)
      ) {
        throw new Error(
          `موجودی کافی برای کالای «${required.productName}» وجود ندارد. ` +
          `موجودی فعلی: ${availableStockScaled / 1_000_000} واحد پایه.`
        );
      }

    }


    // محاسبه ارزش ناخالص فاکتور به ارز مبنا با دقت صحیح
    const roundSalesRatio = (numerator, denominator) => {
      if (denominator <= 0n) throw new Error('مخرج محاسبه مبلغ معتبر نیست.');
      return (numerator + denominator / 2n) / denominator;
    };
    let grossBaseScaled = 0n;
    for (const item of validatedItems) {
      const nativeAmount = roundSalesRatio(
        BigInt(item.quantityScaled) * BigInt(item.unitPriceScaled),
        VALUE_SCALE
      );
      grossBaseScaled += roundSalesRatio(
        nativeAmount * BigInt(item.exchangeRateNum),
        BigInt(item.exchangeRateDen)
      );
    }

    // تخفیف می‌تواند درصدی یا مبلغ ثابت به ارز مبنای سیستم باشد.
    const discountType = input.discountType === undefined
      ? 'percent'
      : input.discountType;
    if (!['percent', 'amount'].includes(discountType)) {
      throw new Error('نوع تخفیف فاکتور معتبر نیست.');
    }
    if (grossBaseScaled > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('مبلغ ناخالص فاکتور از محدوده مجاز محاسبات مالی بیشتر است.');
    }
    let discountBasisPoints = 0;
    let discountBaseScaled = 0n;
    if (discountType === 'percent') {
      const discountPercentScaled = input.discountPercent === undefined
        || input.discountPercent === null
        || String(input.discountPercent).trim() === ''
        ? 0n
        : parseSalesDecimal(input.discountPercent, 'درصد تخفیف', 2, true);
      if (discountPercentScaled > 100n * VALUE_SCALE) {
        throw new Error('درصد تخفیف نمی‌تواند بیشتر از ۱۰۰ باشد.');
      }
      discountBasisPoints = Number(
        roundSalesRatio(discountPercentScaled * 100n, VALUE_SCALE)
      );
      discountBaseScaled = roundSalesRatio(
        grossBaseScaled * BigInt(discountBasisPoints),
        10000n
      );
    } else {
      const baseMinorUnitDigits = Number(
        database.prepare('SELECT minor_unit_digits FROM currencies WHERE code = ? AND is_active = 1')
          .get(baseCurrencyCode)?.minor_unit_digits
      );
      if (!Number.isInteger(baseMinorUnitDigits) || baseMinorUnitDigits < 0 || baseMinorUnitDigits > 6) {
        throw new Error('دقت اعشار ارز مبنای سیستم معتبر نیست.');
      }
      discountBaseScaled = input.discountAmount === undefined
        || input.discountAmount === null
        || String(input.discountAmount).trim() === ''
        ? 0n
        : parseSalesDecimal(input.discountAmount, 'مبلغ تخفیف به ارز مبنا', baseMinorUnitDigits, true);
      if (discountBaseScaled > grossBaseScaled) {
        throw new Error('مبلغ تخفیف نمی‌تواند از مبلغ ناخالص فاکتور بیشتر باشد.');
      }
      discountBasisPoints = grossBaseScaled === 0n
        ? 0
        : Number(roundSalesRatio(discountBaseScaled * 10000n, grossBaseScaled));
    }
    const discountAmountScaled = discountBaseScaled;
    const payableBaseScaled = grossBaseScaled - discountBaseScaled;

    // اعتبارسنجی دریافت وجه از صندوق یا بانک انتخاب‌شده
    const paymentAmountScaled = input.paymentAmount === undefined
      || input.paymentAmount === null
      || String(input.paymentAmount).trim() === ''
      ? 0n
      : parseSalesDecimal(input.paymentAmount, 'مبلغ پرداخت‌شده', 6, true);
    let paymentCurrencyCode = null;
    let paymentMoneyLocationId = null;
    let paymentAccountId = null;
    let paymentExchangeRateNum = null;
    let paymentExchangeRateDen = null;
    let paymentBaseAmountScaled = 0n;

    if (paymentAmountScaled > 0n) {
      assertPermission(database, actor, 'finance.transactions.create');
      const requestedLocationId = typeof input.paymentMoneyLocationId === 'string'
        ? input.paymentMoneyLocationId.trim()
        : '';
      const location = database.prepare(`
        SELECT location.id, location.currency_code, location.account_id,
          currency.minor_unit_digits AS minor_unit_digits
        FROM money_locations AS location
        JOIN currencies AS currency ON currency.code = location.currency_code
        WHERE location.id = ? AND location.is_active = 1
        LIMIT 1
      `).get(requestedLocationId);
      if (!location) throw new Error('برای دریافت وجه، صندوق یا بانک فعال و معتبر انتخاب کن.');
      parseSalesDecimal(
        input.paymentAmount,
        'مبلغ پرداخت‌شده',
        Number(location.minor_unit_digits),
        true
      );
      paymentCurrencyCode = location.currency_code;
      paymentMoneyLocationId = location.id;
      paymentAccountId = location.account_id;
      const paymentRate = getSalesExchangeRate(
        database, paymentCurrencyCode, baseCurrencyCode, documentDate
      );
      paymentExchangeRateNum = paymentRate.rateNum;
      paymentExchangeRateDen = paymentRate.rateDen;
      paymentBaseAmountScaled = roundSalesRatio(
        paymentAmountScaled * BigInt(paymentExchangeRateNum),
        BigInt(paymentExchangeRateDen)
      );
      if (
        paymentBaseAmountScaled <= 0n
        || paymentBaseAmountScaled > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error('مبلغ دریافت‌شده پس از تبدیل ارز خارج از محدوده مجاز است.');
      }
      if (paymentBaseAmountScaled > payableBaseScaled) {
        throw new Error('مبلغ پرداخت‌شده نمی‌تواند از مبلغ قابل پرداخت بیشتر باشد.');
      }
    }

    const hasOutstandingBalance = paymentBaseAmountScaled < payableBaseScaled;
    if (hasOutstandingBalance && !linkedCustomer) {
      throw new Error('برای فاکتور دارای مانده بدهی، انتخاب مشتری یا طرف‌حساب الزامی است.');
    }

    // فروش نقدی بدون مشتری مشخص به طرف‌حساب عمومی متصل می‌شود.
    const resolvedCustomerPartyId = linkedCustomer?.id
      || (!hasOutstandingBalance ? 'system-party-public-customer' : null);
    if (resolvedCustomerPartyId === 'system-party-public-customer') {
      const publicCustomer = database.prepare(
        'SELECT id FROM parties WHERE id = ? AND is_active = 1 LIMIT 1'
      ).get(resolvedCustomerPartyId);
      if (!publicCustomer) throw new Error('طرف‌حساب عمومی مشتری در سیستم تعریف نشده است.');
    }

    // در صورت ویرایش، فقط پیش‌نویس موجود به‌روزرسانی می‌شود؛ شماره فاکتور ثابت می‌ماند.
    const requestedDocumentId = typeof input.documentId === 'string'
      ? input.documentId.trim()
      : '';
    let existingDraft = null;
    if (requestedDocumentId) {
      if (requestedDocumentId.length > 100) throw new Error('شناسه پیش‌نویس فروش معتبر نیست.');
      existingDraft = database.prepare(`
        SELECT id, document_number, status
        FROM inventory_documents
        WHERE id = ? AND document_type = 'sale'
        LIMIT 1
      `).get(requestedDocumentId);
      if (!existingDraft || existingDraft.status !== 'draft') {
        throw new Error('فقط پیش‌نویس فروش موجود قابل ویرایش است.');
      }
    }
    const documentId = existingDraft?.id || crypto.randomUUID();
    const documentNumber = existingDraft?.document_number
      || getNextSalesDocumentNumber(database, documentDate);

    if (existingDraft) {
      database.prepare(`
        UPDATE inventory_documents SET
          document_date = ?,
          party_id = ?,
          discount_basis_points = ?,
          discount_type = ?,
          discount_amount_scaled = ?,
          payment_amount_scaled = ?,
          payment_currency_code = ?,
          money_location_id = ?,
          payment_account_id = ?,
          payment_exchange_rate_num = ?,
          payment_exchange_rate_den = ?,
          payment_base_amount_scaled = ?,
          has_outstanding_balance = ?,
          source_party_type = 'customer',
          source_party_name = ?,
          source_invoice_number = ?,
          notes = ?,
          customer_price_group = ?,
          updated_at = ?,
          updated_by_user_id = ?
        WHERE id = ? AND document_type = 'sale' AND status = 'draft'
      `).run(
        documentDate, resolvedCustomerPartyId, discountBasisPoints, discountType,
        Number(discountAmountScaled), Number(paymentAmountScaled),
        paymentCurrencyCode, paymentMoneyLocationId, paymentAccountId,
        paymentExchangeRateNum, paymentExchangeRateDen,
        Number(paymentBaseAmountScaled), hasOutstandingBalance ? 1 : 0,
        customerName, sourceInvoiceNumber, notes, customerPricingGroup,
        createdAt, actor.id, documentId
      );
      database.prepare('DELETE FROM inventory_document_items WHERE document_id = ?')
        .run(documentId);
    } else {
      // ثبت اطلاعات اصلی فاکتور در وضعیت پیش‌نویس
      database.prepare(`
      INSERT INTO inventory_documents (

        id,
        document_number,
        document_type,
        document_date,
        status,
        party_id,
        discount_basis_points,
        discount_type,
        discount_amount_scaled,
        payment_amount_scaled,
        payment_currency_code,
        money_location_id,
        payment_account_id,
        payment_exchange_rate_num,
        payment_exchange_rate_den,
        payment_base_amount_scaled,
        has_outstanding_balance,

        source_party_type,
        source_party_name,
        source_invoice_number,
        reason,
        notes,
        customer_price_group,

        created_at,
        created_by_user_id

      )

      VALUES (
        ?, ?, 'sale', ?, 'draft', ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        'customer', ?, ?, NULL, ?, ?,
        ?, ?
      )
    `).run(

      documentId,
      documentNumber,
      documentDate,
      resolvedCustomerPartyId,
      discountBasisPoints,
      discountType,
      Number(discountAmountScaled),
      Number(paymentAmountScaled),
      paymentCurrencyCode,
      paymentMoneyLocationId,
      paymentAccountId,
      paymentExchangeRateNum,
      paymentExchangeRateDen,
      Number(paymentBaseAmountScaled),
      hasOutstandingBalance ? 1 : 0,

      customerName,
      sourceInvoiceNumber,
      notes,
      customerPricingGroup,

      createdAt,
      actor.id

    );
    }


    // آماده‌سازی دستور ذخیره ردیف‌های فاکتور
    const insertDocumentItem = database.prepare(`
      INSERT INTO inventory_document_items (

        id,
        document_id,
        line_number,

        product_id,
        product_unit_id,

        product_code_snapshot,
        product_name_snapshot,

        unit_name_snapshot,
        unit_symbol_snapshot,

        conversion_num,
        conversion_den,

        quantity_scaled,
        base_quantity_scaled,

        unit_price_scaled,

        currency_code,
        valuation_currency_code,

        exchange_rate_num,
        exchange_rate_den,

        notes,

        created_at,
        created_by_user_id

      )

      VALUES (
        ?, ?, ?,
        ?, ?,
        ?, ?,
        ?, ?,
        ?, ?,
        ?, ?,
        ?,
        ?, ?,
        ?, ?,
        ?,
        ?, ?
      )
    `);


    // ثبت تمام ردیف‌ها در همان تراکنش
    for (const item of validatedItems) {

      insertDocumentItem.run(

        item.id,
        documentId,
        item.lineNumber,

        item.productId,
        item.productUnitId,

        item.productCode,
        item.productName,

        item.unitName,
        item.unitSymbol,

        item.conversionNum,
        item.conversionDen,

        item.quantityScaled,
        item.baseQuantityScaled,

        item.unitPriceScaled,

        item.currencyCode,
        item.valuationCurrencyCode,

        item.exchangeRateNum,
        item.exchangeRateDen,

        item.notes,

        createdAt,
        actor.id

      );

    }


    // ثبت فعالیت کاربر در تاریخچه سیستم
    writeSalesAudit(
      database,
      actor,
      existingDraft ? 'sales.document.draft_updated' : 'sales.document.draft_created',
      documentId,
      {
        documentNumber,
        documentDate,
        itemCount: validatedItems.length,
        customerName,
        customerPartyId: resolvedCustomerPartyId,
        customerPricingGroup,
        discountType,
        discountAmountScaled: Number(discountAmountScaled),
      },
      createdAt
    );


    // نهایی‌کردن تراکنش
    database.exec('COMMIT');


    return {

      id: documentId,

      documentNumber,

      documentType: 'sale',

      documentDate,

      customerName,

      status: 'draft',

      itemCount: validatedItems.length,

      createdAt,
      updated: Boolean(existingDraft),

    };

  } catch (error) {

    // در صورت شکست هر عملیات، کل تراکنش لغو می‌شود
    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}

// ثبت نهایی فاکتور فروش و تخصیص بهای تمام‌شده FIFO
function postSalesDocument(
  database,
  actor,
  documentId
) {

  // اعتبارسنجی شناسه فاکتور
  if (
    typeof documentId !== 'string' ||
    !documentId.trim() ||
    documentId.trim().length > 100
  ) {
    throw new Error('شناسه فاکتور فروش معتبر نیست.');
  }


  const normalizedDocumentId = documentId.trim();

  const postedAt = new Date().toISOString();


  // تمام عملیات ثبت نهایی باید در یک تراکنش انجام شوند.
  database.exec('BEGIN IMMEDIATE');


  try {

    // دریافت اطلاعات فاکتور
    const document = database.prepare(`
      SELECT
        id,
        document_number,
        document_type,
        document_date,
        status,
        source_party_name,
        party_id,
        discount_basis_points,
        discount_type,
        discount_amount_scaled,
        payment_amount_scaled,
        payment_currency_code,
        money_location_id,
        payment_account_id,
        payment_exchange_rate_num,
        payment_exchange_rate_den,
        payment_base_amount_scaled
      FROM inventory_documents
      WHERE id = ?
      LIMIT 1
    `).get(normalizedDocumentId);


    if (!document) {
      throw new Error('فاکتور فروش موردنظر پیدا نشد.');
    }


    // فقط سند فروش از این سرویس قابل ثبت نهایی است.
    if (document.document_type !== 'sale') {
      throw new Error(
        'سند انتخاب‌شده فاکتور فروش نیست.'
      );
    }


    // بررسی مجوز مستقل ثبت نهایی فروش
    assertPermission(
      database,
      actor,
      'sales.documents.post'
    );


    // فقط پیش‌نویس قابل ثبت نهایی است.
    if (document.status !== 'draft') {
      throw new Error(
        'این فاکتور پیش‌نویس نیست یا قبلاً ثبت نهایی شده است.'
      );
    }


    // اعتبارسنجی تاریخ فاکتور
    const documentDate = validateSalesDate(
      document.document_date
    );


    // زمان گردش بر اساس تاریخ فاکتور تعیین می‌شود.
    const movementAt =
      `${documentDate}T00:00:00.000Z`;


    // دریافت ردیف‌های فاکتور
    const items = database.prepare(`
      SELECT
        id,
        line_number,
        product_id,
        product_name_snapshot,
        base_quantity_scaled
      FROM inventory_document_items
      WHERE document_id = ?
      ORDER BY line_number ASC
    `).all(normalizedDocumentId);


    if (!items.length) {
      throw new Error(
        'فاکتور بدون ردیف کالا قابل ثبت نهایی نیست.'
      );
    }


    // کنترل سلامت مقادیر و گروه‌بندی مقدار موردنیاز هر کالا
    const requiredByProduct = new Map();


    for (const item of items) {

      if (
        !Number.isSafeInteger(item.base_quantity_scaled) ||
        item.base_quantity_scaled <= 0
      ) {
        throw new Error(
          `مقدار کالای «${item.product_name_snapshot}» معتبر نیست.`
        );
      }


      const current = requiredByProduct.get(
        item.product_id
      ) || {
        productName: item.product_name_snapshot,
        quantityScaled: 0n,
      };


      current.quantityScaled += BigInt(
        item.base_quantity_scaled
      );


      requiredByProduct.set(
        item.product_id,
        current
      );

    }


    // جلوگیری از تغییر ترتیب FIFO اسناد خروجی قبلی
    const findLaterOutboundMovement = database.prepare(`
      SELECT
        document.document_number,
        document.document_date

      FROM inventory_movements AS movement

      JOIN inventory_documents AS document
        ON document.id = movement.document_id

      WHERE movement.product_id = ?
        AND movement.movement_direction = 'out'
        AND document.status = 'posted'
        AND date(movement.movement_at) > date(?)

      ORDER BY
        date(movement.movement_at) ASC,
        movement.created_at ASC

      LIMIT 1
    `);


    // دریافت لایه‌های باقی‌مانده FIFO تا تاریخ فاکتور
    const findAvailableLayers = database.prepare(`
      SELECT
        id,
        product_id,
        received_at,
        created_at,
        unit_cost_scaled,
        valuation_currency_code,
        remaining_quantity_base_scaled

      FROM inventory_cost_layer_balances

      WHERE product_id = ?
        AND date(received_at) <= date(?)
        AND remaining_quantity_base_scaled > 0

      ORDER BY
        received_at ASC,
        created_at ASC,
        id ASC
    `);


    // آماده‌سازی مانده لایه‌های FIFO برای تمام کالاها
    const layersByProduct = new Map();


    for (const [productId, required] of requiredByProduct) {

      // اگر فروش جدید تاریخ قدیمی‌تری از خروج ثبت‌شده داشته باشد،
      // تخصیص‌های قبلی FIFO نیازمند محاسبه مجدد خواهند بود.
      const laterOutbound = findLaterOutboundMovement.get(
        productId,
        documentDate
      );


      if (laterOutbound) {
        throw new Error(
          `برای کالای «${required.productName}»، فاکتور خروجی ` +
          `${laterOutbound.document_number} در تاریخ ` +
          `${laterOutbound.document_date} قبلاً ثبت نهایی شده است. ` +
          'برای حفظ ترتیب FIFO، ثبت فروش با تاریخ قدیمی‌تر مجاز نیست.'
        );
      }


      const layerRows = findAvailableLayers.all(
        productId,
        documentDate
      );


      // تبدیل مقدار باقی‌مانده هر لایه به BigInt
      const layers = layerRows.map((layer) => {

        const remainingQuantity = Number(
          layer.remaining_quantity_base_scaled
        );

        const unitCostScaled = Number(
          layer.unit_cost_scaled
        );


        if (
          !Number.isSafeInteger(remainingQuantity) ||
          remainingQuantity <= 0
        ) {
          throw new Error(
            `مانده لایه FIFO کالای «${required.productName}» معتبر نیست.`
          );
        }


        if (
          !Number.isSafeInteger(unitCostScaled) ||
          unitCostScaled < 0
        ) {
          throw new Error(
            `بهای تمام‌شده لایه FIFO کالای «${required.productName}» معتبر نیست.`
          );
        }


        if (
          typeof layer.valuation_currency_code !== 'string' ||
          !layer.valuation_currency_code.trim()
        ) {
          throw new Error(
            `ارز ارزش‌گذاری لایه FIFO کالای «${required.productName}» مشخص نیست.`
          );
        }


        return {
          id: layer.id,
          productId: layer.product_id,
          receivedAt: layer.received_at,
          createdAt: layer.created_at,
          unitCostScaled,
          valuationCurrencyCode: layer.valuation_currency_code,
          remainingQuantity: BigInt(remainingQuantity),
        };

      });


      // محاسبه موجودی قابل مصرف تا تاریخ فاکتور
      const availableQuantity = layers.reduce(
        (total, layer) =>
          total + layer.remainingQuantity,
        0n
      );


      if (availableQuantity < required.quantityScaled) {
        const available = Number(
          availableQuantity
        ) / 1_000_000;

        const requested = Number(
          required.quantityScaled
        ) / 1_000_000;

        throw new Error(
          `موجودی قابل فروش کالای «${required.productName}» کافی نیست. ` +
          `موجودی قابل استفاده تا تاریخ فاکتور: ${available}، ` +
          `مقدار درخواستی: ${requested} واحد پایه.`
        );
      }


      layersByProduct.set(
        productId,
        layers
      );

    }


    // آماده‌سازی تخصیص FIFO برای تک‌تک ردیف‌های فاکتور
    // ترتیب ردیف‌ها حفظ می‌شود تا مصرف لایه‌ها قابل پیش‌بینی باشد.
    const allocationsByItem = new Map();


    const totalCostByCurrency = new Map();


    for (const item of items) {

      let remainingToAllocate = BigInt(
        item.base_quantity_scaled
      );


      const productLayers = layersByProduct.get(
        item.product_id
      );


      const itemAllocations = [];


      // مصرف لایه‌های قدیمی‌تر پیش از لایه‌های جدیدتر
      for (const layer of productLayers) {

        if (remainingToAllocate <= 0n) {
          break;
        }


        if (layer.remainingQuantity <= 0n) {
          continue;
        }


        // مقدار قابل مصرف از لایه جاری
        const allocatedQuantity =
          remainingToAllocate < layer.remainingQuantity
            ? remainingToAllocate
            : layer.remainingQuantity;


        // محاسبه بهای کل تخصیص با مقیاس یک میلیون
        const allocatedCostScaled =
          (
            allocatedQuantity *
            BigInt(layer.unitCostScaled) +
            VALUE_SCALE / 2n
          ) / VALUE_SCALE;


        if (
          allocatedCostScaled < 0n ||
          allocatedCostScaled > BigInt(Number.MAX_SAFE_INTEGER)
        ) {
          throw new Error(
            `بهای تخصیص FIFO کالای «${item.product_name_snapshot}» خارج از محدوده مجاز است.`
          );
        }


        // کنترل محدوده مقدار تخصیص
        if (
          allocatedQuantity <= 0n ||
          allocatedQuantity > BigInt(Number.MAX_SAFE_INTEGER)
        ) {
          throw new Error(
            'مقدار تخصیص FIFO خارج از محدوده مجاز است.'
          );
        }


        const allocation = {

          itemId: item.id,

          productId: item.product_id,

          costLayerId: layer.id,

          allocatedQuantityBaseScaled:
            Number(allocatedQuantity),

          unitCostScaled:
            layer.unitCostScaled,

          allocatedCostScaled:
            Number(allocatedCostScaled),

          valuationCurrencyCode:
            layer.valuationCurrencyCode,

        };


        itemAllocations.push(allocation);


        // کاهش مانده موقت لایه برای تخصیص ردیف‌های بعدی
        layer.remainingQuantity -= allocatedQuantity;

        remainingToAllocate -= allocatedQuantity;


        // جمع بهای تمام‌شده به تفکیک ارز
        const currencyTotal =
          totalCostByCurrency.get(
            layer.valuationCurrencyCode
          ) || 0n;


        totalCostByCurrency.set(
          layer.valuationCurrencyCode,
          currencyTotal + allocatedCostScaled
        );

      }


      // بررسی نهایی تخصیص کامل ردیف
      if (remainingToAllocate !== 0n) {
        throw new Error(
          `تخصیص کامل موجودی کالا برای ردیف ${item.line_number} انجام نشد.`
        );
      }


      allocationsByItem.set(
        item.id,
        itemAllocations
      );

    }


    // انتقال وضعیت فاکتور به ثبت نهایی‌شده
    // Trigger پایگاه داده پیش از ایجاد گردش، سند را ثبت‌شده می‌خواهد.
    const updateDocument = database.prepare(`
      UPDATE inventory_documents

      SET
        status = 'posted',
        posted_at = ?,
        posted_by_user_id = ?

      WHERE id = ?
        AND status = 'draft'
    `).run(
      postedAt,
      actor.id,
      normalizedDocumentId
    );


    if (updateDocument.changes !== 1) {
      throw new Error(
        'ثبت نهایی فاکتور فروش انجام نشد.'
      );
    }


    // ایجاد گردش خروجی برای ردیف‌های فروش
    const insertMovement = database.prepare(`
      INSERT INTO inventory_movements (
        id,
        document_id,
        document_item_id,
        product_id,
        movement_direction,
        base_quantity_scaled,
        movement_at,
        created_at,
        created_by_user_id
      )

      VALUES (?, ?, ?, ?, 'out', ?, ?, ?, ?)
    `);


    // ایجاد تخصیص بهای تمام‌شده از لایه‌های FIFO
    const insertAllocation = database.prepare(`
      INSERT INTO inventory_fifo_allocations (
        id,
        outbound_movement_id,
        cost_layer_id,
        product_id,
        allocated_quantity_base_scaled,
        unit_cost_scaled,
        allocated_cost_scaled,
        valuation_currency_code,
        created_at,
        created_by_user_id
      )

      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);


    // ثبت گردش و تخصیص‌های FIFO هر ردیف
    for (const item of items) {

      const movementId = crypto.randomUUID();


      // ایجاد گردش خروجی کالا
      insertMovement.run(
        movementId,
        normalizedDocumentId,
        item.id,
        item.product_id,
        item.base_quantity_scaled,
        movementAt,
        postedAt,
        actor.id
      );


      // ثبت تخصیص‌های FIFO همان ردیف
      const allocations = allocationsByItem.get(item.id) || [];


      for (const allocation of allocations) {

        insertAllocation.run(
          crypto.randomUUID(),
          movementId,
          allocation.costLayerId,
          allocation.productId,
          allocation.allocatedQuantityBaseScaled,
          allocation.unitCostScaled,
          allocation.allocatedCostScaled,
          allocation.valuationCurrencyCode,
          postedAt,
          actor.id
        );

      }

    }


    // تبدیل جمع بهای تمام‌شده به ساختار قابل بازگشت
    const costSummary = Array.from(
      totalCostByCurrency.entries()
    ).map(([currencyCode, totalScaled]) => {

      if (
        totalScaled < 0n ||
        totalScaled > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error(
          `جمع بهای تمام‌شده با ارز ${currencyCode} خارج از محدوده مجاز است.`
        );
      }


      return {
        currencyCode,
        totalCostScaled: Number(totalScaled),
        totalCost: Number(totalScaled) / Number(VALUE_SCALE),
      };

    });


    // ثبت درآمد، دریافتنی مشتری و بهای تمام‌شده در همان تراکنش FIFO.
    // اگر ثبت حسابداری شکست بخورد، خروج کالا و تخصیص FIFO نیز rollback می‌شود.
    postSalesDocumentAccounting(
      database,
      actor,
      document
    );


    // ثبت فعالیت کاربر
    writeSalesAudit(
      database,
      actor,
      'sales.document.posted',
      normalizedDocumentId,
      {
        documentNumber: document.document_number,
        documentDate,
        customerName: document.source_party_name,
        itemCount: items.length,
        totalCostByCurrency: costSummary,
        allocationCount: Array.from(
          allocationsByItem.values()
        ).reduce(
          (total, allocations) =>
            total + allocations.length,
          0
        ),
      },
      postedAt
    );


    // تأیید تمام عملیات
    database.exec('COMMIT');


    return {

      id: normalizedDocumentId,

      documentNumber: document.document_number,

      documentType: 'sale',

      documentDate,

      customerName: document.source_party_name,

      status: 'posted',

      itemCount: items.length,

      totalCostByCurrency: costSummary,

      postedAt,

      postedBy: actor.displayName,

    };


  } catch (error) {

    // بازگرداندن همه تغییرات در صورت شکست یک بخش
    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}
// بررسی عدد صحیح امن برای محاسبات و نمایش اطلاعات فاکتور
function getSalesSafeInteger(value, label) {

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number < 0
  ) {
    throw new Error(
      `${label} خارج از محدوده مجاز است.`
    );
  }

  return number;

}


// محاسبه مبلغ یک ردیف فاکتور با مقیاس یک میلیون
function calculateSalesLineTotalScaled(
  quantityValue,
  unitPriceValue,
  lineLabel
) {

  // مقدار و قیمت باید عدد صحیح امن باشند.
  const quantityScaled = getSalesSafeInteger(
    quantityValue,
    `مقدار ${lineLabel}`
  );

  const unitPriceScaled = getSalesSafeInteger(
    unitPriceValue,
    `قیمت واحد ${lineLabel}`
  );


  if (quantityScaled <= 0) {
    throw new Error(
      `مقدار ${lineLabel} معتبر نیست.`
    );
  }


  // محاسبه مبلغ با BigInt و گردکردن به نزدیک‌ترین واحد مقیاس
  const lineTotalScaled = (
    BigInt(quantityScaled) *
    BigInt(unitPriceScaled) +
    VALUE_SCALE / 2n
  ) / VALUE_SCALE;


  if (
    lineTotalScaled < 0n ||
    lineTotalScaled > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error(
      `مبلغ ${lineLabel} خارج از محدوده مجاز است.`
    );
  }


  return Number(lineTotalScaled);

}


// افزودن مبلغ یک ردیف به جمع مبالغ همان ارز
function addSalesCurrencyTotal(
  totalsByCurrency,
  row,
  lineTotalScaled
) {

  const currencyCode = row.currency_code;

  const currencyName = row.currency_name;

  const minorUnitDigits = Number(
    row.currency_minor_unit_digits
  );


  // هر ردیف مالی باید ارز معتبر داشته باشد.
  if (
    typeof currencyCode !== 'string' ||
    !currencyCode.trim() ||
    typeof currencyName !== 'string' ||
    !currencyName.trim() ||
    !Number.isSafeInteger(minorUnitDigits) ||
    minorUnitDigits < 0
  ) {
    throw new Error(
      'اطلاعات ارز یکی از ردیف‌های فاکتور معتبر نیست.'
    );
  }


  // ایجاد جمع اولیه برای ارز در اولین مواجهه
  const current = totalsByCurrency.get(currencyCode) || {

    currencyCode,

    currencyName,

    currencySymbol: row.currency_symbol || '',

    minorUnitDigits,

    totalScaled: 0n,

  };


  // جمع مبالغ با BigInt انجام می‌شود.
  current.totalScaled += BigInt(lineTotalScaled);


  totalsByCurrency.set(
    currencyCode,
    current
  );

}


// تبدیل جمع مبالغ ارزها به ساختار قابل ارسال به رابط کاربری
function getSalesCurrencyTotals(
  totalsByCurrency
) {

  return Array.from(
    totalsByCurrency.values()
  )
    .sort((first, second) =>
      first.currencyCode.localeCompare(
        second.currencyCode
      )
    )
    .map((item) => {

      if (
        item.totalScaled < 0n ||
        item.totalScaled > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error(
          `جمع مبلغ با ارز ${item.currencyCode} خارج از محدوده مجاز است.`
        );
      }


      const totalAmountScaled = Number(
        item.totalScaled
      );


      return {

        currencyCode: item.currencyCode,

        currencyName: item.currencyName,

        currencySymbol: item.currencySymbol,

        minorUnitDigits: item.minorUnitDigits,

        totalAmountScaled,

        totalAmount:
          totalAmountScaled / Number(VALUE_SCALE),

      };

    });

}


// دریافت فهرست اختصاصی فاکتورهای فروش
function getSalesDocuments(
  database,
  actor,
  filters = {}
) {

  // مشاهده فاکتورهای فروش مجوز مستقل دارد.
  assertPermission(
    database,
    actor,
    'sales.documents.view'
  );


  // اعتبارسنجی فیلترهای دریافتی
  if (
    !filters ||
    typeof filters !== 'object' ||
    Array.isArray(filters)
  ) {
    throw new Error(
      'فیلترهای فهرست فاکتورهای فروش معتبر نیستند.'
    );
  }


  // وضعیت‌های مجاز فاکتور
  const allowedStatuses = [
    'draft',
    'posted',
    'cancelled',
  ];

  const status = filters.status ?? 'all';


  if (
    status !== 'all' &&
    !allowedStatuses.includes(status)
  ) {
    throw new Error(
      'وضعیت انتخاب‌شده معتبر نیست.'
    );
  }


  // عبارت جست‌وجو
  const search =
    typeof filters.search === 'string'
      ? filters.search.trim()
      : '';


  if (search.length > 100) {
    throw new Error(
      'عبارت جست‌وجو نمی‌تواند بیشتر از ۱۰۰ نویسه باشد.'
    );
  }


  // اعتبارسنجی تاریخ شروع
  const fromDate = filters.fromDate
    ? validateSalesDate(filters.fromDate)
    : null;


  // اعتبارسنجی تاریخ پایان
  const toDate = filters.toDate
    ? validateSalesDate(filters.toDate)
    : null;


  if (
    fromDate &&
    toDate &&
    fromDate > toDate
  ) {
    throw new Error(
      'تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد.'
    );
  }


  // تعداد فاکتورها در هر صفحه
  const limit = filters.limit ?? 50;


  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw new Error(
      'تعداد فاکتورهای درخواستی معتبر نیست.'
    );
  }


  // موقعیت شروع صفحه
  const offset = filters.offset ?? 0;


  if (
    !Number.isSafeInteger(offset) ||
    offset < 0
  ) {
    throw new Error(
      'موقعیت صفحه‌بندی معتبر نیست.'
    );
  }


  // ساخت شرط‌های جست‌وجو و فیلتر
  const conditions = [
    "d.document_type = 'sale'",
  ];

  const parameters = [];


  // فیلتر وضعیت
  if (status !== 'all') {

    conditions.push(
      'd.status = ?'
    );

    parameters.push(status);

  }


  // فیلتر تاریخ شروع
  if (fromDate) {

    conditions.push(
      'd.document_date >= ?'
    );

    parameters.push(fromDate);

  }


  // فیلتر تاریخ پایان
  if (toDate) {

    conditions.push(
      'd.document_date <= ?'
    );

    parameters.push(toDate);

  }


  // جست‌وجو در شماره فاکتور، نام مشتری و شماره مرجع
  if (search) {

    conditions.push(`
      (
        d.document_number LIKE ?
        OR COALESCE(d.source_party_name, '') LIKE ?
        OR COALESCE(d.source_invoice_number, '') LIKE ?
      )
    `);

    const searchPattern = `%${search}%`;

    parameters.push(
      searchPattern,
      searchPattern,
      searchPattern
    );

  }


  const whereClause =
    `WHERE ${conditions.join(' AND ')}`;


  // دریافت تعداد کل فاکتورهای مطابق فیلترها
  const countResult = database.prepare(`
    SELECT
      COUNT(*) AS total_count

    FROM inventory_documents AS d

    ${whereClause}

  `).get(...parameters);


  // دریافت اطلاعات فاکتورهای صفحه جاری
  const rows = database.prepare(`
    SELECT

      d.id,

      d.document_number,

      d.document_date,

      d.status,

      d.source_party_name,

      d.source_invoice_number,

      d.notes,

      d.created_at,

      d.updated_at,

      d.posted_at,

      d.cancelled_at,


      creator.id AS created_by_user_id,

      creator.username AS created_by_username,

      creator.display_name AS created_by_display_name,


      updater.display_name AS updated_by_display_name,

      poster.display_name AS posted_by_display_name,

      canceller.display_name AS cancelled_by_display_name,


      (
        SELECT COUNT(*)

        FROM inventory_document_items AS item

        WHERE item.document_id = d.id

      ) AS item_count


    FROM inventory_documents AS d


    LEFT JOIN users AS creator
      ON creator.id = d.created_by_user_id


    LEFT JOIN users AS updater
      ON updater.id = d.updated_by_user_id


    LEFT JOIN users AS poster
      ON poster.id = d.posted_by_user_id


    LEFT JOIN users AS canceller
      ON canceller.id = d.cancelled_by_user_id


    ${whereClause}


    ORDER BY

      d.document_date DESC,

      d.created_at DESC,

      d.document_number DESC


    LIMIT ?

    OFFSET ?

  `).all(
    ...parameters,
    limit,
    offset
  );


  // آماده‌سازی جمع مبالغ هر فاکتور
  const totalsByDocument = new Map();


  for (const row of rows) {

    totalsByDocument.set(
      row.id,
      new Map()
    );

  }


  // دریافت مبالغ ردیف‌های فاکتورهای همین صفحه
  if (rows.length > 0) {

    const documentIds = rows.map(
      (row) => row.id
    );


    const placeholders = documentIds
      .map(() => '?')
      .join(', ');


    const itemRows = database.prepare(`
      SELECT

        item.document_id,

        item.quantity_scaled,

        item.unit_price_scaled,

        item.currency_code,

        currency.name AS currency_name,

        currency.symbol AS currency_symbol,

        currency.minor_unit_digits
          AS currency_minor_unit_digits


      FROM inventory_document_items AS item


      LEFT JOIN currencies AS currency
        ON currency.code = item.currency_code


      WHERE item.document_id IN (${placeholders})


      ORDER BY
        item.document_id ASC,
        item.line_number ASC

    `).all(...documentIds);


    // جمع مبلغ ردیف‌ها به تفکیک فاکتور و ارز
    for (const item of itemRows) {

      if (
        item.unit_price_scaled === null ||
        !item.currency_code
      ) {
        throw new Error(
          'اطلاعات قیمت یکی از ردیف‌های فاکتور فروش ناقص است.'
        );
      }


      const lineTotalScaled =
        calculateSalesLineTotalScaled(
          item.quantity_scaled,
          item.unit_price_scaled,
          'فاکتور فروش'
        );


      addSalesCurrencyTotal(
        totalsByDocument.get(item.document_id),
        item,
        lineTotalScaled
      );

    }

  }


  // تبدیل نتیجه به ساختار مناسب رابط کاربری
  const documents = rows.map((row) => ({

    id: row.id,

    documentNumber: row.document_number,

    documentType: 'sale',

    documentDate: row.document_date,

    status: row.status,


    customerName: row.source_party_name,

    sourceInvoiceNumber: row.source_invoice_number,

    notes: row.notes,


    itemCount: Number(row.item_count),


    totalsByCurrency: getSalesCurrencyTotals(
      totalsByDocument.get(row.id)
    ),


    createdAt: row.created_at,

    updatedAt: row.updated_at,

    postedAt: row.posted_at,

    cancelledAt: row.cancelled_at,


    createdBy: {

      id: row.created_by_user_id,

      username: row.created_by_username,

      displayName: row.created_by_display_name,

    },


    updatedByDisplayName: row.updated_by_display_name,

    postedByDisplayName: row.posted_by_display_name,

    cancelledByDisplayName: row.cancelled_by_display_name,

  }));


  return {

    documents,

    totalCount: Number(countResult.total_count),

    limit,

    offset,

  };

}


// دریافت خلاصه فروش موردنیاز داشبورد اصلی
function getSalesDashboardSummary(database, actor, filters = {}) {
  assertPermission(database, actor, 'sales.documents.view');

  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new Error('فیلترهای داشبورد فروش معتبر نیستند.');
  }

  const fromDate = filters.fromDate
    ? validateSalesDate(filters.fromDate)
    : null;
  const toDate = filters.toDate
    ? validateSalesDate(filters.toDate)
    : null;

  if (fromDate && toDate && fromDate > toDate) {
    throw new Error('تاریخ شروع داشبورد فروش نمی‌تواند بعد از تاریخ پایان باشد.');
  }

  const dateConditions = [];
  const parameters = [];
  if (fromDate) {
    dateConditions.push('document.document_date >= ?');
    parameters.push(fromDate);
  }
  if (toDate) {
    dateConditions.push('document.document_date <= ?');
    parameters.push(toDate);
  }
  const dateClause = dateConditions.length
    ? `AND ${dateConditions.join(' AND ')}`
    : '';

  // فهرست فاکتورها از همان سرویس اصلی فروش و فقط با وضعیت ثبت‌نهایی‌شده دریافت می‌شود.
  const salesPage = getSalesDocuments(database, actor, {
    status: 'posted',
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
    limit: 5,
    offset: 0,
  });

  // مقدار فروش کالا از گردش واقعی اقلام فاکتورهای فروش ثبت‌نهایی‌شده محاسبه می‌شود.
  // مقدارها در دیتابیس با مقیاس یک میلیون ذخیره شده‌اند.
  // فروش خالص کالا با کسر برگشت‌های ثبت‌نهایی‌شده در همان بازه گزارش محاسبه می‌شود.
  // برگشت به ردیف فروش اصلی متصل است؛ بنابراین نام و واحد کالا از snapshot همان فروش خوانده می‌شود.
  const topProductRows = database.prepare(`
    WITH product_movements AS (
      SELECT
        item.product_id AS id,
        item.product_code_snapshot AS code,
        item.product_name_snapshot AS name,
        item.base_quantity_scaled AS quantityScaled,
        document.id AS invoiceId,
        unit.name AS unitName,
        unit.symbol AS unitSymbol,
        product.base_quantity_decimal_places AS decimalPlaces
      FROM inventory_document_items AS item
      JOIN inventory_documents AS document
        ON document.id = item.document_id
      LEFT JOIN products AS product
        ON product.id = item.product_id
      LEFT JOIN units AS unit
        ON unit.id = product.base_unit_id
      WHERE document.document_type = 'sale'
        AND document.status = 'posted'
        ${dateClause}

      UNION ALL

      SELECT
        source_item.product_id AS id,
        source_item.product_code_snapshot AS code,
        source_item.product_name_snapshot AS name,
        -returned.returned_base_quantity_scaled AS quantityScaled,
        NULL AS invoiceId,
        unit.name AS unitName,
        unit.symbol AS unitSymbol,
        product.base_quantity_decimal_places AS decimalPlaces
      FROM sales_return_item_links AS returned
      JOIN inventory_documents AS return_document
        ON return_document.id = returned.return_document_id
       AND return_document.document_type = 'sales_return'
       AND return_document.status = 'posted'
      JOIN inventory_document_items AS source_item
        ON source_item.id = returned.source_sale_item_id
      LEFT JOIN products AS product
        ON product.id = source_item.product_id
      LEFT JOIN units AS unit
        ON unit.id = product.base_unit_id
      WHERE 1 = 1
        ${dateClause.replaceAll('document.document_date', 'return_document.document_date')}
    )
    SELECT
      id,
      code,
      name,
      SUM(quantityScaled) AS quantityScaled,
      COUNT(DISTINCT invoiceId) AS invoiceCount,
      unitName,
      unitSymbol,
      decimalPlaces
    FROM product_movements
    GROUP BY id, code, name, unitName, unitSymbol, decimalPlaces
    HAVING SUM(quantityScaled) > 0
    ORDER BY quantityScaled DESC, name COLLATE NOCASE ASC
    LIMIT 5
  `).all(...parameters, ...parameters);

  const topProducts = topProductRows.map((row) => {
    const quantityScaled = Number(row.quantityScaled || 0);
    if (!Number.isSafeInteger(quantityScaled) || quantityScaled < 0) {
      throw new Error(`مقدار خالص فروش کالای «${row.name}» خارج از محدوده مجاز است.`);
    }

    return {
      id: row.id,
      code: row.code,
      name: row.name,
      quantityScaled,
      soldQuantity: quantityScaled / 1_000_000,
      invoiceCount: Number(row.invoiceCount || 0),
      unitName: row.unitName || '',
      unitSymbol: row.unitSymbol || '',
      decimalPlaces: Number(row.decimalPlaces ?? 2),
    };
  });

  return {
    fromDate,
    toDate,
    invoiceCount: salesPage.totalCount,
    recentSales: salesPage.documents,
    topProducts,
  };
}

// دریافت جزئیات یک فاکتور فروش
function getSalesDocumentDetails(
  database,
  actor,
  documentId
) {

  // بررسی مجوز مشاهده فاکتور
  assertPermission(
    database,
    actor,
    'sales.documents.view'
  );


  // اعتبارسنجی شناسه فاکتور
  if (
    typeof documentId !== 'string' ||
    !documentId.trim() ||
    documentId.trim().length > 100
  ) {
    throw new Error(
      'شناسه فاکتور فروش معتبر نیست.'
    );
  }


  const normalizedDocumentId =
    documentId.trim();


  // دریافت اطلاعات اصلی فاکتور و کاربران مرتبط
  const document = database.prepare(`
    SELECT

      d.id,

      d.document_number,

      d.document_type,

      d.document_date,

      d.status,

      d.source_party_type,

      d.source_party_name,
      d.party_id,
      d.customer_price_group,
      d.discount_basis_points,
      d.discount_type,
      d.discount_amount_scaled,
      d.payment_amount_scaled,
      d.payment_currency_code,
      d.money_location_id,
      d.payment_account_id,
      d.payment_exchange_rate_num,
      d.payment_exchange_rate_den,
      d.payment_base_amount_scaled,
      d.has_outstanding_balance,

      d.source_invoice_number,

      d.notes,

      d.created_at,

      d.updated_at,

      d.posted_at,

      d.cancelled_at,


      creator.id AS created_by_user_id,

      creator.username AS created_by_username,

      creator.display_name AS created_by_display_name,


      updater.display_name AS updated_by_display_name,

      poster.display_name AS posted_by_display_name,

      canceller.display_name AS cancelled_by_display_name


    FROM inventory_documents AS d


    LEFT JOIN users AS creator
      ON creator.id = d.created_by_user_id


    LEFT JOIN users AS updater
      ON updater.id = d.updated_by_user_id


    LEFT JOIN users AS poster
      ON poster.id = d.posted_by_user_id


    LEFT JOIN users AS canceller
      ON canceller.id = d.cancelled_by_user_id


    WHERE d.id = ?
      AND d.document_type = 'sale'

    LIMIT 1

  `).get(normalizedDocumentId);


  if (!document) {
    throw new Error(
      'فاکتور فروش موردنظر پیدا نشد.'
    );
  }


  // دریافت ردیف‌های فاکتور همراه با اطلاعات ارز
  const itemRows = database.prepare(`
    SELECT

      item.id,

      item.line_number,

      item.product_id,

      item.product_unit_id,

      item.product_code_snapshot,

      item.product_name_snapshot,

      item.unit_name_snapshot,

      item.unit_symbol_snapshot,

      item.conversion_num,

      item.conversion_den,

      item.quantity_scaled,

      item.unit_price_scaled,

      item.currency_code,

      item.valuation_currency_code,

      item.exchange_rate_num,

      item.exchange_rate_den,

      item.notes,


      currency.name AS currency_name,

      currency.symbol AS currency_symbol,

      currency.minor_unit_digits
        AS currency_minor_unit_digits


    FROM inventory_document_items AS item


    LEFT JOIN currencies AS currency
      ON currency.code = item.currency_code


    WHERE item.document_id = ?


    ORDER BY item.line_number ASC

  `).all(normalizedDocumentId);


  // فاکتور فروش معتبر باید حداقل یک ردیف داشته باشد.
  if (!itemRows.length) {
    throw new Error(
      'فاکتور فروش فاقد ردیف کالا است.'
    );
  }


  const totalsByCurrency = new Map();


  // تبدیل ردیف‌های پایگاه داده به ساختار مناسب رابط کاربری
  const items = itemRows.map((row) => {

    if (
      row.unit_price_scaled === null ||
      !row.currency_code
    ) {
      throw new Error(
        `اطلاعات قیمت ردیف ${row.line_number} فاکتور ناقص است.`
      );
    }


    const quantityScaled = getSalesSafeInteger(
      row.quantity_scaled,
      `مقدار ردیف ${row.line_number}`
    );


    const unitPriceScaled = getSalesSafeInteger(
      row.unit_price_scaled,
      `قیمت ردیف ${row.line_number}`
    );


    const lineTotalScaled =
      calculateSalesLineTotalScaled(
        quantityScaled,
        unitPriceScaled,
        `ردیف ${row.line_number}`
      );


    // کنترل نسبت تبدیل واحد
    const conversionNum = getSalesSafeInteger(
      row.conversion_num,
      `صورت ضریب تبدیل ردیف ${row.line_number}`
    );

    const conversionDen = getSalesSafeInteger(
      row.conversion_den,
      `مخرج ضریب تبدیل ردیف ${row.line_number}`
    );


    if (
      conversionNum <= 0 ||
      conversionDen <= 0
    ) {
      throw new Error(
        `نسبت تبدیل واحد ردیف ${row.line_number} معتبر نیست.`
      );
    }


    // کنترل نرخ تبدیل ارز ثبت‌شده در زمان ایجاد فاکتور
    const exchangeRateNum = getSalesSafeInteger(
      row.exchange_rate_num,
      `صورت نرخ ارز ردیف ${row.line_number}`
    );

    const exchangeRateDen = getSalesSafeInteger(
      row.exchange_rate_den,
      `مخرج نرخ ارز ردیف ${row.line_number}`
    );


    if (
      exchangeRateNum <= 0 ||
      exchangeRateDen <= 0
    ) {
      throw new Error(
        `نرخ ارز ردیف ${row.line_number} معتبر نیست.`
      );
    }


    // افزودن مبلغ این ردیف به جمع ارز مربوط
    addSalesCurrencyTotal(
      totalsByCurrency,
      row,
      lineTotalScaled
    );


    return {

      id: row.id,

      lineNumber: Number(row.line_number),

      productId: row.product_id,

      productUnitId: row.product_unit_id,

      productCode: row.product_code_snapshot,

      productName: row.product_name_snapshot,

      unitName: row.unit_name_snapshot,

      unitSymbol: row.unit_symbol_snapshot || '',


      conversionNum,

      conversionDen,


      quantityScaled,

      quantity:
        quantityScaled / Number(VALUE_SCALE),


      unitPriceScaled,

      unitPrice:
        unitPriceScaled / Number(VALUE_SCALE),


      currency: {

        code: row.currency_code,

        name: row.currency_name,

        symbol: row.currency_symbol || '',

        minorUnitDigits: Number(
          row.currency_minor_unit_digits
        ),

      },


      lineTotalScaled,

      lineTotal:
        lineTotalScaled / Number(VALUE_SCALE),


      valuationCurrencyCode:
        row.valuation_currency_code,


      exchangeRateNum,

      exchangeRateDen,


      notes: row.notes,

    };

  });


  // تحویل اطلاعات کامل فاکتور
  return {

    id: document.id,

    documentNumber: document.document_number,

    documentType: 'sale',

    documentDate: document.document_date,

    status: document.status,


    sourcePartyType: document.source_party_type,

    customerName: document.source_party_name,
    customerPartyId: document.party_id,
    customerPricingGroup: document.customer_price_group || 'retail',
    discountType: document.discount_type || 'percent',
    discountBasisPoints: Number(document.discount_basis_points || 0),
    discountPercent: Number(document.discount_basis_points || 0) / 100,
    discountAmount: Number(document.discount_amount_scaled || 0) / Number(VALUE_SCALE),
    paymentAmount: Number(document.payment_amount_scaled || 0) / Number(VALUE_SCALE),
    paymentCurrencyCode: document.payment_currency_code,
    paymentMoneyLocationId: document.money_location_id,
    paymentAccountId: document.payment_account_id,
    paymentExchangeRateNum: document.payment_exchange_rate_num,
    paymentExchangeRateDen: document.payment_exchange_rate_den,
    paymentBaseAmount: Number(document.payment_base_amount_scaled || 0) / Number(VALUE_SCALE),
    hasOutstandingBalance: Boolean(document.has_outstanding_balance),

    sourceInvoiceNumber: document.source_invoice_number,

    notes: document.notes,


    itemCount: items.length,

    items,


    totalsByCurrency: getSalesCurrencyTotals(
      totalsByCurrency
    ),


    createdAt: document.created_at,

    updatedAt: document.updated_at,

    postedAt: document.posted_at,

    cancelledAt: document.cancelled_at,


    createdBy: {

      id: document.created_by_user_id,

      username: document.created_by_username,

      displayName: document.created_by_display_name,

    },


    updatedByDisplayName:
      document.updated_by_display_name,

    postedByDisplayName:
      document.posted_by_display_name,

    cancelledByDisplayName:
      document.cancelled_by_display_name,

  };

}
module.exports = {
  getSalesFormOptions,
  createSalesDraft,
  postSalesDocument,
  getSalesDocuments,
  getSalesDashboardSummary,
  getSalesDocumentDetails,
};