import { DateObject } from 'react-multi-date-picker';
import gregorian from 'react-date-object/calendars/gregorian';
import persian from 'react-date-object/calendars/persian';
import persianFa from 'react-date-object/locales/persian_fa';

const AFGHAN_PERSIAN_MONTHS = [
  ['حمل', 'حمل'],
  ['ثور', 'ثور'],
  ['جوزا', 'جوزا'],
  ['سرطان', 'سرطان'],
  ['اسد', 'اسد'],
  ['سنبله', 'سنبله'],
  ['میزان', 'میزان'],
  ['عقرب', 'عقرب'],
  ['قوس', 'قوس'],
  ['جدی', 'جدی'],
  ['دلو', 'دلو'],
  ['حوت', 'حوت'],
];

const AFGHAN_WEEK_DAYS = [
  ['شنبه', 'ش'],
  ['یکشنبه', 'ی'],
  ['دوشنبه', 'د'],
  ['سه‌شنبه', 'س'],
  ['چهارشنبه', 'چ'],
  ['پنجشنبه', 'پ'],
  ['جمعه', 'ج'],
];

export const AFGHAN_PERSIAN_LOCALE = {
  ...persianFa,
  name: 'persian_fa_af',
  months: AFGHAN_PERSIAN_MONTHS,
  weekDays: AFGHAN_WEEK_DAYS,
};

export const AFGHAN_PERSIAN_MONTH_NAMES = AFGHAN_PERSIAN_MONTHS;
export const AFGHAN_PERSIAN_WEEK_DAYS = AFGHAN_WEEK_DAYS;

function pad(value) {
  return String(value).padStart(2, '0');
}

function getKabulGregorianParts(date) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kabul',
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map((part) => [part.type, part.value])
  );

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
  };
}

// تبدیل یک لحظه واقعی به تاریخ شمسی افغانستان با ساعت محلی کابل.
export function toAfghanSolarDateTime(value) {
  const instant = value instanceof Date ? value : new Date(value || Date.now());
  if (!Number.isFinite(instant.getTime())) return null;

  const parts = getKabulGregorianParts(instant);
  const gregorianValue = `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;

  return new DateObject({
    date: gregorianValue,
    format: 'YYYY/MM/DD HH:mm',
  }).convert(persian, AFGHAN_PERSIAN_LOCALE);
}

// تبدیل تاریخ انتخاب‌شده در تقویم افغانستان به ISO با حفظ ساعت کابل (UTC+04:30).
export function fromAfghanSolarDateTime(value) {
  if (!value || typeof value.convert !== 'function') return null;

  const date = new DateObject(value).convert(gregorian);
  const fields = {
    year: String(date.year),
    month: pad(date.month.number),
    day: pad(date.day),
    hour: pad(date.hour),
    minute: pad(date.minute),
  };

  const localDateTime = `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
  const instant = new Date(`${localDateTime}:00+04:30`);
  if (!Number.isFinite(instant.getTime())) return null;

  // جلوگیری از پذیرش تاریخ/ساعت نامعتبر یا تبدیل‌شده به مقدار دیگری.
  const verified = getKabulGregorianParts(instant);
  if (
    verified.year !== fields.year ||
    verified.month !== fields.month ||
    verified.day !== fields.day ||
    verified.hour !== fields.hour ||
    verified.minute !== fields.minute
  ) {
    return null;
  }

  return instant.toISOString();
}
