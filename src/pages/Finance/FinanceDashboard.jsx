import { useEffect, useMemo, useRef, useState } from 'react';

import Alert from '../../components/ui/Alert';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import FormField from '../../components/ui/FormField';
import ModalShell from '../../components/ui/ModalShell';
import PersianDatePicker from '../../components/ui/PersianDatePicker';
import PartyCreateModal from '../Parties/PartyCreateModal';
import { hasPermission } from '../../routes/pageRegistry';

import {
  formatPersianDate,
  getTodayGregorianDate,
  toGregorianDate,
  toPersianDate,
} from '../../utils/dateUtils';

import FinanceDashboardCharts from './FinanceDashboardCharts';
import './finance-unified.css';

const PERIODS = [
  { value: 'week', label: 'هفته' },
  { value: 'month', label: 'ماه' },
  { value: 'threeMonths', label: '۳ ماه' },
  { value: 'sixMonths', label: '۶ ماه' },
  { value: 'year', label: 'سال' },
];

const RECEIVE_TYPES = [
  { value: 'customer_receipt', label: 'وصول طلب مشتری' },
  { value: 'customer_advance', label: 'دریافت پیش‌پرداخت مشتری' },
  { value: 'loan_received', label: 'دریافت قرض یا وام' },
  { value: 'loan_repayment_received', label: 'دریافت بازپرداخت قرض داده‌شده' },
  { value: 'owner_contribution', label: 'آورده مالک' },
];

const PAYMENT_TYPES = [
  { value: 'supplier_payment', label: 'پرداخت بدهی تأمین‌کننده' },
  { value: 'supplier_advance', label: 'پرداخت پیش‌پرداخت به تأمین‌کننده' },
  { value: 'loan_given', label: 'قرض دادن به دیگران' },
  { value: 'loan_repayment_made', label: 'بازپرداخت قرض دریافتی' },
  { value: 'owner_withdrawal', label: 'برداشت مالک' },
];

const TYPE_LABELS = {
  income: 'ثبت درآمد',
  expense: 'ثبت هزینه',
  customer_receipt: 'وصول طلب مشتری',
  customer_advance: 'دریافت پیش‌پرداخت مشتری',
  supplier_payment: 'پرداخت بدهی تأمین‌کننده',
  supplier_advance: 'پرداخت پیش‌پرداخت به تأمین‌کننده',
  loan_received: 'دریافت قرض یا وام',
  loan_given: 'قرض دادن به دیگران',
  loan_repayment_received: 'دریافت بازپرداخت قرض',
  loan_repayment_made: 'بازپرداخت قرض دریافتی',
  owner_contribution: 'آورده مالک',
  owner_withdrawal: 'برداشت مالک',
  transfer: 'انتقال میان صندوق‌ها و حساب‌های بانکی',
};

const PARTY_ROLES = {
  customer_receipt: 'customer',
  customer_advance: 'customer',
  supplier_payment: 'supplier',
  supplier_advance: 'supplier',
  loan_received: 'loan_lender',
  loan_repayment_made: 'loan_lender',
  loan_given: 'loan_borrower',
  loan_repayment_received: 'loan_borrower',
};

function formatMoney(value, currencyCode = 'AFN') {
  const amount = Number(value || 0);
  return new Intl.NumberFormat('fa-AF', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(amount) + ' ' + currencyCode;
}

function formatDate(value) {
  return formatPersianDate(value, 'DD MMMM YYYY');
}

function getWeekStart(today) {
  const [year, month, day] = today.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const daysSinceSaturday = (date.getUTCDay() + 1) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceSaturday);
  return date.toISOString().slice(0, 10);
}

function getPresetRange(period, today = getTodayGregorianDate()) {
  if (period === 'week') {
    return {
      fromDate: getWeekStart(today),
      toDate: today,
      groupBy: 'day',
    };
  }

  const persianToday = toPersianDate(today);
  const start = persianToday;
  start.set('day', 1);

  if (period === 'threeMonths') {
    start.subtract(2, 'month');
  } else if (period === 'sixMonths') {
    start.subtract(5, 'month');
  } else if (period === 'year') {
    start.set('month', 1);
  }

  return {
    fromDate: toGregorianDate(start),
    toDate: today,
    groupBy: period === 'month' ? 'day' : period === 'threeMonths' ? 'week' : 'month',
  };
}

function getOperationTypeOptions(action) {
  if (action === 'receive') return RECEIVE_TYPES;
  if (action === 'pay') return PAYMENT_TYPES;
  return [{ value: action, label: TYPE_LABELS[action] || action }];
}

function getEmptyVoucher(type, defaultLocationId = '') {
  return {
    transactionType: type,
    entryDate: getTodayGregorianDate(),
    moneyLocationId: defaultLocationId,
    destinationMoneyLocationId: '',
    categoryAccountId: '',
    partyId: '',
    amount: '',
    memo: '',
    dueDate: '',
    loanId: '',
    loanDueDate: '',
    loanAccountCode: '',
    confirmExcessAdvance: false,
  };
}

function getLoanOptionKey(loan) {
  return loan.loanId || [
    'legacy',
    loan.accountCode,
    loan.partyId,
    loan.currencyCode,
    loan.loanDueDate || 'none',
  ].join('::');
}

// اگر گزارش ریزقرض‌ها برای داده‌های قدیمی خالی باشد، مانده دفتر تفصیلی
// حساب‌های قرض به‌عنوان ردیف تجمیعی استفاده می‌شود تا قرض باز پنهان نماند.
function getDashboardLoanRows(data) {
  const currentRows = Array.isArray(data?.outstandingLoans)
    ? data.outstandingLoans
    : [];
  const representedBalances = new Set(currentRows.map((loan) => [
    loan.accountCode,
    loan.partyId || '',
    loan.currencyCode,
  ].join('|')));

  const legacyRows = (data?.partyBalances || [])
    .filter((row) => ['1109', '1203', '2106', '2201'].includes(row.accountCode))
    .filter((row) => !representedBalances.has([
      row.accountCode,
      row.partyId || '',
      row.currencyCode,
    ].join('|')))
    .map((row) => ({
      ...row,
      loanId: null,
      loanDueDate: null,
      direction: ['2106', '2201'].includes(row.accountCode) ? 'borrowed' : 'lent',
    }));

  return [...currentRows, ...legacyRows];
}

function getPartyBalance(data, partyId, accountCode, currencyCode) {
  return (data?.partyBalances || []).find((row) =>
    row.partyId === partyId &&
    row.accountCode === accountCode &&
    row.currencyCode === currencyCode
  )?.balance || 0;
}

