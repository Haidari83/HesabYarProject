import { useMemo, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import { formatNumber } from '../../utils/numberFormat';

import './bulk-product-prices-modal.css';

function normalizePrice(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[٫]/g, '.')
    .replace(/[٬,\s]/g, '');
}

function formatPrice(value) {
  const normalized = normalizePrice(value);
  if (!/^\d+(?:\.\d*)?$/.test(normalized)) return String(value ?? '');
  const [whole, fraction] = normalized.split('.');
  const grouped = Number(whole).toLocaleString('en-US');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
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

function BulkProductPricesModal({
  products,
  currencies,
  onClose,
  onSaved,
}) {
  const [effectiveAtValue, setEffectiveAtValue] = useState(() => getKabulDateTimeInputValue());
  const [values, setValues] = useState({});
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: products.length });
  const [results, setResults] = useState({});
  const [error, setError] = useState('');

  const pendingProducts = useMemo(
    () => products.filter((product) => !results[product.id]?.success),
    [products, results]
  );

  function updateValue(productId, currencyCode, value) {
    const key = `${productId}|${currencyCode}`;
    setValues((previous) => ({
      ...previous,
      [key]: normalizePrice(value),
    }));
    setError('');
  }

  async function handleSave(event) {
    event.preventDefault();
    if (saving || pendingProducts.length === 0) return;

    if (currencies.length === 0) {
      setError('هیچ ارز فعالی در سیستم وجود ندارد. ابتدا ارز موردنیاز را در تنظیمات ارزها فعال کن.');
      return;
    }

    const effectiveDate = parseKabulDateTime(effectiveAtValue);
    if (!effectiveDate) {
      setError('تاریخ و ساعت شروع اعتبار معتبر نیست.');
      return;
    }

    const prepared = [];
    for (const product of pendingProducts) {
      const baseUnit = product.units?.find((unit) => unit.isBaseUnit);
      if (!baseUnit) {
        setError(`واحد پایه کالای «${product.name}» پیدا نشد.`);
        return;
      }

      const prices = [];
      for (const currency of currencies) {
        const value = String(values[`${product.id}|${currency.code}`] ?? '').trim();
        if (!value) continue;
        if (!/^\d+(?:\.\d{1,6})?$/.test(normalizePrice(value))) {
          setError(`قیمت کالای «${product.name}» به ارز ${currency.code} نامعتبر است؛ حداکثر شش رقم اعشار مجاز است.`);
          return;
        }
        prices.push({
          unitId: baseUnit.unitId,
          currencyCode: currency.code,
          priceType: 'sale',
          unitPrice: normalizePrice(value),
        });
      }

      if (prices.length === 0) {
        setError(`برای کالای «${product.name}» دست‌کم یک قیمت به یکی از ارزها وارد کن.`);
        return;
      }
      prepared.push({ product, prices });
    }

    const savePrices = window.hesabyar?.products?.savePrices;
    if (typeof savePrices !== 'function') {
      setError('سرویس ذخیره قیمت محصولات در دسترس نیست.');
      return;
    }

    setSaving(true);
    setError('');
    let completed = 0;
    setProgress({ done: 0, total: prepared.length });

    const nextResults = { ...results };
    for (const item of prepared) {
      try {
        const updatedProduct = await savePrices(item.product.id, {
          effectiveAt: effectiveDate.toISOString(),
          prices: item.prices,
          removePrices: [],
        });
        if (!updatedProduct?.id) throw new Error('پاسخ سرویس ذخیره قیمت معتبر نیست.');
        nextResults[item.product.id] = { success: true };
        onSaved(updatedProduct);
      } catch (saveError) {
        nextResults[item.product.id] = {
          success: false,
          message: saveError.message || 'ذخیره قیمت ناموفق بود.',
        };
      }
      completed += 1;
      setProgress({ done: completed, total: prepared.length });
      setResults({ ...nextResults });
    }

    setSaving(false);
  }

  return (
    <div className="bulk-prices-backdrop">
      <section className="bulk-prices-page" role="dialog" aria-modal="true" aria-labelledby="bulk-prices-title">
        <header className="bulk-prices-header">
          <div>
            <span className="bulk-prices-eyebrow">قیمت‌گذاری گروهی</span>
            <h2 id="bulk-prices-title">ثبت قیمت اختصاصی برای کالاهای انتخاب‌شده</h2>
            <p>برای هر کالا، قیمت واحد پایه را به ارزهای موردنیاز وارد کن. قیمت واحدهای دیگر بر اساس ضریب تبدیل محاسبه می‌شود.</p>
          </div>
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>بستن</Button>
        </header>

        <div className="bulk-prices-summary">
          <strong>{formatNumber(products.length)} کالا انتخاب شده</strong>
          <span>{formatNumber(Object.values(results).filter((item) => item.success).length)} کالا با موفقیت ذخیره شده</span>
          {pendingProducts.length === 0 && products.length > 0 && <span className="bulk-prices-success">همه قیمت‌ها ثبت شدند.</span>}
        </div>

        <label className="bulk-prices-effective">
          <span>تاریخ و ساعت شروع اعتبار (به وقت کابل)</span>
          <input
            type="datetime-local"
            value={effectiveAtValue}
            onChange={(event) => setEffectiveAtValue(event.target.value)}
            disabled={saving}
          />
        </label>

        {currencies.length === 0 ? (
          <Alert variant="warning">هیچ ارز فعالی برای قیمت‌گذاری پیدا نشد. وضعیت ارزها را در تنظیمات ارز بررسی کن.</Alert>
        ) : (
          <form onSubmit={handleSave}>
            <div className="bulk-prices-product-list">
              {products.map((product) => {
                const baseUnit = product.units?.find((unit) => unit.isBaseUnit);
                const result = results[product.id];
                return (
                  <article className={`bulk-prices-product-card ${result?.success ? 'is-saved' : ''}`} key={product.id}>
                    <div className="bulk-prices-product-heading">
                      <div>
                        <strong>{product.name}</strong>
                        <small>{product.code} · {product.categoryName || 'بدون دسته‌بندی'}</small>
                      </div>
                      {result?.success ? (
                        <span className="bulk-prices-status success">ثبت شد</span>
                      ) : result?.message ? (
                        <span className="bulk-prices-status error">نیازمند بررسی</span>
                      ) : null}
                    </div>
                    {!baseUnit ? (
                      <p className="bulk-prices-error-text">واحد پایه برای این کالا تعریف نشده است.</p>
                    ) : (
                      <div className="bulk-prices-fields">
                        {currencies.map((currency) => (
                          <label className="bulk-prices-field" key={currency.code}>
                            <span>{currency.name || currency.code} <small>{currency.code}</small></span>
                            <div>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={values[`${product.id}|${currency.code}`] ?? ''}
                                onChange={(event) => updateValue(product.id, currency.code, event.target.value)}
                                onFocus={(event) => updateValue(product.id, currency.code, normalizePrice(event.target.value))}
                                onBlur={(event) => setValues((previous) => ({
                                  ...previous,
                                  [`${product.id}|${currency.code}`]: formatPrice(event.target.value),
                                }))}
                                placeholder="قیمت فروش واحد پایه"
                                aria-label={`قیمت فروش واحد پایه ${product.name} (${currency.code})`}
                                disabled={saving || result?.success}
                              />
                              <small>{currency.symbol || currency.code}</small>
                            </div>
                          </label>
                        ))}
                      </div>
                    )}
                    {result?.message && <p className="bulk-prices-error-text">{result.message}</p>}
                    {baseUnit && <small className="bulk-prices-unit-note">واحد پایه: {baseUnit.unitName} {baseUnit.unitSymbol || ''}</small>}
                  </article>
                );
              })}
            </div>

            {error && <Alert variant="danger">{error}</Alert>}

            {saving && (
              <div className="bulk-prices-progress">
                در حال ذخیره {formatNumber(progress.done)} از {formatNumber(progress.total)} کالا...
                <progress value={progress.done} max={Math.max(progress.total, 1)} />
              </div>
            )}

            <footer className="bulk-prices-footer">
              <span>قیمت‌های ثبت‌شده برای هر کالا بر قواعد دسته‌بندی اولویت خواهند داشت.</span>
              <div>
                <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>انصراف</Button>
                <Button type="submit" disabled={saving || pendingProducts.length === 0 || currencies.length === 0} loading={saving}>
                  {pendingProducts.length === 0 ? 'قیمت همه کالاها ثبت شد' : `ثبت قیمت ${formatNumber(pendingProducts.length)} کالا`}
                </Button>
              </div>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}

export default BulkProductPricesModal;
