import { useEffect, useMemo, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import FormField from '../../components/ui/FormField';
import { hasPermission } from '../../routes/pageRegistry';

import ModalShell from '../../components/ui/ModalShell';
import FinanceDashboardCharts from './FinanceDashboardCharts';

import './finance-dashboard.css';

function getLocalIsoDate(date = new Date()) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 10);
}

const TODAY = getLocalIsoDate();

function formatMoney(value, currency = 'AFN') {
  const amount = Number(value || 0);
  return `${new Intl.NumberFormat('fa-AF', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount)} ${currency}`;
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('fa-AF').format(new Date(`${value}T00:00:00`));
}

function can(user, permission) {
  return hasPermission(user, permission);
}

function FinanceDashboard({ currentUser, initialTab = 'overview' }) {
  const [overview, setOverview] = useState(null);
  const [reportsData, setReportsData] = useState(null);
  const [reportRange, setReportRange] = useState({
    fromDate: `${TODAY.slice(0, 4)}-01-01`,
    toDate: TODAY,
  });
  const [accounts, setAccounts] = useState([]);
  const [journalEntries, setJournalEntries] = useState([]);
  const [moneyLocations, setMoneyLocations] = useState([]);
  const [options, setOptions] = useState({ currencies: [], parties: [], baseCurrencyCode: 'AFN' });
  const [accountLedger, setAccountLedger] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadedContextKey, setLoadedContextKey] = useState(''); const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);


  const [dashboardRange, setDashboardRange] = useState('month');
  const [analytics, setAnalytics] = useState(null);
  const [isAnalyticsLoading, setIsAnalyticsLoading] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [quickAction, setQuickAction] = useState('');


  const [voucherForm, setVoucherForm] = useState({
    transactionType: 'income',
    entryDate: TODAY,
    moneyLocationId: '',
    destinationMoneyLocationId: '',
    categoryAccountId: '',
    partyId: '',
    amount: '',
    memo: '',
  });

  const [locationForm, setLocationForm] = useState({
    name: '',
    locationType: 'cash',
    currencyCode: 'AFN',
    bankName: '',
    accountReference: '',
    notes: '',
  });

  const [accountForm, setAccountForm] = useState({
    accountType: 'expense',
    name: '',
  });

  const [renameAccount, setRenameAccount] = useState(null);
  const [renameValue, setRenameValue] = useState('');

  const canOverview = can(currentUser, 'finance.overview.view');
  const canAccounts = can(currentUser, 'finance.accounts.view');
  const canManageAccounts = can(currentUser, 'finance.accounts.manage');
  const canJournal = can(currentUser, 'finance.journal.view');
  const canReverseJournal = can(currentUser, 'finance.journal.reverse');
  const canReports = can(currentUser, 'finance.reports.view');
  const canMoney = can(currentUser, 'finance.money.view');
  const canManageMoney = can(currentUser, 'finance.money.manage');
  const canCreateTransactions = can(currentUser, 'finance.transactions.create');

  const activeTab = 'overview';

  const dataContextKey = `${currentUser?.id ?? 'anonymous'}:${activeTab}`;

  const isPageLoading =
    isLoading || loadedContextKey !== dataContextKey;

  const sortedAccounts = useMemo(() => accounts.slice().sort((a, b) => a.code.localeCompare(b.code)), [accounts]);

  const incomeAccounts = useMemo(
    () => sortedAccounts.filter((account) => account.isPostable && account.isActive && account.accountType === 'revenue' && account.code.startsWith('42')),
    [sortedAccounts]
  );

  const expenseAccounts = useMemo(
    () => sortedAccounts.filter((account) => account.isPostable && account.isActive && account.accountType === 'expense' && account.code.startsWith('52')),
    [sortedAccounts]
  );

  const selectedMoneyLocation = moneyLocations.find((item) => item.id === voucherForm.moneyLocationId);
  const transferDestinations = moneyLocations.filter((item) =>
    item.isActive && item.currencyCode === selectedMoneyLocation?.currencyCode && item.id !== selectedMoneyLocation?.id
  );

  function notify(type, message) {
    setToast({ type, message });
  }

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function refreshData(shouldApply = () => true) {
    const requests = [];

    if (canOverview) {
      requests.push([
        'overview',
        window.hesabyar?.finance?.getOverview?.(),
      ]);
    }

    if (canReports && activeTab === 'reports') {
      requests.push([
        'reports',
        window.hesabyar?.finance?.getReports?.(reportRange),
      ]);
    }

    if (canAccounts || canManageAccounts || canCreateTransactions) {
      requests.push([
        'accounts',
        window.hesabyar?.finance?.listAccounts?.(),
      ]);
    }

    if (canJournal) {
      requests.push([
        'journal',
        window.hesabyar?.finance?.listJournalEntries?.({ limit: 100 }),
      ]);
    }

    if (canMoney || canManageMoney || canCreateTransactions) {
      requests.push([
        'money',
        window.hesabyar?.finance?.listMoneyLocations?.(),
      ]);
    }

    if (canOverview || canCreateTransactions || canManageAccounts || canManageMoney) {
      requests.push([
        'options',
        window.hesabyar?.finance?.getOptions?.(),
      ]);
    }

    const results = await Promise.allSettled(
      requests.map(async ([key, promise]) => {
        if (!promise) {
          throw new Error('سرویس مالی در دسترس نیست.');
        }

        return [key, await promise];
      })
    );

    // اگر درخواست مربوط به تب قبلی باشد، نتیجه آن اعمال نمی‌شود.
    if (!shouldApply()) return;

    setError('');

    const failures = [];

    for (const result of results) {
      if (result.status === 'rejected') {
        failures.push(
          result.reason?.message ||
          'دریافت بخشی از اطلاعات مالی ناموفق بود.'
        );

        continue;
      }

      const [key, data] = result.value;

      if (key === 'overview') setOverview(data);
      if (key === 'reports') setReportsData(data);
      if (key === 'accounts') setAccounts(data);
      if (key === 'journal') setJournalEntries(data);
      if (key === 'money') setMoneyLocations(data);
      if (key === 'options') setOptions(data);
    }

    if (
      failures.length &&
      !overview &&
      !accounts.length &&
      !journalEntries.length &&
      !moneyLocations.length
    ) {
      setError(failures[0]);
    }
  }

  async function refreshAfterAction() {
    setIsLoading(true);
    setError('');

    try {
      await refreshData();
    } catch (loadError) {
      setError(
        loadError?.message ||
        'به‌روزرسانی اطلاعات مالی ناموفق بود.'
      );
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    let isCurrent = true;

    async function loadPageData() {
      try {
        await refreshData(() => isCurrent);
      } catch (loadError) {
        if (isCurrent) {
          setError(
            loadError?.message ||
            'بارگذاری اطلاعات مالی ناموفق بود.'
          );
        }
      } finally {
        if (isCurrent) {
          setLoadedContextKey(dataContextKey);
          setIsLoading(false);
        }
      }
    }

    void loadPageData();

    return () => {
      isCurrent = false;
    };

    // بارگذاری بر اساس کاربر و بخش مالی فعلی انجام می‌شود.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataContextKey]);

  async function handleLoadReports(event) {
    event.preventDefault();
    if (!canReports) return;

    setIsLoading(true);
    setError('');
    try {
      const result = await window.hesabyar.finance.getReports(reportRange);
      setReportsData(result);
    } catch (reportError) {
      setError(reportError.message || 'دریافت گزارش‌های مالی ناموفق بود.');
    } finally {
      setIsLoading(false);
    }
  }


  async function handleCreateVoucher(event) {
    event.preventDefault();
    if (isSaving) return false;

    setIsSaving(true);
    setError('');

    try {
      const result = await window.hesabyar.finance.createVoucher({
        ...voucherForm,
      });

      notify('success', `تراکنش با شماره ${result.entryNumber} ثبت شد.`);
      setVoucherForm((previous) => ({
        ...previous,
        amount: '',
        memo: '',
        partyId: '',
        categoryAccountId: '',
      }));

      await refreshAfterAction();
      await loadDashboardAnalytics();
      return true;
    } catch (saveError) {
      setError(saveError.message || 'ثبت تراکنش مالی ناموفق بود.');
      return false;
    } finally {
      setIsSaving(false);
    }
  }


  async function handleCreateLocation(event) {
    event.preventDefault();
    if (isSaving) return;

    setIsSaving(true);
    try {
      await window.hesabyar.finance.createMoneyLocation(locationForm);
      notify('success', 'محل نگهداری پول با موفقیت ایجاد شد.');
      setLocationForm((previous) => ({ ...previous, name: '', bankName: '', accountReference: '', notes: '' }));
      await refreshAfterAction();
    } catch (saveError) {
      setError(saveError.message || 'ایجاد صندوق یا حساب بانکی ناموفق بود.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleCreateAccount(event) {
    event.preventDefault();
    if (isSaving) return;

    setIsSaving(true);
    try {
      await window.hesabyar.finance.createAccount(accountForm);
      notify('success', 'سرفصل مالی جدید ایجاد شد.');
      setAccountForm((previous) => ({ ...previous, name: '' }));
      await refreshAfterAction();
    } catch (saveError) {
      setError(saveError.message || 'ایجاد سرفصل مالی ناموفق بود.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleRenameAccount(event) {
    event.preventDefault();
    if (!renameAccount || isSaving) return;

    setIsSaving(true);
    try {
      await window.hesabyar.finance.updateAccount(renameAccount.id, { name: renameValue });
      notify('success', 'نام سرفصل تغییر کرد.');
      setRenameAccount(null);
      setRenameValue('');
      await refreshAfterAction();
    } catch (saveError) {
      setError(saveError.message || 'ویرایش سرفصل ناموفق بود.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleOpenAccount(accountId) {
    setAccountLedger(null);
    if (!canJournal) return;

    try {
      const ledger = await window.hesabyar.finance.getAccountLedger(accountId);
      setAccountLedger(ledger);
    } catch (ledgerError) {
      setError(ledgerError.message || 'دریافت گردش حساب ناموفق بود.');
    }
  }

  async function handleReverseJournal(entry) {
    if (!canReverseJournal || entry.isReversal || entry.isReversed) return;
    const confirmed = window.confirm(`سند ${entry.entryNumber} برگشت داده شود؟ این کار سند معکوس جدید می‌سازد و سند اصلی را حذف نمی‌کند.`);
    if (!confirmed) return;

    try {
      const result = await window.hesabyar.finance.reverseJournalEntry(
        entry.id,
        'اصلاح یا لغو ثبت قبلی'
      );
      notify('success', `سند ${result.reversedEntryNumber} با سند معکوس ${result.entryNumber} برگشت داده شد.`);
      await refreshAfterAction();
    } catch (reverseError) {
      setError(reverseError.message || 'برگشت سند حسابداری ناموفق بود.');
    }
  }


  function renderOverview() {
    if (!canOverview) {
      return (
        <EmptyState
          title="دسترسی به داشبورد مالی ندارید."
          description="برای مشاهده اطلاعات مالی، مجوز مربوطه باید به حساب کاربری داده شود."
        />
      );
    }

    if (!overview) {
      return (
        <EmptyState
          title="اطلاعات مالی هنوز آماده نیست."
          description="با ثبت خرید، فروش و تراکنش‌های مالی، اطلاعات این داشبورد تکمیل می‌شود."
        />
      );
    }

    const currency = overview.baseCurrencyCode;

    const cards = [
      {
        label: 'پول موجود',
        value: overview.moneyAvailableBase,
        icon: '◉',
        tone: 'primary',
      },
      {
        label: 'طلب از مشتریان',
        value: overview.receivablesBase,
        icon: '↙',
        tone: 'blue',
      },
      {
        label: 'بدهی به تأمین‌کنندگان',
        value: overview.payablesBase,
        icon: '↗',
        tone: 'orange',
      },
      {
        label: 'ارزش موجودی کالا',
        value: overview.inventoryValueBase,
        icon: '▦',
        tone: 'purple',
      },
      {
        label: 'درآمد سال جاری',
        value: overview.yearRevenueBase,
        icon: '+',
        tone: 'green',
      },
      {
        label: 'سود خالص سال جاری',
        value: overview.yearProfitBase,
        icon: '=',
        tone: 'green',
      },
    ];

    const ranges = [
      { value: 'week', label: 'هفته' },
      { value: 'month', label: 'ماه' },
      { value: 'threeMonths', label: 'سه ماه' },
      { value: 'year', label: 'سال' },
    ];

    const quickActions = [
      { value: 'customer_receipt', label: 'پول گرفتم', symbol: '↓' },
      { value: 'supplier_payment', label: 'پول دادم', symbol: '↑' },
      { value: 'expense', label: 'ثبت هزینه', symbol: '−' },
      { value: 'income', label: 'ثبت درآمد', symbol: '+' },
    ];

    function openQuickAction(action) {
      setQuickAction(action);
      setQuickMenuOpen(false);

      setVoucherForm((previous) => ({
        ...previous,
        transactionType: action,
        entryDate: TODAY,
        amount: '',
        memo: '',
        partyId: '',
        categoryAccountId: '',
        moneyLocationId: moneyLocations.find((item) => item.isActive)?.id || '',
      }));
    }

    const actionTitle = {
      customer_receipt: 'ثبت دریافت از مشتری',
      supplier_payment: 'ثبت پرداخت به تأمین‌کننده',
      expense: 'ثبت هزینه جدید',
      income: 'ثبت درآمد جدید',
    };

    const needsParty = ['customer_receipt', 'supplier_payment'].includes(
      voucherForm.transactionType
    );

    const needsCategory = ['income', 'expense'].includes(
      voucherForm.transactionType
    );

    const filteredParties = options.parties.filter((party) => (
      party.roleCode === (
        voucherForm.transactionType === 'customer_receipt'
          ? 'customer'
          : 'supplier'
      )
    ));

    const categoryOptions = voucherForm.transactionType === 'income'
      ? incomeAccounts
      : expenseAccounts;

    const activeLocations = moneyLocations.filter((item) => item.isActive);

    return (
      <>
        <section className="finance-dashboard__welcome">
          <div>
            <span>نمای کلی وضعیت کسب‌وکار</span>
            <h2>داشبورد مالی</h2>
            <p>وضعیت پول، مطالبات، بدهی‌ها و عملکرد مالی فروشگاه</p>
          </div>
          <div className="finance-dashboard__date">
            <span>امروز</span>
            <strong>{formatDate(TODAY)}</strong>
          </div>
        </section>

        <section className="finance-dashboard__summary-grid finance-dashboard__summary-grid--modern">
          {cards.map((card) => (
            <article className="finance-kpi-card" key={card.label}>
              <div className="finance-kpi-card__top">
                <span>{card.label}</span>
                <span className={`finance-kpi-card__icon finance-kpi-card__icon--${card.tone}`}>
                  {card.icon}
                </span>
              </div>
              <strong>{formatMoney(card.value, currency)}</strong>
            </article>
          ))}
        </section>

        <section className="finance-dashboard__period">
          <div>
            <h2>عملکرد مالی</h2>
            <p>درآمد، هزینه و گردش پول را در بازه‌های مختلف بررسی کن.</p>
          </div>

          <div className="finance-dashboard__range-switch" role="group" aria-label="بازه نمودار">
            {ranges.map((range) => (
              <button
                key={range.value}
                type="button"
                className={dashboardRange === range.value ? 'is-active' : ''}
                aria-pressed={dashboardRange === range.value}
                onClick={() => setDashboardRange(range.value)}
              >
                {range.label}
              </button>
            ))}
          </div>
        </section>

        {isAnalyticsLoading ? (
          <div className="finance-dashboard__loading">
            در حال دریافت آمار این بازه...
          </div>
        ) : (
          <FinanceDashboardCharts data={analytics} />
        )}

        <section className="finance-dashboard__bottom-grid">
          <article className="finance-panel">
            <div className="finance-panel__heading">
              <div>
                <h2>خلاصه وضعیت مالی</h2>
                <p>مجموع دارایی‌ها و بدهی‌های ثبت‌شده</p>
              </div>
            </div>

            <div className="finance-dashboard__detail-row">
              <span>مجموع دارایی‌ها</span>
              <strong>{formatMoney(overview.assetsBase, currency)}</strong>
            </div>
            <div className="finance-dashboard__detail-row">
              <span>مجموع بدهی‌ها</span>
              <strong>{formatMoney(overview.liabilitiesBase, currency)}</strong>
            </div>
            <div className="finance-dashboard__detail-row">
              <span>درآمد سال جاری</span>
              <strong>{formatMoney(overview.yearRevenueBase, currency)}</strong>
            </div>
            <div className="finance-dashboard__detail-row">
              <span>هزینه سال جاری</span>
              <strong>{formatMoney(overview.yearExpensesBase, currency)}</strong>
            </div>
          </article>

          <article className="finance-panel">
            <div className="finance-panel__heading">
              <div>
                <h2>صندوق و بانک</h2>
                <p>مانده محل‌های نگهداری پول</p>
              </div>
            </div>

            {moneyLocations.filter((item) => item.isActive).length ? (
              moneyLocations.filter((item) => item.isActive).map((location) => (
                <div className="finance-dashboard__detail-row" key={location.id}>
                  <span>
                    {location.name}
                    <small>{location.locationType === 'cash' ? 'صندوق' : 'بانک'} · {location.currencyCode}</small>
                  </span>
                  <strong>{formatMoney(location.balance, location.currencyCode)}</strong>
                </div>
              ))
            ) : (
              <EmptyState title="صندوق یا حساب بانکی فعالی وجود ندارد." />
            )}
          </article>
        </section>

        <Alert variant="info" inline>
          دریافت پول از مشتری، درآمد جدید محسوب نمی‌شود؛ بلکه طلب قبلی را کاهش می‌دهد.
          همچنین پرداخت به تأمین‌کننده، هزینه جدید نیست و بدهی قبلی را کاهش می‌دهد.
        </Alert>

        {canCreateTransactions && (
          <div className="finance-quick-actions">
            {quickMenuOpen && (
              <div className="finance-quick-actions__menu">
                <strong>چه عملیاتی می‌خواهی انجام بدهی؟</strong>
                {quickActions.map((action) => (
                  <button
                    type="button"
                    key={action.value}
                    onClick={() => openQuickAction(action.value)}
                  >
                    <span>{action.symbol}</span>
                    {action.label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              className="finance-quick-actions__trigger"
              aria-label="عملیات مالی جدید"
              aria-expanded={quickMenuOpen}
              onClick={() => setQuickMenuOpen((value) => !value)}
            >
              {quickMenuOpen ? '×' : '+'}
            </button>
          </div>
        )}

        <ModalShell
          open={Boolean(quickAction)}
          onClose={() => !isSaving && setQuickAction('')}
          size="medium"
          ariaLabel={actionTitle[quickAction] || 'ثبت عملیات مالی'}
          closeDisabled={isSaving}
        >
          <ModalShell.Header
            title={actionTitle[quickAction] || 'ثبت عملیات مالی'}
            description="اطلاعات عملیات را وارد و ثبت کن."
            onClose={() => setQuickAction('')}
            closeDisabled={isSaving}
          />

          <form onSubmit={async (event) => {
            const saved = await handleCreateVoucher(event);
            if (saved) setQuickAction('');
          }}>
            <ModalShell.Body className="finance-quick-actions__form">
              <FormField label="تاریخ">
                <input
                  type="date"
                  required
                  max={TODAY}
                  value={voucherForm.entryDate}
                  onChange={(event) => setVoucherForm((previous) => ({
                    ...previous,
                    entryDate: event.target.value,
                  }))}
                />
              </FormField>

              {needsParty && (
                <FormField label={voucherForm.transactionType === 'customer_receipt' ? 'مشتری' : 'تأمین‌کننده'}>
                  <select
                    required
                    value={voucherForm.partyId}
                    onChange={(event) => setVoucherForm((previous) => ({
                      ...previous,
                      partyId: event.target.value,
                    }))}
                  >
                    <option value="">انتخاب کن</option>
                    {filteredParties.map((party) => (
                      <option key={party.id} value={party.id}>{party.name}</option>
                    ))}
                  </select>
                </FormField>
              )}

              {needsCategory && (
                <FormField label={voucherForm.transactionType === 'income' ? 'دسته درآمد' : 'دسته هزینه'}>
                  <select
                    required
                    value={voucherForm.categoryAccountId}
                    onChange={(event) => setVoucherForm((previous) => ({
                      ...previous,
                      categoryAccountId: event.target.value,
                    }))}
                  >
                    <option value="">انتخاب کن</option>
                    {categoryOptions.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              )}

              <FormField label="صندوق یا حساب بانکی">
                <select
                  required
                  value={voucherForm.moneyLocationId}
                  onChange={(event) => setVoucherForm((previous) => ({
                    ...previous,
                    moneyLocationId: event.target.value,
                  }))}
                >
                  <option value="">انتخاب کن</option>
                  {activeLocations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name} ـ {location.currencyCode}
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField label="مبلغ">
                <input
                  required
                  min="0.01"
                  step="0.01"
                  type="number"
                  inputMode="decimal"
                  dir="ltr"
                  value={voucherForm.amount}
                  onChange={(event) => setVoucherForm((previous) => ({
                    ...previous,
                    amount: event.target.value,
                  }))}
                  placeholder="0.00"
                />
              </FormField>

              <FormField label="توضیحات">
                <textarea
                  required
                  rows={3}
                  maxLength={300}
                  value={voucherForm.memo}
                  onChange={(event) => setVoucherForm((previous) => ({
                    ...previous,
                    memo: event.target.value,
                  }))}
                  placeholder="شرح کوتاه عملیات..."
                />
              </FormField>

              {!activeLocations.length && (
                <Alert variant="warning" inline>
                  برای ثبت عملیات، ابتدا باید صندوق یا حساب بانکی فعال داشته باشی.
                </Alert>
              )}
            </ModalShell.Body>

            <ModalShell.Footer>
              <Button
                type="button"
                variant="secondary"
                disabled={isSaving}
                onClick={() => setQuickAction('')}
              >
                انصراف
              </Button>
              <Button
                type="submit"
                loading={isSaving}
                disabled={!activeLocations.length}
              >
                ثبت عملیات
              </Button>
            </ModalShell.Footer>
          </form>
        </ModalShell>
      </>
    );
  }

  function getDepth(account) {
    let depth = 0;
    let parentId = account.parentId;
    const visited = new Set();
    const accountById = new Map(accounts.map((item) => [item.id, item]));
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      depth += 1;
      parentId = accountById.get(parentId)?.parentId || null;
    }
    return depth;
  }

  function renderAccounts() {
    if (!canAccounts && !canManageAccounts) return <EmptyState title="دسترسی به سرفصل‌های مالی ندارید." />;

    return (
      <>
        {canManageAccounts && (
          <form className="finance-panel finance-inline-form" onSubmit={handleCreateAccount}>
            <div className="finance-panel__heading">
              <div>
                <h2>افزودن سرفصل درآمد یا هزینه</h2>
                <p>حساب جدید فقط زیر گروه درآمدهای دیگر یا هزینه‌های عملیاتی ساخته می‌شود.</p>
              </div>
            </div>
            <div className="finance-form-grid">
              <FormField label="نوع سرفصل">
                <select value={accountForm.accountType} onChange={(event) => setAccountForm((previous) => ({ ...previous, accountType: event.target.value }))}>
                  <option value="expense">هزینه</option>
                  <option value="income">درآمد</option>
                </select>
              </FormField>
              <FormField label="نام سرفصل">
                <input required maxLength={100} value={accountForm.name} onChange={(event) => setAccountForm((previous) => ({ ...previous, name: event.target.value }))} placeholder="مثلاً هزینه اینترنت" />
              </FormField>
              <div className="finance-form-grid__action">
                <Button type="submit" loading={isSaving}>افزودن سرفصل</Button>
              </div>
            </div>
          </form>
        )}

        <section className="finance-panel">
          <div className="finance-panel__heading">
            <div>
              <h2>درخت سرفصل‌های مالی</h2>
              <p>گروه‌های اصلی و حساب‌های قابل ثبت در یک ساختار نمایش داده می‌شوند.</p>
            </div>
          </div>
          {accounts.length ? (
            <div className="finance-table-wrap">
              <table className="finance-table">
                <thead><tr><th>کد</th><th>نام سرفصل</th><th>نوع</th><th>مانده ({options.baseCurrencyCode})</th><th>عملیات</th></tr></thead>
                <tbody>
                  {sortedAccounts.map((account) => (
                    <tr key={account.id} className={!account.isPostable ? 'finance-table__group-row' : ''}>
                      <td dir="ltr">{account.code}</td>
                      <td>
                        <span style={{ paddingInlineStart: `${getDepth(account) * 18}px` }}>
                          {account.isPostable ? '↳ ' : '▸ '}{account.name}
                        </span>
                      </td>
                      <td>{({ asset: 'دارایی', liability: 'بدهی', equity: 'حقوق مالکانه', revenue: 'درآمد', expense: 'هزینه' })[account.accountType]}</td>
                      <td dir="ltr">{formatMoney(account.balanceBase, options.baseCurrencyCode)}</td>
                      <td className="finance-table__actions">
                        {account.isPostable && canJournal && (
                          <Button variant="secondary" size="small" onClick={() => handleOpenAccount(account.id)}>گردش حساب</Button>
                        )}
                        {!account.isSystem && canManageAccounts && (
                          <Button variant="ghost" size="small" onClick={() => { setRenameAccount(account); setRenameValue(account.name); }}>تغییر نام</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="سرفصلی برای نمایش پیدا نشد." />
          )}
        </section>

        {renameAccount && (
          <form className="finance-panel finance-inline-form" onSubmit={handleRenameAccount}>
            <h3>تغییر نام {renameAccount.code}</h3>
            <div className="finance-form-grid">
              <FormField label="نام جدید">
                <input required maxLength={100} value={renameValue} onChange={(event) => setRenameValue(event.target.value)} />
              </FormField>
              <div className="finance-form-grid__action">
                <Button type="submit" loading={isSaving}>ذخیره</Button>
                <Button type="button" variant="secondary" onClick={() => setRenameAccount(null)}>انصراف</Button>
              </div>
            </div>
          </form>
        )}

        {accountLedger && (
          <section className="finance-panel">
            <div className="finance-panel__heading">
              <div>
                <h2>گردش حساب {accountLedger.account.code} ـ {accountLedger.account.name}</h2>
                <p>آخرین ۳۰۰ ردیف ثبت‌شده این حساب</p>
              </div>
              <Button size="small" variant="ghost" onClick={() => { setAccountLedger(null); }}>بستن</Button>
            </div>
            <JournalTable entries={accountLedger.transactions.map((item) => ({
              ...item,
              entryNumber: item.entryNumber,
              entryDate: item.entryDate,
              memo: item.memo,
              totalBase: item.baseAmount,
              side: item.side,
            }))} baseCurrencyCode={options.baseCurrencyCode} isLedger />
          </section>
        )}
      </>
    );
  }

  function renderJournal() {
    if (!canJournal) return <EmptyState title="دسترسی به اسناد حسابداری ندارید." />;
    return (
      <section className="finance-panel">
        <div className="finance-panel__heading">
          <div><h2>اسناد ثبت‌شده حسابداری</h2><p>اسناد خرید و فروش به‌صورت خودکار ثبت می‌شوند؛ اصلاح سند ثبت‌شده با حذف یا ویرایش مستقیم انجام نمی‌شود.</p></div>
        </div>
        <JournalTable
          entries={journalEntries}
          baseCurrencyCode={options.baseCurrencyCode}
          canReverse={canReverseJournal}
          onReverse={handleReverseJournal}
        />
      </section>
    );
  }

  function renderReports() {
    if (!canReports) return <EmptyState title="دسترسی به گزارش‌های مالی ندارید." />;
    if (!reportsData) return <EmptyState title="برای نمایش گزارش، بازه زمانی را انتخاب و گزارش را دریافت کن." />;

    const report = reportsData;
    const statementDifference = Math.abs(report.balanceSheet.difference);
    const trialDifference = Math.abs(report.trialBalance.difference);
    const assetRows = report.balanceSheet.assetAccounts.map((row) => ({
      ...row,
      reportBalance: row.debit - row.credit,
    }));
    const liabilityRows = report.balanceSheet.liabilityAccounts.map((row) => ({
      ...row,
      reportBalance: row.credit - row.debit,
    }));
    const equityRows = report.balanceSheet.equityAccounts.map((row) => ({
      ...row,
      reportBalance: row.credit - row.debit,
    }));

    return (
      <>
        <form className="finance-panel finance-inline-form" onSubmit={handleLoadReports}>
          <div className="finance-panel__heading">
            <div><h2>بازه گزارش</h2><p>صورت سود و زیان برای بازه انتخابی و وضعیت مالی تا تاریخ پایان محاسبه می‌شود.</p></div>
          </div>
          <div className="finance-form-grid finance-form-grid--three">
            <FormField label="از تاریخ">
              <input type="date" required max={reportRange.toDate || TODAY} value={reportRange.fromDate} onChange={(event) => setReportRange((previous) => ({ ...previous, fromDate: event.target.value }))} />
            </FormField>
            <FormField label="تا تاریخ">
              <input type="date" required max={TODAY} min={reportRange.fromDate} value={reportRange.toDate} onChange={(event) => setReportRange((previous) => ({ ...previous, toDate: event.target.value }))} />
            </FormField>
            <div className="finance-form-grid__action"><Button type="submit" loading={isLoading}>دریافت گزارش</Button></div>
          </div>
        </form>

        <section className="finance-panel">
          <div className="finance-panel__heading"><div><h2>صورت سود و زیان</h2><p>از {formatDate(report.fromDate)} تا {formatDate(report.toDate)}</p></div></div>
          <div className="finance-dashboard__summary-grid finance-dashboard__summary-grid--compact">
            <article className="finance-summary-card finance-summary-card--subtle"><span>درآمد</span><strong>{formatMoney(report.profitLoss.revenue, report.baseCurrencyCode)}</strong></article>
            <article className="finance-summary-card finance-summary-card--subtle"><span>هزینه و بهای تمام‌شده</span><strong>{formatMoney(report.profitLoss.expenses, report.baseCurrencyCode)}</strong></article>
            <article className="finance-summary-card finance-summary-card--subtle"><span>سود / زیان خالص دوره</span><strong>{formatMoney(report.profitLoss.netProfit, report.baseCurrencyCode)}</strong></article>
          </div>
          <div className="finance-report-grid">
            <ReportAccountTable title="درآمدها" rows={report.profitLoss.revenueAccounts} amountKey="net" currencyCode={report.baseCurrencyCode} />
            <ReportAccountTable title="هزینه‌ها" rows={report.profitLoss.expenseAccounts} amountKey="net" currencyCode={report.baseCurrencyCode} />
          </div>
        </section>

        <section className="finance-panel">
          <div className="finance-panel__heading"><div><h2>وضعیت دارایی‌ها و بدهی‌ها</h2><p>مانده حساب‌ها تا {formatDate(report.toDate)}؛ سود انباشته ثبت‌نشده به‌صورت نتیجه جاری نمایش داده شده است.</p></div></div>
          <div className="finance-dashboard__summary-grid finance-dashboard__summary-grid--compact">
            <article className="finance-summary-card finance-summary-card--subtle"><span>دارایی‌ها</span><strong>{formatMoney(report.balanceSheet.assets, report.baseCurrencyCode)}</strong></article>
            <article className="finance-summary-card finance-summary-card--subtle"><span>بدهی‌ها</span><strong>{formatMoney(report.balanceSheet.liabilities, report.baseCurrencyCode)}</strong></article>
            <article className="finance-summary-card finance-summary-card--subtle"><span>حقوق مالکانه</span><strong>{formatMoney(report.balanceSheet.equity, report.baseCurrencyCode)}</strong></article>
            <article className="finance-summary-card finance-summary-card--subtle"><span>نتیجه انباشته تا تاریخ</span><strong>{formatMoney(report.balanceSheet.currentEarnings, report.baseCurrencyCode)}</strong></article>
          </div>
          <div className="finance-report-grid">
            <ReportAccountTable title="دارایی‌ها" rows={assetRows} amountKey="reportBalance" currencyCode={report.baseCurrencyCode} />
            <ReportAccountTable title="بدهی‌ها" rows={liabilityRows} amountKey="reportBalance" currencyCode={report.baseCurrencyCode} />
            <ReportAccountTable title="حقوق مالکانه" rows={equityRows} amountKey="reportBalance" currencyCode={report.baseCurrencyCode} />
          </div>
          <Alert variant={statementDifference < 0.01 ? 'success' : 'warning'} inline>
            اختلاف تراز دارایی‌ها با بدهی‌ها و حقوق مالکانه به‌همراه نتیجه جاری: {formatMoney(report.balanceSheet.difference, report.baseCurrencyCode)}
          </Alert>
        </section>

        <section className="finance-panel">
          <div className="finance-panel__heading"><div><h2>تراز آزمایشی</h2><p>مانده گردش ثبت‌شده از ابتدای اطلاعات مالی تا {formatDate(report.toDate)}</p></div></div>
          <Alert variant={trialDifference < 0.01 ? 'success' : 'warning'} inline>
            اختلاف جمع بدهکار و بستانکار: {formatMoney(report.trialBalance.difference, report.baseCurrencyCode)}
          </Alert>
          <div className="finance-table-wrap">
            <table className="finance-table">
              <thead><tr><th>کد</th><th>حساب</th><th>بدهکار ({report.baseCurrencyCode})</th><th>بستانکار ({report.baseCurrencyCode})</th><th>مانده ({report.baseCurrencyCode})</th></tr></thead>
              <tbody>{report.trialBalance.accounts.map((row) => (
                <tr key={row.id}><td dir="ltr">{row.code}</td><td>{row.name}</td><td dir="ltr">{formatMoney(row.debit, report.baseCurrencyCode)}</td><td dir="ltr">{formatMoney(row.credit, report.baseCurrencyCode)}</td><td dir="ltr">{formatMoney(row.balance, report.baseCurrencyCode)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>

        <section className="finance-panel">
          <div className="finance-panel__heading"><div><h2>صندوق‌ها و بانک‌ها</h2><p>مانده اصلی هر محل به ارز خودش و معادل آن به ارز مبنا</p></div></div>
          <div className="finance-table-wrap">
            <table className="finance-table"><thead><tr><th>محل</th><th>نوع</th><th>ارز</th><th>مانده ارزی</th><th>معادل {report.baseCurrencyCode}</th></tr></thead>
              <tbody>{report.cashPositions.map((row) => <tr key={row.id}><td>{row.name}</td><td>{row.locationType === 'cash' ? 'صندوق' : 'بانک'}</td><td>{row.currencyCode}</td><td dir="ltr">{formatMoney(row.balance, row.currencyCode)}</td><td dir="ltr">{formatMoney(row.balanceBase, report.baseCurrencyCode)}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="finance-dashboard__summary-grid finance-dashboard__summary-grid--compact">
            <article className="finance-summary-card finance-summary-card--subtle"><span>ورودی وجه دوره</span><strong>{formatMoney(report.cashMovement.inflow, report.baseCurrencyCode)}</strong></article>
            <article className="finance-summary-card finance-summary-card--subtle"><span>خروجی وجه دوره</span><strong>{formatMoney(report.cashMovement.outflow, report.baseCurrencyCode)}</strong></article>
            <article className="finance-summary-card finance-summary-card--subtle"><span>خالص جابه‌جایی وجه</span><strong>{formatMoney(report.cashMovement.net, report.baseCurrencyCode)}</strong></article>
          </div>
        </section>

        <section className="finance-panel">
          <div className="finance-panel__heading"><div><h2>مطالبات و بدهی اشخاص</h2><p>مانده دفتر تفصیلی مشتریان و تأمین‌کنندگان به تفکیک ارز</p></div></div>
          <div className="finance-table-wrap">
            <table className="finance-table"><thead><tr><th>نوع</th><th>طرف‌حساب</th><th>ارز</th><th>مانده ارزی</th><th>معادل {report.baseCurrencyCode}</th></tr></thead>
              <tbody>{report.partyBalances.map((row, index) => <tr key={`${row.accountCode}-${row.partyId || 'none'}-${row.currencyCode}-${index}`}><td>{row.accountCode === '1104' ? 'طلب از مشتری' : 'بدهی به تأمین‌کننده'}</td><td>{row.partyName}</td><td>{row.currencyCode}</td><td dir="ltr">{formatMoney(row.balance, row.currencyCode)}</td><td dir="ltr">{formatMoney(row.balanceBase, report.baseCurrencyCode)}</td></tr>)}</tbody>
            </table>
            {!report.partyBalances.length && <EmptyState title="مانده باز برای مشتری یا تأمین‌کننده ثبت نشده است." />}
          </div>
        </section>

        <section className="finance-panel">
          <div className="finance-panel__heading"><div><h2>ارزش‌گذاری موجودی کالا</h2><p>مانده لایه‌های FIFO تا تاریخ گزارش</p></div></div>
          <div className="finance-table-wrap">
            <table className="finance-table"><thead><tr><th>کالا</th><th>مقدار باقی‌مانده</th><th>ارز ارزش‌گذاری</th><th>ارزش موجودی</th></tr></thead>
              <tbody>{report.inventoryValuation.map((row) => <tr key={`${row.productId}-${row.currencyCode}`}><td>{row.productName}</td><td dir="ltr">{new Intl.NumberFormat('fa-AF', { maximumFractionDigits: 2 }).format(row.remainingQuantity)}</td><td>{row.currencyCode}</td><td dir="ltr">{formatMoney(row.value, row.currencyCode)}</td></tr>)}</tbody>
            </table>
            {!report.inventoryValuation.length && <EmptyState title="موجودی ارزش‌گذاری‌شده‌ای در این تاریخ وجود ندارد." />}
          </div>
        </section>
      </>
    );
  }

  function renderMoneyLocations() {
    if (!canMoney && !canManageMoney) return <EmptyState title="دسترسی به صندوق‌ها و بانک‌ها ندارید." />;

    return (
      <>
        {canManageMoney && (
          <form className="finance-panel finance-inline-form" onSubmit={handleCreateLocation}>
            <div className="finance-panel__heading">
              <div><h2>افزودن صندوق یا حساب بانکی</h2><p>هر صندوق یا حساب بانکی، تفصیلیِ حساب کل وجوه نقد یا بانک است.</p></div>
            </div>
            <div className="finance-form-grid finance-form-grid--four">
              <FormField label="نام محل نگهداری پول">
                <input required maxLength={100} value={locationForm.name} onChange={(event) => setLocationForm((previous) => ({ ...previous, name: event.target.value }))} placeholder="مثلاً صندوق دوم" />
              </FormField>
              <FormField label="نوع">
                <select value={locationForm.locationType} onChange={(event) => setLocationForm((previous) => ({ ...previous, locationType: event.target.value }))}>
                  <option value="cash">صندوق نقدی</option>
                  <option value="bank">حساب بانکی</option>
                </select>
              </FormField>
              <FormField label="ارز">
                <select value={locationForm.currencyCode} onChange={(event) => setLocationForm((previous) => ({ ...previous, currencyCode: event.target.value }))}>
                  {options.currencies.map((currency) => <option key={currency.code} value={currency.code}>{currency.name} ({currency.code})</option>)}
                </select>
              </FormField>
              {locationForm.locationType === 'bank' && (
                <FormField label="نام بانک">
                  <input required maxLength={100} value={locationForm.bankName} onChange={(event) => setLocationForm((previous) => ({ ...previous, bankName: event.target.value }))} />
                </FormField>
              )}
              {locationForm.locationType === 'bank' && (
                <FormField label="شماره یا شناسه حساب">
                  <input maxLength={100} value={locationForm.accountReference} onChange={(event) => setLocationForm((previous) => ({ ...previous, accountReference: event.target.value }))} />
                </FormField>
              )}
              <div className="finance-form-grid__action"><Button type="submit" loading={isSaving}>افزودن</Button></div>
            </div>
          </form>
        )}

        <section className="finance-panel">
          <div className="finance-panel__heading"><div><h2>صندوق‌ها و حساب‌های بانکی</h2><p>مانده هر محل به تفکیک ارز اصلی خودش محاسبه می‌شود.</p></div></div>
          {moneyLocations.length ? (
            <div className="finance-table-wrap">
              <table className="finance-table">
                <thead><tr><th>نام</th><th>نوع</th><th>بانک</th><th>ارز</th><th>مانده</th><th>ارزش به ارز مبنا</th><th>وضعیت</th></tr></thead>
                <tbody>
                  {moneyLocations.map((location) => (
                    <tr key={location.id}>
                      <td>{location.name}</td>
                      <td>{location.locationType === 'cash' ? 'صندوق' : 'بانک'}</td>
                      <td>{location.bankName || '—'}</td>
                      <td>{location.currencyCode}</td>
                      <td>{formatMoney(location.balance, location.currencyCode)}</td>
                      <td>{formatMoney(location.balanceBase, options.baseCurrencyCode)}</td>
                      <td>{location.isActive ? 'فعال' : 'غیرفعال'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState title="هنوز صندوق یا حساب بانکی دیگری ثبت نشده است." description="صندوق اصلی افغانی به‌صورت پیش‌فرض ایجاد شده است." />}
        </section>
      </>
    );
  }

  function renderVouchers() {
    if (!canCreateTransactions) return <EmptyState title="اجازه ثبت تراکنش مالی را ندارید." />;

    const needsCategory = ['income', 'expense'].includes(voucherForm.transactionType);
    const needsParty = ['customer_receipt', 'supplier_payment'].includes(voucherForm.transactionType);
    const filteredParties = options.parties.filter((party) =>
      party.roleCode === (voucherForm.transactionType === 'customer_receipt' ? 'customer' : 'supplier')
    );
    const categoryOptions = voucherForm.transactionType === 'income' ? incomeAccounts : expenseAccounts;

    return (
      <section className="finance-panel">
        <div className="finance-panel__heading">
          <div><h2>ثبت تراکنش مالی</h2><p>ثبت‌ها مستقیماً به دفتر حسابداری منتقل می‌شوند و سند ثبت‌شده قابل ویرایش مستقیم نیست.</p></div>
        </div>

        {!moneyLocations.some((location) => location.isActive) && (
          <Alert variant="warning" inline>برای ثبت دریافت یا پرداخت، ابتدا یک صندوق یا حساب بانکی فعال ایجاد کن.</Alert>
        )}

        <form className="finance-voucher-form" onSubmit={handleCreateVoucher}>
          <div className="finance-form-grid finance-form-grid--three">
            <FormField label="نوع عملیات">
              <select value={voucherForm.transactionType} onChange={(event) => setVoucherForm((previous) => ({ ...previous, transactionType: event.target.value, categoryAccountId: '', partyId: '', destinationMoneyLocationId: '' }))}>
                <option value="income">دریافت درآمد</option>
                <option value="expense">پرداخت هزینه</option>
                <option value="customer_receipt">دریافت از مشتری</option>
                <option value="supplier_payment">پرداخت به تأمین‌کننده</option>
                <option value="transfer">انتقال بین صندوق و بانک</option>
                <option value="owner_contribution">آورده مالک</option>
                <option value="owner_withdrawal">برداشت مالک</option>
              </select>
            </FormField>
            <FormField label="تاریخ">
              <input type="date" max={TODAY} required value={voucherForm.entryDate} onChange={(event) => setVoucherForm((previous) => ({ ...previous, entryDate: event.target.value }))} />
            </FormField>
            <FormField label="صندوق یا حساب بانکی">
              <select required value={voucherForm.moneyLocationId} onChange={(event) => setVoucherForm((previous) => ({ ...previous, moneyLocationId: event.target.value, destinationMoneyLocationId: '' }))}>
                <option value="">انتخاب کن</option>
                {moneyLocations.filter((location) => location.isActive).map((location) => <option key={location.id} value={location.id}>{location.name} ـ {location.currencyCode}</option>)}
              </select>
            </FormField>

            {voucherForm.transactionType === 'transfer' && (
              <FormField label="انتقال به">
                <select required value={voucherForm.destinationMoneyLocationId} onChange={(event) => setVoucherForm((previous) => ({ ...previous, destinationMoneyLocationId: event.target.value }))}>
                  <option value="">انتخاب مقصد</option>
                  {transferDestinations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </FormField>
            )}

            {needsCategory && (
              <FormField label={voucherForm.transactionType === 'income' ? 'سرفصل درآمد' : 'سرفصل هزینه'}>
                <select required value={voucherForm.categoryAccountId} onChange={(event) => setVoucherForm((previous) => ({ ...previous, categoryAccountId: event.target.value }))}>
                  <option value="">انتخاب سرفصل</option>
                  {categoryOptions.map((account) => <option key={account.id} value={account.id}>{account.code} ـ {account.name}</option>)}
                </select>
              </FormField>
            )}

            {needsParty && (
              <FormField label={voucherForm.transactionType === 'customer_receipt' ? 'مشتری' : 'تأمین‌کننده'}>
                <select required value={voucherForm.partyId} onChange={(event) => setVoucherForm((previous) => ({ ...previous, partyId: event.target.value }))}>
                  <option value="">انتخاب طرف‌حساب</option>
                  {filteredParties.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}
                </select>
              </FormField>
            )}

            <FormField label={`مبلغ ${selectedMoneyLocation ? `(${selectedMoneyLocation.currencyCode})` : ''}`}>
              <input required inputMode="decimal" dir="ltr" value={voucherForm.amount} onChange={(event) => setVoucherForm((previous) => ({ ...previous, amount: event.target.value }))} placeholder="0.00" />
            </FormField>
            <FormField label="شرح تراکنش">
              <input required maxLength={300} value={voucherForm.memo} onChange={(event) => setVoucherForm((previous) => ({ ...previous, memo: event.target.value }))} placeholder="شرح کوتاه و روشن..." />
            </FormField>
          </div>

          {selectedMoneyLocation && selectedMoneyLocation.currencyCode !== options.baseCurrencyCode && (
            <Alert variant="info" inline>
              معادل افغانی با نرخ ثبت‌شده برای تاریخ تراکنش محاسبه می‌شود؛ نرخ ثبت‌شده در این سند ثابت می‌ماند.
            </Alert>
          )}

          <div className="finance-form-actions">
            <Button type="submit" loading={isSaving} disabled={!moneyLocations.some((location) => location.isActive)}>ثبت تراکنش</Button>
          </div>
        </form>
      </section>
    );
  }

  const content = {
    overview: renderOverview,
    accounts: renderAccounts,
    journal: renderJournal,
    money: renderMoneyLocations,
    vouchers: renderVouchers,
    reports: renderReports,
  }[activeTab]();

  return (
    <div className="finance-dashboard">
      {error && <Alert variant="danger" inline closable onClose={() => setError('')}>{error}</Alert>}
      {isPageLoading && (
        <div className="finance-dashboard__loading">
          در حال دریافت اطلاعات مالی...
        </div>
      )}

      {!isPageLoading && content}
      {toast && (
        <div className="finance-dashboard__toast" role="status" aria-live="polite">
          <Alert variant={toast.type === 'success' ? 'success' : 'danger'}>{toast.message}</Alert>
        </div>
      )}
    </div>
  );


  function getDashboardDateRange(range) {
    const end = new Date();
    const start = new Date(end);

    if (range === 'week') {
      start.setDate(end.getDate() - 6);
    } else if (range === 'month') {
      start.setDate(1);
    } else if (range === 'threeMonths') {
      start.setMonth(end.getMonth() - 3);
      start.setDate(1);
    } else if (range === 'year') {
      start.setMonth(0, 1);
    }

    return {
      fromDate: getLocalIsoDate(start),
      toDate: getLocalIsoDate(end),
      groupBy: range === 'year'
        ? 'month'
        : range === 'threeMonths'
          ? 'week'
          : 'day',
    };
  }

  async function loadDashboardAnalytics(range = dashboardRange) {
    if (!canOverview) return;

    setIsAnalyticsLoading(true);

    try {
      const filters = getDashboardDateRange(range);
      const result = await window.hesabyar.finance.getDashboardAnalytics(filters);
      setAnalytics(result);
    } catch (loadError) {
      setAnalytics(null);
      setError(loadError.message || 'دریافت اطلاعات نمودارها ناموفق بود.');
    } finally {
      setIsAnalyticsLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboardAnalytics(dashboardRange);
    // بارگذاری دوباره فقط با تغییر بازه زمانی یا کاربر
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboardRange, currentUser?.id]);

}

function ReportAccountTable({ title, rows, amountKey, currencyCode }) {
  return (
    <div className="finance-report-table">
      <h3>{title}</h3>
      <div className="finance-table-wrap">
        <table className="finance-table">
          <thead><tr><th>کد</th><th>حساب</th><th>مبلغ ({currencyCode})</th></tr></thead>
          <tbody>
            {rows.map((row) => <tr key={row.id}><td dir="ltr">{row.code}</td><td>{row.name}</td><td dir="ltr">{formatMoney(row[amountKey], currencyCode)}</td></tr>)}
            {!rows.length && <tr><td colSpan="3">موردی برای نمایش وجود ندارد.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function JournalTable({ entries, baseCurrencyCode = 'AFN', isLedger = false, canReverse = false, onReverse }) {
  if (!entries?.length) return <EmptyState title="هنوز سندی ثبت نشده است." description="با ثبت نهایی خرید یا فروش و ثبت تراکنش‌های مالی، اسناد این قسمت ساخته می‌شوند." />;

  return (
    <div className="finance-table-wrap">
      <table className="finance-table">
        <thead>
          <tr>
            <th>شماره سند</th>
            <th>تاریخ</th>
            <th>شرح</th>
            {isLedger && <th>طرف</th>}
            {isLedger && <th>نوع</th>}
            <th>مبلغ ({baseCurrencyCode})</th>
            {!isLedger && <th>ثبت‌کننده</th>}
            {!isLedger && canReverse && <th>عملیات</th>}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, index) => (
            <tr key={`${entry.journalEntryId || entry.id}-${index}`}>
              <td dir="ltr">{entry.entryNumber}</td>
              <td>{formatDate(entry.entryDate)}</td>
              <td>{entry.memo || entry.description || '—'}</td>
              {isLedger && <td>{entry.partyName || entry.moneyLocationName || '—'}</td>}
              {isLedger && <td>{entry.side === 'debit' ? 'بدهکار' : 'بستانکار'}</td>}
              <td dir="ltr">{formatMoney(entry.totalBase ?? entry.baseAmount, baseCurrencyCode)}</td>
              {!isLedger && <td>{entry.createdBy || '—'}</td>}
              {!isLedger && canReverse && (
                <td>
                  {entry.isReversal ? 'سند معکوس' : entry.isReversed ? 'برگشت داده‌شده' : entry.sourceType !== 'financial_voucher' ? 'اصلاح از سند اصلی' : (
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => onReverse?.(entry)}
                    >
                      برگشت سند
                    </Button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default FinanceDashboard;
