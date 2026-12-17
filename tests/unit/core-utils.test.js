import { describe, expect, it } from 'vitest'

import { joinClasses } from '../../src/utils/joinClasses.js'
import { createRows } from '../../src/utils/listHelpers.js'
import { formatNumber } from '../../src/utils/numberFormat.js'
import { formatDateInTimeZone, formatPersianDate, getTodayGregorianDate } from '../../src/utils/dateUtils.js'
import {
  normalizePersianText,
  toEnglishDigits,
  toPersianDigits,
} from '../../src/utils/persianText.js'

describe('توابع عمومی حساب‌یار', () => {
  it('کلاس‌های خالی را حذف و کلاس‌های معتبر را ترکیب می‌کند', () => {
    expect(joinClasses('ui-field', false, '', 'is-active', null)).toBe('ui-field is-active')
  })

  it('تعداد معتبر ردیف مستقل می‌سازد', () => {
    const rows = createRows(2.8, () => ({ value: 0 }))

    expect(rows).toHaveLength(2)
    expect(rows[0]).not.toBe(rows[1])
  })

  it('برای تعداد نامعتبر آرایه خالی می‌دهد', () => {
    expect(createRows(-2, () => ({}))).toEqual([])
    expect(createRows(Number.NaN, () => ({}))).toEqual([])
  })

  it('در صورت نداشتن تابع سازنده خطای نوع می‌دهد', () => {
    expect(() => createRows(2, null)).toThrow(TypeError)
  })

  it('حروف عربی و فارسی و فاصله نیم‌فاصله را یکسان می‌کند', () => {
    expect(normalizePersianText('كِتاب‌خانه')).toBe('کتاب خانه')
  })

  it('ارقام فارسی و عربی را به انگلیسی تبدیل می‌کند', () => {
    expect(toEnglishDigits('۱۲٣۴')).toBe('1234')
  })

  it('ارقام ورودی را به ارقام فارسی تبدیل می‌کند', () => {
    expect(toPersianDigits('120 + 34')).toBe('۱۲۰ + ۳۴')
  })

  it('تاریخ میلادی را با نام ماه‌های شمسی افغانستان نمایش می‌دهد', () => {
    expect(formatPersianDate('2026-12-17')).toContain('قوس')
  })

  it('تاریخ و روز هفته را بر اساس ساعت کابل و تقویم افغانستان نمایش می‌دهد', () => {
    expect(formatDateInTimeZone('2026-12-17T00:00:00.000Z', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })).toContain('قوس')
  })

  it('تاریخ امروز را بر اساس منطقه زمانی کابل استخراج می‌کند', () => {
    expect(getTodayGregorianDate(new Date('2026-12-16T20:00:00.000Z'))).toBe('2026-12-17')
  })

  it('عدد را با locale و تنظیمات خواسته‌شده قالب‌بندی می‌کند', () => {
    expect(formatNumber(1234.5, { locale: 'en-US' })).toBe('1,234.5')
  })

  it('نمایش اعشار را حتی با درخواست بیش از دو رقم به دو رقم محدود می‌کند', () => {
    expect(formatNumber(1234.56789, {
      locale: 'en-US',
      maximumFractionDigits: 6,
    })).toBe('1,234.57');
    expect(formatNumber(1.2, {
      locale: 'en-US',
      minimumFractionDigits: 5,
      maximumFractionDigits: 6,
    })).toBe('1.20');
  })

  it('برای مقدار خالی و نامعتبر مقدار جایگزین نشان می‌دهد', () => {
    expect(formatNumber('', { emptyValue: 'خالی' })).toBe('خالی')
    expect(formatNumber('abc', { invalidValue: 'نامعتبر' })).toBe('نامعتبر')
  })
})
