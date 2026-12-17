import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import DatePickerModule from 'react-multi-date-picker';
import persianCalendar from 'react-date-object/calendars/persian';
import persianAfghanistan from '../../locales/persianAfghanistan';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import FormField from '../../components/ui/FormField';
import EmptyState from '../../components/ui/EmptyState';
import PartyCreateModal from '../Parties/PartyCreateModal';
import ProductPicker from '../../components/ui/ProductPicker';

import { formatNumber } from '../../utils/numberFormat';

import {
  normalizePersianText as normalizeSearch,
  toPersianDigits,
} from '../../utils/persianText';

import {
  getTodayGregorianDate as getLocalDate,
  toPersianDate,
  toGregorianDate,
} from '../../utils/dateUtils';

import './sales-entry.css';


// استخراج کامپوننت واقعی تقویم
const DatePicker =
  DatePickerModule?.default?.default ??
  DatePickerModule?.default ??
  DatePickerModule;


// حداکثر تعداد ردیف‌های فاکتور
const MAX_SALES_ITEMS = 200;


// تنظیم قالب نمایش اعداد
const SALES_NUMBER_OPTIONS = {
  locale: 'fa-AF',
  maximumFractionDigits: 2,
  emptyValue: 0,
  invalidValue: 0,
};


// قالب‌بندی مبلغ با ارز مربوط به آن
function formatSalesCurrency(value, currency) {

  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
  ) {
    return '—';
  }


  const amount = formatNumber(
    value,
    {
      ...SALES_NUMBER_OPTIONS,
      maximumFractionDigits:
        currency?.minorUnitDigits ?? 2,
    }
  );


  return `${amount} ${currency?.symbol || currency?.code || ''}`;

}


// حذف پیشوند فنی خطاهای IPC و آماده‌سازی پیام فارسی
function getSalesErrorMessage(error) {

  let message = String(
    error?.message || ''
  ).trim();


  // استخراج پیام اصلی از خطای فراخوانی IPC
  if (message.startsWith('Error invoking remote method')) {

    const errorPosition = message.lastIndexOf('Error:');

    if (errorPosition !== -1) {

      message = message
        .slice(errorPosition + 'Error:'.length)
        .trim();

    }

  } else {

    message = message.replace(/^Error:\s*/i, '');

  }


  // جلوگیری از نمایش جزئیات فنی پایگاه داده
  const isTechnicalError = /SQLITE_|constraint failed|database is locked|no such (table|column)|cannot read properties|is not a function|failed to fetch|foreign key/i.test(
    message
  );


  if (isTechnicalError) {
    return 'عملیات فروش انجام نشد. اطلاعات را بررسی کن و دوباره تلاش کن.';
  }


  return toPersianDigits(
    message || 'عملیات فروش ناموفق بود.'
  );

}


// انتخاب قیمت پیش‌فرض برای واحد و ارز
function getPreferredSalePrice(
  productUnit,
  preferredCurrencyCode,
  baseCurrencyCode,
  customerPricingGroup = 'retail'
) {

  const prices = productUnit?.salePricesByGroup?.[customerPricingGroup]
    || productUnit?.salePrices
    || [];


  // ابتدا قیمت ارز انتخاب‌شده قبلی را پیدا می‌کنیم.
  const preferredPrice = prices.find(
    (price) =>
      price.currencyCode === preferredCurrencyCode
  );

  if (preferredPrice) {
    return preferredPrice;
  }


  // در نبود آن، قیمت ارز مبنای سیستم اولویت دارد.
  const baseCurrencyPrice = prices.find(
    (price) =>
      price.currencyCode === baseCurrencyCode
  );

  if (baseCurrencyPrice) {
    return baseCurrencyPrice;
  }


  // در نهایت نخستین قیمت فروش موجود انتخاب می‌شود.
  return prices[0] || null;

}
// محاسبه مقدار ردیف بر اساس واحد پایه کالا
function calculateSalesBaseQuantity(item, selectedUnit) {

  if (
    !selectedUnit ||
    item.quantity === '' ||
    !Number.isFinite(Number(item.quantity))
  ) {
    return null;
  }


  const quantity = Number(item.quantity);


  if (quantity <= 0) {
    return null;
  }


  return (
    quantity *
    selectedUnit.conversionNum /
    selectedUnit.conversionDen
  );

}


// محاسبه مبلغ یک ردیف فروش
function calculateSalesLineAmount(item) {

  if (
    item.quantity === '' ||
    item.unitPrice === ''
  ) {
    return null;
  }


  const quantity = Number(item.quantity);

  const unitPrice = Number(item.unitPrice);


  if (
    !Number.isFinite(quantity) ||
    !Number.isFinite(unitPrice) ||
    quantity <= 0 ||
    unitPrice < 0
  ) {
    return null;
  }


  return quantity * unitPrice;

}

// انتخاب‌گر تاریخ فاکتور
function SalesDocumentDatePicker({
  value,
  onChange,
}) {

  // دریافت تاریخ امروز بر اساس منطقه زمانی افغانستان
  const todayDate = getLocalDate();


  function handleDateChange(selectedDate) {

    if (!selectedDate) {
      return;
    }


    onChange(
      toGregorianDate(selectedDate)
    );

  }


  function handleSelectToday() {

    onChange(todayDate);

  }


  return (

    <div className="sales-entry__date-picker">

      <DatePicker

        value={toPersianDate(value)}

        // اجازه انتخاب تاریخ آینده داده نمی‌شود.
        maxDate={toPersianDate(todayDate)}

        onChange={handleDateChange}

        plugins={[

          <SalesDatePickerActions
            key="sales-entry-date-actions"
            position="bottom"
            onSelectToday={handleSelectToday}
          />,

        ]}

        calendar={persianCalendar}

        locale={persianAfghanistan}

        format="DD MMMM YYYY"

        calendarPosition="bottom-right"

        weekStartDayIndex={0}

        editable={false}

        inputClass="sales-entry__date-input"

        containerClassName="sales-entry__date-container"

      />

    </div>

  );

}


// دکمه‌های تقویم
function SalesDatePickerActions({
  DatePicker,
  onSelectToday,
}) {

  return (

    <div className="sales-entry__date-actions">

      <Button
        type="button"
        variant="secondary"
        size="small"
        onClick={onSelectToday}
      >
        رفتن به امروز
      </Button>


      <Button
        type="button"
        variant="primary"
        size="small"
        onClick={() => {
          DatePicker?.closeCalendar?.();
        }}
      >
        تأیید
      </Button>

    </div>

  );

}


// اعلان شناور موفقیت یا خطا
function SalesEntryToast({ toast }) {

  if (!toast) {
    return null;
  }


  const isSuccess = toast.type === 'success';


  return (

    <Alert
      variant={isSuccess ? 'success' : 'danger'}
      className="sales-entry__toast"
      role={isSuccess ? 'status' : 'alert'}
    >
      {toast.message}
    </Alert>

  );

}


