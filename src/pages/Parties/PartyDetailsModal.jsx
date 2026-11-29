import { useEffect, useMemo, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import FormField from '../../components/ui/FormField';
import KeyboardSelect from '../../components/ui/KeyboardSelect';
import StatusBadge from '../../components/ui/StatusBadge';
import ModalShell from '../../components/ui/ModalShell';

import './party-details-modal.css';

const CONTACT_TYPE_OPTIONS = [
  { value: 'phone', label: 'شماره تماس' },
  { value: 'email', label: 'ایمیل' },
  { value: 'address', label: 'نشانی' },
  { value: 'other', label: 'سایر' },
];

const CONTACT_TYPE_LABELS = {
  phone: 'شماره تماس',
  email: 'ایمیل',
  address: 'نشانی',
  other: 'سایر',
};

function hasPermission(user, permission) {
  return (
    user?.role === 'admin' ||
    user?.permissions?.includes(permission) === true
  );
}

function createDraft(party) {
  return {
    name: party.name,
    isActive: party.isActive,

    roles: party.roles
      .filter((role) => role.isActive)
      .map((role) => role.code)
      .sort(),

    contacts: party.contacts
      .filter((contact) => contact.isActive)
      .map((contact) => ({
        id: contact.id,
        type: contact.type,
        value: contact.value,
        label: contact.label || '',
        isPrimary: contact.isPrimary,
        isActive: true,
      })),
  };
}

function PartyDetailsModal({
  partyId,
  currentUser,
  onClose,
  onChanged,
}) {
  const [party, setParty] = useState(null);

  const [draft, setDraft] = useState(null);

  const [initialDraft, setInitialDraft] = useState(null);

  const [newContact, setNewContact] = useState({
    type: 'phone',
    value: '',
    label: '',
    isPrimary: false,
  });

  const [isLoading, setIsLoading] = useState(true);

  const [isSaving, setIsSaving] = useState(false);

  const [loadError, setLoadError] = useState('');

  const [actionError, setActionError] = useState('');

  const [reloadToken, setReloadToken] = useState(0);

  const [showNameConflict, setShowNameConflict] = useState(false);

  const [showSharedContactConflict, setShowSharedContactConflict] =
    useState(false);

  const [confirmNameConflict, setConfirmNameConflict] =
    useState(false);

  const [confirmSharedContacts, setConfirmSharedContacts] =
    useState(false);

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

  // فقط یک درخواست خواندن هنگام بازشدن فرم
  useEffect(() => {
    let isCurrent = true;

    async function loadDetails() {
      setIsLoading(true);
      setLoadError('');

      try {
        const getDetails =
          window.hesabyar?.parties?.getDetails;

        if (typeof getDetails !== 'function') {
          throw new Error(
            'سرویس دریافت اطلاعات طرف‌حساب در دسترس نیست.'
          );
        }

        const result = await getDetails(partyId);

        if (
          !result ||
          result.id !== partyId ||
          !Array.isArray(result.roles) ||
          !Array.isArray(result.contacts) ||
          !Array.isArray(result.roleOptions)
        ) {
          throw new Error(
            'اطلاعات دریافتی طرف‌حساب معتبر نیست.'
          );
        }

        if (isCurrent) {
          const initial = createDraft(result);

          setParty(result);
          setDraft(initial);
          setInitialDraft(initial);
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

    void loadDetails();

    return () => {
      isCurrent = false;
    };
  }, [partyId, reloadToken]);

  // تشخیص تغییرات ذخیره‌نشده بدون ارسال درخواست
  const hasChanges = useMemo(() => {
    if (!draft || !initialDraft) {
      return false;
    }

    return (
      JSON.stringify(draft) !==
      JSON.stringify(initialDraft)
    );
  }, [draft, initialDraft]);

  // تغییر اطلاعات اصلی فرم
  function updateDraftField(field, value) {
    setDraft((previous) => ({
      ...previous,
      [field]: value,
    }));

    setActionError('');
  }

  // تغییر اطلاعات یک تماس
  function updateContact(contactId, field, value) {
    setDraft((previous) => ({
      ...previous,

      contacts: previous.contacts.map((contact) => (
        contact.id === contactId
          ? {
            ...contact,
            [field]: value,
          }
          : contact
      )),
    }));

    setActionError('');
  }

  // انتخاب تماس اصلی برای یک نوع مشخص
  function setPrimaryContact(contactId) {
    setDraft((previous) => {
      const selected = previous.contacts.find(
        (contact) => contact.id === contactId
      );

      if (!selected) {
        return previous;
      }

      return {
        ...previous,

        contacts: previous.contacts.map((contact) => ({
          ...contact,

          isPrimary:
            contact.type === selected.type &&
            contact.id === contactId,
        })),
      };
    });

    setActionError('');
  }

  // غیرفعال‌کردن محلی تماس؛ بدون درخواست به بک‌اند
  function deactivateContact(contactId) {
    setDraft((previous) => ({
      ...previous,

      contacts: previous.contacts.map((contact) => (
        contact.id === contactId
          ? {
            ...contact,
            isActive: false,
            isPrimary: false,
          }
          : contact
      )),
    }));

    setActionError('');
  }

  // بازگرداندن تغییر محلی تماس، پیش از ذخیره
  function restoreContact(contactId) {
    setDraft((previous) => ({
      ...previous,

      contacts: previous.contacts.map((contact) => (
        contact.id === contactId
          ? {
            ...contact,
            isActive: true,
          }
          : contact
      )),
    }));

    setActionError('');
  }

  // افزودن تماس فقط به فرم محلی
  function handleAddContact() {
    const value = newContact.value.trim();

    if (!value) {
      setActionError(
        'مقدار اطلاعات تماس را وارد کن.'
      );
      return;
    }

    const id = `new-${crypto.randomUUID()}`;

    setDraft((previous) => ({
      ...previous,

      contacts: [
        ...previous.contacts,

        {
          id,
          type: newContact.type,
          value,
          label: newContact.label.trim(),
          isPrimary: newContact.isPrimary,
          isActive: true,
        },
      ],
    }));

    setNewContact({
      type: 'phone',
      value: '',
      label: '',
      isPrimary: false,
    });

    setActionError('');
  }

  // حذف تماس جدید فقط از فرم محلی
  function removeNewContact(contactId) {
    setDraft((previous) => ({
      ...previous,

      contacts: previous.contacts.filter(
        (contact) => contact.id !== contactId
      ),
    }));
  }

  // تغییر نقش فقط در State محلی
  function toggleRole(roleCode, checked) {
    setDraft((previous) => {
      const roles = new Set(previous.roles);

      if (checked) {
        roles.add(roleCode);
      } else {
        roles.delete(roleCode);
      }

      return {
        ...previous,
        roles: [...roles].sort(),
      };
    });

    setActionError('');
  }

  // آماده‌سازی یک درخواست نهایی
  async function handleSave(event) {
    event.preventDefault();

    if (
      isSaving ||
      !hasChanges ||
      !draft
    ) {
      return;
    }

    const name = draft.name.trim();

    if (!name || name.length > 150) {
      setActionError(
        'نام طرف‌حساب باید بین ۱ تا ۱۵۰ نویسه باشد.'
      );
      return;
    }

    setIsSaving(true);
    setActionError('');

    try {
      const saveDetails =
        window.hesabyar?.parties?.saveDetails;

      if (typeof saveDetails !== 'function') {
        throw new Error(
          'سرویس ذخیره یکپارچه طرف‌حساب در دسترس نیست.'
        );
      }

      const input = {
        name,

        isActive: draft.isActive,

        roles: draft.roles,

        contacts: draft.contacts
          .filter((contact) => contact.isActive)
          .map((contact) => ({
            id: contact.id.startsWith('new-')
              ? null
              : contact.id,

            type: contact.type,

            value: contact.value.trim(),

            label: contact.label.trim(),

            isPrimary: contact.isPrimary,
          })),

        deactivateContactIds: draft.contacts
          .filter((contact) => (
            !contact.isActive &&
            !contact.id.startsWith('new-')
          ))
          .map((contact) => contact.id),

        confirmNameConflict,

        confirmSharedContacts,
      };

      const result = await saveDetails(
        partyId,
        input
      );

      if (
        !result ||
        result.id !== partyId ||
        !Array.isArray(result.roles) ||
        !Array.isArray(result.contacts)
      ) {
        throw new Error(
          'پاسخ ذخیره اطلاعات معتبر نیست.'
        );
      }

      onChanged?.(
        `اطلاعات طرف‌حساب «${result.name}» با موفقیت ذخیره شد.`
      );

      // فقط پس از موفقیت ذخیره، فرم بسته می‌شود.
      onClose?.();

    } catch (error) {
      const message =
        error?.message ||
        'ذخیره اطلاعات طرف‌حساب ناموفق بود.';

      setActionError(message);

      if (message.includes('نام مشابه')) {
        setShowNameConflict(true);
      }

      if (
        message.includes('اطلاعات تماس') &&
        message.includes('پرونده دیگری')
      ) {
        setShowSharedContactConflict(true);
      }

    } finally {
      setIsSaving(false);
    }
  }

  function handleRetry() {
    setParty(null);
    setDraft(null);
    setInitialDraft(null);
    setReloadToken((previous) => previous + 1);
  }

  const availableRoleMap = new Map(
    (party?.roleOptions ?? []).map((role) => [
      role.code,
      role,
    ])
  );

  const displayedRoles = [
    ...(party?.roleOptions ?? []),

    ...(party?.roles ?? [])
      .filter((role) => (
        !availableRoleMap.has(role.code)
      ))
      .map((role) => ({
        code: role.code,
        name: role.name,
        historical: true,
      })),
  ];

  return (
    <ModalShell
      open
      size="large"
      className="party-details-modal"
      ariaLabelledBy="party-details-title"
      onClose={onClose}
      closeDisabled={isSaving}
      animated
    >
      <ModalShell.Header
        title={party?.name ?? 'پرونده طرف‌حساب'}
        titleId="party-details-title"
        description={
          party
            ? `کد طرف‌حساب: ${party.partyCode}`
            : 'مشاهده و ویرایش اطلاعات پرونده'
        }
        onClose={onClose}
        closeDisabled={isSaving}
      />

      {isLoading ? (
        <ModalShell.Body
          padded
          className="party-details-modal__body"
        >
          <div
            className="party-details-modal__state"
            role="status"
          >
            در حال دریافت اطلاعات پرونده...
          </div>
        </ModalShell.Body>
      ) : loadError ? (
        <ModalShell.Body
          padded
          className="party-details-modal__body"
        >
          <Alert
            variant="danger"
            role="alert"
          >
            {loadError}
          </Alert>

          <Button
            type="button"
            variant="secondary"
            onClick={handleRetry}
          >
            تلاش مجدد
          </Button>
        </ModalShell.Body>
      ) : party && draft ? (
        <form
          id="party-details-edit-form"
          onSubmit={handleSave}
        >
          <ModalShell.Body
            scrollable
            padded
            className="party-details-modal__body"
          >
            {actionError && (
              <Alert
                variant="danger"
                role="alert"
                title="ذخیره اطلاعات ناموفق بود."
              >
                {actionError}
              </Alert>
            )}

            {showNameConflict && (
              <Alert variant="warning">
                <label className="party-details-checkbox">
                  <input
                    type="checkbox"
                    checked={confirmNameConflict}
                    disabled={isSaving}
                    onChange={(event) =>
                      setConfirmNameConflict(
                        event.target.checked
                      )
                    }
                  />
                  <span>
                    تأیید می‌کنم این پرونده با وجود نام مشابه،
                    هویت مستقلی دارد.
                  </span>
                </label>
              </Alert>
            )}

            {showSharedContactConflict && (
              <Alert variant="warning">
                <label className="party-details-checkbox">
                  <input
                    type="checkbox"
                    checked={confirmSharedContacts}
                    disabled={isSaving}
                    onChange={(event) =>
                      setConfirmSharedContacts(
                        event.target.checked
                      )
                    }
                  />
                  <span>
                    استفاده مشترک از اطلاعات تماس انتخاب‌شده را
                    تأیید می‌کنم.
                  </span>
                </label>
              </Alert>
            )}

            {/* مشخصات اصلی */}
            <section className="party-details-section">
              <div className="party-details-section__heading">
                <div>
                  <h3>اطلاعات اصلی</h3>
                  <p>مشخصات هویتی و وضعیت پرونده</p>
                </div>
              </div>

              <div className="party-details-grid">
                <FormField label="نام طرف‌حساب">
                  <input
                    type="text"
                    value={draft.name}
                    maxLength={150}
                    disabled={
                      isSaving ||
                      !canUpdate ||
                      party.partyType === 'system'
                    }
                    onChange={(event) =>
                      updateDraftField(
                        'name',
                        event.target.value
                      )
                    }
                  />
                </FormField>

                <div className="party-details-item">
                  <span>کد طرف‌حساب</span>
                  <strong dir="ltr">
                    {party.partyCode}
                  </strong>
                </div>

                <div className="party-details-item">
                  <span>نوع هویت</span>
                  <strong>
                    {party.partyType === 'company'
                      ? 'شرکت'
                      : party.partyType === 'person'
                        ? 'شخص'
                        : 'سیستمی'}
                  </strong>
                </div>
              </div>

              {canDeactivate &&
                party.partyType !== 'system' && (
                  <label className="party-details-checkbox">
                    <input
                      type="checkbox"
                      checked={draft.isActive}
                      disabled={isSaving}
                      onChange={(event) =>
                        updateDraftField(
                          'isActive',
                          event.target.checked
                        )
                      }
                    />
                    <span>طرف‌حساب فعال باشد</span>
                  </label>
                )}

              <div className="party-details-item">
                <span>وضعیت فعلی در دیتابیس</span>
                <StatusBadge
                  variant={
                    party.isActive
                      ? 'success'
                      : 'neutral'
                  }
                >
                  {party.isActive ? 'فعال' : 'غیرفعال'}
                </StatusBadge>
              </div>
            </section>

            {/* نقش‌ها */}
            <section className="party-details-section">
              <div className="party-details-section__heading">
                <div>
                  <h3>نقش‌های طرف‌حساب</h3>
                  <p>نقش‌های موردنظر را انتخاب کن</p>
                </div>
              </div>

              <div className="party-details-list">
                {displayedRoles.map((role) => {
                  const checked = draft.roles.includes(
                    role.code
                  );

                  const canSelect =
                    availableRoleMap.has(role.code);

                  return (
                    <label
                      className="party-details-list__item"
                      key={role.code}
                    >
                      <span className="party-details-list__main">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={
                            isSaving ||
                            !canManageRoles ||
                            !draft.isActive ||
                            (!canSelect && !checked) ||
                            (
                              party.partyType === 'system' &&
                              role.code !== 'customer'
                            )
                          }
                          onChange={(event) =>
                            toggleRole(
                              role.code,
                              event.target.checked
                            )
                          }
                        />

                        <strong>{role.name}</strong>
                      </span>

                      {role.historical && (
                        <StatusBadge variant="neutral">
                          نقش غیرفعال در سیستم
                        </StatusBadge>
                      )}
                    </label>
                  );
                })}
              </div>

              {party.roles.some((role) => !role.isActive) && (
                <div className="party-details-management">
                  <h4>سوابق نقش‌های غیرفعال</h4>

                  {party.roles
                    .filter((role) => !role.isActive)
                    .map((role) => (
                      <div
                        className="party-details-list__item"
                        key={role.id}
                      >
                        <strong>{role.name}</strong>
                        <StatusBadge variant="neutral">
                          غیرفعال
                        </StatusBadge>
                      </div>
                    ))}
                </div>
              )}
            </section>

            {/* اطلاعات تماس */}
            <section className="party-details-section">
              <div className="party-details-section__heading">
                <div>
                  <h3>اطلاعات تماس</h3>
                  <p>
                    ویرایش، افزودن یا غیرفعال‌کردن راه‌های ارتباطی
                  </p>
                </div>
              </div>

              {draft.contacts.map((contact) => (
                <div
                  className="party-details-contact party-details-contact--editing"
                  key={contact.id}
                >
                  <div className="party-details-contact__main">
                    <FormField label="نوع">
                      <KeyboardSelect
                        value={contact.type}
                        options={CONTACT_TYPE_OPTIONS}
                        disabled={
                          isSaving ||
                          !canManageContacts ||
                          !draft.isActive ||
                          !contact.isActive
                        }
                        onChange={(value) =>
                          updateContact(
                            contact.id,
                            'type',
                            value
                          )
                        }
                        ariaLabel="نوع اطلاعات تماس"
                      />
                    </FormField>

                    <FormField label="مقدار">
                      <input
                        type="text"
                        value={contact.value}
                        maxLength={100}
                        disabled={
                          isSaving ||
                          !canManageContacts ||
                          !draft.isActive ||
                          !contact.isActive
                        }
                        onChange={(event) =>
                          updateContact(
                            contact.id,
                            'value',
                            event.target.value
                          )
                        }
                      />
                    </FormField>

                    <FormField label="عنوان یا توضیح">
                      <input
                        type="text"
                        value={contact.label}
                        maxLength={80}
                        disabled={
                          isSaving ||
                          !canManageContacts ||
                          !draft.isActive ||
                          !contact.isActive
                        }
                        onChange={(event) =>
                          updateContact(
                            contact.id,
                            'label',
                            event.target.value
                          )
                        }
                      />
                    </FormField>

                    <label className="party-details-checkbox">
                      <input
                        type="checkbox"
                        checked={contact.isPrimary}
                        disabled={
                          isSaving ||
                          !canManageContacts ||
                          !draft.isActive ||
                          !contact.isActive
                        }
                        onChange={() =>
                          setPrimaryContact(contact.id)
                        }
                      />
                      <span>تماس اصلی</span>
                    </label>
                  </div>

                  <div className="party-details-contact__actions">
                    {contact.isActive ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="small"
                        disabled={
                          isSaving ||
                          !canManageContacts ||
                          !draft.isActive
                        }
                        onClick={() =>
                          deactivateContact(contact.id)
                        }
                      >
                        غیرفعال‌سازی
                      </Button>
                    ) : contact.id.startsWith('new-') ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="small"
                        disabled={isSaving}
                        onClick={() =>
                          removeNewContact(contact.id)
                        }
                      >
                        حذف از فرم
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="small"
                        disabled={isSaving}
                        onClick={() =>
                          restoreContact(contact.id)
                        }
                      >
                        بازگردانی تغییر
                      </Button>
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
                        : 'غیرفعال در فرم'}
                    </StatusBadge>
                  </div>
                </div>
              ))}

              {/* سابقه تماس‌های قبلاً غیرفعال‌شده */}
              {party.contacts.some(
                (contact) => !contact.isActive
              ) && (
                  <div className="party-details-management">
                    <h4>سوابق اطلاعات تماس</h4>

                    {party.contacts
                      .filter((contact) => !contact.isActive)
                      .map((contact) => (
                        <div
                          className="party-details-list__item"
                          key={contact.id}
                        >
                          <div className="party-details-list__main">
                            <strong>
                              {contact.value}
                            </strong>

                            <span>
                              {CONTACT_TYPE_LABELS[contact.type]}
                            </span>
                          </div>

                          <StatusBadge variant="neutral">
                            غیرفعال
                          </StatusBadge>
                        </div>
                      ))}
                  </div>
                )}

              {canManageContacts && draft.isActive && (
                <div className="party-details-management">
                  <h4>افزودن اطلاعات تماس</h4>

                  <div className="party-details-form__grid">
                    <FormField label="نوع اطلاعات تماس">
                      <KeyboardSelect
                        value={newContact.type}
                        options={CONTACT_TYPE_OPTIONS}
                        disabled={isSaving}
                        onChange={(value) =>
                          setNewContact((previous) => ({
                            ...previous,
                            type: value,
                          }))
                        }
                        ariaLabel="نوع تماس جدید"
                      />
                    </FormField>

                    <FormField label="مقدار">
                      <input
                        type="text"
                        value={newContact.value}
                        maxLength={100}
                        disabled={isSaving}
                        onChange={(event) =>
                          setNewContact((previous) => ({
                            ...previous,
                            value: event.target.value,
                          }))
                        }
                      />
                    </FormField>

                    <FormField label="عنوان یا توضیح">
                      <input
                        type="text"
                        value={newContact.label}
                        maxLength={80}
                        disabled={isSaving}
                        onChange={(event) =>
                          setNewContact((previous) => ({
                            ...previous,
                            label: event.target.value,
                          }))
                        }
                      />
                    </FormField>
                  </div>

                  <label className="party-details-checkbox">
                    <input
                      type="checkbox"
                      checked={newContact.isPrimary}
                      disabled={isSaving}
                      onChange={(event) =>
                        setNewContact((previous) => ({
                          ...previous,
                          isPrimary: event.target.checked,
                        }))
                      }
                    />
                    <span>تماس اصلی باشد</span>
                  </label>

                  <Button
                    type="button"
                    variant="secondary"
                    size="small"
                    disabled={isSaving}
                    onClick={handleAddContact}
                  >
                    افزودن به فرم
                  </Button>
                </div>
              )}
            </section>
          </ModalShell.Body>

          <ModalShell.Footer>
            <Button
              type="submit"
              variant="primary"
              loading={isSaving}
              disabled={!hasChanges || isSaving}
            >
              ذخیره تغییرات
            </Button>
          </ModalShell.Footer>
        </form>
      ) : null}
    </ModalShell>
  );
}

export default PartyDetailsModal;