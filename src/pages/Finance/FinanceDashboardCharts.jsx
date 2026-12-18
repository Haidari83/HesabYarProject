import { useMemo, useState } from 'react';
import { formatPersianDate } from '../../utils/dateUtils';
import './finance-unified.css';

const CHART_WIDTH = 900;
const CHART_HEIGHT = 350;
const CHART_MARGIN = { top: 34, right: 28, bottom: 52, left: 132 };
const CHART_PLOT_WIDTH = CHART_WIDTH - CHART_MARGIN.left - CHART_MARGIN.right;
const CHART_PLOT_HEIGHT = CHART_HEIGHT - CHART_MARGIN.top - CHART_MARGIN.bottom;

function formatNumber(value, maximumFractionDigits = 1) {
  return new Intl.NumberFormat('fa-AF', {
    maximumFractionDigits,
    minimumFractionDigits: 0,
  }).format(Number(value || 0));
}

function formatMoney(value, currencyLabel) {
  return formatNumber(value, 2) + ' ' + currencyLabel;
}

function formatAxisValue(value) {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000_000_000) return formatNumber(value / 1_000_000_000_000, 1) + ' تریلیون';
  if (absolute >= 1_000_000_000) return formatNumber(value / 1_000_000_000, 1) + ' میلیارد';
  if (absolute >= 1_000_000) return formatNumber(value / 1_000_000, 1) + ' میلیون';
  if (absolute >= 1_000) return formatNumber(value / 1_000, 1) + ' هزار';
  return formatNumber(value, 0);
}

function getNiceScale(values) {
  const finiteValues = values.map(Number).filter(Number.isFinite);
  const minimum = finiteValues.reduce((current, value) => Math.min(current, value), 0);
  const maximum = finiteValues.reduce((current, value) => Math.max(current, value), 0);
  const rawRange = maximum - minimum || 1;
  const roughStep = rawRange / 5;
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalizedStep = roughStep / magnitude;
  const niceStep = (normalizedStep <= 1 ? 1
    : normalizedStep <= 2 ? 2
      : normalizedStep <= 2.5 ? 2.5
        : normalizedStep <= 5 ? 5 : 10) * magnitude;
  const min = Math.floor(minimum / niceStep) * niceStep;
  let max = Math.ceil(maximum / niceStep) * niceStep;
  if (max <= min) max = min + niceStep;
  const ticks = [];
  for (let value = min; value <= max + niceStep * 0.0001 && ticks.length < 8; value += niceStep) {
    ticks.push(Math.abs(value) < niceStep * 0.000001 ? 0 : value);
  }
  return { min, max, ticks };
}

function getDateLabel(value, format = 'DD MMM') {
  return value ? formatPersianDate(value, format) : '—';
}

