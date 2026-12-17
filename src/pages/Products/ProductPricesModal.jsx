import { useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import { formatNumber } from '../../utils/numberFormat';

import './product-form-modal.css';
import './product-prices-modal.css';

const PRICE_SCALE = 1_000_000n;
const MAX_SAFE_SCALED = BigInt(Number.MAX_SAFE_INTEGER);

// تبدیل ارقام فارسی و عربی و یکسان‌سازی جداکننده اعشار
function formatPriceInput(value) {
  const normalized = normalizePriceInput(value);
  if (!/^\\d+(?:\\.\\d*)?$/.test(normalized)) return String(value ?? '');
  const [whole, fraction] = normalized.split('.');
  const grouped = Number(whole).toLocaleString('en-US');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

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

  function getDerivedValue(currencyCode, unit) {
    if (!baseUnit || unit.isBaseUnit) return null;

    return calculateDerivedPrice(
      getCurrentValue(currencyCode, baseUnit.unitId),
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
                قیمت واحد پایه را با توجه به بهای تمام‌شده و حاشیه سود هدف تعیین کن.
                قیمت سایر واحدها به نسبت تبدیل آن‌ها از واحد پایه محاسبه می‌شود.
                اگر برای یک واحد نرخ تجاری متفاوتی داری، قیمت مستقل همان واحد را وارد کن.
              </p>
              <small>
                قیمت مستقلِ ثبت‌شده بر قیمت محاسبه‌شده اولویت دارد؛ خالی گذاشتن فیلد واحد فرعی یعنی استفاده از قیمت محاسبه‌شده.
              </small>
            </div>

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
                            onFocus={(event) => {
                              updatePrice(currency.code, unit.unitId, normalizePriceInput(event.target.value));
                            }}
                            onBlur={(event) => {
                              const key = `${currency.code}|${unit.unitId}`;
                              setPriceValues((previous) => ({
                                ...previous,
                                [key]: formatPriceInput(event.target.value),
                              }));
                              setFormError('');
                            }}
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
                            مبنای محاسبه قیمت واحدهای دیگر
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
                            برای محاسبه خودکار، قیمت واحد پایه را وارد کن.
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
