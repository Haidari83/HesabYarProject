// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ProductList from '../../src/pages/Products/ProductList.jsx';

afterEach(() => {
  cleanup();
  delete window.hesabyar;
});

const product = {
  id: 'product-rice',
  code: 'PRD-001',
  name: 'برنج آزمایشی',
  categoryId: 'category-food',
  categoryName: 'مواد غذایی',
  baseUnitId: 'unit-kg',
  baseUnitName: 'کیلوگرام',
  baseUnitSymbol: 'kg',
  isActive: true,
  units: [
    {
      productUnitId: 'product-unit-kg',
      unitId: 'unit-kg',
      unitName: 'کیلوگرام',
      unitSymbol: 'kg',
      unitKind: 'standard',
      isBaseUnit: true,
      referenceFactorNum: 1,
      referenceFactorDen: 1,
      conversionNum: 1,
      conversionDen: 1,
    },
    {
      productUnitId: 'product-unit-bag',
      unitId: 'unit-bag',
      unitName: 'بسته',
      unitSymbol: 'بسته',
      unitKind: 'package',
      isBaseUnit: false,
      conversionNum: 12,
      conversionDen: 1,
    },
  ],
  prices: [
    {
      id: 'sale-price-kg',
      productUnitId: 'product-unit-kg',
      unitId: 'unit-kg',
      currencyCode: 'AFN',
      priceType: 'sale',
      unitPriceScaled: 10_000_000,
      unitPrice: '10',
    },
  ],
};

describe('قیمت فروش در فهرست محصولات', () => {
  it('قیمت واحد پایه را نمایش می‌دهد و قیمت بسته را از نسبت تبدیل محاسبه می‌کند', async () => {
    const user = userEvent.setup();
    const updatedProduct = {
      ...product,
      prices: [
        ...product.prices,
        {
          id: 'sale-price-bag',
          productUnitId: 'product-unit-bag',
          unitId: 'unit-bag',
          currencyCode: 'AFN',
          priceType: 'sale',
          unitPriceScaled: 130_000_000,
          unitPrice: '130',
        },
      ],
    };

    const savePrices = vi.fn().mockResolvedValue(updatedProduct);
    const bridge = {
      products: {
        list: vi.fn().mockResolvedValue([product]),
        getFormOptions: vi.fn().mockResolvedValue({
          categories: [],
          units: [],
          currencies: [
            {
              code: 'AFN',
              name: 'افغانی',
              symbol: '؋',
              minorUnitDigits: 2,
            },
          ],
        }),
        savePrices,
      },
    };

    Object.defineProperty(window, 'hesabyar', {
      configurable: true,
      writable: true,
      value: bridge,
    });

    render(
      <ProductList
        currentUser={{
          id: 'admin-test',
          username: 'admin',
          displayName: 'مدیر',
          role: 'admin',
          permissions: [],
        }}
      />
    );

    expect(await screen.findByText('برنج آزمایشی')).toBeInTheDocument();
    expect(screen.getAllByText('۱۰')).toHaveLength(1);
    expect(screen.queryByText('۱۲۰')).not.toBeInTheDocument();
    expect(screen.queryByText('عمده‌فروش')).not.toBeInTheDocument();
    expect(screen.queryByText('همکار')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'قیمت‌گذاری' }));

    const packagePriceInput = await screen.findByRole('textbox', {
      name: 'قیمت فروش بسته (AFN)',
    });

    expect(packagePriceInput).toHaveValue('');
    expect(screen.getByLabelText('تاریخ و ساعت شروع اعتبار')).toBeInTheDocument();
    expect(screen.getByText(/هجری شمسی افغانستان/)).toBeInTheDocument();

    const basePriceInput = screen.getByRole('textbox', {
      name: 'قیمت فروش کیلوگرام (AFN)',
    });
    fireEvent.focus(basePriceInput);
    expect(basePriceInput.selectionStart).toBe(0);
    expect(basePriceInput.selectionEnd).toBe(basePriceInput.value.length);

    expect(screen.getByText(/معادل محاسبه‌شده: ۱۲۰/)).toBeInTheDocument();

    await user.type(packagePriceInput, '130');
    await user.click(screen.getByRole('button', { name: 'ذخیره قیمت‌ها' }));

    await waitFor(() => {
      expect(savePrices).toHaveBeenCalledWith('product-rice', {
        effectiveAt: expect.any(String),
        prices: [
          {
            unitId: 'unit-kg',
            currencyCode: 'AFN',
            priceType: 'sale',
            unitPrice: '10',
          },
          {
            unitId: 'unit-bag',
            currencyCode: 'AFN',
            priceType: 'sale',
            unitPrice: '130',
          },
        ],
        removePrices: [],
      });
    });

    expect(await screen.findByText(
      'قیمت‌های فروش محصول «برنج آزمایشی» با موفقیت به‌روزرسانی شد.'
    )).toBeInTheDocument();
  });
});
