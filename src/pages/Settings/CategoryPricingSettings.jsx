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
  const [selectedCategoryIds, setSelectedCategoryIds] = useState([]);
  const [rulesTemplateCategoryId, setRulesTemplateCategoryId] = useState('');
  const [activeGroup, setActiveGroup] = useState('retail');
  const [groupRules, setGroupRules] = useState(() => toGroupState());
  const [isRulesDirty, setIsRulesDirty] = useState(false);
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
        setSelectedCategoryIds(firstCategoryId ? [firstCategoryId] : []);
        setRulesTemplateCategoryId(firstCategoryId);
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

  const selectedCategories = useMemo(
    () => (settings?.categories || []).filter(
      (category) => selectedCategoryIds.includes(category.id)
    ),
    [settings, selectedCategoryIds]
  );

  const rulesTemplateCategory = useMemo(
    () => settings?.categories.find(
      (category) => category.id === rulesTemplateCategoryId
    ) || null,
    [settings, rulesTemplateCategoryId]
  );

  const visibleRules = groupRules[activeGroup] || [];
  const allCategoriesSelected = Boolean(
    settings?.categories?.length &&
    selectedCategoryIds.length === settings.categories.length
  );

  function updateSelectedCategories(nextIds) {
    const orderedIds = (settings?.categories || [])
      .filter((category) => nextIds.includes(category.id))
      .map((category) => category.id);

    setSelectedCategoryIds(orderedIds);

    // اگر قواعد ویرایش نشده‌اند، قواعد نخستین دسته انتخاب‌شده به‌عنوان الگو بارگذاری می‌شوند.
    // اگر کاربر در حال ویرایش است، متن ویرایش‌شده حفظ می‌شود تا با تغییر انتخاب از بین نرود.
    if (!isRulesDirty) {
      const firstCategoryId = orderedIds[0] || '';
      setRulesTemplateCategoryId(firstCategoryId);
      setGroupRules(toGroupState(
        (settings?.rules || []).filter((rule) => rule.categoryId === firstCategoryId)
      ));
    }

    setError('');
  }

  function handleCategoryToggle(categoryId, checked) {
    const nextIds = checked
      ? [...selectedCategoryIds, categoryId]
      : selectedCategoryIds.filter((id) => id !== categoryId);
    updateSelectedCategories(nextIds);
  }

  function handleSelectAll() {
    updateSelectedCategories((settings?.categories || []).map((category) => category.id));
  }

  function handleClearSelection() {
    updateSelectedCategories([]);
  }

  function updateRule(ruleId, changes) {
    setGroupRules((previous) => ({
      ...previous,
      [activeGroup]: (previous[activeGroup] || []).map((rule) =>
        rule.id === ruleId ? { ...rule, ...changes } : rule
      ),
    }));
    setIsRulesDirty(true);
  }

  function addRule() {
    setGroupRules((previous) => ({
      ...previous,
      [activeGroup]: [
        ...(previous[activeGroup] || []),
        createEmptyRule(activeGroup, previous[activeGroup]?.length || 0),
      ],
    }));
    setIsRulesDirty(true);
  }

  function removeRule(ruleId) {
    setGroupRules((previous) => ({
      ...previous,
      [activeGroup]: (previous[activeGroup] || []).filter((rule) => rule.id !== ruleId),
    }));
    setIsRulesDirty(true);
  }

  async function handleSave() {
    if (selectedCategoryIds.length === 0 || isSaving) return;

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
        categoryIds: selectedCategoryIds,
        rules,
      });
      if (!result || !Array.isArray(result.rules)) {
        throw new Error('پاسخ ذخیره قواعد قیمت‌گذاری معتبر نیست.');
      }

      const templateCategoryId = selectedCategoryIds[0];
      setSettings(result);
      setRulesTemplateCategoryId(templateCategoryId);
      setGroupRules(toGroupState(
        result.rules.filter((rule) => rule.categoryId === templateCategoryId)
      ));
      setIsRulesDirty(false);
      setToast(
        `قواعد قیمت‌گذاری برای ${formatNumber(selectedCategoryIds.length)} دسته‌بندی ذخیره شد.`
      );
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
          <h2>قواعد سود و قیمت‌گذاری</h2>
          <p>
            یک مجموعه قاعده تعریف کن و آن را هم‌زمان روی یک، چند یا تمام دسته‌بندی‌های فعال اعمال کن.
            قیمت‌های عادی، عمده و همکار جداگانه محاسبه می‌شوند.
          </p>
        </div>
        <span className="category-pricing-currency">
          ارز مبنا: {settings.baseCurrencyCode}
        </span>
      </section>

      <section className="category-pricing-panel">
        <div className="category-pricing-selection">
          <div className="category-pricing-selection-heading">
            <div>
              <strong>اعمال قواعد روی دسته‌بندی‌ها</strong>
              <p>دسته‌هایی را که باید همین مجموعه قواعد را داشته باشند انتخاب کن.</p>
            </div>
            <div className="category-pricing-selection-actions">
              <Button
                type="button"
                variant="secondary"
                size="small"
                onClick={handleSelectAll}
                disabled={isSaving || allCategoriesSelected}
              >
                انتخاب همه
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="small"
                onClick={handleClearSelection}
                disabled={isSaving || selectedCategoryIds.length === 0}
              >
                پاک‌کردن انتخاب
              </Button>
            </div>
          </div>

          <div className="category-pricing-category-grid">
            {settings.categories.map((category) => (
              <label className="category-pricing-category-option" key={category.id}>
                <input
                  type="checkbox"
                  checked={selectedCategoryIds.includes(category.id)}
                  onChange={(event) => handleCategoryToggle(category.id, event.target.checked)}
                  disabled={isSaving}
                />
                <span>{category.name}</span>
              </label>
            ))}
          </div>

          <div className="category-pricing-selection-summary">
            <strong>{formatNumber(selectedCategoryIds.length)} دسته‌بندی انتخاب شده</strong>
            {selectedCategoryIds.length === 0 && (
              <span>برای ذخیره قواعد، دست‌کم یک دسته‌بندی را انتخاب کن.</span>
            )}
            {selectedCategoryIds.length > 1 && (
              <span>قواعد یکسان روی تمام دسته‌های انتخاب‌شده ذخیره می‌شود.</span>
            )}
          </div>
        </div>

        {selectedCategoryIds.length > 1 && rulesTemplateCategory && (
          <p className="category-pricing-category-hint">
            قواعد دسته «{rulesTemplateCategory.name}» به‌عنوان الگو نمایش داده شده‌اند.
            با ذخیره، همین قواعد جایگزین قواعد فعلی همه دسته‌های انتخاب‌شده می‌شوند.
          </p>
        )}

        {isRulesDirty && (
          <p className="category-pricing-unsaved-hint">
            تغییرات قواعد ذخیره نشده‌اند. با تغییر انتخاب دسته‌ها، این ویرایش‌ها حفظ می‌شوند.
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

        <div className="category-pricing-cost-explainer">
          <strong>منظور از هزینه تهیه هر واحد چیست؟</strong>
          <p>
            این مبلغ فقط قیمت خرید نیست؛ هزینه خرید کالا به‌علاوه سهم سرشکن‌شده هزینه‌های جانبی خرید،
            مانند کرایه حمل است. برای موجودی باقی‌مانده، میانگین موزون لایه‌های FIFO محاسبه می‌شود.
            اگر موجودی کالا صفر باشد، آخرین هزینه ثبت‌شده فقط به‌عنوان مرجع استفاده می‌شود.
            آستانه‌ها با ارز مبنای سیستم سنجیده می‌شوند.
          </p>
        </div>

        <div className="category-pricing-rule-heading">
          <div>
            <h3>{GROUPS.find((group) => group.id === activeGroup)?.label}</h3>
            <p>
              هرگاه هزینه تهیه یک واحد به آستانه برسد یا از آن بیشتر شود، قاعده مربوط اعمال می‌شود.
              فقط بالاترین آستانه واجد شرایط انتخاب می‌شود؛ درصدها و مبالغ با هم جمع نمی‌شوند.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={addRule}
            disabled={isSaving}
          >
            افزودن قاعده
          </Button>
        </div>

        {visibleRules.length === 0 ? (
          <div className="category-pricing-empty">
            برای این گروه هنوز قاعده‌ای تعریف نشده است. در این صورت سود اختصاصی کالا یا قیمت ثبت‌شده دستی استفاده می‌شود.
          </div>
        ) : (
          <div className="category-pricing-table-wrap">
            <table className="category-pricing-table">
              <thead>
                <tr>
                  <th>از هزینه تهیه هر واحد</th>
                  <th>نوع افزایش قیمت</th>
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
                          aria-label="آستانه هزینه تهیه هر واحد"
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
          <span>
            {selectedCategoryIds.length > 0
              ? `با ذخیره، قواعد این گروه‌ها روی ${formatNumber(selectedCategoryIds.length)} دسته‌بندی اعمال می‌شود.`
              : 'ابتدا دسته‌بندی موردنظر را انتخاب کن.'}
          </span>
          <Button
            type="button"
            variant="primary"
            loading={isSaving}
            disabled={isSaving || selectedCategoryIds.length === 0}
            onClick={handleSave}
          >
            ذخیره قواعد برای دسته‌های انتخاب‌شده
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
