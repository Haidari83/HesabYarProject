import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import PersianDatePicker from '../../components/ui/PersianDatePicker';

import Alert from '../../components/ui/Alert';
import DataTableShell from '../../components/ui/DataTableShell';
import EmptyState from '../../components/ui/EmptyState';
import { hasPermission } from '../../routes/pageRegistry';
import { formatNumber } from '../../utils/numberFormat';
import {
  formatPersianDate,
  getTodayGregorianDate,
  getAfghanSolarYearStartGregorian,
  getAfghanSolarMonthRange,
  toGregorianDate,
  toPersianDate,
} from '../../utils/dateUtils';
import './dashboard.css';

const PERIOD_OPTIONS = [
  { value: 'week', label: 'هفته جاری' },
  { value: 'month', label: 'یک ماه اخیر' },
  { value: 'year', label: 'یک سال جاری' },
  { value: 'custom', label: 'بازه زمانی مشخص' },
];

function addDays(dateValue, days) {
  const [year, month, day] = dateValue.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(fromDate, toDate) {
  return Math.floor((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000) + 1;
}

function getDashboardPeriodFilters(period, today = getTodayGregorianDate(), customRange = {}) {
  const [year, month, day] = today.split('-').map(Number);
  if (period === 'custom') {
    const fromDate = customRange.fromDate || today;
    const toDate = customRange.toDate || today;
    return {
      fromDate,
      toDate,
      groupBy: customRange.fromDate && customRange.toDate && fromDate <= toDate
        ? getCustomGroupBy(fromDate, toDate)
        : 'day',
    };
  }
  if (period === 'year') {
    const fromDate = getAfghanSolarYearStartGregorian(today);
    const length = daysBetween(fromDate, today);
    return {
      fromDate,
      toDate: today,
      groupBy: length < 7 ? 'day' : length < 30 ? 'week' : 'month',
    };
  }
  if (period === 'month') {
    return { fromDate: addDays(today, -29), toDate: today, groupBy: 'week' };
  }
  const start = new Date(Date.UTC(year, month - 1, day));
  const daysSinceSaturday = (start.getUTCDay() + 1) % 7;
  start.setUTCDate(start.getUTCDate() - daysSinceSaturday);
  return { fromDate: start.toISOString().slice(0, 10), toDate: today, groupBy: 'day' };
}

function getCustomGroupBy(fromDate, toDate) {
  const length = daysBetween(fromDate, toDate);
  return length <= 31 ? 'day' : length <= 120 ? 'week' : 'month';
}

function getBucketRange(point, groupBy, currentRange) {
  const start = point.bucketStart;
  let end = start;
  if (groupBy === 'week') end = addDays(start, 6);
  if (groupBy === 'month') {
    const solarMonth = getAfghanSolarMonthRange(start);
    end = solarMonth.toDate;
  }
  return {
    fromDate: start < currentRange.fromDate ? currentRange.fromDate : start,
    toDate: end > currentRange.toDate ? currentRange.toDate : end,
  };
}

const ERROR_LABELS = {
  finance: 'اطلاعات مالی',
  sales: 'اطلاعات فروش',
  inventory: 'اطلاعات انبار',
};

function formatMoney(value, currencyCode = 'AFN') {
  const currencyLabel = currencyCode === 'AFN' ? 'افغانی' : currencyCode;
  return `${formatNumber(value, { locale: 'fa-AF' })} ${currencyLabel}`;
}

function formatInvoiceTotal(totals = []) {
  if (!Array.isArray(totals) || totals.length === 0) return '—';
  return totals.map((item) => (
    `${formatNumber(item.totalAmount, { locale: 'fa-AF' })} ${item.currencyCode === 'AFN' ? 'افغانی' : (item.currencyName || item.currencyCode)}`
  )).join('، ');
}

function formatQuantity(value, unit = '') {
  return `${formatNumber(value, { locale: 'fa-AF' })}${unit ? ` ${unit}` : ''}`;
}

function MetricIcon({ type }) {
  const commonProps = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.8',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  };

  switch (type) {
    case 'sales':
      return (
        <svg {...commonProps}>
          <path d="M3 3v18h18" />
          <path d="m7 14 4-4 4 3 6-7" />
        </svg>
      );
    case 'profit':
      return (
        <svg {...commonProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M15.5 8.5c-.7-.7-1.7-1-3-1-1.7 0-3 .8-3 2s1.3 2 3 2 3 .8 3 2-1.3 2-3 2c-1.3 0-2.3-.3-3-1" />
          <path d="M12.5 5.5v13" />
        </svg>
      );
    case 'invoice':
      return (
        <svg {...commonProps}>
          <path d="M7 3h10l3 3v15H7z" />
          <path d="M17 3v4h4" />
          <path d="M10 12h7M10 16h7" />
        </svg>
      );
    case 'payment':
      return (
        <svg {...commonProps}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3 10h18" />
          <path d="M7 15h4" />
        </svg>
      );
    default:
      return null;
  }
}

function DashboardMetric({ title, value, unit, icon }) {
  return (
    <article className="dashboard-metric-card">
      <div className="dashboard-metric-heading">
        <span className={`dashboard-metric-icon icon-${icon}`}>
          <MetricIcon type={icon} />
        </span>
        <span className="dashboard-metric-title">{title}</span>
      </div>
      <div className="dashboard-metric-value">
        {value}
        {unit && <span>{unit}</span>}
      </div>
    </article>
  );
}

function Dashboard({ currentUser }) {
  const canViewFinance = hasPermission(currentUser, 'finance.overview.view');
  const canViewSales = hasPermission(currentUser, 'sales.documents.view');
  const canViewInventory = hasPermission(currentUser, 'inventory.stock_list.view');

  const [period, setPeriod] = useState('week');
  const [customRange, setCustomRange] = useState({ fromDate: '', toDate: '' });
  const [rangeHistory, setRangeHistory] = useState([]);
  const [openInvoiceId, setOpenInvoiceId] = useState(null);
  const [invoiceDetails, setInvoiceDetails] = useState(null);
  const [invoiceDetailsLoading, setInvoiceDetailsLoading] = useState(false);
  const invoiceRequestRef = useRef(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [financeData, setFinanceData] = useState(null);
  const [trendData, setTrendData] = useState(null);
  const [trendError, setTrendError] = useState('');
  const [isTrendLoading, setIsTrendLoading] = useState(false);
  const [salesData, setSalesData] = useState(null);
  const [stockData, setStockData] = useState(null);
  const [errors, setErrors] = useState({});
  const [isLoading, setIsLoading] = useState(true);

  const baseFilters = useMemo(
    () => getDashboardPeriodFilters(period, getTodayGregorianDate(), customRange),
    [period, customRange]
  );
  const isReportRangeValid = period !== 'custom' || Boolean(
    customRange.fromDate && customRange.toDate && customRange.fromDate <= customRange.toDate
  );
  const filters = baseFilters;
  const activeRange = rangeHistory.length
    ? rangeHistory[rangeHistory.length - 1]
    : { ...baseFilters, level: period === 'custom' ? 'custom' : baseFilters.groupBy };
  const chartFilters = useMemo(() => ({
    fromDate: activeRange.fromDate,
    toDate: activeRange.toDate,
    groupBy: activeRange.groupBy,
  }), [activeRange.fromDate, activeRange.toDate, activeRange.groupBy]);

  useEffect(() => {
    let isCurrent = true;

    if (!isReportRangeValid) {
      return () => { isCurrent = false; };
    }

    async function loadSection(name, enabled, loader) {
      if (!enabled) return { name, data: null, error: '' };

      try {
        const data = await loader();
        return { name, data, error: '' };
      } catch (error) {
        return {
          name,
          data: null,
          error: error?.message || `بارگذاری ${ERROR_LABELS[name]} ناموفق بود.`,
        };
      }
    }

    async function loadDashboard() {
      setIsLoading(true);
      setErrors({});

      const results = await Promise.all([
        loadSection('finance', canViewFinance, () => {
          const api = window.hesabyar?.finance?.getDashboardData;
          if (typeof api !== 'function') {
            throw new Error('سرویس داشبورد مالی از طریق Electron در دسترس نیست.');
          }
          return api(filters);
        }),
        loadSection('sales', canViewSales, () => {
          const api = window.hesabyar?.sales?.getDashboardSummary;
          if (typeof api !== 'function') {
            throw new Error('سرویس خلاصه فروش از طریق Electron در دسترس نیست.');
          }
          return api(filters);
        }),
        loadSection('inventory', canViewInventory, () => {
          const api = window.hesabyar?.inventory?.listStock;
          if (typeof api !== 'function') {
            throw new Error('سرویس موجودی انبار از طریق Electron در دسترس نیست.');
          }
          return api();
        }),
      ]);

      if (!isCurrent) return;

      const nextData = Object.fromEntries(
        results.map((result) => [result.name, result.data])
      );
      const nextErrors = Object.fromEntries(
        results
          .filter((result) => result.error)
          .map((result) => [result.name, result.error])
      );

      setFinanceData(nextData.finance);
      setTrendData(nextData.finance?.trends || null);
      setTrendError('');
      setSalesData(nextData.sales);
      setStockData(nextData.inventory);
      setErrors(nextErrors);
      setIsLoading(false);
    }

    void loadDashboard();

    return () => {
      isCurrent = false;
    };
  }, [
    filters,
    refreshKey,
    canViewFinance,
    canViewSales,
    canViewInventory,
    currentUser?.id,
    period,
    customRange.fromDate,
    customRange.toDate,
    isReportRangeValid,
  ]);

  // پیمایش نمودار فقط داده روند را دوباره می‌گیرد؛ شاخص‌ها، فاکتورها و کالاها در بازه اصلی می‌مانند.
  useEffect(() => {
    if (rangeHistory.length === 0 || !canViewFinance) return undefined;

    let isCurrent = true;
    async function loadTrendDetail() {
      setIsTrendLoading(true);
      setTrendError('');
      try {
        const api = window.hesabyar?.finance?.getDashboardData;
        if (typeof api !== 'function') {
          throw new Error('سرویس نمودار درآمد در دسترس نیست.');
        }
        const result = await api(chartFilters);
        if (isCurrent) setTrendData(result?.trends || { points: [] });
      } catch (error) {
        if (isCurrent) {
          setTrendError(error?.message || 'دریافت جزئیات نمودار ناموفق بود.');
          setTrendData({ points: [] });
        }
      } finally {
        if (isCurrent) setIsTrendLoading(false);
      }
    }

    void loadTrendDetail();
    return () => { isCurrent = false; };
  }, [chartFilters, rangeHistory.length, canViewFinance]);

  const trendPoints = (rangeHistory.length > 0 ? trendData?.points : financeData?.trends?.points) || [];
  const isCustomRange = period === 'custom';
  const canDrillDown = activeRange.groupBy !== 'day';

  function handlePeriodChange(nextPeriod) {
    setRangeHistory([]);
    setTrendData(null);
    setTrendError('');
    setFinanceData(null);
    setSalesData(null);
    setStockData(null);
    setErrors({});
    setIsLoading(nextPeriod !== 'custom' || Boolean(
      customRange.fromDate && customRange.toDate && customRange.fromDate <= customRange.toDate
    ));
    setPeriod(nextPeriod);
  }

  function handleCustomDateChange(field, selectedDate) {
    const value = selectedDate ? toGregorianDate(selectedDate) : '';
    const nextRange = { ...customRange, [field]: value };
    const isValid = Boolean(
      nextRange.fromDate && nextRange.toDate && nextRange.fromDate <= nextRange.toDate
    );
    setCustomRange(nextRange);
    setFinanceData(null);
    setTrendData(null);
    setSalesData(null);
    setStockData(null);
    setErrors({});
    setIsLoading(isValid);
  }

  function handleDrillDown(point) {
    if (!canDrillDown) return;
    const range = getBucketRange(point, activeRange.groupBy, activeRange);
    if (range.fromDate > range.toDate) return;
    const nextGroupBy = activeRange.groupBy === 'month' ? 'week' : 'day';
    setRangeHistory((previous) => [...previous, {
      ...range,
      groupBy: nextGroupBy,
      level: nextGroupBy,
    }]);
  }

  useEffect(() => {
    if (isCustomRange && customRange.fromDate && customRange.toDate && customRange.fromDate > customRange.toDate) return;
    const handleKeyDown = (event) => {
      if (event.key !== 'Backspace' || rangeHistory.length === 0) return;
      const target = event.target;
      const isTyping = target instanceof HTMLElement && (
        target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
      );
      if (isTyping) return;
      event.preventDefault();
      setRangeHistory((previous) => previous.slice(0, -1));
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [rangeHistory.length, isCustomRange, customRange.fromDate, customRange.toDate]);

  async function handleInvoiceToggle(sale) {
    if (openInvoiceId === sale.id) {
      invoiceRequestRef.current += 1;
      setOpenInvoiceId(null);
      setInvoiceDetails(null);
      setInvoiceDetailsLoading(false);
      return;
    }
    const requestId = ++invoiceRequestRef.current;
    setOpenInvoiceId(sale.id);
    setInvoiceDetails(null);
    setInvoiceDetailsLoading(true);
    try {
      const api = window.hesabyar?.sales?.getDocumentDetails;
      if (typeof api !== 'function') throw new Error('سرویس جزئیات فاکتور در دسترس نیست.');
      const result = await api(sale.id);
      if (invoiceRequestRef.current === requestId) setInvoiceDetails(result);
    } catch (error) {
      if (invoiceRequestRef.current === requestId) {
        setInvoiceDetails({ error: error?.message || 'دریافت جزئیات فاکتور ناموفق بود.' });
      }
    } finally {
      if (invoiceRequestRef.current === requestId) setInvoiceDetailsLoading(false);
    }
  }
  const maxRevenue = Math.max(
    1,
    ...trendPoints.map((point) => Number(point.revenue || 0))
  );
  const zeroStockProducts = (stockData?.products || []).filter(
    (product) => product.isActive && Number(product.stock) <= 0
  );
  const topProducts = salesData?.topProducts || [];
  const hasAnySection = canViewFinance || canViewSales || canViewInventory;
  const hasAnyData = isReportRangeValid && Boolean(financeData || salesData || stockData);

  const metrics = [];
  if (isReportRangeValid && financeData?.performance) {
    metrics.push({
      id: 'revenue',
      title: 'درآمد ثبت‌شده',
      value: formatMoney(financeData.performance.revenue),
      icon: 'sales',
    });
    metrics.push({
      id: 'profit',
      title: 'سود خالص',
      value: formatMoney(financeData.performance.netProfit),
      icon: 'profit',
    });
  }
  if (isReportRangeValid && salesData) {
    metrics.push({
      id: 'invoices',
      title: 'فاکتورهای فروش',
      value: formatNumber(salesData.invoiceCount || 0, { locale: 'fa-AF' }),
      unit: 'فاکتور',
      icon: 'invoice',
    });
  }
  if (isReportRangeValid && financeData?.cashFlow) {
    metrics.push({
      id: 'cash-in',
      title: 'ورودی نقدی و بانکی',
      value: formatMoney(financeData.cashFlow.inflow),
      icon: 'payment',
    });
  }

  return (
    <div className="dashboard">
      <div className="dashboard-toolbar">
        <div className="dashboard-toolbar-period">
          <label htmlFor="dashboard-period">بازه گزارش</label>
          <select
            id="dashboard-period"
            value={period}
            onChange={(event) => handlePeriodChange(event.target.value)}
          >
            {PERIOD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {period === 'custom' && (
            <div className="dashboard-custom-range">
              <label>
                <span>از تاریخ</span>
                <PersianDatePicker
                  value={customRange.fromDate ? toPersianDate(customRange.fromDate) : ''}
                  onChange={(date) => handleCustomDateChange('fromDate', date)}
                  maxDate={toPersianDate(getTodayGregorianDate())}
                  placeholder="تاریخ شروع"
                />
              </label>
              <label>
                <span>تا تاریخ</span>
                <PersianDatePicker
                  value={customRange.toDate ? toPersianDate(customRange.toDate) : ''}
                  onChange={(date) => handleCustomDateChange('toDate', date)}
                  minDate={customRange.fromDate ? toPersianDate(customRange.fromDate) : undefined}
                  maxDate={toPersianDate(getTodayGregorianDate())}
                  placeholder="تاریخ پایان"
                />
              </label>
              {customRange.fromDate && customRange.toDate && customRange.fromDate > customRange.toDate && (
                <span className="dashboard-range-error" role="alert">تاریخ شروع نباید بعد از تاریخ پایان باشد.</span>
              )}
            </div>
          )}
          <span className="dashboard-range-label">
            {formatPersianDate(filters.fromDate, 'DD MMM YYYY')}
            {' تا '}
            {formatPersianDate(filters.toDate, 'DD MMM YYYY')}
          </span>
        </div>
        <button
          type="button"
          className="dashboard-refresh-button"
          onClick={() => setRefreshKey((value) => value + 1)}
          disabled={isLoading}
        >
          {isLoading ? 'در حال دریافت...' : 'به‌روزرسانی اطلاعات'}
        </button>
      </div>

      {!isReportRangeValid && period === 'custom' && (
        <Alert variant="warning" inline role="alert">
          برای نمایش گزارش، تاریخ شروع و پایان معتبر را انتخاب کن.
        </Alert>
      )}

      {isReportRangeValid && Object.entries(errors).map(([name, message]) => (
        <Alert key={name} variant="danger" inline role="alert">
          خطا در دریافت {ERROR_LABELS[name]}: {message}
        </Alert>
      ))}

      {!hasAnySection && (
        <Alert variant="warning" inline role="status">
          برای نمایش اطلاعات داشبورد، هیچ‌یک از مجوزهای مشاهده مالی، فروش یا موجودی برای حساب کاربری فعال نیست.
        </Alert>
      )}

      {isLoading && !hasAnyData && (
        <Alert variant="info" inline role="status">
          در حال دریافت اطلاعات واقعی از پایگاه داده...
        </Alert>
      )}

      {metrics.length > 0 && (
        <section className="dashboard-metrics" aria-label="شاخص‌های اصلی">
          {metrics.map((item) => (
            <DashboardMetric key={item.id} {...item} />
          ))}
        </section>
      )}

      <div className="dashboard-main-grid">
        {isReportRangeValid && canViewFinance && (
          <section className="dashboard-card dashboard-sales-card">
            <div className="dashboard-card-header">
              <div>
                <h2>روند درآمد ثبت‌شده</h2>
                <p>بر اساس اسناد حسابداری ثبت‌نهایی‌شده در بازه انتخابی</p>
              </div>
              <span className="dashboard-period-label">
                {PERIOD_OPTIONS.find((item) => item.value === period)?.label}
              </span>
            </div>

            {rangeHistory.length > 0 && trendError && <p className="dashboard-chart-error" role="alert">{trendError}</p>}
            {financeData && trendPoints.length > 0 && !(isCustomRange && filters.fromDate > filters.toDate) ? (
              <div className="dashboard-chart-frame" dir="ltr">
                {rangeHistory.length > 0 && (
                  <button type="button" className="dashboard-chart-back" onClick={() => setRangeHistory((previous) => previous.slice(0, -1))}>
                    بازگشت به نمودار قبلی
                  </button>
                )}
                {isTrendLoading && <p className="dashboard-chart-loading" role="status">در حال دریافت جزئیات نمودار...</p>}
                
                <div className="dashboard-chart-context" dir="rtl">
                  {activeRange.groupBy === 'month' ? 'نمای ماهانه' : activeRange.groupBy === 'week' ? 'نمای هفتگی' : 'نمای روزانه'}
                  {rangeHistory.length > 0 ? ' · برای بازگشت Backspace را بزنید' : ''}
                </div>
                {isCustomRange ? (
                  <div className="dashboard-line-chart" role="img" aria-label="نمودار خطی درآمد ثبت‌شده">
                    <svg viewBox={`0 0 ${Math.max(320, trendPoints.length * 58)} 220`} style={{ minWidth: `${Math.max(320, trendPoints.length * 58)}px` }} preserveAspectRatio="none">
                      <polyline
                        points={trendPoints.map((point, index) => {
                          const width = Math.max(320, trendPoints.length * 58);
                          const x = trendPoints.length === 1 ? width / 2 : 18 + index * ((width - 36) / (trendPoints.length - 1));
                          const y = 188 - (Number(point.revenue || 0) / maxRevenue) * 160;
                          return `${x},${y}`;
                        }).join(' ')}
                        fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"
                      />
                      {trendPoints.map((point, index) => {
                        const width = Math.max(320, trendPoints.length * 58);
                        const x = trendPoints.length === 1 ? width / 2 : 18 + index * ((width - 36) / (trendPoints.length - 1));
                        const y = 188 - (Number(point.revenue || 0) / maxRevenue) * 160;
                        const label = activeRange.groupBy === 'month'
                          ? formatPersianDate(point.bucketStart, 'MMM YYYY')
                          : formatPersianDate(point.bucketStart, 'DD MMM');
                        return <g key={point.bucketStart}>
                          <title>{`${formatPersianDate(point.bucketStart, 'DD MMM YYYY')} · ${formatMoney(point.revenue)}`}</title>
                          <circle cx={x} cy={y} r="5" fill="currentColor" />
                          <text x={x} y="211" textAnchor="middle" fontSize="10" fill="currentColor">{label}</text>
                        </g>;
                      })}
                    </svg>
                  </div>
                ) : (
                  <div className="dashboard-chart-scroll">
                    <div className="dashboard-chart-columns" style={{ '--dashboard-chart-columns': trendPoints.length }}>
                      {trendPoints.map((point) => {
                        const revenue = Number(point.revenue || 0);
                        const height = revenue > 0 ? Math.max(2, (revenue / maxRevenue) * 100) : 0;
                        const label = activeRange.groupBy === 'month'
                          ? formatPersianDate(point.bucketStart, 'MMM')
                          : formatPersianDate(point.bucketStart, 'DD MMM');
                        return (
                          <div className="dashboard-chart-column" key={point.bucketStart}>
                            <button
                              type="button"
                              className="dashboard-chart-bar"
                              style={{ height: `${height}%` }}
                              disabled={!canDrillDown}
                              onClick={() => handleDrillDown(point)}
                              aria-label={`${label}، درآمد ${formatMoney(revenue)}، مشاهده جزئیات`}
                              title={`${formatPersianDate(point.bucketStart, 'DD MMM YYYY')}: ${formatMoney(revenue)}`}
                            />
                            <span title={label}>{label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="dashboard-chart-unit" dir="rtl">مبالغ به افغانی</div>
              </div>
            ) : (
              <EmptyState
                title={isLoading ? 'در حال دریافت نمودار...' : 'داده‌ای برای این بازه وجود ندارد.'}
                description="پس از ثبت اسناد حسابداری، روند درآمد در این بخش نمایش داده می‌شود."
              />
            )}
          </section>
        )}

        {isReportRangeValid && financeData?.position && (
          <section className="dashboard-card dashboard-financial-card">
            <div className="dashboard-card-header">
              <div>
                <h2>خلاصه وضعیت مالی</h2>
                <p>مانده‌های واقعی تا پایان بازه انتخابی</p>
              </div>
            </div>
            <div className="dashboard-financial-list">
              {[
                { id: 'cash', title: 'صندوق و بانک', value: financeData.position.cash },
                { id: 'inventory', title: 'ارزش موجودی انبار', value: financeData.position.inventoryValue },
                { id: 'receivables', title: 'مطالبات از مشتریان', value: financeData.position.receivables },
                { id: 'payables', title: 'بدهی به تأمین‌کنندگان', value: financeData.position.payables },
              ].map((item) => (
                <div className="dashboard-financial-item" key={item.id}>
                  <span>{item.title}</span>
                  <strong>
                    {formatNumber(item.value, { locale: 'fa-AF' })}
                    <small>افغانی</small>
                  </strong>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {isReportRangeValid && salesData && (
        <div className="dashboard-bottom-grid">
          <DataTableShell
            title="آخرین فاکتورهای فروش"
            description="آخرین فاکتورهای فروش ثبت‌نهایی‌شده؛ جمع ردیف‌ها پیش از تخفیف سند"
            actions={(
              <span className="dashboard-count-badge">
                {formatNumber(salesData.invoiceCount || 0, { locale: 'fa-AF' })} فاکتور
              </span>
            )}
          >
            <table className="ui-data-table dashboard-table">
              <thead>
                <tr>
                  <th>شماره فاکتور</th>
                  <th>مشتری</th>
                  <th>تاریخ</th>
                  <th>جمع ردیف‌ها پیش از تخفیف</th>
                  <th>وضعیت</th>
                </tr>
              </thead>
              <tbody>
                {(salesData.recentSales || []).map((sale) => (
                  <Fragment key={sale.id}>
                    <tr>
                      <td>
                        <button
                          type="button"
                          className="dashboard-invoice-toggle"
                          aria-expanded={openInvoiceId === sale.id}
                          aria-controls={`dashboard-invoice-${sale.id}`}
                          onClick={() => handleInvoiceToggle(sale)}
                        >
                          {sale.documentNumber}
                        </button>
                      </td>
                      <td>{sale.customerName || 'مشتری عمومی'}</td>
                      <td>{formatPersianDate(sale.documentDate, 'DD MMM YYYY')}</td>
                      <td>{formatInvoiceTotal(sale.totalsByCurrency)}</td>
                      <td><span className="dashboard-status posted">ثبت نهایی</span></td>
                    </tr>
                    {openInvoiceId === sale.id && (
                      <tr className="dashboard-invoice-details-row">
                        <td colSpan={5}>
                          <div id={`dashboard-invoice-${sale.id}`} className="dashboard-invoice-details" role="region" aria-label={`جزئیات فاکتور ${sale.documentNumber}`}>
                            {invoiceDetailsLoading ? (
                              <p role="status">در حال دریافت جزئیات فاکتور...</p>
                            ) : invoiceDetails?.error ? (
                              <p role="alert">{invoiceDetails.error}</p>
                            ) : invoiceDetails?.id === sale.id ? (
                              <>
                                <div className="dashboard-invoice-meta">
                                  <span>مشتری: {invoiceDetails.customerName || 'مشتری عمومی'}</span>
                                  <span>تاریخ: {formatPersianDate(invoiceDetails.documentDate, 'DD MMM YYYY')}</span>
                                  <span>تعداد ردیف: {formatNumber(invoiceDetails.items?.length || 0, { locale: 'fa-AF' })}</span>
                                </div>
                                <div className="dashboard-invoice-items">
                                  {(invoiceDetails.items || []).map((item) => (
                                    <div className="dashboard-invoice-item" key={item.id}>
                                      <span>{item.productName}</span>
                                      <span>{formatQuantity(item.quantity, item.unitSymbol || item.unitName)}</span>
                                      <strong>{formatMoney(item.lineTotal, item.currency?.code)}</strong>
                                    </div>
                                  ))}
                                </div>
                                <div className="dashboard-invoice-total">
                                  <span>جمع فاکتور</span>
                                  <strong>{formatInvoiceTotal(invoiceDetails.totalsByCurrency)}</strong>
                                </div>
                                {invoiceDetails.notes && <p className="dashboard-invoice-notes">یادداشت: {invoiceDetails.notes}</p>}
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                {(salesData.recentSales || []).length === 0 && (
                  <tr>
                    <td colSpan={5}>
                      <EmptyState
                        variant="table"
                        title="فاکتور فروشی در این بازه ثبت نشده است."
                        description="فاکتورهای ثبت‌نهایی‌شده پس از ثبت در این جدول نمایش داده می‌شوند."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </DataTableShell>

          <section className="dashboard-card dashboard-top-products">
            <div className="dashboard-card-header">
              <div>
                <h2>کالاهای پرفروش</h2>
                <p>مقدار خالص فروش پس از کسر برگشت از فروش</p>
              </div>
            </div>
            {topProducts.length > 0 ? (
              <div className="dashboard-products-list">
                {topProducts.map((product) => {
                  const maxQuantity = Math.max(
                    1,
                    ...topProducts.map((item) => Number(item.soldQuantity || 0))
                  );
                  const percentage = Math.max(
                    2,
                    (Number(product.soldQuantity || 0) / maxQuantity) * 100
                  );
                  return (
                    <div className="dashboard-product-item" key={`${product.id}-${product.code}`}>
                      <div className="dashboard-product-info">
                        <span>{product.name}</span>
                        <strong>
                          {formatQuantity(product.soldQuantity, product.unitSymbol || product.unitName)}
                        </strong>
                      </div>
                      <div className="dashboard-progress">
                        <span style={{ width: `${percentage}%` }}></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                title="فروش کالایی در این بازه ثبت نشده است."
                description="این بخش از اقلام فاکتورهای فروش ثبت‌نهایی‌شده تغذیه می‌شود."
              />
            )}
            <p className="dashboard-data-note">
              مقدارها بر اساس واحد پایه کالا و پس از کسر برگشت‌های ثبت‌نهایی‌شده محاسبه شده‌اند.
            </p>
          </section>
        </div>
      )}

      {isReportRangeValid && stockData && (
        <section className="dashboard-card dashboard-stock-card">
          <div className="dashboard-card-header">
            <div>
              <h2>کالاهای بدون موجودی</h2>
              <p>کالاهای فعال که موجودی ثبت‌شده آن‌ها صفر یا منفی است</p>
            </div>
            <span className="dashboard-warning-badge">
              {formatNumber(zeroStockProducts.length, { locale: 'fa-AF' })} کالا
            </span>
          </div>
          {zeroStockProducts.length > 0 ? (
            <div className="dashboard-stock-list">
              {zeroStockProducts.slice(0, 8).map((product) => (
                <div className="dashboard-stock-item" key={product.id}>
                  <div className="dashboard-stock-name">
                    <strong>{product.name}</strong>
                    <span>{product.code}{product.categoryName ? ` · ${product.categoryName}` : ''}</span>
                  </div>
                  <div className="dashboard-stock-quantity">
                    <span>
                      موجودی فعلی:
                      {' '}
                      <strong>{formatQuantity(product.stock, product.unitSymbol || product.unitName)}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              title="در حال حاضر کالای فعالی با موجودی صفر یا منفی وجود ندارد."
              description="موجودی‌ها از گردش اسناد ثبت‌نهایی‌شده انبار محاسبه شده‌اند."
            />
          )}
          <p className="dashboard-data-note">
            در ساختار فعلی کالا حداقل موجودی قابل تنظیم تعریف نشده است؛ بنابراین این فهرست فقط کالاهای بدون موجودی را نشان می‌دهد.
          </p>
        </section>
      )}

      {isReportRangeValid && !isLoading && hasAnySection && !hasAnyData && Object.keys(errors).length === 0 && (
        <EmptyState
          title="هنوز داده‌ای برای نمایش وجود ندارد."
          description="با ثبت فاکتورهای فروش، اسناد انبار و رویدادهای حسابداری، اطلاعات واقعی در داشبورد ظاهر می‌شوند."
        />
      )}
    </div>
  );
}

export default Dashboard;
