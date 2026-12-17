// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { BusinessDataProvider } from '../../src/context/BusinessDataProvider.jsx'
import ProductList from '../../src/pages/Products/ProductList.jsx'
import CategoryList from '../../src/pages/Categories/CategoryList.jsx'
import UnitList from '../../src/pages/Units/UnitList.jsx'
import InventoryStockList from '../../src/pages/Inventory/InventoryStockList.jsx'
import InventoryEntry from '../../src/pages/Inventory/InventoryEntry.jsx'
import InventoryDocuments from '../../src/pages/Inventory/InventoryDocuments.jsx'
import UserManagement from '../../src/pages/Users/UserManagement.jsx'

afterEach(() => {
  cleanup()
  delete window.hesabyar
})

const adminUser = {
  id: 'admin-test',
  username: 'qaadmin',
  displayName: 'مدیر آزمایشی',
  role: 'admin',
  permissions: [],
}

let bridge

function createBridge() {
  return {
    products: {
      list: vi.fn().mockResolvedValue([]),
      getFormOptions: vi.fn().mockResolvedValue({
        categories: [],
        units: [],
        currencies: [],
      }),
      setActive: vi.fn().mockResolvedValue({ success: true }),
    },
    categories: {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      createBulk: vi.fn(),
      update: vi.fn(),
      setActive: vi.fn(),
      delete: vi.fn(),
    },
    units: {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      createBulk: vi.fn(),
      update: vi.fn(),
      setActive: vi.fn(),
      delete: vi.fn(),
    },
    inventory: {
      getEntryFormOptions: vi.fn().mockResolvedValue({
        products: [],
        currencies: [],
        baseCurrencyCode: 'AFN',
      }),
      createEntryDraft: vi.fn().mockResolvedValue({ success: true }),
      listDocuments: vi.fn().mockResolvedValue({
        documents: [],
        totalCount: 0,
      }),
      // دریافت فهرست موجودی کالاها
      listStock: vi.fn().mockResolvedValue({
        baseCurrencyCode: 'AFN',
        products: [
          {
            id: 'stock-product-test-1',
            code: 'RICE-001',
            name: 'برنج پاکستانی',

            categoryId: 'category-test-1',
            categoryName: 'غلات',

            unitId: 'unit-kg',
            unitName: 'کیلوگرام',
            unitSymbol: 'kg',

            baseQuantityDecimalPlaces: 2,

            stockScaled: 12_500_000,
            stock: 12.5,

            isActive: true,

            purchasePrice: 45,
            purchasePriceCurrencyCode: 'AFN',
            purchasePriceCurrencySymbol: '؋',
          },
        ],
      }),
    },
    users: {
      list: vi.fn().mockResolvedValue([]),
      getPermissionCatalog: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      setActive: vi.fn(),
    },
  }
}

function renderWithBusinessData(element) {
  return render(
    <BusinessDataProvider>
      {element}
    </BusinessDataProvider>
  )
}

beforeEach(() => {
  bridge = createBridge()
  Object.defineProperty(window, 'hesabyar', {
    configurable: true,
    writable: true,
    value: bridge,
  })
})

