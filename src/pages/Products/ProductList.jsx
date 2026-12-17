import { useEffect, useMemo, useState } from 'react';

import ProductFormModal from './ProductFormModal';
import ProductPricesModal from './ProductPricesModal';
import ExcelImportModal from './ExcelImportModal';
import { normalizePersianText as normalizeSearch, } from '../../utils/persianText';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import KeyboardSelect from '../../components/ui/KeyboardSelect';

// قاب مشترک جدول‌ها
import DataTableShell from '../../components/ui/DataTableShell';

// نمایش مشترک فهرست خالی
import EmptyState from '../../components/ui/EmptyState';

import { formatNumber } from '../../utils/numberFormat';

import './product-list.css';

// نمایش قیمت‌های ثبت‌شده برای یک نوع قیمت و واحد
const PRODUCT_PRICE_SCALE = 1_000_000n;

// تبدیل قیمت واحد پایه به قیمت واحد انتخاب‌شده بر اساس نسبت تبدیل
function getProductUnitConversion(unit, baseUnit) {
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

// نمایش دقیق قیمت محاسبه‌شده تا شش رقم اعشار
function formatScaledProductPrice(value) {
  const scaled = BigInt(value);
  const whole = scaled / PRODUCT_PRICE_SCALE;
  const fraction = String(
    scaled % PRODUCT_PRICE_SCALE
  ).padStart(6, '0').replace(/0+$/, '');

  return fraction ? whole + '.' + fraction : String(whole);
}

// قیمت مستقل هر واحد مقدم است؛ در نبود آن، قیمت از واحد پایه محاسبه می‌شود.
function getProductUnitPrices(product, unit, priceType) {
  if (!unit?.unitId) return [];

  const pricesByCurrency = new Map(
    product.prices
      .filter((price) =>
        price.unitId === unit.unitId &&
        price.priceType === priceType
      )
      .map((price) => [price.currencyCode, price])
  );

  if (priceType !== 'sale' || unit.isBaseUnit) {
    return Array.from(pricesByCurrency.values())
      .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
  }

  const baseUnit = product.units.find(
    (item) => item.isBaseUnit
  );
  const conversion = getProductUnitConversion(unit, baseUnit);

  if (!conversion) {
    return Array.from(pricesByCurrency.values())
      .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
  }

  const basePrices = product.prices.filter(
    (price) =>
      price.unitId === product.baseUnitId &&
      price.priceType === 'sale'
  );

  // اگر قیمت فروش دستی برای ارز مبنا وجود نداشته باشد، قیمت از بهای تمام‌شده و سود هدف ساخته می‌شود.
  const baseCurrencyCode = product.baseCurrencyCode;
  const hasManualBasePrice = basePrices.some(
    (price) => price.currencyCode === baseCurrencyCode
  );
  const baseCost = (product.unitCosts || []).find(
    (cost) => cost.currencyCode === baseCurrencyCode
  );

  if (!hasManualBasePrice && baseCost) {
    const costScaled = BigInt(baseCost.unitCostScaled);
    const productHasCustomMargin = product.hasCustomProfitMargin ??
      Number(product.targetProfitMarginBasisPoints ?? 0) > 0;
    const applicableRule = (product.categoryPricingRules || [])
      .filter((rule) =>
        rule.customerGroup === customerGroup &&
        BigInt(rule.minimumCostScaled) <= costScaled
      )
      .sort((first, second) =>
        first.minimumCostScaled === second.minimumCostScaled
          ? 0
          : first.minimumCostScaled > second.minimumCostScaled ? -1 : 1
      )[0];

    let saleScaled;
    let priceSource = 'product-margin';
    if (productHasCustomMargin) {
      const marginBasisPoints = Number(product.targetProfitMarginBasisPoints ?? 0);
      saleScaled = (
        costScaled * (10_000n + BigInt(marginBasisPoints)) + 5_000n
      ) / 10_000n;
    } else if (applicableRule?.adjustmentType === 'percentage') {
      saleScaled = (
        costScaled * (10_000n + BigInt(applicableRule.adjustmentValue)) + 5_000n
      ) / 10_000n;
      priceSource = 'category-percentage';
    } else if (applicableRule?.adjustmentType === 'fixed') {
      saleScaled = costScaled + BigInt(applicableRule.adjustmentValue);
      priceSource = 'category-fixed';
    } else {
      saleScaled = costScaled;
    }

    if (saleScaled >= 0n && saleScaled <= BigInt(Number.MAX_SAFE_INTEGER)) {
      basePrices.push({
        unitId: product.baseUnitId,
        currencyCode: baseCurrencyCode,
        priceType: 'sale',
        unitPriceScaled: Number(saleScaled),
        unitPrice: formatScaledProductPrice(saleScaled),
        isDerived: true,
        isCostBased: true,
        priceSource,
      });
    }
  }

  if (unit.isBaseUnit) {
    for (const basePrice of basePrices) {
      if (!pricesByCurrency.has(basePrice.currencyCode)) {
        pricesByCurrency.set(basePrice.currencyCode, basePrice);
      }
    }

    return Array.from(pricesByCurrency.values())
      .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
  }

  const conversion = getProductUnitConversion(unit, baseUnit);
  if (!conversion) {
    return Array.from(pricesByCurrency.values())
      .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
  }

  for (const basePrice of basePrices) {
    // قیمت مستقل این واحد و ارز، محاسبه خودکار را کنار می‌زند.
    if (pricesByCurrency.has(basePrice.currencyCode)) continue;

    const numerator =
      BigInt(basePrice.unitPriceScaled) * conversion.numerator;
    const scaled = (
      numerator + conversion.denominator / 2n
    ) / conversion.denominator;

    if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) continue;

    pricesByCurrency.set(basePrice.currencyCode, {
      ...basePrice,
      unitId: unit.unitId,
      unitPriceScaled: Number(scaled),
      unitPrice: formatScaledProductPrice(scaled),
      isDerived: true,
      isCostBased: Boolean(basePrice.isCostBased),
    });
  }

  return Array.from(pricesByCurrency.values())
    .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
}

