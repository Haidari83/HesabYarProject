import { useEffect, useMemo, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import FormField from '../../components/ui/FormField';
import KeyboardSelect from '../../components/ui/KeyboardSelect';

import './pricing-rules-page.css';

const CUSTOMER_GROUP_OPTIONS = [
  { value: 'retail', label: 'مشتری عادی و تکی' },
  { value: 'wholesale', label: 'عمده‌فروش' },
  { value: 'partner', label: 'همکار' },
];

function createEmptyRule() {
  return {
    rowId: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    minimumCost: '',
    adjustmentType: 'percentage',
    adjustmentValue: '',
  };
}

function mapRules(rules, categoryId, group) {
  return (rules || [])
    .filter((rule) => rule.categoryId === categoryId && rule.customerGroup === group)
    .sort((first, second) => second.minimumCostScaled - first.minimumCostScaled)
    .map((rule) => ({
      rowId: rule.id,
      minimumCost: String(rule.minimumCost),
      adjustmentType: rule.adjustmentType,
      adjustmentValue: rule.adjustmentType === 'percentage'
        ? String(rule.adjustmentPercent)
        : String(rule.adjustmentAmount),
    }));
}

function PricingRulesPage() {
  const [settings, setSettings] = useState(null);
  const [categoryId, setCategoryId] = useState('');
  const [customerGroup, setCustomerGroup] = useState('retail');
  const [rules, setRules] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const list = window.hesabyar?.pricingRules?.list;
        if (typeof list !== 'function') {
          throw new Error('سرویس دریافت قواعد قیمت‌گذاری در دسترس نیست.');
        }
        const result = await list();
        if (
          !result ||
          !Array.isArray(result.categories) ||
          !Array.isArray(result.rules) ||
          !Array.isArray(result.customerGroups)
        ) {
          throw new Error('اطلاعات قواعد قیمت‌گذاری معتبر نیست.');
        }
        if (active) {
          setSettings(result);
          setCategoryId(result.categories[0]?.id || '');
        }
      } catch (error) {
        if (active) setLoadError(error?.message || 'دریافت قواعد قیمت‌گذاری ناموفق بود.');
      } finally {
        if (active) setIsLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!settings || !categoryId) {
      setRules([]);
      return;
    }
    setRules(mapRules(settings.rules, categoryId, customerGroup));
  }, [settings, categoryId, customerGroup]);

  useEffect(() => {
    if (!successMessage) return undefined;
    const timeout = setTimeout(() => setSuccessMessage(''), 3000);
    return () => clearTimeout(timeout);
  }, [successMessage]);

  const selectedCategory = useMemo(
    () => settings?.categories.find((category) => category.id === categoryId) || null,
    [settings, categoryId]
  );

  function updateRule(rowId, field, value) {
    setRules((previous) => previous.map((rule) =>
      rule.rowId === rowId ? { ...rule, [field]: value } : rule
    ));
    setFormError('');
    setSuccessMessage('');
  }

  function addRule() {
    setRules((previous) => [...previous, createEmptyRule()]);
    setFormError('');
    setSuccessMessage('');
  }

  function removeRule(rowId) {
    setRules((previous) => previous.filter((rule) => rule.rowId !== rowId));
    setFormError('');
    setSuccessMessage('');
  }

  async function handleSave(event) {
    event.preventDefault();
    if (isSaving || !categoryId) return;

    for (let index = 0; index < rules.length; index += 1) {
      const rule = rules[index];
      if (!rule.minimumCost.trim() || !rule.adjustmentValue.trim()) {
        setFormError(`آستانه و مقدار افزایش در ردیف ${index + 1} را کامل کنید.`);
        return;
      }
    }

    setIsSaving(true);
    setFormError('');
    setSuccessMessage('');
    try {
      const save = window.hesabyar?.pricingRules?.save;
      if (typeof save !== 'function') {
        throw new Error('سرویس ذخیره قواعد قیمت‌گذاری در دسترس نیست.');
      }
      const result = await save({
        categoryId,
        customerGroup,
        rules: rules.map((rule) => ({
          minimumCost: rule.minimumCost,
          adjustmentType: rule.adjustmentType,
          adjustmentValue: rule.adjustmentValue,
        })),
      });
      if (!result || !Array.isArray(result.rules)) {
        throw new Error('پاسخ ذخیره قواعد قیمت‌گذاری معتبر نیست.');
      }
      setSettings(result);
      setSuccessMessage(`قواعد «${selectedCategory?.name || ''}» ذخیره شد.`);
    } catch (error) {
      setFormError(error?.message || 'ذخیره قواعد قیمت‌گذاری ناموفق بود.');
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading) {
    return <div className="pricing-rules-state">در حال دریافت تنظیمات قیمت‌گذاری...</div>;
  }
  if (loadError) {
    return <div className="pricing-rules-page"><Alert variant="danger" role="alert">{loadError}</Alert></div>;
  }
  if (!settings || settings.categories.length === 0) {
    return (
      <div className="pricing-rules-page">
        <Alert variant="info">هنوز دسته‌بندی فعالی ثبت نشده است. ابتدا یک دسته‌بندی ایجاد کنید.</Alert>
      </div>
    );
  }

  return (
    <div className="pricing-rules-page">
      <section className="pricing-rules-intro">
        <div>
          <h2>قواعد افزایش قیمت بر اساس بهای تمام‌شده</h2>
          <p>برای هر دسته‌بندی و گروه مشتری، آستانه‌های مستقل تعیین کنید. مبنای آستانه، بهای تمام‌شده واحد پایه است.</p>
        </div>
        <span className="pricing-rules-currency">
          ارز مبنا: <strong>{settings.baseCurrencyCode}</strong>
        </span>
      </section>

      <section className="pricing-rules-panel">
        <div className="pricing-rules-selection">
          <FormField label="دسته‌بندی کالا">
            <KeyboardSelect
              value={categoryId}
              options={settings.categories.map((category) => ({
                value: category.id,
                label: category.name,
              }))}
              onChange={setCategoryId}
              disabled={isSaving}
            />
          </FormField>
          <FormField label="گروه مشتری">
            <KeyboardSelect
              value={customerGroup}
              options={CUSTOMER_GROUP_OPTIONS}
              onChange={setCustomerGroup}
              disabled={isSaving}
            />
          </FormField>
        </div>

        <div className="pricing-rules-help">
          <strong>نحوه اعمال آستانه‌ها</strong>
          <p>سیستم فقط بالاترین آستانه‌ای را که بهای تمام‌شده به آن رسیده است انتخاب می‌کند؛ افزایش‌های ردیف‌ها با هم جمع نمی‌شوند.</p>
        </div>

        <form onSubmit={handleSave}>
          <div className="pricing-rules-table-wrap">
            <table className="pricing-rules-table">
              <thead>
                <tr>
                  <th>بهای تمام‌شده از</th>
                  <th>نوع افزایش</th>
                  <th>مقدار افزایش</th>
                  <th>عملیات</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule, index) => (
                  <tr key={rule.rowId}>
                    <td>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={rule.minimumCost}
                        aria-label={`آستانه بهای تمام‌شده ردیف ${index + 1}`}
                        placeholder="مثلاً ۵۰۰"
                        disabled={isSaving}
                        onChange={(event) => updateRule(rule.rowId, 'minimumCost', event.target.value)}
                      />
                    </td>
                    <td>
                      <select
                        value={rule.adjustmentType}
                        disabled={isSaving}
                        aria-label={`نوع افزایش ردیف ${index + 1}`}
                        onChange={(event) => updateRule(rule.rowId, 'adjustmentType', event.target.value)}
                      >
                        <option value="percentage">درصدی</option>
                        <option value="fixed">مبلغ ثابت</option>
                      </select>
                    </td>
                    <td>
                      <div className="pricing-rules-value-input">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rule.adjustmentValue}
                          aria-label={`مقدار افزایش ردیف ${index + 1}`}
                          placeholder={rule.adjustmentType === 'percentage' ? 'مثلاً ۱۵' : 'مثلاً ۵۰'}
                          disabled={isSaving}
                          onChange={(event) => updateRule(rule.rowId, 'adjustmentValue', event.target.value)}
                        />
                        <span>{rule.adjustmentType === 'percentage' ? '٪' : settings.baseCurrencyCode}</span>
                      </div>
                    </td>
                    <td>
                      <Button type="button" variant="danger" size="small" disabled={isSaving} onClick={() => removeRule(rule.rowId)}>
                        حذف
                      </Button>
                    </td>
                  </tr>
                ))}
                {rules.length === 0 && (
                  <tr>
                    <td colSpan="4" className="pricing-rules-empty">
                      برای این گروه هنوز قاعده‌ای ثبت نشده است. ذخیره فهرست خالی، قواعد پیشین همین گروه را حذف می‌کند.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="pricing-rules-actions">
            <Button type="button" variant="secondary" disabled={isSaving || rules.length >= 100} onClick={addRule}>
              افزودن آستانه
            </Button>
            <Button type="submit" variant="primary" loading={isSaving} disabled={isSaving}>
              ذخیره قواعد این گروه
            </Button>
          </div>
        </form>

        {formError && <Alert variant="danger" role="alert">{formError}</Alert>}
      </section>

      {successMessage && <div className="pricing-rules-toast" role="status">{successMessage}</div>}
    </div>
  );
}

export default PricingRulesPage;
