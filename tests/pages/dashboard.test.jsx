// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import Dashboard from '../../src/pages/Dashboard/Dashboard.jsx';
import { getTodayGregorianDate, getAfghanSolarYearStartGregorian, getAfghanSolarMonthRange } from '../../src/utils/dateUtils.js';

afterEach(() => {
  cleanup();
  delete window.hesabyar;
});

const adminUser = {
  id: 'dashboard-admin',
  role: 'admin',
  permissions: [],
};

function createDashboardBridge() {
  return {
    finance: {
      getDashboardData: vi.fn().mockResolvedValue({
        baseCurrencyCode: 'AFN',
        position: {
          cash: 5000,
          inventoryValue: 2100,
          receivables: 600,
          payables: 300,
        },
        performance: {
          revenue: 1200,
          expenses: 700,
          netProfit: 500,
        },
        cashFlow: {
          inflow: 1000,
          outflow: 250,
          net: 750,
        },
        trends: {
          points: [
            {
              bucketStart: '2026-11-28',
              revenue: 1200,
              expenses: 700,
              netProfit: 500,
            },
          ],
        },
      }),
    },
    sales: {
      getDocumentDetails: vi.fn().mockResolvedValue({
        id: 'sale-1',
        documentNumber: 'SAL-0001',
        documentDate: '2026-11-28',
        customerName: 'مشتری واقعی',
        items: [
          {
            id: 'sale-item-1',
            productName: 'برنج آزمایشی',
            quantity: 2,
            unitName: 'کیلوگرام',
            unitSymbol: 'kg',
            lineTotal: 130,
          },
        ],
      }),
      getDashboardSummary: vi.fn().mockResolvedValue({
        invoiceCount: 2,
        recentSales: [
          {
            id: 'sale-1',
            documentNumber: 'SAL-0001',
            documentDate: '2026-11-28',
            status: 'posted',
            customerName: 'مشتری واقعی',
            totalsByCurrency: [
              {
                currencyCode: 'AFN',
                currencySymbol: '؋',
                totalAmount: 130,
              },
            ],
          },
        ],
        topProducts: [
          {
            id: 'product-1',
            code: 'RICE-001',
            name: 'برنج آزمایشی',
            soldQuantity: 2,
            unitName: 'کیلوگرام',
            unitSymbol: 'kg',
            invoiceCount: 1,
          },
        ],
      }),
    },
    inventory: {
      listStock: vi.fn().mockResolvedValue({
        baseCurrencyCode: 'AFN',
        products: [
          {
            id: 'product-zero',
            code: 'EMPTY-001',
            name: 'کالای بدون موجودی',
            categoryName: 'آزمایش',
            unitName: 'عدد',
            unitSymbol: 'عدد',
            stock: 0,
            isActive: true,
          },
          {
            id: 'product-available',
            code: 'AVAILABLE-001',
            name: 'کالای دارای موجودی',
            categoryName: 'آزمایش',
            unitName: 'عدد',
            unitSymbol: 'عدد',
            stock: 8,
            isActive: true,
          },
        ],
      }),
    },
  };
}

