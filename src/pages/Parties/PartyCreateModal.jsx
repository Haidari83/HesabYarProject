import { useEffect, useRef, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import FormField from '../../components/ui/FormField';
import KeyboardSelect from '../../components/ui/KeyboardSelect';
import ModalShell from '../../components/ui/ModalShell';

import './party-create-modal.css';


// حداکثر تعداد اطلاعات تماس قابل ارسال در یک درخواست
const MAX_CONTACTS = 20;


// گزینه‌های نوع هویت
const PARTY_TYPE_OPTIONS = [
  { value: 'person', label: 'شخص' },
  { value: 'company', label: 'شرکت' },
];

const PRICING_GROUP_OPTIONS = [
  { value: 'retail', label: 'مشتری عادی و تکی' },
  { value: 'wholesale', label: 'عمده‌فروش' },
  { value: 'partner', label: 'همکار' },
];


// گزینه‌های نوع اطلاعات تماس
const CONTACT_TYPE_OPTIONS = [
  { value: 'phone', label: 'شماره تماس' },
  { value: 'email', label: 'ایمیل' },
  { value: 'address', label: 'نشانی' },
  { value: 'other', label: 'سایر' },
];


// عنوان فارسی نوع اطلاعات تماس
const CONTACT_TYPE_LABELS = {
  phone: 'شماره تماس',
  email: 'نشانی ایمیل',
  address: 'نشانی',
  other: 'سایر اطلاعات تماس',
};


// عنوان فارسی علت تشابه
const MATCH_REASON_LABELS = {
  exact_name: 'نام یکسان',
  similar_name: 'نام مشابه',
  contact_match: 'اطلاعات تماس مشترک',
};


// عنوان فارسی نوع هویت
function getPartyTypeLabel(type) {

  return type === 'company'
    ? 'شرکت'
    : type === 'person'
      ? 'شخص'
      : 'نامشخص';

}


// ساخت شناسه محلی برای ردیف تماس
function createContactRow(id, isPrimary = false) {

  return {
    id,
    type: 'phone',
    value: '',
    label: '',
    isPrimary,
  };

}


// تبدیل اطلاعات تماس فرم به ساختار مورد قبول Backend
function buildContactPayload(contacts) {

  return contacts
    .filter((contact) => contact.value.trim())
    .map((contact) => ({

      type: contact.type,

      value: contact.value.trim(),

      label: contact.label.trim(),

      isPrimary: contact.isPrimary,

    }));

}


// فرم ایجاد طرف‌حساب
function PartyCreateModal({
  onClose,
  onCreated,
  initialRoles = [],
  defaultRoles = [],
  fixedRoles = [],
}) {

  // کنترل اولیه برای انتقال فوکوس به ورودی نام
  const nameInputRef = useRef(null);

  // شمارنده شناسه ردیف‌های اطلاعات تماس
  const nextContactId = useRef(2);


  // اطلاعات هویتی
  const [name, setName] = useState('');
  const [partyType, setPartyType] = useState('person');
  const [pricingGroup, setPricingGroup] = useState('retail');


  // نقش‌های قابل انتخاب از دیتابیس
  const [roleOptions, setRoleOptions] = useState([]);

  const [selectedRoles, setSelectedRoles] = useState(() => [...(initialRoles.length ? initialRoles : defaultRoles)]);

  const [isLoadingRoles, setIsLoadingRoles] = useState(true);

  const [rolesError, setRolesError] = useState('');

  const [rolesReloadToken, setRolesReloadToken] = useState(0);


  // اطلاعات تماس
  const [contacts, setContacts] = useState([
    createContactRow(1, true),
  ]);


  // مرحله فعلی فرم
  // edit = ورود اطلاعات
  // review = بررسی نتیجه تشابه و تأیید ثبت
  const [stage, setStage] = useState('edit');


  // نتیجه بررسی تشابه هویتی
  const [identityMatches, setIdentityMatches] = useState(null);


  // تصمیم کاربر درباره تشابه
  // create_new یا existing:<partyId>
  const [selectedResolution, setSelectedResolution] = useState('');


  // وضعیت عملیات
  const [isWorking, setIsWorking] = useState(false);


  // خطای عملیات
  const [formError, setFormError] = useState('');

  const [nameError, setNameError] = useState('');


  // دریافت فهرست نقش‌های فعال از دیتابیس
  useEffect(() => {

    let isCurrent = true;


    async function loadRoles() {

      setIsLoadingRoles(true);

      setRolesError('');


      try {

        const listRoles =
          window.hesabyar?.parties?.listRoles;


        if (typeof listRoles !== 'function') {

          throw new Error(
            'ارتباط با سرویس دریافت نقش‌های طرف‌حساب برقرار نیست.'
          );

        }


        const result = await listRoles();


        if (!Array.isArray(result)) {

          throw new Error(
            'فهرست نقش‌های دریافتی معتبر نیست.'
          );

        }


        if (isCurrent) {

          setRoleOptions(result);

        }

      } catch (error) {

        if (isCurrent) {

          setRolesError(
            error?.message ||
            'دریافت نقش‌های طرف‌حساب ناموفق بود.'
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

  }, [rolesReloadToken]);


  // انتخاب یا لغو انتخاب نقش
  function handleRoleChange(roleCode, checked) {

    if (fixedRoles.includes(roleCode) && !checked) return;

    setSelectedRoles((previous) => {

      if (checked) {
        return [...previous, roleCode];
      }

      return previous.filter(
        (code) => code !== roleCode
      );

    });

  }


  // تغییر یکی از ویژگی‌های اطلاعات تماس
  function handleContactChange(contactId, field, value) {

    setContacts((previous) => {

      const currentContact = previous.find(
        (contact) => contact.id === contactId
      );

      if (!currentContact) {
        return previous;
      }


      // اگر نوع تماس اصلی تغییر کند، اصلی‌بودن آن
      // نباید با تماس اصلی دیگری از همان نوع تعارض پیدا کند.
      if (
        field === 'type' &&
        currentContact.isPrimary
      ) {

        return previous.map((contact) => {

          if (contact.id === contactId) {
            return {
              ...contact,
              type: value,
            };
          }

          if (contact.type === value) {
            return {
              ...contact,
              isPrimary: false,
            };
          }

          return contact;

        });

      }


      return previous.map((contact) =>

        contact.id === contactId
          ? {
            ...contact,
            [field]: value,
          }
          : contact

      );

    });

  }


  // تعیین اطلاعات تماس اصلی برای هر نوع
  function handlePrimaryChange(contactId, checked) {

    setContacts((previous) => {

      const selectedContact = previous.find(
        (contact) => contact.id === contactId
      );

      if (!selectedContact) {
        return previous;
      }


      return previous.map((contact) => {

        // برای هر نوع تماس فقط یک مورد اصلی حفظ می‌شود.
        if (
          contact.type === selectedContact.type
        ) {

          return {
            ...contact,
            isPrimary:
              contact.id === contactId
                ? checked
                : false,
          };

        }

        return contact;

      });

    });

  }


  // افزودن ردیف جدید اطلاعات تماس
  function handleAddContact() {

    if (contacts.length >= MAX_CONTACTS) {
      return;
    }


    const newContact = createContactRow(
      nextContactId.current
    );

    nextContactId.current += 1;


    setContacts((previous) => [
      ...previous,
      newContact,
    ]);

  }


  // حذف یک ردیف اطلاعات تماس
  function handleRemoveContact(contactId) {

    setContacts((previous) =>
      previous.filter(
        (contact) => contact.id !== contactId
      )
    );

  }


  // اعتبارسنجی اولیه اطلاعات فرم
  function validateForm() {

    const normalizedName = name.trim();


    if (!normalizedName) {

      setNameError(
        'نام طرف‌حساب را وارد کنید.'
      );

      return null;

    }


    if (normalizedName.length > 150) {

      setNameError(
        'نام طرف‌حساب نمی‌تواند بیشتر از ۱۵۰ نویسه باشد.'
      );

      return null;

    }


    setNameError('');


    // عنوان اطلاعات تماس بدون مقدار اصلی پذیرفته نمی‌شود.
    const invalidLabel = contacts.some(
      (contact) =>
        contact.label.trim() &&
        !contact.value.trim()
    );


    if (invalidLabel) {

      setFormError(
        'برای هر عنوان اطلاعات تماس باید مقدار اصلی آن نیز وارد شود.'
      );

      return null;

    }


    const contactPayload = buildContactPayload(contacts);


    if (contactPayload.length > MAX_CONTACTS) {

      setFormError(
        `حداکثر ${MAX_CONTACTS} اطلاعات تماس قابل ثبت است.`
      );

      return null;

    }


    setFormError('');


    return {
      name: normalizedName,
      partyType,
      pricingGroup,
      roles: selectedRoles,
      contacts: contactPayload,
    };

  }


  // بررسی تشابه هویتی پیش از ایجاد پرونده
  async function handleIdentityCheck() {

    if (isWorking) {
      return;
    }


    const payload = validateForm();

    if (!payload) {
      return;
    }


    setIsWorking(true);

    setFormError('');


    try {

      const findIdentityMatches =
        window.hesabyar?.parties?.findIdentityMatches;


      if (typeof findIdentityMatches !== 'function') {

        throw new Error(
          'سرویس بررسی تشابه هویتی در دسترس نیست.'
        );

      }


      const result = await findIdentityMatches({

        name: payload.name,

        partyType: payload.partyType,

        contacts: payload.contacts,

      });


      if (
        !result ||
        !Array.isArray(result.candidates) ||
        typeof result.requiresDecision !== 'boolean'
      ) {

        throw new Error(
          'نتیجه بررسی تشابه هویتی معتبر نیست.'
        );

      }


      setIdentityMatches(result);


      // اگر هیچ پرونده سازگار از نظر نوع هویت وجود ندارد،
      // انتخاب ایجاد پرونده مستقل را از ابتدا مشخص می‌کنیم.
      const hasCompatibleCandidate =
        result.candidates.some(
          (candidate) =>
            candidate.partyType === partyType
        );


      setSelectedResolution(
        result.requiresDecision && !hasCompatibleCandidate
          ? 'create_new'
          : ''
      );


      // ورود به مرحله بررسی نتیجه
      setStage('review');

    } catch (error) {

      setFormError(
        error?.message ||
        'بررسی تشابه هویتی ناموفق بود.'
      );

    } finally {

      setIsWorking(false);

    }

  }


  // بازگشت از نتیجه تشابه به فرم اطلاعات
  function handleBackToEdit() {

    if (isWorking) {
      return;
    }


    setStage('edit');

    setIdentityMatches(null);

    setSelectedResolution('');

    setFormError('');

  }


  // ثبت نهایی طرف‌حساب یا افزودن اطلاعات به پرونده موجود
  async function handleCreate() {

    if (isWorking || !identityMatches) {
      return;
    }


    const payload = validateForm();

    if (!payload) {
      return;
    }


    let identityResolution;


    if (identityMatches.requiresDecision) {

      if (!selectedResolution) {

        setFormError(
          'ابتدا تصمیم خود را درباره پرونده‌های مشابه مشخص کنید.'
        );

        return;

      }


      if (selectedResolution === 'create_new') {

        identityResolution = {
          action: 'create_new',
        };

      } else if (
        selectedResolution.startsWith('existing:')
      ) {

        identityResolution = {

          action: 'use_existing',

          partyId: selectedResolution.slice(
            'existing:'.length
          ),

        };

      } else {

        setFormError(
          'تصمیم انتخاب‌شده معتبر نیست.'
        );

        return;

      }

    }


    setIsWorking(true);

    setFormError('');


    try {

      const createParty =
        window.hesabyar?.parties?.create;


      if (typeof createParty !== 'function') {

        throw new Error(
          'سرویس ایجاد طرف‌حساب در دسترس نیست.'
        );

      }


      const input = {
        ...payload,
      };


      // فقط در صورت نیاز، تصمیم هویتی به Backend ارسال می‌شود.
      if (identityResolution) {
        input.identityResolution = identityResolution;
      }


      const result = await createParty(input);


      if (!result?.id) {

        throw new Error(
          'پاسخ سرویس ایجاد طرف‌حساب معتبر نیست.'
        );

      }


      // ارسال نتیجه به صفحه والد برای بستن فرم و تازه‌سازی فهرست
      onCreated?.(result);

    } catch (error) {

      setFormError(
        error?.message ||
        'ثبت طرف‌حساب ناموفق بود.'
      );

    } finally {

      setIsWorking(false);

    }

  }


  // مدیریت ارسال فرم با توجه به مرحله جاری
  function handleSubmit(event) {

    event.preventDefault();


    if (stage === 'edit') {
      void handleIdentityCheck();
      return;
    }


    void handleCreate();

  }


  // آیا تصمیم هویتی کاربر برای ادامه کافی است؟
  const canConfirmIdentity =

    !identityMatches?.requiresDecision ||

    Boolean(selectedResolution);


  // پرونده انتخاب‌شده در صورت انتخاب استفاده از پرونده موجود
  const selectedExistingCandidate =
    selectedResolution.startsWith('existing:')
      ? identityMatches?.candidates.find(
        (candidate) =>
          candidate.id === selectedResolution.slice(
            'existing:'.length
          )
      )
      : null;


  // تشخیص تطبیق خودکار
  const isAutoMatched =
    identityMatches?.recommendedAction ===
    'auto_select_existing';


  // تشخیص انتخاب ایجاد پرونده مستقل در حالت تعارض تماس
  const isCreatingSeparateParty =
    selectedResolution === 'create_new' &&
    identityMatches?.recommendedAction === 'contact_conflict';


  return (

    <ModalShell

      open

      size="large"

      className="party-create-modal"

      ariaLabelledBy="party-create-modal-title"

      ariaDescribedBy="party-create-modal-description"

      initialFocusRef={nameInputRef}

      onClose={onClose}

      closeDisabled={isWorking}

      animated

    >

      <ModalShell.Header

        title={(initialRoles.includes('supplier') || defaultRoles.includes('supplier')) ? 'ایجاد تأمین‌کننده جدید' : 'ایجاد طرف‌حساب جدید'}

        titleId="party-create-modal-title"

        description={
          stage === 'edit'
            ? 'اطلاعات هویتی، نقش‌ها و راه‌های ارتباطی طرف‌حساب را وارد کنید.'
            : 'نتیجه بررسی تشابه را بررسی و تصمیم نهایی را مشخص کنید.'
        }

        descriptionId="party-create-modal-description"

        onClose={onClose}

        closeDisabled={isWorking}

      />


      <form
        className="ui-modal__form"
        onSubmit={handleSubmit}
      >

        <ModalShell.Body

          scrollable

          padded

          className="party-create-modal__body"

        >

          {formError && (

            <Alert
              variant="danger"
              role="alert"
            >
              {formError}
            </Alert>

          )}


          {stage === 'edit' ? (

            <>

              {/* اطلاعات پایه هویتی */}
              <section className="party-create-section">

                <div className="party-create-section__heading">

                  <h3>اطلاعات هویتی</h3>

                  <p>
                    نوع و نام طرف‌حساب را مشخص کنید.
                  </p>

                </div>


                <div className="party-create-grid">

                  <FormField

                    label="نوع هویت"

                    required

                  >

                    <KeyboardSelect

                      value={partyType}

                      options={PARTY_TYPE_OPTIONS}

                      onChange={setPartyType}

                      disabled={isWorking}

                    />

                  </FormField>


                  <FormField

                    label="نام طرف‌حساب"

                    required

                    error={nameError}

                  >

                    <input

                      ref={nameInputRef}

                      type="text"

                      value={name}

                      maxLength={150}

                      autoComplete="off"

                      placeholder="نام شخص یا نام شرکت"

                      onChange={(event) => {

                        setName(event.target.value);

                        if (nameError) {
                          setNameError('');
                        }

                      }}

                      disabled={isWorking}

                    />

                  </FormField>

                </div>

              </section>


              {selectedRoles.includes('customer') && (
                <section className="party-create-section">
                  <div className="party-create-section__heading">
                    <h3>گروه قیمت‌گذاری مشتری</h3>
                    <p>گروه پیش‌فرض قیمت فروش این مشتری را مشخص کنید.</p>
                  </div>
                  <FormField label="گروه قیمت‌گذاری">
                    <KeyboardSelect
                      value={pricingGroup}
                      options={PRICING_GROUP_OPTIONS}
                      onChange={setPricingGroup}
                      disabled={isWorking}
                    />
                  </FormField>
                </section>
              )}

              {/* نقش‌های طرف‌حساب */}
              <section className="party-create-section">

                <div className="party-create-section__heading">

                  <h3>نقش‌های طرف‌حساب</h3>

                  <p>
                    می‌توانید بیش از یک نقش انتخاب کنید.
                  </p>

                </div>


                {isLoadingRoles ? (

                  <div className="party-create-muted">
                    در حال دریافت فهرست نقش‌ها...
                  </div>

                ) : rolesError ? (

                  <div className="party-create-role-error">

                    <Alert
                      variant="danger"
                      role="alert"
                    >
                      {rolesError}
                    </Alert>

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

                ) : roleOptions.length === 0 ? (

                  <div className="party-create-muted">
                    هیچ نقش فعالی برای انتخاب وجود ندارد.
                  </div>

                ) : (

                  <div className="party-create-role-list">

                    {roleOptions.map((role) => (

                      <label
                        className="party-create-role-option"
                        key={role.code}
                      >

                        <input

                          type="checkbox"

                          value={role.code}

                          checked={selectedRoles.includes(role.code)}

                          onChange={(event) => {

                            handleRoleChange(
                              role.code,
                              event.target.checked
                            );

                          }}

                          disabled={isWorking || fixedRoles.includes(role.code)}

                        />

                        <span>{role.name}</span>

                      </label>

                    ))}

                  </div>

                )}

              </section>


              {/* اطلاعات تماس */}
              <section className="party-create-section">

                <div className="party-create-section__heading">

                  <h3>اطلاعات تماس</h3>

                  <p>
                    شماره تماس، ایمیل، نشانی یا سایر راه‌های ارتباطی را اضافه کنید.
                  </p>

                </div>


                <div className="party-create-contacts">

                  {contacts.map((contact) => (

                    <div
                      className="party-create-contact"
                      key={contact.id}
                    >

                      <div className="party-create-contact__fields">

                        <FormField

                          label="نوع اطلاعات تماس"

                          size="small"

                        >

                          <KeyboardSelect

                            value={contact.type}

                            options={CONTACT_TYPE_OPTIONS}

                            onChange={(value) => {

                              handleContactChange(
                                contact.id,
                                'type',
                                value
                              );

                            }}

                            disabled={isWorking}

                          />

                        </FormField>


                        <FormField

                          label={CONTACT_TYPE_LABELS[contact.type]}

                          size="small"

                        >

                          <input

                            type="text"

                            value={contact.value}

                            maxLength={100}

                            dir={
                              ['phone', 'email'].includes(contact.type)
                                ? 'ltr'
                                : 'rtl'
                            }

                            placeholder={
                              contact.type === 'phone'
                                ? '+93 700 000 000'
                                : contact.type === 'email'
                                  ? 'name@example.com'
                                  : contact.type === 'address'
                                    ? 'نشانی کامل'
                                    : 'مقدار اطلاعات تماس'
                            }

                            onChange={(event) => {

                              handleContactChange(
                                contact.id,
                                'value',
                                event.target.value
                              );

                            }}

                            disabled={isWorking}

                          />

                        </FormField>


                        <FormField

                          label="عنوان"

                          size="small"

                          hint="اختیاری؛ مانند محل کار یا منزل"

                        >

                          <input

                            type="text"

                            value={contact.label}

                            maxLength={80}

                            placeholder="مثلاً شخصی"

                            onChange={(event) => {

                              handleContactChange(
                                contact.id,
                                'label',
                                event.target.value
                              );

                            }}

                            disabled={isWorking}

                          />

                        </FormField>

                      </div>


                      <div className="party-create-contact__actions">

                        <label className="party-create-primary-contact">

                          <input

                            type="checkbox"

                            checked={contact.isPrimary}

                            onChange={(event) => {

                              handlePrimaryChange(
                                contact.id,
                                event.target.checked
                              );

                            }}

                            disabled={isWorking}

                          />

                          <span>اطلاعات اصلی</span>

                        </label>


                        <Button

                          type="button"

                          variant="ghost"

                          size="small"

                          disabled={
                            isWorking ||
                            contacts.length <= 1
                          }

                          onClick={() =>
                            handleRemoveContact(contact.id)
                          }

                        >
                          حذف ردیف
                        </Button>

                      </div>

                    </div>

                  ))}

                </div>


                <div className="party-create-add-contact">

                  <Button

                    type="button"

                    variant="secondary"

                    size="small"

                    onClick={handleAddContact}

                    disabled={
                      isWorking ||
                      contacts.length >= MAX_CONTACTS
                    }

                  >
                    + افزودن اطلاعات تماس

                  </Button>


                  <span>
                    {contacts.length} از {MAX_CONTACTS} ردیف
                  </span>

                </div>

              </section>

            </>

          ) : (

            /* مرحله بررسی تشابه و تصمیم نهایی */
            <section className="party-create-review">

              <div className="party-create-section__heading">

                <h3>بررسی تشابه هویتی</h3>

                <p>
                  اطلاعات واردشده را با پرونده‌های موجود مقایسه کنید.
                </p>

              </div>


              {/* خلاصه اطلاعات ورودی */}
              <div className="party-create-summary">

                <div>

                  <span>نام</span>

                  <strong>{name.trim()}</strong>

                </div>


                <div>

                  <span>نوع هویت</span>

                  <strong>{getPartyTypeLabel(partyType)}</strong>

                </div>


                <div>

                  <span>تعداد نقش‌ها</span>

                  <strong>{selectedRoles.length}</strong>

                </div>


                <div>

                  <span>اطلاعات تماس</span>

                  <strong>
                    {buildContactPayload(contacts).length}
                  </strong>

                </div>

              </div>


              {identityMatches.candidates.length === 0 ? (

                <Alert variant="success">

                  پرونده مشابهی پیدا نشد. می‌توانید طرف‌حساب جدید را ثبت کنید.

                </Alert>

              ) : isAutoMatched ? (

                <Alert variant="warning">

                  <strong>
                    تطبیق دقیق با یک پرونده موجود
                  </strong>

                  <p>
                    نام و اطلاعات تماس با یک پرونده موجود مطابقت دارد.
                    با تأیید، نقش‌ها و اطلاعات تماس جدید به همان پرونده افزوده می‌شوند.
                  </p>

                </Alert>

              ) : (

                <>

                  <Alert variant="warning">

                    پرونده‌های مشابه پیدا شده‌اند.
                    برای جلوگیری از ایجاد اطلاعات تکراری،
                    تصمیم خود را مشخص کنید.

                  </Alert>


                  <div className="party-create-candidates">

                    {identityMatches.candidates.map((candidate) => {

                      const isCompatible =
                        candidate.partyType === partyType;

                      const resolutionValue =
                        `existing:${candidate.id}`;

                      return (

                        <label

                          className={[
                            'party-create-candidate',
                            !isCompatible && 'is-disabled',
                          ].filter(Boolean).join(' ')}

                          key={candidate.id}

                        >

                          <input

                            type="radio"

                            name="party-identity-resolution"

                            value={resolutionValue}

                            checked={
                              selectedResolution === resolutionValue
                            }

                            onChange={() =>
                              setSelectedResolution(resolutionValue)
                            }

                            disabled={
                              isWorking ||
                              !isCompatible
                            }

                          />


                          <span className="party-create-candidate__content">

                            <strong>{candidate.name}</strong>

                            <span>

                              کد: {candidate.partyCode}

                              {' · '}

                              {getPartyTypeLabel(candidate.partyType)}

                            </span>


                            <span className="party-create-candidate__reasons">

                              {(candidate.reasons ?? []).map((reason) => (

                                <small key={reason}>

                                  {MATCH_REASON_LABELS[reason] ?? reason}

                                </small>

                              ))}

                            </span>


                            {!isCompatible && (

                              <small className="party-create-candidate__warning">

                                نوع هویت این پرونده با نوع انتخاب‌شده مطابقت ندارد.

                              </small>

                            )}

                          </span>

                        </label>

                      );

                    })}


                    {/* تصمیم ایجاد پرونده مستقل */}
                    <label className="party-create-candidate party-create-candidate--new">

                      <input

                        type="radio"

                        name="party-identity-resolution"

                        value="create_new"

                        checked={selectedResolution === 'create_new'}

                        onChange={() =>
                          setSelectedResolution('create_new')
                        }

                        disabled={isWorking}

                      />


                      <span className="party-create-candidate__content">

                        <strong>ایجاد پرونده جدید و مستقل</strong>

                        <span>
                          این طرف‌حساب با وجود تشابه، هویتی مستقل دارد.
                        </span>

                      </span>

                    </label>

                  </div>


                  {selectedExistingCandidate && (

                    <Alert variant="info">

                      اطلاعات تماس و نقش‌های جدید به پرونده
                      «{selectedExistingCandidate.name}» افزوده می‌شود.
                      نام و نوع هویت پرونده موجود تغییر نخواهد کرد.

                    </Alert>

                  )}


                  {isCreatingSeparateParty && (

                    <Alert variant="warning">

                      در صورت وجود اطلاعات تماس مشترک،
                      آن اطلاعات در پرونده جدید نیز ثبت می‌شوند.

                    </Alert>

                  )}

                </>

              )}

            </section>

          )}

        </ModalShell.Body>


        <ModalShell.Footer stackOnMobile>

          {stage === 'review' ? (

            <Button

              type="button"

              variant="secondary"

              onClick={handleBackToEdit}

              disabled={isWorking}

            >
              بازگشت به ویرایش

            </Button>

          ) : (

            <Button

              type="button"

              variant="secondary"

              onClick={onClose}

              disabled={isWorking}

            >
              انصراف

            </Button>

          )}


          <Button

            type="submit"

            variant="primary"

            loading={isWorking}

            disabled={

              isWorking ||

              isLoadingRoles ||

              (
                stage === 'review' &&
                !canConfirmIdentity
              )

            }

          >

            {stage === 'edit'
              ? 'بررسی تشابه و ادامه'
              : 'تأیید و ثبت'}

          </Button>

        </ModalShell.Footer>

      </form>

    </ModalShell>

  );

}


export default PartyCreateModal;