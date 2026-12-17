// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import CategoryPricingSettings from '../../src/pages/Settings/CategoryPricingSettings.jsx';

afterEach(() => {
  cleanup();
  delete window.hesabyar;
});

const categories = [
  { id: 'category-food', name: 'مواد غذایی' },
  { id: 'category-clothing', name: 'پوشاک' },
  { id: 'category-stationery', name: 'لوازم‌التحریر' },
];

const initialRules = [
  {
    id: 'rule-food-retail',
    categoryId: 'category-food',
    customerGroup: 'retail',
    minimumCostScaled: 0,
    minimumCost: 0,
    adjustmentType: 'percentage',
    adjustmentValue: 12.5,
  },
];

describe('تنظیم گروهی قواعد سود و قیمت‌گذاری', () => {
  it('یک مجموعه قواعد را با انتخاب همه دسته‌بندی‌ها برای همه آن‌ها ذخیره می‌کند', async () => {
    const user = userEvent.setup();
    const saveSettings = vi.fn().mockImplementation(async ({ categoryIds, rules }) => ({
      baseCurrencyCode: 'AFN',
      categories,
      rules: categoryIds.flatMap((categoryId) => rules.map((rule, index) => ({
        ...rule,
        id: `${categoryId}-rule-${index}`,
        categoryId,
        minimumCost: Number(rule.minimumCost),
        adjustmentValue: Number(rule.adjustmentValue),
      }))),
    }));

    Object.defineProperty(window, 'hesabyar', {
      configurable: true,
      writable: true,
      value: {
        categoryPricing: {
          getSettings: vi.fn().mockResolvedValue({
            baseCurrencyCode: 'AFN',
            categories,
            rules: initialRules,
          }),
          saveSettings,
          listProducts: vi.fn().mockResolvedValue({ products: [], currencies: [] }),
        },
      },
    });

    render(<CategoryPricingSettings />);

    expect(await screen.findByText('قواعد سود و قیمت‌گذاری')).toBeInTheDocument();
    expect(screen.getByLabelText('مواد غذایی')).toBeChecked();
    expect(screen.getByLabelText('پوشاک')).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'انتخاب همه' }));
    expect(screen.getByLabelText('مواد غذایی')).toBeChecked();
    expect(screen.getByLabelText('پوشاک')).toBeChecked();
    expect(screen.getByLabelText('لوازم‌التحریر')).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'ذخیره قواعد برای دسته‌های انتخاب‌شده' }));

    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith({
        categoryIds: [
          'category-food',
          'category-clothing',
          'category-stationery',
        ],
        rules: [
          {
            customerGroup: 'retail',
            minimumCost: '0',
            adjustmentType: 'percentage',
            adjustmentValue: '12.5',
          },
        ],
      });
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'قواعد قیمت‌گذاری برای ۳ دسته‌بندی ذخیره شد.'
    );
  });
  it('کالاهای بدون قیمت اختصاصی را انتخاب می‌کند و ویرایشگر گروهی را با ارزهای فعال باز می‌کند', async () => {
    const user = userEvent.setup();
    const product = {
      id: 'product-1',
      code: 'P-001',
      name: 'کالای آزمایشی',
      categoryName: 'مواد غذایی',
      isActive: true,
      units: [{
        unitId: 'unit-1',
        unitName: 'عدد',
        unitSymbol: 'عدد',
        isBaseUnit: true,
      }],
      prices: [],
      priceHistory: [],
    };

    Object.defineProperty(window, 'hesabyar', {
      configurable: true,
      writable: true,
      value: {
        categoryPricing: {
          getSettings: vi.fn().mockResolvedValue({
            baseCurrencyCode: 'AFN',
            currencies: [{ code: 'AFN', name: 'افغانی', symbol: '؋' }],
            categories,
            rules: initialRules,
          }),
          saveSettings: vi.fn(),
          listProducts: vi.fn().mockResolvedValue({
            products: [product],
            currencies: [{ code: 'AFN', name: 'افغانی', symbol: '؋' }],
          }),
        },
        products: {
          savePrices: vi.fn(),
        },
      },
    });

    render(<CategoryPricingSettings />);

    expect(await screen.findByRole('button', {
      name: 'انتخاب کالاها برای قیمت‌گذاری گروهی',
    })).toBeInTheDocument();
    expect(screen.queryByText('کالای آزمایشی')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', {
      name: 'انتخاب کالاها برای قیمت‌گذاری گروهی',
    }));
    expect(await screen.findByText('کالای آزمایشی')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /کالای آزمایشی/ }));
    await user.click(screen.getByRole('button', { name: 'ثبت قیمت برای کالاهای انتخاب‌شده' }));

    expect(await screen.findByRole('heading', {
      name: 'ثبت قیمت اختصاصی برای کالاهای انتخاب‌شده',
    })).toBeInTheDocument();
    expect(screen.getByText('افغانی')).toBeInTheDocument();
    expect(screen.getByLabelText('تاریخ و ساعت شروع اعتبار')).toBeInTheDocument();
    expect(screen.getByText(/هجری شمسی افغانستان/)).toBeInTheDocument();

    const bulkPriceInput = screen.getByRole('textbox', {
      name: 'قیمت فروش واحد پایه کالای آزمایشی (AFN)',
    });
    fireEvent.change(bulkPriceInput, { target: { value: '125' } });
    fireEvent.focus(bulkPriceInput);
    expect(bulkPriceInput.selectionStart).toBe(0);
    expect(bulkPriceInput.selectionEnd).toBe(bulkPriceInput.value.length);
  });


  it('انتخاب چند دسته‌بندی به‌صورت مستقل قابل انجام است', async () => {
    const user = userEvent.setup();
    const saveSettings = vi.fn().mockResolvedValue({
      baseCurrencyCode: 'AFN',
      categories,
      rules: [],
    });

    Object.defineProperty(window, 'hesabyar', {
      configurable: true,
      writable: true,
      value: {
        categoryPricing: {
          getSettings: vi.fn().mockResolvedValue({
            baseCurrencyCode: 'AFN',
            categories,
            rules: initialRules,
          }),
          saveSettings,
          listProducts: vi.fn().mockResolvedValue({ products: [], currencies: [] }),
        },
      },
    });

    render(<CategoryPricingSettings />);

    await screen.findByText('قواعد سود و قیمت‌گذاری');
    await user.click(screen.getByLabelText('پوشاک'));

    expect(screen.getByLabelText('مواد غذایی')).toBeChecked();
    expect(screen.getByLabelText('پوشاک')).toBeChecked();
    expect(screen.getByLabelText('لوازم‌التحریر')).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'ذخیره قواعد برای دسته‌های انتخاب‌شده' }));

    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({
        categoryIds: ['category-food', 'category-clothing'],
      }));
    });
  });
});
