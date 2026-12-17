import { useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import { formatNumber } from '../../utils/numberFormat';

import './product-form-modal.css';
import './product-prices-modal.css';

const PRICE_SCALE = 1_000_000n;
const MAX_SAFE_SCALED = BigInt(Number.MAX_SAFE_INTEGER);

// تبدیل ارقام فارسی و عربی و یکسان‌سازی جداکننده اعشار
function normalizePriceInput(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[٫]/g, '.')
    .replace(/[٬,\s]/g, '');
}

// تبدیل قیمت متنی به عدد صحیح مقیاس‌شده؛ برای جلوگیری از خطای اعشاری
function parsePriceToScaled(value) {
  const normalized = normalizePriceInput(value);
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(normalized);

  if (!match) return null;

  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] || '').padEnd(6, '0') || '0');
  const scaled = whole * PRICE_SCALE + fraction;

  return scaled <= MAX_SAFE_SCALED ? scaled : null;
}

// تبدیل دقیق قیمت واحد پایه به قیمت واحد انتخاب‌شده
function getUnitConversion(unit, baseUnit) {
  if (!unit || !baseUnit) return null;

  if (unit.isBaseUnit) {
    return { numerator: 1n, denominator: 1n };
  }

  if (unit.unitKind === 'package') {
    const numerator = Number(unit.conversionNum);
    const denominator = Number(unit.conversionDen);

    if (
      !Number.isSafeInteger(numerator) ||
      numerator <= 0 ||
      !Number.isSafeInteger(denominator) ||
      denominator <= 0
    ) {
      return null;
    }

    return {
      numerator: BigInt(numerator),
      denominator: BigInt(denominator),
    };
  }

  if (unit.unitKind === 'standard') {
    const factors = [
      unit.referenceFactorNum,
      unit.referenceFactorDen,
      baseUnit.referenceFactorNum,
      baseUnit.referenceFactorDen,
    ];

    if (!factors.every((value) =>
      Number.isSafeInteger(Number(value)) && Number(value) > 0
    )) {
      return null;
    }

    return {
      numerator:
        BigInt(unit.referenceFactorNum) *
        BigInt(baseUnit.referenceFactorDen),
      denominator:
        BigInt(unit.referenceFactorDen) *
        BigInt(baseUnit.referenceFactorNum),
    };
  }

  return null;
}

// محاسبه قیمت مشتق‌شده با گردکردن نیم‌به‌بالا در دقت شش‌رقمی
function calculateDerivedPrice(basePrice, unit, baseUnit) {
  const baseScaled = parsePriceToScaled(basePrice);
  const conversion = getUnitConversion(unit, baseUnit);

  if (baseScaled === null || !conversion) return null;

  const numerator = baseScaled * conversion.numerator;
  const scaled = (
    numerator + conversion.denominator / 2n
  ) / conversion.denominator;

  if (scaled > MAX_SAFE_SCALED) return null;

  return Number(scaled) / Number(PRICE_SCALE);
}

// تبدیل درصد سود با دقت صدم درصد به مقدار صحیح قابل ذخیره.
function parseProfitMarginToBasisPoints(value) {
  const normalized = normalizePriceInput(value);
  const match = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) return null;

  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] || '').padEnd(2, '0') || '0');
  const basisPoints = whole * 100n + fraction;
  return basisPoints <= 100_000n ? Number(basisPoints) : null;
}

