import { useEffect, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import FormField from '../../components/ui/FormField';
import KeyboardSelect from '../../components/ui/KeyboardSelect';
import StatusBadge from '../../components/ui/StatusBadge';
import ModalShell from '../../components/ui/ModalShell';

import './party-details-modal.css';


// گزینه‌های نوع اطلاعات تماس
const CONTACT_TYPE_OPTIONS = [
  { value: 'phone', label: 'شماره تماس' },
  { value: 'email', label: 'ایمیل' },
  { value: 'address', label: 'نشانی' },
  { value: 'other', label: 'سایر' },
];


// عنوان نمایشی نوع هویت
function getPartyTypeLabel(type) {

  const labels = {
    person: 'شخص',
    company: 'شرکت',
    system: 'سیستمی',
  };

  return labels[type] ?? 'نامشخص';

}


// عنوان نمایشی نوع اطلاعات تماس
function getContactTypeLabel(type) {

  const labels = {
    phone: 'شماره تماس',
    email: 'ایمیل',
    address: 'نشانی',
    other: 'سایر',
  };

  return labels[type] ?? 'نامشخص';

}


// بررسی مجوز عملیاتی کاربر
function hasPermission(user, permission) {

  return (
    user?.role === 'admin' ||
    user?.permissions?.includes(permission) === true
  );

}


// پنجره مشاهده و مدیریت پرونده طرف‌حساب
function PartyDetailsModal({
  partyId,
  currentUser,
  onClose,
  onChanged,
}) {

  // اطلاعات اصلی پرونده
  const [party, setParty] = useState(null);

  // وضعیت دریافت اطلاعات
  const [isLoading, setIsLoading] = useState(true);

  // خطای دریافت پرونده
  const [loadError, setLoadError] = useState('');

  // شناسه تلاش مجدد
  const [reloadToken, setReloadToken] = useState(0);

  // وضعیت اجرای عملیات
  const [isWorking, setIsWorking] = useState(false);

  // خطای عملیات
  const [actionError, setActionError] = useState('');

  // تأییدیه عملیات تخریبی
  const [pendingConfirmation, setPendingConfirmation] = useState(null);


  // وضعیت فرم ویرایش نام
  const [isEditingName, setIsEditingName] = useState(false);

  const [nameDraft, setNameDraft] = useState('');

  const [nameConflictPending, setNameConflictPending] = useState(false);


  // وضعیت فرم اطلاعات تماس
  const [contactForm, setContactForm] = useState({
    type: 'phone',
    value: '',
    label: '',
    isPrimary: false,
  });

  const [contactConflictPending, setContactConflictPending] =
    useState(false);


  // گزینه‌های نقش‌های قابل اختصاص
  const [roleOptions, setRoleOptions] = useState([]);

  const [selectedRoleCode, setSelectedRoleCode] = useState('');

  const [isLoadingRoles, setIsLoadingRoles] = useState(true);

  const [roleOptionsError, setRoleOptionsError] = useState('');

  const [rolesReloadToken, setRolesReloadToken] = useState(0);


  // مجوزهای مستقل مدیریت پرونده
  const canUpdate = hasPermission(
    currentUser,
    'parties.update'
  );

  const canDeactivate = hasPermission(
    currentUser,
    'parties.deactivate'
  );

  const canManageContacts = hasPermission(
    currentUser,
    'parties.contacts.manage'
  );

  const canManageRoles = hasPermission(
    currentUser,
    'parties.roles.manage'
  );


  // دریافت جزئیات طرف‌حساب از SQLite
  useEffect(() => {

    let isCurrent = true;


    async function loadPartyDetails() {

      setIsLoading(true);

      setLoadError('');


      try {

        const getDetails =
          window.hesabyar?.parties?.getDetails;


        if (typeof getDetails !== 'function') {

          throw new Error(
            'سرویس دریافت جزئیات طرف‌حساب در دسترس نیست.'
          );

        }


        const result = await getDetails(partyId);


        if (
          !result ||
          result.id !== partyId ||
          !Array.isArray(result.roles) ||
          !Array.isArray(result.contacts)
        ) {

          throw new Error(
            'اطلاعات دریافتی پرونده معتبر نیست.'
          );

        }


        if (isCurrent) {

          setParty(result);

          setNameDraft(result.name);

        }

      } catch (error) {

        if (isCurrent) {

          setLoadError(
            error?.message ||
            'دریافت اطلاعات طرف‌حساب ناموفق بود.'
          );

        }

      } finally {

        if (isCurrent) {
          setIsLoading(false);
        }

      }

    }


    void loadPartyDetails();


    return () => {
      isCurrent = false;
    };

  }, [partyId, reloadToken]);


  // دریافت نقش‌های قابل اختصاص از Backend
  useEffect(() => {

    let isCurrent = true;


    async function loadRoles() {

      if (!canManageRoles) {

        setIsLoadingRoles(false);

        return;

      }


      setIsLoadingRoles(true);

      setRoleOptionsError('');


      try {

        const listRoles =
          window.hesabyar?.parties?.listRoles;


        if (typeof listRoles !== 'function') {

          throw new Error(
            'سرویس دریافت نقش‌های طرف‌حساب در دسترس نیست.'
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


    void loadRoles();


    return () => {
      isCurrent = false;
    };

  }, [canManageRoles, rolesReloadToken]);


  // بررسی و اعمال نتیجه عملیات در رابط
  function applyPartyResult(result, successMessage) {

    if (
      !result ||
      result.id !== partyId ||
      !Array.isArray(result.roles) ||
      !Array.isArray(result.contacts)
    ) {

      throw new Error(
        'پاسخ دریافتی از سرویس مدیریت طرف‌حساب معتبر نیست.'
      );

    }


    setParty(result);

    setNameDraft(result.name);

    setActionError('');

    setPendingConfirmation(null);

    onChanged?.(successMessage);

  }


  // اجرای عملیات‌های عمومی مدیریت پرونده
  async function runMutation(
    methodName,
    args,
    successMessage
  ) {

    if (isWorking) {
      return false;
    }


    setIsWorking(true);

    setActionError('');


    try {

      const method =
        window.hesabyar?.parties?.[methodName];


      if (typeof method !== 'function') {

        throw new Error(
          'سرویس موردنیاز برای این عملیات در دسترس نیست.'
        );

      }


      const result = await method(...args);


      applyPartyResult(
        result,
        successMessage
      );

      return true;

    } catch (error) {

      setActionError(
        error?.message ||
        'اجرای عملیات ناموفق بود.'
      );

      return false;

    } finally {

      setIsWorking(false);

    }

  }


  // شروع ویرایش نام طرف‌حساب
  function handleStartNameEdit() {

    setNameDraft(party.name);

    setNameConflictPending(false);

    setActionError('');

    setIsEditingName(true);

  }


  // ذخیره نام جدید و بررسی تعارض احتمالی
  async function handleSaveName(confirmNameConflict = false) {

    if (isWorking) {
      return;
    }


    const name = nameDraft.trim();


    if (!name || name.length > 150) {

      setActionError(
        'نام طرف‌حساب باید بین ۱ تا ۱۵۰ نویسه باشد.'
      );

      return;

    }


    if (name === party.name) {

      setIsEditingName(false);

      setNameConflictPending(false);

      setActionError('');

      return;

    }


    setIsWorking(true);

    setActionError('');


    try {

      const updateParty =
        window.hesabyar?.parties?.update;


      if (typeof updateParty !== 'function') {

        throw new Error(
          'سرویس ویرایش طرف‌حساب در دسترس نیست.'
        );

      }


      const result = await updateParty(

        partyId,

        {
          name,

          ...(confirmNameConflict
            ? { confirmNameConflict: true }
            : {}),

        }

      );


      applyPartyResult(
        result,
        `نام طرف‌حساب به «${result.name}» تغییر کرد.`
      );


      setIsEditingName(false);

      setNameConflictPending(false);

    } catch (error) {

      const message =
        error?.message ||
        'ویرایش نام طرف‌حساب ناموفق بود.';


      if (
        !confirmNameConflict &&
        message.includes('نام مشابه در پرونده دیگری وجود دارد')
      ) {

        setNameConflictPending(true);

        setActionError(
          'نام مشابه در پرونده دیگری وجود دارد. پیش از ذخیره، تأیید کن که این دو پرونده هویت مستقلی دارند.'
        );

      } else {

        setActionError(message);

      }

    } finally {

      setIsWorking(false);

    }

  }


  // تغییر مقدار فرم اطلاعات تماس
  function updateContactField(key, value) {

    setContactForm((previous) => ({
      ...previous,
      [key]: value,
    }));

    setContactConflictPending(false);

    setActionError('');

  }


  // افزودن اطلاعات تماس
  async function handleAddContact(confirmSharedContact = false) {

    if (isWorking) {
      return;
    }


    if (!contactForm.value.trim()) {

      setActionError(
        'مقدار اطلاعات تماس را وارد کن.'
      );

      return;

    }


    setIsWorking(true);

    setActionError('');


    try {

      const addContact =
        window.hesabyar?.parties?.addContact;


      if (typeof addContact !== 'function') {

        throw new Error(
          'سرویس افزودن اطلاعات تماس در دسترس نیست.'
        );

      }


      const result = await addContact(

        partyId,

        {
          ...contactForm,

          value: contactForm.value.trim(),

          label: contactForm.label.trim(),

          confirmSharedContact,

        }

      );


      applyPartyResult(
        result,
        'اطلاعات تماس با موفقیت ذخیره شد.'
      );


      setContactForm({
        type: 'phone',
        value: '',
        label: '',
        isPrimary: false,
      });

      setContactConflictPending(false);

    } catch (error) {

      const message =
        error?.message ||
        'افزودن اطلاعات تماس ناموفق بود.';


      if (
        !confirmSharedContact &&
        message.includes('اطلاعات تماس') &&
        message.includes('پرونده')
      ) {

        setContactConflictPending(true);

        setActionError(
          'این اطلاعات تماس در پرونده دیگری نیز ثبت شده است. تنها در صورت اطمینان از مشترک‌بودن این راه ارتباطی، ادامه بده.'
        );

      } else {

        setActionError(message);

      }

    } finally {

      setIsWorking(false);

    }

  }


  // تعیین عملیات نیازمند تأیید
  function requestConfirmation(action) {

    setActionError('');

    setPendingConfirmation(action);

  }


  // اجرای عملیات پس از تأیید کاربر
  async function handleConfirmPendingAction() {

    if (!pendingConfirmation) {
      return;
    }


    const action = pendingConfirmation;


    if (action.type === 'party') {

      await runMutation(

        'setActive',

        [partyId, false],

        `پرونده «${party.name}» غیرفعال شد.`

      );

      return;

    }


    if (action.type === 'contact') {

      await runMutation(

        'setContactActive',

        [action.contactId, false],

        'اطلاعات تماس غیرفعال شد.'

      );

      return;

    }


    if (action.type === 'role') {

      await runMutation(

        'setRoleActive',

        [partyId, action.roleCode, false],

        `نقش «${action.roleName}» غیرفعال شد.`

      );

    }

  }


  // فعال‌سازی دوباره پرونده
  function handleActivateParty() {

    void runMutation(

      'setActive',

      [partyId, true],

      `پرونده «${party.name}» دوباره فعال شد.`

    );

  }


  // فعال‌سازی دوباره یک نقش
  function handleActivateRole(role) {

    void runMutation(

      'setRoleActive',

      [partyId, role.code, true],

      `نقش «${role.name}» دوباره به پرونده افزوده شد.`

    );

  }


  // افزودن نقش جدید
  async function handleAddRole(event) {

    event.preventDefault();


    if (!selectedRoleCode) {

      setActionError(
        'ابتدا نقش موردنظر را انتخاب کن.'
      );

      return;

    }


    const selectedRole = roleOptions.find(
      (role) => role.code === selectedRoleCode
    );


    if (!selectedRole) {

      setActionError(
        'نقش انتخاب‌شده معتبر نیست.'
      );

      return;

    }


    const succeeded = await runMutation(

      'setRoleActive',

      [partyId, selectedRoleCode, true],

      `نقش «${selectedRole.name}» به پرونده افزوده شد.`

    );


    if (succeeded) {
      setSelectedRoleCode('');
    }

  }


  // تلاش مجدد برای دریافت اطلاعات پرونده
  function handleRetry() {

    setParty(null);

    setLoadError('');

    setIsLoading(true);

    setReloadToken((previous) => previous + 1);

  }


  // نقش‌هایی که در حال حاضر به پرونده اختصاص داده نشده‌اند
  const activeRoleCodes = new Set(
    (party?.roles ?? [])
      .filter((role) => role.isActive)
      .map((role) => role.code)
  );


  const availableRoles = roleOptions.filter((role) => (

    !activeRoleCodes.has(role.code) &&

    (
      party?.partyType !== 'system' ||
      role.code === 'customer'
    )

  ));


  // متن تأیید عملیات
  function getConfirmationMessage() {

    if (pendingConfirmation?.type === 'party') {

      return (
        'پرونده غیرفعال می‌شود و در فهرست فعال‌ها نمایش داده نخواهد شد. سوابق و اسناد قبلی حذف نمی‌شوند.'
      );

    }


    if (pendingConfirmation?.type === 'contact') {

      return (
        'این اطلاعات تماس غیرفعال می‌شود و از اطلاعات تماس فعال پرونده کنار می‌رود. سابقه آن حفظ خواهد شد.'
      );

    }


    if (pendingConfirmation?.type === 'role') {

      return (
        `نقش «${pendingConfirmation.roleName}» از نقش‌های فعال این پرونده خارج می‌شود؛ سابقه تخصیص حذف نخواهد شد.`
      );

    }


    return '';

  }


  return (

    <ModalShell

      open

      size="large"

      className="party-details-modal"

      ariaLabelledBy="party-details-title"

      ariaDescribedBy="party-details-description"

      onClose={onClose}

      closeDisabled={isWorking}

      animated

    >

      <ModalShell.Header

        title={party?.name ?? 'پرونده طرف‌حساب'}

        titleId="party-details-title"

        description={
          party
            ? `کد طرف‌حساب: ${party.partyCode}`
            : 'مشاهده و مدیریت اطلاعات پرونده'
        }

        descriptionId="party-details-description"

        onClose={onClose}

        closeDisabled={isWorking}

      />


      <ModalShell.Body

        scrollable

        padded

        className="party-details-modal__body"

      >

        {isLoading ? (

          <div
            className="party-details-modal__state"
            role="status"
          >
            در حال دریافت اطلاعات پرونده...
          </div>

        ) : loadError ? (

          <div className="party-details-modal__state">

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

        ) : party ? (

          <>

            {actionError && (

              <Alert
                variant="danger"
                role="alert"
                title="اجرای عملیات ناموفق بود."
              >
                {actionError}
              </Alert>

            )}


            {/* تأیید عملیات غیرفعال‌سازی */}
            {pendingConfirmation && (

              <div className="party-details-confirmation">

                <Alert
                  variant="warning"
                  title="تأیید عملیات"
                >
                  {getConfirmationMessage()}
                </Alert>

                <div className="party-details-actions">

                  <Button
                    type="button"
                    variant="danger"
                    size="small"
                    loading={isWorking}
                    onClick={handleConfirmPendingAction}
                  >
                    تأیید غیرفعال‌سازی
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    size="small"
                    disabled={isWorking}
                    onClick={() => setPendingConfirmation(null)}
                  >
                    انصراف
                  </Button>

                </div>

              </div>

            )}


            {/* اطلاعات اصلی طرف‌حساب */}
            <section className="party-details-section">

              <div className="party-details-section__heading">

                <div>
                  <h3>اطلاعات اصلی</h3>
                  <p>مشخصات هویتی و وضعیت پرونده</p>
                </div>

                <div className="party-details-actions">

                  {canDeactivate && party.partyType !== 'system' && (

                    party.isActive ? (

                      <Button
                        type="button"
                        variant="danger"
                        size="small"
                        disabled={isWorking}
                        onClick={() => requestConfirmation({
                          type: 'party',
                        })}
                      >
                        غیرفعال‌سازی پرونده
                      </Button>

                    ) : (

                      <Button
                        type="button"
                        variant="success"
                        size="small"
                        loading={isWorking}
                        onClick={handleActivateParty}
                      >
                        فعال‌سازی پرونده
                      </Button>

                    )

                  )}

                </div>

              </div>


              <div className="party-details-grid">

                <div className="party-details-item">

                  <span>نام طرف‌حساب</span>

                  <strong>{party.name}</strong>

                </div>


                <div className="party-details-item">

                  <span>کد طرف‌حساب</span>

                  <strong dir="ltr">
                    {party.partyCode}
                  </strong>

                </div>


                <div className="party-details-item">

                  <span>نوع هویت</span>

                  <strong>
                    {getPartyTypeLabel(party.partyType)}
                  </strong>

                </div>


                <div className="party-details-item">

                  <span>وضعیت پرونده</span>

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

                </div>

              </div>


              {canUpdate && party.partyType !== 'system' && (

                <div className="party-details-edit">

                  {!isEditingName ? (

                    <Button
                      type="button"
                      variant="secondary"
                      size="small"
                      disabled={isWorking}
                      onClick={handleStartNameEdit}
                    >
                      ویرایش نام
                    </Button>

                  ) : (

                    <form
                      className="party-details-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void handleSaveName(false);
                      }}
                    >

                      <FormField
                        label="نام طرف‌حساب"
                        className="party-details-form__field"
                      >

                        <input
                          type="text"
                          value={nameDraft}
                          maxLength={150}
                          autoComplete="off"
                          disabled={isWorking}
                          onChange={(event) => {
                            setNameDraft(event.target.value);
                            setNameConflictPending(false);
                            setActionError('');
                          }}
                        />

                      </FormField>


                      <div className="party-details-actions">

                        <Button
                          type="submit"
                          variant="primary"
                          size="small"
                          loading={isWorking}
                        >
                          ذخیره نام
                        </Button>

                        <Button
                          type="button"
                          variant="secondary"
                          size="small"
                          disabled={isWorking}
                          onClick={() => {
                            setIsEditingName(false);
                            setNameConflictPending(false);
                            setNameDraft(party.name);
                            setActionError('');
                          }}
                        >
                          انصراف
                        </Button>

                      </div>


                      {nameConflictPending && (

                        <Alert variant="warning">

                          <p>
                            تأیید می‌کنم این طرف‌حساب با وجود نام مشابه، هویتی مستقل دارد.
                          </p>

                          <Button
                            type="button"
                            variant="warning"
                            size="small"
                            loading={isWorking}
                            onClick={() => handleSaveName(true)}
                          >
                            تأیید و ذخیره نام
                          </Button>

                        </Alert>

                      )}

                    </form>

                  )}

                </div>

              )}

            </section>


            {/* نقش‌های پرونده */}
            <section className="party-details-section">

              <div className="party-details-section__heading">

                <div>
                  <h3>نقش‌های طرف‌حساب</h3>
                  <p>
                    نقش‌های فعال و سوابق غیرفعال‌شده
                  </p>
                </div>

              </div>


              {party.roles.length === 0 ? (

                <p className="party-details-muted">
                  هیچ نقشی برای این طرف‌حساب ثبت نشده است.
                </p>

              ) : (

                <div className="party-details-list">

                  {party.roles.map((role) => {

                    const canReactivate = roleOptions.some(
                      (option) => option.code === role.code
                    );


                    return (

                      <div
                        className="party-details-list__item"
                        key={role.id}
                      >

                        <div className="party-details-list__main">

                          <strong>{role.name}</strong>

                          <StatusBadge
                            variant={
                              role.isActive
                                ? 'success'
                                : 'neutral'
                            }
                          >
                            {role.isActive
                              ? 'فعال'
                              : 'غیرفعال'}
                          </StatusBadge>

                        </div>


                        {canManageRoles && party.isActive && (

                          role.isActive ? (

                            <Button
                              type="button"
                              variant="ghost"
                              size="small"
                              disabled={isWorking}
                              onClick={() => requestConfirmation({
                                type: 'role',
                                roleCode: role.code,
                                roleName: role.name,
                              })}
                            >
                              غیرفعال‌سازی نقش
                            </Button>

                          ) : canReactivate ? (

                            <Button
                              type="button"
                              variant="secondary"
                              size="small"
                              loading={isWorking}
                              onClick={() => handleActivateRole(role)}
                            >
                              فعال‌سازی دوباره
                            </Button>

                          ) : null

                        )}

                      </div>

                    );

                  })}

                </div>

              )}


              {canManageRoles && party.isActive && (

                <div className="party-details-management">

                  <h4>افزودن نقش به پرونده</h4>


                  {roleOptionsError ? (

                    <div className="party-details-state-error">

                      <Alert
                        variant="danger"
                        role="alert"
                      >
                        {roleOptionsError}
                      </Alert>

                      <Button
                        type="button"
                        variant="secondary"
                        size="small"
                        disabled={isLoadingRoles}
                        onClick={() => {
                          setRolesReloadToken(
                            (previous) => previous + 1
                          );
                        }}
                      >
                        دریافت دوباره نقش‌ها
                      </Button>

                    </div>

                  ) : isLoadingRoles ? (

                    <p className="party-details-muted">
                      در حال دریافت نقش‌ها...
                    </p>

                  ) : availableRoles.length === 0 ? (

                    <p className="party-details-muted">
                      نقش فعال دیگری برای اختصاص به این پرونده وجود ندارد.
                    </p>

                  ) : (

                    <form
                      className="party-details-form party-details-form--inline"
                      onSubmit={handleAddRole}
                    >

                      <FormField
                        label="نقش جدید"
                        className="party-details-form__field"
                      >

                        <KeyboardSelect
                          value={selectedRoleCode}
                          options={[
                            {
                              value: '',
                              label: 'انتخاب نقش',
                            },
                            ...availableRoles.map((role) => ({
                              value: role.code,
                              label: role.name,
                            })),
                          ]}
                          onChange={setSelectedRoleCode}
                          disabled={isWorking || isLoadingRoles}
                          ariaLabel="انتخاب نقش جدید"
                        />

                      </FormField>


                      <Button
                        type="submit"
                        variant="primary"
                        size="small"
                        loading={isWorking}
                      >
                        افزودن نقش
                      </Button>

                    </form>

                  )}

                </div>

              )}

            </section>


            {/* اطلاعات تماس */}
            <section className="party-details-section">

              <div className="party-details-section__heading">

                <div>
                  <h3>اطلاعات تماس</h3>
                  <p>
                    راه‌های ارتباطی و سوابق اطلاعات تماس
                  </p>
                </div>

              </div>


              {party.contacts.length === 0 ? (

                <p className="party-details-muted">
                  اطلاعات تماسی ثبت نشده است.
                </p>

              ) : (

                <div className="party-details-list">

                  {party.contacts.map((contact) => (

                    <div
                      className="party-details-contact"
                      key={contact.id}
                    >

                      <div className="party-details-contact__main">

                        <span>
                          {getContactTypeLabel(contact.type)}
                        </span>

                        <strong
                          dir={
                            ['phone', 'email'].includes(contact.type)
                              ? 'ltr'
                              : undefined
                          }
                        >
                          {contact.value}
                        </strong>

                        {contact.label && (
                          <small>{contact.label}</small>
                        )}

                      </div>


                      <div className="party-details-contact__actions">

                        <div className="party-details-contact__badges">

                          {contact.isPrimary && (

                            <StatusBadge variant="info">
                              اصلی
                            </StatusBadge>

                          )}

                          <StatusBadge
                            variant={
                              contact.isActive
                                ? 'success'
                                : 'neutral'
                            }
                          >
                            {contact.isActive
                              ? 'فعال'
                              : 'غیرفعال'}
                          </StatusBadge>

                        </div>


                        {canManageContacts &&
                          party.isActive &&
                          contact.isActive && (

                            <Button
                              type="button"
                              variant="ghost"
                              size="small"
                              disabled={isWorking}
                              onClick={() => requestConfirmation({
                                type: 'contact',
                                contactId: contact.id,
                              })}
                            >
                              غیرفعال‌سازی
                            </Button>

                          )}

                      </div>

                    </div>

                  ))}

                </div>

              )}


              {canManageContacts && party.isActive && (

                <div className="party-details-management">

                  <h4>افزودن اطلاعات تماس</h4>


                  <form
                    className="party-details-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleAddContact(false);
                    }}
                  >

                    <div className="party-details-form__grid">

                      <FormField
                        label="نوع اطلاعات تماس"
                        className="party-details-form__field"
                      >

                        <KeyboardSelect
                          value={contactForm.type}
                          options={CONTACT_TYPE_OPTIONS}
                          onChange={(value) =>
                            updateContactField('type', value)
                          }
                          disabled={isWorking}
                          ariaLabel="نوع اطلاعات تماس"
                        />

                      </FormField>


                      <FormField
                        label="مقدار اطلاعات تماس"
                        className="party-details-form__field"
                      >

                        <input
                          type="text"
                          value={contactForm.value}
                          maxLength={250}
                          autoComplete="off"
                          disabled={isWorking}
                          onChange={(event) =>
                            updateContactField(
                              'value',
                              event.target.value
                            )
                          }
                        />

                      </FormField>


                      <FormField
                        label="عنوان یا توضیح"
                        className="party-details-form__field"
                      >

                        <input
                          type="text"
                          value={contactForm.label}
                          maxLength={80}
                          placeholder="مثلاً دفتر مرکزی"
                          autoComplete="off"
                          disabled={isWorking}
                          onChange={(event) =>
                            updateContactField(
                              'label',
                              event.target.value
                            )
                          }
                        />

                      </FormField>

                    </div>


                    <label className="party-details-checkbox">

                      <input
                        type="checkbox"
                        checked={contactForm.isPrimary}
                        disabled={isWorking}
                        onChange={(event) =>
                          updateContactField(
                            'isPrimary',
                            event.target.checked
                          )
                        }
                      />

                      <span>
                        ثبت به‌عنوان اطلاعات تماس اصلی این نوع
                      </span>

                    </label>


                    <div className="party-details-actions">

                      <Button
                        type="submit"
                        variant="primary"
                        size="small"
                        loading={isWorking}
                      >
                        ثبت اطلاعات تماس
                      </Button>

                    </div>


                    {contactConflictPending && (

                      <Alert variant="warning">

                        <p>
                          ثبت این اطلاعات تماس به‌صورت مشترک را تأیید می‌کنی؟
                        </p>

                        <div className="party-details-actions">

                          <Button
                            type="button"
                            variant="warning"
                            size="small"
                            loading={isWorking}
                            onClick={() => handleAddContact(true)}
                          >
                            تأیید اطلاعات تماس مشترک
                          </Button>

                          <Button
                            type="button"
                            variant="secondary"
                            size="small"
                            disabled={isWorking}
                            onClick={() => {
                              setContactConflictPending(false);
                              setActionError('');
                            }}
                          >
                            انصراف
                          </Button>

                        </div>

                      </Alert>

                    )}

                  </form>

                </div>

              )}

            </section>


            {!party.isActive && (

              <Alert variant="info">

                این پرونده غیرفعال است. برای مدیریت نقش‌ها و اطلاعات تماس، ابتدا پرونده را فعال کن.

              </Alert>

            )}

          </>

        ) : null}

      </ModalShell.Body>


      <ModalShell.Footer>

        <Button
          type="button"
          variant="secondary"
          disabled={isWorking}
          onClick={onClose}
        >
          بستن
        </Button>

      </ModalShell.Footer>

    </ModalShell>

  );

}


export default PartyDetailsModal;