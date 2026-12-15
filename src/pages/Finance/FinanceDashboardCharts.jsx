
import { useMemo } from 'react';
import './finance-dashboard-charts.css';

function formatValue(value) {
  const amount = Number(value || 0);
  if (Math.abs(amount) >= 1_000_000) {
    return `${(amount / 1_000_000).toLocaleString('fa-AF', { maximumFractionDigits: 1 })} م`;
  }
  if (Math.abs(amount) >= 1_000) {
    return `${(amount / 1_000).toLocaleString('fa-AF', { maximumFractionDigits: 1 })} ه`;
  }
  return amount.toLocaleString('fa-AF', { maximumFractionDigits: 0 });
}

function makeLine(values, maxValue) {
  const width = 640;
  const height = 220;
  const padding = 22;
  const usableWidth = width - padding * 2;
  const usableHeight = height - padding * 2;

  if (!values.length) return '';

  return values.map((value, index) => {
    const x = padding + (values.length === 1
      ? usableWidth / 2
      : (index / (values.length - 1)) * usableWidth);
    const y = height - padding - ((Number(value || 0) / maxValue) * usableHeight);
    return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
  }).join(' ');
}

function ChartPanel({ title, description, children, legend }) {
  return (
    <section className="finance-chart-panel">
      <header className="finance-chart-panel__header">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <div className="finance-chart-legend">
          {legend.map((item) => (
            <span key={item.label}>
              <i className={`finance-chart-legend__dot finance-chart-legend__dot--${item.color}`} />
              {item.label}
            </span>
          ))}
        </div>
      </header>
      {children}
    </section>
  );
}

function TrendChart({ points, series }) {
  const maxValue = Math.max(
    1,
    ...points.flatMap((point) => series.map((item) => Number(point[item.key] || 0)))
  );

  return (
    <svg className="finance-chart" viewBox="0 0 640 250" role="img" aria-label="نمودار روند درآمد و هزینه">
      {[0, 1, 2, 3].map((line) => {
        const y = 22 + (line * 68);
        return <line key={line} x1="22" x2="618" y1={y} y2={y} className="finance-chart__grid-line" />;
      })}
      {series.map((item) => (
        <path
          key={item.key}
          d={makeLine(points.map((point) => point[item.key]), maxValue)}
          className={`finance-chart__line finance-chart__line--${item.color}`}
        />
      ))}
      {points.map((point, index) => {
        const x = 22 + (points.length === 1 ? 298 : (index / (points.length - 1)) * 596);
        return (
          <text key={`${point.label}-${index}`} x={x} y="244" textAnchor="middle" className="finance-chart__axis-label">
            {point.label}
          </text>
        );
      })}
    </svg>
  );
}

function BarChart({ points }) {
  const maxValue = Math.max(
    1,
    ...points.flatMap((point) => [
      Number(point.cashInflow || 0),
      Number(point.cashOutflow || 0),
    ])
  );

  return (
    <div className="finance-cash-chart">
      {points.map((point, index) => (
        <div className="finance-cash-chart__group" key={`${point.label}-${index}`}>
          <div className="finance-cash-chart__bars">
            <span
              className="finance-cash-chart__bar finance-cash-chart__bar--in"
              style={{ height: `${Math.max(2, (Number(point.cashInflow || 0) / maxValue) * 100)}%` }}
              title={`ورودی: ${formatValue(point.cashInflow)}`}
            />
            <span
              className="finance-cash-chart__bar finance-cash-chart__bar--out"
              style={{ height: `${Math.max(2, (Number(point.cashOutflow || 0) / maxValue) * 100)}%` }}
              title={`خروجی: ${formatValue(point.cashOutflow)}`}
            />
          </div>
          <span className="finance-cash-chart__label">{point.label}</span>
        </div>
      ))}
    </div>
  );
}

export default function FinanceDashboardCharts({ data }) {
  const points = useMemo(() => data?.points || [], [data]);

  const trendSeries = [
    { key: 'revenue', label: 'درآمد', color: 'income' },
    { key: 'expenses', label: 'هزینه', color: 'expense' },
    { key: 'netProfit', label: 'سود خالص', color: 'profit' },
  ];

  if (!points.length) {
    return (
      <div className="finance-chart-empty">
        برای این بازه هنوز داده‌ای جهت رسم نمودار وجود ندارد.
      </div>
    );
  }

  return (
    <div className="finance-dashboard-charts">
      <ChartPanel
        title="روند درآمد، هزینه و سود"
        description="مقایسه عملکرد مالی در طول بازه انتخاب‌شده"
        legend={trendSeries.map((item) => ({ label: item.label, color: item.color }))}
      >
        <TrendChart points={points} series={trendSeries} />
      </ChartPanel>

      <ChartPanel
        title="گردش پول در صندوق و بانک"
        description="مقایسه مجموع دریافت‌ها و پرداخت‌ها؛ انتقال داخلی حذف شده است."
        legend={[
          { label: 'ورودی پول', color: 'income' },
          { label: 'خروجی پول', color: 'expense' },
        ]}
      >
        <BarChart points={points} />
      </ChartPanel>
    </div>
  );
}
