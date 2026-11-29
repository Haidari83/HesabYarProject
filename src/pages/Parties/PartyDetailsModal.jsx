import { useEffect, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import StatusBadge from '../../components/ui/StatusBadge';
import ModalShell from '../../components/ui/ModalShell';

import './party-details-modal.css';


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


// پنجره مشاهده پرونده طرف‌حساب
function PartyDetailsModal({
  partyId,
  onClose,
}) {

  // اطلاعات دریافتی از Backend
  const [party, setParty] = useState(null);

  // وضعیت دریافت اطلاعات
  const [isLoading, setIsLoading] = useState(true);

  // خطای دریافت اطلاعات
  const [loadError, setLoadError] = useState('');

  // شناسه تلاش مجدد
  const [reloadToken, setReloadToken] = useState(0);


  // دریافت جزئیات طرف‌حساب از SQLite
  useEffect(() => {

    let isCurrent = true;


    async function loadPartyDetails() {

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


  // تلاش مجدد برای دریافت اطلاعات
  function handleRetry() {

    setParty(null);

    setLoadError('');

    setIsLoading(true);

    setReloadToken((previous) => previous + 1);

  }


  return (

    <ModalShell

      open

      size="large"

      className="party-details-modal"

      ariaLabelledBy="party-details-title"

      ariaDescribedBy="party-details-description"

      onClose={onClose}

      animated

    >

      <ModalShell.Header

        title={
          party?.name ?? 'پرونده طرف‌حساب'
        }

        titleId="party-details-title"

        description={
          party
            ? `کد طرف‌حساب: ${party.partyCode}`
            : 'مشاهده اطلاعات پرونده'
        }

        descriptionId="party-details-description"

        onClose={onClose}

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

            {/* اطلاعات اصلی طرف‌حساب */}
            <section className="party-details-section">

              <div className="party-details-section__heading">
                <h3>اطلاعات اصلی</h3>
                <p>مشخصات هویتی و وضعیت پرونده</p>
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

            </section>


            {/* نقش‌های پرونده */}
            <section className="party-details-section">

              <div className="party-details-section__heading">
                <h3>نقش‌های طرف‌حساب</h3>
                <p>
                  نقش‌های فعلی و سوابق غیرفعال‌شده
                </p>
              </div>


              {party.roles.length === 0 ? (

                <p className="party-details-muted">
                  هیچ نقشی برای این طرف‌حساب ثبت نشده است.
                </p>

              ) : (

                <div className="party-details-list">

                  {party.roles.map((role) => (

                    <div
                      className="party-details-list__item"
                      key={role.id}
                    >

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

                  ))}

                </div>

              )}

            </section>


            {/* اطلاعات تماس */}
            <section className="party-details-section">

              <div className="party-details-section__heading">
                <h3>اطلاعات تماس</h3>
                <p>
                  راه‌های ارتباطی و وضعیت هر مورد
                </p>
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

                    </div>

                  ))}

                </div>

              )}

            </section>

          </>

        ) : null}

      </ModalShell.Body>


      <ModalShell.Footer>

        <Button
          type="button"
          variant="secondary"
          onClick={onClose}
        >
          بستن
        </Button>

      </ModalShell.Footer>

    </ModalShell>

  );

}


export default PartyDetailsModal;