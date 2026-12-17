import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';


import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import FormField from '../../components/ui/FormField';
import KeyboardSelect from '../../components/ui/KeyboardSelect';
import ProductPicker from '../../components/ui/ProductPicker';
import InventoryExcelImportModal from './InventoryExcelImportModal';
import PartyCreateModal from '../Parties/PartyCreateModal';

import './inventory-entry.css';

// کتابخانه انتخاب تاریخ
import DatePickerModule from 'react-multi-date-picker';

// تقویم شمسی و میلادی
import persianCalendar from 'react-date-object/calendars/persian';

// زبان افغانستان برای نمایش تقویم شمسی
import persianAfghanistan from '../../locales/persianAfghanistan';

import { formatNumber } from '../../utils/numberFormat';

import {
  toPersianDigits,
} from '../../utils/persianText';

import {
  getTodayGregorianDate as getLocalDate,
  toPersianDate as getPersianDateValue,
  toGregorianDate as convertToGregorianDate,
  formatPersianDate,
} from '../../utils/dateUtils';

// استخراج کامپوننت واقعی از خروجی کتابخانه تقویم
// پشتیبانی از حالت خروجی مستقیم و حالت خروجی دارای default
const DatePicker =
  DatePickerModule?.default?.default ??
  DatePickerModule?.default ??
  DatePickerModule;

// تنظیم مشترک قالب اعداد صفحه ورود کالا
const INVENTORY_NUMBER_OPTIONS = {
  locale: 'fa-AF',
  maximumFractionDigits: 2,
};

// دکمه‌های عملیاتی داخل پنجره تقویم
function InventoryDatePickerActions({
  DatePicker,
  onSelectToday,
  onConfirm,
}) {
  return (
    <div className="entry-date-picker-actions">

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
          // ابتدا تاریخ تأیید می‌شود و سپس تقویم بسته می‌شود.
          onConfirm();
          DatePicker?.closeCalendar?.();
        }}
      >
        تأیید
      </Button>

    </div>
  );
}

// قالب‌بندی مبلغ همراه با نماد ارز
function formatCurrency(value, currency) {

  if (value === null || value === undefined) {
    return '—';
  }

  const digits = currency?.minorUnitDigits ?? 2;

  const formattedValue = formatNumber(
    value,
    {
      ...INVENTORY_NUMBER_OPTIONS,
      maximumFractionDigits: digits,
    }
  );

  return `${formattedValue} ${currency?.symbol || currency?.code || ''}`;

}

// استخراج پیام واقعی از خطاهای Electron
function getInventoryErrorMessage(error) {

  let message = String(
    error?.message || ''
  ).trim();


  // حذف پیشوند فنی خطاهای IPC در Electron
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


  // جلوگیری از نمایش خطاهای فنی پایگاه داده به کاربر
  const isTechnicalError = /SQLITE_|constraint failed|database is locked|no such (table|column)|cannot read properties|is not a function|failed to fetch|foreign key/i.test(
    message
  );


  if (isTechnicalError) {

    return 'ذخیره سند انجام نشد. اطلاعات واردشده را بررسی کن و دوباره تلاش کن.';

  }


  return toPersianDigits(
    message || 'ذخیره پیش‌نویس ناموفق بود.'
  );

}

// اعلان شناور موفقیت یا خطا
function EntryToast({ toast }) {
  if (!toast) {
    return null;
  }

  const isSuccess = toast.type === 'success';

  return (
    <Alert
      variant={isSuccess ? 'success' : 'danger'}
      className="entry-toast"
      role={isSuccess ? 'status' : 'alert'}
    >
      {toast.message}
    </Alert>
  );
}

// گزینه‌های مجاز برای نوع ورود کالا
const INVENTORY_ENTRY_TYPE_OPTIONS = [
  {
    value: 'purchase',
    label: 'خرید',
  },
  {
    value: 'sales-return',
    label: 'برگشت از فروش',
  },
  {
    value: 'opening',
    label: 'موجودی اولیه',
  },
  {
    value: 'other',
    label: 'سایر',
  },
];