// فرم اصلی ثبت فروش
function SalesEntry({
  currentUser,
  draftId = null,
  onDraftEditComplete,
}) {

  // اطلاعات عمومی فاکتور
  const [documentDate, setDocumentDate] = useState(
    getLocalDate
  );

  const [customerName, setCustomerName] = useState('');
  const [customerPartyId, setCustomerPartyId] = useState('');
  const [customerPricingGroup, setCustomerPricingGroup] = useState('retail');
  const [isCustomerCreateOpen, setIsCustomerCreateOpen] = useState(false);
  const [discountType, setDiscountType] = useState('amount');
  const [discountPercent, setDiscountPercent] = useState('0');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paymentAmount, setPaymentAmount] = useState('0');
  const [isCreditSale, setIsCreditSale] = useState(false);
  const [paymentMoneyLocationId, setPaymentMoneyLocationId] = useState('');


  const [notes, setNotes] = useState('');


  // اطلاعات کالاها، واحدها، ارزها و قیمت‌های فروش
  const [formOptions, setFormOptions] = useState(null);


  // وضعیت دریافت اطلاعات فرم
  const [isLoadingOptions, setIsLoadingOptions] = useState(true);


  // خطای دریافت اطلاعات
  const [loadError, setLoadError] = useState('');


  // شناسه تغییر برای تلاش مجدد دریافت اطلاعات
  const [reloadToken, setReloadToken] = useState(0);


  // ردیف‌های کالا
  const [items, setItems] = useState([]);


  // شناسه مستقل هر ردیف
  const nextItemId = useRef(1);

  // شناسه مستقل هر اعلان
  const nextToastId = useRef(1);

  // وضعیت ذخیره پیش‌نویس
  const [isSaving, setIsSaving] = useState(false);


  // اطلاعات پیش‌نویس ذخیره‌شده
  const [savedDraft, setSavedDraft] = useState(null);


  // وضعیت ثبت نهایی
  const [isPosting, setIsPosting] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState(draftId);
  const [isLoadingDraft, setIsLoadingDraft] = useState(Boolean(draftId));
  const loadedDraftIdRef = useRef(null);


  // اعلان عملیات
  const [toast, setToast] = useState(null);


  // بررسی مجوز مستقل ثبت نهایی فروش
  const canPostSales = Boolean(
    currentUser?.role === 'admin' ||
    (
      Array.isArray(currentUser?.permissions) &&
      currentUser.permissions.includes(
        'sales.documents.post'
      )
    )
  );


  // همگام‌سازی نرخ‌های خودکار ردیف‌ها با قیمت‌های بازیابی‌شده برای تاریخ فاکتور.
  const refreshAutoPricesFromOptions = useCallback((options) => {
    if (!Array.isArray(options?.products)) return;

    setItems((previous) => previous.map((item) => {
      if (!item.productId || item.unitPriceManuallyEdited) return item;

      const product = options.products.find(
        (current) => current.id === item.productId
      );
      const selectedUnit = product?.productUnits.find(
        (unit) => unit.productUnitId === item.productUnitId
      );
      if (!selectedUnit) return item;

      const preferredPrice = getPreferredSalePrice(
        selectedUnit,
        item.currencyCode,
        options.baseCurrencyCode,
        customerPricingGroup
      );

      return {
        ...item,
        unitPrice: preferredPrice ? String(preferredPrice.unitPrice) : '',
        currencyCode: preferredPrice?.currencyCode || options.baseCurrencyCode,
      };
    }));
  }, [customerPricingGroup]);

  function handleDocumentDateChange(value) {
    setDocumentDate(value);
    setIsLoadingOptions(true);
    setLoadError('');
  }

  // دریافت اطلاعات موردنیاز فرم فروش
  useEffect(() => {

    let isCurrent = true;


    async function loadFormOptions() {

      try {

        const getFormOptions =
          window.hesabyar?.sales?.getFormOptions;


        if (typeof getFormOptions !== 'function') {
          throw new Error(
            'ارتباط با سرویس اطلاعات فرم فروش برقرار نیست.'
          );
        }


        // فاکتور فقط تاریخ دارد؛ قیمت معتبر پایان همان روز کاری کابل انتخاب می‌شود.
        const priceAsOf = new Date(
          `${documentDate}T23:59:59.999+04:30`
        );
        if (!Number.isFinite(priceAsOf.getTime())) {
          throw new Error('تاریخ فاکتور برای انتخاب قیمت معتبر نیست.');
        }

        // دریافت اطلاعات واقعی از SQLite بر اساس تاریخ فاکتور
        const result = await getFormOptions(priceAsOf.toISOString());


        if (!isCurrent) {
          return;
        }


        // اعتبارسنجی پاسخ سرویس
        if (
          !result ||
          !Array.isArray(result.products) ||
          !Array.isArray(result.currencies) ||
          !result.baseCurrencyCode
        ) {
          throw new Error(
            'اطلاعات دریافتی فرم فروش معتبر نیست.'
          );
        }


        setFormOptions(result);
        setPaymentMoneyLocationId((previous) => previous || result.moneyLocations?.find((location) => /^(cash|cashbox| صندوق)$/i.test(String(location.locationType || '').trim()) || /صندوق/.test(location.name || ''))?.id || '');
        refreshAutoPricesFromOptions(result);

        setLoadError('');


      } catch (error) {

        if (isCurrent) {

          setLoadError(
            getSalesErrorMessage(error)
          );

        }

      } finally {

        if (isCurrent) {
          setIsLoadingOptions(false);
        }

      }

    }


    // اجرای درخواست پس از تکمیل چرخه فعلی React
    void Promise.resolve().then(loadFormOptions);


    return () => {
      isCurrent = false;
    };

  }, [reloadToken, documentDate, refreshAutoPricesFromOptions]);


  // بازیابی پیش‌نویس انتخاب‌شده از فهرست فروش برای ویرایش
  useEffect(() => {
    if (!draftId || !formOptions || loadedDraftIdRef.current === draftId) return;
    let isCurrent = true;
    loadedDraftIdRef.current = draftId;
    setIsLoadingDraft(true);
    (async () => {
      try {
        const getDetails = window.hesabyar?.sales?.getDocumentDetails;
        if (typeof getDetails !== 'function') throw new Error('سرویس بازیابی فاکتور فروش در دسترس نیست.');
        const document = await getDetails(draftId);
        if (!isCurrent) return;
        if (!document?.id || document.status !== 'draft' || !Array.isArray(document.items)) {
          throw new Error('فقط پیش‌نویس معتبر و ذخیره‌شده قابل ویرایش است.');
        }
        setDocumentDate(document.documentDate);
        setCustomerName(document.customerName || '');
        setCustomerPartyId(document.customerPartyId || '');
        setCustomerPricingGroup(document.customerPricingGroup || 'retail');
        setDiscountType(document.discountType || 'amount');
        setDiscountPercent(String(document.discountPercent ?? 0));
        setDiscountAmount(String(document.discountAmount ?? 0));
        setPaymentAmount(String(document.paymentAmount ?? 0));
        setIsCreditSale(Number(document.paymentAmount ?? 0) < Number(document.payableAmount ?? 0));
        setPaymentMoneyLocationId(document.paymentMoneyLocationId || '');
        setNotes(document.notes || '');
        setItems(document.items.map((item, index) => ({
          id: index + 1,
          productId: item.productId,
          productUnitId: item.productUnitId,
          quantity: String(item.quantity),
          unitPrice: String(item.unitPrice),
          currencyCode: item.currency.code,
          unitPriceManuallyEdited: true,
        })));
        nextItemId.current = document.items.length + 1;
        setEditingDraftId(document.id);
        showToast('success', `پیش‌نویس ${document.documentNumber} برای ویرایش بارگذاری شد.`);
      } catch (error) {
        if (isCurrent) {
          setLoadError(getSalesErrorMessage(error));
          setEditingDraftId(null);
        }
      } finally {
        if (isCurrent) setIsLoadingDraft(false);
      }
    })();
    return () => { isCurrent = false; };
  }, [draftId, formOptions]);

  // حذف خودکار اعلان پس از سه ثانیه
  useEffect(() => {

    if (!toast) {
      return undefined;
    }


    const timeoutId = setTimeout(() => {
      setToast(null);
    }, 3000);


    return () => {
      clearTimeout(timeoutId);
    };

  }, [toast]);


  // فهرست محصولات فعال
  const activeProducts = useMemo(
    () => formOptions?.products || [],
    [formOptions]
  );


  // فهرست ارزهای فعال
  const currencies = useMemo(
    () => formOptions?.currencies || [],
    [formOptions]
  );


  // نمایش اعلان
  function showToast(type, message) {

    setToast({
      type,
      message,
      id: nextToastId.current++,
    });

  }


  // تغییر گروه قیمت؛ قیمت‌های دستی ردیف‌ها حفظ می‌شوند.
  function handlePricingGroupChange(nextGroup) {
    if (!['retail', 'wholesale', 'partner'].includes(nextGroup)) return;
    setCustomerPricingGroup(nextGroup);
    if (!formOptions) return;

    setItems((previous) => previous.map((item) => {
      if (!item.productId || item.unitPriceManuallyEdited) return item;
      const product = formOptions.products.find((current) => current.id === item.productId);
      const selectedUnit = product?.productUnits.find(
        (unit) => unit.productUnitId === item.productUnitId
      );
      if (!selectedUnit) return item;
      const price = getPreferredSalePrice(
        selectedUnit,
        item.currencyCode,
        formOptions.baseCurrencyCode,
        nextGroup
      );
      return {
        ...item,
        unitPrice: price ? String(price.unitPrice) : '',
        currencyCode: price?.currencyCode || formOptions.baseCurrencyCode,
      };
    }));
  }

  // انتخاب پرونده مشتری؛ گروه قیمت از اطلاعات ذخیره‌شده طرف‌حساب می‌آید.
  function handleCustomerPartyChange(nextPartyId) {
    setCustomerPartyId(nextPartyId);
    if (!nextPartyId) {
      setCustomerName('');
      handlePricingGroupChange('retail');
      return;
    }
    const customer = (formOptions?.customers || []).find(
      (party) => party.id === nextPartyId
    );
    if (!customer) return;
    setCustomerName(customer.name);
    handlePricingGroupChange(customer.pricingGroup || 'retail');
  }

  // دریافت مشتری تازه‌ساخته‌شده؛ همان فرم مشترک مدیریت طرف‌حساب‌ها استفاده می‌شود.
  function handleCustomerCreated(party) {
    if (!party?.id || !party?.name) {
      showToast('error', 'اطلاعات مشتری ایجادشده معتبر نیست.');
      return;
    }

    const customer = {
      id: party.id,
      name: party.name,
      pricingGroup: party.pricingGroup || 'retail',
    };

    setFormOptions((previous) => previous ? ({
      ...previous,
      customers: [...(previous.customers || []).filter((item) => item.id !== customer.id), customer]
        .sort((first, second) => first.name.localeCompare(second.name, 'fa')),
    }) : previous);
    setCustomerPartyId(customer.id);
    setCustomerName(customer.name);
    handlePricingGroupChange(customer.pricingGroup);
    setIsCustomerCreateOpen(false);
    showToast('success', `مشتری «${customer.name}» به فاکتور افزوده شد.`);
  }


  // افزودن ردیف جدید کالا
  function addItemRow() {

    if (savedDraft) {
      return;
    }


    if (items.length >= MAX_SALES_ITEMS) {

      showToast(
        'error',
        'در هر فاکتور حداکثر ۲۰۰ ردیف کالا قابل ثبت است.'
      );

      return;

    }


    const newItem = {

      id: nextItemId.current++,

      productId: '',

      productSearch: '',

      productUnitId: '',

      quantity: '',

      unitPrice: '',

      currencyCode:
        formOptions?.baseCurrencyCode || '',

    };


    setItems((previous) => [
      ...previous,
      newItem,
    ]);

  }


  // تغییر اطلاعات یک ردیف
  function updateItem(rowId, changes) {

    if (savedDraft) {
      return;
    }


    setItems((previous) =>
      previous.map((item) =>
        item.id === rowId
          ? {
            ...item,
            ...changes,
          }
          : item
      )
    );

  }


  // تغییر عبارت جست‌وجوی کالا
  function handleProductSearch(rowId, value) {

    updateItem(rowId, {

      productId: '',

      productSearch: value,

      productUnitId: '',

      quantity: '',

      unitPrice: '',

    });

  }


  // انتخاب محصول و تعیین واحد و قیمت اولیه
  function handleProductSelect(rowId, product) {

    const duplicateItem = items.find(
      (item) => item.id !== rowId && item.productId === product.id
    );
    if (duplicateItem) {
      setItems((previous) => previous.filter((item) => item.id !== rowId));
      showToast('info', 'این کالا قبلاً در فاکتور وجود دارد؛ همان ردیف را تکمیل کن.');
      return;
    }

    // انتخاب واحد پایه به‌صورت پیش‌فرض
    const baseUnit = product.productUnits.find(
      (unit) => unit.isBaseUnit
    );


    if (!baseUnit) {

      showToast(
        'error',
        'واحد پایه فعال برای این کالا پیدا نشد.'
      );

      return;

    }


    // انتخاب قیمت متناسب با ارز مبنای سیستم
    const defaultPrice = getPreferredSalePrice(
      baseUnit,
      formOptions.baseCurrencyCode,
      formOptions.baseCurrencyCode,
      customerPricingGroup
    );


    updateItem(rowId, {

      productId: product.id,

      productSearch: product.name,

      productUnitId: baseUnit.productUnitId,

      quantity: '',

      unitPrice: defaultPrice
        ? String(defaultPrice.unitPrice)
        : '',

      currencyCode: defaultPrice?.currencyCode ||
        formOptions.baseCurrencyCode,

      unitPriceManuallyEdited: false,

    });

  }


  // تغییر واحد اختصاصی محصول
  function handleUnitChange(rowId, item, productUnitId) {

    const product = activeProducts.find(
      (current) => current.id === item.productId
    );


    const selectedUnit = product?.productUnits.find(
      (unit) => unit.productUnitId === productUnitId
    );


    if (!selectedUnit) {
      return;
    }


    // تلاش برای حفظ ارز انتخاب‌شده قبلی
    const defaultPrice = getPreferredSalePrice(
      selectedUnit,
      item.currencyCode,
      formOptions.baseCurrencyCode,
      customerPricingGroup
    );


    updateItem(rowId, {

      productUnitId,

      quantity: '',

      unitPrice: defaultPrice
        ? String(defaultPrice.unitPrice)
        : '',

      currencyCode: defaultPrice?.currencyCode ||
        formOptions.baseCurrencyCode,

      unitPriceManuallyEdited: false,

    });

  }


  // تغییر ارز قیمت یک ردیف
  function handleCurrencyChange(rowId, item, currencyCode) {

    const product = activeProducts.find(
      (current) => current.id === item.productId
    );


    const selectedUnit = product?.productUnits.find(
      (unit) => unit.productUnitId === item.productUnitId
    );


    const groupPrices = selectedUnit?.salePricesByGroup?.[customerPricingGroup]
      || selectedUnit?.salePrices
      || [];
    const matchingPrice = groupPrices.find(
      (price) => price.currencyCode === currencyCode
    );


    updateItem(rowId, {

      currencyCode,

      // اگر قیمت جاری این ارز وجود دارد، خودکار انتخاب می‌شود.
      // در غیر این صورت کاربر قیمت را دستی وارد می‌کند.
      unitPrice: matchingPrice
        ? String(matchingPrice.unitPrice)
        : '',

      unitPriceManuallyEdited: false,

    });

  }


  // حذف یک ردیف
  function removeItemRow(rowId) {

    if (savedDraft) {
      return;
    }


    setItems((previous) =>
      previous.filter(
        (item) => item.id !== rowId
      )
    );

  }


  // دریافت اطلاعات محصول یک ردیف
  function getItemProduct(item) {

    return activeProducts.find(
      (product) => product.id === item.productId
    ) || null;

  }


  // دریافت واحد انتخاب‌شده یک ردیف
  function getItemUnit(item, product) {

    if (!product) {
      return null;
    }


    return product.productUnits.find(
      (unit) => unit.productUnitId === item.productUnitId
    ) || null;

  }


  // محاسبه مجموع موجودی موردنیاز برای کالاهای تکراری
  const stockIssues = useMemo(() => {

    const requiredByProduct = new Map();


    for (const item of items) {

      const product = activeProducts.find(
        (current) => current.id === item.productId
      );


      const selectedUnit = product?.productUnits.find(
        (unit) => unit.productUnitId === item.productUnitId
      );


      const baseQuantity = calculateSalesBaseQuantity(item, selectedUnit)


      if (
        !product ||
        baseQuantity === null
      ) {
        continue;
      }


      const current = requiredByProduct.get(
        product.id
      ) || {

        product,

        requiredQuantity: 0,

      };


      current.requiredQuantity += baseQuantity;


      requiredByProduct.set(
        product.id,
        current
      );

    }


    const issues = new Map();


    for (const [productId, data] of requiredByProduct) {

      if (
        data.requiredQuantity >
        data.product.availableStock + 0.000001
      ) {

        issues.set(productId, {

          productName: data.product.name,

          requiredQuantity: data.requiredQuantity,

          availableStock: data.product.availableStock,

          baseUnit: data.product.baseUnit,

        });

      }

    }


    return issues;

  }, [items, activeProducts]);


  // بررسی کامل‌بودن تمام ردیف‌ها
  const allItemsComplete = items.length > 0 &&

    items.every((item) => {

      const product = getItemProduct(item);

      const selectedUnit = getItemUnit(
        item,
        product
      );


      const quantity = Number(item.quantity);

      const unitPrice = Number(item.unitPrice);


      const currencyExists = currencies.some(
        (currency) => currency.code === item.currencyCode
      );


      return (

        Boolean(product) &&

        Boolean(selectedUnit) &&

        item.quantity !== '' &&

        Number.isFinite(quantity) &&

        quantity > 0 &&

        item.unitPrice !== '' &&

        Number.isFinite(unitPrice) &&

        unitPrice >= 0 &&

        currencyExists

      );

    });


  // محاسبه جمع مبلغ به تفکیک ارز
  const totalsByCurrency = useMemo(() => {

    const totals = new Map();


    for (const item of items) {

      const lineAmount = calculateSalesLineAmount(item);


      if (lineAmount === null) {
        continue;
      }


      const currency = currencies.find(
        (current) => current.code === item.currencyCode
      );


      if (!currency) {
        continue;
      }


      const currentTotal = totals.get(currency.code) || {

        currency,

        total: 0,

      };


      currentTotal.total += lineAmount;


      totals.set(
        currency.code,
        currentTotal
      );

    }


    return Array.from(
      totals.values()
    );

  }, [items, currencies]);


  const discountRate = Number(discountPercent);
  const discountAmountValue = discountAmount.trim() === '' ? 0 : Number(discountAmount);
  const discountIsValid = discountType === 'percent'
    ? discountPercent.trim() !== '' && Number.isFinite(discountRate) && discountRate >= 0 && discountRate <= 100
    : Number.isFinite(discountAmountValue) && discountAmountValue >= 0;
  const paymentValue = paymentAmount.trim() === '' ? 0 : Number(paymentAmount);
  const paymentIsValid = !isCreditSale || (Number.isFinite(paymentValue) && paymentValue >= 0);

  // خلاصه مبالغ و تخصیص نمایشی تخفیف ثابت به نسبت ارزش هر ارز در ارز مبنا.
  const financialSummaryBase = useMemo(() => {
    if (!discountIsValid || !paymentIsValid || !formOptions?.exchangeRatesToBase) return null;
    let grossBase = 0;
    for (const total of totalsByCurrency) {
      const rate = formOptions.exchangeRatesToBase[total.currency.code];
      if (!rate?.rateNum || !rate?.rateDen) return null;
      grossBase += total.total * rate.rateNum / rate.rateDen;
    }
    const discountBase = discountType === 'percent'
      ? grossBase * discountRate / 100
      : discountAmountValue;
    const isDiscountOverGross = discountBase > grossBase + 0.000001;
    const payableBase = Math.max(0, grossBase - discountBase);
    const selectedLocation = (formOptions.moneyLocations || []).find(
      (location) => location.id === paymentMoneyLocationId
    );
    let paidBase = 0;
    if (!isCreditSale) {
      paidBase = payableBase;
    } else if (paymentValue > 0) {
      if (!selectedLocation?.exchangeRateToBase?.rateNum || !selectedLocation?.exchangeRateToBase?.rateDen) return null;
      paidBase = paymentValue
        * selectedLocation.exchangeRateToBase.rateNum
        / selectedLocation.exchangeRateToBase.rateDen;
    }
    return {
      grossBase,
      discountBase,
      payableBase,
      paidBase,
      balanceBase: payableBase - paidBase,
      isOverpaid: paidBase > payableBase + 0.000001,
      isDiscountOverGross,
    };
  }, [
    discountIsValid, discountType, discountRate, discountAmountValue,
    paymentIsValid, paymentValue, paymentMoneyLocationId, isCreditSale, formOptions, totalsByCurrency,
  ]);

  const discountedTotalsByCurrency = useMemo(() => totalsByCurrency.map((total) => {
    const rate = formOptions?.exchangeRatesToBase?.[total.currency.code];
    const grossBase = rate?.rateNum && rate?.rateDen
      ? total.total * rate.rateNum / rate.rateDen
      : 0;
    const discountBaseShare = financialSummaryBase && financialSummaryBase.grossBase > 0
      ? financialSummaryBase.discountBase * grossBase / financialSummaryBase.grossBase
      : 0;
    const discount = discountType === 'percent'
      ? total.total * discountRate / 100
      : (rate?.rateNum ? discountBaseShare * rate.rateDen / rate.rateNum : 0);
    return { ...total, discount, payable: Math.max(0, total.total - discount) };
  }), [totalsByCurrency, formOptions, financialSummaryBase, discountType, discountRate]);
  const isPartyRequired = Boolean(
    financialSummaryBase && financialSummaryBase.balanceBase > 0.000001
  );
  const isSalesFinanciallyValid = Boolean(
    financialSummaryBase &&
    !financialSummaryBase.isDiscountOverGross &&
    !financialSummaryBase.isOverpaid &&
    (!isPartyRequired || Boolean(customerPartyId))
  );

  // جمع مقدارها فقط برای واحدهای یکسان؛ واحدهای متفاوت با هم جمع نمی‌شوند.
  const quantityTotalsByUnit = useMemo(() => {
    const totals = new Map();
    for (const item of items) {
      const product = activeProducts.find((current) => current.id === item.productId);
      const unit = product?.productUnits.find((current) => current.productUnitId === item.productUnitId);
      const quantity = Number(item.quantity);
      if (!unit || !Number.isFinite(quantity) || quantity <= 0) continue;
      const key = `${unit.name}|${unit.symbol || ''}`;
      const current = totals.get(key) || { name: unit.name, symbol: unit.symbol || '', quantity: 0 };
      current.quantity += quantity;
      totals.set(key, current);
    }
    return Array.from(totals.values());
  }, [items, activeProducts]);


  // اجازه ذخیره فقط در صورت تکمیل فرم و کافی‌بودن موجودی
  const canSaveDraft = Boolean(

    formOptions &&

    !isLoadingOptions &&

    !loadError &&

    !isSaving &&

    !isPosting &&

    !isLoadingDraft &&

    !savedDraft &&

    documentDate &&

    allItemsComplete &&

    discountIsValid &&
    paymentIsValid &&
    (!formOptions?.canReceivePayments || (isCreditSale ? paymentValue === 0 || Boolean(paymentMoneyLocationId) : Boolean(paymentMoneyLocationId))) &&
    isSalesFinanciallyValid &&

    stockIssues.size === 0

  );


  // اجازه ثبت نهایی فقط پس از ذخیره موفق پیش‌نویس
  const canPostDocument = Boolean(

    savedDraft?.id &&

    savedDraft.status === 'draft' &&

    canPostSales &&

    !isSaving &&

    !isPosting

  );


  // آماده‌سازی اطلاعات فاکتور برای ارسال به backend
  function buildSalesInput() {

    return {

      documentDate,

      customerName,
      customerPartyId: customerPartyId || null,
      customerPricingGroup,
      discountType,
      discountPercent: discountPercent || '0',
      discountAmount: discountAmount || '0',
      documentId: editingDraftId || undefined,
      paymentAmount: (() => {
        if (isCreditSale) return paymentAmount || '0';
        const location = (formOptions?.moneyLocations || []).find((item) => item.id === paymentMoneyLocationId);
        const rate = location?.exchangeRateToBase;
        if (!financialSummaryBase || !rate?.rateNum || !rate?.rateDen) return '0';
        const currency = currencies.find((item) => item.code === location.currencyCode);
        return (financialSummaryBase.payableBase * rate.rateDen / rate.rateNum).toFixed(currency?.minorUnitDigits ?? 2);
      })(),
      paymentMoneyLocationId: paymentMoneyLocationId || null,


      notes,

      items: items.map((item) => ({

        productId: item.productId,

        productUnitId: item.productUnitId,

        quantity: item.quantity,

        unitPrice: item.unitPrice,

        currencyCode: item.currencyCode,

      })),

    };

  }


  // ذخیره پیش‌نویس فاکتور فروش
  async function handleSaveDraft() {

    if (!canSaveDraft) {
      return;
    }


    setIsSaving(true);


    try {

      // دریافت سرویس ذخیره پیش‌نویس از Preload
      const createDraft =
        window.hesabyar?.sales?.createDraft;


      if (typeof createDraft !== 'function') {
        throw new Error(
          'سرویس ذخیره پیش‌نویس فروش در دسترس نیست.'
        );
      }


      // آماده‌سازی اطلاعات ورودی
      const input = buildSalesInput();


      // ذخیره پیش‌نویس در SQLite
      const result = await createDraft(input);


      if (
        !result?.id ||
        !result?.documentNumber ||
        result.status !== 'draft'
      ) {
        throw new Error(
          'پاسخ ذخیره پیش‌نویس فروش معتبر نیست.'
        );
      }


      // نگهداری شناسه پیش‌نویس برای ثبت نهایی
      setSavedDraft(result);


      setEditingDraftId(null);
      showToast(
        'success',
        result.updated
          ? `پیش‌نویس فاکتور ${result.documentNumber} به‌روزرسانی شد.`
          : `پیش‌نویس فاکتور ${result.documentNumber} با موفقیت ذخیره شد.`
      );

    } catch (error) {

      showToast(
        'error',
        getSalesErrorMessage(error)
      );

    } finally {

      setIsSaving(false);

    }

  }


  // ثبت نهایی فاکتور ذخیره‌شده
  async function handlePostDocument() {

    if (!canPostDocument) {
      return;
    }


    setIsPosting(true);


    try {

      const postDocument =
        window.hesabyar?.sales?.postDocument;


      if (typeof postDocument !== 'function') {
        throw new Error(
          'سرویس ثبت نهایی فاکتور فروش در دسترس نیست.'
        );
      }


      // ارسال شناسه پیش‌نویس به Electron
      const result = await postDocument(
        savedDraft.id
      );


      if (
        !result?.id ||
        result.status !== 'posted'
      ) {
        throw new Error(
          'پاسخ ثبت نهایی فاکتور فروش معتبر نیست.'
        );
      }


      // اطلاعات فرم حفظ می‌شود تا فاکتور ثبت‌شده قابل چاپ و اشتراک‌گذاری باشد.
      setSavedDraft(result);


      showToast(
        'success',
        `فاکتور ${result.documentNumber} با موفقیت ثبت نهایی شد.`
      );

    } catch (error) {

      // در صورت شکست، پیش‌نویس ذخیره‌شده حفظ می‌شود.
      showToast(
        'error',
        getSalesErrorMessage(error)
      );

    } finally {

      setIsPosting(false);

    }

  }


  // چاپ نسخه قابل مشاهده فاکتور ذخیره‌شده
  function handlePrintDocument() {
    if (!savedDraft?.id) return;
    setIsPrintPreviewOpen(true);
  }

  function confirmPrintDocument() {
    setIsPrintPreviewOpen(false);
    window.setTimeout(() => window.print(), 80);
  }

  // ساخت PDF از نسخه ذخیره‌شده و اشتراک‌گذاری فایل همراه متن فاکتور.
  async function handleShareDocument() {
    if (!savedDraft?.id || isSharing) return;
    setIsSharing(true);
    try {
      const generatePdf = window.hesabyar?.sales?.generatePdf;
      if (typeof generatePdf !== 'function') {
        throw new Error('سرویس ساخت PDF فاکتور در دسترس نیست.');
      }
      const pdfResult = await generatePdf(savedDraft.id);
      if (!pdfResult?.base64 || !pdfResult.fileName) {
        throw new Error('فایل PDF فاکتور به‌درستی تولید نشد.');
      }
      const binary = window.atob(pdfResult.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
      }
      const pdfFile = new File([bytes], pdfResult.fileName, {
        type: pdfResult.mimeType || 'application/pdf',
      });
      const shareText = [
        `فاکتور فروش ${savedDraft.documentNumber}`,
        `تاریخ: ${documentDate}`,
        `مشتری: ${customerName || 'مشتری عمومی'}`,
        `تخفیف: ${discountType === 'percent' ? `${discountPercent}%` : `${discountAmount} ${formOptions?.baseCurrencyCode || ''}`}`,
        `پرداخت‌شده: ${paymentAmount} ${formOptions?.moneyLocations?.find((location) => location.id === paymentMoneyLocationId)?.currencyCode || formOptions?.baseCurrencyCode || ''}`,
        ...discountedTotalsByCurrency.map((total) =>
          `قابل پرداخت ${total.currency.name}: ${formatSalesCurrency(total.payable, total.currency)}`
        ),
        notes ? `توضیحات: ${notes}` : '',
      ].filter(Boolean).join('\n');

      if (typeof navigator.share === 'function') {
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [pdfFile] })) {
          await navigator.share({
            title: `فاکتور ${savedDraft.documentNumber}`,
            text: shareText,
            files: [pdfFile],
          });
          showToast('success', 'فاکتور به همراه فایل PDF برای اشتراک‌گذاری آماده شد.');
        } else {
          await navigator.share({
            title: `فاکتور ${savedDraft.documentNumber}`,
            text: shareText,
          });
          showToast('success', 'متن فاکتور اشتراک‌گذاری شد؛ این محیط از پیوست فایل PDF پشتیبانی نمی‌کند.');
        }
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText);
        showToast('success', 'متن فاکتور کپی شد؛ اشتراک‌گذاری فایل PDF در این محیط پشتیبانی نمی‌شود.');
      } else {
        throw new Error('امکان اشتراک‌گذاری در این محیط فراهم نیست.');
      }
    } catch (error) {
      if (error?.name !== 'AbortError') showToast('error', getSalesErrorMessage(error));
    } finally {
      setIsSharing(false);
    }
  }


  // بازنشانی فرم؛ سند ذخیره‌شده در پایگاه داده حذف نمی‌شود.
  function resetSalesForm() {

    setDocumentDate(getLocalDate());

    setCustomerName('');
    setCustomerPartyId('');
    setCustomerPricingGroup('retail');
    setDiscountType('percent');
    setDiscountPercent('0');
    setDiscountAmount('0');
    setPaymentAmount('0');
    setPaymentMoneyLocationId(formOptions?.moneyLocations?.[0]?.id || '');

    setSourceInvoiceNumber('');

    setNotes('');

    setItems([]);

    setSavedDraft(null);
    setEditingDraftId(null);
    onDraftEditComplete?.();

    nextItemId.current = 1;

  }


  // شروع فروش جدید پس از ذخیره پیش‌نویس قبلی
  function handleStartNewSale() {

    if (
      !savedDraft ||
      isSaving ||
      isPosting
    ) {
      return;
    }


    const previousDocumentNumber =
      savedDraft.documentNumber;


    resetSalesForm();


    showToast(
      'success',
      `${savedDraft.status === 'posted' ? 'فاکتور' : 'پیش‌نویس'} ${previousDocumentNumber} حفظ شد؛ فرم فروش جدید آماده است.`
    );

  }


  // تلاش مجدد برای دریافت اطلاعات فرم
  function handleRetryFormOptions() {

    setLoadError('');

    setIsLoadingOptions(true);

    setReloadToken((previous) => previous + 1);

  }


  // نمایش وضعیت بارگذاری
  if (isLoadingOptions && !formOptions) {

    return (

      <div className="sales-entry__state">

        <p>
          در حال دریافت کالاها، قیمت‌های فروش و موجودی...
        </p>

      </div>

    );

  }


  // خطای دریافت اطلاعات فرم
  if (loadError && !formOptions) {

    return (

      <div className="sales-entry__state">

        <Alert
          variant="danger"
          role="alert"
        >
          {loadError}
        </Alert>


        <Button
          type="button"
          variant="secondary"
          onClick={handleRetryFormOptions}
        >
          تلاش مجدد
        </Button>

      </div>

    );

  }


  return (

    <div className="sales-entry">

      {/* نمایش خطای احتمالی دریافت مجدد اطلاعات */}
      {loadError && (

        <Alert
          variant="danger"
          role="alert"
        >
          {loadError}
        </Alert>

      )}


      {/* خلاصه وضعیت پیش‌نویس ذخیره‌شده */}
      {editingDraftId && !savedDraft && (
        <Alert variant="info">در حال ویرایش پیش‌نویس ذخیره‌شده؛ پس از ذخیره، تغییرات روی همان فاکتور اعمال می‌شود.</Alert>
      )}

      {isLoadingDraft && (
        <Alert variant="info">در حال بازیابی اطلاعات پیش‌نویس...</Alert>
      )}

      {savedDraft && (

        <Alert
          variant="info"
          title={savedDraft.status === 'posted' ? 'فاکتور فروش ثبت نهایی شده است.' : 'پیش‌نویس فاکتور ذخیره شده است.'}
        >
          شماره فاکتور:
          {' '}
          <strong>
            {savedDraft.documentNumber}
          </strong>

          {' — '}

          وضعیت فعلی: {savedDraft.status === 'posted' ? 'ثبت نهایی‌شده' : 'پیش‌نویس'}

          {' — '}

          {savedDraft.status === 'posted'
            ? 'فاکتور ثبت شده و آماده چاپ یا اشتراک‌گذاری است.'
            : 'برای ثبت نهایی، از دکمه مربوط به آن استفاده کن.'}

        </Alert>

      )}


      {savedDraft && (
        <header className="sales-entry__print-header">
          <h1>فاکتور فروش</h1>
          <strong>{savedDraft.documentNumber}</strong>
          <span>تاریخ: {toPersianDigits(toPersianDate(documentDate)?.format('DD MMMM YYYY') || documentDate)}</span>
          <span>طرف‌حساب: {formOptions?.customers?.find((party) => party.id === customerPartyId)?.name || 'مشتری عمومی'}</span>
        </header>
      )}

      <fieldset
        className="sales-entry__fieldset"
        disabled={Boolean(savedDraft) || isSaving || isPosting}
      >

        {/* اطلاعات عمومی فاکتور */}
        <section className="sales-entry__section">

          <div className="sales-entry__section-header">

            <div>
              <h2>اطلاعات فاکتور</h2>

              <p>
                تاریخ و مشخصات مشتری را وارد کن.
              </p>
            </div>

          </div>


          <div className="sales-entry__form-grid">

            {/* تاریخ فاکتور */}
            <div className="sales-entry__field">

              <span>
                تاریخ فاکتور
              </span>

              <SalesDocumentDatePicker
                value={documentDate}
                onChange={handleDocumentDateChange}
              />

            </div>


            <FormField
              className="sales-entry__field"
              label="مشتری / طرف‌حساب"
              hint="با انتخاب مشتری، گروه قیمت‌گذاری از پرونده او دریافت می‌شود."
            >
              <div className="sales-entry__customer-control">
                <select
                  value={customerPartyId}
                  onChange={(event) => handleCustomerPartyChange(event.target.value)}
                >
                  <option value="">بدون انتخاب پرونده مشتری</option>
                  {(formOptions?.customers || []).map((customer) => (
                    <option key={customer.id} value={customer.id}>{customer.name}</option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  onClick={() => setIsCustomerCreateOpen(true)}
                >
                  + مشتری جدید
                </Button>
              </div>
            </FormField>


            <FormField
              className="sales-entry__field"
              label="گروه قیمت‌گذاری"
              hint={customerPartyId
                ? 'گروه از پرونده مشتری دریافت شده است.'
                : 'قیمت خودکار بر اساس گروه انتخاب‌شده محاسبه می‌شود.'}
            >
              <select
                value={customerPricingGroup}
                disabled={Boolean(customerPartyId)}
                onChange={(event) => handlePricingGroupChange(event.target.value)}
              >
                <option value="retail">مشتری عادی و تکی</option>
                <option value="wholesale">عمده‌فروش</option>
                <option value="partner">همکار</option>
              </select>
            </FormField>



          </div>

        </section>


        {/* اقلام فاکتور فروش */}
        <section className="sales-entry__section">

          <div className="sales-entry__section-header">

            <div>
              <h2>اقلام فاکتور</h2>

              <p>
                کالاها، مقدار و قیمت فروش هر ردیف را مشخص کن.
              </p>
            </div>


            <div className="sales-entry__section-actions">

              <span className="sales-entry__item-count">
                {formatNumber(
                  items.length,
                  SALES_NUMBER_OPTIONS
                )}
                {' '}
                ردیف
              </span>


              <Button
                type="button"
                variant="secondary"
                onClick={addItemRow}
                disabled={items.length >= MAX_SALES_ITEMS}
              >
                افزودن کالا
              </Button>

            </div>

          </div>


          {items.length === 0 ? (

            <EmptyState
              title="هنوز کالایی به فاکتور اضافه نشده است."
              description="برای شروع فروش، دکمه «افزودن کالا» را انتخاب کن."
            >

              <Button
                type="button"
                variant="primary"
                onClick={addItemRow}
              >
                افزودن اولین کالا
              </Button>

            </EmptyState>

          ) : (

            <div className="sales-entry__table-scroll">

              <table className="sales-entry__items-table">

                <thead>

                  <tr>
                    <th>ردیف</th>
                    <th>کالا</th>
                    <th>واحد</th>
                    <th>مقدار</th>
                    <th>قیمت واحد</th>
                    <th>ارز</th>
                    <th>مبلغ ردیف</th>
                    <th>عملیات</th>
                  </tr>

                </thead>


                <tbody>

                  {items.map((item, index) => {

                    const product = getItemProduct(item);

                    const selectedUnit = getItemUnit(
                      item,
                      product
                    );


                    const baseQuantity = calculateSalesBaseQuantity(item, selectedUnit)


                    const lineAmount = calculateSalesLineAmount(item);


                    const stockIssue =
                      product
                        ? stockIssues.get(product.id)
                        : null;


                    const availableStock =
                      product?.availableStock ?? 0;


                    return (

                      <tr
                      key={item.id}
                      onKeyDown={(event) => {
                        if (event.key === 'Tab' && !event.shiftKey &&
                            event.target.closest('td') === event.currentTarget.lastElementChild) {
                          event.preventDefault();
                          addItemRow();
                          window.setTimeout(() => {
                            document.querySelector('.sales-entry__items-table tbody tr:last-child input[type="search"]')?.focus();
                          }, 0);
                        }
                      }}
                    >

                        {/* شماره ردیف */}
                        <td data-label="ردیف">

                          {formatNumber(
                            index + 1,
                            SALES_NUMBER_OPTIONS
                          )}

                        </td>


                        {/* انتخاب کالا */}
                        <td data-label="کالا">

                          <ProductPicker
                            value={item.productSearch}
                            products={activeProducts}
                            disabled={savedDraft}
                            ariaLabel="جست‌وجوی کالای فروش"
                            onQueryChange={(value) => handleProductSearch(item.id, value)}
                            onSelect={(selectedProduct) => handleProductSelect(item.id, selectedProduct)}
                            isOptionDisabled={(product) => !product.canSell}
                            renderMeta={(product) => product.canSell
                              ? <>موجودی: {formatNumber(product.availableStock, {...SALES_NUMBER_OPTIONS, maximumFractionDigits: product.baseQuantityDecimalPlaces})} {product.baseUnit.symbol}</>
                              : 'موجودی ندارد'}
                          />


                          {product && (

                            <small className="sales-entry__product-hint">

                              کد کالا:
                              {' '}
                              {product.code || '—'}

                            </small>

                          )}

                        </td>


                        {/* انتخاب واحد اختصاصی کالا */}
                        <td data-label="واحد">

                          <select
                            value={item.productUnitId}
                            disabled={!product}
                            onChange={(event) =>
                              handleUnitChange(
                                item.id,
                                item,
                                event.target.value
                              )
                            }
                          >

                            {!product && (
                              <option value="">
                                ابتدا کالا را انتخاب کن
                              </option>
                            )}


                            {product?.productUnits.map((unit) => (

                              <option
                                key={unit.productUnitId}
                                value={unit.productUnitId}
                              >

                                {unit.name}

                                {unit.symbol
                                  ? ` (${unit.symbol})`
                                  : ''}

                                {unit.isBaseUnit
                                  ? ' - واحد پایه'
                                  : ''}

                              </option>

                            ))}

                          </select>


                          {selectedUnit && !selectedUnit.isBaseUnit && (

                            <small className="sales-entry__unit-hint">

                              هر ۱ {selectedUnit.name}
                              {' = '}
                              {formatNumber(
                                selectedUnit.conversionNum /
                                selectedUnit.conversionDen,
                                {
                                  ...SALES_NUMBER_OPTIONS,
                                  maximumFractionDigits: 6,
                                }
                              )}
                              {' '}
                              {product.baseUnit.symbol || product.baseUnit.name}

                            </small>

                          )}

                        </td>


                        {/* مقدار فروش */}
                        <td data-label="مقدار">

                          <input
                            className="sales-entry__number-input"
                            type="number"
                            min="0"
                            step={
                              selectedUnit
                                ? 1 / (10 ** selectedUnit.inputDecimalPlaces)
                                : 'any'
                            }
                            value={item.quantity}
                            disabled={!selectedUnit}
                            onChange={(event) =>
                              updateItem(
                                item.id,
                                {
                                  quantity: event.target.value,
                                }
                              )
                            }
                            placeholder="مقدار"
                          />


                          {baseQuantity !== null && (

                            <small className="sales-entry__unit-hint">

                              معادل پایه:
                              {' '}
                              {formatNumber(
                                baseQuantity,
                                {
                                  ...SALES_NUMBER_OPTIONS,
                                  maximumFractionDigits:
                                    product.baseQuantityDecimalPlaces,
                                }
                              )}
                              {' '}
                              {product.baseUnit.symbol || product.baseUnit.name}

                            </small>

                          )}


                          {stockIssue && (

                            <small className="sales-entry__stock-error">

                              مقدار مجموع این کالا از موجودی بیشتر است.

                            </small>

                          )}


                          {product && (

                            <small className="sales-entry__stock-hint">

                              موجودی:
                              {' '}
                              {formatNumber(
                                availableStock,
                                {
                                  ...SALES_NUMBER_OPTIONS,
                                  maximumFractionDigits:
                                    product.baseQuantityDecimalPlaces,
                                }
                              )}
                              {' '}
                              {product.baseUnit.symbol}

                            </small>

                          )}

                        </td>


                        {/* قیمت فروش هر واحد */}
                        <td data-label="قیمت واحد">

                          <input
                            className="sales-entry__number-input"
                            type="number"
                            min="0"
                            step="0.000001"
                            value={item.unitPrice}
                            disabled={!selectedUnit}
                            onChange={(event) =>
                              updateItem(
                                item.id,
                                {
                                  unitPrice: event.target.value,
                                  unitPriceManuallyEdited: true,
                                }
                              )
                            }
                            placeholder="قیمت واحد"
                          />


                          {selectedUnit && (

                            <small className="sales-entry__unit-hint">
                              قیمت هر {selectedUnit.name}
                            </small>

                          )}

                        </td>


                        {/* ارز قیمت */}
                        <td data-label="ارز">

                          <select
                            value={item.currencyCode}
                            disabled={!selectedUnit}
                            onChange={(event) =>
                              handleCurrencyChange(
                                item.id,
                                item,
                                event.target.value
                              )
                            }
                          >

                            {currencies.map((currency) => (

                              <option
                                key={currency.code}
                                value={currency.code}
                              >
                                {currency.code}
                                {' - '}
                                {currency.name}
                              </option>

                            ))}

                          </select>

                        </td>


                        {/* مبلغ ردیف */}
                        <td data-label="مبلغ ردیف">

                          <strong className="sales-entry__line-amount">

                            {lineAmount !== null
                              ? formatSalesCurrency(
                                lineAmount,
                                currencies.find(
                                  (currency) =>
                                    currency.code === item.currencyCode
                                )
                              )
                              : '—'}

                          </strong>

                        </td>


                        {/* حذف ردیف */}
                        <td data-label="عملیات">

                          <Button
                            type="button"
                            variant="danger"
                            size="small"
                            iconOnly
                            className="sales-entry__remove-button"
                            onClick={() =>
                              removeItemRow(item.id)
                            }
                            title="حذف ردیف"
                            aria-label={`حذف ردیف ${index + 1}`}
                          >
                            ×
                          </Button>

                        </td>

                      </tr>

                    );

                  })}

                </tbody>

              </table>

            </div>

          )}


          {items.length > 0 && (

            <div className="sales-entry__add-footer">

              <p>
                برای افزودن کالای دیگر می‌توانی از دکمه زیر استفاده کنی.
              </p>

              <Button
                type="button"
                variant="secondary"
                onClick={addItemRow}
                disabled={items.length >= MAX_SALES_ITEMS}
              >
                افزودن ردیف دیگر
              </Button>

            </div>

          )}


          {/* هشدار موجودی ناکافی */}
          {stockIssues.size > 0 && (

            <Alert
              variant="warning"
              title="موجودی برای ثبت این فاکتور کافی نیست."
            >

              {Array.from(stockIssues.values()).map((issue) => (

                <p key={issue.productName}>

                  {issue.productName}:
                  {' '}
                  مقدار درخواستی
                  {' '}
                  {formatNumber(
                    issue.requiredQuantity,
                    SALES_NUMBER_OPTIONS
                  )}
                  {' '}
                  {issue.baseUnit.symbol}
                  {'، '}
                  موجودی
                  {' '}
                  {formatNumber(
                    issue.availableStock,
                    SALES_NUMBER_OPTIONS
                  )}
                  {' '}
                  {issue.baseUnit.symbol}

                </p>

              ))}

            </Alert>

          )}

        </section>


        {/* خلاصه مبالغ */}
        <section className="sales-entry__section">

          <div className="sales-entry__section-header">

            <div>

              <h2>خلاصه فاکتور</h2>

              <p>
                مجموع مبالغ به تفکیک ارز
              </p>

            </div>

          </div>


          <div className="sales-entry__financial-inputs">
            <FormField className="sales-entry__field" label="نوع تخفیف">
              <select
                value={discountType}
                onChange={(event) => setDiscountType(event.target.value)}
              >
                <option value="percent">درصدی</option>
                <option value="amount">مبلغ ثابت به ارز مبنا ({formOptions?.baseCurrencyCode || ''})</option>
              </select>
            </FormField>
            {discountType === 'percent' ? (
              <FormField className="sales-entry__field" label="درصد تخفیف">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={discountPercent}
                  onChange={(event) => setDiscountPercent(event.target.value)}
                  aria-invalid={!discountIsValid}
                />
              </FormField>
            ) : (
              <FormField className="sales-entry__field" label={`مبلغ تخفیف (${formOptions?.baseCurrencyCode || ''})`}>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={discountAmount}
                  onChange={(event) => setDiscountAmount(event.target.value)}
                  aria-invalid={!discountIsValid || Boolean(financialSummaryBase?.isDiscountOverGross)}
                />
              </FormField>
            )}
            <FormField className="sales-entry__field" label="نوع فروش">
              <label className="sales-entry__credit-toggle">
                <input type="checkbox" checked={isCreditSale} onChange={(event) => setIsCreditSale(event.target.checked)} />
                فروش نسیه (دریافت بخشی از مبلغ)
              </label>
            </FormField>
            {isCreditSale ? (
              <FormField className="sales-entry__field" label={`مبلغ دریافت‌شده (${formOptions?.moneyLocations?.find((location) => location.id === paymentMoneyLocationId)?.currencyCode || formOptions?.baseCurrencyCode || ''})`}>
                <input type="number" min="0" step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} disabled={!formOptions?.canReceivePayments || !(formOptions?.moneyLocations || []).length} aria-invalid={!paymentIsValid} />
              </FormField>
            ) : (
              <div className="sales-entry__cash-default">
                <span>وضعیت پرداخت</span>
                <strong>نقدی — کل مبلغ فاکتور دریافت می‌شود</strong>
              </div>
            )}
            <FormField className="sales-entry__field" label="واریز به صندوق / بانک">
              <select
                value={paymentMoneyLocationId}
                onChange={(event) => setPaymentMoneyLocationId(event.target.value)}
                disabled={!formOptions?.canReceivePayments || !(formOptions?.moneyLocations || []).length}
              >
                <option value="">انتخاب صندوق یا بانک</option>
                {(formOptions?.moneyLocations || []).map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name} ({location.currencyCode})
                  </option>
                ))}
              </select>
            </FormField>
          </div>
          {((!isCreditSale && Number(financialSummaryBase?.payableBase || 0) > 0) || (isCreditSale && Number(paymentAmount) > 0)) && !paymentMoneyLocationId && (
            <Alert variant="warning">برای ثبت دریافت وجه، صندوق یا بانک را انتخاب کن.</Alert>
          )}
          {financialSummaryBase && (
            <div className="sales-entry__summary sales-entry__summary--base">
              <div className="sales-entry__summary-item">
                <span>جمع ناخالص به ارز مبنا</span>
                <strong>{formatSalesCurrency(financialSummaryBase.grossBase, currencies.find((currency) => currency.code === formOptions.baseCurrencyCode))}</strong>
              </div>
              <div className="sales-entry__summary-item">
                <span>تخفیف به ارز مبنا</span>
                <strong>{formatSalesCurrency(financialSummaryBase.discountBase, currencies.find((currency) => currency.code === formOptions.baseCurrencyCode))}</strong>
              </div>
              <div className="sales-entry__summary-item">
                <span>مبلغ قابل پرداخت به ارز مبنا</span>
                <strong>{formatSalesCurrency(financialSummaryBase.payableBase, currencies.find((currency) => currency.code === formOptions.baseCurrencyCode))}</strong>
              </div>
              <div className="sales-entry__summary-item">
                <span>پرداخت‌شده به ارز مبنا</span>
                <strong>{formatSalesCurrency(financialSummaryBase.paidBase, currencies.find((currency) => currency.code === formOptions.baseCurrencyCode))}</strong>
              </div>
              <div className="sales-entry__summary-item">
                <span>مانده بدهی به ارز مبنا</span>
                <strong>{formatSalesCurrency(Math.max(0, financialSummaryBase.balanceBase), currencies.find((currency) => currency.code === formOptions.baseCurrencyCode))}</strong>
              </div>
            </div>
          )}
          {financialSummaryBase?.isDiscountOverGross && (
            <Alert variant="danger">مبلغ تخفیف نمی‌تواند از مبلغ ناخالص فاکتور بیشتر باشد.</Alert>
          )}
          {financialSummaryBase?.isOverpaid && (
            <Alert variant="danger">مبلغ پرداخت‌شده از مبلغ قابل پرداخت بیشتر است.</Alert>
          )}
          {isPartyRequired && !customerPartyId && (
            <Alert variant="warning">به دلیل وجود مانده بدهی، انتخاب مشتری یا طرف‌حساب الزامی است.</Alert>
          )}
          {!formOptions?.canReceivePayments && (
            <p className="sales-entry__summary-note">برای ثبت دریافت وجه، مجوز ثبت تراکنش مالی لازم است.</p>
          )}

          <div className="sales-entry__summary">

            <div className="sales-entry__summary-item">
              <span>تعداد ردیف کالا</span>
              <strong>{formatNumber(items.length, SALES_NUMBER_OPTIONS)}</strong>
            </div>

            {quantityTotalsByUnit.map((total) => (
              <div className="sales-entry__summary-item" key={`${total.name}|${total.symbol}`}>
                <span>مجموع مقدار ({total.name})</span>
                <strong>
                  {formatNumber(total.quantity, SALES_NUMBER_OPTIONS)} {total.symbol}
                </strong>
              </div>
            ))}


            {discountedTotalsByCurrency.length > 0 ? (

              discountedTotalsByCurrency.map((total) => (

                <div
                  className="sales-entry__summary-item"
                  key={total.currency.code}
                >

                  <span>مبلغ قبل از تخفیف به {total.currency.name}</span>
                  <strong>{formatSalesCurrency(total.total, total.currency)}</strong>
                  <span>تخفیف</span>
                  <strong>{formatSalesCurrency(total.discount, total.currency)}</strong>
                  <span>مبلغ قابل پرداخت</span>
                  <strong>{formatSalesCurrency(total.payable, total.currency)}</strong>

                </div>

              ))

            ) : (

              <div className="sales-entry__summary-item">

                <span>مبلغ کل فاکتور</span>

                <strong>—</strong>

              </div>

            )}

          </div>


          {!allItemsComplete && items.length > 0 && (

            <p className="sales-entry__summary-note">

              برای ذخیره پیش‌نویس، کالا، واحد، مقدار، قیمت و ارز
              تمام ردیف‌ها باید تکمیل باشند.

            </p>

          )}

        </section>


        {/* توضیحات تکمیلی فاکتور */}
        <section className="sales-entry__section">

          <div className="sales-entry__section-header">

            <div>

              <h2>توضیحات</h2>

              <p>
                یادداشت‌های تکمیلی فاکتور فروش
              </p>

            </div>

          </div>


          <FormField
            className="sales-entry__field"
            label="یادداشت"
          >
            <textarea
              rows={3}
              maxLength={2000}
              value={notes}
              onChange={(event) =>
                setNotes(event.target.value)
              }
              placeholder="توضیحات اختیاری درباره این فروش..."
            />
          </FormField>

        </section>

      </fieldset>


      {/* عملیات ذخیره و ثبت نهایی */}
      <section className="sales-entry__section">

        <div className="sales-entry__actions">

          {!savedDraft ? (

            <Button
              type="button"
              variant="secondary"
              loading={isSaving}
              disabled={!canSaveDraft}
              onClick={handleSaveDraft}
            >
              {isSaving
                ? 'در حال ذخیره...'
                : editingDraftId ? 'به‌روزرسانی پیش‌نویس' : 'ذخیره پیش‌نویس'}
            </Button>

          ) : (

            <>

              <Button
                type="button"
                variant="secondary"
                disabled={isSaving || isPosting || isSharing}
                onClick={handlePrintDocument}
              >
                چاپ فاکتور
              </Button>

              <Button
                type="button"
                variant="secondary"
                disabled={isSaving || isPosting || isSharing}
                loading={isSharing}
                onClick={handleShareDocument}
              >
                ارسال / اشتراک‌گذاری
              </Button>

              {savedDraft.status === 'posted' ? (
                <Alert variant="success">فاکتور با موفقیت ثبت نهایی شده است.</Alert>
              ) : canPostSales ? (

                <Button
                  type="button"
                  variant="primary"
                  loading={isPosting}
                  disabled={!canPostDocument}
                  onClick={handlePostDocument}
                >
                  {isPosting
                    ? 'در حال ثبت نهایی...'
                    : 'ثبت نهایی فاکتور'}
                </Button>

              ) : (

                <Alert
                  variant="warning"
                  className="sales-entry__permission-warning"
                >
                  این کاربر مجوز ثبت نهایی فاکتور فروش را ندارد.
                  پیش‌نویس ذخیره شده است.
                </Alert>

              )}


              <Button
                type="button"
                variant="secondary"
                disabled={isSaving || isPosting}
                onClick={handleStartNewSale}
              >
                ایجاد فروش جدید
              </Button>

            </>

          )}

        </div>

      </section>


      {isPrintPreviewOpen && savedDraft && (
        <div className="sales-print-preview__backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setIsPrintPreviewOpen(false);
        }}>
          <section className="sales-print-preview" role="dialog" aria-modal="true" aria-labelledby="sales-print-preview-title">
            <div className="sales-print-preview__toolbar">
              <strong id="sales-print-preview-title">پیش‌نمایش فاکتور چاپی</strong>
              <div>
                <Button type="button" variant="secondary" onClick={() => setIsPrintPreviewOpen(false)}>بازگشت</Button>
                <Button type="button" variant="primary" onClick={confirmPrintDocument}>چاپ فاکتور</Button>
              </div>
            </div>
            <article className="sales-receipt" dir="rtl">
              <header className="sales-receipt__header">
                <div className="sales-receipt__brand">فاکتور فروش</div>
                <h2>فاکتور فروش کالا</h2>
                <div className="sales-receipt__meta">
                  <span>شماره فاکتور: <b>{savedDraft.documentNumber}</b></span>
                  <span>تاریخ: <b>{toPersianDigits(toPersianDate(documentDate)?.format('YYYY/MM/DD') || documentDate)}</b></span>
                  <span>طرف‌حساب: <b>{formOptions?.customers?.find((party) => party.id === customerPartyId)?.name || 'مشتری عمومی'}</b></span>
                </div>
              </header>
              <div className="sales-receipt__section-title">نام کالا</div>
              <table className="sales-receipt__items">
                <thead><tr><th>ردیف</th><th>نام کالا</th><th>تعداد</th><th>واحد</th><th>قیمت کالا</th><th>مبلغ کل</th></tr></thead>
                <tbody>
                  {items.map((item, index) => {
                    const product = activeProducts.find((entry) => entry.id === item.productId);
                    const unit = product?.productUnits?.find((entry) => entry.productUnitId === item.productUnitId);
                    const lineAmount = calculateSalesLineAmount(item);
                    const currency = currencies.find((entry) => entry.code === item.currencyCode);
                    return <tr key={item.id}>
                      <td>{toPersianDigits(index + 1)}</td>
                      <td>{product?.name || item.productSearch || '—'}</td>
                      <td>{toPersianDigits(formatNumber(Number(item.quantity || 0), SALES_NUMBER_OPTIONS))}</td>
                      <td>{unit?.name || unit?.symbol || '—'}</td>
                      <td>{formatSalesCurrency(Number(item.unitPrice || 0), currency)}</td>
                      <td>{lineAmount === null ? '—' : formatSalesCurrency(lineAmount, currency)}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
              <section className="sales-receipt__totals">
                <div><span>جمع کل اقلام</span><b>{discountedTotalsByCurrency.map((total) => formatSalesCurrency(total.total, total.currency)).join(' / ') || '—'}</b></div>
                <div><span>تخفیف</span><b>{discountedTotalsByCurrency.map((total) => formatSalesCurrency(total.discount, total.currency)).join(' / ') || '—'}</b></div>
                <div className="sales-receipt__payable"><span>مبلغ قابل پرداخت</span><b>{discountedTotalsByCurrency.map((total) => formatSalesCurrency(total.payable, total.currency)).join(' / ') || '—'}</b></div>
                <div><span>مبلغ دریافت‌شده</span><b>{formatSalesCurrency(financialSummaryBase?.paidBase || 0, currencies.find((entry) => entry.code === formOptions?.baseCurrencyCode))}</b></div>
                <div><span>مانده بدهی</span><b>{formatSalesCurrency(Math.max(0, financialSummaryBase?.balanceBase || 0), currencies.find((entry) => entry.code === formOptions?.baseCurrencyCode))}</b></div>
              </section>
              {notes ? <section className="sales-receipt__notes"><b>توضیحات:</b> {notes}</section> : null}
              <footer className="sales-receipt__footer">
                <strong>{financialSummaryBase?.balanceBase > 0 ? 'با سپاس از خرید شما' : 'از خرید شما سپاسگزاریم'}</strong>
                <span>این فاکتور توسط سیستم حسابداری صادر شده است.</span>
              </footer>
            </article>
          </section>
        </div>
      )}

      {isCustomerCreateOpen && (
        <PartyCreateModal
          onClose={() => setIsCustomerCreateOpen(false)}
          onCreated={handleCustomerCreated}
          initialRoles={['customer']}
          fixedRoles={['customer']}
        />
      )}

      {/* پیام شناور پایین سمت چپ صفحه */}
      <SalesEntryToast toast={toast} />

    </div>

  );

}


export default SalesEntry;