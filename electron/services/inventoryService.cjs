
// تولید شناسه یکتای سند و ردیف‌های آن
const crypto = require('node:crypto');

// بررسی مجوز کاربر برای عملیات موجودی
const {
  assertPermission,
} = require('./authorizationService.cjs');

const {
  postInventoryDocumentAccounting,
} = require('./accountingService.cjs');


// انواع اسناد ورودی و مجوز موردنیاز هرکدام
const INVENTORY_ENTRY_TYPES = {
  purchase: {
    databaseType: 'purchase',
    permission: 'inventory.entry.create',
  },

  'sales-return': {
    databaseType: 'sales_return',
    permission: 'inventory.entry.create',
  },

  opening: {
    databaseType: 'opening',
    permission: 'inventory.opening.create',
  },

  other: {
    databaseType: 'other',
    permission: 'inventory.entry.create',
  },
};

// محاسبه بزرگ‌ترین مقسوم‌علیه مشترک با BigInt
function greatestCommonDivisorBigInt(first, second) {

  let a = BigInt(first);
  let b = BigInt(second);

  while (b !== 0n) {

    const remainder = a % b;

    a = b;
    b = remainder;

  }

  return a;

}


// محاسبه نسبت واحد انتخاب‌شده به واحد پایه محصول
function resolveProductUnitConversion(row) {

  // واحد مبنای محصول همیشه نسبت یک به یک دارد
  if (Number(row.is_base_unit) === 1) {

    return {
      conversionNum: 1,
      conversionDen: 1,
    };

  }


  // واحد بسته‌بندی از نسبت اختصاصی همین محصول استفاده می‌کند
  if (row.unit_kind === 'package') {

    const conversionNum = Number(row.conversion_num);

    const conversionDen = Number(row.conversion_den);

    if (
      !Number.isSafeInteger(conversionNum) ||
      !Number.isSafeInteger(conversionDen) ||
      conversionNum <= 0 ||
      conversionDen <= 0
    ) {

      throw new Error(
        `نسبت تبدیل واحد بسته‌بندی «${row.unit_name}» معتبر نیست.`
      );

    }

    return {
      conversionNum,
      conversionDen,
    };

  }


  // واحد استاندارد باید هم‌بُعد با واحد پایه باشد
  if (row.unit_kind === 'standard') {

    if (
      row.dimension_code !== row.base_unit_dimension_code
    ) {

      throw new Error(
        `واحد «${row.unit_name}» با واحد پایه کالا هم‌بُعد نیست.`
      );

    }


    const unitNum = Number(row.reference_factor_num);

    const unitDen = Number(row.reference_factor_den);

    const baseNum = Number(row.base_reference_factor_num);

    const baseDen = Number(row.base_reference_factor_den);


    const validFactors = [
      unitNum,
      unitDen,
      baseNum,
      baseDen,
    ].every((value) =>
      Number.isSafeInteger(value) && value > 0
    );


    if (!validFactors) {

      throw new Error(
        `ضرایب مرجع واحد «${row.unit_name}» معتبر نیست.`
      );

    }


    // نسبت واحد انتخاب‌شده به واحد پایه
    const numerator =
      BigInt(unitNum) * BigInt(baseDen);

    const denominator =
      BigInt(unitDen) * BigInt(baseNum);


    // ساده‌سازی کسر
    const divisor = greatestCommonDivisorBigInt(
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
// دریافت اطلاعات لازم برای فرم ورود کالا
function getInventoryEntryFormOptions(
  database,
  actor,
  documentType
) {

  // بررسی معتبر بودن نوع سند
  const entryType = INVENTORY_ENTRY_TYPES[documentType];

  if (!entryType) {
    throw new Error(
      'نوع سند ورود کالا معتبر نیست.'
    );
  }


  // بررسی مجوز کاربر متناسب با نوع سند
  assertPermission(
    database,
    actor,
    entryType.permission
  );


  // دریافت ارز مبنای ارزش‌گذاری از تنظیمات برنامه
  const baseCurrencySetting = database.prepare(`
    SELECT
      setting_value
    FROM app_settings
    WHERE setting_key = ?
  `).get('base_currency_code');


  if (
    !baseCurrencySetting ||
    !baseCurrencySetting.setting_value
  ) {
    throw new Error(
      'ارز مبنای حساب‌یار در تنظیمات مشخص نشده است.'
    );
  }


  const baseCurrencyCode =
    baseCurrencySetting.setting_value.toUpperCase();


  // دریافت ارزهای فعال
  const currencyRows = database.prepare(`
    SELECT
      code,
      name,
      symbol,
      minor_unit_digits
    FROM currencies
    WHERE is_active = 1
    ORDER BY
      CASE
        WHEN code = ? THEN 0
        ELSE 1
      END,
      code ASC
  `).all(baseCurrencyCode);


  // اطمینان از فعال بودن ارز مبنای ارزش‌گذاری
  const baseCurrencyExists = currencyRows.some(
    (currency) => currency.code === baseCurrencyCode
  );


  if (!baseCurrencyExists) {
    throw new Error(
      'ارز مبنای ارزش‌گذاری در فهرست ارزهای فعال وجود ندارد.'
    );
  }


  // تبدیل اطلاعات ارزها به ساختار مناسب رابط کاربری
  const currencies = currencyRows.map((currency) => ({
    code: currency.code,
    name: currency.name,
    symbol: currency.symbol || '',

    minorUnitDigits: Number(
      currency.minor_unit_digits
    ),
  }));


  // دریافت محصولات فعال و واحدهای فعال اختصاصی هر محصول
  const productRows = database.prepare(`
    SELECT

      p.id,
      p.code,
      p.name,
      p.category_id,
      c.name AS category_name,

      p.base_unit_id,
      p.base_quantity_decimal_places,

      bu.name AS base_unit_name,
      bu.symbol AS base_unit_symbol,
      bu.dimension_code AS base_unit_dimension_code,
      bu.reference_factor_num AS base_reference_factor_num,
      bu.reference_factor_den AS base_reference_factor_den,

      pu.id AS product_unit_id,
      pu.unit_id,
      pu.is_base_unit,
      pu.conversion_num,
      pu.conversion_den,
      pu.input_decimal_places,

      u.name AS unit_name,
      u.symbol AS unit_symbol,
      u.unit_kind,
      u.dimension_code,
      u.reference_factor_num,
      u.reference_factor_den

    FROM products AS p

    JOIN units AS bu
      ON bu.id = p.base_unit_id
      AND bu.is_active = 1

    JOIN product_units AS pu
      ON pu.product_id = p.id
      AND pu.is_active = 1

    JOIN units AS u
      ON u.id = pu.unit_id
      AND u.is_active = 1

    LEFT JOIN categories AS c
      ON c.id = p.category_id

    WHERE p.is_active = 1

    ORDER BY
      p.name COLLATE NOCASE ASC,
      pu.is_base_unit DESC,
      u.name COLLATE NOCASE ASC

  `).all();


  // گروه‌بندی واحدها بر اساس محصول مربوط به آن‌ها
  const productsById = new Map();


  for (const row of productRows) {

    // ایجاد اطلاعات اولیه محصول در اولین مواجهه
    if (!productsById.has(row.id)) {

      productsById.set(row.id, {
        id: row.id,
        code: row.code,
        name: row.name,

        categoryId: row.category_id,
        categoryName: row.category_name || '',

        baseUnitId: row.base_unit_id,
        baseUnitName: row.base_unit_name,
        baseUnitSymbol: row.base_unit_symbol || '',

        baseQuantityDecimalPlaces: Number(
          row.base_quantity_decimal_places
        ),

        productUnits: [],
      });

    }


    // افزودن واحد جاری به مجموعه واحدهای محصول
    const isBaseUnit = Number(row.is_base_unit) === 1;

    const conversion = resolveProductUnitConversion(row);

    productsById.get(row.id).productUnits.push({

      // شناسه نسخه واحد اختصاصی محصول
      productUnitId: row.product_unit_id,

      // شناسه عمومی واحد اندازه‌گیری
      unitId: row.unit_id,

      name: row.unit_name,
      symbol: row.unit_symbol || '',

      isBaseUnit,

      // نسبت تبدیل واحد انتخاب‌شده به واحد مبنای محصول
      // واحد مبنا همیشه نسبت ۱ به ۱ دارد.
      conversionNum: conversion.conversionNum,

      conversionDen: conversion.conversionDen,

      // حداکثر تعداد رقم اعشار مجاز برای ورود مقدار
      inputDecimalPlaces: Number(
        row.input_decimal_places
      ),

    });

  }


  // تبدیل Map به آرایه و حذف محصولات فاقد واحد مبنای فعال
  const products = Array
    .from(productsById.values())
    .filter((product) =>
      product.productUnits.some(
        (unit) => unit.isBaseUnit
      )
    );


  // تأمین‌کنندگان فعال برای اتصال بدهی خرید به دفتر تفصیلی
  const suppliers = database.prepare(`
    SELECT party.id, party.name
    FROM parties AS party
    JOIN party_role_assignments AS assignment
      ON assignment.party_id = party.id
     AND assignment.role_code = 'supplier'
     AND assignment.is_active = 1
    WHERE party.is_active = 1
    ORDER BY party.name COLLATE NOCASE ASC
  `).all();

  // فهرست مجاز منابع واقعی تسویه: صندوق، بانک و پیش‌پرداخت همین تأمین‌کننده.
  const financialPermissionRows = actor.role === 'admin'
    ? []
    : database.prepare(`
        SELECT permission_key
        FROM user_permissions
        WHERE user_id = ?
          AND permission_key IN (
            'finance.accounts.view',
            'finance.accounts.manage',
            'finance.money.view',
            'finance.money.manage',
            'finance.transactions.create'
          )
      `).all(actor.id);
  const financialPermissions = new Set(financialPermissionRows.map((row) => row.permission_key));
  const canCreateFinancialTransaction = actor.role === 'admin'
    || financialPermissions.has('finance.transactions.create');
  const canViewPaymentSources = actor.role === 'admin'
    || canCreateFinancialTransaction
    || financialPermissions.has('finance.accounts.view')
    || financialPermissions.has('finance.accounts.manage')
    || financialPermissions.has('finance.money.view')
    || financialPermissions.has('finance.money.manage');

  const canCreateParty = actor.role === 'admin' || (() => {
    const permissions = new Set(database.prepare(`
      SELECT permission_key
      FROM user_permissions
      WHERE user_id = ?
        AND permission_key IN ('parties.create', 'parties.view')
    `).all(actor.id).map((row) => row.permission_key));
    return permissions.has('parties.create') && permissions.has('parties.view');
  })();

  const paymentSources = [];
  if (canViewPaymentSources) {
    const moneyLocationRows = database.prepare(`
      SELECT
        location.id AS id,
        location.name AS name,
        location.location_type AS locationType,
        location.currency_code AS currencyCode,
        account.id AS accountId,
        account.code AS accountCode,
        account.name AS accountName,
        COALESCE((
          SELECT SUM(
            CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END
          )
          FROM journal_lines AS line
          JOIN journal_entries AS entry
            ON entry.id = line.journal_entry_id AND entry.status = 'posted'
          WHERE line.money_location_id = location.id
            AND line.currency_code = location.currency_code
        ), 0) AS balanceScaled
      FROM money_locations AS location
      JOIN chart_of_accounts AS account ON account.id = location.account_id
      WHERE location.is_active = 1
        AND location.location_type IN ('cash', 'bank')
        AND account.account_type = 'asset'
        AND account.is_postable = 1
        AND account.is_active = 1
      ORDER BY
        CASE location.location_type WHEN 'cash' THEN 0 ELSE 1 END,
        location.name COLLATE NOCASE ASC
    `).all();

    for (const row of moneyLocationRows) {
      paymentSources.push({
        id: row.id,
        sourceType: 'money_location',
        name: row.name,
        locationType: row.locationType,
        currencyCode: row.currencyCode,
        accountId: row.accountId,
        accountCode: row.accountCode,
        accountName: row.accountName,
        balanceScaled: Number(row.balanceScaled || 0),
      });
    }

    const supplierAdvance = database.prepare(`
      SELECT account.id AS accountId, account.code AS accountCode, account.name AS accountName
      FROM account_mappings AS mapping
      JOIN chart_of_accounts AS account ON account.id = mapping.account_id
      WHERE mapping.mapping_key = 'supplier_advances'
        AND account.account_type = 'asset'
        AND account.is_postable = 1
        AND account.is_active = 1
      LIMIT 1
    `).get();

    if (supplierAdvance) {
      paymentSources.push({
        id: 'supplier-advance',
        sourceType: 'supplier_advance',
        name: 'پیش‌پرداخت تأمین‌کننده',
        locationType: null,
        currencyCode: null,
        accountId: supplierAdvance.accountId,
        accountCode: supplierAdvance.accountCode,
        accountName: supplierAdvance.accountName,
        balanceScaled: null,
      });
    }
  }

  // فاکتورهای فروش ثبت‌شده و اقلامی که هنوز امکان برگشت دارند.
  const salesReturnInvoices = documentType === 'sales-return'
    ? database.prepare(`
        SELECT
          sale.id,
          sale.document_number AS documentNumber,
          sale.document_date AS documentDate,
          sale.party_id AS partyId,
          COALESCE(party.name, sale.source_party_name, 'مشتری عمومی') AS partyName,
          sale.payment_amount_scaled AS paymentAmountScaled,
          sale.payment_currency_code AS paymentCurrencyCode,
          sale.money_location_id AS moneyLocationId,
          sale.payment_base_amount_scaled AS paymentBaseAmountScaled,
          sale.discount_type AS discountType,
          sale.discount_amount_scaled AS discountAmountScaled,
          sale.discount_basis_points AS discountBasisPoints
        FROM inventory_documents AS sale
        LEFT JOIN parties AS party ON party.id = sale.party_id
        WHERE sale.document_type = 'sale'
          AND sale.status = 'posted'
          AND EXISTS (
            SELECT 1
            FROM inventory_document_items AS sold
            WHERE sold.document_id = sale.id
              AND sold.base_quantity_scaled > COALESCE((
                SELECT SUM(returned.returned_base_quantity_scaled)
                FROM sales_return_details AS detail
                JOIN inventory_documents AS return_doc
                  ON return_doc.id = detail.return_document_id
                 AND return_doc.status = 'posted'
                JOIN sales_return_item_links AS returned
                  ON returned.return_document_id = return_doc.id
                 AND returned.source_sale_item_id = sold.id
                WHERE detail.source_sale_document_id = sale.id
              ), 0)
          )
        ORDER BY sale.document_date DESC, sale.created_at DESC
        LIMIT 200
      `).all().map((sale) => {
        const items = database.prepare(`
          SELECT
            sold.id AS saleItemId,
            sold.product_id AS productId,
            sold.product_unit_id AS productUnitId,
            sold.product_name_snapshot AS productName,
            sold.product_code_snapshot AS productCode,
            sold.unit_name_snapshot AS unitName,
            sold.unit_symbol_snapshot AS unitSymbol,
            sold.conversion_num AS conversionNum,
            sold.conversion_den AS conversionDen,
            sold.quantity_scaled AS soldQuantityScaled,
            sold.base_quantity_scaled AS soldBaseQuantityScaled,
            sold.unit_price_scaled AS unitPriceScaled,
            sold.currency_code AS currencyCode,
            sold.exchange_rate_num AS exchangeRateNum,
            sold.exchange_rate_den AS exchangeRateDen,
            COALESCE((
              SELECT SUM(returned.returned_base_quantity_scaled)
              FROM sales_return_details AS detail
              JOIN inventory_documents AS return_doc
                ON return_doc.id = detail.return_document_id
               AND return_doc.status = 'posted'
              JOIN sales_return_item_links AS returned
                ON returned.return_document_id = return_doc.id
               AND returned.source_sale_item_id = sold.id
              WHERE detail.source_sale_document_id = ?
            ), 0) AS returnedBaseQuantityScaled
          FROM inventory_document_items AS sold
          WHERE sold.document_id = ?
          ORDER BY sold.line_number ASC
        `).all(sale.id, sale.id).map((item) => {
          const remainingBase = Math.max(
            0,
            Number(item.soldBaseQuantityScaled) - Number(item.returnedBaseQuantityScaled)
          );
          // ردیف برگشت با واحد پایه کالا ساخته می‌شود؛ مقدار نیز باید بر همان مبنا باشد.
          const remainingQuantity = remainingBase / 1_000_000;
          const product = products.find((candidate) => candidate.id === item.productId);
          const baseUnit = product?.productUnits.find((unit) => unit.isBaseUnit);
          return {
            ...item,
            remainingBaseQuantityScaled: remainingBase,
            remainingQuantity,
            returnProductUnitId: baseUnit?.productUnitId || item.productUnitId,
            returnUnitName: baseUnit?.name || item.unitName,
            returnUnitSymbol: baseUnit?.symbol || item.unitSymbol,
            returnUnitPrice: Number(item.unitPriceScaled) / 1_000_000
              * Number(item.conversionDen) / Number(item.conversionNum),
          };
        }).filter((item) => item.remainingBaseQuantityScaled > 0);
        const originalGrossBase = items.reduce((sum, item) => {
          const native = (BigInt(item.soldQuantityScaled) * BigInt(item.unitPriceScaled) + 500_000n) / 1_000_000n;
          return sum + (
            native * BigInt(item.exchangeRateNum) + BigInt(item.exchangeRateDen) / 2n
          ) / BigInt(item.exchangeRateDen);
        }, 0n);
        const discountBase = sale.discountType === 'amount'
          ? BigInt(sale.discountAmountScaled || 0)
          : (originalGrossBase * BigInt(sale.discountBasisPoints || 0) + 5_000n) / 10_000n;
        const netTotalBaseScaled = originalGrossBase > discountBase
          ? originalGrossBase - discountBase
          : 0n;
        return { ...sale, items, netTotalBaseScaled: Number(netTotalBaseScaled) };
      }).filter((sale) => sale.items.length > 0)
    : [];

  // تحویل اطلاعات آماده‌شده به رابط کاربری
  return {

    documentType,

    baseCurrencyCode,

    currencies,

    products,

    suppliers,

    paymentSources,
    paymentAccounts: paymentSources,
    canCreateParty,
    canCreateFinancialTransaction,
    salesReturnInvoices,

  };

}

// تبدیل ارقام فارسی و عربی به ارقام انگلیسی
function normalizeInventoryNumber(value) {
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
function parseInventoryDecimal(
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

  const text = normalizeInventoryNumber(value).trim();

  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);

  if (!match) {
    throw new Error(`${label} باید یک عدد معتبر و نامنفی باشد.`);
  }

  const fraction = match[2] || '';

  // صفرهای انتهایی در تعداد رقم اعشار مؤثر نیستند
  const effectiveFraction = fraction.replace(/0+$/, '');

  if (
    effectiveFraction.length > maximumDecimalPlaces ||
    effectiveFraction.length > 6
  ) {
    throw new Error(
      `${label} حداکثر می‌تواند ${maximumDecimalPlaces} رقم اعشار داشته باشد.`
    );
  }

  // تبدیل بخش اعشاری به شش رقم
  const decimalPart = BigInt(
    fraction.padEnd(6, '0').slice(0, 6) || '0'
  );

  const scaledValue =
    BigInt(match[1]) * 1_000_000n + decimalPart;

  if (!allowZero && scaledValue <= 0n) {
    throw new Error(`${label} باید بزرگ‌تر از صفر باشد.`);
  }

  if (allowZero && scaledValue < 0n) {
    throw new Error(`${label} نمی‌تواند منفی باشد.`);
  }

  if (scaledValue > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${label} از محدوده مجاز بیشتر است.`);
  }

  return scaledValue;
}


// اعتبارسنجی تاریخ سند
function validateInventoryDate(value) {

  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new Error('تاریخ سند معتبر نیست.');
  }

  const parsedDate = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== value
  ) {
    throw new Error('تاریخ واردشده وجود ندارد.');
  }

  return value;
}


// اعتبارسنجی متن‌های اختیاری سند
function getOptionalInventoryText(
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


// دریافت آخرین نرخ تبدیل معتبر تا تاریخ سند
function getInventoryExchangeRate(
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


  // بررسی نرخ مستقیم
  const directRate = findRate.get(
    fromCurrencyCode,
    toCurrencyCode,
    documentDate
  );


  // بررسی نرخ معکوس
  const inverseRate = findRate.get(
    toCurrencyCode,
    fromCurrencyCode,
    documentDate
  );


  if (!directRate && !inverseRate) {
    throw new Error(
      `نرخ تبدیل ${fromCurrencyCode} به ${toCurrencyCode} برای تاریخ سند ثبت نشده است.`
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


  // معکوس کردن نرخ در صورت نبودن نرخ مستقیم جدیدتر
  return {
    rateNum: Number(inverseRate.rate_den),
    rateDen: Number(inverseRate.rate_num),
  };

}



// محاسبه زنده مجموع پرداخت و بدهی خرید بر مبنای ارز پایه حساب‌داری
function getInventoryEntryPaymentSummary(database, actor, input) {
  assertPermission(database, actor, 'inventory.entry.create');
  assertPermission(database, actor, 'finance.transactions.create');

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('اطلاعات خلاصه پرداخت سند معتبر نیست.');
  }

  const documentDate = validateInventoryDate(input.documentDate);
  const baseCurrencyCode = String(database.prepare(
    "SELECT setting_value FROM app_settings WHERE setting_key = 'base_currency_code'"
  ).get()?.setting_value || '').trim().toUpperCase();
  if (!baseCurrencyCode) throw new Error('ارز مبنای حساب‌یار در تنظیمات مشخص نشده است.');

  const findCurrency = database.prepare(
    'SELECT code FROM currencies WHERE code = ? AND is_active = 1 LIMIT 1'
  );
  const roundRatio = (numerator, denominator) => {
    if (denominator <= 0n) throw new Error('مخرج محاسبه مبلغ معتبر نیست.');
    return (numerator + denominator / 2n) / denominator;
  };
  const toBase = (amountScaled, currencyCode) => {
    const rate = getInventoryExchangeRate(database, currencyCode, baseCurrencyCode, documentDate);
    if (
      !Number.isSafeInteger(rate.rateNum) || !Number.isSafeInteger(rate.rateDen)
      || rate.rateNum <= 0 || rate.rateDen <= 0
    ) {
      throw new Error(`نرخ تبدیل ${currencyCode} به ${baseCurrencyCode} معتبر نیست.`);
    }
    return roundRatio(amountScaled * BigInt(rate.rateNum), BigInt(rate.rateDen));
  };

  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 500) {
    throw new Error('برای محاسبه خلاصه، ردیف‌های کالای سند کامل نیستند.');
  }

  const findProductUnit = database.prepare(`
    SELECT
      p.id AS product_id,
      p.base_quantity_decimal_places,
      p.base_unit_id,
      base_unit.dimension_code AS base_unit_dimension_code,
      base_unit.reference_factor_num AS base_reference_factor_num,
      base_unit.reference_factor_den AS base_reference_factor_den,
      pu.id AS product_unit_id,
      pu.unit_id,
      pu.is_base_unit,
      pu.conversion_num,
      pu.conversion_den,
      pu.input_decimal_places,
      u.name AS unit_name,
      u.symbol AS unit_symbol,
      u.unit_kind,
      u.dimension_code,
      u.reference_factor_num,
      u.reference_factor_den
    FROM products AS p
    JOIN units AS base_unit
      ON base_unit.id = p.base_unit_id AND base_unit.is_active = 1
    JOIN product_units AS pu
      ON pu.product_id = p.id AND pu.is_active = 1
    JOIN units AS u
      ON u.id = pu.unit_id AND u.is_active = 1
    WHERE p.is_active = 1
      AND p.id = ?
      AND pu.id = ?
    LIMIT 1
  `);

  const goodsTotalsByCurrency = new Map();
  for (let index = 0; index < input.items.length; index += 1) {
    const item = input.items[index];
    const productUnit = findProductUnit.get(item?.productId, item?.productUnitId);
    if (!productUnit) {
      throw new Error(`کالا یا واحد انتخاب‌شده در ردیف ${index + 1} معتبر یا فعال نیست.`);
    }

    const inputDecimalPlaces = Number(productUnit.input_decimal_places);
    const baseDecimalPlaces = Number(productUnit.base_quantity_decimal_places);
    const quantityScaled = parseInventoryDecimal(
      item.quantity,
      `مقدار ردیف ${index + 1}`,
      inputDecimalPlaces
    );
    const unitPriceScaled = parseInventoryDecimal(
      item.unitPrice,
      `قیمت ردیف ${index + 1}`,
      6,
      true
    );

    const conversion = resolveProductUnitConversion(productUnit);
    const conversionNum = conversion.conversionNum;
    const conversionDen = conversion.conversionDen;
    if (
      !Number.isSafeInteger(conversionNum) || !Number.isSafeInteger(conversionDen)
      || conversionNum <= 0 || conversionDen <= 0
    ) {
      throw new Error(`نسبت تبدیل واحد در ردیف ${index + 1} معتبر نیست.`);
    }

    const baseQuantityNumerator = quantityScaled * BigInt(conversionNum);
    const conversionDenominator = BigInt(conversionDen);
    if (baseQuantityNumerator % conversionDenominator !== 0n) {
      throw new Error(`مقدار ردیف ${index + 1} با نسبت تبدیل واحد قابل ذخیره نیست.`);
    }
    const baseQuantityScaled = baseQuantityNumerator / conversionDenominator;
    const basePrecisionUnit = 10n ** BigInt(6 - baseDecimalPlaces);
    if (
      baseQuantityScaled <= 0n
      || baseQuantityScaled > BigInt(Number.MAX_SAFE_INTEGER)
      || baseQuantityScaled % basePrecisionUnit !== 0n
    ) {
      throw new Error(`مقدار پایه ردیف ${index + 1} خارج از دقت یا محدوده مجاز است.`);
    }

    const currencyCode = String(item.currencyCode || '').trim().toUpperCase();
    if (!findCurrency.get(currencyCode)) {
      throw new Error(`ارز ردیف کالای ${index + 1} فعال یا معتبر نیست.`);
    }
    const rate = getInventoryExchangeRate(database, currencyCode, baseCurrencyCode, documentDate);
    if (
      !Number.isSafeInteger(rate.rateNum) || !Number.isSafeInteger(rate.rateDen)
      || rate.rateNum <= 0 || rate.rateDen <= 0
    ) {
      throw new Error(`نرخ تبدیل ارز ردیف ${index + 1} معتبر نیست.`);
    }

    const nativeAmount = roundRatio(quantityScaled * unitPriceScaled, 1_000_000n);
    const unitCostNumerator = unitPriceScaled
      * BigInt(rate.rateNum)
      * BigInt(conversionDen);
    const unitCostDenominator = BigInt(rate.rateDen) * BigInt(conversionNum);
    const goodsUnitCost = roundRatio(unitCostNumerator, unitCostDenominator);
    const lineBaseCost = roundRatio(
      baseQuantityScaled * goodsUnitCost,
      1_000_000n
    );

    const current = goodsTotalsByCurrency.get(currencyCode) || {
      nativeAmount: 0n,
      baseAmount: 0n,
    };
    current.nativeAmount += nativeAmount;
    current.baseAmount += lineBaseCost;
    goodsTotalsByCurrency.set(currencyCode, current);
  }

  let totalPayableBase = [...goodsTotalsByCurrency.values()]
    .reduce((sum, totals) => sum + totals.baseAmount, 0n);

  const additionalCosts = Array.isArray(input.additionalCosts) ? input.additionalCosts : [];
  if (additionalCosts.length > 100) throw new Error('تعداد هزینه‌های جانبی بیش از حد مجاز است.');
  for (let index = 0; index < additionalCosts.length; index += 1) {
    const cost = additionalCosts[index];
    const description = String(cost?.description || '').trim();
    const hasAmount = cost?.amount !== undefined && cost?.amount !== null && String(cost.amount).trim() !== '';
    if (!description && !hasAmount) continue;
    if (!description || !hasAmount) {
      throw new Error(`شرح و مبلغ هزینه جانبی ردیف ${index + 1} باید کامل شود.`);
    }

    const currencyCode = String(cost.currencyCode || '').trim().toUpperCase();
    if (!findCurrency.get(currencyCode)) {
      throw new Error(`ارز هزینه جانبی ردیف ${index + 1} فعال یا معتبر نیست.`);
    }
    const amountScaled = parseInventoryDecimal(cost.amount, `مبلغ هزینه جانبی ردیف ${index + 1}`, 6);
    totalPayableBase += toBase(amountScaled, currencyCode);
  }

  const remainingGoods = new Map(
    [...goodsTotalsByCurrency.entries()].map(([code, totals]) => [code, {
      nativeAmount: totals.nativeAmount,
      baseAmount: totals.baseAmount,
    }])
  );
  const advanceBalances = new Map();
  const allocations = Array.isArray(input.paymentAllocations) ? input.paymentAllocations : [];
  if (allocations.length > 20) throw new Error('تعداد ردیف‌های پرداخت بیش از حد مجاز است.');

  let remainingBase = totalPayableBase;
  let totalPaidBase = 0n;
  const hasOutstandingBalance = input.hasOutstandingBalance === true;
  const sourcePartyId = input.sourcePartyId || null;

  // پیش‌پرداخت فقط برای تأمین‌کننده انتخاب‌شده و در همان ارز بدهی محاسبه می‌شود.
  const advanceAccount = database.prepare(`
    SELECT account.id, account.account_type AS accountType,
      account.is_postable AS isPostable, account.is_active AS isActive
    FROM account_mappings AS mapping
    JOIN chart_of_accounts AS account ON account.id = mapping.account_id
    WHERE mapping.mapping_key = 'supplier_advances'
    LIMIT 1
  `).get();

  for (let index = 0; index < allocations.length; index += 1) {
    const allocation = allocations[index];
    if (allocation?.sourceType !== 'supplier_advance') continue;
    if (!sourcePartyId || allocation.sourceId !== 'supplier-advance' || !advanceAccount) {
      throw new Error('برای محاسبه پیش‌پرداخت، تأمین‌کننده و حساب پیش‌پرداخت معتبر لازم است.');
    }
    if (
      advanceAccount.accountType !== 'asset'
      || Number(advanceAccount.isPostable) !== 1
      || Number(advanceAccount.isActive) !== 1
    ) {
      throw new Error('حساب پیش‌پرداخت تأمین‌کننده فعال یا قابل ثبت نیست.');
    }
    if (allocation.autoAmount === true) {
      throw new Error('مبلغ پیش‌پرداخت تأمین‌کننده باید دستی وارد شود.');
    }
    if (allocation.amount === undefined || allocation.amount === null || String(allocation.amount).trim() === '') {
      continue;
    }

    const currencyCode = String(allocation.currencyCode || '').trim().toUpperCase();
    if (!findCurrency.get(currencyCode)) throw new Error('ارز پیش‌پرداخت فعال یا معتبر نیست.');
    const payable = remainingGoods.get(currencyCode);
    if (!payable || payable.nativeAmount <= 0n || payable.baseAmount <= 0n) {
      throw new Error(`در ارز ${currencyCode} بدهی کالایی برای تخصیص پیش‌پرداخت وجود ندارد.`);
    }

    if (!advanceBalances.has(currencyCode)) {
      const balance = database.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS nativeScaled
        FROM journal_lines AS line
        JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
        WHERE line.account_id = ?
          AND line.party_id = ?
          AND line.currency_code = ?
          AND entry.status = 'posted'
          AND date(entry.entry_date) <= date(?)
      `).get(advanceAccount.id, sourcePartyId, currencyCode, documentDate);
      advanceBalances.set(currencyCode, BigInt(balance?.nativeScaled || 0));
    }

    const amountScaled = parseInventoryDecimal(allocation.amount, 'مبلغ پیش‌پرداخت تخصیصی', 6, true);
    if (amountScaled === 0n) continue;
    if (amountScaled > advanceBalances.get(currencyCode)) {
      throw new Error(`مانده پیش‌پرداخت تأمین‌کننده در ارز ${currencyCode} کافی نیست.`);
    }
    if (amountScaled > payable.nativeAmount) {
      throw new Error(`مبلغ پیش‌پرداخت در ارز ${currencyCode} از بدهی همان ارز بیشتر است.`);
    }

    const payableBase = amountScaled === payable.nativeAmount
      ? payable.baseAmount
      : roundRatio(payable.baseAmount * amountScaled, payable.nativeAmount);
    payable.nativeAmount -= amountScaled;
    payable.baseAmount -= payableBase;
    advanceBalances.set(currencyCode, advanceBalances.get(currencyCode) - amountScaled);
    remainingBase -= payableBase;
    totalPaidBase += payableBase;
  }

  // پرداخت صندوق و بانک؛ ارز هر منبع از تنظیمات همان محل پولی گرفته می‌شود.
  for (let index = 0; index < allocations.length; index += 1) {
    const allocation = allocations[index];
    if (allocation?.sourceType === 'supplier_advance') continue;
    if (!allocation?.sourceId || !allocation?.sourceType) continue;
    if (allocation.sourceType !== 'money_location') {
      throw new Error('نوع منبع پرداخت برای خلاصه سند معتبر نیست.');
    }

    const source = database.prepare(`
      SELECT location.id, location.name, location.location_type AS locationType,
        location.currency_code AS currencyCode,
        account.account_type AS accountType,
        account.is_postable AS isPostable,
        account.is_active AS isActive
      FROM money_locations AS location
      JOIN chart_of_accounts AS account ON account.id = location.account_id
      WHERE location.id = ?
        AND location.is_active = 1
        AND location.location_type IN ('cash', 'bank')
      LIMIT 1
    `).get(String(allocation.sourceId));
    if (
      !source || source.accountType !== 'asset'
      || Number(source.isPostable) !== 1 || Number(source.isActive) !== 1
    ) {
      throw new Error('منبع پرداخت باید صندوق یا بانک فعال و قابل ثبت باشد.');
    }

    const currencyCode = String(allocation.currencyCode || source.currencyCode || '').trim().toUpperCase();
    if (!findCurrency.get(currencyCode) || currencyCode !== source.currencyCode) {
      throw new Error(`ارز منبع پرداخت «${source.name}» معتبر نیست.`);
    }
    const isAutoAmount = allocation.autoAmount === true;
    if (isAutoAmount && (hasOutstandingBalance || index !== allocations.length - 1)) {
      throw new Error('تسویه خودکار فقط برای آخرین ردیف و در حالت بدون مانده مجاز است.');
    }

    let baseAmount;
    if (isAutoAmount) {
      baseAmount = remainingBase > 0n ? remainingBase : 0n;
    } else {
      if (allocation.amount === undefined || allocation.amount === null || String(allocation.amount).trim() === '') {
        continue;
      }
      const amountScaled = parseInventoryDecimal(allocation.amount, 'مبلغ پرداخت', 6, true);
      baseAmount = toBase(amountScaled, currencyCode);
    }

    remainingBase -= baseAmount;
    totalPaidBase += baseAmount;
  }

  const overpaidBase = remainingBase < 0n ? -remainingBase : 0n;
  const outstandingBase = remainingBase > 0n ? remainingBase : 0n;
  for (const [label, amount] of [
    ['مبلغ کل', totalPayableBase],
    ['مجموع پرداخت', totalPaidBase],
    ['بدهی', outstandingBase],
    ['اضافه پرداخت', overpaidBase],
  ]) {
    if (amount > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`${label} از محدوده مجاز محاسبه بیشتر است.`);
    }
  }

  return {
    baseCurrencyCode,
    totalPayableBaseScaled: Number(totalPayableBase),
    totalPaidBaseScaled: Number(totalPaidBase),
    outstandingBaseScaled: Number(outstandingBase),
    overpaidBaseScaled: Number(overpaidBase),
  };
}


