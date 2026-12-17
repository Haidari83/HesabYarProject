import { useMemo } from 'react';

import DatePicker from 'react-multi-date-picker';
import TimePicker from 'react-multi-date-picker/plugins/time_picker';

import {
  AFGHAN_PERSIAN_LOCALE,
  AFGHAN_PERSIAN_MONTH_NAMES,
  AFGHAN_PERSIAN_WEEK_DAYS,
  fromAfghanSolarDateTime,
  toAfghanSolarDateTime,
} from '../../utils/afghanSolarDateTime';
import persian from 'react-date-object/calendars/persian';

import './afghan-solar-date-time-picker.css';

function AfghanSolarDateTimePicker({
  value,
  onChange,
  label = 'تاریخ و ساعت شروع اعتبار',
  disabled = false,
  id = 'afghan-solar-date-time',
}) {
  const pickerValue = useMemo(() => toAfghanSolarDateTime(value), [value]);

  return (
    <div className="afghan-date-time-picker">
      <label className="afghan-date-time-picker__label" htmlFor={id}>
        {label}
      </label>
      <DatePicker
        id={id}
        value={pickerValue}
        onChange={(date) => {
          const isoValue = fromAfghanSolarDateTime(date);
          if (isoValue) onChange(isoValue);
        }}
        calendar={persian}
        locale={AFGHAN_PERSIAN_LOCALE}
        months={AFGHAN_PERSIAN_MONTH_NAMES}
        weekDays={AFGHAN_PERSIAN_WEEK_DAYS}
        format="DD MMMM YYYY HH:mm"
        calendarPosition="bottom-right"
        plugins={[<TimePicker key="time" position="bottom" hideSeconds />]}
        portal
        zIndex={1600}
        editable={false}
        disabled={disabled}
        inputClass="afghan-date-time-picker__input"
        containerClassName="afghan-date-time-picker__container"
        containerStyle={{ width: '100%' }}
        style={{ width: '100%' }}
        placeholder="انتخاب تاریخ و ساعت به وقت کابل"
        aria-label={label}
      />
      <small className="afghan-date-time-picker__hint">
        تقویم هجری شمسی افغانستان · ساعت کابل (UTC+04:30)
      </small>
    </div>
  );
}

export default AfghanSolarDateTimePicker;
