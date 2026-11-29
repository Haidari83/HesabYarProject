
import { useEffect, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import DataTableShell from '../../components/ui/DataTableShell';
import EmptyState from '../../components/ui/EmptyState';
import FormField from '../../components/ui/FormField';
import KeyboardSelect from '../../components/ui/KeyboardSelect';
import StatusBadge from '../../components/ui/StatusBadge';
import PartyCreateModal from './PartyCreateModal';

import { formatNumber } from '../../utils/numberFormat';

import './party-list.css';


// تعداد رکوردهای هر صفحه
const PAGE_SIZE = 20;


// گزینه‌های فیلتر وضعیت طرف‌حساب
const STATUS_OPTIONS = [
  {
    value: 'active',
    label: 'طرف‌حساب‌های فعال',
  },
  {
    value: 'inactive',
    label: 'طرف‌حساب‌های غیرفعال',
  },
  {
    value: 'all',
    label: 'همه طرف‌حساب‌ها',
  },
];


// تبدیل نوع طرف‌حساب به عنوان نمایشی
function getPartyTypeLabel(type) {

  const labels = {
    person: 'شخص',
    company: 'شرکت',
    system: 'سیستمی',
  };

  return labels[type] ?? 'نامشخص';

}


// پیدا کردن اطلاعات تماس اصلی و فعال
function getPrimaryContact(party) {

  const activeContacts = (party.contacts ?? []).filter(
    (contact) => contact.isActive
  );

  return (
    activeContacts.find((contact) => contact.isPrimary) ??
    activeContacts[0] ??
    null
  );

}


// نمایش نقش‌های فعال طرف‌حساب
function PartyRoles({ roles = [] }) {

  const activeRoles = roles.filter(
    (role) => role.isActive
  );

  if (activeRoles.length === 0) {
    return <span className="party-list__muted">بدون نقش فعال</span>;
  }

  return (
    <div className="party-list__roles">

      {activeRoles.map((role) => (
        <span
          className="party-list__role"
          key={role.id}
        >
          {role.name}
        </span>
      ))}

    </div>
  );

}


// صفحه فهرست طرف‌حساب‌ها
function PartyList({ currentUser }) {

  // بررسی مجوز ایجاد طرف‌حساب
  const canCreateParties =
    currentUser?.role === 'admin' ||
    currentUser?.permissions?.includes('parties.create') === true;
  // داده‌های دریافتی از SQLite
  const [parties, setParties] = useState([]);

  const [totalCount, setTotalCount] = useState(0);

  // وضعیت نمایش فرم ایجاد طرف‌حساب
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  // پیام موفقیت ایجاد یا تکمیل پرونده
  const [successMessage, setSuccessMessage] = useState('');
  // عبارت جست‌وجوی واردشده توسط کاربر
  const [searchInput, setSearchInput] = useState('');

  // عبارت جست‌وجوی اعمال‌شده
  const [search, setSearch] = useState('');


  // فیلتر وضعیت
  const [statusFilter, setStatusFilter] = useState('active');


  // صفحه فعلی
  const [currentPage, setCurrentPage] = useState(1);


  // وضعیت دریافت اطلاعات
  const [isLoading, setIsLoading] = useState(true);

  const [loadError, setLoadError] = useState('');

  const [reloadToken, setReloadToken] = useState(0);


  // دریافت اطلاعات واقعی طرف‌حساب‌ها از SQLite
  useEffect(() => {

    let isCurrent = true;


    async function loadParties() {

      setIsLoading(true);
      setLoadError('');


      try {

        // دریافت API تعریف‌شده در Preload
        const listParties =
          window.hesabyar?.parties?.list;


        if (typeof listParties !== 'function') {

          throw new Error(
            'ارتباط با سرویس فهرست طرف‌حساب‌ها برقرار نیست.'
          );

        }


        // دریافت صفحه موردنظر از Main Process
        const result = await listParties({

          search,

          status: statusFilter,

          // limit: PAGE_SIZE,

          offset: (currentPage - 1) * PAGE_SIZE,

        });


        // جلوگیری از پردازش پاسخ درخواست قدیمی
        if (!isCurrent) {
          return;
        }


        // بررسی اعتبار پاسخ
        if (
          !result ||
          !Array.isArray(result.parties) ||
          !Number.isSafeInteger(result.totalCount) ||
          result.totalCount < 0
        ) {

          throw new Error(
            'اطلاعات دریافتی فهرست طرف‌حساب‌ها معتبر نیست.'
          );

        }


        // ثبت اطلاعات واقعی در State
        setParties(result.parties);

        setTotalCount(result.totalCount);

      } catch (error) {

        if (isCurrent) {

          setParties([]);

          setTotalCount(0);

          setLoadError(
            error?.message ||
            'دریافت فهرست طرف‌حساب‌ها ناموفق بود.'
          );

        }

      } finally {

        if (isCurrent) {
          setIsLoading(false);
        }

      }

    }


    void loadParties();


    // جلوگیری از تغییر State پس از خروج صفحه
    return () => {
      isCurrent = false;
    };

  }, [
    search,
    statusFilter,
    currentPage,
    reloadToken,
  ]);


  // اجرای جست‌وجو
  function handleSearchSubmit(event) {

    event.preventDefault();

    setCurrentPage(1);

    setSearch(searchInput.trim());

  }


  // تغییر فیلتر وضعیت
  function handleStatusChange(nextStatus) {

    setStatusFilter(nextStatus);

    setCurrentPage(1);

  }


  // پاک‌کردن جست‌وجو و فیلترها
  function resetFilters() {

    setSearchInput('');

    setSearch('');

    setStatusFilter('active');

    setCurrentPage(1);

  }


  // تلاش مجدد برای دریافت اطلاعات
  function handleRetry() {

    setLoadError('');

    setReloadToken((previous) => previous + 1);

  }

  // نمایش موقت پیام موفقیت به مدت سه ثانیه
  useEffect(() => {

    if (!successMessage) {
      return undefined;
    }

    const timerId = window.setTimeout(() => {
      setSuccessMessage('');
    }, 3000);

    return () => {
      window.clearTimeout(timerId);
    };

  }, [successMessage]);


  // دریافت نتیجه موفق ایجاد طرف‌حساب
  function handlePartyCreated(result) {

    setIsCreateModalOpen(false);

    // بازگشت فهرست به حالت پیش‌فرض
    setSearchInput('');
    setSearch('');
    setStatusFilter('active');
    setCurrentPage(1);

    // دریافت دوباره اطلاعات از دیتابیس
    setReloadToken((previous) => previous + 1);

    // نمایش پیام متناسب با نتیجه Backend
    setSuccessMessage(
      result.created
        ? `طرف‌حساب «${result.name}» با موفقیت ایجاد شد.`
        : `اطلاعات جدید به پرونده «${result.name}» افزوده شد.`
    );

  }

  // محتوای صفحه
  return (

    <section className="party-list-page">


      {/* فیلترها و جست‌وجو */}
      <form
        className="party-list-toolbar"
        onSubmit={handleSearchSubmit}
      >

        <FormField
          label="جست‌وجوی طرف‌حساب"
          className="party-list-search"
          size="small"
        >

          <input
            type="search"
            value={searchInput}
            onChange={(event) =>
              setSearchInput(event.target.value)
            }
            placeholder="نام، کد یا شماره تماس..."
            autoComplete="off"
          />

        </FormField>


        <div className="party-list-toolbar__actions">

          <Button
            type="submit"
            variant="primary"
            size="small"
          >
            جست‌وجو
          </Button>

        </div>


        <FormField
          label="وضعیت پرونده"
          className="party-list-status"
          size="small"
        >

          <KeyboardSelect
            options={STATUS_OPTIONS}
            value={statusFilter}
            onChange={handleStatusChange}
            ariaLabel="فیلتر وضعیت طرف‌حساب‌ها"
          />

        </FormField>


        <Button
          type="button"
          variant="ghost"
          size="small"
          onClick={resetFilters}
        >
          پاک‌کردن فیلترها
        </Button>

      </form>


      {/* فهرست اصلی طرف‌حساب‌ها */}
      <DataTableShell

        title="فهرست طرف‌حساب‌ها"

        description={
          `${formatNumber(totalCount)} طرف‌حساب`
        }

        // نمایش عملیات ایجاد فقط برای کاربر دارای مجوز
        actions={
          canCreateParties ? (

            <Button
              type="button"
              variant="primary"
              size="small"
              onClick={() => setIsCreateModalOpen(true)}
              startIcon={<span aria-hidden="true">+</span>}
            >
              ایجاد طرف‌حساب
            </Button>

          ) : null
        }

        className="party-list-table-shell"

        bordered

      >


        {/* وضعیت بارگذاری */}
        {isLoading ? (

          <EmptyState
            variant="table"
            title="در حال دریافت اطلاعات..."
            description="فهرست طرف‌حساب‌ها از پایگاه داده دریافت می‌شود."
          />

        ) : loadError ? (

          /* خطای دریافت اطلاعات */
          <div className="party-list-error">

            <Alert
              variant="danger"
              role="alert"
              title="دریافت اطلاعات ناموفق بود."
            >
              {loadError}
            </Alert>

            <Button
              type="button"
              variant="secondary"
              size="small"
              onClick={handleRetry}
            >
              تلاش مجدد
            </Button>

          </div>

        ) : parties.length === 0 ? (

          /* فهرست خالی */
          <EmptyState
            variant="table"
            icon="⌕"
            title="طرف‌حسابی پیدا نشد"
            description="عبارت جست‌وجو یا فیلتر وضعیت را تغییر بده."
          >

            <Button
              type="button"
              variant="secondary"
              size="small"
              onClick={resetFilters}
            >
              پاک‌کردن فیلترها
            </Button>

          </EmptyState>

        ) : (

          /* جدول اطلاعات */
          <table className="ui-data-table party-list-table">

            <thead>

              <tr>

                <th>ردیف</th>

                <th>کد</th>

                <th>نام طرف‌حساب</th>

                <th>نوع</th>

                <th>نقش‌ها</th>

                <th>اطلاعات تماس</th>

                <th>وضعیت</th>

              </tr>

            </thead>


            <tbody>

              {parties.map((party, index) => {

                const primaryContact =
                  getPrimaryContact(party);

                return (

                  <tr key={party.id}>

                    <td>
                      {formatNumber(
                        (currentPage - 1) * PAGE_SIZE +
                        index +
                        1
                      )}
                    </td>


                    <td>
                      <span
                        className="party-list__code"
                        dir="ltr"
                      >
                        {party.partyCode}
                      </span>
                    </td>


                    <td>

                      <div className="party-list__name-cell">

                        <strong>{party.name}</strong>

                      </div>

                    </td>


                    <td>
                      {getPartyTypeLabel(party.partyType)}
                    </td>


                    <td>
                      <PartyRoles roles={party.roles} />
                    </td>


                    <td>

                      {primaryContact ? (

                        <div className="party-list__contact">

                          <span>
                            {primaryContact.type === 'phone'
                              ? 'تلفن'
                              : primaryContact.type === 'email'
                                ? 'ایمیل'
                                : primaryContact.type === 'address'
                                  ? 'نشانی'
                                  : 'سایر'}
                          </span>

                          <strong
                            dir={
                              ['phone', 'email'].includes(
                                primaryContact.type
                              )
                                ? 'ltr'
                                : undefined
                            }
                          >
                            {primaryContact.value}
                          </strong>

                        </div>

                      ) : (

                        <span className="party-list__muted">
                          اطلاعات تماس ثبت نشده
                        </span>

                      )}

                    </td>


                    <td>

                      <StatusBadge
                        variant={
                          party.isActive
                            ? 'success'
                            : 'neutral'
                        }
                      >
                        {party.isActive
                          ? 'فعال'
                          : 'غیرفعال'}
                      </StatusBadge>

                    </td>

                  </tr>

                );

              })}

            </tbody>

          </table>

        )}

      </DataTableShell>

      {/* فرم ایجاد طرف‌حساب */}
      {
        isCreateModalOpen && (

          <PartyCreateModal

            onClose={() => setIsCreateModalOpen(false)}

            onCreated={handlePartyCreated}

          />

        )
      }


      {/* پیام موفقیت عملیات */}
      {
        successMessage && (

          <div
            className="party-list-toast"
            role="status"
            aria-live="polite"
          >
            {successMessage}
          </div>

        )
      }
    </section >

  );

}


export default PartyList;
