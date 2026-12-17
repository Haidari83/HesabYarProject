import { useEffect, useMemo, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ProductPricesModal from '../Products/ProductPricesModal';
import BulkProductPricesModal from './BulkProductPricesModal';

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

function formatNumericInput(value) {
  const normalized = String(value ?? '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[٫]/g, '.')
    .replace(/[٬,\s]/g, '');
  if (!/^\d+(?:\.\d*)?$/.test(normalized)) return String(value ?? '');
  const [whole, fraction] = normalized.split('.');
  const grouped = Number(whole).toLocaleString('en-US');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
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
  const [products, setProducts] = useState([]);
  const [currencies, setCurrencies] = useState([]);
  const [customProductSearch, setCustomProductSearch] = useState('');
  const [selectedCustomProductIds, setSelectedCustomProductIds] = useState([]);
  const [showBulkPriceEditor, setShowBulkPriceEditor] = useState(false);
  const [bulkPricingProducts, setBulkPricingProducts] = useState([]);
  const [showCustomPricing, setShowCustomPricing] = useState(false);
  const [showBulkPricingPanel, setShowBulkPricingPanel] = useState(false);
  const [productToEditPrices, setProductToEditPrices] = useState(null);
  const [deletingProductId, setDeletingProductId] = useState('');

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
        setCurrencies(Array.isArray(result.currencies) ? result.currencies : []);
        try {
          const listProducts = window.hesabyar?.categoryPricing?.listProducts;
          if (typeof listProducts !== 'function') {
            throw new Error('سرویس فهرست کالاهای قابل قیمت‌گذاری در دسترس نیست.');
          }
          const productData = await listProducts();
          if (!productData || !Array.isArray(productData.products)) {
            throw new Error('اطلاعات کالاهای قابل قیمت‌گذاری معتبر نیست.');
          }
          if (active) {
            setProducts(productData.products);
            setError('');
            if (Array.isArray(productData.currencies)) setCurrencies(productData.currencies);
          }
        } catch (productLoadError) {
          if (active) setError(productLoadError.message || 'دریافت کالاهای قابل قیمت‌گذاری ناموفق بود.');
        }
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

  const rulesTemplateCategory = useMemo(
    () => settings?.categories.find(
      (category) => category.id === rulesTemplateCategoryId
    ) || null,
    [settings, rulesTemplateCategoryId]
  );

  const visibleRules = groupRules[activeGroup] || [];
  const productsWithCustomPrices = products
    .map((product) => {
      const salePrices = new Map(
        (product.prices || [])
          .filter((price) => price.priceType === 'sale')
          .map((price) => [`${price.unitId}|${price.currencyCode}`, price])
      );
      // قیمت‌های زمان‌بندی‌شده آینده نیز قیمت اختصاصی محسوب می‌شوند.
      for (const price of product.priceHistory || []) {
        if (
          price.priceType === 'sale' &&
          !price.isVoid &&
          price.isFuture
        ) {
          const key = `${price.unitId}|${price.currencyCode}`;
          if (!salePrices.has(key)) salePrices.set(key, price);
        }
      }
      return { ...product, customSalePrices: Array.from(salePrices.values()) };
    })
    .filter((product) => product.isActive && product.customSalePrices.length > 0)
    .sort((first, second) => first.name.localeCompare(second.name, 'fa'));
  const productsWithoutCustomPrices = products
    .filter((product) => {
      const hasCurrentSalePrice = (product.prices || []).some((price) => price.priceType === 'sale');
      const hasFutureSalePrice = (product.priceHistory || []).some((price) =>
        price.priceType === 'sale' && !price.isVoid && price.isFuture
      );
      return product.isActive && !hasCurrentSalePrice && !hasFutureSalePrice &&
        product.units?.some((unit) => unit.isBaseUnit);
    })
    .sort((first, second) => first.name.localeCompare(second.name, 'fa'));
  const filteredUnpricedProducts = productsWithoutCustomPrices.filter((product) => {
    const query = customProductSearch.trim().toLocaleLowerCase('fa');
    return !query || [product.name, product.code, product.categoryName || '']
      .some((value) => String(value).toLocaleLowerCase('fa').includes(query));
  });
  const allFilteredCustomProductsSelected = filteredUnpricedProducts.length > 0 &&
    filteredUnpricedProducts.every((product) => selectedCustomProductIds.includes(product.id));

  const allCategoriesSelected = Boolean(
    settings?.categories?.length &&
    selectedCategoryIds.length === settings.categories.length
  );

  async function handleDeleteCustomPricing(product) {
    const prices = product.customSalePrices || [];
    if (!prices.length || deletingProductId) return;
    const confirmed = window.confirm(
      `تمام قیمت‌های اختصاصی کالا «${product.name}» حذف شود؟ پس از حذف، قیمت آن از قواعد سود و قیمت‌گذاری دسته‌بندی محاسبه می‌شود.`
    );
    if (!confirmed) return;

    const savePrices = window.hesabyar?.products?.savePrices;
    if (typeof savePrices !== 'function') {
      setError('سرویس مدیریت قیمت محصولات در دسترس نیست.');
      return;
    }

    setDeletingProductId(product.id);
    setError('');
    try {
      const updatedProduct = await savePrices(product.id, {
        effectiveAt: new Date().toISOString(),
        prices: [],
        removeFuturePrices: true,
        removePrices: prices.map((price) => ({
          unitId: price.unitId,
          currencyCode: price.currencyCode,
          priceType: 'sale',
        })),
      });
      setProducts((previous) => previous.map((item) =>
        item.id === product.id ? updatedProduct : item
      ));
      setToast(`قیمت اختصاصی «${product.name}» حذف شد؛ قواعد دسته‌بندی دوباره اعمال می‌شوند.`);
    } catch (deleteError) {
      setError(deleteError.message || 'حذف قیمت اختصاصی ناموفق بود.');
    } finally {
      setDeletingProductId('');
    }
  }

  function handleCustomProductPricesSaved(updatedProduct) {
    setProducts((previous) => previous.map((item) =>
      item.id === updatedProduct.id ? updatedProduct : item
    ));
    setSelectedCustomProductIds((previous) => previous.filter((id) => id !== updatedProduct.id));
    setProductToEditPrices(null);
    setToast(`قیمت اختصاصی «${updatedProduct.name}» به‌روز شد.`);
  }

  function handleBulkProductSaved(updatedProduct) {
    setProducts((previous) => previous.map((item) =>
      item.id === updatedProduct.id ? updatedProduct : item
    ));
    setSelectedCustomProductIds((previous) => previous.filter((id) => id !== updatedProduct.id));
  }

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
        <section className="category-pricing-custom-panel">
          <div className="category-pricing-custom-heading">
            <div>
              <strong>قیمت‌گذاری اختصاصی کالاها</strong>
              <p>قیمت‌هایی که مستقیماً برای یک کالا ثبت شده‌اند، همیشه بر قواعد دسته‌بندی و سود هدف اولویت دارند.</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowCustomPricing((value) => !value)}
            >
              {showCustomPricing ? 'بستن فهرست قیمت‌های اختصاصی' : 'مشاهده کالاهای دارای قیمت اختصاصی'}
            </Button>
          </div>
          {showCustomPricing && (
            <div className="category-pricing-custom-list">
              {productsWithCustomPrices.length === 0 ? (
                <div className="category-pricing-empty">
                  کالایی با قیمت اختصاصی ثبت‌شده پیدا نشد.
                </div>
              ) : (
                productsWithCustomPrices.map((product) => (
                  <article className="category-pricing-custom-item" key={product.id}>
                    <div className="category-pricing-custom-product">
                      <strong>{product.name}</strong>
                      <small>{product.code} · {product.categoryName || 'بدون دسته‌بندی'}</small>
                      <span>{formatNumber(product.customSalePrices.length)} قیمت اختصاصی ثبت‌شده</span>
                    </div>
                    <div className="category-pricing-custom-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        size="small"
                        onClick={() => setProductToEditPrices(product)}
                      >
                        ویرایش قیمت‌ها
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="small"
                        disabled={Boolean(deletingProductId)}
                        loading={deletingProductId === product.id}
                        onClick={() => handleDeleteCustomPricing(product)}
                      >
                        حذف کامل قیمت اختصاصی
                      </Button>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}
        </section>

        <section className="category-pricing-bulk-panel">
          <div className="category-pricing-custom-heading">
            <div>
              <strong>ایجاد قیمت اختصاصی برای کالاهای دیگر</strong>
              <p>برای شروع، فهرست کالاهای فاقد قیمت اختصاصی را باز کن؛ سپس کالاها را انتخاب و قیمت همه را در یک صفحه ثبت کن.</p>
            </div>
            <div className="category-pricing-bulk-heading-actions">
              <span className="category-pricing-available-count">
                {formatNumber(productsWithoutCustomPrices.length)} کالای بدون قیمت اختصاصی
              </span>
              <Button
                type="button"
                variant="secondary"
                aria-expanded={showBulkPricingPanel}
                aria-controls="category-pricing-bulk-products"
                onClick={() => setShowBulkPricingPanel((value) => !value)}
              >
                {showBulkPricingPanel ? 'بستن فهرست کالاها' : 'انتخاب کالاها برای قیمت‌گذاری گروهی'}
              </Button>
            </div>
          </div>

          {showBulkPricingPanel && (
            <div className="category-pricing-bulk-content" id="category-pricing-bulk-products">
              {productsWithoutCustomPrices.length === 0 ? (
                <div className="category-pricing-empty">
                  کالای فعالِ فاقد قیمت اختصاصی و دارای واحد پایه‌ای برای قیمت‌گذاری پیدا نشد.
                </div>
              ) : (
                <>
                  <div className="category-pricing-bulk-toolbar">
                    <input
                      type="search"
                      value={customProductSearch}
                      onChange={(event) => setCustomProductSearch(event.target.value)}
                      placeholder="جست‌وجوی نام یا کد کالا..."
                      aria-label="جست‌وجوی کالاهای بدون قیمت اختصاصی"
                    />
                    <div className="category-pricing-selection-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        size="small"
                        onClick={() => setSelectedCustomProductIds((previous) => Array.from(new Set([
                          ...previous,
                          ...filteredUnpricedProducts.map((product) => product.id),
                        ])))}
                        disabled={filteredUnpricedProducts.length === 0 || allFilteredCustomProductsSelected}
                      >
                        انتخاب نتایج
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="small"
                        onClick={() => setSelectedCustomProductIds([])}
                        disabled={selectedCustomProductIds.length === 0}
                      >
                        پاک‌کردن انتخاب
                      </Button>
                    </div>
                  </div>
                  <div className="category-pricing-unpriced-list">
                    {filteredUnpricedProducts.length === 0 ? (
                      <div className="category-pricing-empty">کالایی با این عبارت پیدا نشد.</div>
                    ) : filteredUnpricedProducts.map((product) => (
                      <label className="category-pricing-unpriced-item" key={product.id}>
                        <input
                          type="checkbox"
                          checked={selectedCustomProductIds.includes(product.id)}
                          onChange={(event) => setSelectedCustomProductIds((previous) =>
                            event.target.checked
                              ? [...previous, product.id]
                              : previous.filter((id) => id !== product.id)
                          )}
                        />
                        <span>
                          <strong>{product.name}</strong>
                          <small>{product.code} · {product.categoryName || 'بدون دسته‌بندی'}</small>
                        </span>
                        <small>{product.units.find((unit) => unit.isBaseUnit)?.unitName || 'واحد پایه نامشخص'}</small>
                      </label>
                    ))}
                  </div>
                  <div className="category-pricing-bulk-footer">
                    <span>{formatNumber(selectedCustomProductIds.length)} کالا انتخاب شده</span>
                    <Button
                      type="button"
                      onClick={() => {
                        setBulkPricingProducts(productsWithoutCustomPrices.filter((product) =>
                          selectedCustomProductIds.includes(product.id)
                        ));
                        setShowBulkPriceEditor(true);
                      }}
                      disabled={selectedCustomProductIds.length === 0 || currencies.length === 0}
                    >
                      ثبت قیمت برای کالاهای انتخاب‌شده
                    </Button>
                  </div>
                  {currencies.length === 0 && (
                    <p className="category-pricing-currency-warning">
                      ارز فعالی پیدا نشد. برای قیمت‌گذاری، ابتدا دست‌کم یک ارز را در تنظیمات ارزها فعال کن.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </section>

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
          <strong>منظور از بهای تمام‌شده پایه چیست؟</strong>
          <p>
            این مبلغ فقط قیمت خرید نیست؛ هزینه خرید کالا به‌علاوه سهم سرشکن‌شده هزینه‌های جانبی خرید،
            مانند کرایه حمل است. برای موجودی باقی‌مانده، میانگین موزون لایه‌های FIFO محاسبه می‌شود.
            بهای موجودی اولیه نیز از سند افتتاحیه خوانده می‌شود. اگر موجودی صفر باشد،
            آخرین بهای ثبت‌شده به‌عنوان مبنای تخمینی استفاده می‌شود. آستانه‌ها با ارز مبنای سیستم سنجیده می‌شوند.
          </p>
        </div>

        <div className="category-pricing-rule-heading">
          <div>
            <h3>{GROUPS.find((group) => group.id === activeGroup)?.label}</h3>
            <p>
              هرگاه بهای تمام‌شده پایه به آستانه برسد یا از آن بیشتر شود، قاعده مربوط اعمال می‌شود.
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
                  <th>از بهای تمام‌شده پایه</th>
                  <th>نوع افزایش قیمت</th>
                  <th>مقدار افزایش</th>
                  <th>عملیات</th>
                </tr>
              </thead>
              <tbody>
                {visibleRules.map((rule) => (
                  <tr key={rule.id}>
                    <td data-label="از بهای تمام‌شده پایه">
                      <label className="category-pricing-input">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rule.minimumCost}
                          onChange={(event) => updateRule(rule.id, { minimumCost: event.target.value.replace(/[,٬\s]/g, '') })}
                          onFocus={(event) => { event.currentTarget.value = event.currentTarget.value.replace(/[,٬\s]/g, ''); event.currentTarget.select(); }}
                          onBlur={(event) => {
                            const formatted = formatNumericInput(event.target.value);
                            if (formatted !== event.target.value) updateRule(rule.id, { minimumCost: formatted });
                          }}
                          aria-label="آستانه بهای تمام‌شده پایه"
                          disabled={isSaving}
                        />
                        <small>{settings.baseCurrencyCode}</small>
                      </label>
                    </td>
                    <td data-label="نوع افزایش قیمت">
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
                    <td data-label="مقدار افزایش">
                      <label className="category-pricing-input">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rule.adjustmentValue}
                          onChange={(event) => updateRule(rule.id, { adjustmentValue: event.target.value.replace(/[,٬\s]/g, '') })}
                          onFocus={(event) => { event.currentTarget.value = event.currentTarget.value.replace(/[,٬\s]/g, ''); event.currentTarget.select(); }}
                          onBlur={(event) => {
                            const formatted = formatNumericInput(event.target.value);
                            if (formatted !== event.target.value) updateRule(rule.id, { adjustmentValue: formatted });
                          }}
                          aria-label="مقدار افزایش قیمت"
                          disabled={isSaving}
                        />
                        <small>
                          {rule.adjustmentType === 'percentage' ? '٪' : settings.baseCurrencyCode}
                        </small>
                      </label>
                    </td>
                    <td data-label="عملیات">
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

      {showBulkPriceEditor && (
        <BulkProductPricesModal
          products={bulkPricingProducts}
          currencies={currencies}
          onClose={() => setShowBulkPriceEditor(false)}
          onSaved={handleBulkProductSaved}
        />
      )}

      {productToEditPrices && (
        <ProductPricesModal
          product={productToEditPrices}
          currencies={currencies}
          onClose={() => setProductToEditPrices(null)}
          onSaved={handleCustomProductPricesSaved}
        />
      )}

      {toast && (
        <div className="category-pricing-toast" role="status">{toast}</div>
      )}
    </div>
  );
}

export default CategoryPricingSettings;
