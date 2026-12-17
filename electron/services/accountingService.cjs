const crypto = require('node:crypto');

const { assertPermission } = require('./authorizationService.cjs');

const VALUE_SCALE = 1_000_000n;
const BASE_CURRENCY_SETTING = 'base_currency_code';

function normalizeText(value) {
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

function parseScaledAmount(value, label = 'مبلغ') {
  const normalized = String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[٬,\s]/g, '')
    .trim();

  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(normalized)) {
    throw new Error(`${label} باید عددی مثبت و حداکثر با ۶ رقم اعشار باشد.`);
  }

  const [integerPart, decimalPart = ''] = normalized.split('.');
  const scaled = BigInt(integerPart) * VALUE_SCALE
    + BigInt((decimalPart + '000000').slice(0, 6));

  if (scaled <= 0n || scaled > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${label} خارج از محدوده مجاز است.`);
  }

  return Number(scaled);
}

function roundRatio(numerator, denominator) {
  if (denominator <= 0n) {
    throw new Error('نرخ تبدیل ارز معتبر نیست.');
  }

  const result = (numerator + denominator / 2n) / denominator;

  if (result <= 0n || result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('مبلغ تبدیل‌شده به ارز مبنا خارج از محدوده مجاز است.');
  }

  return Number(result);
}

function getLocalDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kabul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function validateDate(value) {
  const date = typeof value === 'string' ? value.trim() : '';

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('تاریخ سند معتبر نیست.');
  }

  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('تاریخ سند معتبر نیست.');
  }

  return date;
}

function getLoanMaturityTerm(entryDate, dueDate) {
  const [year, month, day] = entryDate.split('-').map(Number);
  const oneYearLater = new Date(Date.UTC(year + 1, month - 1, day))
    .toISOString()
    .slice(0, 10);
  return dueDate > oneYearLater ? 'long' : 'short';
}

function getBaseCurrency(database) {
  const row = database.prepare(`
    SELECT setting_value AS code
    FROM app_settings
    WHERE setting_key = ?
    LIMIT 1
  `).get(BASE_CURRENCY_SETTING);

  const code = String(row?.code || '').toUpperCase();
  if (!code) throw new Error('ارز مبنای حساب‌یار تعیین نشده است.');

  return code;
}

function getExchangeRate(database, fromCode, toCode, date) {
  if (fromCode === toCode) return { rateNum: 1, rateDen: 1 };

  const findRate = database.prepare(`
    SELECT rate_num, rate_den, effective_at, created_at
    FROM exchange_rates
    WHERE from_currency_code = ?
      AND to_currency_code = ?
      AND date(effective_at) <= date(?)
    ORDER BY date(effective_at) DESC, effective_at DESC, created_at DESC
    LIMIT 1
  `);

  const direct = findRate.get(fromCode, toCode, date);
  const inverse = findRate.get(toCode, fromCode, date);

  if (!direct && !inverse) {
    throw new Error(`نرخ تبدیل ${fromCode} به ${toCode} برای تاریخ ${date} ثبت نشده است.`);
  }

  const useDirect = direct && (
    !inverse || `${direct.effective_at}|${direct.created_at}` >= `${inverse.effective_at}|${inverse.created_at}`
  );

  if (useDirect) {
    return { rateNum: Number(direct.rate_num), rateDen: Number(direct.rate_den) };
  }

  return { rateNum: Number(inverse.rate_den), rateDen: Number(inverse.rate_num) };
}

function getAccount(database, code) {
  const row = database.prepare(`
    SELECT id, code, name, account_type, normal_side, is_postable, is_active
    FROM chart_of_accounts
    WHERE code = ?
    LIMIT 1
  `).get(String(code));

  if (!row || Number(row.is_active) !== 1 || Number(row.is_postable) !== 1) {
    throw new Error(`حساب قابل ثبت با کد ${code} پیدا نشد یا غیرفعال است.`);
  }

  return row;
}

function getMappedAccountCode(database, mappingKey) {
  const row = database.prepare(`
    SELECT account.code
    FROM account_mappings AS mapping
    JOIN chart_of_accounts AS account ON account.id = mapping.account_id
    WHERE mapping.mapping_key = ?
    LIMIT 1
  `).get(mappingKey);

  if (!row) throw new Error(`نگاشت حسابداری «${mappingKey}» تعریف نشده است.`);
  return row.code;
}

function resolvePartyId(database, partyId, partyName, roleCode) {
  if (partyId) {
    const selected = database.prepare(`
      SELECT party.id
      FROM parties AS party
      JOIN party_role_assignments AS assignment
        ON assignment.party_id = party.id
       AND assignment.role_code = ?
       AND assignment.is_active = 1
      WHERE party.id = ? AND party.is_active = 1
      LIMIT 1
    `).get(roleCode, partyId);

    if (!selected) throw new Error('طرف‌حساب انتخاب‌شده فعال نیست یا نقش لازم را ندارد.');
    return selected.id;
  }

  const normalizedName = normalizeText(partyName);
  if (!normalizedName) return null;

  const matches = database.prepare(`
    SELECT party.id
    FROM parties AS party
    JOIN party_role_assignments AS assignment
      ON assignment.party_id = party.id
     AND assignment.role_code = ?
     AND assignment.is_active = 1
    WHERE party.is_active = 1
      AND party.normalized_name = ?
    ORDER BY party.created_at ASC
    LIMIT 2
  `).all(roleCode, normalizedName);

  // نام متنی فقط وقتی به دفتر تفصیلی وصل می‌شود که تطبیق یکتا باشد.
  return matches.length === 1 ? matches[0].id : null;
}

function getPartyMonetaryBalance(database, accountCode, partyId, currencyCode, normalSide, asOfDate = null) {
  const row = database.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS debitNative,
      COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END), 0) AS debitBase
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    WHERE account.code = ?
      AND line.party_id = ?
      AND line.currency_code = ?
      AND entry.status = 'posted'
      AND (? IS NULL OR date(entry.entry_date) <= date(?))
  `).get(accountCode, partyId, currencyCode, asOfDate, asOfDate);

  const sign = normalSide === 'debit' ? 1n : -1n;
  const nativeBalance = BigInt(row?.debitNative || 0) * sign;
  const baseBalance = BigInt(row?.debitBase || 0) * sign;

  return {
    nativeScaled: nativeBalance > 0n ? nativeBalance : 0n,
    baseScaled: baseBalance > 0n ? baseBalance : 0n,
  };
}

function getPartyLoanBalance(
  database,
  accountCode,
  partyId,
  currencyCode,
  loanId,
  loanDueDate,
  normalSide,
  asOfDate
) {
  const row = database.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END), 0) AS nativeMovement,
      COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END), 0) AS baseMovement
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    WHERE account.code = ?
      AND line.party_id = ?
      AND line.currency_code = ?
      AND entry.status = 'posted'
      AND entry.loan_id IS ?
      AND entry.loan_due_date IS ?
      AND date(entry.entry_date) <= date(?)
  `).get(accountCode, partyId, currencyCode, loanId, loanDueDate, asOfDate);

  const sign = normalSide === 'debit' ? 1n : -1n;
  const nativeScaled = BigInt(row?.nativeMovement || 0) * sign;
  const baseScaled = BigInt(row?.baseMovement || 0) * sign;

  return {
    nativeScaled: nativeScaled > 0n ? nativeScaled : 0n,
    baseScaled: baseScaled > 0n ? baseScaled : 0n,
  };
}

function getMoneyLocationBalance(database, moneyLocationId, currencyCode) {
  const row = database.prepare(`
    SELECT COALESCE(SUM(
      CASE
        WHEN entry.status <> 'posted' OR entry.id IS NULL THEN 0
        WHEN line.side = 'debit' THEN line.amount_scaled
        ELSE -line.amount_scaled
      END
    ), 0) AS balanceScaled
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
    WHERE line.money_location_id = ? AND line.currency_code = ?
  `).get(moneyLocationId, currencyCode);

  return BigInt(row?.balanceScaled || 0);
}

function getPartyOptions(database) {
  return database.prepare(`
    SELECT
      party.id, party.name, assignment.role_code AS roleCode
    FROM parties AS party
    JOIN party_role_assignments AS assignment
      ON assignment.party_id = party.id AND assignment.is_active = 1
    WHERE party.is_active = 1
      AND assignment.role_code IN ('customer', 'supplier')
    ORDER BY party.name COLLATE NOCASE ASC
  `).all();
}

function getAllPartyOptions(database) {
  return database.prepare(`
    SELECT party.id, party.name,
      GROUP_CONCAT(assignment.role_code, ',') AS roleCodes
    FROM parties AS party
    LEFT JOIN party_role_assignments AS assignment
      ON assignment.party_id = party.id AND assignment.is_active = 1
    WHERE party.is_active = 1
    GROUP BY party.id
    ORDER BY party.name COLLATE NOCASE ASC
  `).all().map((party) => ({
    id: party.id,
    name: party.name,
    roles: String(party.roleCodes || '').split(',').filter(Boolean),
  }));
}

function resolveAnyActivePartyId(database, partyId) {
  if (!partyId) return null;
  const party = database.prepare(`
    SELECT id FROM parties WHERE id = ? AND is_active = 1 LIMIT 1
  `).get(partyId);
  if (!party) throw new Error('طرف‌حساب انتخاب‌شده فعال نیست.');
  return party.id;
}

function writeAccountingAudit(database, actor, actionKey, entityId, details, createdAt) {
  database.prepare(`
    INSERT INTO audit_logs (
      id, actor_user_id, actor_username, actor_display_name,
      action_key, entity_type, entity_id, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, 'journal_entry', ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    actor.id,
    actor.username,
    actor.displayName,
    actionKey,
    entityId,
    JSON.stringify(details),
    createdAt
  );
}

function assertPeriodOpen(database, date) {
  const closed = database.prepare(`
    SELECT period_name
    FROM accounting_periods
    WHERE is_closed = 1
      AND date(?) BETWEEN date(starts_on) AND date(ends_on)
    LIMIT 1
  `).get(date);

  if (closed) throw new Error(`دوره مالی «${closed.period_name}» بسته شده و ثبت در آن مجاز نیست.`);
}

