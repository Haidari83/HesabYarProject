import DateObject from 'react-date-object';
import persianCalendar from 'react-date-object/calendars/persian';
import gregorianCalendar from 'react-date-object/calendars/gregorian';
import gregorianEnglish from 'react-date-object/locales/gregorian_en';
import persianAfghanistan from '../locales/persianAfghanistan';

export const APP_TIME_ZONE = 'Asia/Kabul';

export function getTodayGregorianDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

// تبدیل تاریخ میلادی به تاریخ شمسی افغانستان

/**
 * تاریخ شروع سال شمسی افغانستان را به تاریخ میلادی قابل‌استفاده در API تبدیل می‌کند.
 * ورودی today باید تاریخ میلادی YYYY-MM-DD بر اساس Asia/Kabul باشد.
 */
export function getAfghanSolarYearStartGregorian(today = getTodayGregorianDate()) {
  const persianToday = toPersianDate(today);
  if (!persianToday?.isValid) {
    throw new Error('تاریخ امروز برای محاسبه شروع سال شمسی معتبر نیست.');
  }

  const yearStart = new DateObject({
    year: persianToday.year,
    month: 1,
    day: 1,
    calendar: persianCalendar,
    locale: persianAfghanistan,
  });

  return yearStart
    .convert(gregorianCalendar, gregorianEnglish)
    .format('YYYY-MM-DD');
}

/**
 * محدوده دقیق یک ماه شمسی افغانستان را برای یک تاریخ میلادی برمی‌گرداند.
 * خروجی برای فیلترهای API به‌صورت میلادی YYYY-MM-DD است.
 */
export function getAfghanSolarMonthRange(gregorianDate) {
  const selected = toPersianDate(gregorianDate);
  if (!selected?.isValid) {
    throw new Error('تاریخ برای محاسبه ماه شمسی معتبر نیست.');
  }

  const monthStart = new DateObject({
    year: selected.year,
    month: selected.month.number,
    day: 1,
    calendar: persianCalendar,
    locale: persianAfghanistan,
  }).convert(gregorianCalendar, gregorianEnglish).format('YYYY-MM-DD');

  const [year, month, day] = monthStart.split('-').map(Number);
  const cursor = new Date(Date.UTC(year, month - 1, day));
  for (let offset = 1; offset <= 32; offset += 1) {
    const candidate = new Date(cursor);
    candidate.setUTCDate(candidate.getUTCDate() + offset);
    const candidateDate = candidate.toISOString().slice(0, 10);
    const candidatePersian = toPersianDate(candidateDate);
    if (
      candidatePersian.year !== selected.year ||
      candidatePersian.month.number !== selected.month.number
    ) {
      const end = new Date(candidate);
      end.setUTCDate(end.getUTCDate() - 1);
      return {
        fromDate: monthStart,
        toDate: end.toISOString().slice(0, 10),
      };
    }
  }

  throw new Error('پایان ماه شمسی افغانستان محاسبه نشد.');
}

export function toPersianDate(gregorianDate) {
  if (!gregorianDate) return null;
  return new DateObject({ date: gregorianDate, format: 'YYYY-MM-DD' })
    .convert(persianCalendar, persianAfghanistan);
}

// تبدیل تاریخ شمسی به تاریخ میلادی
export function toGregorianDate(selectedDate) {
  if (!selectedDate) return '';
  return new DateObject(selectedDate)
    .convert(gregorianCalendar, gregorianEnglish)
    .format('YYYY-MM-DD');
}

// نمایش تاریخ میلادی در قالب شمسی افغانستان
export function formatPersianDate(gregorianDate, format = 'DD MMMM YYYY', emptyValue = '—') {
  const persianDate = toPersianDate(gregorianDate);
  if (!persianDate) return emptyValue;
  return persianDate.format(format);
}

function getPersianDateFormat(options = {}) {
  const parts = [];
  if (options.weekday) {
    parts.push(options.weekday === 'long' ? 'dddd' : options.weekday === 'short' ? 'ddd' : 'dd');
  }
  if (options.day) parts.push(options.day === '2-digit' ? 'DD' : 'D');
  if (options.month) {
    parts.push(options.month === 'long' ? 'MMMM' : options.month === 'short' ? 'MMM' : options.month === '2-digit' ? 'MM' : 'M');
  }
  if (options.year) parts.push(options.year === '2-digit' ? 'YY' : 'YYYY');
  return parts.join(' ') || 'DD MMMM YYYY';
}

// نمایش تاریخ شمسی افغانستان با درنظرگرفتن منطقه زمانی
export function formatDateInTimeZone(value, options = {}) {
  const { timeZone = APP_TIME_ZONE, emptyValue = '—', ...formatOptions } = options ?? {};
  if (value === null || value === undefined || value === '') return emptyValue;

  const date = value instanceof Date
    ? value
    : value instanceof DateObject
      ? value.toDate()
      : new Date(value);
  if (Number.isNaN(date.getTime())) return emptyValue;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const gregorianDate = `${values.year}-${values.month}-${values.day}`;
  const afghanDate = toPersianDate(gregorianDate);
  if (!afghanDate || !afghanDate.isValid) return emptyValue;
  return afghanDate.format(getPersianDateFormat(formatOptions));
}