function InventoryEntry() {

  // نوع سند ورود کالا
  const [entryType, setEntryType] = useState('purchase');

  const [isExcelImportOpen, setIsExcelImportOpen] = useState(false);

  // اطلاعات عمومی سند
  const [documentDate, setDocumentDate] = useState(getLocalDate);

  // تاریخ امروز بر اساس ساعت رسمی افغانستان
  const [todayDate, setTodayDate] = useState(getLocalDate);

  // تاریخ موقت؛ تا زمان تأیید نباید تاریخ اصلی سند تغییر کند.
  const [draftDocumentDate, setDraftDocumentDate] = useState(getLocalDate);

  // وضعیت باز یا بسته بودن تقویم
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);

  // جلوگیری از بسته‌شدن تقویم هنگام انتخاب یک روز
  const keepCalendarOpenRef = useRef(false);

  // مشخص‌کردن دلیل بسته‌شدن تقویم
  const datePickerCloseReasonRef = useRef(null);

  const [sourcePartyName, setSourcePartyName] = useState('');
  const [sourcePartyId, setSourcePartyId] = useState('');
  const [hasOutstandingBalance, setHasOutstandingBalance] = useState(false);
  const [paymentAllocations, setPaymentAllocations] = useState([
    { id: 1, sourceId: '', sourceType: '', currencyCode: '', amount: '' },
  ]);
  const [isSupplierCreateOpen, setIsSupplierCreateOpen] = useState(false);
  const [paymentSummary, setPaymentSummary] = useState(null);

  const [sourceInvoiceNumber, setSourceInvoiceNumber] = useState('');
  const [sourceSaleDocumentId, setSourceSaleDocumentId] = useState('');
  const [salesReturnInvoiceSearch, setSalesReturnInvoiceSearch] = useState('');
  const [isSalesReturnInvoicePickerOpen, setIsSalesReturnInvoicePickerOpen] = useState(false);
  const [returnSettlementMethod, setReturnSettlementMethod] = useState('customer_credit');
  const [returnRefundAmount, setReturnRefundAmount] = useState('');
  const [returnMoneyLocationId, setReturnMoneyLocationId] = useState('');

  const [reason, setReason] = useState('');

  const [notes, setNotes] = useState('');


  // اطلاعات واقعی محصولات، واحدها و ارزها
  const [formOptions, setFormOptions] = useState(null);

  // بارگذاری اولیه اطلاعات فرم
  const [isLoadingOptions, setIsLoadingOptions] = useState(true);

  // بررسی مجوز نوع سند بدون نمایش مجدد صفحه بارگذاری
  const [isCheckingEntryType, setIsCheckingEntryType] = useState(false);

  // مشخص می‌کند اطلاعات اولیه فرم قبلاً دریافت شده‌اند یا خیر
  const hasLoadedFormOptionsRef = useRef(false);

  const [loadError, setLoadError] = useState('');

  const [reloadToken, setReloadToken] = useState(0);


  // ردیف‌های اقلام ورودی و هزینه‌های جانبی خرید
  const [items, setItems] = useState([]);
  const [additionalCosts, setAdditionalCosts] = useState([]);

  // شناسه مستقل برای ردیف‌های کالا و هزینه جانبی
  const nextItemId = useRef(1);
  const nextAdditionalCostId = useRef(1);
  const nextPaymentAllocationId = useRef(2);


  // وضعیت ذخیره سند
  const [isSaving, setIsSaving] = useState(false);

  // نگهداری اطلاعات پیش‌نویس ذخیره‌شده برای ثبت نهایی
  const [savedDraft, setSavedDraft] = useState(null);

  // وضعیت اجرای ثبت نهایی سند
  const [isPosting, setIsPosting] = useState(false);

  // وضعیت اعلان شناور
  const [toast, setToast] = useState(null);

  // تبدیل تاریخ موقت میلادی به تاریخ شمسی برای تقویم
  const persianDraftDate = useMemo(
    () => getPersianDateValue(draftDocumentDate),
    [draftDocumentDate]
  );

  // حداکثر تاریخ قابل انتخاب در تقویم شمسی
  const persianMaxDate = useMemo(
    () => getPersianDateValue(todayDate),
    [todayDate]
  );


  // تاریخ قابل نمایش در فیلد اصلی
  const formattedDocumentDate = useMemo(() => {

    const persianDate = getPersianDateValue(documentDate);

    return persianDate
      ? persianDate.format('DD MMMM YYYY')
      : '';

  }, [documentDate]);

  // دریافت اطلاعات اولیه فرم و بررسی مجوز نوع سند
  useEffect(() => {

    let isCurrent = true;


    async function loadFormOptions() {

      try {

        // اگر کامپوننت دیگر فعال نیست، درخواست اجرا نشود.
        if (!isCurrent) {
          return;
        }

        const getEntryFormOptions =
          window.hesabyar?.inventory?.getEntryFormOptions;


        if (typeof getEntryFormOptions !== 'function') {
          throw new Error(
            'ارتباط با سرویس موجودی انبار برقرار نیست.'
          );
        }


        // دریافت پاسخ متناسب با نوع سند برای بررسی مجوز
        const result = await getEntryFormOptions(entryType);


        // بررسی اعتبار پاسخ سرویس
        if (
          !result ||
          !Array.isArray(result.products) ||
          !Array.isArray(result.currencies) ||
          !result.baseCurrencyCode
        ) {
          throw new Error(
            'اطلاعات دریافتی فرم ورود کالا معتبر نیست.'
          );
        }


        // اطلاعات فرم باید متناسب با نوع سند انتخاب‌شده تازه‌سازی شوند.
        if (isCurrent) {

          setFormOptions(result);

          hasLoadedFormOptionsRef.current = true;

        }

      } catch (error) {

        if (isCurrent) {

          setLoadError(
            error.message ||
            'دریافت اطلاعات فرم ورود کالا ناموفق بود.'
          );

        }

      } finally {

        if (isCurrent) {

          setIsLoadingOptions(false);

          setIsCheckingEntryType(false);

        }

      }

    }


    // اجرای درخواست در صف غیرهم‌زمان؛
    // تا داخل بدنه مستقیم useEffect تغییری در state انجام نشود.
    void Promise.resolve().then(loadFormOptions);


    // جلوگیری از تغییر وضعیت توسط درخواست‌های قدیمی
    return () => {
      isCurrent = false;
    };

  }, [entryType, reloadToken]);


  // ناپدید شدن خودکار اعلان پس از سه ثانیه
  useEffect(() => {

    if (!toast) {
      return undefined;
    }

    const timeoutId = setTimeout(() => {
      setToast(null);
    }, 3000);

    // پاک کردن زمان‌بندی قبلی هنگام تغییر اعلان
    return () => {
      clearTimeout(timeoutId);
    };

  }, [toast]);


  // فهرست محصولات فعال دریافتی از SQLite
  const activeProducts = useMemo(
    () => formOptions?.products || [],
    [formOptions]
  );


  // فهرست ارزها، تأمین‌کنندگان و محل‌های پرداخت فعال
  const currencies = useMemo(
    () => formOptions?.currencies || [],
    [formOptions]
  );
  const suppliers = useMemo(
    () => formOptions?.suppliers || [],
    [formOptions]
  );
  const paymentSources = useMemo(
    () => formOptions?.paymentSources || formOptions?.paymentAccounts || [],
    [formOptions]
  );

  const salesReturnInvoices = useMemo(
    () => formOptions?.salesReturnInvoices || [],
    [formOptions]
  );

  const filteredSalesReturnInvoices = useMemo(() => {
    const query = salesReturnInvoiceSearch.trim().toLocaleLowerCase();
    if (!query) return salesReturnInvoices;
    return salesReturnInvoices.filter((sale) =>
      [sale.documentNumber, sale.partyName, sale.documentDate]
        .some((value) => String(value || '').toLocaleLowerCase().includes(query))
    );
  }, [salesReturnInvoices, salesReturnInvoiceSearch]);

  const selectedSalesReturnInvoice = salesReturnInvoices.find(
    (sale) => sale.id === sourceSaleDocumentId
  );

  function handleSourceSaleChange(saleId) {
    const sale = salesReturnInvoices.find((item) => item.id === saleId);
    setSourceSaleDocumentId(saleId);
    setSourcePartyId(sale?.partyId || '');
    setSourcePartyName(sale?.partyName || '');
    setSourceInvoiceNumber(sale?.documentNumber || '');
    setReturnSettlementMethod(Number(sale?.paymentBaseAmountScaled || 0) >= Number(sale?.netTotalBaseScaled || 0) && Number(sale?.netTotalBaseScaled || 0) > 0 ? 'refund' : 'customer_credit');
    const refundSource = paymentSources.find((source) => source.id === sale?.moneyLocationId)
      || paymentSources.find((source) => source.locationType === 'cash');
    setReturnMoneyLocationId(refundSource?.id || '');
    setReturnRefundAmount('');
    if (!sale) {
      setItems([]);
      return;
    }
    setItems(sale.items.map((item) => ({
      id: nextItemId.current++,
      sourceSaleItemId: item.saleItemId,
      productId: item.productId,
      productSearch: item.productName,
      productUnitId: item.returnProductUnitId,
      quantity: String(item.remainingQuantity),
      unitPrice: String(item.returnUnitPrice),
      currencyCode: item.currencyCode,
      selectedForReturn: false,
    })));
    setSalesReturnInvoiceSearch(sale.documentNumber || '');
  }



  function updatePaymentAllocation(allocationId, changes) {
    setPaymentAllocations((previous) => previous.map((allocation) => (
      allocation.id === allocationId ? { ...allocation, ...changes } : allocation
    )));
  }

  function handlePaymentSourceChange(allocationId, sourceId) {
    const source = paymentSources.find((item) => item.id === sourceId);
    updatePaymentAllocation(allocationId, {
      sourceId,
      sourceType: source?.sourceType || '',
      currencyCode: source?.sourceType === 'money_location'
        ? source.currencyCode
        : (formOptions?.baseCurrencyCode || currencies[0]?.code || ''),
      amount: '',
    });
  }

  function addPaymentAllocation() {
    if (paymentAllocations.length >= 20) return;
    const id = nextPaymentAllocationId.current++;
    setPaymentAllocations((previous) => [
      ...previous,
      { id, sourceId: '', sourceType: '', currencyCode: formOptions?.baseCurrencyCode || '', amount: '' },
    ]);
  }

  function removePaymentAllocation(allocationId) {
    setPaymentAllocations((previous) => previous.length <= 1
      ? previous
      : previous.filter((allocation) => allocation.id !== allocationId));
  }

  function handleSupplierCreated(party) {
    if (!party?.id || !party?.name) {
      showToast('error', 'اطلاعات تأمین‌کننده ایجادشده معتبر نیست.');
      return;
    }

    setFormOptions((previous) => previous ? ({
      ...previous,
      suppliers: [...(previous.suppliers || []).filter((item) => item.id !== party.id), {
        id: party.id,
        name: party.name,
      }].sort((a, b) => a.name.localeCompare(b.name, 'fa')),
    }) : previous);
    setSourcePartyId(party.id);
    setSourcePartyName(party.name);
    setIsSupplierCreateOpen(false);
    showToast('success', `تأمین‌کننده «${party.name}» به سند خرید افزوده شد.`);
  }


  // نمایش اعلان
  function showToast(type, message) {

    setToast((previous) => ({
      type,
      message,
      id: (previous?.id || 0) + 1,
    }));

  }

  // بررسی شرایط فرم و بازکردن پنجره ورود از Excel
  function handleOpenExcelImport() {

    // در زمان ذخیره یا ثبت نهایی، ورود Excel مجاز نیست.
    if (
      savedDraft ||
      isSaving ||
      isPosting ||
      isCheckingEntryType ||
      isLoadingOptions ||
      loadError
    ) {
      return;
    }


    // اطلاعات دستی ناقص نباید با ورود Excel مخلوط شوند.
    if (items.length > 0 && !allItemsComplete) {
      showToast(
        'error',
        'ابتدا اطلاعات تمام ردیف‌های دستی را تکمیل کن؛ سپس فایل Excel را وارد کن.'
      );

      return;
    }


    // علت سند متفرقه باید پیش از ذخیره مشخص شده باشد.
    if (
      entryType === 'other' &&
      !reason.trim()
    ) {
      showToast(
        'error',
        'برای سند ورود متفرقه ابتدا علت ورود کالا را مشخص کن.'
      );

      return;
    }


    // رعایت محدودیت ۲۰۰ ردیف سند
    if (items.length >= 200) {
      showToast(
        'error',
        'این سند به حداکثر ۲۰۰ ردیف کالا رسیده است.'
      );

      return;
    }


    setIsExcelImportOpen(true);

  }

  // هنگام بازشدن تقویم، تاریخ موقت از تاریخ اصلی سند آغاز می‌شود.
  function handleDatePickerOpen() {

    keepCalendarOpenRef.current = false;

    datePickerCloseReasonRef.current = null;

    setDraftDocumentDate(
      documentDate || getLocalDate()
    );

    setIsDatePickerOpen(true);

  }


  // مدیریت بسته‌شدن تقویم
  function handleDatePickerClose() {
    // جلوگیری از بسته‌شدن خودکار تقویم هنگام انتخاب روز
    if (keepCalendarOpenRef.current) {

      keepCalendarOpenRef.current = false;

      return false;

    }


    // دریافت دلیل بسته‌شدن تقویم
    const closeReason = datePickerCloseReasonRef.current;

    datePickerCloseReasonRef.current = null;


    // تغییر وضعیت تقویم به بسته
    setIsDatePickerOpen(false);


    // اگر کاربر دکمه تأیید را زده باشد،
    // تاریخ قبلاً در تابع تأیید اعمال شده است.
    if (closeReason === 'confirm') {
      return;
    }


    // اگر کاربر بیرون تقویم کلیک کند،
    // تاریخ انتخاب‌شده موقت اعمال می‌شود.
    const selectedDate =
      draftDocumentDate ||
      documentDate ||
      getLocalDate();

    setDocumentDate(selectedDate);

  }

  // انتخاب تاریخ امروز در داخل تقویم
  function handleSelectTodayInCalendar() {

    const today = getLocalDate();

    setTodayDate(today);

    setDraftDocumentDate(today);

  }

  // تأیید تاریخ موقت
  function handleConfirmDate() {

    if (!draftDocumentDate) {
      return;
    }

    keepCalendarOpenRef.current = false;

    datePickerCloseReasonRef.current = 'confirm';

    setDocumentDate(draftDocumentDate);

  }

  // افزودن ردیف جدید
  function addItemRow() {

    if (items.length >= 200) {
      showToast(
        'error',
        'در هر سند حداکثر ۲۰۰ ردیف کالا قابل ثبت است.'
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

      currencyCode: formOptions?.baseCurrencyCode || '',

    };


    setItems((previous) => [...previous, newItem]);

  }

  // افزودن و ویرایش ردیف‌های هزینه جانبی
  function addAdditionalCostRow() {
    if (additionalCosts.length >= 100) {
      showToast('error', 'حداکثر ۱۰۰ ردیف هزینه جانبی قابل ثبت است.');
      return;
    }
    setAdditionalCosts((previous) => [
      ...previous,
      {
        id: nextAdditionalCostId.current++,
        description: '',
        amount: '',
        currencyCode: formOptions?.baseCurrencyCode || '',
      },
    ]);
  }

  function updateAdditionalCost(rowId, changes) {
    setAdditionalCosts((previous) => previous.map((cost) =>
      cost.id === rowId ? { ...cost, ...changes } : cost
    ));
  }

  function removeAdditionalCost(rowId) {
    setAdditionalCosts((previous) => previous.filter((cost) => cost.id !== rowId));
  }


  // تغییر اطلاعات یک ردیف
  function updateItem(rowId, changes) {

    setItems((previous) =>
      previous.map((item) =>
        item.id === rowId
          ? { ...item, ...changes }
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


  // انتخاب کالا از فهرست واقعی محصولات
  function handleProductSelect(rowId, product) {

    // واحد مبنای محصول به‌صورت پیش‌فرض انتخاب می‌شود
    const baseUnit = product.productUnits.find(
      (unit) => unit.isBaseUnit
    );


    updateItem(rowId, {

      productId: product.id,

      productSearch: product.name,

      productUnitId: baseUnit?.productUnitId || '',

      quantity: '',

      unitPrice: '',

      currencyCode: formOptions.baseCurrencyCode,

    });

  }


  // تغییر واحد اختصاصی کالا
  function handleUnitChange(rowId, productUnitId) {

    updateItem(rowId, {

      productUnitId,

      quantity: '',

      unitPrice: '',

    });

  }


  // حذف یک ردیف
  function removeItemRow(rowId) {

    setItems((previous) =>
      previous.filter((item) => item.id !== rowId)
    );

  }


  // دریافت محصول یک ردیف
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


  // محاسبه مقدار معادل واحد پایه
  function getBaseQuantity(item, product, selectedUnit) {

    if (
      !product ||
      !selectedUnit ||
      item.quantity === '' ||
      !Number.isFinite(Number(item.quantity))
    ) {
      return null;
    }


    const quantity = Number(item.quantity);

    return (
      quantity *
      selectedUnit.conversionNum /
      selectedUnit.conversionDen
    );

  }


  // محاسبه مبلغ یک ردیف
  function getLineAmount(item) {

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


  // بررسی کامل بودن تمام ردیف‌های سند
  const itemsForValidation = entryType === 'sales-return'
    ? items.filter((item) => item.selectedForReturn)
    : items;

  const allItemsComplete = itemsForValidation.length > 0 &&

    itemsForValidation.every((item) => {

      const product = getItemProduct(item);

      const selectedUnit = getItemUnit(item, product);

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


  // محاسبه جمع مبالغ به تفکیک ارز
  // جمع ارزهای متفاوت نباید مستقیماً با یکدیگر ترکیب شود.
  const totalsByCurrency = useMemo(() => {

    if (!allItemsComplete) {
      return [];
    }


    const totals = {};

    for (const item of itemsForValidation) {

      const lineAmount = getLineAmount(item);

      totals[item.currencyCode] =
        (totals[item.currencyCode] || 0) + lineAmount;

    }


    return Object.entries(totals).map(
      ([currencyCode, total]) => ({

        currencyCode,

        total,

        currency: currencies.find(
          (currency) => currency.code === currencyCode
        ),

      })
    );

  }, [allItemsComplete, itemsForValidation, currencies]);

  // هزینه جانبی نیمه‌کاره نباید در پیش‌نویس ذخیره شود.
  const allAdditionalCostsComplete = additionalCosts.every((cost) => {
    const hasAnyValue = Boolean(cost.description.trim() || cost.amount.trim());
    if (!hasAnyValue) return true;
    const amount = Number(cost.amount);
    return Boolean(cost.description.trim())
      && cost.amount !== ''
      && Number.isFinite(amount)
      && amount > 0
      && currencies.some((currency) => currency.code === cost.currencyCode);
  });

  // محاسبه زنده مجموع پرداخت و بدهی خرید بر مبنای ارز پایه
  useEffect(() => {
    let isCurrent = true;

    async function loadPaymentSummary() {
      if (entryType !== 'purchase' || !allItemsComplete || !allAdditionalCostsComplete) {
        setPaymentSummary(null);
        return;
      }

      const getSummary = window.hesabyar?.inventory?.getEntryPaymentSummary;
      if (typeof getSummary !== 'function') {
        setPaymentSummary(null);
        return;
      }

      const summaryInput = {
        documentDate,
        sourcePartyId: sourcePartyId || null,
        hasOutstandingBalance,
        items: items.map(({ productId, productUnitId, quantity, unitPrice, currencyCode }) => ({
          productId,
          productUnitId,
          quantity,
          unitPrice,
          currencyCode,
        })),
        additionalCosts: additionalCosts.map(({ description, amount, currencyCode }) => ({
          description,
          amount,
          currencyCode,
        })),
        paymentAllocations: paymentAllocations.map((allocation, index) => {
          const source = paymentSources.find((item) => item.id === allocation.sourceId);
          const autoAmount = !hasOutstandingBalance
            && index === paymentAllocations.length - 1
            && source?.sourceType === 'money_location';
          return {
            sourceId: allocation.sourceId,
            sourceType: allocation.sourceType,
            currencyCode: source?.sourceType === 'money_location'
              ? source.currencyCode
              : allocation.currencyCode,
            amount: autoAmount ? undefined : allocation.amount,
            autoAmount,
          };
        }),
      };

      try {
        const result = await getSummary(summaryInput);
        if (isCurrent) setPaymentSummary(result || null);
      } catch {
        if (isCurrent) setPaymentSummary(null);
      }
    }

    void Promise.resolve().then(loadPaymentSummary);

    return () => {
      isCurrent = false;
    };
  }, [
    entryType,
    documentDate,
    sourcePartyId,
    hasOutstandingBalance,
    items,
    additionalCosts,
    paymentAllocations,
    paymentSources,
    allItemsComplete,
    allAdditionalCostsComplete,
  ]);

  const baseCurrency = currencies.find(
    (currency) => currency.code === formOptions?.baseCurrencyCode
  );

  // بررسی تکمیل اطلاعات لازم برای ذخیره پیش‌نویس
  const paymentAllocationsComplete = paymentAllocations.length > 0 && paymentAllocations.every((allocation, index) => {
    const source = paymentSources.find((item) => item.id === allocation.sourceId);
    if (!source || source.sourceType !== allocation.sourceType) return false;

    const currencyCode = source.sourceType === 'money_location'
      ? source.currencyCode
      : allocation.currencyCode;
    if (!currencyCode || !currencies.some((currency) => currency.code === currencyCode)) return false;
    if (source.sourceType === 'supplier_advance' && !sourcePartyId) return false;

    const isAutomaticRemainder = !hasOutstandingBalance
      && index === paymentAllocations.length - 1
      && source.sourceType === 'money_location';
    return isAutomaticRemainder || (
      allocation.amount.trim() !== ''
      && Number.isFinite(Number(allocation.amount))
      && Number(allocation.amount) >= 0
    );
  });

  const canSaveDraft = Boolean(

    formOptions &&

    !isLoadingOptions &&

    !isCheckingEntryType &&

    !loadError &&

    !isSaving &&

    !savedDraft &&

    !isPosting &&

    documentDate &&

    allItemsComplete &&
    allAdditionalCostsComplete &&
    (entryType !== 'purchase' || paymentAllocationsComplete) &&

    (
      entryType !== 'other' ||
      Boolean(reason.trim())
    )

  );

  // ثبت نهایی فقط برای پیش‌نویسی مجاز است
  // که با موفقیت در پایگاه داده ذخیره شده باشد.
  const canPostDocument = Boolean(

    savedDraft?.id &&

    !isLoadingOptions &&

    !isCheckingEntryType &&

    !loadError &&

    !isSaving &&

    !isPosting

  );
  // آماده‌سازی اطلاعات سند برای ارسال به سرویس موجودی
  function buildInventoryEntryInput() {

    return {

      documentType: entryType,

      documentDate,

      sourcePartyName,
      sourcePartyId: (entryType === 'purchase' || entryType === 'sales-return') ? sourcePartyId || null : null,
      hasOutstandingBalance: entryType === 'purchase' && hasOutstandingBalance,
      paymentAllocations: entryType === 'purchase'
        ? paymentAllocations.map((allocation, index) => {
            const source = paymentSources.find((item) => item.id === allocation.sourceId);
            const autoAmount = !hasOutstandingBalance
              && index === paymentAllocations.length - 1
              && source?.sourceType === 'money_location';
            return {
              sourceId: allocation.sourceId,
              sourceType: allocation.sourceType,
              currencyCode: source?.sourceType === 'money_location'
                ? source.currencyCode
                : allocation.currencyCode,
              amount: autoAmount ? undefined : allocation.amount,
              autoAmount,
            };
          })
        : undefined,
      additionalCosts: entryType === 'purchase'
        ? additionalCosts.map(({ description, amount, currencyCode }) => ({
            description,
            amount,
            currencyCode,
          }))
        : [],

      sourceInvoiceNumber,
      sourceSaleDocumentId: entryType === 'sales-return' ? sourceSaleDocumentId : null,
      returnSettlementMethod: entryType === 'sales-return' ? returnSettlementMethod : undefined,
      returnRefundAmount: entryType === 'sales-return' ? returnRefundAmount : undefined,
      returnMoneyLocationId: entryType === 'sales-return' ? returnMoneyLocationId : undefined,

      reason,

      notes,

      items: (entryType === 'sales-return' ? items.filter((item) => item.selectedForReturn) : items).map((item) => ({

        productId: item.productId,
        sourceSaleItemId: item.sourceSaleItemId || null,

        productUnitId: item.productUnitId,

        quantity: item.quantity,

        unitPrice: item.unitPrice,

        currencyCode: item.currencyCode,

      })),

    };

  }


  // ثبت پیش‌نویس در SQLite
  async function handleSaveDraft() {

    if (!canSaveDraft) {
      return;
    }


    setIsSaving(true);


    try {

      const createEntryDraft =
        window.hesabyar?.inventory?.createEntryDraft;


      if (typeof createEntryDraft !== 'function') {
        throw new Error(
          'سرویس ثبت پیش‌نویس در دسترس نیست.'
        );
      }

      // دریافت اطلاعات آماده‌شده از فرم
      const input = buildInventoryEntryInput();


      // درخواست ثبت اطلاعات در پایگاه داده
      const result = await createEntryDraft(input);


      if (!result?.id || !result?.documentNumber) {
        throw new Error(
          'پاسخ ثبت پیش‌نویس معتبر نیست.'
        );
      }
      // نگهداری شناسه و شماره پیش‌نویس برای ثبت نهایی
      setSavedDraft(result);


      // نمایش پیام موفقیت پس از تأیید ذخیره در SQLite
      showToast(
        'success',
        `پیش‌نویس سند ${result.documentNumber} با موفقیت ذخیره شد.`
      );

    } catch (error) {

      showToast(
        'error',
        getInventoryErrorMessage(error)
      );

    } finally {

      setIsSaving(false);

    }

  }

  // دریافت پیش‌نویس ذخیره‌شده از پنجره ورود Excel
  function handleExcelDraftSaved(
    result,
    documentItems,
    postError = null
  ) {

    // تبدیل اقلام دریافتی به ساختار مورد استفاده فرم اصلی
    const preparedItems = documentItems.map((item) => {

      const product = activeProducts.find(
        (currentProduct) => currentProduct.id === item.productId
      );

      return {

        // شناسه مستقل برای هر ردیف فرم
        id: nextItemId.current++,

        productId: item.productId,

        // نام کالا برای نمایش در انتخاب‌گر محصولات
        productSearch: product?.name || '',

        productUnitId: item.productUnitId,

        quantity: String(item.quantity),

        unitPrice: String(item.unitPrice),

        currencyCode: item.currencyCode,

      };

    });


    // قرار دادن اقلام ذخیره‌شده در فرم اصلی
    setItems(preparedItems);


    // نگهداری شناسه پیش‌نویس برای ثبت نهایی بعدی
    setSavedDraft(result);


    // بستن پنجره واردسازی
    setIsExcelImportOpen(false);


    // اگر پیش‌نویس ذخیره شده اما ثبت نهایی ناموفق بوده است،
    // اطلاعات پیش‌نویس در فرم حفظ می‌شوند.
    if (postError) {

      showToast(
        'error',
        `پیش‌نویس سند ${result.documentNumber} ذخیره شد، اما ثبت نهایی انجام نشد: ${getInventoryErrorMessage(postError)}`
      );

      return;

    }


    showToast(
      'success',
      `پیش‌نویس سند ${result.documentNumber} با موفقیت ذخیره شد.`
    );

  }


  // دریافت نتیجه ثبت نهایی از پنجره Excel
  function handleExcelDocumentPosted(result) {

    // بستن پنجره واردسازی
    setIsExcelImportOpen(false);


    // پاک‌کردن فرم برای سند بعدی
    resetInventoryEntryForm();


    // نمایش نتیجه موفقیت
    showToast(
      'success',
      `سند ${result.documentNumber} با موفقیت ثبت نهایی شد.`
    );

  }
  // تلاش مجدد برای دریافت اطلاعات یا بررسی مجوز
  function handleRetryFormOptions() {

    setLoadError('');

    // اگر اطلاعات فرم قبلاً بارگذاری شده‌اند، درخواست تازه بدون صفحه بارگذاری اجرا می‌شود.
    if (hasLoadedFormOptionsRef.current) {

      setIsCheckingEntryType(true);

    } else {

      // در غیر این صورت، بارگذاری اولیه دوباره انجام می‌شود.
      setIsLoadingOptions(true);

    }

    setReloadToken((previous) => previous + 1);

  }

  // آماده‌سازی فرم برای ایجاد یک سند جدید
  function resetInventoryEntryForm() {

    // حذف شناسه پیش‌نویس از وضعیت محلی فرم
    // سند قبلی در SQLite حذف نمی‌شود.
    setSavedDraft(null);

    // پاک‌کردن ردیف‌های کالا
    setItems([]);

    // تنظیم تاریخ امروز
    const today = getLocalDate();

    setDocumentDate(today);

    setTodayDate(today);

    setDraftDocumentDate(today);

    // بستن تقویم و پاک‌کردن وضعیت موقت آن
    setIsDatePickerOpen(false);

    keepCalendarOpenRef.current = false;

    datePickerCloseReasonRef.current = null;

    // پاک‌کردن اطلاعات منبع ورود و پرداخت
    setSourcePartyName('');
    setSourcePartyId('');
    setHasOutstandingBalance(false);
    setPaymentAllocations([{ id: 1, sourceId: '', sourceType: '', currencyCode: formOptions?.baseCurrencyCode || '', amount: '' }]);
    nextPaymentAllocationId.current = 2;
    setAdditionalCosts([]);
    nextAdditionalCostId.current = 1;

    setSourceInvoiceNumber('');
    setSourceSaleDocumentId('');
    setReturnSettlementMethod('customer_credit');
    setReturnRefundAmount('');
    setReturnMoneyLocationId('');

    setReason('');

    // پاک‌کردن یادداشت
    setNotes('');

    // بازنشانی شمارنده ردیف‌ها
    nextItemId.current = 1;

  }
  // ثبت نهایی پیش‌نویس ذخیره‌شده
  async function handlePostDocument() {

    // بدون پیش‌نویس ذخیره‌شده، ثبت نهایی مجاز نیست.
    if (!canPostDocument) {
      return;
    }


    setIsPosting(true);


    try {

      // دریافت سرویس ثبت نهایی از Preload
      const postDocument =
        window.hesabyar?.inventory?.postDocument;


      if (typeof postDocument !== 'function') {
        throw new Error(
          'سرویس ثبت نهایی سند در دسترس نیست.'
        );
      }


      // ارسال شناسه پیش‌نویس به Main Process
      const result = await postDocument(
        savedDraft.id
      );


      // بررسی نتیجه ثبت نهایی
      if (
        !result?.id ||
        result.status !== 'posted'
      ) {
        throw new Error(
          'پاسخ ثبت نهایی سند معتبر نیست.'
        );
      }


      // نمایش موفقیت پس از تأیید ثبت در SQLite
      showToast(
        'success',
        `سند ${result.documentNumber} با موفقیت ثبت نهایی شد.`
      );
      resetInventoryEntryForm();

    } catch (error) {

      // در صورت شکست، پیش‌نویس حذف نمی‌شود.
      // کاربر می‌تواند پس از رفع مشکل دوباره ثبت نهایی را انجام دهد.
      showToast(
        'error',
        getInventoryErrorMessage(error)
      );

    } finally {

      setIsPosting(false);

    }

  }

  // بررسی امکان ایجاد سند جدید
  const canStartNewDocument = Boolean(

    savedDraft?.id &&

    !isSaving &&

    !isPosting &&

    !isCheckingEntryType

  );


  // شروع سند جدید بدون حذف پیش‌نویس قبلی
  function handleStartNewDocument() {

    if (!canStartNewDocument) {
      return;
    }

    // نگهداری شماره سند قبلی برای نمایش پیام
    const previousDocumentNumber =
      savedDraft.documentNumber;

    // آماده‌سازی فرم جدید
    resetInventoryEntryForm();

    // اطلاع‌رسانی درباره حفظ پیش‌نویس قبلی
    showToast(
      'success',
      `سند جدید آماده شد. پیش‌نویس ${previousDocumentNumber} محفوظ است.`
    );

  }


  // تغییر نوع سند
  function handleEntryTypeChange(value) {

    if (value === entryType) {
      return;
    }

    // پاک‌کردن خطای قبلی در پاسخ به اقدام کاربر
    setLoadError('');

    // آغاز بررسی مجوز نوع جدید
    setIsCheckingEntryType(true);

    setEntryType(value);

  }

  // حالت دریافت اطلاعات
  if (isLoadingOptions && !formOptions) {

    return (

      <div className="inventory-entry">

        <div className="entry-load-state">
          در حال دریافت محصولات، واحدها و ارزهای فعال...
        </div>

      </div>

    );

  }


  // حالت بروز خطا در دریافت اطلاعات
  if (!formOptions) {

    return (

      <div className="inventory-entry">

        <div className="entry-load-error">

          <strong>دریافت اطلاعات فرم ناموفق بود.</strong>

          <p>
            {loadError || 'اطلاعات موردنیاز فرم در دسترس نیست.'}
          </p>

          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={handleRetryFormOptions}
          >
            تلاش مجدد
          </Button>

        </div>

      </div>

    );

  }


  return (

    <div className="inventory-entry">

      {/* نمایش خطا بدون حذف اطلاعات فعلی فرم */}
      {loadError && formOptions && (

        <div className="entry-feedback entry-feedback-error">

          <Alert
            variant="danger"
            role="alert"
            className="entry-feedback__alert"
          >
            {loadError}
          </Alert>
          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={handleRetryFormOptions}
          >
            تلاش مجدد
          </Button>

        </div>

      )}

      {savedDraft && (
        <Alert
          variant="info"
          title={`پیش‌نویس سند ${savedDraft.documentNumber} ذخیره شد.`}
        >
          اطلاعات سند ذخیره شده‌اند. برای جلوگیری از اختلاف
          اطلاعات صفحه با پایگاه داده، فرم تا زمان ثبت نهایی
          قفل است.
        </Alert>
      )}

      {/* قفل کردن فیلدهای سند در زمان ذخیره و ثبت نهایی */}
      <fieldset
        className="entry-form-fields"
        disabled={
          Boolean(savedDraft) ||
          isSaving ||
          isPosting
        }
      >

        {/* اطلاعات عمومی سند */}
        <section className="entry-section">

          <div className="entry-section-header">

            <div>
              <h2>اطلاعات سند</h2>
              <p>اطلاعات عمومی ورود کالا به انبار</p>
            </div>

            <span className="entry-status">
              {savedDraft
                ? 'پیش‌نویس ذخیره‌شده'
                : 'پیش‌نویس'}
            </span>

          </div>


          <div className="entry-form-grid">

            <div className="entry-field">

              <span>
                {entryType === 'opening'
                  ? 'تاریخ مبنای موجودی'
                  : 'تاریخ ورود'}
              </span>


              <div className="entry-date-picker-wrapper">

                <DatePicker

                  // تاریخ موقت به تقویم داده می‌شود، نه تاریخ اصلی سند
                  value={persianDraftDate}

                  // جلوگیری از انتخاب روزهای بعد از امروز
                  maxDate={persianMaxDate}

                  // انتخاب روز فقط تاریخ موقت را تغییر می‌دهد
                  onChange={(selectedDate) => {

                    if (!selectedDate) {
                      return;
                    }

                    keepCalendarOpenRef.current = true;

                    setDraftDocumentDate(
                      convertToGregorianDate(selectedDate)
                    );

                  }}


                  // مدیریت باز و بسته شدن پنجره تقویم
                  onOpen={handleDatePickerOpen}

                  onClose={handleDatePickerClose}


                  // دکمه‌های عملیاتی داخل خود تقویم
                  plugins={[
                    <InventoryDatePickerActions
                      key="inventory-date-picker-actions"
                      position="bottom"
                      onSelectToday={handleSelectTodayInCalendar}
                      onConfirm={handleConfirmDate}
                    />,
                  ]}


                  calendar={persianCalendar}

                  locale={persianAfghanistan}

                  format="DD MMMM YYYY"

                  calendarPosition="bottom-right"

                  weekStartDayIndex={0}

                  editable={false}


                  // نمایش تاریخ تأییدشده؛ نه تاریخ موقت
                  render={(_value, openCalendar) => (

                    <input
                      id="entry-document-date"
                      type="text"
                      className="entry-date-picker-input"
                      value={formattedDocumentDate}
                      onFocus={openCalendar}
                      readOnly
                      autoComplete="off"
                      placeholder="روز، ماه و سال"
                      aria-label="انتخاب تاریخ ورود کالا"
                      aria-haspopup="dialog"
                      aria-expanded={isDatePickerOpen}
                    />

                  )}


                  containerClassName="entry-date-picker-container"

                />

              </div>

            </div>


            <div className="entry-field entry-field-full">

              <span id="entry-type-label">نوع ورود کالا</span>

              <KeyboardSelect
                id="entry-type-select"
                value={entryType}
                options={INVENTORY_ENTRY_TYPE_OPTIONS}
                onChange={handleEntryTypeChange}
                labelledBy="entry-type-label"
              />

            </div>
          </div>

        </section >


        {/* اطلاعات منبع ورود */}
        <section className="entry-section">

          <div className="entry-section-header">

            <div>
              <h2>اطلاعات منبع ورود</h2>
              <p>
                اطلاعات تکمیلی درباره منشأ کالاهای ورودی
              </p>
            </div>

          </div>


          <div className="entry-form-grid">

            {entryType === 'sales-return' && (
              <>
                <FormField className="ui-field entry-field-full" label="جست‌وجو و انتخاب فاکتور فروش اصلی">
                  <input
                    type="search"
                    value={salesReturnInvoiceSearch}
                    onChange={(event) => {
                      setSalesReturnInvoiceSearch(event.target.value);
                      setIsSalesReturnInvoicePickerOpen(true);
                    }}
                    onFocus={() => setIsSalesReturnInvoicePickerOpen(true)}
                    onBlur={() => setIsSalesReturnInvoicePickerOpen(false)}
                    placeholder="شماره فاکتور، نام مشتری یا تاریخ را جست‌وجو کن..."
                    disabled={Boolean(savedDraft)}
                    autoComplete="off"
                    aria-expanded={!sourceSaleDocumentId && isSalesReturnInvoicePickerOpen}
                  />
                  {!sourceSaleDocumentId && isSalesReturnInvoicePickerOpen && (
                    <div className="entry-return-invoice-results">
                      {filteredSalesReturnInvoices.length ? filteredSalesReturnInvoices.map((sale) => (
                        <button
                          type="button"
                          key={sale.id}
                          className="entry-return-invoice-option"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            handleSourceSaleChange(sale.id);
                            setIsSalesReturnInvoicePickerOpen(false);
                          }}
                          disabled={Boolean(savedDraft)}
                        >
                          <strong>{sale.documentNumber}</strong>
                          <span>{sale.partyName} — {toPersianDigits(formatPersianDate(sale.documentDate))}</span>
                        </button>
                      )) : <small>فاکتور قابل برگشتی با این عبارت پیدا نشد.</small>}
                    </div>
                  )}
                  {selectedSalesReturnInvoice && (
                    <div className="entry-return-selected-invoice">
                      <strong>{selectedSalesReturnInvoice.documentNumber}</strong>
                      <span>{selectedSalesReturnInvoice.partyName} — {toPersianDigits(formatPersianDate(selectedSalesReturnInvoice.documentDate))}</span>
                      {!savedDraft && <Button type="button" variant="secondary" onClick={() => {
                        handleSourceSaleChange('');
                        setSalesReturnInvoiceSearch('');
                      }}>تغییر فاکتور</Button>}
                    </div>
                  )}
                  <small>فقط فاکتورهای ثبت‌شده‌ای نمایش داده می‌شوند که هنوز کالای قابل برگشت دارند.</small>
                </FormField>
                <FormField className="ui-field" label="روش تسویه برگشت">
                  <select
                    value={returnSettlementMethod}
                    onChange={(event) => setReturnSettlementMethod(event.target.value)}
                    disabled={Boolean(savedDraft)}
                  >
                    <option value="refund">استرداد وجه از صندوق/بانک</option>
                    <option value="customer_credit">ثبت اعتبار به حساب مشتری</option>
                    <option value="both">ترکیبی: استرداد وجه و اعتبار مشتری</option>
                  </select>
                </FormField>
                {returnSettlementMethod !== 'customer_credit' && (
                  <FormField className="ui-field" label="مبلغ مستردشونده (به ارز مبنا)">
                    <input
                      inputMode="decimal"
                      value={returnRefundAmount}
                      onChange={(event) => setReturnRefundAmount(event.target.value)}
                      placeholder="مبلغ استرداد"
                      disabled={Boolean(savedDraft)}
                    />
                  </FormField>
                )}
                {returnSettlementMethod !== 'customer_credit' && (
                  <FormField className="ui-field" label="پرداخت از صندوق/بانک">
                    <select
                      value={returnMoneyLocationId}
                      onChange={(event) => setReturnMoneyLocationId(event.target.value)}
                      disabled={Boolean(savedDraft)}
                    >
                      <option value="">انتخاب صندوق یا بانک...</option>
                      {paymentSources.filter((source) => source.sourceType === 'money_location').map((source) => (
                        <option key={source.id} value={source.id}>{source.name} ({source.currencyCode})</option>
                      ))}
                    </select>
                  </FormField>
                )}
              </>
            )}

            {entryType === 'purchase' && (

                <>
                  <FormField
                    className="ui-field"
                    label={entryType === 'purchase' ? 'تأمین‌کننده' : 'مشتری'}
                  >
                    {entryType === 'purchase' ? (
                      <div className="entry-supplier-control">
                        <select
                          value={sourcePartyId}
                          onChange={(event) => {
                            const selected = suppliers.find((party) => party.id === event.target.value);
                            setSourcePartyId(event.target.value);
                            setSourcePartyName(selected?.name || '');
                          }}
                        >
                          <option value="">انتخاب تأمین‌کننده (در صورت خالی‌بودن، عمومی ثبت می‌شود)</option>
                          {suppliers.map((party) => (
                            <option key={party.id} value={party.id}>{party.name}</option>
                          ))}
                        </select>
                        {formOptions?.canCreateParty && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="small"
                            onClick={() => setIsSupplierCreateOpen(true)}
                          >
                            + افزودن طرف حساب جدید
                          </Button>
                        )}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={sourcePartyName}
                        onChange={(event) => setSourcePartyName(event.target.value)}
                        placeholder="نام مشتری..."
                      />
                    )}
                  </FormField>


                  <FormField
                    className="ui-field"
                    label={
                      entryType === 'purchase'
                        ? 'شماره فاکتور خرید'
                        : 'شماره فاکتور فروش'
                    }
                  >
                    <input
                      type="text"
                      value={sourceInvoiceNumber}
                      onChange={(event) =>
                        setSourceInvoiceNumber(event.target.value)
                      }
                      placeholder="شماره فاکتور (اختیاری)"
                    />
                  </FormField>

                </>

              )}


            {entryType === 'other' && (

              <FormField
                className="ui-field entry-field-full"
                label="علت ورود کالا"
              >
                <input
                  type="text"
                  value={reason}
                  onChange={(event) =>
                    setReason(event.target.value)
                  }
                  placeholder="علت ورود کالا را بنویس..."
                />
              </FormField>

            )}

          </div>


        </section >


        {/* جدول اقلام ورودی */}
        <section className="entry-section">

          <div className="entry-section-header">

            <div>
              <h2>{entryType === 'sales-return' ? 'انتخاب اقلام برگشتی از فاکتور' : 'اقلام ورودی'}</h2>
              <p>
                {entryType === 'sales-return' ? 'فقط اقلام انتخاب‌شده از فاکتور اصلی در سند برگشت ثبت می‌شوند.' : 'کالاها، واحدها، مقادیر و قیمت‌های ورود به انبار'}
              </p>
            </div>


            <div className="entry-items-header-actions">

              <span className="entry-item-count">
                {formatNumber(
                  entryType === 'sales-return' ? items.filter((item) => item.selectedForReturn).length : items.length,
                  INVENTORY_NUMBER_OPTIONS
                )} ردیف
              </span>

              {entryType !== 'sales-return' && <>{/* ورود کالا از فایل Excel */}
              <Button
                type="button"
                variant="secondary"
                startIcon="⇧"
                onClick={handleOpenExcelImport}
                disabled={
                  Boolean(savedDraft) ||
                  isSaving ||
                  isPosting ||
                  isCheckingEntryType
                }
              >
                ورود از Excel
              </Button>
              {/* دکمه افزودن کالا در بالای فهرست */}
              <Button
                type="button"
                variant="secondary"
                startIcon="＋"
                onClick={addItemRow}
              >
                افزودن کالا
              </Button></>}

            </div>

          </div>


          {
            items.length === 0 ? (

              <div className="entry-empty-items">

                <div className="entry-empty-icon">＋</div>

                <strong>
                  {entryType === 'sales-return' ? 'ابتدا فاکتور فروش اصلی را جست‌وجو و انتخاب کن.' : 'هنوز کالایی به سند اضافه نشده است.'}
                </strong>

                <p>
                  {entryType === 'sales-return' ? 'پس از انتخاب فاکتور، اقلام آن برای انتخاب برگشت نمایش داده می‌شوند.' : 'برای شروع، کالاهای موردنظر را به سند ورود اضافه کن.'}
                </p>

                {entryType !== 'sales-return' && <Button
                  type="button"
                  variant="primary"
                  onClick={addItemRow}
                >
                  افزودن اولین کالا
                </Button>}

              </div>

            ) : (

              <>

                <div className="entry-items-table-scroll">

                  <table className="entry-items-table">

                    <thead>

                      <tr>
                        <th>{entryType === 'sales-return' ? 'انتخاب' : 'ردیف'}</th>
                        <th>کالا</th>
                        <th>واحد</th>
                        <th>{entryType === 'sales-return' ? 'مقدار برگشتی' : 'مقدار ورودی'}</th>
                        <th>قیمت واحد</th>
                        <th>{entryType === 'sales-return' ? 'ارز فاکتور' : 'ارز خرید'}</th>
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

                        const baseQuantity = getBaseQuantity(
                          item,
                          product,
                          selectedUnit
                        );

                        const lineAmount = getLineAmount(item);

                        const currency = currencies.find(
                          (currentCurrency) =>
                            currentCurrency.code === item.currencyCode
                        );

                        const duplicateProduct = Boolean(
                          item.productId &&
                          items.some(
                            (otherItem) =>
                              otherItem.id !== item.id &&
                              otherItem.productId === item.productId
                          )
                        );


                        return (

                          <tr key={item.id}>

                            {/* شماره ردیف */}
                            <td data-label={entryType === 'sales-return' ? 'انتخاب برای برگشت' : 'ردیف'}>
                              {entryType === 'sales-return' ? (
                                <input type="checkbox" checked={Boolean(item.selectedForReturn)}
                                  disabled={Boolean(savedDraft)}
                                  aria-label={`انتخاب ${item.productSearch} برای برگشت`}
                                  onChange={(event) => updateItem(item.id, { selectedForReturn: event.target.checked })} />
                              ) : formatNumber(index + 1, INVENTORY_NUMBER_OPTIONS)}
                            </td>


                            {/* انتخاب کالا */}
                            <td data-label="کالا">

                              {entryType === 'sales-return' ? (
                                <div className="entry-return-product-name">{item.productSearch}</div>
                              ) : (
                                                              <ProductPicker
                                                                value={item.productSearch}
                                                                products={activeProducts}
                                                                onQueryChange={(value) =>
                                                                  handleProductSearch(item.id, value)
                                                                }
                                                                onSelect={(selectedProduct) =>
                                                                  handleProductSelect(
                                                                    item.id,
                                                                    selectedProduct
                                                                  )
                                                                }
                                                                renderMeta={(product) => product.categoryName || 'بدون دسته‌بندی'}
                                                              />
                              )}


                              {duplicateProduct && (

                                <small className="entry-item-warning">
                                  این کالا در ردیف دیگری نیز ثبت شده است.
                                  این دو ردیف جداگانه محاسبه می‌شوند.
                                </small>

                              )}

                            </td>


                            {/* انتخاب واحد اختصاصی محصول */}
                            <td data-label="واحد">

                              <select
                                value={item.productUnitId}
                                onChange={(event) =>
                                  handleUnitChange(
                                    item.id,
                                    event.target.value
                                  )
                                }
                                disabled={!product || entryType === 'sales-return'}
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
                                    {' ('}
                                    {unit.symbol}
                                    {')'}

                                    {unit.isBaseUnit
                                      ? ' - واحد اصلی'
                                      : ''}

                                  </option>

                                ))}

                              </select>


                              {selectedUnit && !selectedUnit.isBaseUnit && (

                                <small className="entry-unit-hint">

                                  هر ۱ {selectedUnit.name}
                                  {' = '}
                                  {formatNumber(
                                    selectedUnit.conversionNum /
                                    selectedUnit.conversionDen,
                                    {
                                      ...INVENTORY_NUMBER_OPTIONS,
                                      maximumFractionDigits: 6,
                                    }
                                  )}
                                  {' '}
                                  {product.baseUnitName}

                                </small>

                              )}

                            </td>


                            {/* مقدار ورودی */}
                            <td data-label="مقدار ورودی">

                              <input
                                type="number"
                                min="0"
                                value={item.quantity}
                                onChange={(event) =>
                                  updateItem(item.id, {
                                    quantity: event.target.value,
                                  })
                                }
                                disabled={!selectedUnit || (entryType === 'sales-return' && (!item.selectedForReturn || Boolean(savedDraft)))}
                                placeholder={entryType === 'sales-return' ? 'مقدار برگشتی' : 'مقدار'}
                                className="entry-number-input"
                              />


                              {baseQuantity !== null &&
                                selectedUnit &&
                                !selectedUnit.isBaseUnit && (

                                  <small className="entry-unit-hint">

                                    معادل پایه:
                                    {' '}
                                    {formatNumber(
                                      baseQuantity,
                                      {
                                        ...INVENTORY_NUMBER_OPTIONS,
                                        maximumFractionDigits:
                                          product.baseQuantityDecimalPlaces ?? 2,
                                      }
                                    )}
                                    {' '}
                                    {product.baseUnitSymbol}

                                  </small>

                                )}

                            </td>


                            {/* قیمت واحد و ارز */}
                            <td data-label="قیمت واحد">

                              <input
                                type="number"
                                min="0"
                                value={item.unitPrice}
                                onChange={(event) =>
                                  updateItem(item.id, {
                                    unitPrice: event.target.value,
                                  })
                                }
                                disabled={!selectedUnit || entryType === 'sales-return'}
                                placeholder="قیمت واحد"
                                className="entry-number-input"
                              />
                              {selectedUnit && (

                                <small className="entry-unit-hint">
                                  قیمت به ازای هر {selectedUnit.name}
                                </small>

                              )}
                            </td>

                            <td>
                              <select
                                value={item.currencyCode}
                                onChange={(event) =>
                                  updateItem(item.id, {
                                    currencyCode: event.target.value,
                                  })
                                }
                                disabled={!selectedUnit || entryType === 'sales-return'}
                                aria-label="ارز قیمت واحد"
                              >

                                {currencies.map((currencyOption) => (

                                  <option
                                    key={currencyOption.code}
                                    value={currencyOption.code}
                                  >

                                    {currencyOption.code}
                                    {' - '}
                                    {currencyOption.name}

                                  </option>

                                ))}

                              </select>

                            </td>

                            {/* مبلغ ردیف */}
                            <td data-label="مبلغ ردیف">

                              <strong className="entry-line-amount">

                                {lineAmount !== null
                                  ? formatCurrency(lineAmount, currency)
                                  : '—'}

                              </strong>

                            </td>


                            {/* حذف ردیف */}
                            <td
                              data-label="عملیات"
                              onKeyDown={(event) => {
                                if (event.key === 'Tab' && !event.shiftKey && index === items.length - 1 && event.target.tagName === 'BUTTON') {
                                  event.preventDefault();
                                  addItemRow();
                                }
                              }}
                            >

                              {entryType !== 'sales-return' && <Button
                                type="button"
                                variant="danger"
                                size="small"
                                iconOnly
                                className="entry-remove-item-button"
                                onClick={() => removeItemRow(item.id)}
                                title="حذف این ردیف"
                                aria-label={`حذف ردیف $DIL3`}
                              >
                                ×
                              </Button>}

                            </td>

                          </tr>

                        );

                      })}

                    </tbody>

                  </table>

                </div>


                {/* دکمه دوم افزودن کالا در انتهای فهرست */}
                {entryType !== 'sales-return' && <div className="entry-add-item-footer">

                  <p>
                    برای افزودن ردیف دیگری، از دکمه زیر استفاده کن.
                  </p>

                  <Button
                    type="button"
                    variant="secondary"
                    startIcon="＋"
                    onClick={addItemRow}
                  >
                    افزودن کالای دیگر
                  </Button>

                </div>}

              </>

            )
          }

        </section >


        {entryType === 'purchase' && (
          <>
            <section className="entry-section entry-additional-costs">
              <div className="entry-section-header">
                <div>
                  <h2>سایر هزینه‌های خرید</h2>
                  <p>هزینه‌های مستقیم مانند حمل، بارگیری، جابه‌جایی و بسته‌بندی را برای محاسبه بهای تمام‌شده وارد کن.</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  startIcon="＋"
                  onClick={addAdditionalCostRow}
                  disabled={Boolean(savedDraft) || additionalCosts.length >= 100}
                >
                  افزودن هزینه
                </Button>
              </div>

              {additionalCosts.length === 0 ? (
                <p className="entry-summary-note">هزینه جانبی ثبت نشده است.</p>
              ) : (
                <div className="entry-additional-cost-list">
                  {additionalCosts.map((cost, index) => (
                    <div className="entry-additional-cost-row" key={cost.id}>
                      <FormField className="ui-field" label={'شرح هزینه ' + (index + 1)}>
                        <input
                          type="text"
                          maxLength={200}
                          value={cost.description}
                          onChange={(event) => updateAdditionalCost(cost.id, { description: event.target.value })}
                          placeholder="مثلاً کرایه حمل، بارگیری یا جابه‌جایی"
                        />
                      </FormField>
                      <FormField className="ui-field" label="مبلغ">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={cost.amount}
                          onChange={(event) => updateAdditionalCost(cost.id, { amount: event.target.value })}
                          placeholder="۰"
                        />
                      </FormField>
                      <FormField className="ui-field" label="ارز هزینه">
                        <select
                          value={cost.currencyCode}
                          onChange={(event) => updateAdditionalCost(cost.id, { currencyCode: event.target.value })}
                        >
                          {currencies.map((currency) => (
                            <option key={currency.code} value={currency.code}>
                              {currency.code} - {currency.name}
                            </option>
                          ))}
                        </select>
                      </FormField>
                      <Button
                        type="button"
                        variant="danger"
                        size="small"
                        onClick={() => removeAdditionalCost(cost.id)}
                        disabled={Boolean(savedDraft)}
                      >
                        حذف
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <p className="entry-summary-note">
                هزینه‌ها با نرخ روز سند به ارز مبنا تبدیل و به نسبت ارزش خرید بین اقلام سرشکن می‌شوند؛ سهم هر هزینه در بهای FIFO کالاها لحاظ خواهد شد.
              </p>
            </section>

            <section className="entry-section entry-payment-panel">
              <div className="entry-section-header">
                <div>
                  <h2>پرداخت خرید</h2>
                  <p>پرداخت می‌تواند از چند صندوق یا بانک انجام شود؛ پیش‌پرداخت تأمین‌کننده نیز جداگانه قابل تخصیص است.</p>
                </div>
              </div>

              {!formOptions?.canCreateFinancialTransaction && (
                <p className="entry-payment-access-note" role="status">
                  برای ذخیره و ثبت نهایی خرید، مجوز «ثبت تراکنش مالی» لازم است.
                </p>
              )}

              {paymentSources.length === 0 ? (
                <p className="entry-payment-access-note" role="status">
                  منبع تسویه فعالی از نوع صندوق، بانک یا پیش‌پرداخت تأمین‌کننده پیدا نشد.
                </p>
              ) : null}

              <label className="entry-balance-toggle">
                <input
                  type="checkbox"
                  checked={hasOutstandingBalance}
                  onChange={(event) => setHasOutstandingBalance(event.target.checked)}
                />
                مانده دارد
              </label>

              <div className="entry-payment-allocation-list">
                {paymentAllocations.map((allocation, index) => {
                  const source = paymentSources.find((item) => item.id === allocation.sourceId);
                  const isAutomaticRemainder = !hasOutstandingBalance
                    && index === paymentAllocations.length - 1
                    && source?.sourceType === 'money_location';
                  const allocationCurrency = source?.sourceType === 'money_location'
                    ? source.currencyCode
                    : allocation.currencyCode;
                  const currency = currencies.find((item) => item.code === allocationCurrency);

                  return (
                    <div className="entry-payment-allocation-row" key={allocation.id}>
                      <FormField className="ui-field" label={`منبع پرداخت ${index + 1}`}>
                        <select
                          value={allocation.sourceId}
                          onChange={(event) => handlePaymentSourceChange(allocation.id, event.target.value)}
                        >
                          <option value="">انتخاب صندوق، بانک یا پیش‌پرداخت</option>
                          {paymentSources.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.locationType === 'cash' ? 'صندوق' : item.locationType === 'bank' ? 'بانک' : 'پیش‌پرداخت'}
                              {' — '}
                              {item.name}
                              {item.currencyCode ? ` (${item.currencyCode})` : ''}
                            </option>
                          ))}
                        </select>
                        {source?.sourceType === 'money_location' && (
                          <small className="entry-payment-source-balance">
                            مانده این محل: {formatCurrency(Number(source.balanceScaled || 0) / 1_000_000, currency)}
                          </small>
                        )}
                      </FormField>

                      <FormField className="ui-field" label="ارز پرداخت">
                        {source?.sourceType === 'money_location' ? (
                          <input type="text" value={source.currencyCode || ''} readOnly />
                        ) : (
                          <select
                            value={allocation.currencyCode}
                            onChange={(event) => updatePaymentAllocation(allocation.id, { currencyCode: event.target.value, amount: '' })}
                            disabled={source?.sourceType !== 'supplier_advance'}
                          >
                            <option value="">انتخاب ارز</option>
                            {currencies.map((item) => (
                              <option key={item.code} value={item.code}>{item.code} - {item.name}</option>
                            ))}
                          </select>
                        )}
                      </FormField>

                      {isAutomaticRemainder ? (
                        <div className="entry-payment-auto-amount">
                          <strong>مبلغ خودکار</strong>
                          <span>مانده تسویه پس از ردیف‌های قبلی، از این محل پرداخت می‌شود.</span>
                        </div>
                      ) : (
                        <FormField className="ui-field" label={`مبلغ پرداخت (${allocationCurrency || 'ارز'})`}>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={allocation.amount}
                            onChange={(event) => updatePaymentAllocation(allocation.id, { amount: event.target.value })}
                            placeholder="مبلغ از این منبع"
                          />
                        </FormField>
                      )}

                      <div className="entry-payment-allocation-actions">
                        {index > 0 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="small"
                            onClick={() => removePaymentAllocation(allocation.id)}
                          >
                            حذف
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="entry-payment-add-row">
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  onClick={addPaymentAllocation}
                  disabled={paymentAllocations.length >= 20}
                >
                  + افزودن محل پرداخت
                </Button>
              </div>

              {hasOutstandingBalance ? (
                <p className="entry-payment-balance">
                  مبلغ هر منبع را وارد کن؛ جمع پرداخت‌ها از بدهی پس از کسر پیش‌پرداخت‌های انتخاب‌شده بیشتر نمی‌تواند باشد و مانده باقی‌مانده خودکار ثبت می‌شود.
                </p>
              ) : (
                <p className="entry-payment-balance">
                  در حالت بدون مانده، مبالغ ردیف‌های قبل را وارد کن؛ آخرین صندوق یا بانک به‌طور خودکار باقی‌مانده بدهی را تسویه می‌کند. پیش‌پرداخت تأمین‌کننده باید به‌صورت دستی و به ارز بدهی ثبت شود.
                </p>
              )}
            </section>
          </>
        )}

        {/* خلاصه سند */}
        <section className="entry-section">

          <div className="entry-section-header">

            <div>
              <h2>خلاصه سند</h2>
              <p>
                تعداد ردیف‌ها و مجموع مبالغ به تفکیک ارز
              </p>
            </div>

          </div>


          <div className="entry-summary">

            <div className="entry-summary-item">

              <span>تعداد ردیف کالا</span>

              <strong>
                {formatNumber(
                  items.length,
                  INVENTORY_NUMBER_OPTIONS
                )}
              </strong>

            </div>


            {totalsByCurrency.length > 0 ? (

              totalsByCurrency.map((total) => (

                <div
                  className="entry-summary-item"
                  key={total.currencyCode}
                >

                  <span>
                    مبلغ کل به {total.currency?.name || total.currencyCode}
                  </span>

                  <strong>
                    {formatCurrency(
                      total.total,
                      total.currency
                    )}
                  </strong>

                </div>

              ))

            ) : (

              <div className="entry-summary-item">

                <span>مبلغ کل سند</span>

                <strong>—</strong>

              </div>

            )}

            {entryType === 'purchase' && (
              <>
                <div className="entry-summary-item">
                  <span>مجموع پرداخت‌شده به {baseCurrency?.name || formOptions.baseCurrencyCode}</span>
                  <strong>
                    {paymentSummary
                      ? formatCurrency(paymentSummary.totalPaidBaseScaled / 1_000_000, baseCurrency)
                      : '—'}
                  </strong>
                </div>

                <div className="entry-summary-item">
                  <span>بدهی باقی‌مانده به {baseCurrency?.name || formOptions.baseCurrencyCode}</span>
                  <strong>
                    {paymentSummary
                      ? formatCurrency(paymentSummary.outstandingBaseScaled / 1_000_000, baseCurrency)
                      : '—'}
                  </strong>
                </div>

                {paymentSummary?.overpaidBaseScaled > 0 && (
                  <p className="entry-summary-note entry-summary-payment-warning">
                    مبلغ پرداخت‌های واردشده از کل مبلغ خرید بیشتر است:
                    {' '}
                    {formatCurrency(paymentSummary.overpaidBaseScaled / 1_000_000, baseCurrency)}
                  </p>
                )}
              </>
            )}

          </div>


          {
            !allItemsComplete && items.length > 0 && (

              <p className="entry-summary-note">

                برای محاسبه مبلغ کل و ذخیره سند، کالا، واحد، مقدار،
                قیمت و ارز تمام ردیف‌ها باید تکمیل شوند.

              </p>

            )
          }

        </section >

        {/* توضیحات تکمیلی سند */}
        <section className="entry-section">

          <div className="entry-section-header">

            <div>
              <h2>توضیحات</h2>
              <p>اطلاعات تکمیلی این سند</p>
            </div>

          </div>


          <FormField
            className="entry-field"
            label="یادداشت"
          >
            <textarea
              rows={3}
              value={notes}
              onChange={(event) =>
                setNotes(event.target.value)
              }
              placeholder="توضیحات اختیاری درباره این سند..."
            />
          </FormField>

        </section>

      </fieldset>
      {/* عملیات پیش‌نویس و ثبت نهایی */}
      <section className="entry-section">

        <div className="entry-form-actions">

          <Button
            type="button"
            variant="secondary"
            loading={isSaving}
            onClick={handleSaveDraft}
            disabled={!canSaveDraft}
          >
            {isSaving
              ? 'در حال ذخیره...'
              : 'ذخیره پیش‌نویس'}
          </Button>

          <Button
            type="button"
            variant="primary"
            loading={isPosting}
            onClick={handlePostDocument}
            disabled={!canPostDocument}
          >
            {isPosting
              ? 'در حال ثبت نهایی...'
              : 'ثبت نهایی سند'}
          </Button>

          <Button
            type="button"
            variant="secondary"
            onClick={handleStartNewDocument}
            disabled={!canStartNewDocument}
          >
            ایجاد سند جدید
          </Button>

        </div>

      </section>

      {/* پنجره ورود کالا از فایل Excel */}
      {isExcelImportOpen && (

        <InventoryExcelImportModal

          onClose={() => setIsExcelImportOpen(false)}

          products={activeProducts}

          currencies={currencies}

          baseCurrencyCode={formOptions.baseCurrencyCode}

          documentInput={{

            documentType: entryType,

            documentDate,

            sourcePartyName,
            sourcePartyId,
            hasOutstandingBalance,
            paymentAllocations: paymentAllocations.map((allocation, index) => {
              const source = paymentSources.find((item) => item.id === allocation.sourceId);
              const autoAmount = !hasOutstandingBalance
                && index === paymentAllocations.length - 1
                && source?.sourceType === 'money_location';
              return {
                sourceId: allocation.sourceId,
                sourceType: allocation.sourceType,
                currencyCode: source?.sourceType === 'money_location' ? source.currencyCode : allocation.currencyCode,
                amount: autoAmount ? undefined : allocation.amount,
                autoAmount,
              };
            }),
            additionalCosts: additionalCosts.map(({ description, amount, currencyCode }) => ({
              description,
              amount,
              currencyCode,
            })),

            sourceInvoiceNumber,

            reason,

            notes,

          }}

          // حفظ اقلام دستی موجود در فرم
          existingItems={items}

          // دریافت پیش‌نویس ذخیره‌شده
          onDraftSaved={handleExcelDraftSaved}

          // دریافت نتیجه ثبت نهایی
          onDocumentPosted={handleExcelDocumentPosted}

        />

      )}
      {/* اعلان شناور پایین چپ صفحه */}
      {isSupplierCreateOpen && (
        <PartyCreateModal
          onClose={() => setIsSupplierCreateOpen(false)}
          onCreated={handleSupplierCreated}
          initialRoles={['supplier']}
          fixedRoles={['supplier']}
        />
      )}
      <EntryToast toast={toast} />

    </div >

  );

}


export default InventoryEntry