function createJournalEntry(database, actor, input) {
  const entryDate = validateDate(input.entryDate);
  const loanDueDate = input.loanDueDate ? validateDate(input.loanDueDate) : null;
  const loanId = input.loanId ? String(input.loanId).trim() : null;
  if (loanId && loanId.length > 100) throw new Error('شناسه قرض معتبر نیست.');
  const memo = String(input.memo || '').trim();
  if (!memo || memo.length > 500) throw new Error('شرح سند باید بین ۱ تا ۵۰۰ نویسه باشد.');
  if (!Array.isArray(input.lines) || input.lines.length < 2 || input.lines.length > 200) {
    throw new Error('سند حسابداری باید حداقل دو ردیف معتبر داشته باشد.');
  }

  assertPeriodOpen(database, entryDate);

  const existing = database.prepare(`
    SELECT id, entry_number
    FROM journal_entries
    WHERE source_type = ? AND source_id = ? AND event_type = ?
    LIMIT 1
  `).get(input.sourceType, input.sourceId, input.eventType);

  if (existing) {
    return { id: existing.id, entryNumber: existing.entry_number, alreadyPosted: true };
  }

  const baseCurrency = getBaseCurrency(database);
  const preparedLines = input.lines.map((line, index) => {
    const account = line.accountCode
      ? getAccount(database, line.accountCode)
      : database.prepare(`
          SELECT id, code, name, account_type, normal_side, is_postable, is_active
          FROM chart_of_accounts WHERE id = ? LIMIT 1
        `).get(line.accountId);

    if (!account || Number(account.is_postable) !== 1 || Number(account.is_active) !== 1) {
      throw new Error(`حساب ردیف ${index + 1} معتبر یا قابل ثبت نیست.`);
    }

    const side = line.side;
    const amountScaled = Number(line.amountScaled);
    const rateNum = Number(line.rateNum ?? 1);
    const rateDen = Number(line.rateDen ?? 1);
    const baseAmountScaled = Number(line.baseAmountScaled);

    if (
      !['debit', 'credit'].includes(side) ||
      !Number.isSafeInteger(amountScaled) || amountScaled <= 0 ||
      !Number.isSafeInteger(rateNum) || rateNum <= 0 ||
      !Number.isSafeInteger(rateDen) || rateDen <= 0 ||
      !Number.isSafeInteger(baseAmountScaled) || baseAmountScaled <= 0
    ) {
      throw new Error(`مقادیر مالی ردیف ${index + 1} معتبر نیست.`);
    }

    const expectedBaseAmount = roundRatio(
      BigInt(amountScaled) * BigInt(rateNum),
      BigInt(rateDen)
    );
    if (baseAmountScaled !== expectedBaseAmount) {
      throw new Error(`معادل ارز مبنای ردیف ${index + 1} با نرخ ثبت‌شده مطابقت ندارد.`);
    }

    const currencyCode = String(line.currencyCode || baseCurrency).toUpperCase();
    const currency = database.prepare(`
      SELECT code FROM currencies WHERE code = ? AND is_active = 1 LIMIT 1
    `).get(currencyCode);
    if (!currency) throw new Error(`ارز ${currencyCode} فعال یا معتبر نیست.`);

    return {
      accountId: account.id,
      side,
      amountScaled,
      currencyCode,
      rateNum,
      rateDen,
      baseAmountScaled,
      partyId: line.partyId || null,
      moneyLocationId: line.moneyLocationId || null,
      description: String(line.description || '').slice(0, 250) || null,
    };
  });

  const debitTotal = preparedLines
    .filter((line) => line.side === 'debit')
    .reduce((sum, line) => sum + BigInt(line.baseAmountScaled), 0n);
  const creditTotal = preparedLines
    .filter((line) => line.side === 'credit')
    .reduce((sum, line) => sum + BigInt(line.baseAmountScaled), 0n);

  if (debitTotal <= 0n || debitTotal !== creditTotal || debitTotal > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('سند حسابداری تراز نیست؛ مجموع بدهکار و بستانکار باید در ارز مبنا برابر باشد.');
  }

  const createdAt = new Date().toISOString();
  const entryId = crypto.randomUUID();
  const dateToken = entryDate.replaceAll('-', '');
  const dailyCount = Number(database.prepare(`
    SELECT COUNT(*) AS total FROM journal_entries WHERE entry_date = ?
  `).get(entryDate).total);
  const entryNumber = `JE-${dateToken}-${String(dailyCount + 1).padStart(4, '0')}`;

  database.prepare(`
    INSERT INTO journal_entries (
      id, entry_number, entry_date, loan_due_date, loan_id, memo,
      source_type, source_id, event_type,
      total_debit_base_scaled, total_credit_base_scaled,
      status, reversal_of_entry_id, created_at, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)
  `).run(
    entryId,
    entryNumber,
    entryDate,
    loanDueDate,
    loanId,
    memo,
    input.sourceType,
    input.sourceId,
    input.eventType,
    Number(debitTotal),
    Number(creditTotal),
    input.reversalOfEntryId || null,
    createdAt,
    actor.id
  );

  const insertLine = database.prepare(`
    INSERT INTO journal_lines (
      id, journal_entry_id, line_number, account_id, side,
      amount_scaled, currency_code, rate_num, rate_den,
      base_amount_scaled, party_id, money_location_id, description
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  preparedLines.forEach((line, index) => {
    insertLine.run(
      crypto.randomUUID(), entryId, index + 1, line.accountId, line.side,
      line.amountScaled, line.currencyCode, line.rateNum, line.rateDen,
      line.baseAmountScaled, line.partyId, line.moneyLocationId, line.description
    );
  });

  writeAccountingAudit(database, actor, 'accounting.journal.posted', entryId, {
    entryNumber,
    entryDate,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    eventType: input.eventType,
    lineCount: preparedLines.length,
    totalBaseScaled: Number(debitTotal),
  }, createdAt);

  return { id: entryId, entryNumber, alreadyPosted: false };
}

function createBaseCurrencyLine(accountCode, side, amountScaled, details = {}) {
  const value = Number(amountScaled);
  if (!Number.isSafeInteger(value) || value <= 0) return null;

  return {
    accountCode,
    side,
    amountScaled: value,
    currencyCode: details.currencyCode || 'AFN',
    rateNum: details.rateNum || 1,
    rateDen: details.rateDen || 1,
    baseAmountScaled: details.baseAmountScaled || value,
    partyId: details.partyId || null,
    moneyLocationId: details.moneyLocationId || null,
    description: details.description || null,
  };
}

function postInventoryDocumentAccounting(database, actor, document, validatedItems) {
  if (!['purchase', 'opening', 'other', 'sales_return'].includes(document.document_type)) return null;

  const baseCurrency = getBaseCurrency(database);
  const inventoryCode = getMappedAccountCode(database, 'inventory');

  if (document.document_type === 'purchase') {
    const payableCode = getMappedAccountCode(database, 'payables');
    const supplierAdvanceCode = getMappedAccountCode(database, 'supplier_advances');
    const otherPayablesCode = getMappedAccountCode(database, 'other_payables');
    const partyId = resolvePartyId(
      database,
      document.party_id,
      document.source_party_name,
      'supplier'
    ) || 'system-party-public-supplier';

    const roundBigRatio = (numerator, denominator) => {
      if (denominator <= 0n) throw new Error('مخرج محاسبه مالی معتبر نیست.');
      return (numerator + denominator / 2n) / denominator;
    };

    // بدهی کالای خریداری‌شده به تفکیک ارز فاکتور؛ هزینه‌های جانبی در این بدهی ادغام نمی‌شوند.
    const totalsByCurrency = new Map();
    let totalGoodsBaseCost = 0n;
    let totalInventoryBaseCost = 0n;

    for (const item of validatedItems) {
      const quantity = BigInt(item.quantity_scaled);
      const unitPrice = BigInt(item.unit_price_scaled);
      const nativeAmount = (quantity * unitPrice + VALUE_SCALE / 2n) / VALUE_SCALE;
      const baseQuantity = BigInt(item.base_quantity_scaled);
      const unitCost = BigInt(item.unitCostScaled);
      const inventoryBaseCost = (baseQuantity * unitCost + VALUE_SCALE / 2n) / VALUE_SCALE;
      const goodsBaseCost = BigInt(item.goodsBaseCostScaled ?? inventoryBaseCost);
      const currencyCode = String(item.currency_code || baseCurrency).toUpperCase();

      if (nativeAmount <= 0n || goodsBaseCost <= 0n || inventoryBaseCost < goodsBaseCost) {
        throw new Error(`مبلغ خرید ردیف ${item.line_number} برای ثبت حسابداری معتبر نیست.`);
      }

      const current = totalsByCurrency.get(currencyCode) || {
        nativeAmount: 0n,
        baseCost: 0n,
      };
      current.nativeAmount += nativeAmount;
      current.baseCost += goodsBaseCost;
      totalsByCurrency.set(currencyCode, current);
      totalGoodsBaseCost += goodsBaseCost;
      totalInventoryBaseCost += inventoryBaseCost;
    }

    if (
      totalGoodsBaseCost <= 0n ||
      totalInventoryBaseCost < totalGoodsBaseCost ||
      totalInventoryBaseCost > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      throw new Error('ارزش خرید و هزینه‌های سرمایه‌ای برای ثبت حسابداری معتبر نیست.');
    }

    const explicitPayments = database.prepare(`
      SELECT *
      FROM inventory_document_payments
      WHERE document_id = ?
      ORDER BY line_number ASC
    `).all(document.id);
    const hasExplicitPayments = explicitPayments.length > 0;

    const lines = [];
    const outstandingPayables = [];

    for (const [currencyCode, totals] of totalsByCurrency) {
      if (
        totals.nativeAmount > BigInt(Number.MAX_SAFE_INTEGER) ||
        totals.baseCost > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error('مبلغ خرید از محدوده مجاز حسابداری بیشتر است.');
      }

      lines.push({
        accountCode: payableCode,
        side: 'credit',
        amountScaled: Number(totals.nativeAmount),
        currencyCode,
        rateNum: Number(totals.baseCost),
        rateDen: Number(totals.nativeAmount),
        baseAmountScaled: Number(totals.baseCost),
        partyId,
        description: `بدهی بهای کالای خریداری‌شده به ارز ${currencyCode}`,
      });

      // پیش‌پرداخت‌های قبلی، فقط در همان ارز فاکتور، به بدهی خرید تخصیص می‌یابند.
      const advance = hasExplicitPayments
        ? { nativeScaled: 0n, baseScaled: 0n }
        : getPartyMonetaryBalance(
            database,
            supplierAdvanceCode,
            partyId,
            currencyCode,
            'debit',
            document.document_date
          );
      const allocatedNative = advance.nativeScaled < totals.nativeAmount
        ? advance.nativeScaled
        : totals.nativeAmount;

      let allocatedPayableBase = 0n;
      if (allocatedNative > 0n) {
        const advanceBookValue = roundBigRatio(
          advance.baseScaled * allocatedNative,
          advance.nativeScaled
        );
        const payableBookValue = allocatedNative === totals.nativeAmount
          ? totals.baseCost
          : roundBigRatio(
              totals.baseCost * allocatedNative,
              totals.nativeAmount
            );

        allocatedPayableBase = payableBookValue;

        lines.push({
          accountCode: payableCode,
          side: 'debit',
          amountScaled: Number(allocatedNative),
          currencyCode,
          rateNum: Number(payableBookValue),
          rateDen: Number(allocatedNative),
          baseAmountScaled: Number(payableBookValue),
          partyId,
          description: 'تخصیص پیش‌پرداخت قبلی به بدهی خرید',
        }, {
          accountCode: supplierAdvanceCode,
          side: 'credit',
          amountScaled: Number(allocatedNative),
          currencyCode,
          rateNum: Number(advanceBookValue),
          rateDen: Number(allocatedNative),
          baseAmountScaled: Number(advanceBookValue),
          partyId,
          description: 'کاهش پیش‌پرداخت تأمین‌کننده',
        });

        const fxDifference = payableBookValue - advanceBookValue;
        if (fxDifference > 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_gain'),
            'credit',
            Number(fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'سود تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        } else if (fxDifference < 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_loss'),
            'debit',
            Number(-fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'زیان تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        }
      }

      const remainingNative = totals.nativeAmount - allocatedNative;
      const remainingBase = totals.baseCost - allocatedPayableBase;
      if (remainingNative > 0n && remainingBase > 0n) {
        outstandingPayables.push({
          currencyCode,
          nativeAmount: remainingNative,
          baseAmount: remainingBase,
        });
      }
    }

    // مبلغ هزینه‌های حمل، جابه‌جایی و سایر هزینه‌های مستقیم خرید به موجودی سرمایه‌ای می‌شود.
    const capitalizedAdditionalCost = totalInventoryBaseCost - totalGoodsBaseCost;
    if (capitalizedAdditionalCost > 0n) {
      lines.push(createBaseCurrencyLine(
        otherPayablesCode,
        'credit',
        Number(capitalizedAdditionalCost),
        {
          currencyCode: baseCurrency,
          description: 'هزینه‌های جانبی سرمایه‌ای خرید کالا',
        }
      ));
    }

    if (hasExplicitPayments) {
      const supplierAdvanceAccountId = database.prepare(`
        SELECT account_id AS accountId
        FROM account_mappings
        WHERE mapping_key = 'supplier_advances'
        LIMIT 1
      `).get()?.accountId || null;
      const supplierAdvanceBalances = new Map();
      const allocatedMoneyLocation = new Map();

      // پیش‌پرداخت‌های انتخاب‌شده را پیش از پرداخت نقدی/بانکی از بدهی همان ارز کسر کن.
      for (const payment of explicitPayments.filter((row) => row.source_type === 'supplier_advance')) {
        const amount = BigInt(payment.amount_scaled || 0);
        const baseAmount = BigInt(payment.base_amount_scaled || 0);
        const currencyCode = String(payment.currency_code || '').toUpperCase();
        if (
          !supplierAdvanceAccountId
          || payment.account_id !== supplierAdvanceAccountId
          || payment.money_location_id !== null
        ) {
          throw new Error('منبع پیش‌پرداخت تأمین‌کننده برای این پرداخت معتبر نیست.');
        }

        const advanceAccount = database.prepare(`
          SELECT id, account_type, is_postable, is_active
          FROM chart_of_accounts
          WHERE id = ?
          LIMIT 1
        `).get(supplierAdvanceAccountId);
        if (
          !advanceAccount
          || advanceAccount.account_type !== 'asset'
          || Number(advanceAccount.is_postable) !== 1
          || Number(advanceAccount.is_active) !== 1
        ) {
          throw new Error('حساب پیش‌پرداخت تأمین‌کننده فعال یا قابل ثبت نیست.');
        }

        if (amount === 0n) continue;
        const payable = outstandingPayables.find((item) => item.currencyCode === currencyCode);
        if (!payable || amount > payable.nativeAmount) {
          throw new Error(`پیش‌پرداخت به ارز ${currencyCode} از بدهی قابل تسویه بیشتر است.`);
        }

        if (!supplierAdvanceBalances.has(currencyCode)) {
          supplierAdvanceBalances.set(currencyCode, getPartyMonetaryBalance(
            database,
            supplierAdvanceCode,
            partyId,
            currencyCode,
            'debit',
            document.document_date
          ));
        }
        const advanceBalance = supplierAdvanceBalances.get(currencyCode);
        if (amount > advanceBalance.nativeScaled) {
          throw new Error(`مانده پیش‌پرداخت تأمین‌کننده در ارز ${currencyCode} کافی نیست.`);
        }

        const payableBookValue = amount === payable.nativeAmount
          ? payable.baseAmount
          : roundBigRatio(payable.baseAmount * amount, payable.nativeAmount);
        const advanceBookValue = amount === advanceBalance.nativeScaled
          ? advanceBalance.baseScaled
          : roundBigRatio(advanceBalance.baseScaled * amount, advanceBalance.nativeScaled);
        const rateNum = Number(payment.exchange_rate_num);
        const rateDen = Number(payment.exchange_rate_den);
        if (
          !Number.isSafeInteger(rateNum)
          || !Number.isSafeInteger(rateDen)
          || rateNum <= 0
          || rateDen <= 0
          || roundBigRatio(amount * BigInt(rateNum), BigInt(rateDen)) !== baseAmount
          || baseAmount !== payableBookValue
        ) {
          throw new Error('ارزش پیش‌پرداخت تخصیص‌یافته با بدهی تأمین‌کننده مطابقت ندارد.');
        }

        lines.push({
          accountCode: payableCode,
          side: 'debit',
          amountScaled: Number(amount),
          currencyCode,
          rateNum: Number(payableBookValue),
          rateDen: Number(amount),
          baseAmountScaled: Number(payableBookValue),
          partyId,
          description: 'تسویه بدهی خرید از محل پیش‌پرداخت قبلی',
        }, {
          accountCode: supplierAdvanceCode,
          side: 'credit',
          amountScaled: Number(amount),
          currencyCode,
          rateNum: Number(advanceBookValue),
          rateDen: Number(amount),
          baseAmountScaled: Number(advanceBookValue),
          partyId,
          description: 'مصرف پیش‌پرداخت تأمین‌کننده',
        });

        const fxDifference = payableBookValue - advanceBookValue;
        if (fxDifference > 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_gain'),
            'credit',
            Number(fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'سود تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        } else if (fxDifference < 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_loss'),
            'debit',
            Number(-fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'زیان تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        }

        payable.nativeAmount -= amount;
        payable.baseAmount -= payableBookValue;
        advanceBalance.nativeScaled -= amount;
        advanceBalance.baseScaled -= advanceBookValue;
      }

      let remainingAdditionalPayable = capitalizedAdditionalCost;
      for (const payment of explicitPayments.filter((row) => row.source_type === 'money_location')) {
        const amount = BigInt(payment.amount_scaled || 0);
        const baseAmount = BigInt(payment.base_amount_scaled || 0);
        const currencyCode = String(payment.currency_code || '').toUpperCase();
        const location = database.prepare(`
          SELECT
            location.id,
            location.name,
            location.location_type AS locationType,
            location.currency_code AS currencyCode,
            location.account_id AS accountId,
            account.account_type AS accountType,
            account.is_postable AS isPostable,
            account.is_active AS isActive
          FROM money_locations AS location
          JOIN chart_of_accounts AS account ON account.id = location.account_id
          WHERE location.id = ?
            AND location.is_active = 1
            AND location.location_type IN ('cash', 'bank')
          LIMIT 1
        `).get(payment.money_location_id);

        if (
          !location
          || location.accountId !== payment.account_id
          || location.currencyCode !== currencyCode
          || location.accountType !== 'asset'
          || Number(location.isPostable) !== 1
          || Number(location.isActive) !== 1
        ) {
          throw new Error('محل پرداخت باید صندوق یا بانک فعال و دارای ارز معتبر باشد.');
        }

        if (amount === 0n) continue;
        const rateNum = Number(payment.exchange_rate_num);
        const rateDen = Number(payment.exchange_rate_den);
        if (
          !Number.isSafeInteger(rateNum)
          || !Number.isSafeInteger(rateDen)
          || rateNum <= 0
          || rateDen <= 0
          || baseAmount <= 0n
          || roundBigRatio(amount * BigInt(rateNum), BigInt(rateDen)) !== baseAmount
        ) {
          throw new Error(`نرخ و مبلغ پرداخت از محل «${location.name}» معتبر نیست.`);
        }

        const usageKey = `${location.id}:${currencyCode}`;
        const priorUsage = allocatedMoneyLocation.get(usageKey) || 0n;
        const available = getMoneyLocationBalance(database, location.id, currencyCode) - priorUsage;
        if (amount > available) {
          throw new Error(`موجودی محل «${location.name}» در ارز ${currencyCode} کافی نیست.`);
        }
        allocatedMoneyLocation.set(usageKey, priorUsage + amount);

        let remainingPaymentBase = baseAmount;
        for (const payable of outstandingPayables) {
          if (remainingPaymentBase <= 0n) break;
          if (payable.baseAmount <= 0n || payable.nativeAmount <= 0n) continue;

          const allocatedBase = remainingPaymentBase < payable.baseAmount
            ? remainingPaymentBase
            : payable.baseAmount;
          const nativeToSettle = allocatedBase === payable.baseAmount
            ? payable.nativeAmount
            : roundBigRatio(allocatedBase * payable.nativeAmount, payable.baseAmount);
          if (nativeToSettle <= 0n) continue;

          lines.push({
            accountCode: payableCode,
            side: 'debit',
            amountScaled: Number(nativeToSettle),
            currencyCode: payable.currencyCode,
            rateNum: Number(allocatedBase),
            rateDen: Number(nativeToSettle),
            baseAmountScaled: Number(allocatedBase),
            partyId,
            description: `تسویه بدهی خرید از محل ${location.name}`,
          });
          payable.nativeAmount -= nativeToSettle;
          payable.baseAmount -= allocatedBase;
          remainingPaymentBase -= allocatedBase;
        }

        const otherPayableToSettle = remainingPaymentBase < remainingAdditionalPayable
          ? remainingPaymentBase
          : remainingAdditionalPayable;
        if (otherPayableToSettle > 0n) {
          lines.push({
            accountCode: otherPayablesCode,
            side: 'debit',
            amountScaled: Number(otherPayableToSettle),
            currencyCode: baseCurrency,
            rateNum: 1,
            rateDen: 1,
            baseAmountScaled: Number(otherPayableToSettle),
            description: `تسویه هزینه‌های جانبی خرید از محل ${location.name}`,
          });
          remainingAdditionalPayable -= otherPayableToSettle;
          remainingPaymentBase -= otherPayableToSettle;
        }

        if (remainingPaymentBase > 0n) {
          throw new Error('مبلغ پرداخت از صندوق یا بانک از کل مانده قابل تسویه بیشتر است.');
        }

        lines.push({
          accountId: location.accountId,
          side: 'credit',
          amountScaled: Number(amount),
          currencyCode,
          rateNum,
          rateDen,
          baseAmountScaled: Number(baseAmount),
          moneyLocationId: location.id,
          description: `پرداخت خرید از ${location.locationType === 'cash' ? 'صندوق' : 'بانک'} «${location.name}»`,
        });
      }

      const remainingGoodsPayable = outstandingPayables.reduce(
        (sum, payable) => sum + payable.baseAmount,
        0n
      );
      if (!Number(document.has_outstanding_balance) && remainingGoodsPayable + remainingAdditionalPayable > 0n) {
        throw new Error('سند خرید بدون مانده باید تمام بدهی کالا و هزینه‌های جانبی را تسویه کند.');
      }
    } else {
    // محل پرداخت یک حساب دارایی است و ارز پرداخت می‌تواند با ارز فاکتور متفاوت باشد.
    const paymentAmount = BigInt(document.payment_amount_scaled || 0);
    const paymentBaseAmount = BigInt(document.payment_base_amount_scaled || 0);
    if (paymentAmount > 0n || paymentBaseAmount > 0n) {
      if (
        paymentAmount <= 0n ||
        paymentBaseAmount <= 0n ||
        paymentAmount > BigInt(Number.MAX_SAFE_INTEGER) ||
        paymentBaseAmount > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error('مبلغ پرداخت خرید برای ثبت حسابداری معتبر نیست.');
      }

      const paymentCurrency = String(document.payment_currency_code || '').toUpperCase();
      const paymentAccount = database.prepare(`
        SELECT id, code, name, account_type, is_postable, is_active
        FROM chart_of_accounts
        WHERE id = ?
        LIMIT 1
      `).get(document.payment_account_id);

      if (
        !paymentAccount ||
        paymentAccount.account_type !== 'asset' ||
        Number(paymentAccount.is_postable) !== 1 ||
        Number(paymentAccount.is_active) !== 1
      ) {
        throw new Error('حساب دارایی محل پرداخت انتخاب نشده یا قابل ثبت نیست.');
      }

      const paymentRateNum = Number(document.payment_exchange_rate_num);
      const paymentRateDen = Number(document.payment_exchange_rate_den);
      if (
        !Number.isSafeInteger(paymentRateNum) ||
        !Number.isSafeInteger(paymentRateDen) ||
        paymentRateNum <= 0 ||
        paymentRateDen <= 0 ||
        roundBigRatio(paymentAmount * BigInt(paymentRateNum), BigInt(paymentRateDen)) !== paymentBaseAmount
      ) {
        throw new Error('نرخ مؤثر ارز پرداخت با مبلغ ثبت‌شده مطابقت ندارد.');
      }

      const availableBalanceRow = database.prepare(`
        SELECT COALESCE(SUM(
          CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END
        ), 0) AS balanceScaled
        FROM journal_lines AS line
        JOIN journal_entries AS entry
          ON entry.id = line.journal_entry_id AND entry.status = 'posted'
        WHERE line.account_id = ? AND line.currency_code = ?
      `).get(paymentAccount.id, paymentCurrency);
      const availableBalance = BigInt(availableBalanceRow?.balanceScaled || 0);
      if (paymentAmount > availableBalance) {
        throw new Error(`موجودی حساب دارایی «${paymentAccount.name}» در ارز ${paymentCurrency} کافی نیست.`);
      }

      let remainingPaymentBase = paymentBaseAmount;
      for (const payable of outstandingPayables) {
        if (remainingPaymentBase <= 0n) break;

        const allocatedBase = remainingPaymentBase < payable.baseAmount
          ? remainingPaymentBase
          : payable.baseAmount;
        const nativeToSettle = allocatedBase === payable.baseAmount
          ? payable.nativeAmount
          : roundBigRatio(
              allocatedBase * payable.nativeAmount,
              payable.baseAmount
            );

        if (nativeToSettle <= 0n) continue;

        lines.push({
          accountCode: payableCode,
          side: 'debit',
          amountScaled: Number(nativeToSettle),
          currencyCode: payable.currencyCode,
          rateNum: Number(allocatedBase),
          rateDen: Number(nativeToSettle),
          baseAmountScaled: Number(allocatedBase),
          partyId,
          description: `تسویه بخشی از بدهی خرید به ارز ${payable.currencyCode}`,
        });

        remainingPaymentBase -= allocatedBase;
      }

      // پس از تسویه بدهی کالا، پرداخت باقیمانده هزینه‌های جانبی ثبت‌شده در سایر پرداختنی‌ها را تسویه می‌کند.
      const otherPayableToSettle = remainingPaymentBase < capitalizedAdditionalCost
        ? remainingPaymentBase
        : capitalizedAdditionalCost;
      if (otherPayableToSettle > 0n) {
        lines.push({
          accountCode: otherPayablesCode,
          side: 'debit',
          amountScaled: Number(otherPayableToSettle),
          currencyCode: baseCurrency,
          rateNum: 1,
          rateDen: 1,
          baseAmountScaled: Number(otherPayableToSettle),
          description: 'تسویه هزینه‌های جانبی خرید',
        });
        remainingPaymentBase -= otherPayableToSettle;
      }

      // پرداخت بیش از مجموع بدهی کالا و هزینه‌های جانبی، به‌عنوان پیش‌پرداخت جدید تأمین‌کننده ثبت می‌شود.
      if (remainingPaymentBase > 0n) {
        const advanceAmount = remainingPaymentBase === paymentBaseAmount
          ? paymentAmount
          : roundBigRatio(
              remainingPaymentBase * paymentAmount,
              paymentBaseAmount
            );
        if (advanceAmount <= 0n || advanceAmount > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error('مبلغ پیش‌پرداخت مازاد خرید معتبر نیست.');
        }

        lines.push({
          accountCode: supplierAdvanceCode,
          side: 'debit',
          amountScaled: Number(advanceAmount),
          currencyCode: paymentCurrency,
          rateNum: Number(remainingPaymentBase),
          rateDen: Number(advanceAmount),
          baseAmountScaled: Number(remainingPaymentBase),
          partyId,
          description: 'پیش‌پرداخت مازاد خرید',
        });
      }

      lines.push({
        accountId: paymentAccount.id,
        side: 'credit',
        amountScaled: Number(paymentAmount),
        currencyCode: paymentCurrency,
        rateNum: paymentRateNum,
        rateDen: paymentRateDen,
        baseAmountScaled: Number(paymentBaseAmount),
        description: `پرداخت خرید از حساب دارایی ${paymentAccount.name}`,
      });
    }
    }

    // پرداخت نقدی/بانکی هنگام ورود خرید
    const paymentAmount = BigInt(document.payment_amount_scaled || 0);
    if (paymentAmount > 0n) {
      const paymentCurrency = String(document.payment_currency_code || '').toUpperCase();
      const invoiceCurrencies = [...totalsByCurrency.keys()];

      if (invoiceCurrencies.length !== 1 || invoiceCurrencies[0] !== paymentCurrency) {
        throw new Error('ارز پرداخت باید با تنها ارز فاکتور خرید یکسان باشد.');
      }

      const moneyLocation = database.prepare(`
        SELECT id, name, currency_code AS currencyCode, account_id AS accountId
        FROM money_locations
        WHERE id = ? AND is_active = 1
        LIMIT 1
      `).get(document.money_location_id);

      if (!moneyLocation) {
        throw new Error('صندوق یا حساب بانکی پرداخت انتخاب نشده یا فعال نیست.');
      }
      if (moneyLocation.currencyCode !== paymentCurrency) {
        throw new Error('ارز محل پرداخت با ارز فاکتور خرید یکسان نیست.');
      }

      const invoiceTotal = totalsByCurrency.get(paymentCurrency).nativeAmount;
      if (paymentAmount > invoiceTotal) {
        throw new Error('مبلغ پرداخت‌شده از مبلغ کل خرید بیشتر است.');
      }

      const availableBalance = getMoneyLocationBalance(database, moneyLocation.id, paymentCurrency);
      if (paymentAmount > availableBalance) {
        throw new Error(
          `موجودی ${moneyLocation.name} کافی نیست. موجودی قابل استفاده: `
          + `${Number(availableBalance) / Number(VALUE_SCALE)} ${paymentCurrency}.`
        );
      }

      const paymentBaseAmount = roundRatio(
        paymentAmount * BigInt(totalsByCurrency.get(paymentCurrency).baseCost),
        invoiceTotal
      );
      const allocatedNative = advance.nativeScaled < totals.nativeAmount
        ? advance.nativeScaled
        : totals.nativeAmount;

      let allocatedPayableBase = 0n;
      if (allocatedNative > 0n) {
        const advanceBookValue = roundBigRatio(
          advance.baseScaled * allocatedNative,
          advance.nativeScaled
        );
        const payableBookValue = allocatedNative === totals.nativeAmount
          ? totals.baseCost
          : roundBigRatio(
              totals.baseCost * allocatedNative,
              totals.nativeAmount
            );

        allocatedPayableBase = payableBookValue;

        lines.push({
          accountCode: payableCode,
          side: 'debit',
          amountScaled: Number(allocatedNative),
          currencyCode,
          rateNum: Number(payableBookValue),
          rateDen: Number(allocatedNative),
          baseAmountScaled: Number(payableBookValue),
          partyId,
          description: 'تخصیص پیش‌پرداخت قبلی به بدهی خرید',
        }, {
          accountCode: supplierAdvanceCode,
          side: 'credit',
          amountScaled: Number(allocatedNative),
          currencyCode,
          rateNum: Number(advanceBookValue),
          rateDen: Number(allocatedNative),
          baseAmountScaled: Number(advanceBookValue),
          partyId,
          description: 'کاهش پیش‌پرداخت تأمین‌کننده',
        });

        const fxDifference = payableBookValue - advanceBookValue;
        if (fxDifference > 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_gain'),
            'credit',
            Number(fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'سود تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        } else if (fxDifference < 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_loss'),
            'debit',
            Number(-fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'زیان تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        }
      }

      const remainingNative = totals.nativeAmount - allocatedNative;
      const remainingBase = totals.baseCost - allocatedPayableBase;
      if (remainingNative > 0n && remainingBase > 0n) {
        outstandingPayables.push({
          currencyCode,
          nativeAmount: remainingNative,
          baseAmount: remainingBase,
        });
      }
    }

    // مبلغ هزینه‌های حمل، جابه‌جایی و سایر هزینه‌های مستقیم خرید به موجودی سرمایه‌ای می‌شود.
    const capitalizedAdditionalCost = totalInventoryBaseCost - totalGoodsBaseCost;
    if (capitalizedAdditionalCost > 0n) {
      lines.push(createBaseCurrencyLine(
        otherPayablesCode,
        'credit',
        Number(capitalizedAdditionalCost),
        {
          currencyCode: baseCurrency,
          description: 'هزینه‌های جانبی سرمایه‌ای خرید کالا',
        }
      ));
    }

    if (hasExplicitPayments) {
      const supplierAdvanceAccountId = database.prepare(`
        SELECT account_id AS accountId
        FROM account_mappings
        WHERE mapping_key = 'supplier_advances'
        LIMIT 1
      `).get()?.accountId || null;
      const supplierAdvanceBalances = new Map();
      const allocatedMoneyLocation = new Map();

      // پیش‌پرداخت‌های انتخاب‌شده را پیش از پرداخت نقدی/بانکی از بدهی همان ارز کسر کن.
      for (const payment of explicitPayments.filter((row) => row.source_type === 'supplier_advance')) {
        const amount = BigInt(payment.amount_scaled || 0);
        const baseAmount = BigInt(payment.base_amount_scaled || 0);
        const currencyCode = String(payment.currency_code || '').toUpperCase();
        if (
          !supplierAdvanceAccountId
          || payment.account_id !== supplierAdvanceAccountId
          || payment.money_location_id !== null
        ) {
          throw new Error('منبع پیش‌پرداخت تأمین‌کننده برای این پرداخت معتبر نیست.');
        }

        const advanceAccount = database.prepare(`
          SELECT id, account_type, is_postable, is_active
          FROM chart_of_accounts
          WHERE id = ?
          LIMIT 1
        `).get(supplierAdvanceAccountId);
        if (
          !advanceAccount
          || advanceAccount.account_type !== 'asset'
          || Number(advanceAccount.is_postable) !== 1
          || Number(advanceAccount.is_active) !== 1
        ) {
          throw new Error('حساب پیش‌پرداخت تأمین‌کننده فعال یا قابل ثبت نیست.');
        }

        if (amount === 0n) continue;
        const payable = outstandingPayables.find((item) => item.currencyCode === currencyCode);
        if (!payable || amount > payable.nativeAmount) {
          throw new Error(`پیش‌پرداخت به ارز ${currencyCode} از بدهی قابل تسویه بیشتر است.`);
        }

        if (!supplierAdvanceBalances.has(currencyCode)) {
          supplierAdvanceBalances.set(currencyCode, getPartyMonetaryBalance(
            database,
            supplierAdvanceCode,
            partyId,
            currencyCode,
            'debit',
            document.document_date
          ));
        }
        const advanceBalance = supplierAdvanceBalances.get(currencyCode);
        if (amount > advanceBalance.nativeScaled) {
          throw new Error(`مانده پیش‌پرداخت تأمین‌کننده در ارز ${currencyCode} کافی نیست.`);
        }

        const payableBookValue = amount === payable.nativeAmount
          ? payable.baseAmount
          : roundBigRatio(payable.baseAmount * amount, payable.nativeAmount);
        const advanceBookValue = amount === advanceBalance.nativeScaled
          ? advanceBalance.baseScaled
          : roundBigRatio(advanceBalance.baseScaled * amount, advanceBalance.nativeScaled);
        const rateNum = Number(payment.exchange_rate_num);
        const rateDen = Number(payment.exchange_rate_den);
        if (
          !Number.isSafeInteger(rateNum)
          || !Number.isSafeInteger(rateDen)
          || rateNum <= 0
          || rateDen <= 0
          || roundBigRatio(amount * BigInt(rateNum), BigInt(rateDen)) !== baseAmount
          || baseAmount !== payableBookValue
        ) {
          throw new Error('ارزش پیش‌پرداخت تخصیص‌یافته با بدهی تأمین‌کننده مطابقت ندارد.');
        }

        lines.push({
          accountCode: payableCode,
          side: 'debit',
          amountScaled: Number(amount),
          currencyCode,
          rateNum: Number(payableBookValue),
          rateDen: Number(amount),
          baseAmountScaled: Number(payableBookValue),
          partyId,
          description: 'تسویه بدهی خرید از محل پیش‌پرداخت قبلی',
        }, {
          accountCode: supplierAdvanceCode,
          side: 'credit',
          amountScaled: Number(amount),
          currencyCode,
          rateNum: Number(advanceBookValue),
          rateDen: Number(amount),
          baseAmountScaled: Number(advanceBookValue),
          partyId,
          description: 'مصرف پیش‌پرداخت تأمین‌کننده',
        });

        const fxDifference = payableBookValue - advanceBookValue;
        if (fxDifference > 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_gain'),
            'credit',
            Number(fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'سود تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        } else if (fxDifference < 0n) {
          lines.push(createBaseCurrencyLine(
            getMappedAccountCode(database, 'realized_fx_loss'),
            'debit',
            Number(-fxDifference),
            { currencyCode: baseCurrency, partyId, description: 'زیان تسعیر پیش‌پرداخت تأمین‌کننده' }
          ));
        }

        payable.nativeAmount -= amount;
        payable.baseAmount -= payableBookValue;
        advanceBalance.nativeScaled -= amount;
        advanceBalance.baseScaled -= advanceBookValue;
      }

      let remainingAdditionalPayable = capitalizedAdditionalCost;
      for (const payment of explicitPayments.filter((row) => row.source_type === 'money_location')) {
        const amount = BigInt(payment.amount_scaled || 0);
        const baseAmount = BigInt(payment.base_amount_scaled || 0);
        const currencyCode = String(payment.currency_code || '').toUpperCase();
        const location = database.prepare(`
          SELECT
            location.id,
            location.name,
            location.location_type AS locationType,
            location.currency_code AS currencyCode,
            location.account_id AS accountId,
            account.account_type AS accountType,
            account.is_postable AS isPostable,
            account.is_active AS isActive
          FROM money_locations AS location
          JOIN chart_of_accounts AS account ON account.id = location.account_id
          WHERE location.id = ?
            AND location.is_active = 1
            AND location.location_type IN ('cash', 'bank')
          LIMIT 1
        `).get(payment.money_location_id);

        if (
          !location
          || location.accountId !== payment.account_id
          || location.currencyCode !== currencyCode
          || location.accountType !== 'asset'
          || Number(location.isPostable) !== 1
          || Number(location.isActive) !== 1
        ) {
          throw new Error('محل پرداخت باید صندوق یا بانک فعال و دارای ارز معتبر باشد.');
        }

        if (amount === 0n) continue;
        const rateNum = Number(payment.exchange_rate_num);
        const rateDen = Number(payment.exchange_rate_den);
        if (
          !Number.isSafeInteger(rateNum)
          || !Number.isSafeInteger(rateDen)
          || rateNum <= 0
          || rateDen <= 0
          || baseAmount <= 0n
          || roundBigRatio(amount * BigInt(rateNum), BigInt(rateDen)) !== baseAmount
        ) {
          throw new Error(`نرخ و مبلغ پرداخت از محل «${location.name}» معتبر نیست.`);
        }

        const usageKey = `${location.id}:${currencyCode}`;
        const priorUsage = allocatedMoneyLocation.get(usageKey) || 0n;
        const available = getMoneyLocationBalance(database, location.id, currencyCode) - priorUsage;
        if (amount > available) {
          throw new Error(`موجودی محل «${location.name}» در ارز ${currencyCode} کافی نیست.`);
        }
        allocatedMoneyLocation.set(usageKey, priorUsage + amount);

        let remainingPaymentBase = baseAmount;
        for (const payable of outstandingPayables) {
          if (remainingPaymentBase <= 0n) break;
          if (payable.baseAmount <= 0n || payable.nativeAmount <= 0n) continue;

          const allocatedBase = remainingPaymentBase < payable.baseAmount
            ? remainingPaymentBase
            : payable.baseAmount;
          const nativeToSettle = allocatedBase === payable.baseAmount
            ? payable.nativeAmount
            : roundBigRatio(allocatedBase * payable.nativeAmount, payable.baseAmount);
          if (nativeToSettle <= 0n) continue;

          lines.push({
            accountCode: payableCode,
            side: 'debit',
            amountScaled: Number(nativeToSettle),
            currencyCode: payable.currencyCode,
            rateNum: Number(allocatedBase),
            rateDen: Number(nativeToSettle),
            baseAmountScaled: Number(allocatedBase),
            partyId,
            description: `تسویه بدهی خرید از محل ${location.name}`,
          });
          payable.nativeAmount -= nativeToSettle;
          payable.baseAmount -= allocatedBase;
          remainingPaymentBase -= allocatedBase;
        }

        const otherPayableToSettle = remainingPaymentBase < remainingAdditionalPayable
          ? remainingPaymentBase
          : remainingAdditionalPayable;
        if (otherPayableToSettle > 0n) {
          lines.push({
            accountCode: otherPayablesCode,
            side: 'debit',
            amountScaled: Number(otherPayableToSettle),
            currencyCode: baseCurrency,
            rateNum: 1,
            rateDen: 1,
            baseAmountScaled: Number(otherPayableToSettle),
            description: `تسویه هزینه‌های جانبی خرید از محل ${location.name}`,
          });
          remainingAdditionalPayable -= otherPayableToSettle;
          remainingPaymentBase -= otherPayableToSettle;
        }

        if (remainingPaymentBase > 0n) {
          throw new Error('مبلغ پرداخت از صندوق یا بانک از کل مانده قابل تسویه بیشتر است.');
        }

        lines.push({
          accountId: location.accountId,
          side: 'credit',
          amountScaled: Number(amount),
          currencyCode,
          rateNum,
          rateDen,
          baseAmountScaled: Number(baseAmount),
          moneyLocationId: location.id,
          description: `پرداخت خرید از ${location.locationType === 'cash' ? 'صندوق' : 'بانک'} «${location.name}»`,
        });
      }

      const remainingGoodsPayable = outstandingPayables.reduce(
        (sum, payable) => sum + payable.baseAmount,
        0n
      );
      if (!Number(document.has_outstanding_balance) && remainingGoodsPayable + remainingAdditionalPayable > 0n) {
        throw new Error('سند خرید بدون مانده باید تمام بدهی کالا و هزینه‌های جانبی را تسویه کند.');
      }
    } else {
    // محل پرداخت یک حساب دارایی است و ارز پرداخت می‌تواند با ارز فاکتور متفاوت باشد.
    const paymentAmount = BigInt(document.payment_amount_scaled || 0);
    const paymentBaseAmount = BigInt(document.payment_base_amount_scaled || 0);
    if (paymentAmount > 0n || paymentBaseAmount > 0n) {
      if (
        paymentAmount <= 0n ||
        paymentBaseAmount <= 0n ||
        paymentAmount > BigInt(Number.MAX_SAFE_INTEGER) ||
        paymentBaseAmount > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error('مبلغ پرداخت خرید برای ثبت حسابداری معتبر نیست.');
      }

      const paymentCurrency = String(document.payment_currency_code || '').toUpperCase();
      const paymentAccount = database.prepare(`
        SELECT id, code, name, account_type, is_postable, is_active
        FROM chart_of_accounts
        WHERE id = ?
        LIMIT 1
      `).get(document.payment_account_id);

      if (
        !paymentAccount ||
        paymentAccount.account_type !== 'asset' ||
        Number(paymentAccount.is_postable) !== 1 ||
        Number(paymentAccount.is_active) !== 1
      ) {
        throw new Error('حساب دارایی محل پرداخت انتخاب نشده یا قابل ثبت نیست.');
      }

      const paymentRateNum = Number(document.payment_exchange_rate_num);
      const paymentRateDen = Number(document.payment_exchange_rate_den);
      if (
        !Number.isSafeInteger(paymentRateNum) ||
        !Number.isSafeInteger(paymentRateDen) ||
        paymentRateNum <= 0 ||
        paymentRateDen <= 0 ||
        roundBigRatio(paymentAmount * BigInt(paymentRateNum), BigInt(paymentRateDen)) !== paymentBaseAmount
      ) {
        throw new Error('نرخ مؤثر ارز پرداخت با مبلغ ثبت‌شده مطابقت ندارد.');
      }

      const availableBalanceRow = database.prepare(`
        SELECT COALESCE(SUM(
          CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END
        ), 0) AS balanceScaled
        FROM journal_lines AS line
        JOIN journal_entries AS entry
          ON entry.id = line.journal_entry_id AND entry.status = 'posted'
        WHERE line.account_id = ? AND line.currency_code = ?
      `).get(paymentAccount.id, paymentCurrency);
      const availableBalance = BigInt(availableBalanceRow?.balanceScaled || 0);
      if (paymentAmount > availableBalance) {
        throw new Error(`موجودی حساب دارایی «${paymentAccount.name}» در ارز ${paymentCurrency} کافی نیست.`);
      }

      let remainingPaymentBase = paymentBaseAmount;
      for (const payable of outstandingPayables) {
        if (remainingPaymentBase <= 0n) break;

        const allocatedBase = remainingPaymentBase < payable.baseAmount
          ? remainingPaymentBase
          : payable.baseAmount;
        const nativeToSettle = allocatedBase === payable.baseAmount
          ? payable.nativeAmount
          : roundBigRatio(
              allocatedBase * payable.nativeAmount,
              payable.baseAmount
            );

        if (nativeToSettle <= 0n) continue;

        lines.push({
          accountCode: payableCode,
          side: 'debit',
          amountScaled: Number(nativeToSettle),
          currencyCode: payable.currencyCode,
          rateNum: Number(allocatedBase),
          rateDen: Number(nativeToSettle),
          baseAmountScaled: Number(allocatedBase),
          partyId,
          description: `تسویه بخشی از بدهی خرید به ارز ${payable.currencyCode}`,
        });

        remainingPaymentBase -= allocatedBase;
      }

      // پس از تسویه بدهی کالا، پرداخت باقیمانده هزینه‌های جانبی ثبت‌شده در سایر پرداختنی‌ها را تسویه می‌کند.
      const otherPayableToSettle = remainingPaymentBase < capitalizedAdditionalCost
        ? remainingPaymentBase
        : capitalizedAdditionalCost;
      if (otherPayableToSettle > 0n) {
        lines.push({
          accountCode: otherPayablesCode,
          side: 'debit',
          amountScaled: Number(otherPayableToSettle),
          currencyCode: baseCurrency,
          rateNum: 1,
          rateDen: 1,
          baseAmountScaled: Number(otherPayableToSettle),
          description: 'تسویه هزینه‌های جانبی خرید',
        });
        remainingPaymentBase -= otherPayableToSettle;
      }

      // پرداخت بیش از مجموع بدهی کالا و هزینه‌های جانبی، به‌عنوان پیش‌پرداخت جدید تأمین‌کننده ثبت می‌شود.
      if (remainingPaymentBase > 0n) {
        const advanceAmount = remainingPaymentBase === paymentBaseAmount
          ? paymentAmount
          : roundBigRatio(
              remainingPaymentBase * paymentAmount,
              paymentBaseAmount
            );
        if (advanceAmount <= 0n || advanceAmount > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error('مبلغ پیش‌پرداخت مازاد خرید معتبر نیست.');
        }

        lines.push({
          accountCode: supplierAdvanceCode,
          side: 'debit',
          amountScaled: Number(advanceAmount),
          currencyCode: paymentCurrency,
          rateNum: Number(remainingPaymentBase),
          rateDen: Number(advanceAmount),
          baseAmountScaled: Number(remainingPaymentBase),
          partyId,
          description: 'پیش‌پرداخت مازاد خرید',
        });
      }

      lines.push({
        accountId: paymentAccount.id,
        side: 'credit',
        amountScaled: Number(paymentAmount),
        currencyCode: paymentCurrency,
        rateNum: paymentRateNum,
        rateDen: paymentRateDen,
        baseAmountScaled: Number(paymentBaseAmount),
        description: `پرداخت خرید از حساب دارایی ${paymentAccount.name}`,
      });
    }
    }

    // پرداخت نقدی/بانکی هنگام ورود خرید؛ بدهی تأمین‌کننده فقط به اندازه مانده باقی می‌ماند.
    const paymentAmount = BigInt(document.payment_amount_scaled || 0);
    if (paymentAmount > 0n) {
      const paymentCurrency = String(document.payment_currency_code || '').toUpperCase();
      const invoiceCurrencies = [...totalsByCurrency.keys()];

      if (invoiceCurrencies.length !== 1 || invoiceCurrencies[0] !== paymentCurrency) {
        throw new Error('ارز پرداخت باید با تنها ارز فاکتور خرید یکسان باشد.');
      }

      const moneyLocation = database.prepare(`
        SELECT id, name, currency_code AS currencyCode, account_id AS accountId
        FROM money_locations
        WHERE id = ? AND is_active = 1
        LIMIT 1
      `).get(document.money_location_id);

      if (!moneyLocation) {
        throw new Error('صندوق یا حساب بانکی پرداخت انتخاب نشده یا فعال نیست.');
      }
      if (moneyLocation.currencyCode !== paymentCurrency) {
        throw new Error('ارز محل پرداخت با ارز فاکتور خرید یکسان نیست.');
      }

      const invoiceTotal = totalsByCurrency.get(paymentCurrency).nativeAmount;
      const supplierAdvanceCode = getMappedAccountCode(database, 'supplier_advances');
      const existingAdvance = getPartyMonetaryBalance(
        database,
        supplierAdvanceCode,
        partyId,
        paymentCurrency,
        'debit',
        document.document_date
      );
      const allocatedAdvance = existingAdvance.nativeScaled < invoiceTotal
        ? existingAdvance.nativeScaled
        : invoiceTotal;
      const payableAfterAdvance = invoiceTotal - allocatedAdvance;
      if (paymentAmount > payableAfterAdvance) {
        throw new Error('مبلغ پرداخت‌شده نمی‌تواند از مانده بدهی پس از کسر پیش‌پرداخت قبلی بیشتر باشد.');
      }

      const availableBalance = getMoneyLocationBalance(database, moneyLocation.id, paymentCurrency);
      if (paymentAmount > availableBalance) {
        throw new Error(
          `موجودی ${moneyLocation.name} کافی نیست. موجودی قابل استفاده: `
          + `${Number(availableBalance) / Number(VALUE_SCALE)} ${paymentCurrency}.`
        );
      }

      const paymentBaseAmount = roundRatio(
        paymentAmount * BigInt(totalsByCurrency.get(paymentCurrency).baseCost),
        invoiceTotal
      );
      const payableBaseAmount = roundRatio(
        paymentAmount * BigInt(totalsByCurrency.get(paymentCurrency).baseCost),
        invoiceTotal
      );
      if (
        paymentBaseAmount <= 0n ||
        paymentBaseAmount > BigInt(Number.MAX_SAFE_INTEGER) ||
        paymentAmount > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error('معادل حسابداری مبلغ پرداخت‌شده معتبر نیست.');
      }

      lines.push({
        accountId: moneyLocation.accountId,
        side: 'credit',
        amountScaled: Number(paymentAmount),
        currencyCode: paymentCurrency,
        rateNum: Number(paymentBaseAmount),
        rateDen: Number(paymentAmount),
        baseAmountScaled: Number(paymentBaseAmount),
        moneyLocationId: moneyLocation.id,
        description: `پرداخت خرید از ${moneyLocation.name}`,
      }, {
        accountCode: payableCode,
        side: 'debit',
        amountScaled: Number(paymentAmount),
        currencyCode: paymentCurrency,
        rateNum: Number(payableBaseAmount),
        rateDen: Number(paymentAmount),
        baseAmountScaled: Number(payableBaseAmount),
        partyId,
        description: 'تسویه بخشی از بدهی خرید',
      });
    }

    lines.unshift(createBaseCurrencyLine(
      inventoryCode,
      'debit',
      Number(totalInventoryBaseCost),
      { currencyCode: baseCurrency, description: 'افزایش موجودی به بهای خرید و هزینه‌های جانبی سرمایه‌ای' }
    ));

    return createJournalEntry(database, actor, {
      entryDate: document.document_date,
      memo: `ثبت خرید انبار ${document.document_number}`,
      sourceType: 'inventory_document',
      sourceId: document.id,
      eventType: 'inventory.purchase',
      lines,
    });
  }

  const total = validatedItems.reduce((sum, item) => {
    const quantity = BigInt(item.base_quantity_scaled);
    const unitCost = BigInt(item.unitCostScaled);
    return sum + ((quantity * unitCost + VALUE_SCALE / 2n) / VALUE_SCALE);
  }, 0n);

  if (total <= 0n || total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('ارزش موجودی این سند برای ثبت حسابداری معتبر نیست.');
  }

  let creditCode;
  let partyId = null;
  let eventType;
  let memo;

  if (document.document_type === 'opening') {
    creditCode = getMappedAccountCode(database, 'opening_balance_clearing');
    eventType = 'inventory.opening';
    memo = `ثبت موجودی اولیه ${document.document_number}`;
  } else if (document.document_type === 'sales_return') {
    // این سند فقط بهای موجودی را بازمی‌گرداند؛ برگشت درآمد و تسویه مشتری
    // هنوز باید با سند برگشت فروش متصل به فاکتور اصلی تکمیل شود.
    creditCode = getMappedAccountCode(database, 'cost_of_goods_sold');
    partyId = resolvePartyId(database, document.party_id, document.source_party_name, 'customer');
    eventType = 'inventory.sales_return_cost';
    memo = `بازگشت بهای موجودی از برگشت فروش ${document.document_number}`;
  } else {
    creditCode = getMappedAccountCode(database, 'inventory_adjustment_gain');
    eventType = 'inventory.other_receipt';
    memo = `ورود متفرقه موجودی ${document.document_number}`;
  }

  const amount = Number(total);
  return createJournalEntry(database, actor, {
    entryDate: document.document_date,
    memo,
    sourceType: 'inventory_document',
    sourceId: document.id,
    eventType,
    lines: [
      createBaseCurrencyLine(inventoryCode, 'debit', amount, { currencyCode: baseCurrency, description: 'افزایش ارزش موجودی' }),
      createBaseCurrencyLine(creditCode, 'credit', amount, { currencyCode: baseCurrency, partyId, description: 'طرف بستانکار سند انبار' }),
    ],
  });
}

function postSalesDocumentAccounting(database, actor, document) {
  const baseCurrency = getBaseCurrency(database);
  const receivableCode = getMappedAccountCode(database, 'receivables');
  const revenueCode = getMappedAccountCode(database, 'sales_revenue');
  const cogsCode = getMappedAccountCode(database, 'cost_of_goods_sold');
  const inventoryCode = getMappedAccountCode(database, 'inventory');

  const partyId = resolvePartyId(
    database,
    document.party_id,
    document.source_party_name,
    'customer'
  ) || (!document.source_party_name ? 'system-party-public-customer' : null);

  const saleItems = database.prepare(`
    SELECT id, line_number, quantity_scaled, unit_price_scaled,
      currency_code, exchange_rate_num, exchange_rate_den
    FROM inventory_document_items
    WHERE document_id = ?
    ORDER BY line_number ASC
  `).all(document.id);

  const lines = [];
  const salesTotalsByCurrency = new Map();

  for (const item of saleItems) {
    const quantity = BigInt(item.quantity_scaled);
    const unitPrice = BigInt(item.unit_price_scaled);
    const nativeAmount = (quantity * unitPrice + VALUE_SCALE / 2n) / VALUE_SCALE;

    if (nativeAmount === 0n) continue;
    if (nativeAmount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`مبلغ ردیف ${item.line_number} فروش خارج از محدوده مجاز است.`);

    const rateNum = Number(item.exchange_rate_num);
    const rateDen = Number(item.exchange_rate_den);
    const currencyCode = String(item.currency_code || baseCurrency).toUpperCase();
    const baseAmount = roundRatio(nativeAmount * BigInt(rateNum), BigInt(rateDen));
    const currencyTotals = salesTotalsByCurrency.get(currencyCode) || {
      nativeAmount: 0n,
      baseAmount: 0n,
    };
    currencyTotals.nativeAmount += nativeAmount;
    currencyTotals.baseAmount += BigInt(baseAmount);
    salesTotalsByCurrency.set(currencyCode, currencyTotals);

    lines.push({
      accountCode: receivableCode,
      side: 'debit',
      amountScaled: Number(nativeAmount),
      currencyCode,
      rateNum,
      rateDen,
      baseAmountScaled: baseAmount,
      partyId,
      description: `مطالبه فروش ردیف ${item.line_number}`,
    }, {
      accountCode: revenueCode,
      side: 'credit',
      amountScaled: Number(nativeAmount),
      currencyCode,
      rateNum,
      rateDen,
      baseAmountScaled: baseAmount,
      partyId,
      description: `درآمد فروش ردیف ${item.line_number}`,
    });
  }

  // پیش‌دریافت مشتری، در صورت یکسان بودن ارز، هنگام ثبت فاکتور فروش مصرف می‌شود.
  if (partyId) {
    const customerAdvanceCode = getMappedAccountCode(database, 'customer_advances');

    for (const [currencyCode, totals] of salesTotalsByCurrency) {
      const advance = getPartyMonetaryBalance(
        database,
        customerAdvanceCode,
        partyId,
        currencyCode,
        'credit',
        document.document_date
      );
      const allocatedNative = totals.nativeAmount < advance.nativeScaled
        ? totals.nativeAmount
        : advance.nativeScaled;

      if (allocatedNative <= 0n) continue;

      const advanceBookValue = roundRatio(
        advance.baseScaled * allocatedNative,
        advance.nativeScaled
      );
      const receivableBookValue = roundRatio(
        totals.baseAmount * allocatedNative,
        totals.nativeAmount
      );

      lines.push({
        accountCode: customerAdvanceCode,
        side: 'debit',
        amountScaled: Number(allocatedNative),
        currencyCode,
        rateNum: advanceBookValue,
        rateDen: Number(allocatedNative),
        baseAmountScaled: advanceBookValue,
        partyId,
        description: 'کاهش پیش‌دریافت مشتری بابت فاکتور فروش',
      }, {
        accountCode: receivableCode,
        side: 'credit',
        amountScaled: Number(allocatedNative),
        currencyCode,
        rateNum: receivableBookValue,
        rateDen: Number(allocatedNative),
        baseAmountScaled: receivableBookValue,
        partyId,
        description: 'تخصیص پیش‌دریافت به مطالبات فروش',
      });

      const fxDifference = receivableBookValue - advanceBookValue;
      if (fxDifference > 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, 'realized_fx_loss'),
          'debit',
          fxDifference,
          { currencyCode: baseCurrency, partyId, description: 'زیان تسعیر پیش‌دریافت مشتری' }
        ));
      } else if (fxDifference < 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, 'realized_fx_gain'),
          'credit',
          Math.abs(fxDifference),
          { currencyCode: baseCurrency, partyId, description: 'سود تسعیر پیش‌دریافت مشتری' }
        ));
      }
    }
  }

  const cogsRows = database.prepare(`
    SELECT
      layer.valuation_currency_code AS currencyCode,
      SUM(allocation.allocated_cost_scaled) AS totalCostScaled
    FROM inventory_fifo_allocations AS allocation
    JOIN inventory_movements AS movement
      ON movement.id = allocation.outbound_movement_id
    JOIN inventory_cost_layers AS layer
      ON layer.id = allocation.cost_layer_id
    WHERE movement.document_id = ?
    GROUP BY layer.valuation_currency_code
  `).all(document.id);

  for (const row of cogsRows) {
    const amount = Number(row.totalCostScaled);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('جمع بهای تمام‌شده فروش معتبر نیست.');
    if (amount === 0) continue;

    lines.push(
      createBaseCurrencyLine(cogsCode, 'debit', amount, {
        currencyCode: row.currencyCode,
        description: 'بهای تمام‌شده کالای فروش‌رفته',
      }),
      createBaseCurrencyLine(inventoryCode, 'credit', amount, {
        currencyCode: row.currencyCode,
        description: 'کاهش ارزش موجودی کالا',
      })
    );
  }

  const usableLines = lines.filter(Boolean);
  if (usableLines.length < 2) throw new Error('فاکتور فروش نه مبلغ فروش دارد و نه بهای تمام‌شده قابل ثبت.');

  return createJournalEntry(database, actor, {
    entryDate: document.document_date,
    memo: `ثبت فروش ${document.document_number}`,
    sourceType: 'sales_document',
    sourceId: document.id,
    eventType: 'sales.invoice',
    lines: usableLines,
  });
}

function getAccountBalances(database) {
  const rows = database.prepare(`
    SELECT
      account.id,
      account.code,
      account.name,
      account.account_type AS accountType,
      account.normal_side AS normalSide,
      account.parent_id AS parentId,
      parent.code AS parentCode,
      account.is_postable AS isPostable,
      account.is_system AS isSystem,
      account.is_active AS isActive,
      COALESCE(SUM(
        CASE
          WHEN entry.status <> 'posted' OR entry.id IS NULL THEN 0
          WHEN line.side = 'debit' THEN line.base_amount_scaled
          ELSE -line.base_amount_scaled
        END
      ), 0) AS rawBalanceBaseScaled
    FROM chart_of_accounts AS account
    LEFT JOIN chart_of_accounts AS parent ON parent.id = account.parent_id
    LEFT JOIN journal_lines AS line ON line.account_id = account.id
    LEFT JOIN journal_entries AS entry
      ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    GROUP BY account.id
    ORDER BY account.code ASC
  `).all();

  const rawBalances = new Map(rows.map((row) => [row.id, BigInt(row.rawBalanceBaseScaled || 0)]));

  // مانده گروه‌ها از جمع حساب‌های فرزند به دست می‌آید؛ برای حساب‌های
  // دارای ماهیت بستانکار (مانند استهلاک انباشته) علامت درست حفظ می‌شود.
  for (const row of rows) {
    let parentId = row.parentId;
    const visited = new Set();
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      rawBalances.set(parentId, (rawBalances.get(parentId) || 0n) + BigInt(row.rawBalanceBaseScaled || 0));
      parentId = rows.find((item) => item.id === parentId)?.parentId || null;
    }
  }

  return rows.map((row) => {
    const raw = rawBalances.get(row.id) || 0n;
    const normalBalance = row.normalSide === 'debit' ? raw : -raw;
    const balanceBaseScaled = Number(normalBalance);

    return {
      ...row,
      balanceBaseScaled,
      balanceBase: balanceBaseScaled / Number(VALUE_SCALE),
      isPostable: Number(row.isPostable) === 1,
      isSystem: Number(row.isSystem) === 1,
      isActive: Number(row.isActive) === 1,
    };
  });
}

function getAccounts(database, actor) {
  if (actor.role !== 'admin') {
    const allowed = database.prepare(`SELECT 1 FROM user_permissions WHERE user_id = ? AND permission_key IN ('finance.accounts.view', 'finance.accounts.manage', 'finance.transactions.create') LIMIT 1`).get(actor.id);
    if (!allowed) throw new Error('برای مشاهده سرفصل‌های مالی مجوز لازم را نداری.');
  }
  return getAccountBalances(database);
}

function getOverview(database, actor) {
  assertPermission(database, actor, 'finance.overview.view');

  const baseCurrencyCode = getBaseCurrency(database);
  const today = getLocalDate();
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const balanceForCode = (code, debitIsPositive = true) => {
    const row = database.prepare(`
      SELECT COALESCE(SUM(
        CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END
      ), 0) AS value
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE account.code = ? AND entry.status = 'posted'
    `).get(code);
    const value = Number(row?.value || 0);
    return debitIsPositive ? value : -value;
  };

  const sumAccountType = (type, startDate = null) => {
    const condition = startDate ? 'AND entry.entry_date >= ?' : '';
    const params = startDate ? [type, startDate] : [type];
    const row = database.prepare(`
      SELECT COALESCE(SUM(
        CASE
          WHEN account.account_type = 'revenue' AND line.side = 'credit' THEN line.base_amount_scaled
          WHEN account.account_type = 'revenue' AND line.side = 'debit' THEN -line.base_amount_scaled
          WHEN account.account_type = 'expense' AND line.side = 'debit' THEN line.base_amount_scaled
          WHEN account.account_type = 'expense' AND line.side = 'credit' THEN -line.base_amount_scaled
          ELSE 0
        END
      ), 0) AS value
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      WHERE account.account_type = ? AND entry.status = 'posted' ${condition}
    `).get(...params);
    return Number(row?.value || 0);
  };

  const cashBank = database.prepare(`
    SELECT COALESCE(SUM(
      CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END
    ), 0) AS value
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    WHERE account.code IN ('1101', '1102') AND entry.status = 'posted'
  `).get();

  const receivables = balanceForCode('1104');
  const inventory = balanceForCode('1105');
  const payables = Math.max(0, balanceForCode('2101', false));
  const revenue = sumAccountType('revenue', yearStart);
  const expenses = sumAccountType('expense', yearStart);
  const assetsRow = database.prepare(`
    SELECT COALESCE(SUM(
      CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END
    ), 0) AS value
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    WHERE account.account_type = 'asset' AND entry.status = 'posted'
  `).get();
  const liabilitiesRow = database.prepare(`
    SELECT COALESCE(SUM(
      CASE WHEN line.side = 'credit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END
    ), 0) AS value
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    WHERE account.account_type = 'liability' AND entry.status = 'posted'
  `).get();

  return {
    baseCurrencyCode,
    asOfDate: today,
    moneyAvailableBase: Number(cashBank?.value || 0) / Number(VALUE_SCALE),
    receivablesBase: receivables / Number(VALUE_SCALE),
    payablesBase: payables / Number(VALUE_SCALE),
    inventoryValueBase: inventory / Number(VALUE_SCALE),
    assetsBase: Number(assetsRow?.value || 0) / Number(VALUE_SCALE),
    liabilitiesBase: Number(liabilitiesRow?.value || 0) / Number(VALUE_SCALE),
    yearRevenueBase: revenue / Number(VALUE_SCALE),
    yearExpensesBase: expenses / Number(VALUE_SCALE),
    yearProfitBase: (revenue - expenses) / Number(VALUE_SCALE),
    yearStart,
  };
}

function getMoneyLocations(database, actor) {
  if (actor.role !== 'admin') {
    const allowed = database.prepare(`SELECT 1 FROM user_permissions WHERE user_id = ? AND permission_key IN ('finance.money.view', 'finance.money.manage', 'finance.transactions.create') LIMIT 1`).get(actor.id);
    if (!allowed) throw new Error('برای مشاهده صندوق‌ها و بانک‌ها مجوز لازم را نداری.');
  }
  return database.prepare(`
    SELECT
      location.id,
      location.name,
      location.location_type AS locationType,
      location.currency_code AS currencyCode,
      currency.name AS currencyName,
      currency.symbol AS currencySymbol,
      account.code AS accountCode,
      location.bank_name AS bankName,
      location.account_reference AS accountReference,
      location.notes,
      location.is_active AS isActive,
      COALESCE(SUM(CASE
        WHEN entry.status <> 'posted' OR entry.id IS NULL THEN 0
        WHEN line.side = 'debit' THEN line.amount_scaled
        ELSE -line.amount_scaled
      END), 0) AS balanceScaled,
      COALESCE(SUM(CASE
        WHEN entry.status <> 'posted' OR entry.id IS NULL THEN 0
        WHEN line.side = 'debit' THEN line.base_amount_scaled
        ELSE -line.base_amount_scaled
      END), 0) AS balanceBaseScaled
    FROM money_locations AS location
    JOIN currencies AS currency ON currency.code = location.currency_code
    JOIN chart_of_accounts AS account ON account.id = location.account_id
    LEFT JOIN journal_lines AS line ON line.money_location_id = location.id
    LEFT JOIN journal_entries AS entry ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    GROUP BY location.id
    ORDER BY location.location_type, location.name
  `).all().map((row) => ({
    ...row,
    isActive: Number(row.isActive) === 1,
    balanceScaled: Number(row.balanceScaled || 0),
    balance: Number(row.balanceScaled || 0) / Number(VALUE_SCALE),
    balanceBaseScaled: Number(row.balanceBaseScaled || 0),
    balanceBase: Number(row.balanceBaseScaled || 0) / Number(VALUE_SCALE),
  }));
}

function getJournalEntries(database, actor, filters = {}) {
  assertPermission(database, actor, 'finance.journal.view');

  const limit = Number(filters.limit ?? 100);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error('تعداد اسناد درخواستی معتبر نیست.');

  return database.prepare(`
    SELECT
      entry.id,
      entry.entry_number AS entryNumber,
      entry.entry_date AS entryDate,
      entry.memo,
      entry.source_type AS sourceType,
      entry.source_id AS sourceId,
      entry.event_type AS eventType,
      entry.reversal_of_entry_id AS reversalOfEntryId,
      EXISTS (
        SELECT 1 FROM journal_entries AS reversal
        WHERE reversal.reversal_of_entry_id = entry.id
      ) AS isReversed,
      entry.total_debit_base_scaled AS totalBaseScaled,
      entry.created_at AS createdAt,
      user.display_name AS createdBy
    FROM journal_entries AS entry
    JOIN users AS user ON user.id = entry.created_by_user_id
    WHERE entry.status = 'posted'
    ORDER BY entry.entry_date DESC, entry.created_at DESC
    LIMIT ?
  `).all(limit).map((row) => ({
    ...row,
    totalBaseScaled: Number(row.totalBaseScaled),
    totalBase: Number(row.totalBaseScaled) / Number(VALUE_SCALE),
    isReversal: Boolean(row.reversalOfEntryId),
    isReversed: Boolean(row.isReversed),
  }));
}

function reverseJournalEntry(database, actor, entryId, reason = '') {
  assertPermission(database, actor, 'finance.journal.reverse');
  const normalizedReason = String(reason || '').trim().slice(0, 300);
  if (!normalizedReason) throw new Error('علت برگشت سند را وارد کن.');

  database.exec('BEGIN IMMEDIATE');
  try {
    const original = database.prepare(`
      SELECT
        id,
        entry_number AS entryNumber,
        entry_date AS entryDate,
        loan_due_date AS loanDueDate,
        loan_id AS loanId,
        source_type AS sourceType
      FROM journal_entries
      WHERE id = ? AND status = 'posted' AND reversal_of_entry_id IS NULL
      LIMIT 1
    `).get(entryId);
    if (!original) throw new Error('سند قابل برگشت پیدا نشد.');
    if (original.sourceType !== 'financial_voucher') {
      throw new Error('این سند به یک عملیات خرید، فروش یا انبار متصل است؛ برای جلوگیری از ناهماهنگی موجودی و حسابداری، باید از مسیر اصلاح سند اصلی برگشت داده شود.');
    }

    const existingReversal = database.prepare(`
      SELECT id, entry_number AS entryNumber
      FROM journal_entries
      WHERE reversal_of_entry_id = ?
      LIMIT 1
    `).get(original.id);
    if (existingReversal) throw new Error('این سند قبلاً برگشت داده شده است.');

    const originalLines = database.prepare(`
      SELECT account_id AS accountId, side, amount_scaled AS amountScaled,
        currency_code AS currencyCode, rate_num AS rateNum,
        rate_den AS rateDen, base_amount_scaled AS baseAmountScaled,
        party_id AS partyId, money_location_id AS moneyLocationId, description
      FROM journal_lines
      WHERE journal_entry_id = ?
      ORDER BY line_number ASC
    `).all(original.id);

    const reversalLines = originalLines.map((line) => ({
      ...line,
      side: line.side === 'debit' ? 'credit' : 'debit',
      description: line.description ? `برگشت: ${line.description}` : 'برگشت سند',
    }));

    const result = createJournalEntry(database, actor, {
      entryDate: getLocalDate(),
      loanDueDate: original.loanDueDate,
      loanId: original.loanId,
      memo: `برگشت سند ${original.entryNumber}: ${normalizedReason}`,
      sourceType: 'journal_reversal',
      sourceId: original.id,
      eventType: 'journal.reverse',
      reversalOfEntryId: original.id,
      lines: reversalLines,
    });

    database.exec('COMMIT');
    return { ...result, reversedEntryNumber: original.entryNumber };
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}

function getAccountLedger(database, actor, accountId) {
  assertPermission(database, actor, 'finance.journal.view');

  const account = database.prepare(`
    SELECT id, code, name, normal_side
    FROM chart_of_accounts WHERE id = ? LIMIT 1
  `).get(accountId);
  if (!account) throw new Error('حساب موردنظر پیدا نشد.');

  return {
    account,
    transactions: database.prepare(`
      SELECT
        entry.id AS journalEntryId,
        entry.entry_number AS entryNumber,
        entry.entry_date AS entryDate,
        entry.memo,
        line.side,
        line.amount_scaled AS amountScaled,
        line.currency_code AS currencyCode,
        line.rate_num AS rateNum,
        line.rate_den AS rateDen,
        line.base_amount_scaled AS baseAmountScaled,
        party.name AS partyName,
        location.name AS moneyLocationName,
        line.description
      FROM journal_lines AS line
      JOIN journal_entries AS entry ON entry.id = line.journal_entry_id
      LEFT JOIN parties AS party ON party.id = line.party_id
      LEFT JOIN money_locations AS location ON location.id = line.money_location_id
      WHERE line.account_id = ? AND entry.status = 'posted'
      ORDER BY entry.entry_date DESC, entry.created_at DESC, line.line_number ASC
      LIMIT 300
    `).all(accountId).map((row) => ({
      ...row,
      amountScaled: Number(row.amountScaled),
      baseAmountScaled: Number(row.baseAmountScaled),
      rateNum: Number(row.rateNum),
      rateDen: Number(row.rateDen),
      amount: Number(row.amountScaled) / Number(VALUE_SCALE),
      baseAmount: Number(row.baseAmountScaled) / Number(VALUE_SCALE),
    })),
  };
}

function createMoneyLocation(database, actor, input) {
  assertPermission(database, actor, 'finance.money.manage');
  if (!input || typeof input !== 'object') throw new Error('اطلاعات صندوق یا بانک معتبر نیست.');

  const name = String(input.name || '').trim();
  const type = input.locationType;
  const currencyCode = String(input.currencyCode || '').trim().toUpperCase();
  if (!name || name.length > 100) throw new Error('نام محل نگهداری پول باید بین ۱ تا ۱۰۰ نویسه باشد.');
  if (!['cash', 'bank'].includes(type)) throw new Error('نوع محل نگهداری پول معتبر نیست.');
  const currency = database.prepare(`SELECT code FROM currencies WHERE code = ? AND is_active = 1`).get(currencyCode);
  if (!currency) throw new Error('ارز انتخاب‌شده فعال یا معتبر نیست.');
  if (type === 'bank' && !String(input.bankName || '').trim()) throw new Error('نام بانک را وارد کن.');

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const accountCode = type === 'cash' ? '1101' : '1102';
  database.exec('BEGIN IMMEDIATE');
  try {
    const account = getAccount(database, accountCode);
    database.prepare(`
      INSERT INTO money_locations (
        id, name, location_type, account_id, currency_code,
        bank_name, account_reference, notes, is_active, created_at, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id, name, type, account.id, currencyCode,
      type === 'bank' ? String(input.bankName || '').trim() : null,
      String(input.accountReference || '').trim() || null,
      String(input.notes || '').trim() || null,
      createdAt,
      actor.id
    );
    writeAccountingAudit(database, actor, 'accounting.money_location.created', id, { name, type, currencyCode }, createdAt);
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
  return { id, name, locationType: type, currencyCode };
}

function createCustomAccount(database, actor, input) {
  assertPermission(database, actor, 'finance.accounts.manage');
  if (!input || typeof input !== 'object') throw new Error('اطلاعات حساب معتبر نیست.');

  const type = input.accountType;
  const name = String(input.name || '').trim();
  if (!['income', 'expense'].includes(type)) throw new Error('فقط افزودن سرفصل درآمد یا هزینه مجاز است.');
  if (!name || name.length > 100) throw new Error('نام حساب باید بین ۱ تا ۱۰۰ نویسه باشد.');

  const parentCode = type === 'income' ? '4200' : '5200';
  const accountType = type === 'income' ? 'revenue' : 'expense';
  const normalSide = type === 'income' ? 'credit' : 'debit';
  const prefix = type === 'income' ? '42' : '52';
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  database.exec('BEGIN IMMEDIATE');
  try {
    const current = database.prepare(`
      SELECT MAX(CAST(SUBSTR(code, 3) AS INTEGER)) AS maximum
      FROM chart_of_accounts WHERE code LIKE ?
    `).get(`${prefix}%`);
    const nextCode = `${prefix}${String(Number(current?.maximum || 0) + 1).padStart(4, '0')}`;
    const parent = database.prepare(`SELECT id FROM chart_of_accounts WHERE code = ? AND is_active = 1 LIMIT 1`).get(parentCode);
    if (!parent) throw new Error('گروه اصلی سرفصل انتخاب‌شده پیدا نشد.');
    database.prepare(`
      INSERT INTO chart_of_accounts (
        id, code, name, account_type, normal_side, parent_id,
        is_postable, is_system, system_key, is_active, created_at, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, NULL, 1, ?, ?)
    `).run(id, nextCode, name, accountType, normalSide, parent.id, now, actor.id);
    writeAccountingAudit(database, actor, 'accounting.account.created', id, { code: nextCode, name, type }, now);
    database.exec('COMMIT');
    return { id, code: nextCode, name, accountType };
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}

function updateCustomAccount(database, actor, accountId, input) {
  assertPermission(database, actor, 'finance.accounts.manage');
  const name = String(input?.name || '').trim();
  if (!name || name.length > 100) throw new Error('نام حساب معتبر نیست.');

  const account = database.prepare(`
    SELECT id, code, is_system, account_type
    FROM chart_of_accounts WHERE id = ? LIMIT 1
  `).get(accountId);
  if (!account || Number(account.is_system) === 1 || !['revenue', 'expense'].includes(account.account_type)) {
    throw new Error('فقط حساب درآمد یا هزینه‌ای که خودت ساخته‌ای قابل ویرایش است.');
  }

  const now = new Date().toISOString();
  database.exec('BEGIN IMMEDIATE');
  try {
    database.prepare(`UPDATE chart_of_accounts SET name = ? WHERE id = ?`).run(name, accountId);
    writeAccountingAudit(database, actor, 'accounting.account.renamed', accountId, { code: account.code, name }, now);
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
  return { id: accountId, name };
}

function createFinancialVoucher(database, actor, input) {
  assertPermission(database, actor, 'finance.transactions.create');
  if (!input || typeof input !== 'object') throw new Error('اطلاعات تراکنش معتبر نیست.');

  const type = input.transactionType;
  const allowedTypes = new Set([
    'income', 'expense', 'customer_receipt', 'supplier_payment',
    'customer_advance', 'supplier_advance', 'loan_received', 'loan_given',
    'loan_repayment_received', 'loan_repayment_made',
    'transfer', 'owner_contribution', 'owner_withdrawal',
  ]);
  if (!allowedTypes.has(type)) throw new Error('نوع تراکنش مالی معتبر نیست.');

  const entryDate = validateDate(input.entryDate);
  const isLoanOrigination = ['loan_received', 'loan_given'].includes(type);
  const dueDate = isLoanOrigination ? validateDate(input.dueDate) : null;
  if (dueDate && dueDate < entryDate) {
    throw new Error('تاریخ سررسید قرض نمی‌تواند پیش از تاریخ دریافت یا پرداخت آن باشد.');
  }
  let loanDueDateForEntry = dueDate;
  let loanIdForEntry = isLoanOrigination ? crypto.randomUUID() : null;
  const memo = String(input.memo || '').trim();
  if (!memo || memo.length > 300) throw new Error('شرح تراکنش را وارد کن.');
  const amountScaled = parseScaledAmount(input.amount, 'مبلغ');

  // کنترل موجودی و ثبت سند باید در یک تراکنش قفل‌شده انجام شود تا دو
  // درخواست هم‌زمان نتوانند هر دو از یک مانده واحد برداشت کنند.
  database.exec('BEGIN IMMEDIATE');
  try {
    const sourceLocation = database.prepare(`
    SELECT location.id, location.name, location.currency_code AS currencyCode,
      location.account_id AS accountId, account.code AS accountCode
    FROM money_locations AS location
    JOIN chart_of_accounts AS account ON account.id = location.account_id
    WHERE location.id = ? AND location.is_active = 1
    LIMIT 1
  `).get(input.moneyLocationId);
    if (!sourceLocation) throw new Error('صندوق یا حساب بانکی فعال انتخاب نشده است.');

    const requiresAvailableFunds = [
      'expense', 'supplier_payment', 'supplier_advance', 'loan_given',
      'loan_repayment_made', 'transfer', 'owner_withdrawal',
    ].includes(type);
    if (requiresAvailableFunds) {
      const availableBalance = getMoneyLocationBalance(
        database,
        sourceLocation.id,
        sourceLocation.currencyCode
      );
      if (BigInt(amountScaled) > availableBalance) {
        throw new Error(
          `موجودی ${sourceLocation.name} کافی نیست. موجودی قابل استفاده: `
          + `${Number(availableBalance) / Number(VALUE_SCALE)} ${sourceLocation.currencyCode}.`
        );
      }
    }

    const baseCurrency = getBaseCurrency(database);
    const rate = getExchangeRate(database, sourceLocation.currencyCode, baseCurrency, entryDate);
    const baseAmountScaled = roundRatio(BigInt(amountScaled) * BigInt(rate.rateNum), BigInt(rate.rateDen));

    const moneyLine = (side, location, details = {}) => ({
      accountId: location.accountId,
      side,
      amountScaled,
      currencyCode: location.currencyCode,
      rateNum: rate.rateNum,
      rateDen: rate.rateDen,
      baseAmountScaled,
      partyId: details.partyId || null,
      moneyLocationId: location.id,
      description: details.description || null,
    });

    let lines;
    let sourceType = 'financial_voucher';
    let eventType = type;

    if (type === 'transfer') {
      const destination = database.prepare(`
      SELECT location.id, location.name, location.currency_code AS currencyCode,
        location.account_id AS accountId, account.code AS accountCode
      FROM money_locations AS location
      JOIN chart_of_accounts AS account ON account.id = location.account_id
      WHERE location.id = ? AND location.is_active = 1
      LIMIT 1
    `).get(input.destinationMoneyLocationId);

      if (!destination || destination.id === sourceLocation.id) throw new Error('مقصد انتقال وجه معتبر نیست.');
      if (destination.currencyCode !== sourceLocation.currencyCode) {
        throw new Error('انتقال مستقیم میان دو ارز متفاوت فعلاً پشتیبانی نمی‌شود؛ ابتدا تبدیل ارز را به‌عنوان عملیات جداگانه ثبت کن.');
      }

      lines = [moneyLine('debit', destination, { description: 'ورود وجه به مقصد' }), moneyLine('credit', sourceLocation, { description: 'خروج وجه از مبدأ' })];
    } else if (type === 'income' || type === 'expense') {
      const account = database.prepare(`
      SELECT id, code, account_type, is_postable, is_active
      FROM chart_of_accounts WHERE id = ? LIMIT 1
    `).get(input.categoryAccountId);
      const expectedType = type === 'income' ? 'revenue' : 'expense';
      const expectedPrefix = type === 'income' ? '42' : '52';
      if (!account || account.account_type !== expectedType || !account.code.startsWith(expectedPrefix) || Number(account.is_postable) !== 1 || Number(account.is_active) !== 1) {
        throw new Error('سرفصل درآمد یا هزینه انتخاب‌شده معتبر نیست.');
      }

      const partyId = resolveAnyActivePartyId(database, input.partyId);
      lines = type === 'income'
        ? [
            moneyLine('debit', sourceLocation, { partyId, description: 'دریافت درآمد' }),
            {
              accountId: account.id, side: 'credit', amountScaled,
              currencyCode: sourceLocation.currencyCode,
              rateNum: rate.rateNum, rateDen: rate.rateDen, baseAmountScaled,
              partyId, description: memo,
            },
          ]
        : [
            {
              accountId: account.id, side: 'debit', amountScaled,
              currencyCode: sourceLocation.currencyCode,
              rateNum: rate.rateNum, rateDen: rate.rateDen, baseAmountScaled,
              partyId, description: memo,
            },
            moneyLine('credit', sourceLocation, { partyId, description: 'پرداخت هزینه' }),
          ];
    } else if (type === 'customer_receipt') {
      const partyId = resolvePartyId(database, input.partyId, null, 'customer');
      if (!partyId) throw new Error('مشتری را انتخاب کن.');

      const receivableCode = getMappedAccountCode(database, 'receivables');
      const outstanding = getPartyMonetaryBalance(
        database, receivableCode, partyId, sourceLocation.currencyCode, 'debit', entryDate
      );
      const allocatedNative = amountScaled < outstanding.nativeScaled
        ? BigInt(amountScaled)
        : outstanding.nativeScaled;
      const excessNative = BigInt(amountScaled) - allocatedNative;
      if (excessNative > 0n && input.confirmExcessAdvance !== true) {
        throw new Error('مبلغ دریافتی بیش از طلب مشتری است؛ ثبت مبلغ اضافه به‌عنوان پیش‌دریافت را تأیید کن.');
      }
      const carryingBase = allocatedNative > 0n && outstanding.nativeScaled > 0n
        ? roundRatio(outstanding.baseScaled * allocatedNative, outstanding.nativeScaled)
        : 0;
      const excessBase = excessNative > 0n
        ? roundRatio(excessNative * BigInt(rate.rateNum), BigInt(rate.rateDen))
        : 0;

      lines = [moneyLine('debit', sourceLocation, { partyId, description: 'دریافت وجه از مشتری' })];
      if (allocatedNative > 0n && carryingBase > 0) {
        lines.push({
          accountCode: receivableCode,
          side: 'credit',
          amountScaled: Number(allocatedNative),
          currencyCode: sourceLocation.currencyCode,
          rateNum: carryingBase,
          rateDen: Number(allocatedNative),
          baseAmountScaled: carryingBase,
          partyId,
          description: 'کاهش مطالبات مشتری به ارزش دفتری',
        });
      }
      if (excessNative > 0n) {
        lines.push({
          accountCode: getMappedAccountCode(database, 'customer_advances'),
          side: 'credit',
          amountScaled: Number(excessNative),
          currencyCode: sourceLocation.currencyCode,
          rateNum: rate.rateNum,
          rateDen: rate.rateDen,
          baseAmountScaled: excessBase,
          partyId,
          description: 'پیش‌دریافت اضافی از مشتری',
        });
      }

      const fxDifference = baseAmountScaled - carryingBase - excessBase;
      if (fxDifference > 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, 'realized_fx_gain'),
          'credit', fxDifference,
          { currencyCode: baseCurrency, description: 'سود تحقق‌یافته تسعیر دریافتنی' }
        ));
      } else if (fxDifference < 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, 'realized_fx_loss'),
          'debit', Math.abs(fxDifference),
          { currencyCode: baseCurrency, description: 'زیان تحقق‌یافته تسعیر دریافتنی' }
        ));
      }
    } else if (type === 'supplier_payment') {
      const partyId = resolvePartyId(database, input.partyId, null, 'supplier');
      if (!partyId) throw new Error('تأمین‌کننده را انتخاب کن.');

      const payableCode = getMappedAccountCode(database, 'payables');
      const outstanding = getPartyMonetaryBalance(
        database, payableCode, partyId, sourceLocation.currencyCode, 'credit', entryDate
      );
      const allocatedNative = amountScaled < outstanding.nativeScaled
        ? BigInt(amountScaled)
        : outstanding.nativeScaled;
      const excessNative = BigInt(amountScaled) - allocatedNative;
      if (excessNative > 0n && input.confirmExcessAdvance !== true) {
        throw new Error('مبلغ پرداختی بیش از بدهی تأمین‌کننده است؛ ثبت مبلغ اضافه به‌عنوان پیش‌پرداخت را تأیید کن.');
      }
      const carryingBase = allocatedNative > 0n && outstanding.nativeScaled > 0n
        ? roundRatio(outstanding.baseScaled * allocatedNative, outstanding.nativeScaled)
        : 0;
      const excessBase = excessNative > 0n
        ? roundRatio(excessNative * BigInt(rate.rateNum), BigInt(rate.rateDen))
        : 0;

      lines = [];
      if (allocatedNative > 0n && carryingBase > 0) {
        lines.push({
          accountCode: payableCode,
          side: 'debit',
          amountScaled: Number(allocatedNative),
          currencyCode: sourceLocation.currencyCode,
          rateNum: carryingBase,
          rateDen: Number(allocatedNative),
          baseAmountScaled: carryingBase,
          partyId,
          description: 'کاهش بدهی تأمین‌کننده به ارزش دفتری',
        });
      }
      if (excessNative > 0n) {
        lines.push({
          accountCode: getMappedAccountCode(database, 'supplier_advances'),
          side: 'debit',
          amountScaled: Number(excessNative),
          currencyCode: sourceLocation.currencyCode,
          rateNum: rate.rateNum,
          rateDen: rate.rateDen,
          baseAmountScaled: excessBase,
          partyId,
          description: 'پیش‌پرداخت اضافی به تأمین‌کننده',
        });
      }
      lines.push(moneyLine('credit', sourceLocation, { partyId, description: 'پرداخت وجه به تأمین‌کننده' }));

      const fxDifference = baseAmountScaled - carryingBase - excessBase;
      if (fxDifference > 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, 'realized_fx_loss'),
          'debit', fxDifference,
          { currencyCode: baseCurrency, description: 'زیان تحقق‌یافته تسعیر پرداختنی' }
        ));
      } else if (fxDifference < 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, 'realized_fx_gain'),
          'credit', Math.abs(fxDifference),
          { currencyCode: baseCurrency, description: 'سود تحقق‌یافته تسعیر پرداختنی' }
        ));
      }
    } else if (type === 'customer_advance') {
      const partyId = resolvePartyId(database, input.partyId, null, 'customer');
      if (!partyId) throw new Error('مشتری را انتخاب کن.');
      lines = [
        moneyLine('debit', sourceLocation, { partyId, description: 'دریافت پیش‌پرداخت مشتری' }),
        {
          accountCode: getMappedAccountCode(database, 'customer_advances'),
          side: 'credit', amountScaled, currencyCode: sourceLocation.currencyCode,
          rateNum: rate.rateNum, rateDen: rate.rateDen, baseAmountScaled,
          partyId, description: memo,
        },
      ];
    } else if (type === 'supplier_advance') {
      const partyId = resolvePartyId(database, input.partyId, null, 'supplier');
      if (!partyId) throw new Error('تأمین‌کننده را انتخاب کن.');
      lines = [
        {
          accountCode: getMappedAccountCode(database, 'supplier_advances'),
          side: 'debit', amountScaled, currencyCode: sourceLocation.currencyCode,
          rateNum: rate.rateNum, rateDen: rate.rateDen, baseAmountScaled,
          partyId, description: memo,
        },
        moneyLine('credit', sourceLocation, { partyId, description: 'پرداخت پیش‌پرداخت به تأمین‌کننده' }),
      ];
    } else if (type === 'loan_received' || type === 'loan_given') {
      const requiredRole = type === 'loan_received' ? 'loan_lender' : 'loan_borrower';
      const partyId = resolvePartyId(database, input.partyId, null, requiredRole);
      if (!partyId) {
        throw new Error(type === 'loan_received'
          ? 'قرض‌دهنده را انتخاب کن.'
          : 'قرض‌گیرنده را انتخاب کن.');
      }
      const loanTerm = getLoanMaturityTerm(entryDate, dueDate);
      const mappingKey = type === 'loan_received'
        ? (loanTerm === 'long' ? 'long_term_loans' : 'short_term_loans')
        : (loanTerm === 'long' ? 'long_term_loan_receivable' : 'short_term_loan_receivable');
      const loanLine = {
        accountCode: getMappedAccountCode(database, mappingKey),
        side: type === 'loan_received' ? 'credit' : 'debit',
        amountScaled, currencyCode: sourceLocation.currencyCode,
        rateNum: rate.rateNum, rateDen: rate.rateDen, baseAmountScaled,
        partyId, description: memo,
      };
      lines = type === 'loan_received'
        ? [moneyLine('debit', sourceLocation, { partyId, description: 'دریافت اصل قرض' }), loanLine]
        : [loanLine, moneyLine('credit', sourceLocation, { partyId, description: 'پرداخت اصل قرض' })];
    } else if (type === 'loan_repayment_received' || type === 'loan_repayment_made') {
      const requiredRole = type === 'loan_repayment_made' ? 'loan_lender' : 'loan_borrower';
      const partyId = resolvePartyId(database, input.partyId, null, requiredRole);
      if (!partyId) {
        throw new Error(type === 'loan_repayment_made'
          ? 'قرض‌دهنده را برای بازپرداخت انتخاب کن.'
          : 'قرض‌گیرنده را برای دریافت بازپرداخت انتخاب کن.');
      }
      const isReceived = type === 'loan_repayment_received';
      const allowedLoanCodes = isReceived ? ['1109', '1203'] : ['2106', '2201'];
      const loanAccountCode = String(input.loanAccountCode || '').trim();
      if (!allowedLoanCodes.includes(loanAccountCode)) {
        throw new Error('قرض موردنظر برای تسویه معتبر نیست.');
      }
      const loanId = input.loanId ? String(input.loanId).trim() : null;
      if (loanId && loanId.length > 100) throw new Error('شناسه قرض معتبر نیست.');
      const loanDueDate = input.loanDueDate ? validateDate(input.loanDueDate) : null;
      loanIdForEntry = loanId;
      loanDueDateForEntry = loanDueDate;
      const outstanding = getPartyLoanBalance(
        database,
        loanAccountCode,
        partyId,
        sourceLocation.currencyCode,
        loanId,
        loanDueDate,
        isReceived ? 'debit' : 'credit',
        entryDate
      );
      if (outstanding.nativeScaled <= 0n) {
        throw new Error('برای این طرف‌حساب در این ارز و سررسید، مانده قرض قابل تسویه وجود ندارد.');
      }
      if (BigInt(amountScaled) > outstanding.nativeScaled) {
        throw new Error(
          'مبلغ تسویه از مانده اصل قرض بیشتر است. مانده قابل تسویه: '
          + (Number(outstanding.nativeScaled) / Number(VALUE_SCALE))
          + ' ' + sourceLocation.currencyCode + '.'
        );
      }
      const carryingBase = roundRatio(
        outstanding.baseScaled * BigInt(amountScaled), outstanding.nativeScaled
      );
      const loanLine = {
        accountCode: loanAccountCode,
        side: isReceived ? 'credit' : 'debit',
        amountScaled, currencyCode: sourceLocation.currencyCode,
        rateNum: Number(carryingBase), rateDen: amountScaled,
        baseAmountScaled: Number(carryingBase),
        partyId,
        description: isReceived ? 'کاهش قرض پرداخت‌شده' : 'کاهش قرض دریافتی',
      };
      lines = isReceived
        ? [moneyLine('debit', sourceLocation, { partyId, description: 'دریافت بازپرداخت قرض' }), loanLine]
        : [loanLine, moneyLine('credit', sourceLocation, { partyId, description: 'پرداخت بازپرداخت قرض' })];
      const fxDifference = baseAmountScaled - Number(carryingBase);
      if (fxDifference > 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, isReceived ? 'realized_fx_gain' : 'realized_fx_loss'),
          isReceived ? 'credit' : 'debit', fxDifference,
          { currencyCode: baseCurrency, description: 'تفاوت تسعیر بازپرداخت قرض' }
        ));
      } else if (fxDifference < 0) {
        lines.push(createBaseCurrencyLine(
          getMappedAccountCode(database, isReceived ? 'realized_fx_loss' : 'realized_fx_gain'),
          isReceived ? 'debit' : 'credit', Math.abs(fxDifference),
          { currencyCode: baseCurrency, description: 'تفاوت تسعیر بازپرداخت قرض' }
        ));
      }
    } else if (type === 'owner_contribution') {
      lines = [moneyLine('debit', sourceLocation), { accountCode: '3101', side: 'credit', amountScaled, currencyCode: sourceLocation.currencyCode, rateNum: rate.rateNum, rateDen: rate.rateDen, baseAmountScaled }];
    } else {
      lines = [{ accountCode: '3103', side: 'debit', amountScaled, currencyCode: sourceLocation.currencyCode, rateNum: rate.rateNum, rateDen: rate.rateDen, baseAmountScaled }, moneyLine('credit', sourceLocation)];
    }

    const sourceId = crypto.randomUUID();
    const result = createJournalEntry(database, actor, {
      entryDate,
      memo,
      sourceType,
      sourceId,
      eventType,
      loanId: loanIdForEntry,
      loanDueDate: loanDueDateForEntry,
      lines,
    });
    database.exec('COMMIT');
    return { ...result, entryDate, amountScaled, amount: amountScaled / Number(VALUE_SCALE), currencyCode: sourceLocation.currencyCode };
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}

