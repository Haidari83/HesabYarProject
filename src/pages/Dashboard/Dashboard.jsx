import { useEffect, useMemo, useState } from 'react';

import Alert from '../../components/ui/Alert';
import DataTableShell from '../../components/ui/DataTableShell';
import EmptyState from '../../components/ui/EmptyState';
import { hasPermission } from '../../routes/pageRegistry';
import { formatNumber } from '../../utils/numberFormat';
import {
  formatPersianDate,
  getTodayGregorianDate,
} from '../../utils/dateUtils';
import './dashboard.css';

const PERIOD_OPTIONS = [
  { value: 'week', label: 'هفته جاری' },
  { value: 'month', label: 'ماه جاری' },
  { value: 'year', label: 'سال جاری' },
];

const ERROR_LABELS = {
  finance: 'اطلاعات مالی',
  sales: 'اطلاعات فروش',
  inventory: 'اطلاعات انبار',
};

function getDashboardPeriodFilters(period, today = getTodayGregorianDate()) {
  const [year, month, day] = today.split('-').map(Number);
  let fromDate;
  let groupBy = 'day';

  if (period === 'week') {
    const start = new Date(Date.UTC(year, month - 1, day));
    const daysSinceSaturday = (start.getUTCDay() + 1) % 7;
    start.setUTCDate(start.getUTCDate() - daysSinceSaturday);
    fromDate = start.toISOString().slice(0, 10);
  } else if (period === 'year') {
    fromDate = `${year}-01-01`;
    groupBy = 'month';
  } else {
    fromDate = `${year}-${String(month).padStart(2, '0')}-01`;
  }

  return { fromDate, toDate: today, groupBy };
}

function formatMoney(value, currencyCode = 'AFN') {
  return `${formatNumber(value, { locale: 'fa-AF' })} ${currencyCode}`;
}

function formatInvoiceTotal(totals = []) {
  if (!Array.isArray(totals) || totals.length === 0) return '—';
  return totals.map((item) => (
    `${formatNumber(item.totalAmount, { locale: 'fa-AF' })} ${item.currencySymbol || item.currencyCode}`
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
  const [refreshKey, setRefreshKey] = useState(0);
  const [financeData, setFinanceData] = useState(null);
  const [salesData, setSalesData] = useState(null);
  const [stockData, setStockData] = useState(null);
  const [errors, setErrors] = useState({});
  const [isLoading, setIsLoading] = useState(true);

  const filters = useMemo(
    () => getDashboardPeriodFilters(period),
    [period]
  );

  useEffect(() => {
    let isCurrent = true;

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
  ]);

  const currencyCode = financeData?.baseCurrencyCode || 'AFN';
  const trendPoints = financeData?.trends?.points || [];
  const maxRevenue = Math.max(
    1,
    ...trendPoints.map((point) => Number(point.revenue || 0))
  );
  const zeroStockProducts = (stockData?.products || []).filter(
    (product) => product.isActive && Number(product.stock) <= 0
  );
  const topProducts = salesData?.topProducts || [];
  const hasAnySection = canViewFinance || canViewSales || canViewInventory;
  const hasAnyData = Boolean(financeData || salesData || stockData);

  const metrics = [];
  if (financeData?.performance) {
    metrics.push({
      id: 'revenue',
      title: 'درآمد ثبت‌شده',
      value: formatMoney(financeData.performance.revenue, currencyCode),
      icon: 'sales',
    });
    metrics.push({
      id: 'profit',
      title: 'سود خالص',
      value: formatMoney(financeData.performance.netProfit, currencyCode),
      icon: 'profit',
    });
  }
  if (salesData) {
    metrics.push({
      id: 'invoices',
      title: 'فاکتورهای فروش',
      value: formatNumber(salesData.invoiceCount || 0, { locale: 'fa-AF' }),
      unit: 'فاکتور',
      icon: 'invoice',
    });
  }
  if (financeData?.cashFlow) {
    metrics.push({
      id: 'cash-in',
      title: 'ورودی نقدی و بانکی',
      value: formatMoney(financeData.cashFlow.inflow, currencyCode),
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
            onChange={(event) => setPeriod(event.target.value)}
          >
            {PERIOD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <span>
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

      {Object.entries(errors).map(([name, message]) => (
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
        {canViewFinance && (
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

            {financeData && trendPoints.length > 0 ? (
              <div className="dashboard-chart">
                <div className="dashboard-chart-values" aria-hidden="true">
                  <span>{formatNumber(maxRevenue, { locale: 'fa-AF' })}</span>
                  <span>{formatNumber(maxRevenue * 0.66, { locale: 'fa-AF' })}</span>
                  <span>{formatNumber(maxRevenue * 0.33, { locale: 'fa-AF' })}</span>
                  <span>۰</span>
                </div>
                <div className="dashboard-chart-content">
                  <div className="dashboard-chart-grid">
                    <span></span><span></span><span></span><span></span>
                  </div>
                  <div className="dashboard-chart-columns">
                    {trendPoints.map((point) => {
                      const revenue = Number(point.revenue || 0);
                      const height = revenue > 0
                        ? Math.max(2, (revenue / maxRevenue) * 100)
                        : 0;
                      return (
                        <div className="dashboard-chart-column" key={point.bucketStart}>
                          <div
                            className="dashboard-chart-bar"
                            style={{ height: `${height}%` }}
                            title={`${formatPersianDate(point.bucketStart, 'DD MMM YYYY')}: ${formatMoney(revenue, currencyCode)}`}
                          ></div>
                          <span>{formatPersianDate(point.bucketStart, 'DD MMM')}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <EmptyState
                title={isLoading ? 'در حال دریافت نمودار...' : 'داده‌ای برای این بازه وجود ندارد.'}
                description="پس از ثبت اسناد حسابداری، روند درآمد در این بخش نمایش داده می‌شود."
              />
            )}
          </section>
        )}

        {financeData?.position && (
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
                    <small>{currencyCode}</small>
                  </strong>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {salesData && (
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
                  <tr key={sale.id}>
                    <td>{sale.documentNumber}</td>
                    <td>{sale.customerName || 'مشتری عمومی'}</td>
                    <td>{formatPersianDate(sale.documentDate, 'DD MMM YYYY')}</td>
                    <td>{formatInvoiceTotal(sale.totalsByCurrency)}</td>
                    <td>
                      <span className="dashboard-status posted">ثبت نهایی</span>
                    </td>
                  </tr>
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
                <p>مجموع مقدار ثبت‌شده در فاکتورهای فروش</p>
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
              مقدارها بر اساس واحد پایه کالا هستند و برگشت فروش از این جمع کسر نشده است.
            </p>
          </section>
        </div>
      )}

      {stockData && (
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

      {!isLoading && hasAnySection && !hasAnyData && Object.keys(errors).length === 0 && (
        <EmptyState
          title="هنوز داده‌ای برای نمایش وجود ندارد."
          description="با ثبت فاکتورهای فروش، اسناد انبار و رویدادهای حسابداری، اطلاعات واقعی در داشبورد ظاهر می‌شوند."
        />
      )}
    </div>
  );
}

export default Dashboard;