describe('داشبورد اصلی متصل به داده‌های واقعی', () => {
  let bridge;

  beforeEach(() => {
    bridge = createDashboardBridge();
    Object.defineProperty(window, 'hesabyar', {
      configurable: true,
      writable: true,
      value: bridge,
    });
  });

  it('اطلاعات مالی، فروش و موجودی را از APIهای Electron دریافت و نمایش می‌دهد', async () => {
    render(<Dashboard currentUser={adminUser} />);

    await waitFor(() => {
      expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(1);
      expect(bridge.sales.getDashboardSummary).toHaveBeenCalledTimes(1);
      expect(bridge.inventory.listStock).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByText('مشتری واقعی')).toBeInTheDocument();
    expect(screen.getByText('برنج آزمایشی')).toBeInTheDocument();
    expect(screen.getByText('کالای بدون موجودی')).toBeInTheDocument();
    expect(screen.queryByText('کالای دارای موجودی')).not.toBeInTheDocument();

    expect(screen.getByText('درآمد ثبت‌شده')).toBeInTheDocument();
    expect(screen.getByText('سود خالص')).toBeInTheDocument();
    expect(screen.getByText('خلاصه وضعیت مالی')).toBeInTheDocument();
    expect(screen.getByText('۲ فاکتور')).toBeInTheDocument();
    expect(screen.getByText(/حداقل موجودی قابل تنظیم تعریف نشده است/)).toBeInTheDocument();

    expect(bridge.finance.getDashboardData).toHaveBeenCalledWith(
      expect.objectContaining({
        fromDate: expect.any(String),
        toDate: expect.any(String),
        groupBy: 'day',
      })
    );
    expect(bridge.sales.getDashboardSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        fromDate: expect.any(String),
        toDate: expect.any(String),
        groupBy: 'day',
      })
    );
  });

  it('جزئیات فاکتور را به‌صورت آکاردئونی باز می‌کند و واحد پول افغانی را متنی نشان می‌دهد', async () => {
    const user = userEvent.setup();
    render(<Dashboard currentUser={adminUser} />);

    const invoiceButton = await screen.findByRole('button', { name: 'SAL-0001' });
    expect(screen.getByText(/۱۳۰ افغانی/)).toBeInTheDocument();
    expect(screen.queryByText('؋')).not.toBeInTheDocument();

    await user.click(invoiceButton);
    expect(await screen.findByText(/تعداد ردیف:/)).toBeInTheDocument();
    expect(bridge.sales.getDocumentDetails).toHaveBeenCalledWith('sale-1');
    expect(invoiceButton).toHaveAttribute('aria-expanded', 'true');

    await user.click(invoiceButton);
    expect(invoiceButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('بازه گزارش را تغییر می‌دهد و داده‌ها را دوباره از سرویس‌ها می‌گیرد', async () => {
    const user = userEvent.setup();
    render(<Dashboard currentUser={adminUser} />);

    await waitFor(() => {
      expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(1);
    });

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'بازه گزارش' }),
      'year'
    );

    await waitFor(() => {
      expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(2);
    });

    expect(bridge.finance.getDashboardData.mock.calls[1][0]).toMatchObject({
      groupBy: 'month',
    });
  });

  it('۳۰ روز تقویمی اخیر و سال شمسی افغانستان را دقیق به سرویس ارسال می‌کند', async () => {
    const user = userEvent.setup();
    const today = getTodayGregorianDate();
    const monthStartDate = new Date(`${today}T00:00:00.000Z`);
    monthStartDate.setUTCDate(monthStartDate.getUTCDate() - 29);
    const expectedMonthStart = monthStartDate.toISOString().slice(0, 10);
    const expectedSolarYearStart = getAfghanSolarYearStartGregorian(today);
    expect(getAfghanSolarYearStartGregorian('2026-12-18')).toBe('2026-03-21');
    expect(getAfghanSolarMonthRange('2026-04-05')).toEqual({
      fromDate: '2026-03-21',
      toDate: '2026-04-20',
    });

    render(<Dashboard currentUser={adminUser} />);
    await waitFor(() => expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(1));

    await user.selectOptions(screen.getByRole('combobox', { name: 'بازه گزارش' }), 'month');
    await waitFor(() => expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(2));
    expect(bridge.finance.getDashboardData.mock.calls[1][0]).toMatchObject({
      fromDate: expectedMonthStart,
      toDate: today,
      groupBy: 'week',
    });

    await user.selectOptions(screen.getByRole('combobox', { name: 'بازه گزارش' }), 'year');
    await waitFor(() => expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(3));
    expect(bridge.finance.getDashboardData.mock.calls[2][0]).toMatchObject({
      fromDate: expectedSolarYearStart,
      toDate: today,
    });
  });

  it('با کلیک روی ستون هفتگی وارد جزئیات روزانه می‌شود و Backspace بازه قبلی را بازیابی می‌کند', async () => {
    const user = userEvent.setup();
    render(<Dashboard currentUser={adminUser} />);

    await waitFor(() => expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(1));
    await user.selectOptions(screen.getByRole('combobox', { name: 'بازه گزارش' }), 'month');
    await waitFor(() => expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(2));

    const weekBar = screen.getByRole('button', { name: /مشاهده جزئیات/ });
    await user.click(weekBar);
    await waitFor(() => expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(3));
    expect(bridge.finance.getDashboardData.mock.calls[2][0]).toMatchObject({
      fromDate: '2026-11-28',
      toDate: '2026-12-04',
      groupBy: 'day',
    });

    fireEvent.keyDown(window, { key: 'Backspace' });
    await waitFor(() => expect(bridge.finance.getDashboardData).toHaveBeenCalledTimes(4));
    expect(bridge.finance.getDashboardData.mock.calls[3][0]).toMatchObject({
      fromDate: expect.any(String),
      toDate: expect.any(String),
      groupBy: 'week',
    });
    expect(screen.queryByRole('button', { name: /بازگشت به نمودار قبلی/ })).not.toBeInTheDocument();
  });

  it('برای کاربری که مجوز بخش‌ها را ندارد، API آن بخش‌ها را فراخوانی نمی‌کند', async () => {
    const restrictedUser = {
      id: 'dashboard-limited-user',
      role: 'user',
      permissions: ['dashboard.view'],
    };

    render(<Dashboard currentUser={restrictedUser} />);

    expect(await screen.findByText(/هیچ‌یک از مجوزهای مشاهده مالی، فروش یا موجودی/)).toBeInTheDocument();
    expect(bridge.finance.getDashboardData).not.toHaveBeenCalled();
    expect(bridge.sales.getDashboardSummary).not.toHaveBeenCalled();
    expect(bridge.inventory.listStock).not.toHaveBeenCalled();
  });

  it('خطای هر منبع را جداگانه نشان می‌دهد و داده منابع دیگر را نگه می‌دارد', async () => {
    bridge.finance.getDashboardData.mockRejectedValueOnce(
      new Error('خطای آزمایشی سرویس مالی')
    );

    render(<Dashboard currentUser={adminUser} />);

    expect(await screen.findByText(/خطای آزمایشی سرویس مالی/)).toBeInTheDocument();
    expect(await screen.findByText('مشتری واقعی')).toBeInTheDocument();
    expect(screen.getByText('کالای بدون موجودی')).toBeInTheDocument();
  });
});