function getFinancialReports(database, actor, filters = {}, options = {}) {
  if (options.allowOverview) {
    assertPermission(database, actor, 'finance.overview.view');
  } else {
    assertPermission(database, actor, 'finance.reports.view');
  }

  const today = getLocalDate();
  const toDate = validateDate(filters.toDate || today);
  const fromDate = validateDate(filters.fromDate || `${toDate.slice(0, 4)}-01-01`);
  if (fromDate > toDate) throw new Error('بازه گزارش معتبر نیست؛ تاریخ شروع نباید بعد از تاریخ پایان باشد.');

  const baseCurrencyCode = getBaseCurrency(database);
  const accountRows = database.prepare(`
    SELECT
      account.id,
      account.code,
      account.name,
      account.account_type AS accountType,
      account.normal_side AS normalSide,
      COALESCE(SUM(CASE WHEN entry.id IS NOT NULL AND entry.status = 'posted' THEN
        CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE 0 END
      ELSE 0 END), 0) AS debitScaled,
      COALESCE(SUM(CASE WHEN entry.id IS NOT NULL AND entry.status = 'posted' THEN
        CASE WHEN line.side = 'credit' THEN line.base_amount_scaled ELSE 0 END
      ELSE 0 END), 0) AS creditScaled
    FROM chart_of_accounts AS account
    LEFT JOIN journal_lines AS line ON line.account_id = account.id
    LEFT JOIN journal_entries AS entry
      ON entry.id = line.journal_entry_id
      AND entry.status = 'posted'
      AND date(entry.entry_date) <= date(?)
    WHERE account.is_postable = 1
    GROUP BY account.id
    ORDER BY account.code
  `).all(toDate).map((row) => {
    const debitScaled = Number(row.debitScaled || 0);
    const creditScaled = Number(row.creditScaled || 0);
    const rawDebitNet = debitScaled - creditScaled;
    const balanceScaled = row.normalSide === 'debit' ? rawDebitNet : -rawDebitNet;
    return {
      ...row,
      debitScaled,
      creditScaled,
      balanceScaled,
      debit: debitScaled / Number(VALUE_SCALE),
      credit: creditScaled / Number(VALUE_SCALE),
      balance: balanceScaled / Number(VALUE_SCALE),
    };
  });

  const periodRows = database.prepare(`
    SELECT
      account.id,
      account.code,
      account.name,
      account.account_type AS accountType,
      COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE 0 END), 0) AS debitScaled,
      COALESCE(SUM(CASE WHEN line.side = 'credit' THEN line.base_amount_scaled ELSE 0 END), 0) AS creditScaled
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    WHERE date(entry.entry_date) BETWEEN date(?) AND date(?)
      AND account.is_postable = 1
    GROUP BY account.id
    ORDER BY account.code
  `).all(fromDate, toDate).map((row) => {
    const debitScaled = Number(row.debitScaled || 0);
    const creditScaled = Number(row.creditScaled || 0);
    const netScaled = row.accountType === 'revenue'
      ? creditScaled - debitScaled
      : debitScaled - creditScaled;
    return {
      ...row,
      debitScaled,
      creditScaled,
      debit: debitScaled / Number(VALUE_SCALE),
      credit: creditScaled / Number(VALUE_SCALE),
      netScaled,
      net: netScaled / Number(VALUE_SCALE),
    };
  });

  const profitLossRows = periodRows.filter((row) => ['revenue', 'expense'].includes(row.accountType));
  const revenueRows = profitLossRows.filter((row) => row.accountType === 'revenue');
  const expenseRows = profitLossRows.filter((row) => row.accountType === 'expense');
  const totalRevenueScaled = revenueRows.reduce((sum, row) => sum + BigInt(row.netScaled), 0n);
  const totalExpenseScaled = expenseRows.reduce((sum, row) => sum + BigInt(row.netScaled), 0n);
  const periodProfitScaled = totalRevenueScaled - totalExpenseScaled;

  const balanceSheetRows = {
    assets: accountRows.filter((row) => row.accountType === 'asset'),
    liabilities: accountRows.filter((row) => row.accountType === 'liability'),
    equity: accountRows.filter((row) => row.accountType === 'equity'),
  };
  const assetsScaled = balanceSheetRows.assets.reduce((sum, row) => sum + BigInt(row.debitScaled) - BigInt(row.creditScaled), 0n);
  const liabilitiesScaled = balanceSheetRows.liabilities.reduce((sum, row) => sum + BigInt(row.creditScaled) - BigInt(row.debitScaled), 0n);
  const equityScaled = balanceSheetRows.equity.reduce((sum, row) => sum + BigInt(row.creditScaled) - BigInt(row.debitScaled), 0n);
  const profitToDateScaled = accountRows
    .filter((row) => ['revenue', 'expense'].includes(row.accountType))
    .reduce((sum, row) => {
      const net = row.accountType === 'revenue'
        ? BigInt(row.creditScaled) - BigInt(row.debitScaled)
        : BigInt(row.debitScaled) - BigInt(row.creditScaled);
      return row.accountType === 'revenue' ? sum + net : sum - net;
    }, 0n);

  const cashPositions = database.prepare(`
    SELECT
      location.id,
      location.name,
      location.location_type AS locationType,
      location.currency_code AS currencyCode,
      currency.name AS currencyName,
      location.bank_name AS bankName,
      location.is_active AS isActive,
      COALESCE(SUM(CASE WHEN entry.status = 'posted' AND entry.id IS NOT NULL THEN
        CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END
      ELSE 0 END), 0) AS balanceScaled,
      COALESCE(SUM(CASE WHEN entry.status = 'posted' AND entry.id IS NOT NULL THEN
        CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END
      ELSE 0 END), 0) AS balanceBaseScaled
    FROM money_locations AS location
    JOIN currencies AS currency ON currency.code = location.currency_code
    LEFT JOIN journal_lines AS line ON line.money_location_id = location.id
    LEFT JOIN journal_entries AS entry
      ON entry.id = line.journal_entry_id
      AND entry.status = 'posted'
      AND date(entry.entry_date) <= date(?)
    GROUP BY location.id
    ORDER BY location.location_type, location.name
  `).all(toDate).map((row) => ({
    ...row,
    isActive: Number(row.isActive) === 1,
    balanceScaled: Number(row.balanceScaled || 0),
    balance: Number(row.balanceScaled || 0) / Number(VALUE_SCALE),
    balanceBaseScaled: Number(row.balanceBaseScaled || 0),
    balanceBase: Number(row.balanceBaseScaled || 0) / Number(VALUE_SCALE),
  }));

  const partyBalances = database.prepare(`
    SELECT
      account.code AS accountCode,
      account.name AS accountName,
      line.party_id AS partyId,
      COALESCE(party.name, 'بدون طرف‌حساب مشخص') AS partyName,
      line.currency_code AS currencyCode,
      SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END) AS rawNativeScaled,
      SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END) AS rawBaseScaled
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    LEFT JOIN parties AS party ON party.id = line.party_id
    WHERE account.code IN ('1104', '1106', '1109', '1203', '2101', '2102', '2106', '2201')
      AND date(entry.entry_date) <= date(?)
    GROUP BY account.code, line.party_id, line.currency_code
    HAVING rawNativeScaled <> 0
    ORDER BY account.code, partyName, line.currency_code
  `).all(toDate).map((row) => {
    const payable = ['2101', '2102', '2106', '2201'].includes(row.accountCode);
    const sign = payable ? -1 : 1;
    const nativeScaled = Number(row.rawNativeScaled) * sign;
    const baseScaled = Number(row.rawBaseScaled) * sign;
    return {
      accountCode: row.accountCode,
      accountName: row.accountName,
      partyId: row.partyId,
      partyName: row.partyName,
      currencyCode: row.currencyCode,
      balanceScaled: nativeScaled,
      balance: nativeScaled / Number(VALUE_SCALE),
      balanceBaseScaled: baseScaled,
      balanceBase: baseScaled / Number(VALUE_SCALE),
    };
  }).filter((row) => row.balanceScaled > 0);

  const outstandingLoans = database.prepare(`
    SELECT
      account.code AS accountCode,
      account.name AS accountName,
      account.normal_side AS normalSide,
      line.party_id AS partyId,
      COALESCE(party.name, 'بدون طرف‌حساب مشخص') AS partyName,
      line.currency_code AS currencyCode,
      entry.loan_id AS loanId,
      entry.loan_due_date AS loanDueDate,
      SUM(CASE WHEN line.side = 'debit' THEN line.amount_scaled ELSE -line.amount_scaled END) AS rawNativeScaled,
      SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE -line.base_amount_scaled END) AS rawBaseScaled
    FROM journal_lines AS line
    JOIN journal_entries AS entry
      ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    LEFT JOIN parties AS party ON party.id = line.party_id
    WHERE account.code IN ('1109', '1203', '2106', '2201')
      AND date(entry.entry_date) <= date(?)
    GROUP BY account.code, line.party_id, line.currency_code, entry.loan_id, entry.loan_due_date
    HAVING rawNativeScaled <> 0
    ORDER BY partyName, entry.loan_due_date, account.code, line.currency_code
  `).all(toDate).map((row) => {
    const isBorrowed = ['2106', '2201'].includes(row.accountCode);
    const sign = row.normalSide === 'debit' ? 1 : -1;
    const balanceScaled = Number(row.rawNativeScaled || 0) * sign;
    const balanceBaseScaled = Number(row.rawBaseScaled || 0) * sign;
    return {
      accountCode: row.accountCode,
      accountName: row.accountName,
      partyId: row.partyId,
      partyName: row.partyName,
      currencyCode: row.currencyCode,
      loanId: row.loanId,
      loanDueDate: row.loanDueDate,
      direction: isBorrowed ? 'borrowed' : 'lent',
      balanceScaled,
      balance: balanceScaled / Number(VALUE_SCALE),
      balanceBaseScaled,
      balanceBase: balanceBaseScaled / Number(VALUE_SCALE),
    };
  }).filter((row) => row.balanceScaled > 0);

  const inventoryLayerRows = database.prepare(`
    SELECT
      layer.id,
      layer.product_id AS productId,
      product.name AS productName,
      layer.valuation_currency_code AS currencyCode,
      layer.original_quantity_base_scaled AS originalQuantityScaled,
      layer.unit_cost_scaled AS unitCostScaled,
      COALESCE(allocations.allocatedQuantityScaled, 0) AS allocatedQuantityScaled
    FROM inventory_cost_layers AS layer
    JOIN inventory_movements AS inbound ON inbound.id = layer.source_movement_id
    JOIN inventory_documents AS inbound_document
      ON inbound_document.id = inbound.document_id
      AND inbound_document.status = 'posted'
      AND date(inbound_document.document_date) <= date(?)
    JOIN products AS product ON product.id = layer.product_id
    LEFT JOIN (
      SELECT
        allocation.cost_layer_id,
        SUM(allocation.allocated_quantity_base_scaled) AS allocatedQuantityScaled
      FROM inventory_fifo_allocations AS allocation
      JOIN inventory_movements AS outbound ON outbound.id = allocation.outbound_movement_id
      JOIN inventory_documents AS outbound_document
        ON outbound_document.id = outbound.document_id
        AND outbound_document.status = 'posted'
        AND date(outbound_document.document_date) <= date(?)
      GROUP BY allocation.cost_layer_id
    ) AS allocations ON allocations.cost_layer_id = layer.id
    ORDER BY product.name, layer.received_at, layer.id
  `).all(toDate, toDate);

  const inventoryByProduct = new Map();
  for (const layer of inventoryLayerRows) {
    const remainingQuantity = BigInt(layer.originalQuantityScaled)
      - BigInt(layer.allocatedQuantityScaled || 0);
    if (remainingQuantity <= 0n) continue;

    const valueScaled = (remainingQuantity * BigInt(layer.unitCostScaled) + VALUE_SCALE / 2n) / VALUE_SCALE;
    const key = `${layer.productId}|${layer.currencyCode}`;
    const current = inventoryByProduct.get(key) || {
      productId: layer.productId,
      productName: layer.productName,
      currencyCode: layer.currencyCode,
      remainingQuantityScaled: 0n,
      valueScaled: 0n,
    };
    current.remainingQuantityScaled += remainingQuantity;
    current.valueScaled += valueScaled;
    inventoryByProduct.set(key, current);
  }

  const inventoryValuation = [...inventoryByProduct.values()].map((row) => ({
    productId: row.productId,
    productName: row.productName,
    currencyCode: row.currencyCode,
    remainingQuantityScaled: Number(row.remainingQuantityScaled),
    remainingQuantity: Number(row.remainingQuantityScaled) / Number(VALUE_SCALE),
    valueScaled: Number(row.valueScaled),
    value: Number(row.valueScaled) / Number(VALUE_SCALE),
  }));

  const cashMovement = database.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN line.side = 'debit' THEN line.base_amount_scaled ELSE 0 END), 0) AS inflowScaled,
      COALESCE(SUM(CASE WHEN line.side = 'credit' THEN line.base_amount_scaled ELSE 0 END), 0) AS outflowScaled
    FROM journal_lines AS line
    JOIN journal_entries AS entry ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    WHERE account.code IN ('1101', '1102')
      AND entry.event_type <> 'transfer'
      AND date(entry.entry_date) BETWEEN date(?) AND date(?)
  `).get(fromDate, toDate);

  const trialDebitScaled = accountRows.reduce((sum, row) => sum + BigInt(row.debitScaled), 0n);
  const trialCreditScaled = accountRows.reduce((sum, row) => sum + BigInt(row.creditScaled), 0n);

  return {
    baseCurrencyCode,
    fromDate,
    toDate,
    profitLoss: {
      revenue: Number(totalRevenueScaled) / Number(VALUE_SCALE),
      expenses: Number(totalExpenseScaled) / Number(VALUE_SCALE),
      netProfit: Number(periodProfitScaled) / Number(VALUE_SCALE),
      revenueAccounts: revenueRows,
      expenseAccounts: expenseRows,
    },
    balanceSheet: {
      assets: Number(assetsScaled) / Number(VALUE_SCALE),
      liabilities: Number(liabilitiesScaled) / Number(VALUE_SCALE),
      equity: Number(equityScaled) / Number(VALUE_SCALE),
      currentEarnings: Number(profitToDateScaled) / Number(VALUE_SCALE),
      liabilitiesAndEquity: Number(liabilitiesScaled + equityScaled + profitToDateScaled) / Number(VALUE_SCALE),
      difference: Number(assetsScaled - liabilitiesScaled - equityScaled - profitToDateScaled) / Number(VALUE_SCALE),
      assetAccounts: balanceSheetRows.assets,
      liabilityAccounts: balanceSheetRows.liabilities,
      equityAccounts: balanceSheetRows.equity,
    },
    trialBalance: {
      totalDebit: Number(trialDebitScaled) / Number(VALUE_SCALE),
      totalCredit: Number(trialCreditScaled) / Number(VALUE_SCALE),
      difference: Number(trialDebitScaled - trialCreditScaled) / Number(VALUE_SCALE),
      accounts: accountRows,
    },
    cashPositions,
    cashMovement: {
      inflow: Number(cashMovement.inflowScaled || 0) / Number(VALUE_SCALE),
      outflow: Number(cashMovement.outflowScaled || 0) / Number(VALUE_SCALE),
      net: (Number(cashMovement.inflowScaled || 0) - Number(cashMovement.outflowScaled || 0)) / Number(VALUE_SCALE),
    },
    partyBalances,
    outstandingLoans,
    inventoryValuation,
  };
}

function getDashboardAnalytics(database, actor, filters = {}) {
  assertPermission(database, actor, 'finance.overview.view');

  const today = getLocalDate();

  const toDate = validateDate(filters.toDate || today);

  const fromDate = validateDate(
    filters.fromDate || `${today.slice(0, 4)}-01-01`
  );

  if (fromDate > toDate) {
    throw new Error('بازه زمانی نمودار معتبر نیست.');
  }

  const allowedGroups = new Set([
    'day',
    'week',
    'month',
  ]);

  const groupBy = allowedGroups.has(filters.groupBy)
    ? filters.groupBy
    : 'day';

  // فقط عبارت‌های ثابت و از پیش مجاز وارد SQL می‌شوند.
  const bucketExpressions = {
    day: `date(entry.entry_date)`,

    week: `
      date(
        entry.entry_date,
        '-' ||
        (
          (
            CAST(strftime('%w', entry.entry_date) AS INTEGER)
            + 1
          ) % 7
        ) ||
        ' days'
      )
    `,

    month: `strftime('%Y-%m-01', entry.entry_date)`,
  };

  const bucketExpression = bucketExpressions[groupBy];

  const rows = database.prepare(`
    SELECT

      ${bucketExpression} AS bucketStart,

      COALESCE(SUM(
        CASE
          WHEN account.account_type = 'revenue' THEN
            CASE
              WHEN line.side = 'credit'
                THEN line.base_amount_scaled
              ELSE -line.base_amount_scaled
            END
          ELSE 0
        END
      ), 0) AS revenueScaled,

      COALESCE(SUM(
        CASE
          WHEN account.account_type = 'expense' THEN
            CASE
              WHEN line.side = 'debit'
                THEN line.base_amount_scaled
              ELSE -line.base_amount_scaled
            END
          ELSE 0
        END
      ), 0) AS expenseScaled,

      COALESCE(SUM(
        CASE
          WHEN account.code IN ('1101', '1102')
            AND entry.event_type <> 'transfer'
            AND line.side = 'debit'
          THEN line.base_amount_scaled
          ELSE 0
        END
      ), 0) AS cashInflowScaled,

      COALESCE(SUM(
        CASE
          WHEN account.code IN ('1101', '1102')
            AND entry.event_type <> 'transfer'
            AND line.side = 'credit'
          THEN line.base_amount_scaled
          ELSE 0
        END
      ), 0) AS cashOutflowScaled

    FROM journal_entries AS entry

    JOIN journal_lines AS line
      ON line.journal_entry_id = entry.id

    JOIN chart_of_accounts AS account
      ON account.id = line.account_id

    WHERE entry.status = 'posted'
      AND date(entry.entry_date)
        BETWEEN date(?) AND date(?)

    GROUP BY bucketStart

    ORDER BY bucketStart ASC

  `).all(fromDate, toDate);

  const pointsByBucket = new Map(rows.map((row) => [row.bucketStart, row]));
  const startCursor = new Date(fromDate + 'T00:00:00.000Z');
  const endCursor = new Date(toDate + 'T00:00:00.000Z');
  const completeBucketKeys = new Set();

  // تمام روزهای بازه پیمایش می‌شوند تا دوره‌های بدون تراکنش نیز با صفر نمایش داده شوند.
  for (const cursor = new Date(startCursor); cursor <= endCursor; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const isoDate = cursor.toISOString().slice(0, 10);
    let bucketKey = isoDate;

    if (groupBy === 'week') {
      const daysSinceSaturday = (cursor.getUTCDay() + 1) % 7;
      const weekStart = new Date(cursor);
      weekStart.setUTCDate(weekStart.getUTCDate() - daysSinceSaturday);
      bucketKey = weekStart.toISOString().slice(0, 10);
    } else if (groupBy === 'month') {
      bucketKey = isoDate.slice(0, 7) + '-01';
    }

    completeBucketKeys.add(bucketKey);
  }

  const points = [...completeBucketKeys].sort().map((bucketStart) => {
    const row = pointsByBucket.get(bucketStart) || {};
    const revenueScaled = Number(row.revenueScaled || 0);
    const expenseScaled = Number(row.expenseScaled || 0);
    const cashInflowScaled = Number(row.cashInflowScaled || 0);
    const cashOutflowScaled = Number(row.cashOutflowScaled || 0);

    return {
      bucketStart,
      revenue: revenueScaled / Number(VALUE_SCALE),
      expenses: expenseScaled / Number(VALUE_SCALE),
      netProfit: (revenueScaled - expenseScaled) / Number(VALUE_SCALE),
      cashInflow: cashInflowScaled / Number(VALUE_SCALE),
      cashOutflow: cashOutflowScaled / Number(VALUE_SCALE),
    };
  });

  const totals = points.reduce((result, point) => ({
    revenue: result.revenue + point.revenue,
    expenses: result.expenses + point.expenses,
    cashInflow: result.cashInflow + point.cashInflow,
    cashOutflow: result.cashOutflow + point.cashOutflow,
  }), {
    revenue: 0,
    expenses: 0,
    cashInflow: 0,
    cashOutflow: 0,
  });

  return {
    baseCurrencyCode: getBaseCurrency(database),

    fromDate,
    toDate,
    groupBy,

    totals: {
      ...totals,
      netProfit: totals.revenue - totals.expenses,
      netCashMovement: totals.cashInflow - totals.cashOutflow,
    },

    points,
  };
}

function getDashboardData(database, actor, filters = {}) {
  assertPermission(database, actor, 'finance.overview.view');

  const today = getLocalDate();
  const toDate = validateDate(filters.toDate || today);
  const fromDate = validateDate(filters.fromDate || `${toDate.slice(0, 4)}-01-01`);
  if (fromDate > toDate) throw new Error('بازه داشبورد مالی معتبر نیست.');

  const groupBy = ['day', 'week', 'month'].includes(filters.groupBy) ? filters.groupBy : 'day';
  const report = getFinancialReports(
    database, actor, { fromDate, toDate }, { allowOverview: true }
  );
  const analytics = getDashboardAnalytics(database, actor, { fromDate, toDate, groupBy });

  const accountBalance = (code) => {
    const row = report.trialBalance.accounts.find((item) => item.code === code);
    return Number(row?.balance || 0);
  };
  const sumPartyBalances = (codes) => report.partyBalances
    .filter((row) => codes.includes(row.accountCode))
    .reduce((sum, row) => sum + Number(row.balanceBase || 0), 0);
  const cashTotalBase = report.cashPositions.reduce(
    (sum, location) => sum + Number(location.balanceBase || 0), 0
  );

  return {
    fromDate,
    toDate,
    groupBy,
    baseCurrencyCode: report.baseCurrencyCode,
    position: {
      cash: cashTotalBase,
      cashLocations: report.cashPositions,
      receivables: sumPartyBalances(['1104']),
      payables: sumPartyBalances(['2101']),
      supplierAdvances: sumPartyBalances(['1106']),
      customerAdvances: sumPartyBalances(['2102']),
      borrowedLoans: sumPartyBalances(['2106', '2201']),
      lentLoans: sumPartyBalances(['1109', '1203']),
      inventoryValue: accountBalance('1105'),
      assets: report.balanceSheet.assets,
      liabilities: report.balanceSheet.liabilities,
      equity: report.balanceSheet.equity + report.balanceSheet.currentEarnings,
      capitalEquity: report.balanceSheet.equity,
      currentEarnings: report.balanceSheet.currentEarnings,
    },
    performance: {
      revenue: report.profitLoss.revenue,
      expenses: report.profitLoss.expenses,
      netProfit: report.profitLoss.netProfit,
      revenueAccounts: report.profitLoss.revenueAccounts,
      expenseAccounts: report.profitLoss.expenseAccounts,
    },
    cashFlow: report.cashMovement,
    trends: analytics,
    partyBalances: report.partyBalances,
    outstandingLoans: report.outstandingLoans,
    transactionHistory: database.prepare(`
      SELECT
        entry.id,
        entry.entry_number AS entryNumber,
        entry.entry_date AS entryDate,
        entry.memo,
        entry.event_type AS eventType,
        entry.total_debit_base_scaled AS amountBaseScaled,
        GROUP_CONCAT(DISTINCT party.name) AS partyNames,
        GROUP_CONCAT(DISTINCT account.code) AS accountCodes
      FROM journal_entries AS entry
      JOIN journal_lines AS line ON line.journal_entry_id = entry.id
      JOIN chart_of_accounts AS account ON account.id = line.account_id
      LEFT JOIN parties AS party ON party.id = line.party_id
      WHERE entry.status = 'posted'
        AND date(entry.entry_date) BETWEEN date(?) AND date(?)
      GROUP BY entry.id
      ORDER BY date(entry.entry_date) DESC, entry.created_at DESC
      LIMIT 150
    `).all(fromDate, toDate).map((row) => ({
      ...row,
      amountBase: Number(row.amountBaseScaled || 0) / Number(VALUE_SCALE),
      accountCodes: String(row.accountCodes || '').split(',').filter(Boolean),
      partyNames: String(row.partyNames || '').split(',').filter(Boolean),
    })),
    trialBalance: report.trialBalance,
    inventoryValuation: report.inventoryValuation,
    balanceSheet: report.balanceSheet,
  };
}

function getPartyAccountLedger(database, actor, filters = {}) {
  assertPermission(database, actor, 'finance.overview.view');
  const partyId = String(filters.partyId || '').trim();
  if (!partyId) throw new Error('طرف‌حساب برای مشاهده گردش حساب مشخص نشده است.');
  const toDate = validateDate(filters.toDate || getLocalDate());
  const requestedCodes = Array.isArray(filters.accountCodes)
    ? filters.accountCodes.map(String)
    : [String(filters.accountCode || '')];
  const allowedCodes = new Set([
    '1104', '1106', '1109', '1203', '2101', '2102', '2106', '2201',
    '4101', '4201', '4301', '5101', '5201',
  ]);
  const accountCodes = requestedCodes.filter((code) => allowedCodes.has(code));
  if (!accountCodes.length) throw new Error('حساب‌های قابل مشاهده برای گردش طرف‌حساب مشخص نشده‌اند.');
  const placeholders = accountCodes.map(() => '?').join(', ');
  const rows = database.prepare(`
    SELECT
      entry.id,
      entry.entry_number AS entryNumber,
      entry.entry_date AS entryDate,
      entry.memo,
      entry.event_type AS eventType,
      account.code AS accountCode,
      account.name AS accountName,
      account.normal_side AS normalSide,
      line.side,
      line.amount_scaled AS amountScaled,
      line.base_amount_scaled AS baseAmountScaled,
      line.currency_code AS currencyCode,
      line.description,
      party.name AS partyName,
      location.name AS moneyLocationName
    FROM journal_lines AS line
    JOIN journal_entries AS entry
      ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    LEFT JOIN parties AS party ON party.id = line.party_id
    LEFT JOIN money_locations AS location ON location.id = line.money_location_id
    WHERE line.party_id = ?
      AND account.code IN (${placeholders})
      AND date(entry.entry_date) <= date(?)
    ORDER BY date(entry.entry_date) ASC, entry.created_at ASC, line.line_number ASC
  `).all(partyId, ...accountCodes, toDate);

  const runningBalances = new Map();
  const transactions = rows.map((row) => {
    const rawMovement = (row.side === 'debit' ? 1 : -1) * Number(row.amountScaled || 0);
    const normalSign = row.normalSide === 'debit' ? 1 : -1;
    const key = row.accountCode + '|' + row.currencyCode;
    const balanceScaled = (runningBalances.get(key) || 0) + rawMovement * normalSign;
    runningBalances.set(key, balanceScaled);
    return {
      ...row,
      amount: Number(row.amountScaled || 0) / Number(VALUE_SCALE),
      baseAmount: Number(row.baseAmountScaled || 0) / Number(VALUE_SCALE),
      runningBalance: balanceScaled / Number(VALUE_SCALE),
    };
  });

  return { partyId, toDate, accountCodes, transactions: transactions.reverse() };
}

function getMoneyLocationLedger(database, actor, filters = {}) {
  assertPermission(database, actor, 'finance.overview.view');
  const moneyLocationId = String(filters.moneyLocationId || '').trim();
  if (!moneyLocationId) throw new Error('صندوق یا حساب بانکی مشخص نشده است.');
  const toDate = validateDate(filters.toDate || getLocalDate());
  const location = database.prepare(`
    SELECT id, name, location_type AS locationType, currency_code AS currencyCode
    FROM money_locations WHERE id = ? LIMIT 1
  `).get(moneyLocationId);
  if (!location) throw new Error('صندوق یا حساب بانکی پیدا نشد.');

  const rows = database.prepare(`
    SELECT
      entry.id,
      entry.entry_number AS entryNumber,
      entry.entry_date AS entryDate,
      entry.memo,
      entry.event_type AS eventType,
      line.side,
      line.amount_scaled AS amountScaled,
      line.base_amount_scaled AS baseAmountScaled,
      line.currency_code AS currencyCode,
      line.description,
      account.code AS accountCode,
      account.name AS accountName,
      party.id AS partyId,
      party.name AS partyName
    FROM journal_lines AS line
    JOIN journal_entries AS entry
      ON entry.id = line.journal_entry_id AND entry.status = 'posted'
    JOIN chart_of_accounts AS account ON account.id = line.account_id
    LEFT JOIN parties AS party ON party.id = line.party_id
    WHERE line.money_location_id = ?
      AND date(entry.entry_date) <= date(?)
    ORDER BY date(entry.entry_date) DESC, entry.created_at DESC, line.line_number ASC
  `).all(moneyLocationId, toDate);

  return {
    location,
    toDate,
    transactions: rows.map((row) => ({
      ...row,
      amount: Number(row.amountScaled || 0) / Number(VALUE_SCALE),
      baseAmount: Number(row.baseAmountScaled || 0) / Number(VALUE_SCALE),
    })),
  };
}

function getAccountingOptions(database, actor) {
  if (actor.role !== 'admin') {
    const allowed = database.prepare(`SELECT 1 FROM user_permissions WHERE user_id = ? AND permission_key IN ('finance.overview.view', 'finance.transactions.create', 'finance.accounts.manage', 'finance.money.manage') LIMIT 1`).get(actor.id);
    if (!allowed) throw new Error('برای دریافت اطلاعات فرم‌های مالی مجوز لازم را نداری.');
  }
  return {
    baseCurrencyCode: getBaseCurrency(database),
    currencies: database.prepare(`
      SELECT code, name, symbol, minor_unit_digits AS minorUnitDigits
      FROM currencies WHERE is_active = 1 ORDER BY code
    `).all(),
    parties: getPartyOptions(database),
    allParties: getAllPartyOptions(database),
  };
}

module.exports = {
  getOverview,
  getFinancialReports,
  getAccounts,
  getJournalEntries,
  reverseJournalEntry,
  getAccountLedger,
  getMoneyLocations,
  getAccountingOptions,
  getDashboardAnalytics,
  getDashboardData,
  getPartyAccountLedger,
  getMoneyLocationLedger,
  createMoneyLocation,
  createCustomAccount,
  updateCustomAccount,
  createFinancialVoucher,
  postInventoryDocumentAccounting,
  postSalesDocumentAccounting,
  VALUE_SCALE: Number(VALUE_SCALE),
};