// تولید شماره یکتای سند ورود کالا
function getNextInventoryDocumentNumber(
  database,
  documentDate
) {

  const datePart = documentDate.replace(/-/g, '');

  const prefix = `IN-${datePart}-`;


  const documents = database.prepare(`
    SELECT document_number
    FROM inventory_documents
    WHERE document_number LIKE ?
  `).all(`${prefix}%`);


  let maximumNumber = 0;


  for (const document of documents) {

    const match = new RegExp(
      `^IN-${datePart}-(\\d+)$`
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


// ثبت رویداد در تاریخچه فعالیت‌های کاربران
function writeInventoryAudit(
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
    'inventory_document',
    documentId,
    JSON.stringify(details),
    createdAt
  );

}


// ثبت پیش‌نویس سند ورود کالا
function createInventoryEntryDraft(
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
    throw new Error('اطلاعات سند معتبر نیست.');
  }


  // بررسی نوع سند
  const entryType = INVENTORY_ENTRY_TYPES[input.documentType];

  if (!entryType) {
    throw new Error('نوع سند ورود کالا معتبر نیست.');
  }


  // بررسی مجوز متناسب با نوع سند
  assertPermission(
    database,
    actor,
    entryType.permission
  );


  // اعتبارسنجی تاریخ
  const documentDate = validateInventoryDate(
    input.documentDate
  );


  // بررسی فهرست ردیف‌های سند
  if (
    !Array.isArray(input.items) ||
    input.items.length === 0
  ) {
    throw new Error(
      'برای ذخیره سند حداقل یک کالا باید اضافه شود.'
    );
  }

  if (input.items.length > 200) {
    throw new Error(
      'در هر سند حداکثر ۲۰۰ ردیف کالا قابل ثبت است.'
    );
  }


  // دریافت و اعتبارسنجی اطلاعات تکمیلی
  let sourcePartyName = getOptionalInventoryText(
    input.sourcePartyName,
    'نام طرف حساب',
    150
  );

  const sourcePartyId = getOptionalInventoryText(
    input.sourcePartyId,
    'شناسه تأمین‌کننده',
    100
  );

  if (sourcePartyId && input.documentType === 'purchase') {
    const selectedSupplier = database.prepare(`
      SELECT party.id, party.name
      FROM parties AS party
      JOIN party_role_assignments AS assignment
        ON assignment.party_id = party.id
       AND assignment.role_code = 'supplier'
       AND assignment.is_active = 1
      WHERE party.id = ? AND party.is_active = 1
      LIMIT 1
    `).get(sourcePartyId);
    if (!selectedSupplier) {
      throw new Error('تأمین‌کننده انتخاب‌شده فعال نیست یا نقش تأمین‌کننده ندارد.');
    }
  }

  let sourceInvoiceNumber = getOptionalInventoryText(
    input.sourceInvoiceNumber,
    'شماره فاکتور',
    100
  );

  const reason = getOptionalInventoryText(
    input.reason,
    'علت ورود کالا',
    500
  );

  const notes = getOptionalInventoryText(
    input.notes,
    'یادداشت سند',
    2000
  );


  // سند متفرقه باید علت ورود داشته باشد
  if (
    input.documentType === 'other' &&
    !reason
  ) {
    throw new Error(
      'برای سند ورود متفرقه، علت ورود کالا را مشخص کن.'
    );
  }


  // تعیین نوع طرف حساب بر اساس نوع سند
  const sourcePartyType = {
    purchase: 'supplier',
    'sales-return': 'customer',
    opening: null,
    other: 'other',
  }[input.documentType];


  const createdAt = new Date().toISOString();


  const sourceSaleDocumentId = input.documentType === 'sales-return'
    ? getOptionalInventoryText(input.sourceSaleDocumentId, 'فاکتور فروش اصلی', 100)
    : null;
  const returnSettlementMethod = input.documentType === 'sales-return'
    ? String(input.returnSettlementMethod || '')
    : null;
  if (input.documentType === 'sales-return' && !['refund', 'customer_credit', 'both'].includes(returnSettlementMethod)) {
    throw new Error('روش تسویه برگشت فروش را انتخاب کنید.');
  }

  // شروع تراکنش؛ تمام ردیف‌ها با هم ذخیره یا همگی لغو می‌شوند
  database.exec('BEGIN IMMEDIATE');


  try {

    let sourceSaleDocument = null;
    if (input.documentType === 'sales-return') {
      sourceSaleDocument = database.prepare(`
        SELECT id, document_number, document_date, party_id, source_party_name,
          payment_amount_scaled, payment_base_amount_scaled, payment_currency_code,
          money_location_id, discount_type, discount_amount_scaled, discount_basis_points
        FROM inventory_documents
        WHERE id = ? AND document_type = 'sale' AND status = 'posted'
        LIMIT 1
      `).get(sourceSaleDocumentId);
      if (!sourceSaleDocument) throw new Error('فاکتور فروش انتخاب‌شده ثبت نهایی نشده یا وجود ندارد.');
      if (sourceSaleDocument.party_id && sourcePartyId !== sourceSaleDocument.party_id) {
        throw new Error('طرف‌حساب برگشت باید با طرف‌حساب فاکتور اصلی یکسان باشد.');
      }
      if (!sourceSaleDocument.party_id && sourcePartyId) {
        throw new Error('فاکتور اصلی طرف‌حساب مشخصی ندارد؛ اطلاعات مشتری برگشت معتبر نیست.');
      }
      sourcePartyName = sourceSaleDocument.source_party_name || null;
      sourceInvoiceNumber = sourceSaleDocument.document_number;
    }

    // دریافت ارز مبنای ارزش‌گذاری
    const baseCurrencySetting = database.prepare(`
      SELECT setting_value
      FROM app_settings
      WHERE setting_key = ?
    `).get('base_currency_code');


    if (!baseCurrencySetting?.setting_value) {
      throw new Error(
        'ارز مبنای ارزش‌گذاری در تنظیمات مشخص نشده است.'
      );
    }


    const baseCurrencyCode =
      baseCurrencySetting.setting_value.toUpperCase();


    // ارز مبنا باید فعال باشد
    const baseCurrency = database.prepare(`
      SELECT code
      FROM currencies
      WHERE code = ?
        AND is_active = 1
    `).get(baseCurrencyCode);


    if (!baseCurrency) {
      throw new Error(
        'ارز مبنای ارزش‌گذاری فعال نیست.'
      );
    }


    // آماده‌سازی پرس‌وجوی دریافت محصول و واحد انتخاب‌شده
    const findProductUnit = database.prepare(`
      SELECT

        p.id AS product_id,
        p.code AS product_code,
        p.name AS product_name,
        p.base_quantity_decimal_places,
        p.base_unit_id,

        base_unit.dimension_code AS base_unit_dimension_code,
        base_unit.reference_factor_num AS base_reference_factor_num,
        base_unit.reference_factor_den AS base_reference_factor_den,

        pu.id AS product_unit_id,
        pu.unit_id,
        pu.is_base_unit,
        pu.conversion_num,
        pu.conversion_den,
        pu.input_decimal_places,

        u.name AS unit_name,
        u.symbol AS unit_symbol,
        u.unit_kind,
        u.dimension_code,
        u.reference_factor_num,
        u.reference_factor_den

      FROM products AS p

      JOIN units AS base_unit
        ON base_unit.id = p.base_unit_id
        AND base_unit.is_active = 1

      JOIN product_units AS pu
        ON pu.product_id = p.id

      JOIN units AS u
        ON u.id = pu.unit_id

      WHERE p.id = ?
        AND pu.id = ?
        AND p.is_active = 1
        AND pu.is_active = 1
        AND u.is_active = 1

      LIMIT 1
    `);


    // آماده‌سازی پرس‌وجوی ارز فعال
    const findCurrency = database.prepare(`
      SELECT
        code
      FROM currencies
      WHERE code = ?
        AND is_active = 1
    `);


    // جلوگیری از تکرار دریافت نرخ ارز در یک سند
    const exchangeRateCache = new Map();


    // آماده‌سازی اطلاعات معتبر تمام ردیف‌ها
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


        // دریافت محصول و نسخه واحد از SQLite
        const productUnit = findProductUnit.get(
          item.productId,
          item.productUnitId
        );


        if (!productUnit) {
          throw new Error(
            `کالا یا واحد انتخاب‌شده در ردیف ${index + 1} معتبر یا فعال نیست.`
          );
        }


        // اعتبارسنجی تعداد رقم اعشار مجاز واحد
        const inputDecimalPlaces = Number(
          productUnit.input_decimal_places
        );

        const baseDecimalPlaces = Number(
          productUnit.base_quantity_decimal_places
        );


        // دریافت مقدار واردشده
        const quantityScaled = parseInventoryDecimal(
          item.quantity,
          `مقدار ردیف ${index + 1}`,
          inputDecimalPlaces
        );


        // دریافت قیمت واحد
        const unitPriceScaled = parseInventoryDecimal(
          item.unitPrice,
          `قیمت واحد ردیف ${index + 1}`,
          6,
          true
        );


        // نسبت تبدیل واحد انتخاب‌شده به واحد پایه
        // محاسبه مجدد نسبت تبدیل از اطلاعات معتبر پایگاه داده
        const conversion = resolveProductUnitConversion(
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
            `نسبت تبدیل واحد در ردیف ${index + 1} معتبر نیست.`
          );
        }


        // تبدیل مقدار به واحد پایه با محاسبات دقیق BigInt
        const baseQuantityNumerator =
          quantityScaled * BigInt(conversionNum);

        const conversionDenominator =
          BigInt(conversionDen);


        // جلوگیری از گرد کردن پنهانی مقدار موجودی
        if (
          baseQuantityNumerator % conversionDenominator !== 0n
        ) {
          throw new Error(
            `مقدار ردیف ${index + 1} با نسبت تبدیل این واحد، به‌صورت دقیق قابل ذخیره نیست.`
          );
        }


        const baseQuantityScaled =
          baseQuantityNumerator / conversionDenominator;


        // کنترل دقت مجاز واحد پایه محصول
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


        // ارز باید فعال باشد
        if (!findCurrency.get(currencyCode)) {
          throw new Error(
            `ارز ردیف ${index + 1} فعال یا معتبر نیست.`
          );
        }


        // دریافت نرخ تبدیل و ذخیره نسخه آن در سند
        if (!exchangeRateCache.has(currencyCode)) {

          exchangeRateCache.set(
            currencyCode,
            getInventoryExchangeRate(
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
            `نرخ ارز ردیف ${index + 1} معتبر نیست.`
          );
        }


        // یادداشت اختصاصی ردیف
        const itemNotes = getOptionalInventoryText(
          item.notes,
          `یادداشت ردیف ${index + 1}`,
          500
        );


        // فقط اطلاعات تأییدشده از پایگاه داده و محاسبات معتبر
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
          sourceSaleItemId: input.documentType === 'sales-return'
            ? getOptionalInventoryText(item.sourceSaleItemId, `ردیف فاکتور اصلی ردیف ${index + 1}`, 100)
            : null,

        };

      }
    );


    let returnTotalBaseScaled = 0n;
    let returnRefundAmountBaseScaled = 0n;
    let returnMoneyLocationId = null;
    if (input.documentType === 'sales-return') {
      if (!sourceSaleDocument) throw new Error('فاکتور فروش اصلی مشخص نشده است.');
      const findSourceLine = database.prepare(`
        SELECT id, product_id, quantity_scaled, base_quantity_scaled,
          unit_price_scaled, currency_code, exchange_rate_num, exchange_rate_den,
          conversion_num, conversion_den
        FROM inventory_document_items
        WHERE id = ? AND document_id = ?
        LIMIT 1
      `);
      const priorReturned = database.prepare(`
        SELECT COALESCE(SUM(link.returned_base_quantity_scaled), 0) AS quantity
        FROM sales_return_item_links AS link
        JOIN inventory_documents AS return_doc ON return_doc.id = link.return_document_id
        WHERE link.source_sale_item_id = ? AND return_doc.status = 'posted'
      `);
      const originalSaleLines = database.prepare(`
        SELECT quantity_scaled, unit_price_scaled, exchange_rate_num, exchange_rate_den
        FROM inventory_document_items
        WHERE document_id = ?
        ORDER BY line_number ASC
      `).all(sourceSaleDocument.id);
      const originalGrossBase = originalSaleLines.reduce((sum, line) => {
        const native = (BigInt(line.quantity_scaled) * BigInt(line.unit_price_scaled) + 500_000n) / 1_000_000n;
        return sum + (
          native * BigInt(line.exchange_rate_num) + BigInt(line.exchange_rate_den) / 2n
        ) / BigInt(line.exchange_rate_den);
      }, 0n);
      const originalFixedDiscount = BigInt(sourceSaleDocument.discount_amount_scaled || 0);
      const originalDiscountBps = BigInt(sourceSaleDocument.discount_basis_points || 0);
      if (sourceSaleDocument.discount_type === 'amount' && originalFixedDiscount > originalGrossBase) {
        throw new Error('تخفیف فاکتور اصلی از مبلغ ناخالص آن بیشتر است.');
      }
      const seenSourceLines = new Set();
      for (let index = 0; index < validatedItems.length; index += 1) {
        const item = validatedItems[index];
        if (!item.sourceSaleItemId || seenSourceLines.has(item.sourceSaleItemId)) {
          throw new Error(`ردیف ${index + 1} باید به یک ردیف یکتای فاکتور اصلی متصل باشد.`);
        }
        seenSourceLines.add(item.sourceSaleItemId);
        const sourceLine = findSourceLine.get(item.sourceSaleItemId, sourceSaleDocument.id);
        if (!sourceLine || sourceLine.product_id !== item.productId) {
          throw new Error(`کالای ردیف ${index + 1} با فاکتور فروش اصلی مطابقت ندارد.`);
        }
        const returnedBefore = BigInt(priorReturned.get(sourceLine.id)?.quantity || 0);
        const remainingBase = BigInt(sourceLine.base_quantity_scaled) - returnedBefore;
        const requestedBase = BigInt(item.baseQuantityScaled);
        if (requestedBase <= 0n || requestedBase > remainingBase) {
          throw new Error(`مقدار برگشتی ردیف ${index + 1} از مقدار باقی‌مانده فاکتور اصلی بیشتر است.`);
        }
        const conversionNum = BigInt(sourceLine.conversion_num);
        const conversionDen = BigInt(sourceLine.conversion_den);
        const baseUnitPrice = (
          BigInt(sourceLine.unit_price_scaled) * conversionDen + conversionNum / 2n
        ) / conversionNum;
        item.unitPriceScaled = Number(baseUnitPrice);
        item.currencyCode = sourceLine.currency_code;
        item.exchangeRateNum = sourceLine.exchange_rate_num;
        item.exchangeRateDen = sourceLine.exchange_rate_den;
        item.valuationCurrencyCode = baseCurrencyCode;
        const nativeAmount = (requestedBase * baseUnitPrice + 500_000n) / 1_000_000n;
        const grossBaseAmount = (
          nativeAmount * BigInt(sourceLine.exchange_rate_num)
          + BigInt(sourceLine.exchange_rate_den) / 2n
        ) / BigInt(sourceLine.exchange_rate_den);
        const discountShare = sourceSaleDocument.discount_type === 'amount'
          ? (originalGrossBase > 0n ? (grossBaseAmount * originalFixedDiscount) / originalGrossBase : 0n)
          : (grossBaseAmount * originalDiscountBps + 5_000n) / 10_000n;
        const netBaseAmount = grossBaseAmount > discountShare
          ? grossBaseAmount - discountShare
          : 0n;
        returnTotalBaseScaled += netBaseAmount;
      }
      if (returnTotalBaseScaled <= 0n || returnTotalBaseScaled > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('مبلغ برگشت از فروش معتبر نیست.');
      }
      const method = returnSettlementMethod;
      if (method === 'customer_credit') {
        returnRefundAmountBaseScaled = 0n;
      } else if (method === 'refund') {
        returnRefundAmountBaseScaled = returnTotalBaseScaled;
      } else {
        returnRefundAmountBaseScaled = parseInventoryDecimal(
          input.returnRefundAmount,
          'مبلغ استرداد وجه',
          6
        );
        if (returnRefundAmountBaseScaled <= 0n || returnRefundAmountBaseScaled >= returnTotalBaseScaled) {
          throw new Error('در روش ترکیبی، مبلغ استرداد باید بیشتر از صفر و کمتر از کل مبلغ برگشت باشد.');
        }
      }
      if (method !== 'customer_credit') {
        returnMoneyLocationId = getOptionalInventoryText(
          input.returnMoneyLocationId,
          'صندوق یا بانک استرداد',
          100
        );
        const refundLocation = database.prepare(`
          SELECT location.id, location.currency_code AS currencyCode
          FROM money_locations AS location
          JOIN chart_of_accounts AS account ON account.id = location.account_id
          WHERE location.id = ? AND location.is_active = 1
            AND location.location_type IN ('cash', 'bank')
            AND account.account_type = 'asset' AND account.is_postable = 1 AND account.is_active = 1
          LIMIT 1
        `).get(returnMoneyLocationId);
        if (!refundLocation || refundLocation.currencyCode !== baseCurrencyCode) {
          throw new Error('محل استرداد باید صندوق یا بانک فعال با ارز مبنای حساب‌یار باشد.');
        }
        const availableRefundBalance = database.prepare(`
          SELECT COALESCE(SUM(
            CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END
          ), 0) AS balanceScaled
          FROM journal_lines AS line
          JOIN journal_entries AS entry
            ON entry.id = line.journal_entry_id AND entry.status = 'posted'
          WHERE line.money_location_id = ? AND line.currency_code = ?
        `).get(returnMoneyLocationId, baseCurrencyCode);
        if (returnRefundAmountBaseScaled > BigInt(availableRefundBalance?.balanceScaled || 0)) {
          throw new Error('موجودی صندوق یا بانک برای استرداد این مبلغ کافی نیست.');
        }
        assertPermission(database, actor, 'finance.transactions.create');
      }
    }

    // اعتبارسنجی و ثبت هزینه‌های جانبی خرید؛ نرخ تبدیل هر هزینه در زمان ورود ثابت می‌ماند.
    const rawAdditionalCosts = input.additionalCosts ?? [];
    if (!Array.isArray(rawAdditionalCosts) || rawAdditionalCosts.length > 100) {
      throw new Error('فهرست هزینه‌های جانبی معتبر نیست؛ حداکثر ۱۰۰ ردیف مجاز است.');
    }

    const validatedAdditionalCosts = [];
    if (input.documentType === 'purchase') {
      for (let index = 0; index < rawAdditionalCosts.length; index += 1) {
        const cost = rawAdditionalCosts[index];
        if (!cost || typeof cost !== 'object' || Array.isArray(cost)) {
          throw new Error(`اطلاعات هزینه جانبی ردیف ${index + 1} معتبر نیست.`);
        }

        const description = getOptionalInventoryText(
          cost.description,
          `شرح هزینه جانبی ردیف ${index + 1}`,
          200
        );
        const rawAmount = String(cost.amount ?? '').trim();
        if (!description && !rawAmount) continue;
        if (!description || !rawAmount) {
          throw new Error(`شرح و مبلغ هزینه جانبی ردیف ${index + 1} را کامل کن.`);
        }

        const amountScaled = parseInventoryDecimal(
          cost.amount,
          `مبلغ هزینه جانبی ردیف ${index + 1}`,
          6
        );
        const currencyCode = String(
          cost.currencyCode || baseCurrencyCode
        ).trim().toUpperCase();

        if (!findCurrency.get(currencyCode)) {
          throw new Error(`ارز هزینه جانبی ردیف ${index + 1} فعال یا معتبر نیست.`);
        }

        const exchangeRate = getInventoryExchangeRate(
          database,
          currencyCode,
          baseCurrencyCode,
          documentDate
        );

        validatedAdditionalCosts.push({
          id: crypto.randomUUID(),
          lineNumber: validatedAdditionalCosts.length + 1,
          description,
          amountScaled: Number(amountScaled),
          currencyCode,
          exchangeRateNum: exchangeRate.rateNum,
          exchangeRateDen: exchangeRate.rateDen,
        });
      }
    } else if (rawAdditionalCosts.length > 0) {
      throw new Error('هزینه‌های جانبی فقط برای سند خرید قابل ثبت هستند.');
    }


    const additionalCostBaseTotal = validatedAdditionalCosts.reduce((sum, cost) => {
      const amount = BigInt(cost.amountScaled);
      const rateNum = BigInt(cost.exchangeRateNum);
      const rateDen = BigInt(cost.exchangeRateDen);
      return sum + ((amount * rateNum + rateDen / 2n) / rateDen);
    }, 0n);

    // اعتبارسنجی روش تسویه خرید؛ محل پرداخت از حساب‌های دارایی انتخاب می‌شود.
    let paymentAmountScaled = 0n;
    let paymentBaseAmountScaled = 0n;
    let paymentCurrencyCode = null;
    let paymentAccountId = null;
    let paymentExchangeRateNum = null;
    let paymentExchangeRateDen = null;
    let hasOutstandingBalance = false;
    let paymentMoneyLocationId = null;
    let validatedPaymentAllocations = [];

    if (input.documentType === 'purchase') {
      assertPermission(database, actor, 'finance.transactions.create');

      if (Array.isArray(input.paymentAllocations)) {
      const rawAllocations = input.paymentAllocations;
      if (!Array.isArray(rawAllocations) || rawAllocations.length === 0 || rawAllocations.length > 20) {
        throw new Error('حداقل یک و حداکثر ۲۰ ردیف برای منابع پرداخت لازم است.');
      }

      hasOutstandingBalance = input.hasOutstandingBalance === true;

      const goodsTotalsByCurrency = new Map();
      for (const item of validatedItems) {
        const currencyCode = item.currencyCode;
        const quantity = BigInt(item.quantityScaled);
        const nativeAmount = (quantity * BigInt(item.unitPriceScaled) + 500_000n) / 1_000_000n;
        const unitCostNumerator = BigInt(item.unitPriceScaled)
          * BigInt(item.exchangeRateNum)
          * BigInt(item.conversionDen);
        const unitCostDenominator = BigInt(item.exchangeRateDen)
          * BigInt(item.conversionNum);
        const goodsUnitCost = (unitCostNumerator + unitCostDenominator / 2n) / unitCostDenominator;
        const lineBaseCost = (
          BigInt(item.baseQuantityScaled) * goodsUnitCost + 500_000n
        ) / 1_000_000n;
        const current = goodsTotalsByCurrency.get(currencyCode) || { nativeAmount: 0n, baseAmount: 0n };
        current.nativeAmount += nativeAmount;
        current.baseAmount += lineBaseCost;
        goodsTotalsByCurrency.set(currencyCode, current);
      }

      const goodsBaseTotal = [...goodsTotalsByCurrency.values()]
        .reduce((sum, totals) => sum + totals.baseAmount, 0n);
      let remainingPaymentBase = goodsBaseTotal + additionalCostBaseTotal;
      if (goodsBaseTotal <= 0n || remainingPaymentBase <= 0n
        || remainingPaymentBase > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('جمع ارزش خرید و هزینه‌های جانبی برای محاسبه پرداخت معتبر نیست.');
      }

      const supplierPartyId = sourcePartyId || 'system-party-public-supplier';
      const advanceAccount = database.prepare(`
        SELECT account.id, account.code, account.name
        FROM account_mappings AS mapping
        JOIN chart_of_accounts AS account ON account.id = mapping.account_id
        WHERE mapping.mapping_key = 'supplier_advances'
          AND account.account_type = 'asset'
          AND account.is_postable = 1
          AND account.is_active = 1
        LIMIT 1
      `).get();

      const remainingGoods = new Map(
        [...goodsTotalsByCurrency.entries()].map(([code, totals]) => [code, {
          nativeAmount: totals.nativeAmount,
          baseAmount: totals.baseAmount,
        }])
      );
      const advanceBalances = new Map();
      const allocatedPayments = [];
      const moneyLocationUsage = new Map();

      // پیش‌پرداخت فقط با انتخاب صریح کاربر و برای همان تأمین‌کننده و همان ارز مصرف می‌شود.
      for (let index = 0; index < rawAllocations.length; index += 1) {
        const allocation = rawAllocations[index];
        if (allocation?.sourceType !== 'supplier_advance') continue;
        if (!sourcePartyId) {
          throw new Error('برای استفاده از پیش‌پرداخت، ابتدا تأمین‌کننده را انتخاب کنید.');
        }
        if (allocation.sourceId !== 'supplier-advance' || !advanceAccount) {
          throw new Error('حساب پیش‌پرداخت تأمین‌کننده فعال یا معتبر نیست.');
        }
        if (allocation.autoAmount === true) {
          throw new Error('مبلغ پیش‌پرداخت تأمین‌کننده باید به‌صورت دستی وارد شود.');
        }

        const currencyCode = String(allocation.currencyCode || '').trim().toUpperCase();
        if (!findCurrency.get(currencyCode)) throw new Error('ارز پیش‌پرداخت تأمین‌کننده فعال یا معتبر نیست.');
        const payable = remainingGoods.get(currencyCode);
        if (!payable || payable.nativeAmount <= 0n || payable.baseAmount <= 0n) {
          throw new Error(`برای تأمین‌کننده در ارز ${currencyCode} بدهی قابل تسویه‌ای وجود ندارد.`);
        }

        if (!advanceBalances.has(currencyCode)) {
          const balance = database.prepare(`
            SELECT
              COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS nativeScaled,
              COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END), 0) AS baseScaled
            FROM journal_lines AS line
            JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
            WHERE line.account_id = ?
              AND line.party_id = ?
              AND line.currency_code = ?
              AND entry.status = 'posted'
              AND date(entry.entry_date) <= date(?)
          `).get(advanceAccount.id, supplierPartyId, currencyCode, documentDate);
          advanceBalances.set(currencyCode, {
            nativeAmount: BigInt(balance?.nativeScaled || 0),
            baseAmount: BigInt(balance?.baseScaled || 0),
          });
        }

        const availableAdvance = advanceBalances.get(currencyCode);
        const amountScaled = parseInventoryDecimal(
          allocation.amount,
          'مبلغ پیش‌پرداخت تخصیصی',
          6,
          true
        );
        if (amountScaled <= 0n) {
          allocatedPayments.push({
            lineNumber: index + 1,
            sourceType: 'supplier_advance',
            sourceId: 'supplier-advance',
            accountId: advanceAccount.id,
            moneyLocationId: null,
            amountScaled: 0n,
            currencyCode,
            exchangeRateNum: 1n,
            exchangeRateDen: 1n,
            baseAmountScaled: 0n,
          });
          continue;
        }
        if (amountScaled > availableAdvance.nativeAmount) {
          throw new Error(`مانده پیش‌پرداخت تأمین‌کننده در ارز ${currencyCode} کافی نیست.`);
        }
        if (amountScaled > payable.nativeAmount) {
          throw new Error(`مبلغ پیش‌پرداخت در ارز ${currencyCode} از بدهی همان ارز بیشتر است.`);
        }

        const payableBase = amountScaled === payable.nativeAmount
          ? payable.baseAmount
          : (payable.baseAmount * amountScaled + payable.nativeAmount / 2n) / payable.nativeAmount;
        const advanceBase = amountScaled === availableAdvance.nativeAmount
          ? availableAdvance.baseAmount
          : (availableAdvance.baseAmount * amountScaled + availableAdvance.nativeAmount / 2n) / availableAdvance.nativeAmount;
        if (payableBase <= 0n || advanceBase <= 0n
          || payableBase > BigInt(Number.MAX_SAFE_INTEGER)
          || advanceBase > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error('ارزش پیش‌پرداخت تخصیص‌یافته معتبر نیست.');
        }

        allocatedPayments.push({
          lineNumber: index + 1,
          sourceType: 'supplier_advance',
          sourceId: 'supplier-advance',
          accountId: advanceAccount.id,
          moneyLocationId: null,
          amountScaled,
          currencyCode,
          exchangeRateNum: payableBase,
          exchangeRateDen: amountScaled,
          baseAmountScaled: payableBase,
          advanceBookValueScaled: advanceBase,
        });

        payable.nativeAmount -= amountScaled;
        payable.baseAmount -= payableBase;
        availableAdvance.nativeAmount -= amountScaled;
        availableAdvance.baseAmount -= advanceBase;
        remainingPaymentBase -= payableBase;
      }

      // پرداخت از صندوق و بانک؛ ارز هر منبع همان ارز ثبت‌شده برای آن محل پولی است.
      for (let index = 0; index < rawAllocations.length; index += 1) {
        const allocation = rawAllocations[index];
        if (allocation?.sourceType === 'supplier_advance') continue;
        if (allocation?.sourceType !== 'money_location') {
          throw new Error('نوع منبع پرداخت معتبر نیست.');
        }

        const sourceId = getOptionalInventoryText(allocation.sourceId, 'محل پولی پرداخت', 100);
        if (!sourceId) throw new Error('محل صندوق یا بانک را انتخاب کنید.');
        const source = database.prepare(`
          SELECT
            location.id,
            location.name,
            location.location_type AS locationType,
            location.currency_code AS currencyCode,
            account.id AS accountId,
            account.name AS accountName
          FROM money_locations AS location
          JOIN chart_of_accounts AS account ON account.id = location.account_id
          WHERE location.id = ?
            AND location.is_active = 1
            AND location.location_type IN ('cash', 'bank')
            AND account.account_type = 'asset'
            AND account.is_postable = 1
            AND account.is_active = 1
          LIMIT 1
        `).get(sourceId);
        if (!source) throw new Error('منبع پرداخت باید صندوق یا بانک فعال و قابل ثبت باشد.');

        const currencyCode = String(allocation.currencyCode || source.currencyCode || '').trim().toUpperCase();
        if (!findCurrency.get(currencyCode) || currencyCode !== source.currencyCode) {
          throw new Error(`ارز انتخاب‌شده با ارز ثبت‌شده برای محل «${source.name}» مطابقت ندارد.`);
        }

        const marketRate = getInventoryExchangeRate(
          database,
          currencyCode,
          baseCurrencyCode,
          documentDate
        );
        if (
          !Number.isSafeInteger(marketRate.rateNum)
          || !Number.isSafeInteger(marketRate.rateDen)
          || marketRate.rateNum <= 0
          || marketRate.rateDen <= 0
        ) {
          throw new Error(`نرخ ارز منبع پرداخت «${source.name}» معتبر نیست.`);
        }

        const isAutoAmount = allocation.autoAmount === true;
        if (isAutoAmount && (hasOutstandingBalance || index !== rawAllocations.length - 1)) {
          throw new Error('مبلغ خودکار فقط برای آخرین ردیف پرداخت و در حالت بدون مانده مجاز است.');
        }

        let amountScaled;
        let baseAmountScaled;
        let rateNum;
        let rateDen;
        if (isAutoAmount) {
          if (remainingPaymentBase > BigInt(Number.MAX_SAFE_INTEGER)) {
            throw new Error('مانده پرداخت از محدوده مجاز حسابداری بیشتر است.');
          }
          amountScaled = remainingPaymentBase > 0n
            ? (remainingPaymentBase * BigInt(marketRate.rateDen) + BigInt(marketRate.rateNum) / 2n) / BigInt(marketRate.rateNum)
            : 0n;
          baseAmountScaled = remainingPaymentBase;
          rateNum = amountScaled > 0n ? baseAmountScaled : BigInt(marketRate.rateNum);
          rateDen = amountScaled > 0n ? amountScaled : BigInt(marketRate.rateDen);
        } else {
          amountScaled = parseInventoryDecimal(
            allocation.amount,
            'مبلغ پرداخت از صندوق یا بانک',
            6,
            true
          );
          baseAmountScaled = amountScaled > 0n
            ? (amountScaled * BigInt(marketRate.rateNum) + BigInt(marketRate.rateDen) / 2n) / BigInt(marketRate.rateDen)
            : 0n;
          rateNum = amountScaled > 0n ? baseAmountScaled : BigInt(marketRate.rateNum);
          rateDen = amountScaled > 0n ? amountScaled : BigInt(marketRate.rateDen);
        }

        if (
          amountScaled > BigInt(Number.MAX_SAFE_INTEGER)
          || baseAmountScaled > BigInt(Number.MAX_SAFE_INTEGER)
          || baseAmountScaled > remainingPaymentBase
        ) {
          throw new Error('مبلغ پرداخت از این منبع از مانده بدهی خرید بیشتر است.');
        }

        const usageKey = `${source.id}:${currencyCode}`;
        const previousUsed = moneyLocationUsage.get(usageKey) || 0n;
        const balanceRow = database.prepare(`
          SELECT COALESCE(SUM(
            CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END
          ), 0) AS balanceScaled
          FROM journal_lines AS line
          JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
          WHERE line.money_location_id = ?
            AND line.currency_code = ?
            AND entry.status = 'posted'
        `).get(source.id, currencyCode);
        const available = BigInt(balanceRow?.balanceScaled || 0) - previousUsed;
        if (amountScaled > available) {
          throw new Error(`موجودی محل «${source.name}» در ارز ${currencyCode} کافی نیست.`);
        }
        moneyLocationUsage.set(usageKey, previousUsed + amountScaled);

        allocatedPayments.push({
          lineNumber: index + 1,
          sourceType: 'money_location',
          sourceId: source.id,
          accountId: source.accountId,
          moneyLocationId: source.id,
          amountScaled,
          currencyCode,
          exchangeRateNum: rateNum,
          exchangeRateDen: rateDen,
          baseAmountScaled,
        });
        remainingPaymentBase -= baseAmountScaled;
      }

      if (remainingPaymentBase < 0n) {
        throw new Error('جمع منابع پرداخت از مانده قابل تسویه خرید بیشتر است.');
      }
      if (!hasOutstandingBalance && remainingPaymentBase !== 0n) {
        throw new Error('برای تسویه کامل، آخرین ردیف را از یک صندوق یا بانک انتخاب کنید تا مانده به‌صورت خودکار پرداخت شود.');
      }

      if (allocatedPayments.length !== rawAllocations.length) {
        throw new Error('همه ردیف‌های منابع پرداخت باید معتبر باشند.');
      }

      validatedPaymentAllocations = allocatedPayments.sort((a, b) => a.lineNumber - b.lineNumber);
      const totalPaidBase = validatedPaymentAllocations.reduce(
        (sum, payment) => sum + payment.baseAmountScaled,
        0n
      );
      if (totalPaidBase > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('جمع پرداخت‌ها از محدوده مجاز حسابداری بیشتر است.');
      }

      const firstPayment = validatedPaymentAllocations[0];
      paymentAmountScaled = firstPayment.amountScaled;
      paymentCurrencyCode = firstPayment.currencyCode;
      paymentAccountId = firstPayment.accountId;
      paymentMoneyLocationId = firstPayment.moneyLocationId;
      paymentExchangeRateNum = Number(firstPayment.exchangeRateNum);
      paymentExchangeRateDen = Number(firstPayment.exchangeRateDen);
      paymentBaseAmountScaled = totalPaidBase;

      } else {
    if (input.documentType === 'purchase') {
      assertPermission(database, actor, 'finance.transactions.create');

      hasOutstandingBalance = input.hasOutstandingBalance === true;
      paymentCurrencyCode = String(
        input.paymentCurrencyCode || baseCurrencyCode
      ).trim().toUpperCase();

      if (!findCurrency.get(paymentCurrencyCode)) {
        throw new Error('ارز پرداخت فعال یا معتبر نیست.');
      }

      paymentAccountId = getOptionalInventoryText(
        input.paymentAccountId,
        'حساب دارایی محل پرداخت',
        100
      );

      if (!paymentAccountId) {
        throw new Error('در هر حالت، حساب دارایی محل پرداخت را انتخاب کن.');
      }

      const paymentAccount = database.prepare(`
        SELECT id, code, name
        FROM chart_of_accounts
        WHERE id = ?
          AND account_type = 'asset'
          AND is_postable = 1
          AND is_active = 1
          AND id <> (
            SELECT account_id FROM account_mappings
            WHERE mapping_key = 'inventory' LIMIT 1
          )
        LIMIT 1
      `).get(paymentAccountId);

      if (!paymentAccount) {
        throw new Error('حساب پرداخت باید یک حساب دارایی فعال و قابل ثبت باشد.');
      }

      const marketRate = getInventoryExchangeRate(
        database,
        paymentCurrencyCode,
        baseCurrencyCode,
        documentDate
      );

      if (
        !Number.isSafeInteger(marketRate.rateNum) ||
        !Number.isSafeInteger(marketRate.rateDen) ||
        marketRate.rateNum <= 0 ||
        marketRate.rateDen <= 0
      ) {
        throw new Error('نرخ ارز پرداخت برای تاریخ سند معتبر نیست.');
      }

      // محاسبه ارزش خرید و مانده پس از تخصیص پیش‌پرداخت‌های قبلی، به تفکیک ارز فاکتور.
      const goodsTotalsByCurrency = new Map();
      for (const item of validatedItems) {
        const currencyCode = item.currencyCode;
        const quantity = BigInt(item.quantityScaled);
        const nativeAmount = (quantity * BigInt(item.unitPriceScaled) + 500_000n) / 1_000_000n;
        const unitCostNumerator =
          BigInt(item.unitPriceScaled)
          * BigInt(item.exchangeRateNum)
          * BigInt(item.conversionDen);
        const unitCostDenominator =
          BigInt(item.exchangeRateDen)
          * BigInt(item.conversionNum);
        const goodsUnitCost = (
          unitCostNumerator + unitCostDenominator / 2n
        ) / unitCostDenominator;
        const lineBaseCost = (
          BigInt(item.baseQuantityScaled) * goodsUnitCost
          + 500_000n
        ) / 1_000_000n;

        const current = goodsTotalsByCurrency.get(currencyCode) || {
          nativeAmount: 0n,
          baseAmount: 0n,
        };
        current.nativeAmount += nativeAmount;
        current.baseAmount += lineBaseCost;
        goodsTotalsByCurrency.set(currencyCode, current);
      }

      const goodsBaseTotal = [...goodsTotalsByCurrency.values()]
        .reduce((sum, totals) => sum + totals.baseAmount, 0n);

      if (goodsBaseTotal <= 0n || goodsBaseTotal > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('جمع ارزش خرید برای محاسبه پرداخت معتبر نیست.');
      }

      const supplierPartyId = sourcePartyId || 'system-party-public-supplier';
      const advanceAccount = database.prepare(`
        SELECT account_id AS accountId
        FROM account_mappings
        WHERE mapping_key = 'supplier_advances'
        LIMIT 1
      `).get();

      let remainingGoodsPayableBase = 0n;
      for (const [currencyCode, totals] of goodsTotalsByCurrency) {
        let allocatedAdvanceBase = 0n;

        if (advanceAccount && totals.nativeAmount > 0n) {
          const advance = database.prepare(`
            SELECT
              COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS nativeScaled,
              COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END), 0) AS baseScaled
            FROM journal_lines AS line
            JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
            WHERE line.account_id = ?
              AND line.party_id = ?
              AND line.currency_code = ?
              AND entry.status = 'posted'
              AND date(entry.entry_date) <= date(?)
          `).get(advanceAccount.accountId, supplierPartyId, currencyCode, documentDate);

          const advanceNative = BigInt(advance?.nativeScaled || 0);
          const advanceBase = BigInt(advance?.baseScaled || 0);
          const allocatedNative = advanceNative < totals.nativeAmount
            ? (advanceNative > 0n ? advanceNative : 0n)
            : totals.nativeAmount;

          if (allocatedNative > 0n && advanceNative > 0n) {
            allocatedAdvanceBase = allocatedNative === totals.nativeAmount
              ? totals.baseAmount
              : (
                  totals.baseAmount * allocatedNative
                  + totals.nativeAmount / 2n
                ) / totals.nativeAmount;
            if (allocatedAdvanceBase > advanceBase && advanceBase > 0n) {
              allocatedAdvanceBase = advanceBase;
            }
          }
        }

        remainingGoodsPayableBase += totals.baseAmount - allocatedAdvanceBase;
      }
      const remainingTotalPayableBase =
        remainingGoodsPayableBase + additionalCostBaseTotal;

      if (hasOutstandingBalance) {
        paymentAmountScaled = parseInventoryDecimal(
          input.paymentAmount,
          'مبلغ پرداخت‌شده',
          6,
          true
        );
        paymentBaseAmountScaled = paymentAmountScaled > 0n
          ? (
              paymentAmountScaled * BigInt(marketRate.rateNum)
              + BigInt(marketRate.rateDen) / 2n
            ) / BigInt(marketRate.rateDen)
          : 0n;

        if (paymentBaseAmountScaled > remainingTotalPayableBase) {
          throw new Error('مبلغ پرداخت‌شده از مانده کل خرید پس از کسر پیش‌پرداخت قبلی و هزینه‌های جانبی بیشتر است.');
        }
      } else {
        // بدون مانده: مانده کالا و هزینه‌های جانبی سرمایه‌ای خودکار پرداخت می‌شود.
        paymentAmountScaled = remainingTotalPayableBase > 0n
          ? (
              remainingTotalPayableBase * BigInt(marketRate.rateDen)
              + BigInt(marketRate.rateNum) / 2n
            ) / BigInt(marketRate.rateNum)
          : 0n;
        paymentBaseAmountScaled = remainingTotalPayableBase;
      }

      if (
        paymentAmountScaled > BigInt(Number.MAX_SAFE_INTEGER) ||
        paymentBaseAmountScaled > BigInt(Number.MAX_SAFE_INTEGER) ||
        (paymentAmountScaled > 0n && paymentBaseAmountScaled <= 0n)
      ) {
        throw new Error('مبلغ پرداخت از محدوده مجاز حسابداری بیشتر است.');
      }

      // نرخ مؤثر با مبلغ گرد‌شده دقیقاً به معادل ثبت‌شده در ارز مبنا می‌رسد.
      if (paymentAmountScaled > 0n && paymentBaseAmountScaled > 0n) {
        paymentExchangeRateNum = Number(paymentBaseAmountScaled);
        paymentExchangeRateDen = Number(paymentAmountScaled);
      }

      // کنترل مانده حساب دارایی در همان ارزی که قرار است از آن پرداخت شود.
      if (paymentAmountScaled > 0n) {
        const accountBalance = database.prepare(`
          SELECT COALESCE(SUM(
            CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END
          ), 0) AS balanceScaled
          FROM journal_lines AS line
          JOIN journal_entries AS entry
            ON entry.id = line.journal_entry_id AND entry.status = 'posted'
          WHERE line.account_id = ? AND line.currency_code = ?
        `).get(paymentAccountId, paymentCurrencyCode);

        const availableBalance = BigInt(accountBalance?.balanceScaled || 0);
        if (paymentAmountScaled > availableBalance) {
          throw new Error(
            `موجودی حساب «${paymentAccount.name}» در ارز ${paymentCurrencyCode} کافی نیست.`
          );
        }
      }
    }
      }
    }

    // تولید شناسه و شماره یکتای سند
    const documentId = crypto.randomUUID();

    const documentNumber = getNextInventoryDocumentNumber(
      database,
      documentDate
    );


    // ثبت اطلاعات عمومی سند در وضعیت پیش‌نویس
    database.prepare(`
      INSERT INTO inventory_documents (

        id,
        document_number,
        document_type,
        document_date,
        status,

        source_party_type,
        source_party_name,
        source_invoice_number,
        reason,
        notes,
        party_id,
        payment_amount_scaled,
        payment_currency_code,
        money_location_id,
        payment_account_id,
        payment_exchange_rate_num,
        payment_exchange_rate_den,
        payment_base_amount_scaled,
        has_outstanding_balance,

        created_at,
        created_by_user_id

      )

      VALUES (
        ?, ?, ?, ?, 'draft',
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?
      )
    `).run(

      documentId,
      documentNumber,
      entryType.databaseType,
      documentDate,

      sourcePartyType,
      input.documentType === 'opening'
        ? null
        : sourcePartyName,

      sourceInvoiceNumber,
      reason,
      notes,
      sourcePartyId,
      Number(paymentAmountScaled),
      paymentCurrencyCode,
      paymentMoneyLocationId,
      paymentAccountId,
      paymentExchangeRateNum,
      paymentExchangeRateDen,
      Number(paymentBaseAmountScaled),
      hasOutstandingBalance ? 1 : 0,

      createdAt,
      actor.id

    );


    if (validatedPaymentAllocations.length > 0) {
      const insertPayment = database.prepare(`
        INSERT INTO inventory_document_payments (
          id, document_id, line_number, source_type, account_id,
          money_location_id, amount_scaled, currency_code,
          exchange_rate_num, exchange_rate_den, base_amount_scaled,
          created_at, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const payment of validatedPaymentAllocations) {
        insertPayment.run(
          crypto.randomUUID(),
          documentId,
          payment.lineNumber,
          payment.sourceType,
          payment.accountId,
          payment.moneyLocationId,
          Number(payment.amountScaled),
          payment.currencyCode,
          Number(payment.exchangeRateNum),
          Number(payment.exchangeRateDen),
          Number(payment.baseAmountScaled),
          createdAt,
          actor.id
        );
      }
    }

    // آماده‌سازی دستور ثبت ردیف‌های سند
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


    if (input.documentType === 'sales-return') {
      database.prepare(`
        INSERT INTO sales_return_details (
          return_document_id, source_sale_document_id, settlement_method,
          return_total_base_scaled, refund_amount_base_scaled,
          money_location_id, created_at, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        documentId,
        sourceSaleDocumentId,
        returnSettlementMethod,
        Number(returnTotalBaseScaled),
        Number(returnRefundAmountBaseScaled),
        returnMoneyLocationId,
        createdAt,
        actor.id
      );
      const insertReturnLink = database.prepare(`
        INSERT INTO sales_return_item_links (
          return_item_id, return_document_id, source_sale_document_id,
          source_sale_item_id, product_id, returned_base_quantity_scaled
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const item of validatedItems) {
        insertReturnLink.run(
          item.id,
          documentId,
          sourceSaleDocumentId,
          item.sourceSaleItemId,
          item.productId,
          item.baseQuantityScaled
        );
      }
    }

    // ثبت هزینه‌های جانبی در جدول مستقل؛ فقط پیش‌نویس قابل ویرایش است.
    const insertAdditionalCost = database.prepare(`
      INSERT INTO inventory_document_charges (
        id, document_id, line_number, description, amount_scaled,
        currency_code, exchange_rate_num, exchange_rate_den,
        created_at, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const cost of validatedAdditionalCosts) {
      insertAdditionalCost.run(
        cost.id,
        documentId,
        cost.lineNumber,
        cost.description,
        cost.amountScaled,
        cost.currencyCode,
        cost.exchangeRateNum,
        cost.exchangeRateDen,
        createdAt,
        actor.id
      );
    }

    // ثبت فعالیت کاربر در تاریخچه سیستم
    writeInventoryAudit(
      database,
      actor,
      'inventory.document.draft_created',
      documentId,
      {
        documentNumber,
        documentType: entryType.databaseType,
        documentDate,
        itemCount: validatedItems.length,
      },
      createdAt
    );


    // نهایی شدن تراکنش
    database.exec('COMMIT');


    // نتیجه قابل استفاده در رابط کاربری
    return {

      id: documentId,
      documentNumber,

      documentType: entryType.databaseType,
      documentDate,

      status: 'draft',

      itemCount: validatedItems.length,

      createdAt,

    };

  } catch (error) {

    // در صورت بروز هر خطا، تمام تغییرات این عملیات لغو می‌شوند
    try {
      database.exec('ROLLBACK');
    } catch {
      // در صورت پایان قبلی تراکنش، خطای ثانویه نادیده گرفته می‌شود
    }

    throw error;

  }

}

// ثبت نهایی سند ورود کالا و ایجاد گردش و لایه بهای FIFO
function postInventoryDocument(
  database,
  actor,
  documentId
) {

  // اعتبارسنجی شناسه سند
  if (
    typeof documentId !== 'string' ||
    !documentId.trim() ||
    documentId.trim().length > 100
  ) {
    throw new Error('شناسه سند معتبر نیست.');
  }

  const normalizedDocumentId = documentId.trim();

  const postedAt = new Date().toISOString();

  // تمام عملیات ثبت نهایی باید یکپارچه انجام شوند.
  // در صورت شکست هر بخش، تمام تغییرات بازگردانده می‌شوند.
  database.exec('BEGIN IMMEDIATE');

  try {

    // دریافت سند از پایگاه داده
    const document = database.prepare(`
      SELECT
        id,
        document_number,
        document_type,
        document_date,
        status,
        party_id,
        source_party_name,
        payment_amount_scaled,
        payment_currency_code,
        money_location_id,
        payment_account_id,
        payment_exchange_rate_num,
        payment_exchange_rate_den,
        payment_base_amount_scaled,
        has_outstanding_balance
      FROM inventory_documents
      WHERE id = ?
      LIMIT 1
    `).get(normalizedDocumentId);


    if (!document) {
      throw new Error('سند موردنظر پیدا نشد.');
    }

    if (document.document_type === 'purchase') {
      assertPermission(database, actor, 'finance.transactions.create');
    }


    // شناسایی نوع سند و مجوز موردنیاز آن
    const entryType = Object.values(
      INVENTORY_ENTRY_TYPES
    ).find(
      (type) => type.databaseType === document.document_type
    );


    // در این مرحله فقط اسناد ورودی پشتیبانی می‌شوند.
    if (!entryType) {
      throw new Error(
        'ثبت نهایی این نوع سند در این مرحله پشتیبانی نمی‌شود.'
      );
    }


    // بررسی مجوز ثبت نهایی
    assertPermission(
      database,
      actor,
      entryType.permission
    );


    // فقط پیش‌نویس قابل ثبت نهایی است.
    if (document.status !== 'draft') {
      throw new Error(
        'این سند پیش‌نویس نیست یا قبلاً ثبت نهایی شده است.'
      );
    }


    // اعتبارسنجی دوباره تاریخ سند
    const documentDate = validateInventoryDate(
      document.document_date
    );


    // دریافت تمام اقلام سند
    const items = database.prepare(`
      SELECT
        id,
        line_number,
        product_id,
        product_name_snapshot,

        quantity_scaled,
        base_quantity_scaled,

        unit_price_scaled,
        currency_code,

        conversion_num,
        conversion_den,

        exchange_rate_num,
        exchange_rate_den,

        valuation_currency_code

      FROM inventory_document_items

      WHERE document_id = ?

      ORDER BY line_number ASC
    `).all(normalizedDocumentId);


    if (!items.length) {
      throw new Error(
        'سند بدون کالا قابل ثبت نهایی نیست.'
      );
    }

    // کنترل مجدد مقدار قابل برگشت در لحظه ثبت نهایی؛ پیش‌نویس‌های هم‌زمان نمی‌توانند
    // باعث برگشت بیش از مقدار فاکتور اصلی شوند.
    if (document.document_type === 'sales_return') {
      const returnDetail = database.prepare(`
        SELECT source_sale_document_id
        FROM sales_return_details
        WHERE return_document_id = ?
        LIMIT 1
      `).get(normalizedDocumentId);
      if (!returnDetail) throw new Error('اطلاعات اتصال برگشت به فاکتور اصلی موجود نیست.');
      const sourceSale = database.prepare(`
        SELECT id FROM inventory_documents
        WHERE id = ? AND document_type = 'sale' AND status = 'posted'
        LIMIT 1
      `).get(returnDetail.source_sale_document_id);
      if (!sourceSale) throw new Error('فاکتور فروش اصلی دیگر در وضعیت ثبت نهایی نیست.');
      for (const item of items) {
        const link = database.prepare(`
          SELECT source_sale_item_id, returned_base_quantity_scaled
          FROM sales_return_item_links
          WHERE return_item_id = ? AND return_document_id = ?
          LIMIT 1
        `).get(item.id, normalizedDocumentId);
        if (!link) throw new Error('اتصال ردیف برگشت به ردیف فاکتور اصلی ناقص است.');
        const sourceLine = database.prepare(`
          SELECT base_quantity_scaled, product_id
          FROM inventory_document_items
          WHERE id = ? AND document_id = ?
          LIMIT 1
        `).get(link.source_sale_item_id, returnDetail.source_sale_document_id);
        if (!sourceLine || sourceLine.product_id !== item.product_id) {
          throw new Error('ردیف برگشت با ردیف فاکتور اصلی مطابقت ندارد.');
        }
        const alreadyReturned = database.prepare(`
          SELECT COALESCE(SUM(link.returned_base_quantity_scaled), 0) AS quantity
          FROM sales_return_item_links AS link
          JOIN inventory_documents AS return_doc ON return_doc.id = link.return_document_id
          WHERE link.source_sale_item_id = ?
            AND return_doc.status = 'posted'
            AND return_doc.id <> ?
        `).get(link.source_sale_item_id, normalizedDocumentId);
        if (
          BigInt(alreadyReturned?.quantity || 0)
          + BigInt(link.returned_base_quantity_scaled)
          > BigInt(sourceLine.base_quantity_scaled)
        ) {
          throw new Error('مقدار برگشتی از مقدار باقی‌مانده فاکتور اصلی بیشتر شده است؛ پیش‌نویس را اصلاح کنید.');
        }
      }
    }


    // زمان گردش بر اساس تاریخ سند تعیین می‌شود.
    // ساعت نیمه‌شب UTC صرفاً برای استانداردسازی مقدار تاریخ است.
    const movementAt =
      `${documentDate}T00:00:00.000Z`;


    // آماده‌سازی بررسی گردش‌های خروجی بعدی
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
        date(movement.movement_at) ASC

      LIMIT 1
    `);


    // اعتبارسنجی اقلام و محاسبه بهای هر واحد پایه
    const validatedItems = items.map((item, index) => {

      // مقادیر عددی باید در محدوده امن JavaScript باشند.
      if (
        !Number.isSafeInteger(item.base_quantity_scaled) ||
        item.base_quantity_scaled <= 0
      ) {
        throw new Error(
          `مقدار پایه کالای ردیف ${index + 1} معتبر نیست.`
        );
      }


      if (
        !Number.isSafeInteger(item.unit_price_scaled) ||
        item.unit_price_scaled <= 0
      ) {
        throw new Error(
          `قیمت ثبت‌شده کالای ردیف ${index + 1} معتبر نیست.`
        );
      }


      const conversionNum = item.conversion_num;
      const conversionDen = item.conversion_den;

      const exchangeRateNum = item.exchange_rate_num;
      const exchangeRateDen = item.exchange_rate_den;


      if (
        !Number.isSafeInteger(conversionNum) ||
        !Number.isSafeInteger(conversionDen) ||
        conversionNum <= 0 ||
        conversionDen <= 0
      ) {
        throw new Error(
          `نسبت تبدیل واحد کالای ردیف ${index + 1} معتبر نیست.`
        );
      }


      if (
        !Number.isSafeInteger(exchangeRateNum) ||
        !Number.isSafeInteger(exchangeRateDen) ||
        exchangeRateNum <= 0 ||
        exchangeRateDen <= 0
      ) {
        throw new Error(
          `نرخ تبدیل ارز کالای ردیف ${index + 1} معتبر نیست.`
        );
      }


      if (
        typeof item.valuation_currency_code !== 'string' ||
        !item.valuation_currency_code.trim()
      ) {
        throw new Error(
          `ارز ارزش‌گذاری کالای ردیف ${index + 1} مشخص نیست.`
        );
      }


      // کنترل تاریخ‌گذاری FIFO:
      // ورود جدید با تاریخ قدیمی‌تر نباید بهای تمام‌شده
      // خروجی‌هایی را که قبلاً ثبت شده‌اند تغییر دهد.
      const laterOutbound = findLaterOutboundMovement.get(
        item.product_id,
        documentDate
      );


      if (laterOutbound) {
        throw new Error(
          `برای کالای «${item.product_name_snapshot}»، سند خروجی ` +
          `${laterOutbound.document_number} در تاریخ ` +
          `${laterOutbound.document_date} قبلاً ثبت شده است. ` +
          'ثبت سند ورودی با تاریخ قدیمی‌تر می‌تواند ترتیب FIFO را تغییر دهد.'
        );
      }


      /*
        محاسبه بهای هر واحد پایه:

        قیمت واحد در ارز سند
        × نرخ تبدیل ارز
        ÷ تعداد واحد پایه در واحد انتخاب‌شده

        تمام محاسبات با BigInt انجام می‌شوند
        تا خطای اعشاری JavaScript وارد ارزش موجودی نشود.
      */

      let unitCostScaled;
      if (document.document_type === 'sales_return') {
        const sourceLink = database.prepare(`
          SELECT source_sale_item_id
          FROM sales_return_item_links
          WHERE return_item_id = ? AND return_document_id = ?
          LIMIT 1
        `).get(item.id, normalizedDocumentId);
        if (!sourceLink) throw new Error('اتصال ردیف برگشت به فاکتور فروش اصلی پیدا نشد.');
        const originalCost = database.prepare(`
          SELECT
            COALESCE(SUM(allocation.allocated_quantity_base_scaled), 0) AS quantityScaled,
            COALESCE(SUM(allocation.allocated_cost_scaled), 0) AS costScaled
          FROM inventory_movements AS movement
          JOIN inventory_fifo_allocations AS allocation
            ON allocation.outbound_movement_id = movement.id
          WHERE movement.document_item_id = ?
            AND movement.movement_direction = 'out'
        `).get(sourceLink.source_sale_item_id);
        if (Number(originalCost.quantityScaled) <= 0) {
          throw new Error('بهای FIFO فاکتور اصلی برای این کالا در دسترس نیست؛ برگشت قابل ثبت نیست.');
        }
        unitCostScaled = (
          BigInt(originalCost.costScaled) * 1_000_000n
          + BigInt(originalCost.quantityScaled) / 2n
        ) / BigInt(originalCost.quantityScaled);
      } else {
        const numerator =
          BigInt(item.unit_price_scaled) *
          BigInt(exchangeRateNum) *
          BigInt(conversionDen);
        const denominator =
          BigInt(exchangeRateDen) *
          BigInt(conversionNum);
        if (denominator <= 0n) {
          throw new Error(
            `مخرج محاسبه بهای کالای ردیف ${index + 1} معتبر نیست.`
          );
        }
        // گرد کردن نیم به بالا در کوچک‌ترین واحد ذخیره‌سازی
        unitCostScaled = (numerator + denominator / 2n) / denominator;
      }


      if (
        unitCostScaled < 0n ||
        unitCostScaled > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error(
          `بهای تمام‌شده کالای ردیف ${index + 1} خارج از محدوده مجاز است.`
        );
      }


      const goodsBaseCostScaled = (
        BigInt(item.base_quantity_scaled) * unitCostScaled + 500_000n
      ) / 1_000_000n;

      if (goodsBaseCostScaled > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error(`ارزش خرید ردیف ${index + 1} خارج از محدوده مجاز است.`);
      }

      return {
        ...item,
        goodsUnitCostScaled: Number(unitCostScaled),
        goodsBaseCostScaled: Number(goodsBaseCostScaled),
        unitCostScaled: Number(unitCostScaled),
      };

    });


    // هزینه‌های جانبی به نسبت ارزش خرید بین اقلام سرشکن و به بهای FIFO افزوده می‌شوند.
    const chargeRows = database.prepare(`
      SELECT
        description,
        amount_scaled AS amountScaled,
        currency_code AS currencyCode,
        exchange_rate_num AS exchangeRateNum,
        exchange_rate_den AS exchangeRateDen
      FROM inventory_document_charges
      WHERE document_id = ?
      ORDER BY line_number ASC
    `).all(normalizedDocumentId);

    const totalAdditionalCostBase = chargeRows.reduce((sum, charge) => {
      const amount = BigInt(charge.amountScaled);
      const rateNum = BigInt(charge.exchangeRateNum);
      const rateDen = BigInt(charge.exchangeRateDen);
      return sum + ((amount * rateNum + rateDen / 2n) / rateDen);
    }, 0n);

    if (totalAdditionalCostBase > 0n) {
      const totalGoodsBase = validatedItems.reduce(
        (sum, item) => sum + BigInt(item.goodsBaseCostScaled),
        0n
      );

      if (totalGoodsBase <= 0n) {
        throw new Error('برای سرشکن‌کردن هزینه‌های جانبی، ارزش خرید کالاها معتبر نیست.');
      }

      let allocatedAdditionalCost = 0n;
      for (let index = 0; index < validatedItems.length; index += 1) {
        const item = validatedItems[index];
        const goodsBase = BigInt(item.goodsBaseCostScaled);
        const allocatedCost = index === validatedItems.length - 1
          ? totalAdditionalCostBase - allocatedAdditionalCost
          : (totalAdditionalCostBase * goodsBase + totalGoodsBase / 2n) / totalGoodsBase;
        allocatedAdditionalCost += allocatedCost;

        const targetLineValue = goodsBase + allocatedCost;
        const quantity = BigInt(item.base_quantity_scaled);
        const adjustedUnitCost = (
          targetLineValue * 1_000_000n + quantity / 2n
        ) / quantity;
        const actualLineValue = (
          quantity * adjustedUnitCost + 500_000n
        ) / 1_000_000n;

        if (
          adjustedUnitCost > BigInt(Number.MAX_SAFE_INTEGER) ||
          actualLineValue > BigInt(Number.MAX_SAFE_INTEGER) ||
          actualLineValue < goodsBase
        ) {
          throw new Error(`سرشکن‌کردن هزینه جانبی ردیف ${index + 1} از محدوده مجاز خارج شد.`);
        }

        validatedItems[index] = {
          ...item,
          unitCostScaled: Number(adjustedUnitCost),
          allocatedAdditionalCostBaseScaled: Number(actualLineValue - goodsBase),
        };
      }
    } else {
      for (let index = 0; index < validatedItems.length; index += 1) {
        validatedItems[index] = {
          ...validatedItems[index],
          allocatedAdditionalCostBaseScaled: 0,
        };
      }
    }


    // انتقال وضعیت سند به ثبت‌شده
    // این تغییر قبل از ثبت گردش‌ها ضروری است؛
    // زیرا Trigger پایگاه داده فقط گردش سند ثبت‌شده را می‌پذیرد.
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
        'تغییر وضعیت سند به ثبت‌شده انجام نشد.'
      );
    }


    // دستور ایجاد گردش ورودی انبار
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

      VALUES (?, ?, ?, ?, 'in', ?, ?, ?, ?)
    `);


    // دستور ایجاد لایه بهای تمام‌شده FIFO
    const insertCostLayer = database.prepare(`
      INSERT INTO inventory_cost_layers (
        id,
        source_movement_id,
        product_id,
        received_at,
        original_quantity_base_scaled,
        unit_cost_scaled,
        valuation_currency_code,
        created_at,
        created_by_user_id
      )

      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);


    // ثبت گردش و لایه FIFO برای تمام اقلام
    for (const item of validatedItems) {

      const movementId = crypto.randomUUID();

      const costLayerId = crypto.randomUUID();


      // ایجاد گردش ورود کالا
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


      // ایجاد لایه بهای تمام‌شده
      insertCostLayer.run(
        costLayerId,
        movementId,
        item.product_id,
        movementAt,
        item.base_quantity_scaled,
        item.unitCostScaled,
        item.valuation_currency_code,
        postedAt,
        actor.id
      );

    }


    // ثبت قیمت خرید کالا در سابقه قیمت محصول.
    // قیمت فاکتور به ارز خودش و بر مبنای واحد پایه ذخیره می‌شود؛
    // هزینه‌های جانبی فقط در لایه FIFO سرمایه‌ای می‌شوند و در این قیمت وارد نمی‌شوند.
    if (document.document_type === 'purchase') {
      const purchasePriceGroups = new Map();

      for (const item of validatedItems) {
        const key = `${item.product_id}|${item.currency_code}`;
        let group = purchasePriceGroups.get(key);

        if (!group) {
          group = {
            productId: item.product_id,
            currencyCode: item.currency_code,
            purchaseValueNumerator: 0n,
            baseQuantityScaled: 0n,
          };
          purchasePriceGroups.set(key, group);
        }

        // مقدار × قیمت واحد؛ جمع این مقادیر تقسیم بر مقدار پایه،
        // میانگین موزون قیمت خرید به ازای واحد پایه را می‌دهد.
        group.purchaseValueNumerator +=
          BigInt(item.quantity_scaled) * BigInt(item.unit_price_scaled);
        group.baseQuantityScaled += BigInt(item.base_quantity_scaled);
      }

      // تاریخ شروع اعتبار، ابتدای روز سند به وقت رسمی حساب‌یار (کابل) است.
      const purchasePriceEffectiveAt = new Date(
        `${documentDate}T00:00:00.000+04:30`
      ).toISOString();

      const findActiveBaseUnit = database.prepare(`
        SELECT id
        FROM product_units
        WHERE product_id = ?
          AND is_active = 1
          AND is_base_unit = 1
        LIMIT 1
      `);

      const findPriceAtSameEffectiveTime = database.prepare(`
        SELECT id
        FROM product_prices
        WHERE product_id = ?
          AND product_unit_id = ?
          AND currency_code = ?
          AND price_type = 'purchase'
          AND effective_at = ?
          AND is_current = 1
        LIMIT 1
      `);

      const archivePriceAtSameEffectiveTime = database.prepare(`
        UPDATE product_prices
        SET is_current = 0
        WHERE id = ?
          AND is_current = 1
      `);

      const insertPurchasePrice = database.prepare(`
        INSERT INTO product_prices (
          id,
          product_id,
          product_unit_id,
          currency_code,
          price_type,
          unit_price_scaled,
          is_current,
          effective_at,
          is_void,
          created_at,
          created_by_user_id,
          note
        )
        VALUES (?, ?, ?, ?, 'purchase', ?, 1, ?, 0, ?, ?, NULL)
      `);

      for (const group of purchasePriceGroups.values()) {
        if (group.baseQuantityScaled <= 0n) {
          throw new Error('مقدار پایه برای ثبت قیمت خرید معتبر نیست.');
        }

        const baseUnit = findActiveBaseUnit.get(group.productId);
        if (!baseUnit) {
          throw new Error('واحد پایه فعال برای ثبت قیمت خرید پیدا نشد.');
        }

        const weightedAverageScaled = (
          group.purchaseValueNumerator +
          group.baseQuantityScaled / 2n
        ) / group.baseQuantityScaled;

        if (
          weightedAverageScaled <= 0n ||
          weightedAverageScaled > BigInt(Number.MAX_SAFE_INTEGER)
        ) {
          throw new Error('میانگین قیمت خرید از محدوده مجاز خارج است.');
        }

        // اگر برای همین روز و کالا/ارز رویدادی وجود داشته باشد،
        // نسخه جدید همان روز جای آن را می‌گیرد و تاریخچه حذف نمی‌شود.
        const existing = findPriceAtSameEffectiveTime.get(
          group.productId,
          baseUnit.id,
          group.currencyCode,
          purchasePriceEffectiveAt
        );
        if (existing) {
          archivePriceAtSameEffectiveTime.run(existing.id);
        }

        insertPurchasePrice.run(
          crypto.randomUUID(),
          group.productId,
          baseUnit.id,
          group.currencyCode,
          Number(weightedAverageScaled),
          purchasePriceEffectiveAt,
          postedAt,
          actor.id
        );
      }
    }

    // ثبت سند حسابداری در همان تراکنش ثبت گردش و لایه‌های FIFO.
    // در صورت شکست ثبت مالی، کل ثبت نهایی سند انبار نیز بازگردانده می‌شود.
    postInventoryDocumentAccounting(
      database,
      actor,
      document,
      validatedItems
    );


    // ثبت فعالیت کاربر در تاریخچه سیستم
    writeInventoryAudit(
      database,
      actor,
      'inventory.document.posted',
      normalizedDocumentId,
      {
        documentNumber: document.document_number,
        documentType: document.document_type,
        documentDate,
        itemCount: validatedItems.length,
        additionalCostCount: database.prepare(
          'SELECT COUNT(*) AS total FROM inventory_document_charges WHERE document_id = ?'
        ).get(normalizedDocumentId).total,
      },
      postedAt
    );


    // تأیید نهایی تمام عملیات
    database.exec('COMMIT');


    return {
      id: normalizedDocumentId,
      documentNumber: document.document_number,
      documentType: document.document_type,
      documentDate,
      status: 'posted',
      itemCount: validatedItems.length,
      postedAt,
      postedBy: actor.displayName,
    };

  } catch (error) {

    // بازگرداندن تمام تغییرات در صورت بروز خطا
    try {
      database.exec('ROLLBACK');
    } catch {
      // اگر تراکنش قبلاً پایان یافته باشد، خطای ثانویه نادیده گرفته می‌شود.
    }

    throw error;

  }

}
// دریافت فهرست موجودی واقعی کالاها از گردش‌های ثبت‌شده انبار
function getInventoryStockList(database, actor) {

  // فقط کاربری که مجوز مشاهده فهرست موجودی دارد، مجاز به دریافت آن است.
  assertPermission(
    database,
    actor,
    'inventory.stock_list.view'
  );


  // دریافت ارز مبنای ارزش‌گذاری
  const baseCurrencySetting = database.prepare(`
    SELECT
      setting_value
    FROM app_settings
    WHERE setting_key = ?
  `).get('base_currency_code');


  if (
    !baseCurrencySetting ||
    !baseCurrencySetting.setting_value
  ) {
    throw new Error(
      'ارز مبنای ارزش‌گذاری در تنظیمات مشخص نشده است.'
    );
  }


  const baseCurrencyCode =
    baseCurrencySetting.setting_value.toUpperCase();

  const purchasePriceAsOf = new Date().toISOString();

  // محاسبه موجودی هر کالا از مجموع گردش‌های اسناد ثبت‌نهایی‌شده
  const rows = database.prepare(`
    WITH stock_totals AS (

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

    )

    SELECT

      product.id,
      product.code,
      product.name,

      product.category_id,
      category.name AS category_name,

      product.base_unit_id,
      base_unit.name AS base_unit_name,
      base_unit.symbol AS base_unit_symbol,

      product.base_quantity_decimal_places,

      product.is_active,

      COALESCE(
        stock_totals.stock_scaled,
        0
      ) AS stock_scaled,


      purchase_price.unit_price_scaled
        AS purchase_price_scaled,

      purchase_price.currency_code
        AS purchase_price_currency_code,

      purchase_currency.symbol
        AS purchase_price_currency_symbol


    FROM products AS product


    JOIN categories AS category
      ON category.id = product.category_id


    JOIN units AS base_unit
      ON base_unit.id = product.base_unit_id


    LEFT JOIN stock_totals
      ON stock_totals.product_id = product.id


    /* دریافت قیمت خرید مؤثرِ واحد پایه، فقط در ارز مبنا */
    LEFT JOIN product_prices AS purchase_price

      ON purchase_price.id = (

        SELECT
          candidate.id

        FROM product_prices AS candidate

        JOIN product_units AS product_unit
          ON product_unit.id = candidate.product_unit_id

        WHERE candidate.product_id = product.id

          AND candidate.price_type = 'purchase'

          AND candidate.is_current = 1

          AND candidate.currency_code = ?

          AND candidate.effective_at <= ?

          AND product_unit.is_active = 1

          AND product_unit.is_base_unit = 1

        ORDER BY
          candidate.effective_at DESC,
          candidate.created_at DESC,
          candidate.id DESC

        LIMIT 1

      )
      AND purchase_price.is_void = 0


        LEFT JOIN currencies AS purchase_currency
      ON purchase_currency.code = purchase_price.currency_code

    -- فقط کالاهایی نمایش داده می‌شوند که ورود ثبت‌نهایی‌شده دارند.
    WHERE EXISTS (
      SELECT 1
      FROM inventory_movements AS entered_movement

      JOIN inventory_documents AS entered_document
        ON entered_document.id = entered_movement.document_id

      WHERE entered_movement.product_id = product.id
        AND entered_movement.movement_direction = 'in'
        AND entered_document.status = 'posted'
    )

    ORDER BY
      product.name COLLATE NOCASE ASC,
      product.code ASC

  `).all(baseCurrencyCode, purchasePriceAsOf);


  // تبدیل نتیجه SQLite به ساختار قابل استفاده در رابط React
  const products = rows.map((row) => {

    const stockScaled = Number(
      row.stock_scaled ?? 0
    );


    // جلوگیری از تحویل عددی که دقت آن در JavaScript قابل اطمینان نیست
    if (!Number.isSafeInteger(stockScaled)) {
      throw new Error(
        `مقدار موجودی کالای «${row.name}» خارج از محدوده مجاز است.`
      );
    }


    const purchasePriceScaled =
      row.purchase_price_scaled === null
        ? null
        : Number(row.purchase_price_scaled);


    if (
      purchasePriceScaled !== null &&
      !Number.isSafeInteger(purchasePriceScaled)
    ) {
      throw new Error(
        `قیمت خرید کالای «${row.name}» خارج از محدوده مجاز است.`
      );
    }


    return {

      id: row.id,
      code: row.code,
      name: row.name,

      categoryId: row.category_id,
      categoryName: row.category_name || '',

      // موجودی همیشه در واحد پایه خود کالا گزارش می‌شود.
      unitId: row.base_unit_id,
      unitName: row.base_unit_name,
      unitSymbol: row.base_unit_symbol || '',

      baseQuantityDecimalPlaces: Number(
        row.base_quantity_decimal_places
      ),

      // مقدار اصلی در SQLite با مقیاس یک میلیون ذخیره می‌شود.
      stockScaled,
      stock: stockScaled / 1_000_000,

      isActive: Boolean(row.is_active),

      // قیمت خرید فقط در صورت وجود قیمت جاری در ارز مبنا ارسال می‌شود.
      purchasePrice:
        purchasePriceScaled === null
          ? null
          : purchasePriceScaled / 1_000_000,

      purchasePriceCurrencyCode:
        row.purchase_price_currency_code || null,

      purchasePriceCurrencySymbol:
        row.purchase_price_currency_symbol || '',

    };

  });


  return {
    baseCurrencyCode,
    products,
  };

}

// دریافت فهرست اسناد انبار با فیلتر و صفحه‌بندی
function getInventoryDocuments(
  database,
  actor,
  filters = {}
) {

  // بررسی مجوز مشاهده اسناد انبار
  assertPermission(
    database,
    actor,
    'inventory.documents.view'
  );


  // اعتبارسنجی فیلترهای دریافتی
  if (
    !filters ||
    typeof filters !== 'object' ||
    Array.isArray(filters)
  ) {
    throw new Error('فیلترهای فهرست اسناد معتبر نیستند.');
  }


  // وضعیت‌های مجاز اسناد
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
    throw new Error('وضعیت انتخاب‌شده معتبر نیست.');
  }


  // انواع مجاز اسناد انبار
  const allowedDocumentTypes = [
    'purchase',
    'sales_return',
    'opening',
    'other',
    'sale',
    'purchase_return',
    'adjustment_in',
    'adjustment_out',
  ];

  const documentType = filters.documentType ?? 'all';


  if (
    documentType !== 'all' &&
    !allowedDocumentTypes.includes(documentType)
  ) {
    throw new Error('نوع سند انتخاب‌شده معتبر نیست.');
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


  // تاریخ شروع بازه
  const fromDate = filters.fromDate
    ? validateInventoryDate(filters.fromDate)
    : null;


  // تاریخ پایان بازه
  const toDate = filters.toDate
    ? validateInventoryDate(filters.toDate)
    : null;


  // اطمینان از معتبر بودن ترتیب تاریخ‌ها
  if (
    fromDate &&
    toDate &&
    fromDate > toDate
  ) {
    throw new Error(
      'تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد.'
    );
  }


  // تعداد اسناد در هر صفحه
  const limit = filters.limit ?? 50;


  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw new Error(
      'تعداد اسناد درخواستی معتبر نیست.'
    );
  }


  // شماره موقعیت شروع نتایج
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
  const conditions = [];

  const parameters = [];


  // فیلتر وضعیت
  if (status !== 'all') {

    conditions.push('d.status = ?');

    parameters.push(status);

  }


  // فیلتر نوع سند
  if (documentType !== 'all') {

    conditions.push('d.document_type = ?');

    parameters.push(documentType);

  }


  // فیلتر تاریخ شروع
  if (fromDate) {

    conditions.push('d.document_date >= ?');

    parameters.push(fromDate);

  }


  // فیلتر تاریخ پایان
  if (toDate) {

    conditions.push('d.document_date <= ?');

    parameters.push(toDate);

  }


  // جست‌وجو در شماره سند، طرف حساب و شماره فاکتور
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


  // ساخت بخش WHERE
  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(' AND ')}`
    : '';


  // دریافت تعداد کل اسناد مطابق فیلترها
  const countResult = database.prepare(`
    SELECT
      COUNT(*) AS total_count

    FROM inventory_documents AS d

    ${whereClause}

  `).get(...parameters);


  // دریافت اطلاعات اسناد
  const rows = database.prepare(`
    SELECT

      d.id,

      d.document_number,

      d.document_type,

      d.document_date,

      d.status,

      d.source_party_type,

      d.source_party_name,

      d.source_invoice_number,

      d.reason,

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


  // تبدیل نتیجه SQLite به ساختار مناسب رابط کاربری
  const documents = rows.map((row) => ({

    id: row.id,

    documentNumber: row.document_number,

    documentType: row.document_type,

    documentDate: row.document_date,

    status: row.status,


    sourcePartyType: row.source_party_type,

    sourcePartyName: row.source_party_name,

    sourceInvoiceNumber: row.source_invoice_number,

    reason: row.reason,

    notes: row.notes,


    itemCount: Number(row.item_count),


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


  // نتیجه نهایی همراه با اطلاعات صفحه‌بندی
  return {

    documents,

    totalCount: Number(countResult.total_count),

    limit,

    offset,

  };

}

// توابع قابل استفاده در سایر بخش‌های Electron
module.exports = {
  getInventoryEntryFormOptions,
  getInventoryEntryPaymentSummary,
  createInventoryEntryDraft,
  postInventoryDocument,
  getInventoryDocuments,
  getInventoryStockList,
};