// نمایش بهای تمام‌شده واحد پایه از مانده واقعی لایه‌های FIFO.
function ProductCostSummary({ product, currencies }) {
  const costs = product.unitCosts || [];
  if (costs.length === 0) {
    return <span className="product-price-empty">ثبت نشده</span>;
  }

  return (
    <div className="product-price-list">
      {costs.map((cost) => {
        const currency = currencies.find(
          (item) => item.code === cost.currencyCode
        );

        return (
          <div
            className="product-price-item"
            key={cost.currencyCode}
          >
            <span className="product-price-currency">
              {cost.currencyCode}
            </span>
            <strong>
              {formatNumber(cost.unitCost, {
                maximumFractionDigits: Math.max(2, currency?.minorUnitDigits ?? 2),
              })}
            </strong>
            {currency?.symbol && <small>{currency.symbol}</small>}
            <small className="product-price-source">
              {cost.isLastKnown ? 'آخرین بهای ثبت‌شده' : 'میانگین موجودی'}
            </small>
          </div>
        );
      })}
    </div>
  );
}

// نمایش درصد سود هدف محصول.
function ProductProfitMargin({ product }) {
  const basisPoints = Number(product.targetProfitMarginBasisPoints ?? 0);
  const hasCustomMargin = product.hasCustomProfitMargin ??
    basisPoints > 0;
  return (
    <span className="product-profit-margin-value">
      {hasCustomMargin
        ? `اختصاصی ${formatNumber(basisPoints / 100, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        })}٪`
        : 'قواعد دسته‌بندی'}
    </span>
  );
}

// نمایش قیمت‌های ثبت‌شده یا محاسبه‌شده برای یک واحد
function ProductPriceSummary({
  product,
  unit,
  priceType,
  currencies,
  customerGroup = 'retail',
}) {
  const prices = getProductUnitPrices(
    product,
    unit,
    priceType,
    customerGroup
  );

  for (const basePrice of basePrices) {
    // قیمت مستقل این واحد و ارز، محاسبه خودکار را کنار می‌زند.
    if (pricesByCurrency.has(basePrice.currencyCode)) continue;

    const numerator =
      BigInt(basePrice.unitPriceScaled) * conversion.numerator;
    const scaled = (
      numerator + conversion.denominator / 2n
    ) / conversion.denominator;

    if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) continue;

    pricesByCurrency.set(basePrice.currencyCode, {
      ...basePrice,
      unitId: unit.unitId,
      unitPriceScaled: Number(scaled),
      unitPrice: formatScaledProductPrice(scaled),
      isDerived: true,
    });
  }

  return Array.from(pricesByCurrency.values())
    .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
}