// نمایش مقدار مقیاس‌شده قیمت بدون از دست‌دادن دقت.
function formatScaledPrice(value) {
  const scaled = BigInt(value);
  const whole = scaled / PRICE_SCALE;
  const fraction = String(scaled % PRICE_SCALE)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

function getKabulDateTimeInputValue(date = new Date()) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kabul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map((part) => [part.type, part.value])
  );
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function parseKabulDateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    return null;
  }
  const parsed = new Date(`${value}:00+04:30`);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function getEffectiveSalePrice(product, unitId, currencyCode, effectiveAt) {
  const history = Array.isArray(product?.priceHistory)
    ? product.priceHistory
    : (Array.isArray(product?.prices) ? product.prices : []);
  const asOf = new Date(effectiveAt).getTime();

  const eligible = history.filter((price) => {
    if (
      price.priceType !== 'sale' ||
      price.unitId !== unitId ||
      price.currencyCode !== currencyCode ||
      price.isCurrent === false
    ) return false;

    const timestamp = Date.parse(price.effectiveAt || price.createdAt || '');
    return !Number.isFinite(timestamp) || timestamp <= asOf;
  });

  eligible.sort((first, second) => {
    const firstTime = Date.parse(first.effectiveAt || first.createdAt || '') || 0;
    const secondTime = Date.parse(second.effectiveAt || second.createdAt || '') || 0;
    return firstTime - secondTime;
  });

  const latest = eligible.at(-1);
  return latest && !latest.isVoid ? latest : null;
}

function buildPriceValues(product, currencies, units, effectiveAt) {
  const values = {};
  for (const currency of currencies) {
    for (const unit of units) {
      const current = getEffectiveSalePrice(
        product, unit.unitId, currency.code, effectiveAt
      );
      values[`${currency.code}|${unit.unitId}`] = current?.unitPrice ?? '';
    }
  }
  return values;
}

