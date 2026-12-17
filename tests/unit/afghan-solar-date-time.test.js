import { describe, expect, it } from 'vitest';

import {
  AFGHAN_PERSIAN_LOCALE,
  fromAfghanSolarDateTime,
  toAfghanSolarDateTime,
} from '../../src/utils/afghanSolarDateTime.js';

describe('تاریخ و ساعت هجری شمسی افغانستان', () => {
  it('نام ماه‌ها را مطابق تقویم افغانستان نمایش می‌دهد', () => {
    expect(AFGHAN_PERSIAN_LOCALE.months.map(([name]) => name)).toEqual([
      'حمل', 'ثور', 'جوزا', 'سرطان', 'اسد', 'سنبله',
      'میزان', 'عقرب', 'قوس', 'جدی', 'دلو', 'حوت',
    ]);
  });

  it('لحظه را با تاریخ شمسی و ساعت کابل نمایش می‌دهد و بدون تغییر به ISO برمی‌گرداند', () => {
    const instant = '2026-12-17T10:00:00.000Z';
    const afghanDate = toAfghanSolarDateTime(instant);

    expect(afghanDate).not.toBeNull();
    expect(afghanDate.month.name).toBe('قوس');
    expect(afghanDate.hour).toBe(14);
    expect(afghanDate.minute).toBe(30);
    expect(fromAfghanSolarDateTime(afghanDate)).toBe(instant);
  });

  it('برای تاریخ یا ورودی نامعتبر مقدار null می‌دهد', () => {
    expect(toAfghanSolarDateTime('not-a-date')).toBeNull();
    expect(fromAfghanSolarDateTime(null)).toBeNull();
  });
});