// نمایش قیمت‌های ثبت‌شده یا محاسبه‌شده برای یک واحد
function ProductPriceSummary({
  product,
  unit,
  priceType,
  currencies,
}) {
  const prices = getProductUnitPrices(product, unit, priceType, customerGroup);

  if (prices.length === 0) {
    return <span className="product-price-empty">ثبت نشده</span>;
  }

  return (
    <div className="product-price-list">
      {prices.map((price) => {
        const currency = currencies.find(
          (item) => item.code === price.currencyCode
        );

        return (
          <div
            className="product-price-item"
            key={price.currencyCode + '-' + price.priceType}
          >
            <span className="product-price-currency">
              {price.currencyCode}
            </span>

            <strong>
              {formatNumber(price.unitPrice, {
                maximumFractionDigits: price.isDerived
                  ? 6
                  : Math.max(2, currency?.minorUnitDigits ?? 2),
              })}
            </strong>

            {currency?.symbol && (
              <small>{currency.symbol}</small>
            )}

            {price.isDerived && (
              <small className="product-price-source">
                محاسبه‌شده
              </small>
            )}
          </div>
        );
      })}
    </div>
  );
}

const PRODUCT_CUSTOMER_GROUPS = [
  { code: 'retail', label: 'عادی و تکی' },
  { code: 'wholesale', label: 'عمده' },
  { code: 'partner', label: 'همکار' },
];

function ProductGroupedSalePrices({ product, unit, currencies }) {
  return (
    <div className="product-sale-group-list">
      {PRODUCT_CUSTOMER_GROUPS.map((group) => (
        <div className="product-sale-group" key={group.code}>
          <span>{group.label}</span>
          <ProductPriceSummary
            product={product}
            unit={unit}
            priceType="sale"
            currencies={currencies}
            customerGroup={group.code}
          />
        </div>
      ))}
    </div>
  );
}

function ProductUnitSalePrices({ product, unit, currencies }) {
  return (
    <div className="product-sale-unit-price">
      <div className="product-sale-unit-heading">
        <strong>{unit.unitName}</strong>
        {unit.unitSymbol && <small>{unit.unitSymbol}</small>}
      </div>
      <ProductGroupedSalePrices product={product} unit={unit} currencies={currencies} />
    </div>
  );
}