describe('آزمون اولیه بارگذاری صفحات حساب‌یار', () => {
  it('صفحه محصولات را با دریافت فهرست و گزینه‌های فرم بارگذاری می‌کند', async () => {
    render(<ProductList currentUser={adminUser} />)

    await waitFor(() => {
      expect(bridge.products.list).toHaveBeenCalledTimes(1)
      expect(bridge.products.getFormOptions).toHaveBeenCalledTimes(1)
    })
  })

  it('صفحه دسته‌بندی‌ها را از API دریافت می‌کند', async () => {
    renderWithBusinessData(<CategoryList currentUser={adminUser} />)

    await waitFor(() => {
      expect(bridge.categories.list).toHaveBeenCalledTimes(1)
    })
  })

  it('ثبت تکی دسته‌بندی را از فرم تا فراخوانی API آزمایش می‌کند', async () => {
    const user = userEvent.setup()
    const createdCategory = {
      id: 'category-test-1',
      name: 'نوشیدنی‌ها',
      description: 'دسته آزمایشی',
      isActive: true,
      productCount: 0,
      createdAt: '2026-11-27T00:00:00.000Z',
    }

    bridge.categories.create.mockResolvedValue(createdCategory)

    renderWithBusinessData(<CategoryList currentUser={adminUser} />)

    await user.click(await screen.findByRole('button', { name: /افزودن تکی/ }))

    const nameInput = screen.getByRole('textbox', {
      name: /نام دسته‌بندی/,
    })

    await user.type(nameInput, 'نوشیدنی‌ها')

    await user.type(
      screen.getByLabelText('توضیحات'),
      'دسته آزمایشی'
    )

    await user.click(
      screen.getByRole('button', { name: 'ثبت دسته‌بندی' })
    )
    await waitFor(() => {
      expect(bridge.categories.create).toHaveBeenCalledWith({
        name: 'نوشیدنی‌ها',
        description: 'دسته آزمایشی',
      })
    })

    expect(await screen.findByText('دسته‌بندی «نوشیدنی‌ها» با موفقیت ثبت شد.')).toBeInTheDocument()
  })

  it('صفحه واحدهای اندازه‌گیری را از API دریافت می‌کند', async () => {
    render(<UnitList currentUser={adminUser} />)

    await waitFor(() => {
      expect(bridge.units.list).toHaveBeenCalledTimes(1)
    })
  })

  it('فهرست موجودی را از API انبار Electron دریافت می‌کند', async () => {
    render(<InventoryStockList />)

    // اطمینان از درخواست فهرست موجودی از طریق Electron
    await waitFor(() => {
      expect(
        bridge.inventory.listStock
      ).toHaveBeenCalledTimes(1)
    })

    // اطمینان از نمایش اطلاعات دریافتی
    expect(
      await screen.findAllByText('برنج پاکستانی')
    ).not.toHaveLength(0)
  })

  it('فرم ورود کالا گزینه‌های اولیه را از Electron دریافت می‌کند', async () => {
    render(<InventoryEntry />)

    await waitFor(() => {
      expect(bridge.inventory.getEntryFormOptions).toHaveBeenCalledWith('purchase')
    })
  })

  it('پس از تغییر نوع سند به برگشت از فروش، فاکتورهای قابل برگشت را نمایش و جست‌وجو می‌کند', async () => {
    const user = userEvent.setup()
    const invoices = [
      {
        id: 'sale-document-test-1',
        documentNumber: 'INV-1405-001',
        partyName: 'مشتری آزمایشی اول',
        documentDate: '1405-09-25',
        items: [{
          saleItemId: 'sale-item-test-1',
          productId: 'product-test-1',
          productName: 'کالای آزمایشی اول',
          returnProductUnitId: 'unit-test-1',
          remainingQuantity: 3,
          returnUnitPrice: 120,
          currencyCode: 'AFN',
        }],
      },
      {
        id: 'sale-document-test-2',
        documentNumber: 'INV-1405-002',
        partyName: 'مشتری آزمایشی دوم',
        documentDate: '1405-09-26',
        items: [{
          saleItemId: 'sale-item-test-2',
          productId: 'product-test-2',
          productName: 'کالای آزمایشی دوم',
          returnProductUnitId: 'unit-test-2',
          remainingQuantity: 2,
          returnUnitPrice: 85,
          currencyCode: 'AFN',
        }],
      },
    ]

    bridge.inventory.getEntryFormOptions.mockImplementation(async (documentType) => ({
      products: [],
      currencies: [],
      baseCurrencyCode: 'AFN',
      salesReturnInvoices: documentType === 'sales-return' ? invoices : [],
    }))

    render(<InventoryEntry />)

    await waitFor(() => {
      expect(bridge.inventory.getEntryFormOptions).toHaveBeenCalledWith('purchase')
    })

    await user.click(document.getElementById('entry-type-select'))
    await user.click(
      await screen.findByRole('option', { name: 'برگشت از فروش' })
    )

    await waitFor(() => {
      expect(bridge.inventory.getEntryFormOptions).toHaveBeenCalledWith('sales-return')
    })

    const searchInput = screen.getByPlaceholderText(
      'شماره فاکتور، نام مشتری یا تاریخ را جست‌وجو کن...'
    )

    // فهرست تا پیش از تعامل کاربر باید پنهان بماند.
    expect(screen.queryByText('INV-1405-001')).not.toBeInTheDocument()
    expect(screen.queryByText('INV-1405-002')).not.toBeInTheDocument()

    // با کلیک روی ورودی، فهرست مانند انتخاب‌گر کالا باز می‌شود.
    await user.click(searchInput)
    expect(await screen.findByText('INV-1405-001')).toBeInTheDocument()
    expect(screen.getByText('INV-1405-002')).toBeInTheDocument()

    await user.type(searchInput, 'INV-1405-002')

    expect(screen.getByText('INV-1405-002')).toBeInTheDocument()
    expect(screen.queryByText('INV-1405-001')).not.toBeInTheDocument()

    // پس از انتخاب فاکتور، فهرست بسته و اطلاعات فاکتور انتخاب‌شده نمایش داده می‌شود.
    await user.click(screen.getByRole('button', { name: /INV-1405-002/ }))
    expect(screen.queryByRole('button', { name: /INV-1405-002/ })).not.toBeInTheDocument()
    expect(screen.getByText('مشتری آزمایشی دوم — ۲۶ قوس ۱۴۰۵')).toBeInTheDocument()
  })

  it('فهرست اسناد انبار را با فیلترهای اولیه درخواست می‌کند', async () => {
    render(<InventoryDocuments />)

    await waitFor(() => {
      expect(bridge.inventory.listDocuments).toHaveBeenCalledTimes(1)
    })
  })

  it('فهرست کاربران را از Electron دریافت می‌کند', async () => {
    render(<UserManagement />)

    await waitFor(() => {
      expect(bridge.users.list).toHaveBeenCalledTimes(1)
    })
  })
})
