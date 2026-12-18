// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import FinanceDashboardCharts from '../../src/pages/Finance/FinanceDashboardCharts';

afterEach(cleanup);

function makeDashboard(overrides = {}) {
  return {
    baseCurrencyCode: 'AFN',
    position: {
      cash: 1250000,
      receivables: 450000,
      inventoryValue: 825000,
      lentLoans: 150000,
      supplierAdvances: 75000,
    },
    trends: {
      points: [
        {
          bucketStart: '2026-01-01',
          revenue: 1000000,
          expenses: 400000,
          netProfit: 9999999,
          cashInflow: 1200000,
          cashOutflow: 250000,
        },
        {
          bucketStart: '2026-01-08',
          revenue: 850000,
          expenses: 500000,
          netProfit: -9999999,
          cashInflow: 900000,
          cashOutflow: 350000,
        },
      ],
    },
    ...overrides,
  };
}

describe('FinanceDashboardCharts', () => {
  it('renders all three charts with readable vertical axes and the AFN unit', () => {
    const { container } = render(<FinanceDashboardCharts data={makeDashboard()}/>);

    expect(screen.getByRole('heading', { name: 'روند درآمد، هزینه و سود خالص' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'گردش وجوه نقد' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'ترکیب دارایی‌های مهم' })).toBeInTheDocument();
    expect(container.querySelectorAll('.finance-unified__y-axis-label').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.finance-unified__axis-unit')).toHaveLength(2);
    expect(screen.getAllByText('افغانی').length).toBeGreaterThanOrEqual(2);
  });

  it('keeps cash-flow and asset-composition visual direction explicitly left-to-right', () => {
    const { container } = render(<FinanceDashboardCharts data={makeDashboard()}/>);
    const cashFlowChart = screen.getByRole('group', {
      name: 'گردش وجوه نقد؛ نمودار خطی ورودی و خروجی بر حسب افغانی',
    });
    const cashFlowWrapper = cashFlowChart.closest('.finance-unified__line-chart');
    const composition = container.querySelector('.finance-unified__composition');

    expect(cashFlowWrapper).toHaveAttribute('dir', 'ltr');
    expect(composition).toHaveAttribute('dir', 'ltr');
    expect(composition.querySelectorAll('.finance-unified__composition-track')).toHaveLength(5);
    expect(container.querySelector('.finance-unified__cash-bars')).not.toBeInTheDocument();
  });

  it('draws two cash-flow lines and three performance lines', () => {
    const { container } = render(<FinanceDashboardCharts data={makeDashboard()}/>);
    const charts = container.querySelectorAll('.finance-unified__trend-chart');

    expect(charts).toHaveLength(2);
    expect(charts[0].querySelectorAll('.finance-unified__line')).toHaveLength(3);
    expect(charts[1].querySelectorAll('.finance-unified__line')).toHaveLength(2);
  });

  it('calculates net profit as revenue minus expenses in the tooltip', () => {
    const { container } = render(<FinanceDashboardCharts data={makeDashboard()}/>);
    const trendChart = screen.getByRole('group', {
      name: 'روند درآمد، هزینه و سود خالص؛ محور عمودی بر حسب افغانی',
    });
    const firstPoint = trendChart.querySelector('.finance-unified__chart-point-group');

    fireEvent.mouseEnter(firstPoint);

    const tooltip = screen.getByRole('status');
    expect(tooltip).toHaveTextContent('سود خالص');
    expect(tooltip).toHaveTextContent('۶۰۰٬۰۰۰ افغانی');
    expect(tooltip).not.toHaveTextContent('۹٬۹۹۹٬۹۹۹ افغانی');
    expect(container.querySelectorAll('.finance-unified__chart-point-group')).toHaveLength(4);
  });

  it('shows exact asset amounts in the legend and accessible bar tooltips', () => {
    const { container } = render(<FinanceDashboardCharts data={makeDashboard()}/>);
    const cashBar = screen.getByRole('img', { name: /پول موجود/ });

    expect(cashBar.getAttribute('title')).toContain('افغانی');
    expect(container.querySelectorAll('.finance-unified__legend')[2]).toHaveTextContent('۱٬۲۵۰٬۰۰۰ افغانی');
    expect(cashBar).toHaveAttribute('dir', 'ltr');
  });
});