function ChartPanel({ title, description, legend, children }) {
  return (
    <section className="finance-unified__chart-panel">
      <div className="finance-unified__chart-heading">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        {legend?.length > 0 && (
          <div className="finance-unified__legend">
            {legend.map((item) => (
              <span key={item.label}>
                <i className={'finance-unified__legend-dot finance-unified__legend-dot--' + item.tone}/>
                <span>{item.label}{item.value ? ': ' + item.value : ''}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

function LineChart({ points, series, currencyLabel, ariaLabel }) {
  const [activeIndex, setActiveIndex] = useState(null);
  const values = points.flatMap((point) => series.map((item) => Number(point[item.key] || 0)));
  const scale = getNiceScale(values);
  const xAt = (index) => CHART_MARGIN.left + (
    points.length <= 1 ? CHART_PLOT_WIDTH / 2 : (index / (points.length - 1)) * CHART_PLOT_WIDTH
  );
  const yAt = (value) => CHART_MARGIN.top + (
    (scale.max - Number(value || 0)) / (scale.max - scale.min || 1)
  ) * CHART_PLOT_HEIGHT;
  const labelIndexes = points.length <= 7
    ? points.map((point, index) => index)
    : Array.from({ length: 7 }, (_, index) => Math.round(index * (points.length - 1) / 6));
  const activePoint = activeIndex === null ? null : points[activeIndex];

  return (
    <div className="finance-unified__line-chart" dir="ltr">
      {activePoint && (
        <div className="finance-unified__chart-tooltip" role="status" aria-live="polite" dir="rtl">
          <strong>{getDateLabel(activePoint.bucketStart, 'DD MMMM YYYY')}</strong>
          {series.map((item) => (
            <span key={item.key}>
              <i className={'finance-unified__legend-dot finance-unified__legend-dot--' + item.tone}/>
              {item.label}: {formatMoney(activePoint[item.key], currencyLabel)}
            </span>
          ))}
        </div>
      )}
      <svg
        className="finance-unified__trend-chart"
        viewBox={'0 0 ' + CHART_WIDTH + ' ' + CHART_HEIGHT}
        role="group"
        aria-label={ariaLabel}
        onMouseLeave={() => setActiveIndex(null)}
      >
        <text x={CHART_MARGIN.left} y="19" className="finance-unified__axis-unit" textAnchor="start">
          {currencyLabel}
        </text>
        {scale.ticks.map((tick) => {
          const y = yAt(tick);
          return (
            <g key={String(tick)}>
              <line
                x1={CHART_MARGIN.left}
                x2={CHART_WIDTH - CHART_MARGIN.right}
                y1={y}
                y2={y}
                className={tick === 0 ? 'finance-unified__zero-line' : 'finance-unified__grid-line'}
              />
              <text
                x={CHART_MARGIN.left - 12}
                y={y + 4}
                textAnchor="end"
                className="finance-unified__y-axis-label"
              >
                {formatAxisValue(tick)}
              </text>
            </g>
          );
        })}
        <line
          x1={CHART_MARGIN.left}
          x2={CHART_MARGIN.left}
          y1={CHART_MARGIN.top}
          y2={CHART_HEIGHT - CHART_MARGIN.bottom}
          className="finance-unified__axis-line"
        />
        {series.map((item) => {
          const path = points.map((point, index) => (
            (index === 0 ? 'M ' : 'L ') + xAt(index) + ' ' + yAt(point[item.key])
          )).join(' ');
          return (
            <path
              key={item.key}
              d={path}
              className={'finance-unified__line finance-unified__line--' + item.tone}
            />
          );
        })}
        {points.map((point, index) => {
          const x = xAt(index);
          const label = getDateLabel(point.bucketStart, 'DD MMMM YYYY');
          const accessibleValues = series.map((item) => (
            item.label + ': ' + formatMoney(point[item.key], currencyLabel)
          )).join('؛ ');
          return (
            <g
              key={point.bucketStart + '-' + index}
              className="finance-unified__chart-point-group"
              tabIndex="0"
              role="group"
              aria-label={label + '؛ ' + accessibleValues}
              onMouseEnter={() => setActiveIndex(index)}
              onFocus={() => setActiveIndex(index)}
              onBlur={() => setActiveIndex(null)}
            >
              <rect
                x={x - Math.max(12, CHART_PLOT_WIDTH / Math.max(points.length, 1) / 2)}
                y={CHART_MARGIN.top}
                width={Math.max(24, CHART_PLOT_WIDTH / Math.max(points.length, 1))}
                height={CHART_PLOT_HEIGHT}
                fill="transparent"
              />
              {series.map((item) => (
                <circle
                  key={item.key}
                  cx={x}
                  cy={yAt(point[item.key])}
                  r={activeIndex === index ? 5 : 3.5}
                  className={'finance-unified__point finance-unified__point--' + item.tone}
                />
              ))}
              <title>{label + '؛ ' + accessibleValues}</title>
            </g>
          );
        })}
        {labelIndexes.map((index) => (
          <text
            key={points[index].bucketStart + '-label'}
            x={xAt(index)}
            y={CHART_HEIGHT - 17}
            textAnchor="middle"
            className="finance-unified__x-axis-label"
          >
            {getDateLabel(points[index].bucketStart, 'DD MMM')}
          </text>
        ))}
      </svg>
    </div>
  );
}

function AssetComposition({ position, currencyLabel }) {
  const rows = [
    { label: 'پول موجود', value: position?.cash || 0, tone: 'cash' },
    { label: 'طلب مشتریان', value: position?.receivables || 0, tone: 'receivable' },
    { label: 'موجودی کالا', value: position?.inventoryValue || 0, tone: 'inventory' },
    { label: 'قرض‌های داده‌شده', value: position?.lentLoans || 0, tone: 'loan' },
    { label: 'پیش‌پرداخت تأمین‌کنندگان', value: position?.supplierAdvances || 0, tone: 'advance' },
  ];
  const maxValue = Math.max(1, ...rows.map((row) => Math.max(0, Number(row.value))));

  return (
    <div className="finance-unified__composition" dir="ltr">
      {rows.map((row) => {
        const value = Number(row.value || 0);
        const width = Math.max(0, value) / maxValue * 100;
        const formattedValue = formatMoney(value, currencyLabel);
        return (
          <div className="finance-unified__composition-row" key={row.label}>
            <div className="finance-unified__composition-label" dir="rtl">
              <span>{row.label}</span>
              <strong>{formattedValue}</strong>
            </div>
            <div
              className="finance-unified__composition-track"
              role="img"
              aria-label={row.label + ': ' + formattedValue}
              title={row.label + ': ' + formattedValue}
              dir="ltr"
            >
              <span
                className={'finance-unified__composition-fill finance-unified__composition-fill--' + row.tone}
                style={{ width: width + '%' }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function FinanceDashboardCharts({ data }) {
  const points = useMemo(() => {
    const source = Array.isArray(data?.trends?.points) ? data.trends.points : [];
    return source.map((point) => {
      const revenue = Number(point.revenue || 0);
      const expenses = Number(point.expenses || 0);
      return {
        ...point,
        revenue,
        expenses,
        netProfit: revenue - expenses,
        cashInflow: Number(point.cashInflow || 0),
        cashOutflow: Number(point.cashOutflow || 0),
      };
    });
  }, [data]);
  const position = data?.position || {};
  const currencyLabel = data?.baseCurrencyCode === 'AFN' || !data?.baseCurrencyCode
    ? 'افغانی'
    : data.baseCurrencyCode;

  if (!data) return <div className="finance-unified__chart-empty">داده‌ای برای رسم نمودار وجود ندارد.</div>;

  const assetRows = [
    { label: 'پول موجود', value: position.cash || 0, tone: 'cash' },
    { label: 'طلب مشتریان', value: position.receivables || 0, tone: 'receivable' },
    { label: 'موجودی کالا', value: position.inventoryValue || 0, tone: 'inventory' },
    { label: 'قرض‌های داده‌شده', value: position.lentLoans || 0, tone: 'loan' },
    { label: 'پیش‌پرداخت تأمین‌کنندگان', value: position.supplierAdvances || 0, tone: 'advance' },
  ];

  return (
    <div className="finance-unified__charts">
      <ChartPanel
        title="روند درآمد، هزینه و سود خالص"
        description="عملکرد طی بازه انتخاب‌شده؛ مبالغ بر اساس ارز مبنای حساب‌یار"
        legend={[
          { label: 'درآمد', tone: 'revenue' },
          { label: 'هزینه', tone: 'expenses' },
          { label: 'سود خالص', tone: 'profit' },
        ]}
      >
        {points.length ? (
          <LineChart
            points={points}
            currencyLabel={currencyLabel}
            ariaLabel="روند درآمد، هزینه و سود خالص؛ محور عمودی بر حسب افغانی"
            series={[
              { key: 'revenue', label: 'درآمد', tone: 'revenue' },
              { key: 'expenses', label: 'هزینه', tone: 'expenses' },
              { key: 'netProfit', label: 'سود خالص', tone: 'profit' },
            ]}
          />
        ) : <div className="finance-unified__chart-empty">برای این بازه داده‌ای جهت رسم نمودار وجود ندارد.</div>}
      </ChartPanel>

      <ChartPanel
        title="گردش وجوه نقد"
        description="ورودی و خروجی صندوق و بانک؛ انتقال داخلی بین صندوق‌ها حذف شده است."
        legend={[
          { label: 'ورودی پول', tone: 'revenue' },
          { label: 'خروجی پول', tone: 'expenses' },
        ]}
      >
        {points.length ? (
          <LineChart
            points={points}
            currencyLabel={currencyLabel}
            ariaLabel="گردش وجوه نقد؛ نمودار خطی ورودی و خروجی بر حسب افغانی"
            series={[
              { key: 'cashInflow', label: 'ورودی پول', tone: 'revenue' },
              { key: 'cashOutflow', label: 'خروجی پول', tone: 'expenses' },
            ]}
          />
        ) : <div className="finance-unified__chart-empty">در این بازه گردش پولی ثبت نشده است.</div>}
      </ChartPanel>

      <ChartPanel
        title="ترکیب دارایی‌های مهم"
        description="مانده اقلام منتخب دارایی در پایان بازه؛ مبالغ به افغانی"
        legend={assetRows.map((row) => ({
          label: row.label,
          value: formatMoney(row.value, currencyLabel),
          tone: row.tone,
        }))}
      >
        <AssetComposition position={position} currencyLabel={currencyLabel}/>
      </ChartPanel>
    </div>
  );
}