function FinanceDashboard({
  currentUser,
  initialView = '',
  onPageNavigate = () => {},
}) {
  const hasFinancePermission = (permission) =>
    hasPermission(currentUser, permission);

  const canCreateTransactions = hasFinancePermission('finance.transactions.create');
  const canAccounts = hasFinancePermission('finance.accounts.view') ||
    hasFinancePermission('finance.accounts.manage');
  const canManageAccounts = hasFinancePermission('finance.accounts.manage');
  const canJournal = hasFinancePermission('finance.journal.view');
  const canReverseJournal = hasFinancePermission('finance.journal.reverse');
  const canReports = hasFinancePermission('finance.reports.view');
  const canMoney = hasFinancePermission('finance.money.view') ||
    hasFinancePermission('finance.money.manage');
  const canManageMoney = hasFinancePermission('finance.money.manage');

  const [period, setPeriod] = useState('month');
  const [isCustomRange, setIsCustomRange] = useState(false);
  const initialRange = useMemo(() => getPresetRange('month'), []);
  const [customFromDate, setCustomFromDate] = useState(initialRange.fromDate);
  const [customToDate, setCustomToDate] = useState(initialRange.toDate);
  const filters = useMemo(() => (
    isCustomRange && customFromDate <= customToDate
      ? { fromDate: customFromDate, toDate: customToDate, groupBy: 'day' }
      : getPresetRange(period)
  ), [period, isCustomRange, customFromDate, customToDate]);
  const {
    fromDate: dashboardFromDate,
    toDate: dashboardToDate,
    groupBy: dashboardGroupBy,
  } = filters;
  const [dashboard, setDashboard] = useState(null);
  const [options, setOptions] = useState({ parties: [], allParties: [], currencies: [], baseCurrencyCode: 'AFN' });
  const [accounts, setAccounts] = useState([]);
  const [journalEntries, setJournalEntries] = useState([]);
  const [isToolLoading, setIsToolLoading] = useState(false);
  const [isToolSaving, setIsToolSaving] = useState(false);
  const [accountForm, setAccountForm] = useState({ accountType: 'expense', name: '' });
  const [renameAccount, setRenameAccount] = useState(null);
  const [renameName, setRenameName] = useState('');
  const [moneyForm, setMoneyForm] = useState({
    name: '',
    locationType: 'cash',
    currencyCode: 'AFN',
    bankName: '',
    accountReference: '',
    notes: '',
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [quickAction, setQuickAction] = useState('');
  const [isOperationsOpen, setIsOperationsOpen] = useState(false);
  const operationsToggleRef = useRef(null);
  const operationsPanelRef = useRef(null);
  const [voucher, setVoucher] = useState(getEmptyVoucher('income'));
  const [isSaving, setIsSaving] = useState(false);
  const [requiresExcessConfirmation, setRequiresExcessConfirmation] = useState(false);
  const [isPartyModalOpen, setIsPartyModalOpen] = useState(false);
  const [partyDefaultRoles, setPartyDefaultRoles] = useState([]);
  const [detailView, setDetailView] = useState(initialView || '');
  const [ledger, setLedger] = useState(null);
  const [isLedgerLoading, setIsLedgerLoading] = useState(false);

  useEffect(() => {
    if (!isOperationsOpen) return undefined;

    operationsPanelRef.current?.querySelector('button:not([disabled])')?.focus();

    const handleOperationsKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setIsOperationsOpen(false);
      operationsToggleRef.current?.focus();
    };

    window.addEventListener('keydown', handleOperationsKeyDown);
    return () => window.removeEventListener('keydown', handleOperationsKeyDown);
  }, [isOperationsOpen]);

  const activeLocations = useMemo(
    () => (dashboard?.position?.cashLocations || []).filter((item) => item.isActive),
    [dashboard]
  );

  const incomeAccounts = useMemo(
    () => accounts.filter((item) => item.isActive && item.isPostable && item.accountType === 'revenue' && item.code.startsWith('42')),
    [accounts]
  );

  const expenseAccounts = useMemo(
    () => accounts.filter((item) => item.isActive && item.isPostable && item.accountType === 'expense' && item.code.startsWith('52')),
    [accounts]
  );

  const selectedLocation = activeLocations.find((item) => item.id === voucher.moneyLocationId);
  const destinationLocations = activeLocations.filter((item) =>
    item.id !== selectedLocation?.id &&
    item.currencyCode === selectedLocation?.currencyCode
  );
  const selectedDestinationLocation = destinationLocations.find(
    (item) => item.id === voucher.destinationMoneyLocationId
  );
  const invalidCustomRange = isCustomRange && customFromDate > customToDate;
  const typeOptions = getOperationTypeOptions(quickAction);
  const typeNeedsCategory = ['income', 'expense'].includes(voucher.transactionType);
  const isLoanOrigination = ['loan_received', 'loan_given'].includes(voucher.transactionType);
  const isLoanRepayment = ['loan_repayment_received', 'loan_repayment_made'].includes(voucher.transactionType);
  const loanRepaymentDirection = voucher.transactionType === 'loan_repayment_made' ? 'borrowed' : 'lent';
  const requiredPartyRole = PARTY_ROLES[voucher.transactionType] || '';
  const typeNeedsParty = Boolean(requiredPartyRole) || [
    'loan_received',
    'loan_given',
    'loan_repayment_received',
    'loan_repayment_made',
  ].includes(voucher.transactionType);
  const partyFieldLabel = ({
    customer: 'مشتری',
    supplier: 'تأمین‌کننده',
    loan_lender: 'قرض‌دهنده',
    loan_borrower: 'قرض‌گیرنده',
  })[requiredPartyRole] || 'طرف‌حساب';
  const partyIsOptional = typeNeedsCategory;
  const partyChoices = useMemo(() => {
    const source = options.allParties?.length ? options.allParties : options.parties;
    if (requiredPartyRole) {
      return source.filter((party) =>
        party.roles?.includes(requiredPartyRole) || party.roleCode === requiredPartyRole
      );
    }
    return source;
  }, [options, requiredPartyRole]);

  const loanRepaymentChoices = useMemo(() => {
    if (!isLoanRepayment || !voucher.partyId || !selectedLocation) return [];
    return getDashboardLoanRows(dashboard).filter((loan) =>
      loan.direction === loanRepaymentDirection &&
      loan.partyId === voucher.partyId &&
      loan.currencyCode === selectedLocation.currencyCode
    );
  }, [dashboard, isLoanRepayment, loanRepaymentDirection, voucher.partyId, selectedLocation]);

  const selectedLoanChoice = loanRepaymentChoices.find((loan) =>
    (loan.loanId || null) === (voucher.loanId || null) &&
    loan.accountCode === voucher.loanAccountCode &&
    (loan.loanDueDate || null) === (voucher.loanDueDate || null)
  );

  const categoryChoices = voucher.transactionType === 'income' ? incomeAccounts : expenseAccounts;

  const outstandingBeforePayment = useMemo(() => {
    if (!selectedLocation || !voucher.partyId) return 0;
    if (voucher.transactionType === 'customer_receipt') {
      return getPartyBalance(dashboard, voucher.partyId, '1104', selectedLocation.currencyCode);
    }
    if (voucher.transactionType === 'supplier_payment') {
      return getPartyBalance(dashboard, voucher.partyId, '2101', selectedLocation.currencyCode);
    }
    return 0;
  }, [dashboard, selectedLocation, voucher.partyId, voucher.transactionType]);

  const excessAmount = ['customer_receipt', 'supplier_payment'].includes(voucher.transactionType)
    ? Math.max(0, Number(voucher.amount || 0) - outstandingBeforePayment)
    : 0;

  async function loadAuxiliaryData() {
    const api = window.hesabyar?.finance;
    if (!api?.getOptions) return;
    const [nextOptions, nextAccounts] = await Promise.all([
      api.getOptions(),
      (canAccounts || canCreateTransactions) && api.listAccounts
        ? api.listAccounts().catch(() => [])
        : Promise.resolve([]),
    ]);
    const resolvedOptions = nextOptions || { parties: [], allParties: [], currencies: [], baseCurrencyCode: 'AFN' };
    setOptions(resolvedOptions);
    setAccounts(Array.isArray(nextAccounts) ? nextAccounts : []);
    setMoneyForm((previous) => ({
      ...previous,
      currencyCode: (resolvedOptions.currencies || []).some((currency) => currency.code === previous.currencyCode)
        ? previous.currencyCode
        : (resolvedOptions.baseCurrencyCode || 'AFN'),
    }));
  }

  useEffect(() => {
    let isCurrent = true;

    async function loadDashboard() {
      setIsRefreshing(true);
      setError('');
      try {
        const api = window.hesabyar?.finance;
        if (typeof api?.getDashboardData !== 'function') {
          throw new Error('سرویس داشبورد مالی در دسترس نیست. برنامه را به‌روزرسانی کن.');
        }

        const result = await api.getDashboardData({
          fromDate: dashboardFromDate,
          toDate: dashboardToDate,
          groupBy: dashboardGroupBy,
        });

        if (!isCurrent) return;
        setDashboard(result);
      } catch (loadError) {
        if (isCurrent) setError(loadError?.message || 'بارگذاری داشبورد مالی ناموفق بود.');
      } finally {
        if (isCurrent) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    }

    void loadDashboard();
    return () => { isCurrent = false; };
  }, [dashboardFromDate, dashboardToDate, dashboardGroupBy, currentUser?.id]);

  useEffect(() => {
    let isCurrent = true;

    async function loadAuxiliaryLists() {
      try {
        const api = window.hesabyar?.finance;
        if (!api?.getOptions) return;
        const [nextOptions, nextAccounts] = await Promise.all([
          api.getOptions(),
          (canAccounts || canCreateTransactions) && api.listAccounts
            ? api.listAccounts().catch(() => [])
            : Promise.resolve([]),
        ]);

        if (!isCurrent) return;
        const resolvedOptions = nextOptions || {
          parties: [], allParties: [], currencies: [], baseCurrencyCode: 'AFN',
        };
        setOptions(resolvedOptions);
        setAccounts(Array.isArray(nextAccounts) ? nextAccounts : []);
        setMoneyForm((previous) => ({
          ...previous,
          currencyCode: (resolvedOptions.currencies || []).some(
            (currency) => currency.code === previous.currencyCode
          )
            ? previous.currencyCode
            : (resolvedOptions.baseCurrencyCode || 'AFN'),
        }));
      } catch (loadError) {
        if (isCurrent) setError(loadError?.message || 'دریافت اطلاعات تکمیلی امور مالی ناموفق بود.');
      }
    }

    void loadAuxiliaryLists();
    return () => { isCurrent = false; };
  }, [currentUser?.id, canCreateTransactions, canAccounts]);

  // Backspace در جزئیات داخلی امور مالی ابتدا به فهرست قبلی همین صفحه برمی‌گردد.
  // در صفحه‌های مستقل بدهکاران/بستانکاران، بازگشت به عهده تاریخچه اصلی برنامه است.
  useEffect(() => {
    function handleFinanceBackspace(event) {
      if (
        event.key !== 'Backspace' ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.defaultPrevented ||
        event.isComposing
      ) return;

      const target = event.target;
      const isEditing = target instanceof HTMLElement && (
        target.isContentEditable ||
        target.matches('input, textarea, select, [role="textbox"], [role="combobox"]') ||
        Boolean(target.closest('[contenteditable="true"]'))
      );
      const isInsideDialog = target instanceof HTMLElement &&
        Boolean(target.closest('[role="dialog"][aria-modal="true"]'));
      if (isEditing || isInsideDialog) return;

      if (ledger) {
        event.preventDefault();
        setLedger(null);
        return;
      }

      if (detailView && !initialView) {
        event.preventDefault();
        setDetailView('');
      }
    }

    document.addEventListener('keydown', handleFinanceBackspace, true);
    return () => document.removeEventListener('keydown', handleFinanceBackspace, true);
  }, [detailView, ledger, initialView]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function openOperation(action) {
    const initialType = action === 'receive'
      ? 'customer_receipt'
      : action === 'pay'
        ? 'supplier_payment'
        : action;
    setVoucher(getEmptyVoucher(initialType, activeLocations[0]?.id || ''));
    setQuickAction(action);
    setError('');
  }

  function openPartyBalanceOperation(row, transactionType) {
    if (!canCreateTransactions || !row.partyId) return;

    const action = transactionType === 'customer_receipt' ? 'receive' : 'pay';
    const matchingLocation = activeLocations.find(
      (location) => location.currencyCode === row.currencyCode
    );

    setVoucher({
      ...getEmptyVoucher(transactionType, matchingLocation?.id || ''),
      partyId: row.partyId,
      amount: String(row.balance),
      memo: transactionType === 'customer_receipt'
        ? 'وصول طلب از مشتری'
        : 'پرداخت بدهی به تأمین‌کننده',
    });
    setQuickAction(action);
    setError('');
  }

  function openLoanSettlement(loan) {
    const isBorrowed = loan.direction === 'borrowed';
    const transactionType = isBorrowed ? 'loan_repayment_made' : 'loan_repayment_received';
    const action = isBorrowed ? 'pay' : 'receive';
    const matchingLocation = activeLocations.find(
      (location) => location.currencyCode === loan.currencyCode
    );

    setVoucher({
      ...getEmptyVoucher(transactionType, matchingLocation?.id || ''),
      partyId: loan.partyId,
      amount: String(loan.balance),
      loanId: loan.loanId || '',
      loanDueDate: loan.loanDueDate || '',
      loanAccountCode: loan.accountCode,
      memo: isBorrowed ? 'بازپرداخت قرض دریافتی' : 'دریافت بازپرداخت قرض داده‌شده',
    });
    setQuickAction(action);
    setError('');
  }

  function changeTransactionType(nextType) {
    setVoucher((previous) => ({
      ...previous,
      transactionType: nextType,
      partyId: '',
      categoryAccountId: '',
      destinationMoneyLocationId: '',
      dueDate: '',
      loanId: '',
      loanDueDate: '',
      loanAccountCode: '',
      confirmExcessAdvance: false,
    }));
    setRequiresExcessConfirmation(false);
  }

  async function handleRenameAccount(event) {
    event.preventDefault();
    if (!renameAccount || isToolSaving || !canManageAccounts) return;
    setIsToolSaving(true);
    setError('');
    try {
      await window.hesabyar.finance.updateAccount(renameAccount.id, { name: renameName });
      setToast('نام سرفصل «' + renameAccount.name + '» تغییر کرد.');
      setRenameAccount(null);
      setRenameName('');
      await loadAuxiliaryData();
    } catch (saveError) {
      setError(saveError?.message || 'ویرایش نام سرفصل ناموفق بود.');
    } finally {
      setIsToolSaving(false);
    }
  }

  async function refreshDashboard() {
    const result = await window.hesabyar.finance.getDashboardData(filters);
    setDashboard(result);
    await loadAuxiliaryData();
  }

  async function saveVoucher(event) {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError('');

    try {
      const result = await window.hesabyar.finance.createVoucher({ ...voucher });
      setToast('عملیات با شماره سند ' + result.entryNumber + ' ثبت شد.');
      setQuickAction('');
      await refreshDashboard();
    } catch (saveError) {
      const message = saveError?.message || 'ثبت عملیات مالی انجام نشد.';
      if (message.includes('تأیید کن')) {
        setRequiresExcessConfirmation(true);
      }
      setError(message);
    } finally {
      setIsSaving(false);
    }
  }

  function openCreateParty() {
    setPartyDefaultRoles(requiredPartyRole ? [requiredPartyRole] : []);
    setIsPartyModalOpen(true);
  }

  async function handlePartyCreated(result) {
    setIsPartyModalOpen(false);
    try {
      await loadAuxiliaryData();
    } catch (loadError) {
      setError(loadError?.message || 'دریافت دوباره فهرست طرف‌حساب‌ها ناموفق بود.');
    }
    setVoucher((previous) => ({ ...previous, partyId: result.id }));
  }

  async function openPartyLedger(row) {
    setIsLedgerLoading(true);
    setLedger(null);
    try {
      const result = await window.hesabyar.finance.getPartyAccountLedger({
        partyId: row.partyId,
        accountCode: row.accountCode,
        toDate: filters.toDate,
      });
      setLedger({ kind: 'party', title: row.partyName, data: result });
    } catch (ledgerError) {
      setError(ledgerError?.message || 'دریافت گردش طرف‌حساب ناموفق بود.');
    } finally {
      setIsLedgerLoading(false);
    }
  }

  async function openMoneyLedger(location) {
    setIsLedgerLoading(true);
    setLedger(null);
    try {
      const result = await window.hesabyar.finance.getMoneyLocationLedger({
        moneyLocationId: location.id,
        toDate: filters.toDate,
      });
      setLedger({ kind: 'money', title: location.name, data: result });
    } catch (ledgerError) {
      setError(ledgerError?.message || 'دریافت گردش صندوق ناموفق بود.');
    } finally {
      setIsLedgerLoading(false);
    }
  }

  async function openJournal() {
    setDetailView('journal');
    setLedger(null);
    setIsToolLoading(true);
    try {
      const entries = await window.hesabyar.finance.listJournalEntries({ limit: 200 });
      setJournalEntries(Array.isArray(entries) ? entries : []);
    } catch (loadError) {
      setError(loadError?.message || 'دریافت اسناد حسابداری ناموفق بود.');
    } finally {
      setIsToolLoading(false);
    }
  }

  async function handleOpenAccountLedger(account) {
    if (!canJournal) return;
    setIsLedgerLoading(true);
    setLedger(null);
    try {
      const result = await window.hesabyar.finance.getAccountLedger(account.id);
      setLedger({
        kind: 'account',
        title: account.code + ' ـ ' + account.name,
        data: result,
      });
    } catch (loadError) {
      setError(loadError?.message || 'دریافت گردش حساب ناموفق بود.');
    } finally {
      setIsLedgerLoading(false);
    }
  }

  async function handleReverseJournal(entry) {
    if (!canReverseJournal || entry.isReversal || entry.isReversed) return;
    const confirmed = window.confirm(
      'سند ' + entry.entryNumber + ' برگشت داده شود؟ سند اصلی حذف نمی‌شود و یک سند معکوس ثبت خواهد شد.'
    );
    if (!confirmed) return;

    setIsToolSaving(true);
    try {
      const result = await window.hesabyar.finance.reverseJournalEntry(
        entry.id,
        'اصلاح یا لغو ثبت قبلی از داشبورد مالی'
      );
      setToast('سند ' + entry.entryNumber + ' با سند معکوس ' + result.entryNumber + ' برگشت داده شد.');
      await openJournal();
      await refreshDashboard();
    } catch (reverseError) {
      setError(reverseError?.message || 'برگشت سند حسابداری ناموفق بود.');
    } finally {
      setIsToolSaving(false);
    }
  }

  async function handleCreateAccount(event) {
    event.preventDefault();
    if (!canManageAccounts || isToolSaving) return;
    setIsToolSaving(true);
    setError('');
    try {
      const result = await window.hesabyar.finance.createAccount(accountForm);
      setAccountForm((previous) => ({ ...previous, name: '' }));
      setToast('سرفصل ' + result.code + ' با موفقیت ایجاد شد.');
      await loadAuxiliaryData();
    } catch (saveError) {
      setError(saveError?.message || 'ایجاد سرفصل مالی ناموفق بود.');
    } finally {
      setIsToolSaving(false);
    }
  }

  async function handleCreateMoneyLocation(event) {
    event.preventDefault();
    if (!canManageMoney || isToolSaving) return;
    setIsToolSaving(true);
    setError('');
    try {
      const result = await window.hesabyar.finance.createMoneyLocation(moneyForm);
      setMoneyForm((previous) => ({
        ...previous,
        name: '',
        bankName: '',
        accountReference: '',
        notes: '',
      }));
      setToast('محل نگهداری پول «' + result.name + '» ایجاد شد.');
      await refreshDashboard();
    } catch (saveError) {
      setError(saveError?.message || 'ایجاد صندوق یا حساب بانکی ناموفق بود.');
    } finally {
      setIsToolSaving(false);
    }
  }

  const baseCurrency = dashboard?.baseCurrencyCode || options.baseCurrencyCode || 'AFN';
  const position = dashboard?.position;
  const performance = dashboard?.performance;

  const cards = [
    { key: 'cash', label: 'پول موجود', value: position?.cash, tone: 'blue', note: 'مانده تمام صندوق‌ها و بانک‌ها' },
    { key: 'receivables', label: 'طلب از مشتریان', value: position?.receivables, tone: 'green', note: 'مطالبات باز تا پایان بازه' },
    { key: 'payables', label: 'بدهی به تأمین‌کنندگان', value: position?.payables, tone: 'orange', note: 'بدهی باز تا پایان بازه' },
    { key: 'borrowedLoans', label: 'قرض‌های دریافتی', value: position?.borrowedLoans, tone: 'red', note: 'اصل قرض‌های پرداخت‌نشده' },
    { key: 'lentLoans', label: 'قرض‌های داده‌شده', value: position?.lentLoans, tone: 'purple', note: 'اصل قرض‌های وصول‌نشده' },
    { key: 'inventory', label: 'ارزش موجودی کالا', value: position?.inventoryValue, tone: 'blue', note: 'بهای تمام‌شده موجودی' },
    { key: 'revenue', label: 'درآمد بازه', value: performance?.revenue, tone: 'green', note: 'درآمد ثبت‌شده در دوره' },
    { key: 'expenses', label: 'هزینه بازه', value: performance?.expenses, tone: 'red', note: 'مجموع هزینه‌ها در دوره انتخاب‌شده' },
    { key: 'profit', label: 'سود خالص بازه', value: performance?.netProfit, tone: 'green', note: 'درآمد منهای تمام هزینه‌ها' },
  ];

  function renderPartyRows(codes, settlementType = '') {
    const rows = (dashboard?.partyBalances || []).filter((row) => codes.includes(row.accountCode));
    if (!rows.length) return <EmptyState title="برای این بخش مانده‌ای ثبت نشده است." />;
    return (
      <div className="finance-unified__table-wrap">
        <table className="finance-unified__table">
          <thead><tr>
            <th>طرف‌حساب</th><th>نوع حساب</th><th>ارز</th><th>مانده</th><th>ارزش مبنا</th><th>عملیات</th>
          </tr></thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.partyId + '-' + row.accountCode + '-' + row.currencyCode + '-' + index}>
                <td>{row.partyName}</td>
                <td>{row.accountName}</td>
                <td>{row.currencyCode}</td>
                <td>{formatMoney(row.balance, row.currencyCode)}</td>
                <td>{formatMoney(row.balanceBase, baseCurrency)}</td>
                <td>
                  <div className="finance-unified__row-actions">
                    <Button size="small" variant="secondary" onClick={() => openPartyLedger(row)}>گردش</Button>
                    {settlementType && canCreateTransactions && row.partyId && (
                      <Button size="small" onClick={() => openPartyBalanceOperation(row, settlementType)}>
                        {settlementType === 'customer_receipt' ? 'وصول طلب' : 'پرداخت بدهی'}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function renderLoanRows(direction) {
    const rows = getDashboardLoanRows(dashboard).filter(
      (loan) => loan.direction === direction
    );
    if (!rows.length) return <EmptyState title="قرض باز و قابل تسویه‌ای برای نمایش وجود ندارد." />;

    return (
      <div className="finance-unified__table-wrap">
        <table className="finance-unified__table">
          <thead><tr>
            <th>{direction === 'borrowed' ? 'قرض‌دهنده' : 'قرض‌گیرنده'}</th>
            <th>تاریخ سررسید</th><th>ارز</th><th>مانده قابل تسویه</th><th>ارزش مبنا</th><th>عملیات</th>
          </tr></thead>
          <tbody>
            {rows.map((loan) => (
              <tr key={getLoanOptionKey(loan)}>
                <td>{loan.partyName}</td>
                <td>{loan.loanDueDate ? formatDate(loan.loanDueDate) : 'سررسید ثبت نشده (قرض قدیمی)'}</td>
                <td>{loan.currencyCode}</td>
                <td>{formatMoney(loan.balance, loan.currencyCode)}</td>
                <td>{formatMoney(loan.balanceBase, baseCurrency)}</td>
                <td>{canCreateTransactions ? (
                  <Button size="small" variant="secondary" onClick={() => openLoanSettlement(loan)}>
                    {direction === 'borrowed' ? 'پرداخت / تسویه' : 'دریافت / تسویه'}
                  </Button>
                ) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function renderDetail() {
    if (ledger) {
      const rows = ledger.data.transactions || [];
      return (
        <section className="finance-unified__detail-panel">
          <div className="finance-unified__detail-heading">
            <div>
              <h2>گردش {ledger.kind === 'party' ? 'طرف‌حساب' : ledger.kind === 'money' ? 'صندوق' : 'حساب'}: {ledger.title}</h2>
              <p>تا {formatDate(filters.toDate)} · اسناد ثبت‌شده به ترتیب جدیدترین تاریخ</p>
            </div>
            <Button variant="secondary" onClick={() => setLedger(null)}>بازگشت</Button>
          </div>
          {rows.length ? (
            <div className="finance-unified__table-wrap">
              <table className="finance-unified__table">
                <thead><tr><th>تاریخ</th><th>شماره سند</th><th>شرح</th><th>حساب</th><th>طرف / محل</th><th>بدهکار</th><th>بستانکار</th><th>ارز</th></tr></thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={(row.journalEntryId || row.id || 'row') + '-' + index}>
                      <td>{formatDate(row.entryDate)}</td>
                      <td>{row.entryNumber}</td>
                      <td>{row.description || row.memo || '—'}</td>
                      <td>{row.accountName}</td>
                      <td>{row.partyName || row.moneyLocationName || '—'}</td>
                      <td>{row.side === 'debit' ? formatMoney(row.amount, row.currencyCode) : '—'}</td>
                      <td>{row.side === 'credit' ? formatMoney(row.amount, row.currencyCode) : '—'}</td>
                      <td>{row.currencyCode}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState title="گردشی برای نمایش وجود ندارد." />}
        </section>
      );
    }

    const title = {
      cash: 'صندوق‌ها و حساب‌های بانکی',
      receivables: 'مطالبات از مشتریان',
      payables: 'بدهی به تأمین‌کنندگان',
      customerAdvances: 'پیش‌دریافت از مشتریان',
      supplierAdvances: 'پیش‌پرداخت به تأمین‌کنندگان',
      accounts: 'سرفصل‌های مالی',
      journal: 'اسناد حسابداری',
      cashManagement: 'مدیریت صندوق‌ها و بانک‌ها',
      trialBalance: 'تراز آزمایشی',
      borrowedLoans: 'قرض‌های دریافتی',
      lentLoans: 'قرض‌های داده‌شده',
      debtors: 'بدهکاران و مطالبات',
      creditors: 'بستانکاران و بدهی‌ها',
      inventory: 'ارزش موجودی کالا',
      revenue: 'جزئیات درآمد دوره',
      expenses: 'جزئیات هزینه‌های دوره',
      profit: 'گزارش سود و زیان دوره',
      assets: 'جزئیات دارایی‌ها',
      liabilities: 'جزئیات بدهی‌ها',
    }[detailView] || 'جزئیات مالی';

    return (
      <section className="finance-unified__detail-panel">
        <div className="finance-unified__detail-heading">
          <div>
            <h2>{title}</h2>
            <p>بازه گزارش: {formatDate(filters.fromDate)} تا {formatDate(filters.toDate)}</p>
          </div>
          <Button
            variant="secondary"
            onClick={() => {
              setLedger(null);
              if (initialView) onPageNavigate('finance-overview');
              else setDetailView('');
            }}
          >
            {initialView ? 'بازگشت به مدیریت مالی' : 'بازگشت به نمای کلی'}
          </Button>
        </div>

        {detailView === 'cash' && (
          <div className="finance-unified__table-wrap">
            <table className="finance-unified__table">
              <thead><tr><th>محل نگهداری</th><th>نوع</th><th>ارز</th><th>مانده</th><th>ارزش مبنا</th><th>گردش</th></tr></thead>
              <tbody>
                {(position?.cashLocations || []).map((location) => (
                  <tr key={location.id}>
                    <td>{location.name}{!location.isActive ? ' (غیرفعال)' : ''}</td>
                    <td>{location.locationType === 'cash' ? 'صندوق' : 'بانک'}</td>
                    <td>{location.currencyCode}</td>
                    <td>{formatMoney(location.balance, location.currencyCode)}</td>
                    <td>{formatMoney(location.balanceBase, baseCurrency)}</td>
                    <td><Button size="small" variant="secondary" onClick={() => openMoneyLedger(location)}>مشاهده</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {detailView === 'receivables' && renderPartyRows(['1104'])}
        {detailView === 'payables' && renderPartyRows(['2101'])}
        {detailView === 'customerAdvances' && renderPartyRows(['2102'])}
        {detailView === 'supplierAdvances' && renderPartyRows(['1106'])}
        {detailView === 'borrowedLoans' && renderLoanRows('borrowed')}
        {detailView === 'lentLoans' && renderLoanRows('lent')}

        {detailView === 'debtors' && (
          <section className="finance-unified__balance-management">
            <div className="finance-unified__balance-navigation">
              <p>اشخاصی که باید پول، قرض یا پیش‌پرداخت را به کسب‌وکار برگردانند.</p>
              <Button variant="secondary" onClick={() => onPageNavigate('creditors')}>
                مشاهده بستانکاران و بدهی‌ها
              </Button>
              {canCreateTransactions && (
                <Button onClick={() => openOperation('receive')}>ثبت دریافت از بدهکار</Button>
              )}
            </div>
            <h3>مطالبات از مشتریان</h3>
            {renderPartyRows(['1104'], 'customer_receipt')}
            <h3>قرض‌های داده‌شده و وصول‌نشده</h3>
            {renderLoanRows('lent')}
            <h3>پیش‌پرداخت به تأمین‌کنندگان</h3>
            {renderPartyRows(['1106'])}
          </section>
        )}

        {detailView === 'creditors' && (
          <section className="finance-unified__balance-management">
            <div className="finance-unified__balance-navigation">
              <p>اشخاصی که کسب‌وکار باید بدهی یا قرض خود را به آن‌ها پرداخت کند.</p>
              <Button variant="secondary" onClick={() => onPageNavigate('debtors')}>
                مشاهده بدهکاران و مطالبات
              </Button>
              {canCreateTransactions && (
                <Button onClick={() => openOperation('pay')} variant="secondary">
                  ثبت پرداخت به بستانکار
                </Button>
              )}
            </div>
            <h3>بدهی به تأمین‌کنندگان</h3>
            {renderPartyRows(['2101'], 'supplier_payment')}
            <h3>قرض‌های دریافت‌شده و پرداخت‌نشده</h3>
            {renderLoanRows('borrowed')}
            <h3>پیش‌دریافت از مشتریان</h3>
            {renderPartyRows(['2102'])}
          </section>
        )}

        {detailView === 'accounts' && (
          <>
            {canManageAccounts && (
              <form className="finance-unified__tool-form" onSubmit={handleCreateAccount}>
                <h3>افزودن سرفصل درآمد یا هزینه</h3>
                <div className="finance-unified__tool-form-grid">
                  <FormField label="نوع سرفصل" required>
                    <select
                      value={accountForm.accountType}
                      onChange={(event) => setAccountForm((previous) => ({ ...previous, accountType: event.target.value }))}
                    >
                      <option value="expense">هزینه</option>
                      <option value="income">درآمد</option>
                    </select>
                  </FormField>
                  <FormField label="نام سرفصل" required>
                    <input
                      required
                      maxLength={100}
                      value={accountForm.name}
                      onChange={(event) => setAccountForm((previous) => ({ ...previous, name: event.target.value }))}
                      placeholder="مثلاً هزینه اینترنت"
                    />
                  </FormField>
                  <Button type="submit" loading={isToolSaving}>افزودن سرفصل</Button>
                </div>
              </form>
            )}
            {renameAccount && (
              <form className="finance-unified__tool-form" onSubmit={handleRenameAccount}>
                <h3>ویرایش نام سرفصل: {renameAccount.code}</h3>
                <div className="finance-unified__tool-form-grid">
                  <FormField label="نام جدید" required>
                    <input
                      required
                      maxLength={100}
                      value={renameName}
                      onChange={(event) => setRenameName(event.target.value)}
                    />
                  </FormField>
                  <Button type="submit" loading={isToolSaving}>ذخیره نام</Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isToolSaving}
                    onClick={() => { setRenameAccount(null); setRenameName(''); }}
                  >
                    انصراف
                  </Button>
                </div>
              </form>
            )}
            {accounts.length ? (
              <div className="finance-unified__table-wrap">
                <table className="finance-unified__table">
                  <thead><tr><th>کد</th><th>نام حساب</th><th>نوع</th><th>مانده ({baseCurrency})</th><th>گردش</th>{canManageAccounts && <th>ویرایش</th>}</tr></thead>
                  <tbody>
                    {accounts.map((account) => (
                      <tr key={account.id}>
                        <td dir="ltr">{account.code}</td>
                        <td>{account.name}</td>
                        <td>{({
                          asset: 'دارایی',
                          liability: 'بدهی',
                          equity: 'حقوق مالکانه',
                          revenue: 'درآمد',
                          expense: 'هزینه',
                        })[account.accountType] || account.accountType}</td>
                        <td>{formatMoney(account.balanceBase, baseCurrency)}</td>
                        <td>
                          {canJournal ? (
                            <Button size="small" variant="secondary" onClick={() => handleOpenAccountLedger(account)}>گردش حساب</Button>
                          ) : '—'}
                        </td>
                        {canManageAccounts && (
                          <td>
                            {!account.isSystem && ['revenue', 'expense'].includes(account.accountType)
                              ? (
                                <Button
                                  size="small"
                                  variant="secondary"
                                  onClick={() => { setRenameAccount(account); setRenameName(account.name); }}
                                >
                                  تغییر نام
                                </Button>
                              )
                              : '—'}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState title="سرفصل مالی برای نمایش دریافت نشد." />}
          </>
        )}

        {detailView === 'journal' && (
          <>
            <div className="finance-unified__detail-heading">
              <p>اسناد ثبت‌شده خودکار و دستی؛ سند اصلی حذف نمی‌شود و اصلاح با سند معکوس انجام می‌شود.</p>
              <Button size="small" variant="secondary" loading={isToolLoading} onClick={() => void openJournal()}>دریافت دوباره</Button>
            </div>
            {isToolLoading ? (
              <div className="finance-unified__loading">در حال دریافت اسناد...</div>
            ) : journalEntries.length ? (
              <div className="finance-unified__table-wrap">
                <table className="finance-unified__table">
                  <thead><tr><th>شماره سند</th><th>تاریخ</th><th>شرح</th><th>نوع رویداد</th><th>مبلغ ({baseCurrency})</th><th>وضعیت / عملیات</th></tr></thead>
                  <tbody>
                    {journalEntries.map((entry) => (
                      <tr key={entry.id}>
                        <td>{entry.entryNumber}</td>
                        <td>{formatDate(entry.entryDate)}</td>
                        <td>{entry.memo}</td>
                        <td>{entry.eventType}</td>
                        <td>{formatMoney(entry.totalBase, baseCurrency)}</td>
                        <td>
                          {entry.isReversal ? 'سند معکوس' : entry.isReversed ? 'برگشت داده‌شده' : canReverseJournal ? (
                            <Button
                              size="small"
                              variant="secondary"
                              loading={isToolSaving}
                              disabled={isToolSaving}
                              onClick={() => void handleReverseJournal(entry)}
                            >
                              برگشت سند
                            </Button>
                          ) : 'ثبت‌شده'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState title="سند حسابداری برای نمایش وجود ندارد." />}
          </>
        )}

        {detailView === 'cashManagement' && (
          <>
            {canManageMoney && (
              <form className="finance-unified__tool-form" onSubmit={handleCreateMoneyLocation}>
                <h3>افزودن صندوق یا حساب بانکی</h3>
                <div className="finance-unified__tool-form-grid">
                  <FormField label="نام محل نگهداری پول" required>
                    <input
                      required
                      maxLength={100}
                      value={moneyForm.name}
                      onChange={(event) => setMoneyForm((previous) => ({ ...previous, name: event.target.value }))}
                    />
                  </FormField>
                  <FormField label="نوع" required>
                    <select
                      value={moneyForm.locationType}
                      onChange={(event) => setMoneyForm((previous) => ({ ...previous, locationType: event.target.value }))}
                    >
                      <option value="cash">صندوق</option>
                      <option value="bank">حساب بانکی</option>
                    </select>
                  </FormField>
                  <FormField label="ارز" required>
                    <select
                      value={moneyForm.currencyCode}
                      onChange={(event) => setMoneyForm((previous) => ({ ...previous, currencyCode: event.target.value }))}
                    >
                      {(options.currencies || []).map((currency) => (
                        <option key={currency.code} value={currency.code}>{currency.code} ـ {currency.name}</option>
                      ))}
                    </select>
                  </FormField>
                  {moneyForm.locationType === 'bank' && (
                    <FormField label="نام بانک" required>
                      <input
                        required
                        maxLength={100}
                        value={moneyForm.bankName}
                        onChange={(event) => setMoneyForm((previous) => ({ ...previous, bankName: event.target.value }))}
                      />
                    </FormField>
                  )}
                  {moneyForm.locationType === 'bank' && (
                    <FormField label="شماره یا شناسه حساب">
                      <input
                        maxLength={100}
                        value={moneyForm.accountReference}
                        onChange={(event) => setMoneyForm((previous) => ({ ...previous, accountReference: event.target.value }))}
                      />
                    </FormField>
                  )}
                  <FormField label="یادداشت">
                    <input
                      maxLength={300}
                      value={moneyForm.notes}
                      onChange={(event) => setMoneyForm((previous) => ({ ...previous, notes: event.target.value }))}
                    />
                  </FormField>
                  <Button type="submit" loading={isToolSaving}>ایجاد محل پول</Button>
                </div>
              </form>
            )}
            <div className="finance-unified__table-wrap">
              <table className="finance-unified__table">
                <thead><tr><th>نام</th><th>نوع</th><th>ارز</th><th>مانده</th><th>ارزش مبنا</th><th>وضعیت</th><th>گردش</th></tr></thead>
                <tbody>
                  {(position?.cashLocations || []).map((location) => (
                    <tr key={location.id}>
                      <td>{location.name}</td>
                      <td>{location.locationType === 'cash' ? 'صندوق' : 'بانک'}</td>
                      <td>{location.currencyCode}</td>
                      <td>{formatMoney(location.balance, location.currencyCode)}</td>
                      <td>{formatMoney(location.balanceBase, baseCurrency)}</td>
                      <td>{location.isActive ? 'فعال' : 'غیرفعال'}</td>
                      <td><Button size="small" variant="secondary" onClick={() => openMoneyLedger(location)}>مشاهده</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {detailView === 'trialBalance' && (
          <>
            <div className="finance-unified__profit-summary">
              <span>جمع بدهکار: <strong>{formatMoney(dashboard?.trialBalance?.totalDebit, baseCurrency)}</strong></span>
              <span>جمع بستانکار: <strong>{formatMoney(dashboard?.trialBalance?.totalCredit, baseCurrency)}</strong></span>
              <span>اختلاف: <strong>{formatMoney(dashboard?.trialBalance?.difference, baseCurrency)}</strong></span>
            </div>
            <div className="finance-unified__table-wrap">
              <table className="finance-unified__table">
                <thead><tr><th>کد</th><th>حساب</th><th>بدهکار</th><th>بستانکار</th><th>مانده</th>{canJournal && <th>گردش</th>}</tr></thead>
                <tbody>
                  {(dashboard?.trialBalance?.accounts || []).map((account) => (
                    <tr key={account.id}>
                      <td dir="ltr">{account.code}</td>
                      <td>{account.name}</td>
                      <td>{formatMoney(account.debit, baseCurrency)}</td>
                      <td>{formatMoney(account.credit, baseCurrency)}</td>
                      <td>{formatMoney(account.balance, baseCurrency)}</td>
                      {canJournal && <td><Button size="small" variant="secondary" onClick={() => handleOpenAccountLedger(account)}>گردش حساب</Button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {detailView === 'inventory' && (
          <div className="finance-unified__table-wrap">
            <table className="finance-unified__table">
              <thead><tr><th>کالا</th><th>موجودی باقی‌مانده</th><th>ارز ارزش‌گذاری</th><th>ارزش موجودی</th></tr></thead>
              <tbody>
                {(dashboard?.inventoryValuation || []).map((item) => (
                  <tr key={item.productId + '-' + item.currencyCode}>
                    <td>{item.productName}</td>
                    <td>{new Intl.NumberFormat('fa-AF', { maximumFractionDigits: 3 }).format(item.remainingQuantity)}</td>
                    <td>{item.currencyCode}</td>
                    <td>{formatMoney(item.value, item.currencyCode)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!(dashboard?.inventoryValuation || []).length && <EmptyState title="موجودی قابل ارزش‌گذاری وجود ندارد." />}
            <FinanceTransactionHistory
              rows={(dashboard?.transactionHistory || []).filter((row) =>
                row.accountCodes?.some((code) => code === '1105' || code === '5101')
              )}
              currency={baseCurrency}
              amountField="inventoryMovementBase"
              amountLabel="تغییر ارزش موجودی"
              title="تاریخچه اسناد موجودی و بهای تمام‌شده"
            />
          </div>
        )}

        {detailView === 'revenue' && (
          <>
            <FinanceAccountRows rows={performance?.revenueAccounts || []} currency={baseCurrency} empty="در این بازه درآمدی ثبت نشده است."/>
            <FinanceTransactionHistory
              rows={(dashboard?.transactionHistory || []).filter((row) => row.accountCodes?.some((code) => code.startsWith('4')))}
              currency={baseCurrency}
              amountField="revenueAmountBase"
              amountLabel="اثر خالص بر درآمد"
              title="تاریخچه اسناد درآمدی"
            />
          </>
        )}

        {detailView === 'expenses' && (
          <>
            <div className="finance-unified__profit-summary">
              <span>هزینه‌های ثبت‌شده در بازه: <strong>{formatMoney(performance?.expenses, baseCurrency)}</strong></span>
            </div>
            <FinanceAccountRows
              rows={performance?.expenseAccounts || []}
              currency={baseCurrency}
              empty="در این بازه هزینه‌ای ثبت نشده است."
              onOpenAccount={canJournal ? handleOpenAccountLedger : null}
            />
            <FinanceTransactionHistory
              rows={(dashboard?.transactionHistory || []).filter((row) =>
                row.accountCodes?.some((code) => code.startsWith('5'))
              )}
              currency={baseCurrency}
              amountField="expenseAmountBase"
              amountLabel="اثر خالص بر هزینه"
              title="تاریخچه هزینه‌های دوره"
            />
          </>
        )}

        {detailView === 'profit' && (
          <>
            <div className="finance-unified__profit-summary">
              <span>درآمد: <strong>{formatMoney(performance?.revenue, baseCurrency)}</strong></span>
              <span>هزینه: <strong>{formatMoney(performance?.expenses, baseCurrency)}</strong></span>
              <span>سود خالص: <strong>{formatMoney(performance?.netProfit, baseCurrency)}</strong></span>
            </div>
            <h3>درآمدها</h3>
            <FinanceAccountRows rows={performance?.revenueAccounts || []} currency={baseCurrency} empty="درآمدی ثبت نشده است." onOpenAccount={canJournal ? handleOpenAccountLedger : null}/>
            <h3>هزینه‌ها و بهای تمام‌شده</h3>
            <FinanceAccountRows rows={performance?.expenseAccounts || []} currency={baseCurrency} empty="هزینه‌ای ثبت نشده است." onOpenAccount={canJournal ? handleOpenAccountLedger : null}/>
            <h3>تاریخچه تراکنش‌های دوره</h3>
            <FinanceTransactionHistory
              rows={(dashboard?.transactionHistory || []).filter((row) =>
                row.accountCodes?.some((code) => code.startsWith('4') || code.startsWith('5'))
              )}
              currency={baseCurrency}
              amountField="netProfitImpactBase"
              amountLabel="اثر خالص بر سود"
              title="تاریخچه سود و زیان"
            />
          </>
        )}

        {detailView === 'assets' && (
          <FinanceAccountRows rows={dashboard?.balanceSheet?.assetAccounts || []} currency={baseCurrency} empty="دارایی ثبت‌شده‌ای وجود ندارد." onOpenAccount={canJournal ? handleOpenAccountLedger : null}/>
        )}

        {detailView === 'liabilities' && (
          <FinanceAccountRows rows={dashboard?.balanceSheet?.liabilityAccounts || []} currency={baseCurrency} empty="بدهی ثبت‌شده‌ای وجود ندارد." onOpenAccount={canJournal ? handleOpenAccountLedger : null}/>
        )}
      </section>
    );
  }

  if (isLoading) {
    return <div className="finance-unified__loading">در حال دریافت اطلاعات مدیریت مالی...</div>;
  }

  if (!dashboard) {
    return (
      <div className="finance-unified">
        {error && <Alert variant="danger" inline>{error}</Alert>}
        <EmptyState title="اطلاعات مدیریت مالی در دسترس نیست." description="اتصال پایگاه داده و مجوز مشاهده داشبورد را بررسی کن و دوباره تلاش کن." />
      </div>
    );
  }

  return (
    <div className="finance-unified" dir="rtl">
      {error && <Alert variant="danger" inline closable onClose={() => setError('')}>{error}</Alert>}
      {toast && <Alert variant="success" inline>{toast}</Alert>}
      {isRefreshing && (
        <div className="finance-unified__refresh-indicator" role="status" aria-live="polite">
          در حال به‌روزرسانی گزارش بازه انتخاب‌شده...
        </div>
      )}

      {detailView ? renderDetail() : (
        <>
          <section className="finance-unified__welcome">
            <div>
              <span>نمای کلی وضعیت کسب‌وکار</span>
              <h2>مدیریت مالی</h2>
              <p>دارایی، بدهی، گردش پول و عملکرد مالی را در یک نگاه بررسی کن.</p>
            </div>
            <div className="finance-unified__today">
              <span>امروز به وقت افغانستان</span>
              <strong>{formatDate(getTodayGregorianDate())}</strong>
            </div>
          </section>

          <section className="finance-unified__period">
            <div>
              <h2>بازه گزارش</h2>
              <p>{formatDate(filters.fromDate)} تا {formatDate(filters.toDate)}</p>
            </div>
            <div className="finance-unified__period-buttons" role="group" aria-label="انتخاب بازه گزارش">
              {PERIODS.map((item) => (
                <button
                  type="button"
                  key={item.value}
                  className={!isCustomRange && period === item.value ? 'is-active' : ''}
                  aria-pressed={!isCustomRange && period === item.value}
                  onClick={() => { setIsCustomRange(false); setPeriod(item.value); setLedger(null); }}
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                className={isCustomRange ? 'is-active' : ''}
                aria-pressed={isCustomRange}
                onClick={() => { setIsCustomRange(true); setLedger(null); }}
              >
                بازه دلخواه
              </button>
            </div>
            {isCustomRange && (
              <div className="finance-unified__custom-range">
                <label>
                  <span>از تاریخ</span>
                  <PersianDatePicker
                    value={toPersianDate(customFromDate)}
                    maxDate={toPersianDate(getTodayGregorianDate())}
                    onChange={(value) => value && setCustomFromDate(toGregorianDate(value))}
                    format="DD MMMM YYYY"
                    editable={false}
                    inputClass="finance-unified__date-input"
                  />
                </label>
                <label>
                  <span>تا تاریخ</span>
                  <PersianDatePicker
                    value={toPersianDate(customToDate)}
                    maxDate={toPersianDate(getTodayGregorianDate())}
                    onChange={(value) => value && setCustomToDate(toGregorianDate(value))}
                    format="DD MMMM YYYY"
                    editable={false}
                    inputClass="finance-unified__date-input"
                  />
                </label>
                {invalidCustomRange && (
                  <span className="finance-unified__range-error">تاریخ شروع باید قبل از تاریخ پایان باشد.</span>
                )}
              </div>
            )}
          </section>

          <section className="finance-unified__kpis" aria-label="خلاصه وضعیت مالی">
            {cards.map((card) => (
              <button
                type="button"
                key={card.key}
                className={'finance-unified__kpi finance-unified__kpi--' + card.tone}
                onClick={() => {
                  const destinationPage = ({
                    receivables: 'debtors',
                    lentLoans: 'debtors',
                    payables: 'creditors',
                    borrowedLoans: 'creditors',
                  })[card.key];

                  if (destinationPage) onPageNavigate(destinationPage);
                  else setDetailView(card.key);
                }}
              >
                <span>{card.label}</span>
                <strong>{formatMoney(card.value, baseCurrency)}</strong>
                <small>{card.note}</small>
              </button>
            ))}
          </section>

          <FinanceDashboardCharts data={dashboard} />

          <section className="finance-unified__bottom-grid">
            <article className="finance-unified__panel">
              <div className="finance-unified__panel-heading">
                <div><h2>خلاصه تراز مالی</h2><p>وضعیت در تاریخ پایان بازه</p></div>
              </div>
              <button type="button" className="finance-unified__metric-row" onClick={() => setDetailView('assets')}>
                <span>مجموع دارایی‌ها</span><strong>{formatMoney(position?.assets, baseCurrency)}</strong>
              </button>
              <button type="button" className="finance-unified__metric-row" onClick={() => setDetailView('liabilities')}>
                <span>مجموع بدهی‌ها</span><strong>{formatMoney(position?.liabilities, baseCurrency)}</strong>
              </button>
              <div className="finance-unified__metric-row">
                <span>حقوق مالکانه</span><strong>{formatMoney(position?.equity, baseCurrency)}</strong>
              </div>
              <button type="button" className="finance-unified__metric-row" onClick={() => setDetailView('customerAdvances')}>
                <span>پیش‌پرداخت‌های مشتریان</span><strong>{formatMoney(position?.customerAdvances, baseCurrency)}</strong>
              </button>
              <button type="button" className="finance-unified__metric-row" onClick={() => setDetailView('supplierAdvances')}>
                <span>پیش‌پرداخت به تأمین‌کنندگان</span><strong>{formatMoney(position?.supplierAdvances, baseCurrency)}</strong>
              </button>
              <div className="finance-unified__equation">
                دارایی = بدهی + حقوق مالکانه
              </div>
            </article>

            <article className="finance-unified__panel">
              <div className="finance-unified__panel-heading">
                <div><h2>صندوق و بانک</h2><p>مانده هر محل نگهداری پول</p></div>
                <Button size="small" variant="secondary" onClick={() => setDetailView('cash')}>همه صندوق‌ها</Button>
              </div>
              {(position?.cashLocations || []).filter((location) => location.isActive).slice(0, 5).map((location) => (
                <button type="button" className="finance-unified__metric-row" key={location.id} onClick={() => { setDetailView('cash'); void openMoneyLedger(location); }}>
                  <span>{location.name}<small>{location.locationType === 'cash' ? 'صندوق' : 'بانک'} · {location.currencyCode}</small></span>
                  <strong>{formatMoney(location.balance, location.currencyCode)}</strong>
                </button>
              ))}
              {!activeLocations.length && <EmptyState title="صندوق فعالی ثبت نشده است."/>}
            </article>
          </section>

          <div className="finance-unified__operations-fab">
            <div
              ref={operationsPanelRef}
              id="finance-unified-operations-panel"
              className={'finance-unified__operations-panel' + (isOperationsOpen ? ' is-open' : '')}
              role="group"
              aria-hidden={!isOperationsOpen}
              aria-label="گزینه‌های عملیات مالی"
            >
              <div>
                <h2>عملیات مالی</h2>
                <p>هر عملیات در دفتر حسابداری با ماهیت صحیح خود ثبت می‌شود.</p>
              </div>
              {canCreateTransactions ? (
                <div className="finance-unified__operation-buttons" role="group" aria-label="انتخاب عملیات مالی">
                  <Button onClick={() => { setIsOperationsOpen(false); openOperation('receive'); }}>↓ پول گرفتم</Button>
                  <Button onClick={() => { setIsOperationsOpen(false); openOperation('pay'); }} variant="secondary">↑ پول دادم</Button>
                  <Button onClick={() => { setIsOperationsOpen(false); openOperation('income'); }} variant="secondary">+ ثبت درآمد</Button>
                  <Button onClick={() => { setIsOperationsOpen(false); openOperation('expense'); }} variant="secondary">− ثبت هزینه</Button>
                  <Button onClick={() => { setIsOperationsOpen(false); openOperation('transfer'); }} variant="secondary">↔ انتقال بین صندوق‌ها</Button>
                </div>
              ) : (
                <span className="finance-unified__muted">برای ثبت عملیات، مجوز ثبت تراکنش مالی لازم است.</span>
              )}
            </div>
            <button
              ref={operationsToggleRef}
              type="button"
              className="finance-unified__operations-toggle"
              aria-expanded={isOperationsOpen}
              aria-controls="finance-unified-operations-panel"
              aria-label={isOperationsOpen ? 'بستن عملیات مالی' : 'باز کردن عملیات مالی'}
              onClick={() => setIsOperationsOpen((open) => !open)}
            >
              <span aria-hidden="true">{isOperationsOpen ? '−' : '+'}</span>
            </button>
          </div>

          {(canAccounts || canJournal || canMoney || canReports) && (
            <section className="finance-unified__tools">
              <div>
                <h2>ابزارهای تکمیلی امور مالی</h2>
                <p>امکانات مدیریتی قبلی در همین صفحه و بدون زیرصفحه در منوی اصلی در دسترس‌اند.</p>
              </div>
              <div className="finance-unified__tool-buttons">
                {canAccounts && <Button variant="secondary" onClick={() => setDetailView('accounts')}>سرفصل‌های مالی</Button>}
                {canJournal && <Button variant="secondary" onClick={() => void openJournal()}>اسناد حسابداری</Button>}
                {canMoney && <Button variant="secondary" onClick={() => setDetailView('cashManagement')}>مدیریت صندوق‌ها</Button>}
                {canReports && <Button variant="secondary" onClick={() => setDetailView('trialBalance')}>تراز آزمایشی</Button>}
              </div>
            </section>
          )}
        </>
      )}

      {isLedgerLoading && <div className="finance-unified__ledger-loading">در حال دریافت تاریخچه...</div>}

      <ModalShell
        open={Boolean(quickAction)}
        onClose={() => !isSaving && setQuickAction('')}
        size="medium"
        ariaLabel="ثبت عملیات مالی"
        closeDisabled={isSaving}
      >
        <ModalShell.Header
          title={TYPE_LABELS[voucher.transactionType] || 'ثبت عملیات مالی'}
          description="نوع رویداد و طرف‌حساب را مشخص کن تا سند حسابداری درست ثبت شود."
          onClose={() => setQuickAction('')}
          closeDisabled={isSaving}
        />
        <form className="ui-modal__form" onSubmit={saveVoucher}>
          <ModalShell.Body scrollable className="finance-unified__form">
            {quickAction !== 'income' && quickAction !== 'expense' && (
              <FormField
                label={
                  quickAction === 'receive'
                    ? 'نوع دریافت'
                    : quickAction === 'pay'
                      ? 'نوع پرداخت'
                      : 'نوع عملیات'
                }
                required
              >
                <select value={voucher.transactionType} onChange={(event) => changeTransactionType(event.target.value)}>
                  {typeOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </FormField>
            )}

            <FormField label="تاریخ عملیات" required>
              <PersianDatePicker
                value={toPersianDate(voucher.entryDate)}
                maxDate={toPersianDate(getTodayGregorianDate())}
                onChange={(value) => {
                  if (!value) return;
                  const nextEntryDate = toGregorianDate(value);
                  const dueDateBecomesInvalid = voucher.dueDate && voucher.dueDate < nextEntryDate;
                  setRequiresExcessConfirmation(false);
                  setVoucher((previous) => ({
                    ...previous,
                    entryDate: nextEntryDate,
                    dueDate: previous.dueDate && previous.dueDate < nextEntryDate ? '' : previous.dueDate,
                    confirmExcessAdvance: false,
                  }));
                  if (dueDateBecomesInvalid) {
                    setError('تاریخ عملیات از سررسید قبلی جدیدتر است؛ تاریخ سررسید قرض را دوباره تعیین کن.');
                  }
                }}
                format="DD MMMM YYYY"
                calendarPosition="bottom-right"
                editable={false}
                inputClass="finance-unified__date-input"
              />
            </FormField>

            {typeNeedsParty && (
              <FormField label={partyFieldLabel} required>
                <div className="finance-unified__party-field">
                  <select required value={voucher.partyId} onChange={(event) => {
                    setRequiresExcessConfirmation(false);
                    setVoucher((previous) => ({
                      ...previous,
                      partyId: event.target.value,
                      loanId: '',
                      loanDueDate: '',
                      loanAccountCode: '',
                      confirmExcessAdvance: false,
                    }));
                  }}>
                    <option value="">انتخاب طرف‌حساب</option>
                    {partyChoices.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}
                  </select>
                  <Button type="button" variant="secondary" size="small" onClick={openCreateParty}>افزودن طرف‌حساب</Button>
                </div>
              </FormField>
            )}

            {partyIsOptional && (
              <FormField label="طرف‌حساب (اختیاری)">
                <div className="finance-unified__party-field">
                  <select value={voucher.partyId} onChange={(event) => setVoucher((previous) => ({ ...previous, partyId: event.target.value }))}>
                    <option value="">بدون طرف‌حساب</option>
                    {(options.allParties || []).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}
                  </select>
                  <Button type="button" variant="secondary" size="small" onClick={openCreateParty}>افزودن طرف‌حساب</Button>
                </div>
              </FormField>
            )}

            {isLoanOrigination && (
              <FormField label="تاریخ سررسید قرض" required>
                <PersianDatePicker
                  value={voucher.dueDate ? toPersianDate(voucher.dueDate) : null}
                  minDate={toPersianDate(voucher.entryDate)}
                  onChange={(value) => {
                    const dueDate = value ? toGregorianDate(value) : '';
                    setVoucher((previous) => ({ ...previous, dueDate }));
                    setError(dueDate && dueDate < voucher.entryDate
                      ? 'تاریخ سررسید نمی‌تواند پیش از تاریخ دریافت یا پرداخت قرض باشد.'
                      : '');
                  }}
                  format="DD MMMM YYYY"
                  calendarPosition="bottom-right"
                  editable={false}
                  inputClass="finance-unified__date-input"
                />
                <span className="finance-unified__muted">تاریخ سررسید برای یادآوری و اعلان‌های آتی ذخیره می‌شود.</span>
              </FormField>
            )}

            {isLoanRepayment && (
              <FormField label="قرض موردنظر برای تسویه" required>
                <select
                  required
                  value={selectedLoanChoice ? getLoanOptionKey(selectedLoanChoice) : ''}
                  disabled={!voucher.partyId || !selectedLocation || loanRepaymentChoices.length === 0}
                  onChange={(event) => {
                    const selectedLoan = loanRepaymentChoices.find(
                      (loan) => getLoanOptionKey(loan) === event.target.value
                    );
                    setVoucher((previous) => ({
                      ...previous,
                      loanId: selectedLoan?.loanId || '',
                      loanDueDate: selectedLoan?.loanDueDate || '',
                      loanAccountCode: selectedLoan?.accountCode || '',
                      amount: selectedLoan ? String(selectedLoan.balance) : '',
                    }));
                  }}
                >
                  <option value="">انتخاب قرض باز</option>
                  {loanRepaymentChoices.map((loan) => (
                    <option key={getLoanOptionKey(loan)} value={getLoanOptionKey(loan)}>
                      {loan.loanDueDate ? formatDate(loan.loanDueDate) : 'قرض قدیمی بدون سررسید'}
                      {' · '}{formatMoney(loan.balance, loan.currencyCode)}
                    </option>
                  ))}
                </select>
                {!voucher.partyId
                  ? <span className="finance-unified__muted">ابتدا طرف‌حساب را انتخاب کن.</span>
                  : !selectedLocation
                    ? <span className="finance-unified__muted">ابتدا صندوق یا حساب بانکی را انتخاب کن.</span>
                    : loanRepaymentChoices.length === 0
                      ? <span className="finance-unified__range-error">برای این شخص و ارز، قرض بازی برای تسویه وجود ندارد.</span>
                      : null}
              </FormField>
            )}

            {typeNeedsCategory && (
              <FormField label={voucher.transactionType === 'income' ? 'دسته درآمد' : 'دسته هزینه'} required>
                <select required value={voucher.categoryAccountId} onChange={(event) => setVoucher((previous) => ({ ...previous, categoryAccountId: event.target.value }))}>
                  <option value="">انتخاب دسته</option>
                  {categoryChoices.map((account) => <option key={account.id} value={account.id}>{account.code} ـ {account.name}</option>)}
                </select>
              </FormField>
            )}

            <FormField label={voucher.transactionType === 'transfer' ? 'صندوق یا حساب بانکی مبدأ' : 'صندوق یا حساب بانکی'} required>
              <select required value={voucher.moneyLocationId} onChange={(event) => {
                  setRequiresExcessConfirmation(false);
                  const nextLocation = activeLocations.find((location) => location.id === event.target.value);
                  setVoucher((previous) => ({
                    ...previous,
                    moneyLocationId: event.target.value,
                    destinationMoneyLocationId: '',
                    ...(selectedLocation?.currencyCode !== nextLocation?.currencyCode
                      ? { loanId: '', loanDueDate: '', loanAccountCode: '' }
                      : {}),
                    confirmExcessAdvance: false,
                  }));
                }}>
                <option value="">انتخاب محل پول</option>
                {activeLocations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name} ـ {location.currencyCode}</option>
                ))}
              </select>
            </FormField>

            {voucher.transactionType === 'transfer' && (
              <FormField label="صندوق یا حساب بانکی مقصد" required>
                <select
                  required
                  value={voucher.destinationMoneyLocationId}
                  onChange={(event) => setVoucher((previous) => ({ ...previous, destinationMoneyLocationId: event.target.value }))}
                  disabled={!destinationLocations.length}
                >
                  <option value="">انتخاب مقصد هم‌ارز</option>
                  {destinationLocations.map((location) => (
                    <option key={location.id} value={location.id}>{location.name} ـ {location.currencyCode}</option>
                  ))}
                </select>
                {!destinationLocations.length && (
                  <span className="finance-unified__range-error">برای انتقال، یک محل پول فعال دیگر با همین ارز ایجاد کن.</span>
                )}
              </FormField>
            )}

            <FormField label={'مبلغ ' + (selectedLocation ? '(' + selectedLocation.currencyCode + ')' : '')} required>
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                dir="ltr"
                value={voucher.amount}
                onChange={(event) => {
                  setRequiresExcessConfirmation(false);
                  setVoucher((previous) => ({ ...previous, amount: event.target.value, confirmExcessAdvance: false }));
                }}
                placeholder="0.00"
              />
            </FormField>

            {(excessAmount > 0 || requiresExcessConfirmation) && (
              <Alert variant="warning" inline>
                {excessAmount > 0
                  ? 'مبلغ عملیات از مانده قبلی این طرف‌حساب بیشتر است. مبلغ اضافه (' + formatMoney(excessAmount, selectedLocation?.currencyCode) + ') به‌عنوان پیش‌پرداخت ثبت خواهد شد.'
                  : 'با توجه به تاریخ انتخاب‌شده، مبلغ عملیات از مانده طرف‌حساب بیشتر است. مبلغ اضافه به‌عنوان پیش‌پرداخت ثبت خواهد شد.'}
                برای ادامه این تخصیص را تأیید کن.
                <label className="finance-unified__confirm-excess">
                  <input
                    type="checkbox"
                    checked={voucher.confirmExcessAdvance}
                    onChange={(event) => {
                      setVoucher((previous) => ({ ...previous, confirmExcessAdvance: event.target.checked }));
                      if (event.target.checked) setError('');
                    }}
                  />
                  <span>ثبت مبلغ اضافه به‌عنوان پیش‌پرداخت را تأیید می‌کنم.</span>
                </label>
              </Alert>
            )}

            <FormField label="شرح عملیات" required>
              <textarea required rows={3} maxLength={300} value={voucher.memo} onChange={(event) => setVoucher((previous) => ({ ...previous, memo: event.target.value }))} placeholder="علت و توضیح روشن عملیات را بنویس..." />
            </FormField>

            {!activeLocations.length && <Alert variant="warning" inline>برای ثبت عملیات ابتدا یک صندوق یا حساب بانکی فعال ایجاد کن.</Alert>}
            {error && <Alert variant="danger" inline>{error}</Alert>}
          </ModalShell.Body>
          <ModalShell.Footer>
            <Button type="button" variant="secondary" disabled={isSaving} onClick={() => setQuickAction('')}>انصراف</Button>
            <Button
              type="submit"
              loading={isSaving}
              disabled={
                !activeLocations.length ||
                (voucher.transactionType === 'transfer' && !selectedDestinationLocation) ||
                (isLoanOrigination && !voucher.dueDate) ||
                (isLoanRepayment && !selectedLoanChoice) ||
                ((excessAmount > 0 || requiresExcessConfirmation) && !voucher.confirmExcessAdvance)
              }
            >
              ثبت عملیات
            </Button>
          </ModalShell.Footer>
        </form>
      </ModalShell>

      {isPartyModalOpen && (
        <PartyCreateModal
          onClose={() => setIsPartyModalOpen(false)}
          onCreated={handlePartyCreated}
          defaultRoles={partyDefaultRoles}
        />
      )}
    </div>
  );
}

function FinanceTransactionHistory({
  rows,
  currency,
  title,
  amountField = 'amountBase',
  amountLabel = 'مبلغ سند',
}) {
  if (!rows?.length) {
    return <EmptyState title="سندی در این بازه برای نمایش تاریخچه پیدا نشد." />;
  }
  return (
    <section className="finance-unified__history">
      {title && <h3>{title}</h3>}
      <div className="finance-unified__table-wrap">
        <table className="finance-unified__table">
          <thead><tr><th>تاریخ</th><th>شماره سند</th><th>شرح</th><th>طرف‌حساب</th><th>{amountLabel}</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{formatDate(row.entryDate)}</td>
                <td>{row.entryNumber}</td>
                <td>{row.memo}</td>
                <td>{row.partyNames?.join('، ') || '—'}</td>
                <td>{formatMoney(row[amountField] ?? 0, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FinanceAccountRows({ rows, currency, empty, onOpenAccount }) {
  const visibleRows = (rows || []).filter((row) => {
    const amount = row.net ?? row.balance ?? 0;
    return Number(amount) !== 0;
  });
  if (!visibleRows.length) return <EmptyState title={empty} />;
  return (
    <div className="finance-unified__table-wrap">
      <table className="finance-unified__table">
        <thead><tr><th>کد</th><th>عنوان حساب</th><th>مبلغ</th>{onOpenAccount && <th>گردش</th>}</tr></thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={row.id}>
              <td dir="ltr">{row.code}</td>
              <td>{row.name}</td>
              <td>{formatMoney(row.net ?? row.balance, currency)}</td>
              {onOpenAccount && <td><Button size="small" variant="secondary" onClick={() => onOpenAccount(row)}>گردش حساب</Button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default FinanceDashboard;
