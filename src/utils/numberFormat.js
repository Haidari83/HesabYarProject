// قالب‌بندی عمومی اعداد در برنامه؛ نمایش اعشار در تمام بخش‌ها حداکثر دو رقم است.
export function formatNumber(value, options = {}) {
  const {
    locale = 'fa-IR',
    maximumFractionDigits = 2,
    minimumFractionDigits,
    emptyValue = '—',
    invalidValue = '—',
  } = options ?? {};

  const requestedMaximum = maximumFractionDigits === null
    || maximumFractionDigits === undefined
    ? 2
    : Number(maximumFractionDigits);
  const effectiveMaximum = Number.isFinite(requestedMaximum)
    ? Math.min(2, Math.max(0, Math.floor(requestedMaximum)))
    : 2;
  const requestedMinimum = minimumFractionDigits === null
    || minimumFractionDigits === undefined
    ? undefined
    : Number(minimumFractionDigits);
  const effectiveMinimum = Number.isFinite(requestedMinimum)
    ? Math.min(effectiveMaximum, Math.max(0, Math.floor(requestedMinimum)))
    : undefined;

  const numberOptions = {
    maximumFractionDigits: effectiveMaximum,
  };
  if (effectiveMinimum !== undefined) {
    numberOptions.minimumFractionDigits = effectiveMinimum;
  }

  const formatter = new Intl.NumberFormat(locale, numberOptions);

  function formatFallback(fallback) {
    if (typeof fallback === 'number' && Number.isFinite(fallback)) {
      return formatter.format(fallback);
    }
    return String(fallback ?? '');
  }

  if (value === null || value === undefined || value === '') {
    return formatFallback(emptyValue);
  }

  const number = Number(value);
  if (!Number.isFinite(number)) {
    return formatFallback(invalidValue);
  }

  return formatter.format(number);
}
