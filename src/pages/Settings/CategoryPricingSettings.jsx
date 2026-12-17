import { useEffect, useMemo, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';

import { formatNumber } from '../../utils/numberFormat';

import './category-pricing-settings.css';

const GROUPS = [
  { id: 'retail', label: 'مشتری عادی و خرده‌فروشی' },
  { id: 'wholesale', label: 'عمده‌فروش' },
  { id: 'partner', label: 'همکار' },
];

function createEmptyRule(group, index = 0) {
  return {
    id: `new-${group}-${Date.now()}-${index}`,
    customerGroup: group,
    minimumCost: '0',
    adjustmentType: 'percentage',
    adjustmentValue: '',
  };
}

function toGroupState(rules = []) {
  return Object.fromEntries(GROUPS.map((group) => [
    group.id,
    rules
      .filter((rule) => rule.customerGroup === group.id)
      .map((rule) => ({
        id: rule.id,
        customerGroup: group.id,
        minimumCost: String(rule.minimumCost),
        adjustmentType: rule.adjustmentType,
        adjustmentValue: String(rule.adjustmentValue),
      })),
  ]));
}

function CategoryPricingSettings() {
  const [settings, setSettings] = useState(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [activeGroup, setActiveGroup] = useState('retail');
  const [groupRules, setGroupRules] = useState(() => toGroupState());
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    let active = true;
    async function loadSettings() {
      try {
        const getSettings = window.hesabyar?.categoryPricing?.getSettings;
        if (typeof getSettings !== 'function') {
          throw new Error('سرویس تنظیمات قیمت‌گذاری در دسترس نیست.');
        }
        const result = await getSettings();
        if (!result || !Array.isArray(result.categories) || !Array.isArray(result.rules)) {
          throw new Error('اطلاعات قواعد قیمت‌گذاری معتبر نیست.');
        }
        if (!active) return;
        setSettings(result);
        const firstCategoryId = result.categories[0]?.id || '';
        setSelectedCategoryId(firstCategoryId);
        setGroupRules(toGroupState(
          result.rules.filter((rule) => rule.categoryId === firstCategoryId)
        ));
      } catch (loadError) {
        if (active) setError(loadError.message || 'دریافت تنظیمات ناموفق بود.');
      } finally {
        if (active) setIsLoading(false);
      }
    }
    void loadSettings();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timeoutId = setTimeout(() => setToast(''), 3000);
    return () => clearTimeout(timeoutId);
  }, [toast]);

  const selectedCategory = useMemo(
    () => settings?.categories.find((category) => category.id === selectedCategoryId) || null,
    [settings, selectedCategoryId]
  );

  const visibleRules = groupRules[activeGroup] || [];

  function handleCategoryChange(categoryId) {
    setSelectedCategoryId(categoryId);
    setGroupRules(toGroupState(
      (settings?.rules || []).filter((rule) => rule.categoryId === categoryId)
    ));
  }

  function updateRule(ruleId, changes) {
    setGroupRules((previous) => ({
      ...previous,
      [activeGroup]: (previous[activeGroup] || []).map((rule) =>
        rule.id === ruleId ? { ...rule, ...changes } : rule
      ),
    }));
  }

  function addRule() {
    setGroupRules((previous) => ({
      ...previous,
      [activeGroup]: [
        ...(previous[activeGroup] || []),
        createEmptyRule(activeGroup, previous[activeGroup]?.length || 0),
      ],
    }));
  }

  function removeRule(ruleId) {
    setGroupRules((previous) => ({
      ...previous,
      [activeGroup]: (previous[activeGroup] || []).filter((rule) => rule.id !== ruleId),
    }));
  }

  async function handleSave() {
    if (!selectedCategoryId || isSaving) return;
    const rules = GROUPS.flatMap((group) =>
      (groupRules[group.id] || []).map((rule) => ({
        customerGroup: group.id,
        minimumCost: rule.minimumCost,
        adjustmentType: rule.adjustmentType,
        adjustmentValue: rule.adjustmentValue,
      }))
    );
    const saveSettings = window.hesabyar?.categoryPricing?.saveSettings;
    if (typeof saveSettings !== 'function') {
      setError('سرویس ذخیره قواعد قیمت‌گذاری در دسترس نیست.');
      return;
    }

    setIsSaving(true);
    setError('');
    try {
      const result = await saveSettings({
        categoryId: selectedCategoryId,
        rules,
      });
      if (!result || !Array.isArray(result.rules)) {
        throw new Error('پاسخ ذخیره قواعد قیمت‌گذاری معتبر نیست.');
      }
      setSettings(result);
      setGroupRules(toGroupState(
        result.rules.filter((rule) => rule.categoryId === selectedCategoryId)
      ));
      setToast('قواعد قیمت‌گذاری دسته‌بندی ذخیره شد.');
    } catch (saveError) {
      setError(saveError.message || 'ذخیره قواعد قیمت‌گذاری ناموفق بود.');
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading) {
    return <div className="category-pricing-loading">در حال دریافت قواعد قیمت‌گذاری...</div>;
  }

  if (!settings?.categories?.length) {
    return (
      <div className="category-pricing-page">
        <EmptyState
          title="دسته‌بندی فعالی وجود ندارد"
          description="ابتدا در بخش دسته‌بندی محصولات یک دسته‌بندی فعال ایجاد کن."
        />
      </div>
    );
  }

  return (
    <div className="category-pricing-page">
      <section className="category-pricing-intro">
        <div>
          <h2>قواعد سود و قیمت‌گذاری دسته‌بندی‌ها</h2>
          <p>
            برای هر دسته‌بندی، آستانه‌های بهای تمام‌شده و مقدار افزایش قیمت را
            جداگانه برای خرده‌فروشی، عمده‌فروشی و همکار تعریف کن.
          </p>
        </div>
        <span className="category-pricing-currency">
          ارز مبنا: {settings.baseCurrencyCode}
        </span>
      </section>

      <section className="category-pricing-panel">
        <label className="category-pricing-category-field">
          <span>دسته‌بندی محصول</span>
          <select
            value={selectedCategoryId}
            onChange={(event) => handleCategoryChange(event.target.value)}
            disabled={isSaving}
          >
            {settings.categories.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </select>
        </label>

        {selectedCategory && (
          <p className="category-pricing-category-hint">
            قواعد زیر فقط برای کالاهای دسته «{selectedCategory.name}» استفاده می‌شوند.
          </p>
        )}

        <div className="category-pricing-groups" role="tablist" aria-label="گروه مشتری">
          {GROUPS.map((group) => (
            <button
              type="button"
              key={group.id}
              role="tab"
              aria-selected={activeGroup === group.id}
              className={activeGroup === group.id ? 'is-active' : ''}
              onClick={() => setActiveGroup(group.id)}
            >
              {group.label}
              <small>{formatNumber(groupRules[group.id]?.length || 0)} قاعده</small>
            </button>
          ))}
        </div>

        <div className="category-pricing-rule-heading">
          <div>
            <h3>{GROUPS.find((group) => group.id === activeGroup)?.label}</h3>
            <p>بالاترین آستانه‌ای که بهای تمام‌شده به آن رسیده باشد انتخاب می‌شود؛ درصدها و مبالغ با هم جمع نمی‌شوند.</p>
          </div>
          <Button type="button" variant="secondary" onClick={addRule} disabled={isSaving}>
            افزودن آستانه
          </Button>
        </div>

        {visibleRules.length === 0 ? (
          <div className="category-pricing-empty">
            برای این گروه هنوز قاعده‌ای تعریف نشده است. در این صورت سود اختصاصی کالا یا منطق پیش‌فرض قیمت‌گذاری استفاده می‌شود.
          </div>
        ) : (
          <div className="category-pricing-table-wrap">
            <table className="category-pricing-table">
              <thead>
                <tr>
                  <th>از بهای تمام‌شده</th>
                  <th>نوع افزایش</th>
                  <th>مقدار افزایش</th>
                  <th>عملیات</th>
                </tr>
              </thead>
              <tbody>
                {visibleRules.map((rule) => (
                  <tr key={rule.id}>
                    <td>
                      <label className="category-pricing-input">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rule.minimumCost}
                          onChange={(event) => updateRule(rule.id, { minimumCost: event.target.value })}
                          aria-label="آستانه بهای تمام‌شده"
                          disabled={isSaving}
                        />
                        <small>{settings.baseCurrencyCode}</small>
                      </label>
                    </td>
                    <td>
                      <select
                        value={rule.adjustmentType}
                        onChange={(event) => updateRule(rule.id, {
                          adjustmentType: event.target.value,
                          adjustmentValue: '',
                        })}
                        aria-label="نوع افزایش قیمت"
                        disabled={isSaving}
                      >
                        <option value="percentage">درصدی</option>
                        <option value="fixed">مبلغ ثابت</option>
                      </select>
                    </td>
                    <td>
                      <label className="category-pricing-input">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rule.adjustmentValue}
                          onChange={(event) => updateRule(rule.id, { adjustmentValue: event.target.value })}
                          aria-label="مقدار افزایش قیمت"
                          disabled={isSaving}
                        />
                        <small>
                          {rule.adjustmentType === 'percentage' ? '٪' : settings.baseCurrencyCode}
                        </small>
                      </label>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="category-pricing-remove"
                        onClick={() => removeRule(rule.id)}
                        disabled={isSaving}
                      >
                        حذف
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {error && <Alert variant="danger" role="alert">{error}</Alert>}

        <div className="category-pricing-footer">
          <span>برای حذف همه قواعد این دسته‌بندی و گروه‌ها، همه ردیف‌ها را حذف و ذخیره کن.</span>
          <Button type="button" variant="primary" loading={isSaving} onClick={handleSave}>
            ذخیره قواعد دسته‌بندی
          </Button>
        </div>
      </section>

      {toast && (
        <div className="category-pricing-toast" role="status">{toast}</div>
      )}
    </div>
  );
}

export default CategoryPricingSettings;