function ProductPricesModal({
  product,
  currencies,
  onClose,
  onSaved,
}) {
  const productUnits = Array.isArray(product?.units)
    ? product.units
    : [];
  const baseUnit = productUnits.find((unit) => unit.isBaseUnit) || null;
  const units = baseUnit
    ? [baseUnit, ...productUnits.filter((unit) => !unit.isBaseUnit)]
    : productUnits;

  const [effectiveAtValue, setEffectiveAtValue] = useState(
    () => getKabulDateTimeInputValue()
  );

  const [profitMarginValue, setProfitMarginValue] = useState(
    () => formatNumber(
      Number(product?.targetProfitMarginBasisPoints ?? 0) / 100,
      { maximumFractionDigits: 2 }
    )
  );
  const [hasCustomProfitMargin, setHasCustomProfitMargin] = useState(
    () => Boolean(
      product?.hasCustomProfitMargin ??
      (Number(product?.targetProfitMarginBasisPoints ?? 0) > 0)
    )
  );

  const baseCurrencyCode = product?.baseCurrencyCode || 'AFN';
  const baseCurrencyCost = (product?.unitCosts || []).find(
    (cost) => cost.currencyCode === baseCurrencyCode
  );

  const [priceValues, setPriceValues] = useState(() =>
    buildPriceValues(product, currencies, units, new Date().toISOString())
  );

  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState('');

  function updatePrice(currencyCode, unitId, value) {
    const key = `${currencyCode}|${unitId}`;
    setPriceValues((previous) => ({
      ...previous,
      [key]: normalizePriceInput(value),
    }));
    setFormError('');
  }

  function getCurrentValue(currencyCode, unitId) {
    return priceValues[`${currencyCode}|${unitId}`] ?? '';
  }

  function handleEffectiveAtChange(value) {
    setEffectiveAtValue(value);
    const parsed = parseKabulDateTime(value);
    if (!parsed) {
      setFormError('تاریخ و ساعت شروع اعتبار معتبر نیست.');
      return;
    }

    setPriceValues(
      buildPriceValues(product, currencies, units, parsed.toISOString())
    );
    setFormError('');
  }

  function getAutomaticBasePriceScaled() {
    if (!baseCurrencyCost) return null;

    const marginBasisPoints = parseProfitMarginToBasisPoints(
      profitMarginValue
    );
    if (marginBasisPoints === null) return null;

    const costScaled = BigInt(baseCurrencyCost.unitCostScaled);
    if (!hasCustomProfitMargin) {
      const applicableRule = (product.categoryPricingRules || [])
        .filter((rule) =>
          rule.customerGroup === 'retail' &&
          BigInt(rule.minimumCostScaled) <= costScaled
        )
        .sort((first, second) =>
          first.minimumCostScaled === second.minimumCostScaled
            ? 0
            : first.minimumCostScaled > second.minimumCostScaled ? -1 : 1
        )[0];
      if (applicableRule?.adjustmentType === 'percentage') {
        return (
          costScaled * (10_000n + BigInt(applicableRule.adjustmentValue)) + 5_000n
        ) / 10_000n <= MAX_SAFE_SCALED
          ? (
            costScaled * (10_000n + BigInt(applicableRule.adjustmentValue)) + 5_000n
          ) / 10_000n
          : null;
      }
      if (applicableRule?.adjustmentType === 'fixed') {
        const fixedPrice = costScaled + BigInt(applicableRule.adjustmentValue);
        return fixedPrice <= MAX_SAFE_SCALED ? fixedPrice : null;
      }
      return costScaled <= MAX_SAFE_SCALED ? costScaled : null;
    }

    const saleScaled = (
      costScaled * (10_000n + BigInt(marginBasisPoints)) + 5_000n
    ) / 10_000n;

    return saleScaled <= MAX_SAFE_SCALED ? saleScaled : null;
  }

  function getDerivedValue(currencyCode, unit) {
    if (!baseUnit) return null;

    const baseValue = getCurrentValue(currencyCode, baseUnit.unitId);
    if (baseValue) {
      const parsedBaseValue = parsePriceToScaled(baseValue);
      if (parsedBaseValue === null) return null;

      return unit.isBaseUnit
        ? Number(parsedBaseValue) / Number(PRICE_SCALE)
        : calculateDerivedPrice(baseValue, unit, baseUnit);
    }

    if (currencyCode !== baseCurrencyCode) return null;

    const automaticBasePrice = getAutomaticBasePriceScaled();
    if (automaticBasePrice === null) return null;

    if (unit.isBaseUnit) {
      return Number(automaticBasePrice) / Number(PRICE_SCALE);
    }

    return calculateDerivedPrice(
      formatScaledPrice(automaticBasePrice),
      unit,
      baseUnit
    );
  }

  async function handleSave(event) {
    event.preventDefault();

    if (isSaving) return;

    if (!baseUnit) {
      setFormError('واحد پایه برای این محصول پیدا نشد.');
      return;
    }

    const effectiveDate = parseKabulDateTime(effectiveAtValue);
    if (!effectiveDate) {
      setFormError('تاریخ و ساعت شروع اعتبار معتبر نیست.');
      return;
    }
    const effectiveAt = effectiveDate.toISOString();

    const targetProfitMarginBasisPoints = parseProfitMarginToBasisPoints(
      profitMarginValue
    );
    if (targetProfitMarginBasisPoints === null) {
      setFormError('درصد سود هدف باید عددی بین صفر تا ۱۰۰۰ و حداکثر دو رقم اعشار باشد.');
      return;
    }

    const prices = [];
    const removePrices = [];

    for (const currency of currencies) {
      for (const unit of units) {
        const value = getCurrentValue(currency.code, unit.unitId).trim();
        const existing = getEffectiveSalePrice(
          product, unit.unitId, currency.code, effectiveAt
        );

        if (value) {
          if (parsePriceToScaled(value) === null) {
            setFormError(
              `قیمت فروش ${unit.unitName} به ارز ${currency.code} باید عددی نامنفی با حداکثر شش رقم اعشار باشد.`
            );
            return;
          }

          prices.push({
            unitId: unit.unitId,
            currencyCode: currency.code,
            priceType: 'sale',
            unitPrice: value,
          });
        } else if (existing) {
          removePrices.push({
            unitId: unit.unitId,
            currencyCode: currency.code,
            priceType: 'sale',
          });
        }
      }
    }

    const savePrices = window.hesabyar?.products?.savePrices;

    if (typeof savePrices !== 'function') {
      setFormError('سرویس ذخیره قیمت محصولات در دسترس نیست.');
      return;
    }

    setIsSaving(true);
    setFormError('');

    try {
      const updatedProduct = await savePrices(product.id, {
        effectiveAt,
        prices,
        removePrices,
        targetProfitMarginBasisPoints,
        hasCustomProfitMargin,
      });

      if (!updatedProduct?.id) {
        throw new Error('پاسخ سرویس ذخیره قیمت معتبر نیست.');
      }

      onSaved(updatedProduct);
    } catch (error) {
      setFormError(
        error.message || 'ذخیره قیمت‌های محصول ناموفق بود.'
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div
      className="product-form-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSaving) {
          onClose();
        }
      }}
    >
      <section
        className="product-form-modal product-prices-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-prices-title"
      >
        <header className="product-form-header">
          <div>
            <h2 id="product-prices-title">
              مدیریت قیمت فروش
            </h2>
            <p>
              {product.name} ــ {product.code}
            </p>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="small"
            iconOnly
            disabled={isSaving}
            onClick={onClose}
            aria-label="بستن پنجره قیمت‌گذاری"
          >
            ×
          </Button>
        </header>

        <form onSubmit={handleSave}>
          <div className="product-form-body product-prices-body">
            <div className="product-prices-guidance">
              <strong>قاعده قیمت‌گذاری</strong>
              <p>
                قیمت فروش پایه با افزودن درصد سود هدف به بهای تمام‌شده محاسبه می‌شود.
                قیمت واحدهای دیگر بر اساس نسبت تبدیل از قیمت پایه به دست می‌آید.
                اگر برای یک واحد نرخ تجاری متفاوتی داری، قیمت مستقل همان واحد را وارد کن.
              </p>
              <small>
                قیمت مستقلِ ثبت‌شده بر قیمت محاسبه‌شده اولویت دارد؛ خالی گذاشتن فیلد واحد فرعی یعنی استفاده از قیمت محاسبه‌شده.
              </small>
            </div>

            <section className="product-profit-settings">
              <label className="product-custom-margin-toggle">
                <input
                  type="checkbox"
                  checked={hasCustomProfitMargin}
                  onChange={(event) => setHasCustomProfitMargin(event.target.checked)}
                  disabled={isSaving}
                />
                <span>برای این کالا درصد سود اختصاصی اعمال شود</span>
              </label>

              <label className="product-prices-field">
                <span className="product-prices-field-label">
                  درصد سود اختصاصی کالا
                </span>
                <span className="product-prices-input-wrap product-profit-input-wrap">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={profitMarginValue}
                    onChange={(event) => {
                      setProfitMarginValue(normalizePriceInput(event.target.value));
                      setFormError('');
                    }}
                    aria-label="درصد سود هدف"
                    disabled={isSaving || !hasCustomProfitMargin}
                    autoComplete="off"
                  />
                  <small>٪</small>
                </span>
                <small className="product-prices-hint">
                  {hasCustomProfitMargin
                    ? 'این درصد برای همین کالا و همه گروه‌های مشتری استفاده می‌شود.'
                    : 'در حالت غیرفعال، قواعد سود دسته‌بندی برای هر گروه مشتری اعمال می‌شود.'}
                  {' '}قیمت فروش دستی همچنان اولویت بالاتر دارد.
                </small>
              </label>

              <div className="product-profit-cost-preview">
                <span>بهای تمام‌شده واحد پایه ({baseCurrencyCode})</span>
                <strong>
                  {baseCurrencyCost
                    ? formatNumber(baseCurrencyCost.unitCost, { maximumFractionDigits: 6 })
                    : 'پس از ثبت ورود کالا محاسبه می‌شود'}
                </strong>
                {baseCurrencyCost?.isLastKnown && (
                  <small>موجودی فعلی تمام شده است؛ آخرین بهای ثبت‌شده نمایش داده می‌شود.</small>
                )}
                {baseCurrencyCost && (
                  <>
                    <span>قیمت فروش پیشنهادی خرده‌فروشی</span>
                    <strong>
                      {getAutomaticBasePriceScaled() === null
                        ? 'قابل محاسبه نیست'
                        : formatNumber(
                            Number(getAutomaticBasePriceScaled()) / Number(PRICE_SCALE),
                            { maximumFractionDigits: 6 }
                          )}
                    </strong>
                  </>
                )}
              </div>
            </section>

            <label className="product-prices-effective-field">
              <span>تاریخ و ساعت شروع اعتبار (به وقت کابل)</span>
              <input
                type="datetime-local"
                value={effectiveAtValue}
                onChange={(event) => handleEffectiveAtChange(event.target.value)}
                aria-label="تاریخ و ساعت شروع اعتبار"
                required
                disabled={isSaving}
              />
              <small>
                قیمت‌های واردشده از این زمان معتبر می‌شوند؛ قیمت قبلی تا پیش از آن حفظ خواهد شد.
              </small>
            </label>

            {currencies.length === 0 && (
              <div className="product-prices-empty">
                هیچ ارز فعالی برای ثبت قیمت فروش وجود ندارد.
              </div>
            )}

            {currencies.map((currency) => (
              <section
                className="product-prices-currency-section"
                key={currency.code}
              >
                <div className="product-prices-currency-heading">
                  <strong>{currency.name || currency.code}</strong>
                  <span>{currency.code}</span>
                </div>

                <div className="product-prices-grid">
                  {units.map((unit) => {
                    const value = getCurrentValue(currency.code, unit.unitId);
                    const derivedValue = getDerivedValue(currency.code, unit);
                    const unitLabel = [
                      unit.unitName,
                      unit.unitSymbol,
                    ].filter(Boolean).join(' ');

                    return (
                      <label
                        className="product-prices-field"
                        key={unit.productUnitId || unit.unitId}
                      >
                        <span className="product-prices-field-label">
                          قیمت فروش {unit.isBaseUnit ? 'واحد پایه' : unitLabel}
                        </span>

                        <span className="product-prices-input-wrap">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={value}
                            onChange={(event) =>
                              updatePrice(currency.code, unit.unitId, event.target.value)
                            }
                            placeholder={
                              unit.isBaseUnit
                                ? 'قیمت مرجع'
                                : 'خالی = محاسبه خودکار'
                            }
                            aria-label={`قیمت فروش ${unit.unitName} (${currency.code})`}
                            disabled={isSaving}
                            autoComplete="off"
                          />
                          <small>{currency.symbol || currency.code}</small>
                        </span>

                        {unit.isBaseUnit ? (
                          <small className="product-prices-hint">
                            {value
                              ? 'قیمت فروش دستی؛ بر قیمت محاسبه‌شده اولویت دارد.'
                              : getDerivedValue(currency.code, unit) !== null
                                ? 'خالی گذاشتن فیلد یعنی استفاده از قواعد دسته‌بندی یا سود اختصاصی کالا.'
                                : 'مبنای محاسبه قیمت واحدهای دیگر'}
                          </small>
                        ) : value ? (
                          <small className="product-prices-hint">
                            قیمت مستقل این واحد
                          </small>
                        ) : derivedValue !== null ? (
                          <small className="product-prices-hint">
                            معادل محاسبه‌شده: {formatNumber(derivedValue, {
                              maximumFractionDigits: 6,
                            })} {currency.symbol || currency.code}
                          </small>
                        ) : (
                          <small className="product-prices-hint">
                            {currency.code === baseCurrencyCode && baseCurrencyCost
                              ? 'قیمت واحد از بهای تمام‌شده، سود هدف و نسبت تبدیل محاسبه می‌شود.'
                              : 'برای محاسبه خودکار، ابتدا قیمت واحد پایه را مشخص کن.'}
                          </small>
                        )}
                      </label>
                    );
                  })}
                </div>
              </section>
            ))}

            {formError && (
              <Alert
                variant="danger"
                role="alert"
                className="product-prices-error"
              >
                {formError}
              </Alert>
            )}
          </div>

          <footer className="product-prices-footer">
            <Button
              type="button"
              variant="secondary"
              disabled={isSaving}
              onClick={onClose}
            >
              انصراف
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={isSaving}
              disabled={currencies.length === 0 || !baseUnit}
            >
              ذخیره قیمت‌ها
            </Button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default ProductPricesModal;