function ProductList({ currentUser }) {
  // مجوز مشاهده محصولات
  const canViewProducts =
    currentUser?.role === 'admin' ||
    currentUser?.permissions?.includes('products.view') === true;

  const canCreateProducts =
    currentUser?.role === 'admin' ||
    currentUser?.permissions?.includes('products.create') === true;

  const canUpdateProducts =
    currentUser?.role === 'admin' ||
    currentUser?.permissions?.includes('products.update') === true;

  const canDeactivateProducts =
    currentUser?.role === 'admin' ||
    currentUser?.permissions?.includes('products.deactivate') === true;

  const canManagePrices =
    currentUser?.role === 'admin' ||
    currentUser?.permissions?.includes('products.prices.manage') === true;

  // اطلاعات مستقل صفحه محصولات
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [units, setUnits] = useState([]);
  const [currencies, setCurrencies] = useState([]);

  // وضعیت دریافت اطلاعات
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  // وضعیت جست‌وجو و فیلترها
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [unitFilter, setUnitFilter] = useState('all');

  // وضعیت پنجره ثبت کالای جدید
  const [isCreateFormOpen, setIsCreateFormOpen] = useState(false);

  // وضعیت پنجره ورود محصولات از Excel
  const [isExcelImportOpen, setIsExcelImportOpen] = useState(false);

  // محصول انتخاب‌شده برای ویرایش
  const [productToEdit, setProductToEdit] = useState(null);

  // محصول انتخاب‌شده برای مدیریت قیمت فروش
  const [productToManagePrices, setProductToManagePrices] = useState(null);

  // محصول انتخاب‌شده برای تغییر وضعیت
  const [productToChangeStatus, setProductToChangeStatus] = useState(null);

  // وضعیت اجرای عملیات فعال‌سازی یا غیرفعال‌سازی
  const [isChangingStatus, setIsChangingStatus] = useState(false);

  // پیام خطای تغییر وضعیت
  const [statusChangeError, setStatusChangeError] = useState('');

  // پیام نتیجه ثبت کالا
  const [createSuccessMessage, setCreateSuccessMessage] = useState('');

  // دریافت فهرست محصولات و اطلاعات فرم از SQLite
  useEffect(() => {
    let isActive = true;

    async function loadProducts() {
      if (!canViewProducts) {
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setLoadError('');

      try {
        // دریافت APIهای تعریف‌شده در Preload
        const productApi = window.hesabyar?.products;

        if (
          typeof productApi?.list !== 'function' ||
          typeof productApi?.getFormOptions !== 'function'
        ) {
          throw new Error(
            'سرویس دریافت اطلاعات محصولات در دسترس نیست.'
          );
        }

        // دریافت هم‌زمان محصولات و گزینه‌های موردنیاز فرم
        const [productResult, optionResult] = await Promise.all([
          productApi.list(),
          productApi.getFormOptions(),
        ]);

        // بررسی ساختار پاسخ سرویس‌ها
        if (!Array.isArray(productResult)) {
          throw new Error(
            'فهرست محصولات دریافتی معتبر نیست.'
          );
        }

        if (
          !optionResult ||
          !Array.isArray(optionResult.categories) ||
          !Array.isArray(optionResult.units) ||
          !Array.isArray(optionResult.currencies)
        ) {
          throw new Error(
            'اطلاعات دسته‌بندی‌ها، واحدها یا ارزها معتبر نیست.'
          );
        }

        if (isActive) {
          setProducts(productResult);
          setCategories(optionResult.categories);
          setUnits(optionResult.units);
          setCurrencies(optionResult.currencies);
        }
      } catch (error) {
        if (isActive) {
          // در زمان خطا، داده آزمایشی یا اطلاعات ناقص نشان داده نمی‌شود
          setProducts([]);
          setCategories([]);
          setUnits([]);
          setCurrencies([]);

          setLoadError(
            error.message ||
            'دریافت فهرست محصولات ناموفق بود.'
          );
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    loadProducts();

    return () => {
      isActive = false;
    };
  }, [loadAttempt, canViewProducts]);

  // آمار محصولات
  const statistics = useMemo(() => ({
    total: products.length,

    active: products.filter(
      (product) => product.isActive
    ).length,

    categories: new Set(
      products.map((product) => product.categoryId)
    ).size,

    packageProducts: products.filter(
      (product) =>
        product.units.some(
          (unit) => unit.unitKind === 'package'
        )
    ).length,
  }), [products]);

  // فهرست فیلترشده محصولات
  const filteredProducts = useMemo(() => {
    const searchValue = normalizeSearch(search);

    return products.filter((product) => {
      const matchesSearch =
        !searchValue ||
        normalizeSearch(product.name).includes(searchValue) ||
        normalizeSearch(product.code).includes(searchValue);

      const matchesCategory =
        categoryFilter === 'all' ||
        product.categoryId === categoryFilter;

      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'active' && product.isActive) ||
        (statusFilter === 'inactive' && !product.isActive);

      const matchesUnit =
        unitFilter === 'all' ||
        product.units.some(
          (unit) => unit.unitId === unitFilter
        );

      return (
        matchesSearch &&
        matchesCategory &&
        matchesStatus &&
        matchesUnit
      );
    });
  }, [
    products,
    search,
    categoryFilter,
    statusFilter,
    unitFilter,
  ]);

  // بررسی دسترسی مشاهده
  if (!canViewProducts) {
    return (
      <div className="product-page">
        <div className="product-state-message">
          <strong>دسترسی غیرمجاز</strong>
          <p>
            برای مشاهده فهرست محصولات مجوز لازم را نداری.
          </p>
        </div>
      </div>
    );
  }

  // افزودن کالای ثبت‌شده به فهرست بدون بارگذاری مجدد صفحه
  function handleProductCreated(createdProduct) {
    setProducts((previous) => [
      createdProduct,
      ...previous,
    ]);

    // بستن فرم
    setIsCreateFormOpen(false);

    // پاک‌کردن فیلترها تا کالای تازه ثبت‌شده دیده شود
    setSearch('');
    setCategoryFilter('all');
    setStatusFilter('all');
    setUnitFilter('all');

    // نمایش پیام موفقیت
    setCreateSuccessMessage(
      `کالای «${createdProduct.name}» با کد ${createdProduct.code} ثبت شد.`
    );
  }

  // به‌روزرسانی محصول ویرایش‌شده در فهرست
  function handleProductUpdated(updatedProduct) {
    // جایگزینی اطلاعات قدیمی با اطلاعات جدید
    setProducts((previous) =>
      previous.map((product) =>
        product.id === updatedProduct.id
          ? updatedProduct
          : product
      )
    );

    // بستن پنجره ویرایش
    setProductToEdit(null);

    // نمایش پیام موفقیت
    setCreateSuccessMessage(
      `اطلاعات محصول «${updatedProduct.name}» با موفقیت به‌روزرسانی شد.`
    );
  }

  // به‌روزرسانی قیمت‌های محصول در فهرست
  function handleProductPricesSaved(updatedProduct) {
    setProducts((previous) =>
      previous.map((product) =>
        product.id === updatedProduct.id ? updatedProduct : product
      )
    );

    setProductToManagePrices(null);
    setCreateSuccessMessage(
      `قیمت‌های فروش محصول «${updatedProduct.name}» با موفقیت به‌روزرسانی شد.`
    );
  }

  // دریافت محصولات ثبت‌شده از واردسازی Excel
  function handleExcelProductsImported(importedProducts) {
    // فقط پاسخ معتبر و غیرخالی پذیرفته می‌شود
    if (
      !Array.isArray(importedProducts) ||
      importedProducts.length === 0
    ) {
      return;
    }

    // اضافه‌کردن محصولات جدید به ابتدای فهرست
    setProducts((previous) => [
      ...importedProducts,
      ...previous,
    ]);

    // پاک‌کردن فیلترها تا محصولات تازه ثبت‌شده دیده شوند
    setSearch('');
    setCategoryFilter('all');
    setStatusFilter('all');
    setUnitFilter('all');

    // نمایش نتیجه عملیات در صفحه محصولات
    setCreateSuccessMessage(
      `${importedProducts.length.toLocaleString('fa-IR')} محصول از فایل Excel با موفقیت ثبت شد.`
    );
  }

  // بازکردن پنجره تأیید تغییر وضعیت محصول
  function openProductStatusDialog(product) {
    setStatusChangeError('');
    setProductToChangeStatus(product);
  }

  // اجرای عملیات فعال‌سازی یا غیرفعال‌سازی محصول
  async function handleConfirmProductStatusChange() {
    // جلوگیری از اجرای عملیات بدون انتخاب محصول یا در حین عملیات قبلی
    if (!productToChangeStatus || isChangingStatus) {
      return;
    }

    // تعیین وضعیت جدید محصول
    const nextIsActive = !productToChangeStatus.isActive;

    // پاک‌کردن خطای قبلی
    setStatusChangeError('');

    setIsChangingStatus(true);

    try {
      // دریافت API تغییر وضعیت محصول
      const changeProductStatus =
        window.hesabyar?.products?.setActive;

      if (typeof changeProductStatus !== 'function') {
        throw new Error(
          'سرویس تغییر وضعیت محصول در دسترس نیست.'
        );
      }

      // ارسال شناسه محصول و وضعیت جدید به Electron
      const updatedProduct = await changeProductStatus(
        productToChangeStatus.id,
        nextIsActive
      );

      // اعتبارسنجی پاسخ سرویس
      if (
        !updatedProduct?.id ||
        updatedProduct.isActive !== nextIsActive
      ) {
        throw new Error(
          'پاسخ سرویس تغییر وضعیت محصول معتبر نیست.'
        );
      }

      // به‌روزرسانی محصول در فهرست
      setProducts((previous) =>
        previous.map((product) =>
          product.id === updatedProduct.id
            ? updatedProduct
            : product
        )
      );

      // بستن پنجره تأیید
      setProductToChangeStatus(null);

      // نمایش پیام موفقیت
      setCreateSuccessMessage(
        `محصول «${updatedProduct.name}» با موفقیت ${nextIsActive ? 'فعال شد' : 'غیرفعال شد'
        }.`
      );

    } catch (error) {
      // نمایش خطای احتمالی به کاربر
      setStatusChangeError(
        error.message || 'تغییر وضعیت محصول ناموفق بود.'
      );

    } finally {
      // پایان وضعیت اجرای عملیات
      setIsChangingStatus(false);
    }
  }

  // حفظ دسته‌بندی قبلی محصول، حتی اگر اکنون غیرفعال باشد
  const editCategories =
    productToEdit &&
      !categories.some(
        (category) => category.id === productToEdit.categoryId
      )
      ? [
        ...categories,
        {
          id: productToEdit.categoryId,
          name: productToEdit.categoryName || 'دسته‌بندی قبلی',
          isActive: false,
        },
      ]
      : categories;

  return (
    <div className="product-page">

      {/* نمایش وضعیت بارگذاری */}
      {isLoading && (
        <div className="product-state-message">
          در حال دریافت اطلاعات محصولات...
        </div>
      )}

      {/* نمایش خطای دریافت اطلاعات */}
      {!isLoading && loadError && (
        <div className="product-state-message product-state-error">
          <strong>دریافت اطلاعات ناموفق بود.</strong>

          <p>{loadError}</p>

          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={() => {
              // درخواست مجدد برای بارگذاری فهرست کالاها
              setLoadAttempt((value) => value + 1);
            }}
          >
            تلاش مجدد
          </Button>
        </div>
      )}

      {/* نمایش صفحه پس از دریافت موفق اطلاعات */}
      {!isLoading && !loadError && (
        <>
          {/* پیام موفقیت ثبت کالا */}

          {createSuccessMessage && (
            <Alert
              variant="success"
              inline
              closable
              onClose={() => setCreateSuccessMessage('')}
            >
              {createSuccessMessage}
            </Alert>
          )}


          {/* یادداشت دسترسی‌های کاربر */}
          {!canCreateProducts &&
            !canUpdateProducts &&
            !canDeactivateProducts && (
              <div className="product-permission-note">
                دسترسی شما فقط برای مشاهده محصولات است.
              </div>
            )}

          {/* کارت‌های آماری */}
          <section className="product-statistics">

            <article className="product-stat-card">
              <div className="product-stat-icon total-icon">▦</div>

              <div>
                <span>تعداد کل محصولات</span>
                <strong>{formatNumber(statistics.total)}</strong>
              </div>
            </article>

            <article className="product-stat-card">
              <div className="product-stat-icon active-icon">✓</div>

              <div>
                <span>محصولات فعال</span>
                <strong>{formatNumber(statistics.active)}</strong>
              </div>
            </article>

            <article className="product-stat-card">
              <div className="product-stat-icon category-icon">▤</div>

              <div>
                <span>دسته‌بندی‌های دارای محصول</span>
                <strong>{formatNumber(statistics.categories)}</strong>
              </div>
            </article>

            <article className="product-stat-card">
              <div className="product-stat-icon package-icon">▣</div>

              <div>
                <span>محصولات دارای واحد بسته‌بندی</span>
                <strong>{formatNumber(statistics.packageProducts)}</strong>
              </div>
            </article>

          </section>

          {/* جست‌وجو و فیلتر محصولات */}
          <section className="product-toolbar toolbar">

            <div className="product-search search">
              <span className="product-search-icon search-icon">⌕</span>

              <input
                type="search"
                placeholder="جست‌وجوی نام یا کد محصول..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            <div className="product-filters filters">

              <KeyboardSelect
                value={categoryFilter}
                options={[
                  {
                    value: 'all',
                    label: 'همه دسته‌بندی‌ها',
                  },
                  ...categories.map((category) => ({
                    value: String(category.id),
                    label: category.name,
                  })),
                ]}
                onChange={setCategoryFilter}
                ariaLabel="فیلتر دسته‌بندی"
              />

              <KeyboardSelect
                value={unitFilter}
                options={[
                  {
                    value: 'all',
                    label: 'همه واحدها',
                  },
                  ...units.map((unit) => ({
                    value: String(unit.id),
                    label: unit.name,
                  })),
                ]}
                onChange={setUnitFilter}
                ariaLabel="فیلتر واحد"
              />

              <KeyboardSelect
                value={statusFilter}
                options={[
                  {
                    value: 'all',
                    label: 'همه وضعیت‌ها',
                  },
                  {
                    value: 'active',
                    label: 'فعال',
                  },
                  {
                    value: 'inactive',
                    label: 'غیرفعال',
                  },
                ]}
                onChange={setStatusFilter}
                ariaLabel="فیلتر وضعیت محصول"
              />

            </div>

            {/* عملیات ثبت دستی و ورود گروهی محصولات */}
            {canCreateProducts && (
              <div className='toolbar__add-action'>

                {/* دکمه ورود محصولات از Excel */}
                <Button
                  type="button"
                  variant="secondary"
                  startIcon="⇧"
                  onClick={() => {
                    // پاک‌کردن پیام قبلی و بازکردن پنجره ورود گروهی
                    setCreateSuccessMessage('');
                    setIsExcelImportOpen(true);
                  }}
                >
                  ورود از Excel
                </Button>

                {/* دکمه ثبت دستی محصول */}
                <Button
                  type="button"
                  variant="primary"
                  startIcon="+"
                  onClick={() => {
                    // پاک‌کردن پیام موفقیت قبلی و بازکردن فرم ثبت کالا
                    setCreateSuccessMessage('');
                    setIsCreateFormOpen(true);
                  }}
                >
                  ثبت کالای جدید
                </Button>

              </div>
            )}

          </section>

          {/* قاب مشترک فهرست محصولات */}
          <DataTableShell
            title="فهرست محصولات"
            description={`${formatNumber(filteredProducts.length)} محصول نمایش داده می‌شود`}
          >
            <table className="ui-data-table product-table">
              <thead>
                <tr>
                  <th>کد محصول</th>
                  <th>نام محصول</th>
                  <th>دسته‌بندی</th>
                  <th>واحد پایه</th>
                  <th>واحدهای دیگر</th>
                  <th>قیمت خرید پایه</th>
                  <th>بهای تمام‌شده پایه</th>
                  <th>سود هدف</th>
                  <th>قیمت فروش واحد پایه (سه گروه)</th>
                  <th>قیمت فروش واحدهای دیگر (سه گروه)</th>
                  <th>وضعیت</th>
                  <th>عملیات</th>
                </tr>
              </thead>

              <tbody>
                {filteredProducts.map((product) => {
                  const baseUnit = product.units.find(
                    (unit) => unit.isBaseUnit
                  );

                  const additionalUnits = product.units.filter(
                    (unit) => !unit.isBaseUnit
                  );

                  return (
                    <tr key={product.id}>

                      <td className="product-code">
                        {product.code}
                      </td>

                      <td className="product-name">
                        {product.name}
                      </td>

                      <td>
                        {product.categoryName || '—'}
                      </td>

                      <td>
                        <div className="product-base-unit">
                          <strong>{product.baseUnitName}</strong>

                          {product.baseUnitSymbol && (
                            <small>{product.baseUnitSymbol}</small>
                          )}
                        </div>
                      </td>

                      <td>
                        {additionalUnits.length > 0 ? (
                          <div className="product-unit-tags">
                            {additionalUnits.map((unit) => (
                              <span
                                key={unit.productUnitId}
                                className={
                                  unit.unitKind === 'package'
                                    ? 'package'
                                    : 'standard'
                                }
                              >
                                {unit.unitName}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="product-price-empty">
                            ندارد
                          </span>
                        )}
                      </td>

                      <td className="product-price-cell">
                        <ProductPriceSummary
                          product={product}
                          unit={baseUnit}
                          priceType="purchase"
                          currencies={currencies}
                        />
                      </td>

                      <td className="product-price-cell">
                        <ProductCostSummary
                          product={product}
                          unit={baseUnit}
                          priceType="sale"
                          currencies={currencies}
                        />
                      </td>

                      <td className="product-price-cell product-other-unit-price-cell">
                        {additionalUnits.length > 0 ? (
                          <div className="product-sale-unit-list">
                            {additionalUnits.map((unit) => (
                              <ProductUnitSalePrices
                                key={unit.productUnitId}
                                product={product}
                                unit={unit}
                                currencies={currencies}
                              />
                            ))}
                          </div>
                        ) : (
                          <span className="product-price-empty">ندارد</span>
                        )}
                      </td>

                      <td>
                        <span
                          className={`product-status ${product.isActive ? 'active' : 'inactive'
                            }`}
                        >
                          {product.isActive ? 'فعال' : 'غیرفعال'}
                        </span>
                      </td>

                      <td>
                        <div className="product-table-actions">

                          {/* دکمه ویرایش برای محصولات فعال */}
                          {canUpdateProducts && product.isActive && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="small"
                              onClick={() => {
                                // پیام قبلی پاک می‌شود و کالای انتخاب‌شده وارد فرم ویرایش می‌شود.
                                setCreateSuccessMessage('');
                                setProductToEdit(product);
                              }}
                            >
                              ویرایش
                            </Button>
                          )}

                          {/* مدیریت قیمت فروش مستقل از ویرایش مشخصات کالا */}
                          {canManagePrices && product.isActive && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="small"
                              onClick={() => {
                                setCreateSuccessMessage('');
                                setProductToManagePrices(product);
                              }}
                            >
                              قیمت‌گذاری
                            </Button>
                          )}

                          {/* دکمه فعال‌سازی یا غیرفعال‌سازی */}
                          {canDeactivateProducts && (
                            <Button
                              type="button"
                              variant={product.isActive ? 'warning' : 'success'}
                              size="small"
                              onClick={() => openProductStatusDialog(product)}
                            >
                              {product.isActive ? 'غیرفعال‌کردن' : 'فعال‌کردن'}
                            </Button>
                          )}

                          {/* پیام برای کاربری که مجوز عملیات ندارد */}
                          {!canUpdateProducts && !canDeactivateProducts && !canManagePrices && (
                            <span className="product-price-empty">—</span>
                          )}

                        </div>
                      </td>

                    </tr>
                  );
                })}

                {filteredProducts.length === 0 && (
                  <tr>
                    <td colSpan="10">
                      <EmptyState
                        variant="table"
                        icon="⌕"
                        title="محصولی پیدا نشد"
                        description="عبارت جست‌وجو یا فیلترها را تغییر بده."
                      />
                    </td>
                  </tr>
                )}

              </tbody>
            </table>


          </DataTableShell>
        </>
      )
      }

      {/* پنجره مستقل ثبت کالای جدید */}
      {
        isCreateFormOpen && (
          <ProductFormModal
            categories={categories}
            units={units}
            currencies={currencies}
            onClose={() => setIsCreateFormOpen(false)}
            onCreated={handleProductCreated}
          />
        )
      }

      {/* پنجره ویرایش محصول */}
      {
        productToEdit && (
          <ProductFormModal
            product={productToEdit}
            categories={editCategories}
            units={units}
            onClose={() => setProductToEdit(null)}
            onUpdated={handleProductUpdated}
          />
        )
      }

      {/* پنجره مدیریت قیمت فروش محصول */}
      {productToManagePrices && (
        <ProductPricesModal
          product={productToManagePrices}
          currencies={currencies}
          onClose={() => setProductToManagePrices(null)}
          onSaved={handleProductPricesSaved}
        />
      )}

      {/* پنجره تأیید فعال‌سازی یا غیرفعال‌سازی محصول */}
      {
        productToChangeStatus && (
          <div
            className="product-form-backdrop"
            onClick={(event) => {
              // بستن پنجره با کلیک بیرون از آن
              if (
                event.target === event.currentTarget &&
                !isChangingStatus
              ) {
                setProductToChangeStatus(null);
              }
            }}
          >
            <section
              className="product-status-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="product-status-title"
            >
              {/* آیکون هشدار */}
              <div className="product-status-modal-icon">
                !
              </div>

              {/* عنوان پنجره */}
              <h2 id="product-status-title">
                {productToChangeStatus.isActive
                  ? 'غیرفعال‌سازی محصول'
                  : 'فعال‌سازی محصول'}
              </h2>

              {/* توضیح عملیات */}
              <p>
                آیا از{' '}
                <strong>
                  {productToChangeStatus.isActive
                    ? 'غیرفعال‌کردن'
                    : 'فعال‌کردن'}
                </strong>
                {' '}محصول{' '}
                <strong>
                  «{productToChangeStatus.name}»
                </strong>
                {' '}اطمینان داری؟
              </p>

              {/* توضیح پیامد عملیات */}
              <div className="product-status-warning">
                {productToChangeStatus.isActive
                  ? 'غیرفعال‌سازی محصول به معنای حذف آن نیست. اطلاعات محصول و سوابق ثبت‌شده آن حفظ می‌شوند و امکان فعال‌سازی مجدد وجود دارد.'
                  : 'با فعال‌سازی مجدد، محصول دوباره در فهرست محصولات فعال قرار می‌گیرد.'}
              </div>

              {/* نمایش خطای عملیات */}
              {statusChangeError && (
                <Alert
                  variant="danger"
                  role="alert"
                  className="product-status-change-error"
                >
                  {statusChangeError}
                </Alert>
              )}

              {/* دکمه‌های عملیات */}
              <div className="product-status-actions">

                <Button
                  type="button"
                  variant="secondary"
                  disabled={isChangingStatus}
                  onClick={() => setProductToChangeStatus(null)}
                >
                  انصراف
                </Button>

                <Button
                  type="button"
                  variant={
                    productToChangeStatus.isActive
                      ? 'warning'
                      : 'success'
                  }
                  disabled={isChangingStatus}
                  loading={isChangingStatus}
                  onClick={handleConfirmProductStatusChange}
                >
                  {isChangingStatus
                    ? 'در حال انجام...'
                    : productToChangeStatus.isActive
                      ? 'بله، غیرفعال کن'
                      : 'بله، فعال کن'}
                </Button>

              </div>
            </section>
          </div>
        )
      }
      {
        isExcelImportOpen && (
          <ExcelImportModal
            categories={categories}
            units={units}
            products={products}
            onClose={() => setIsExcelImportOpen(false)}
            onImported={handleExcelProductsImported}
          />
        )
      }
    </div >

  );
}

export default ProductList;