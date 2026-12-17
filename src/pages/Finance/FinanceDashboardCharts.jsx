import { useMemo } from 'react';
import { formatPersianDate } from '../../utils/dateUtils';
import './finance-unified.css';

function compact(value) {
  const number = Number(value || 0);
  return new Intl.NumberFormat('fa-AF', {
    notation: Math.abs(number) >= 1_000_000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(number);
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
                {item.label}
              </span>
            ))}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

function TrendChart({ points }) {
  const width = 660;
  const height = 250;
  const left = 34;
  const right = 18;
  const top = 18;
  const bottom = 40;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  const values = points.flatMap((point) => [
    Number(point.revenue || 0),
    Number(point.expenses || 0),
    Number(point.netProfit || 0),
  ]);
  const minValue = Math.min(0, ...values);
  const maxValue = Math.max(1, ...values);
  const span = Math.max(1, maxValue - minValue);

  function getPoint(value, index) {
    const x = left + (points.length <= 1 ? plotWidth / 2 : (index / (points.length - 1)) * plotWidth);
    const y = top + ((maxValue - Number(value || 0)) / span) * plotHeight;
    return { x, y };
  }

  function buildPath(key) {
    return points.map((point, index) => {
      const current = getPoint(point[key], index);
      return (index === 0 ? 'M ' : 'L ') + current.x + ' ' + current.y;
    }).join(' ');
  }

  const zeroY = top + (maxValue / span) * plotHeight;
  const labelIndexes = points.length <= 6
    ? points.map((_, index) => index)
    : [0, Math.floor((points.length - 1) / 4), Math.floor((points.length - 1) / 2), Math.floor(3 * (points.length - 1) / 4), points.length - 1];

  return (
    <svg className="finance-unified__trend-chart" viewBox={'0 0 ' + width + ' ' + height} role="img" aria-label="روند درآمد، هزینه و سود خالص در بازه انتخابی">
      {[0, 1, 2, 3].map((line) => {
        const y = top + (line / 3) * plotHeight;
        return <line key={line} x1={left} x2={width - right} y1={y} y2={y} className="finance-unified__grid-line"/>;
      })}
      <line x1={left} x2={width - right} y1={zeroY} y2={zeroY} className="finance-unified__zero-line"/>
      <path d={buildPath('revenue')} className="finance-unified__line finance-unified__line--revenue"/>
      <path d={buildPath('expenses')} className="finance-unified__line finance-unified__line--expenses"/>
      <path d={buildPath('netProfit')} className="finance-unified__line finance-unified__line--profit"/>
      {points.map((point, index) => {
        const p = getPoint(point.netProfit, index);
        return <circle key={point.bucketStart + '-' + index} cx={p.x} cy={p.y} r="3.5" className="finance-unified__point">
          <title>{formatPersianDate(point.bucketStart, 'DD MMMM YYYY') + ' · سود خالص: ' + compact(point.netProfit)}</title>
        </circle>;
      })}
      {labelIndexes.map((index) => {
        const point = points[index];
        const p = getPoint(0, index);
        return <text key={point.bucketStart + '-label'} x={p.x} y={height - 10} textAnchor="middle" className="finance-unified__axis-label">
          {formatPersianDate(point.bucketStart, 'DD MMM')}
        </text>;
      })}
    </svg>
  );
}

function CashFlowChart({ points }) {
  const maxValue = Math.max(1, ...points.flatMap((point) => [
    Number(point.cashInflow || 0),
    Number(point.cashOutflow || 0),
  ]));
  const visible = points.length > 14
    ? points.filter((_, index) => index % Math.ceil(points.length / 14) === 0 || index === points.length - 1)
    : points;

  if (!visible.length) {
    return <div className="finance-unified__chart-empty">در این بازه گردش پولی ثبت نشده است.</div>;
  }

  return (
    <div className="finance-unified__cash-bars">
      {visible.map((point, index) => (
        <div className="finance-unified__cash-group" key={point.bucketStart + '-' + index}>
          <div className="finance-unified__cash-bar-pair">
            <span
              className="finance-unified__cash-bar finance-unified__cash-bar--in"
              style={{ height: Math.max(2, Number(point.cashInflow || 0) / maxValue * 100) + '%' }}
              title={'ورودی: ' + compact(point.cashInflow)}
            />
            <span
              className="finance-unified__cash-bar finance-unified__cash-bar--out"
              style={{ height: Math.max(2, Number(point.cashOutflow || 0) / maxValue * 100) + '%' }}
              title={'خروجی: ' + compact(point.cashOutflow)}
            />
          </div>
          <span className="finance-unified__cash-label">{formatPersianDate(point.bucketStart, 'DD MMM')}</span>
        </div>
      ))}
    </div>
  );
}

function AssetComposition({ position }) {
  const rows = [
    { label: 'پول موجود', value: position?.cash || 0, tone: 'cash' },
    { label: 'طلب مشتریان', value: position?.receivables || 0, tone: 'receivable' },
    { label: 'موجودی کالا', value: position?.inventoryValue || 0, tone: 'inventory' },
    { label: 'قرض‌های داده‌شده', value: position?.lentLoans || 0, tone: 'loan' },
    { label: 'پیش‌پرداخت تأمین‌کنندگان', value: position?.supplierAdvances || 0, tone: 'advance' },
  ];
  const maxValue = Math.max(1, ...rows.map((row) => Math.max(0, Number(row.value))));

  return (
    <div className="finance-unified__composition">
      {rows.map((row) => (
        <div className="finance-unified__composition-row" key={row.label}>
          <div><span>{row.label}</span><strong>{compact(row.value)}</strong></div>
          <div className="finance-unified__composition-track">
            <span
              className={'finance-unified__composition-fill finance-unified__composition-fill--' + row.tone}
              style={{ width: Math.max(0, Number(row.value)) / maxValue * 100 + '%' }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function FinanceDashboardCharts({ data }) {
  const points = useMemo(() => (data?.trends?.points || []).slice(), [data]);
  const position = data?.position || {};

  if (!data) return <div className="finance-unified__chart-empty">داده‌ای برای رسم نمودار وجود ندارد.</div>;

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
        {points.length ? <TrendChart points={points}/> : <div className="finance-unified__chart-empty">برای این بازه داده‌ای جهت رسم نمودار وجود ندارد.</div>}
      </ChartPanel>

      <ChartPanel
        title="گردش وجوه نقد"
        description="ورودی و خروجی صندوق و بانک؛ انتقال داخلی بین صندوق‌ها حذف شده است."
        legend={[
          { label: 'ورودی پول', tone: 'revenue' },
          { label: 'خروجی پول', tone: 'expenses' },
        ]}
      >
        <CashFlowChart points={points}/>
      </ChartPanel>

      <ChartPanel
        title="ترکیب دارایی‌های مهم"
        description="مانده اقلام منتخب دارایی در پایان بازه"
      >
        <AssetComposition position={position}/>
      </ChartPanel>
    </div>
  );
}
