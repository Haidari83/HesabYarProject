
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import DataTableShell from '../../components/ui/DataTableShell';
import EmptyState from '../../components/ui/EmptyState';
import FormField from '../../components/ui/FormField';
import KeyboardSelect from '../../components/ui/KeyboardSelect';
import StatusBadge from '../../components/ui/StatusBadge';
import PartyCreateModal from './PartyCreateModal';
import PartyDetailsModal from './PartyDetailsModal';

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

  // شناسه طرف‌حساب انتخاب‌شده برای مشاهده جزئیات
  const [selectedPartyId, setSelectedPartyId] = useState(null);
  // پیام موفقیت ایجاد یا تکمیل پرونده
  const [successMessage, setSuccessMessage] = useState('');
  // عبارت جست‌وجوی واردشده توسط کاربر
  const [searchInput, setSearchInput] = useState('');

  // عبارت جست‌وجوی اعمال‌شده
  const [search, setSearch] = useState('');


  // فیلتر وضعیت پرونده
  const [statusFilter, setStatusFilter] = useState('active');


  // فیلتر نقش طرف‌حساب
  const [roleFilter, setRoleFilter] = useState('all');


  // نقش‌های فعال دریافتی از دیتابیس
  const [roleOptions, setRoleOptions] = useState([]);

  const [isLoadingRoles, setIsLoadingRoles] = useState(true);

  const [roleOptionsError, setRoleOptionsError] = useState('');

  const [rolesReloadToken, setRolesReloadToken] = useState(0);

  // وضعیت دریافت صفحه نخست
  const [isLoading, setIsLoading] = useState(true);


  // وضعیت دریافت موارد بعدی
  const [isLoadingMore, setIsLoadingMore] = useState(false);


  // خطای دریافت صفحه نخست
  const [loadError, setLoadError] = useState('');


  // خطای دریافت موارد بعدی
  const [loadMoreError, setLoadMoreError] = useState('');


  // شناسه اجرای دوباره دریافت اطلاعات
  const [reloadToken, setReloadToken] = useState(0);


  // شناسه نسخه درخواست‌ها برای جلوگیری از اعمال پاسخ قدیمی
  const requestVersionRef = useRef(0);


  // جلوگیری از ارسال هم‌زمان چند درخواست بارگذاری بعدی
  const loadingMoreRef = useRef(false);


  // محل قرارگیری نشانگر اسکرول پیوسته
  const loadMoreSentinelRef = useRef(null);

  // آماده‌سازی فهرست برای دریافت مجدد اطلاعات
  function preparePartiesReload() {

    // بی‌اعتبار کردن درخواست‌های قبلی
    requestVersionRef.current += 1;

    // آزادکردن قفل دریافت موارد بعدی
    loadingMoreRef.current = false;

    // پاک‌سازی فهرست قبلی
    setParties([]);

    setTotalCount(0);

    // آماده‌سازی وضعیت بارگذاری
    setIsLoading(true);

    setIsLoadingMore(false);

    // پاک‌سازی خطاهای قبلی
    setLoadError('');

    setLoadMoreError('');

  }

  // دریافت فهرست نقش‌های فعال از دیتابیس
  useEffect(() => {

    let isCurrent = true;


    async function loadRoleOptions() {

      setIsLoadingRoles(true);

      setRoleOptionsError('');


      try {

        const listRoles =
          window.hesabyar?.parties?.listRoles;


        if (typeof listRoles !== 'function') {

          throw new Error(
            'ارتباط با سرویس دریافت نقش‌های طرف‌حساب برقرار نیست.'
          );

        }


        const result = await listRoles();


        if (
          !Array.isArray(result) ||
          !result.every(
            (role) =>
              typeof role?.code === 'string' &&
              typeof role?.name === 'string'
          )
        ) {

          throw new Error(
            'فهرست نقش‌های دریافتی معتبر نیست.'
          );

        }


        if (isCurrent) {
          setRoleOptions(result);
        }

      } catch (error) {

        if (isCurrent) {

          setRoleOptionsError(
            error?.message ||
            'دریافت فهرست نقش‌ها ناموفق بود.'
          );

        }

      } finally {

        if (isCurrent) {
          setIsLoadingRoles(false);
        }

      }

    }


    void loadRoleOptions();


    return () => {
      isCurrent = false;
    };

  }, [rolesReloadToken]);

  // دریافت صفحه نخست طرف‌حساب‌ها از SQLite
  useEffect(() => {

    let isCurrent = true;


    // ایجاد شناسه جدید برای درخواست جاری
    const requestVersion =
      requestVersionRef.current + 1;

    requestVersionRef.current = requestVersion;

    // آزادکردن قفل درخواست‌های قبلی
    loadingMoreRef.current = false

    async function loadParties() {

      try {

        const listParties =
          window.hesabyar?.parties?.list;


        if (typeof listParties !== 'function') {

          throw new Error(
            'ارتباط با سرویس فهرست طرف‌حساب‌ها برقرار نیست.'
          );

        }


        // دریافت ۲۰ رکورد نخست با فیلترهای فعال
        const result = await listParties({

          search,

          status: statusFilter,

          roleCode:
            roleFilter === 'all'
              ? null
              : roleFilter,

          limit: PAGE_SIZE,

          offset: 0,

        });


        // جلوگیری از اعمال پاسخ درخواست قدیمی
        if (
          !isCurrent ||
          requestVersion !== requestVersionRef.current
        ) {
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


        setParties(result.parties);

        setTotalCount(result.totalCount);

      } catch (error) {

        if (
          isCurrent &&
          requestVersion === requestVersionRef.current
        ) {

          setParties([]);

          setTotalCount(0);

          setLoadError(
            error?.message ||
            'دریافت فهرست طرف‌حساب‌ها ناموفق بود.'
          );

        }

      } finally {

        if (
          isCurrent &&
          requestVersion === requestVersionRef.current
        ) {
          setIsLoading(false);
        }

      }

    }


    void loadParties();


    return () => {

      isCurrent = false;


      // بی‌اعتبار کردن درخواست‌های قبلی
      if (requestVersionRef.current === requestVersion) {
        requestVersionRef.current += 1;
      }

    };

  }, [
    search,
    statusFilter,
    roleFilter,
    reloadToken,
  ]);

  // آیا هنوز طرف‌حساب دریافت‌نشده وجود دارد؟
  const hasMore = parties.length < totalCount;


  // دریافت موارد بعدی هنگام نزدیک‌شدن کاربر به انتهای فهرست
  const handleLoadMore = useCallback(async () => {

    if (
      isLoading ||
      isLoadingMore ||
      loadingMoreRef.current ||
      !hasMore ||
      loadError
    ) {
      return;
    }


    const listParties =
      window.hesabyar?.parties?.list;


    if (typeof listParties !== 'function') {

      setLoadMoreError(
        'ارتباط با سرویس فهرست طرف‌حساب‌ها برقرار نیست.'
      );

      return;

    }


    // نگهداری وضعیت درخواست فعلی
    const requestVersion = requestVersionRef.current;


    // تعداد رکوردهای دریافت‌شده، محل شروع درخواست بعدی است.
    const offset = parties.length;


    loadingMoreRef.current = true;

    setIsLoadingMore(true);

    setLoadMoreError('');


    try {

      const result = await listParties({

        search,

        status: statusFilter,

        roleCode:
          roleFilter === 'all'
            ? null
            : roleFilter,

        limit: PAGE_SIZE,

        offset,

      });


      // پاسخ فیلتر یا درخواست قبلی نباید وارد فهرست جدید شود.
      if (requestVersion !== requestVersionRef.current) {
        return;
      }


      if (
        !result ||
        !Array.isArray(result.parties) ||
        !Number.isSafeInteger(result.totalCount) ||
        result.totalCount < 0
      ) {

        throw new Error(
          'اطلاعات دریافتی موارد بعدی معتبر نیست.'
        );

      }


      // افزودن رکوردهای جدید به انتهای فهرست
      setParties((previous) => [

        ...previous,

        ...result.parties,

      ]);


      // اگر تعداد دریافتی کمتر از اندازه درخواست باشد،
      // انتهای فهرست رسیده‌ایم.
      if (result.parties.length < PAGE_SIZE) {

        setTotalCount(
          Math.min(
            result.totalCount,
            offset + result.parties.length
          )
        );

      } else {

        setTotalCount(result.totalCount);

      }

    } catch (error) {

      if (requestVersion === requestVersionRef.current) {

        setLoadMoreError(
          error?.message ||
          'دریافت موارد بعدی ناموفق بود.'
        );

      }

    } finally {

      if (requestVersion === requestVersionRef.current) {

        loadingMoreRef.current = false;

        setIsLoadingMore(false);

      }

    }

  }, [
    hasMore,
    isLoading,
    isLoadingMore,
    loadError,
    parties.length,
    search,
    statusFilter,
    roleFilter,
  ]);

  // تشخیص نزدیک‌شدن کاربر به انتهای فهرست
  useEffect(() => {

    const sentinel = loadMoreSentinelRef.current;


    if (
      !sentinel ||
      !hasMore ||
      isLoading ||
      isLoadingMore ||
      loadError ||
      loadMoreError
    ) {
      return undefined;
    }


    if (typeof IntersectionObserver === 'undefined') {
      return undefined;
    }


    // اسکرول اصلی حساب‌یار داخل این محفظه انجام می‌شود.
    const scrollRoot = sentinel.closest(
      '.app-layout__main'
    );


    const observer = new IntersectionObserver(

      (entries) => {

        const shouldLoadMore = entries.some(
          (entry) => entry.isIntersecting
        );


        if (shouldLoadMore) {
          void handleLoadMore();
        }

      },

      {
        root: scrollRoot,

        // ۳۲۰ پیکسل پیش از رسیدن به انتها، درخواست بعدی آغاز می‌شود.
        rootMargin: '0px 0px 320px 0px',

        threshold: 0,

      }

    );


    observer.observe(sentinel);


    return () => {
      observer.disconnect();
    };

  }, [
    handleLoadMore,
    hasMore,
    isLoading,
    isLoadingMore,
    loadError,
    loadMoreError,
  ]);

  // اجرای جست‌وجو
  function handleSearchSubmit(event) {

    event.preventDefault();

    const nextSearch = searchInput.trim();

    if (nextSearch === search) {
      return;
    }

    preparePartiesReload();

    setSearch(nextSearch);

  }

  // تغییر فیلتر وضعیت
  function handleStatusChange(nextStatus) {

    if (nextStatus === statusFilter) {
      return;
    }

    preparePartiesReload();
    setStatusFilter(nextStatus);

  }

  // تغییر فیلتر نقش
  function handleRoleChange(nextRole) {

    if (nextRole === roleFilter) {
      return;
    }

    preparePartiesReload();

    setRoleFilter(nextRole);

  }


  // پاک‌کردن جست‌وجو و تمام فیلترها
  function resetFilters() {

    const hasAppliedFilters =
      Boolean(search) ||
      statusFilter !== 'active' ||
      roleFilter !== 'all';


    setSearchInput('');


    // اگر فیلتر اعمال‌شده‌ای وجود ندارد،
    // فقط ورودی جست‌وجو پاک می‌شود.
    if (!hasAppliedFilters) {
      return;
    }


    preparePartiesReload();

    setSearch('');

    setStatusFilter('active');

    setRoleFilter('all');

  }

  // تلاش مجدد برای دریافت اطلاعات
  function handleRetry() {

    preparePartiesReload('');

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
    setRoleFilter('all');

    // دریافت دوباره اطلاعات از دیتابیس
    setReloadToken((previous) => previous + 1);

    // نمایش پیام متناسب با نتیجه Backend
    setSuccessMessage(
      result.created
        ? `طرف‌حساب «${result.name}» با موفقیت ایجاد شد.`
        : `اطلاعات جدید به پرونده «${result.name}» افزوده شد.`
    );

  }

  // بازخوانی فهرست پس از ویرایش یا مدیریت پرونده
  function handlePartyDetailsChanged(message) {

    // فهرست با همان فیلترهای فعلی دوباره از دیتابیس خوانده می‌شود.
    preparePartiesReload();

    setReloadToken((previous) => previous + 1);

    // نمایش پیام موفقیت در اعلان پایین صفحه
    setSuccessMessage(message);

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

        {/* فیلتر نقش طرف‌حساب */}
        <FormField

          label="نقش طرف‌حساب"

          className="party-list-role"

          size="small"

        >

          <KeyboardSelect

            options={[
              {
                value: 'all',
                label: 'همه نقش‌ها',
              },

              ...roleOptions.map((role) => ({
                value: role.code,
                label: role.name,
              })),


            ]}

            value={roleFilter}

            onChange={handleRoleChange}

            ariaLabel="فیلتر نقش طرف‌حساب‌ها"

            disabled={
              isLoadingRoles ||
              Boolean(roleOptionsError)
            }

          />

        </FormField>


        {/* خطای دریافت نقش‌ها */}
        {roleOptionsError && (

          <div className="party-list-role-error">

            <span role="alert">
              {roleOptionsError}
            </span>

            <Button

              type="button"

              variant="secondary"

              size="small"

              onClick={() =>
                setRolesReloadToken(
                  (previous) => previous + 1
                )
              }

            >
              دریافت دوباره نقش‌ها

            </Button>

          </div>

        )}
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
          `نمایش ${formatNumber(parties.length)} از ${formatNumber(totalCount)} طرف‌حساب`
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
                <th>عملیات</th>
              </tr>

            </thead>

            <tbody>

              {parties.map((party, index) => {

                const primaryContact =
                  getPrimaryContact(party);

                return (

                  <tr key={party.id}>

                    <td>
                      {formatNumber(index + 1)}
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

                    <td>

                      <Button
                        type="button"
                        variant="secondary"
                        size="small"
                        onClick={() => setSelectedPartyId(party.id)}
                      >
                        مشاهده/ویرایش اطلاعات
                      </Button>

                    </td>
                  </tr>

                );

              })}

            </tbody>

          </table>

        )}

      </DataTableShell>

      {/* نشانگر بارگذاری تدریجی */}
      {!isLoading &&
        !loadError &&
        parties.length > 0 &&
        hasMore && (

          <div
            ref={loadMoreSentinelRef}
            className="party-list-infinite-scroll"
            aria-live="polite"
          >

            {isLoadingMore ? (

              <span>
                در حال دریافت طرف‌حساب‌های بعدی...
              </span>

            ) : loadMoreError ? (

              <div className="party-list-infinite-scroll__error">

                <Alert
                  variant="danger"
                  role="alert"
                >
                  {loadMoreError}
                </Alert>

                <Button

                  type="button"

                  variant="secondary"

                  size="small"

                  onClick={() => void handleLoadMore()}

                >
                  تلاش دوباره

                </Button>

              </div>

            ) : (

              <span>
                برای مشاهده موارد بعدی به پایین بروید.
              </span>

            )}

          </div>

        )
      }


      {/* نمایش پایان فهرست */}
      {!isLoading &&
        !loadError &&
        parties.length > 0 &&
        !hasMore && (

          <div className="party-list-infinite-scroll">

            تمام {formatNumber(totalCount)} طرف‌حساب نمایش داده شدند.

          </div>

        )}

      {/* فرم ایجاد طرف‌حساب */}
      {
        isCreateModalOpen && (

          <PartyCreateModal

            onClose={() => setIsCreateModalOpen(false)}

            onCreated={handlePartyCreated}

          />

        )
      }

      {/* نمایش جزئیات طرف‌حساب انتخاب‌شده */}
      {selectedPartyId && (

        <PartyDetailsModal

          partyId={selectedPartyId}
          currentUser={currentUser}

          onChanged={handlePartyDetailsChanged}

          onClose={() => setSelectedPartyId(null)}

        />

      )}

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
