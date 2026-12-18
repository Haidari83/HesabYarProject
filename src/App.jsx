
import { useEffect, useRef, useState } from 'react';

import Login from './pages/Login/Login';
import InitialSetup from './pages/Setup/InitialSetup';
import Button from './components/ui/Button';
import AppLayout from './layouts/AppLayout';
import PageLayout from './components/page/PageLayout';
import Dashboard from './pages/Dashboard/Dashboard';
import ProductList from './pages/Products/ProductList';
import CategoryList from './pages/Categories/CategoryList';
import UnitList from './pages/Units/UnitList';
import InventoryStockList from './pages/Inventory/InventoryStockList';
import InventoryEntry from './pages/Inventory/InventoryEntry';
import InventoryDocuments from './pages/Inventory/InventoryDocuments';
import SalesDocuments from './pages/Sales/SalesDocuments';
import SalesEntry from './pages/Sales/SalesEntry';
import PartyList from './pages/Parties/PartyList';
import UserManagement from './pages/Users/UserManagement';
import CategoryPricingSettings from './pages/Settings/CategoryPricingSettings';
import FinanceDashboard from './pages/Finance/FinanceDashboard';

import {
  navigationItems,
  pageRegistry,
  canAccessPage,
  filterNavigationItems,
} from './routes/pageRegistry';

// پیدا کردن اولین صفحه‌ای که کاربر اجازه مشاهده آن را دارد
function getFirstAccessiblePageId(user) {

  const firstPage = Object.values(pageRegistry).find(
    (page) => canAccessPage(user, page.id)
  );

  return firstPage?.id ?? null;

}

/* =========================
   برنامه اصلی حساب‌یار
========================= */

function ApplicationShell({
  currentUser,
  onLogout,
  onUserUpdated,
}) {

  // اولین صفحه مجاز کاربر
  const [activePageId, setActivePageId] = useState(
    () => getFirstAccessiblePageId(currentUser)
  );
  const [editingSalesDraftId, setEditingSalesDraftId] = useState(null);
  const navigationHistoryRef = useRef([]);
  const activePageIdRef = useRef(activePageId);

  useEffect(() => {
    activePageIdRef.current = activePageId;
  }, [activePageId]);


  // دریافت اطلاعات صفحه انتخاب‌شده
  const currentPage = activePageId
    ? pageRegistry[activePageId]
    : null;


  // فهرست منوی قابل نمایش برای کاربر فعلی
  const visibleNavigationItems = filterNavigationItems(
    navigationItems,
    currentUser
  );


  // بررسی مجوز صفحه فعال
  const hasCurrentPageAccess = canAccessPage(
    currentUser,
    activePageId
  );

  useEffect(() => {
    function handleBackspace(event) {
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

      event.preventDefault();
      const history = navigationHistoryRef.current;
      let previousPageId = null;

      while (history.length > 0 && !previousPageId) {
        const candidate = history.pop();
        if (
          candidate &&
          candidate !== activePageIdRef.current &&
          canAccessPage(currentUser, candidate)
        ) {
          previousPageId = candidate;
        }
      }

      if (!previousPageId) return;

      activePageIdRef.current = previousPageId;
      setActivePageId(previousPageId);
    }

    document.addEventListener('keydown', handleBackspace);
    return () => document.removeEventListener('keydown', handleBackspace);
  }, [currentUser]);


  /* =========================
     مدیریت تغییر صفحات
  ========================= */

  function handlePageSelect(page) {

    // امکان دریافت شناسه به‌صورت رشته یا شیء
    const pageId =
      typeof page === 'string'
        ? page
        : page?.id;


    // جلوگیری از انتخاب صفحات ثبت‌نشده یا غیرمجاز
    if (!canAccessPage(currentUser, pageId)) {
      return;
    }


    if (pageId !== 'new-sale') setEditingSalesDraftId(null);

    const currentPageId = activePageIdRef.current;
    if (pageId !== currentPageId && currentPageId) {
      navigationHistoryRef.current.push(currentPageId);
      if (navigationHistoryRef.current.length > 50) {
        navigationHistoryRef.current.shift();
      }
    }

    activePageIdRef.current = pageId;
    setActivePageId(pageId);

  }


  // ادامه JSX در بخش بعدی

  /* =========================
     مدیریت تغییر صفحات
  ========================= */


  return (

    <AppLayout

      // ارسال ساختار منو به چارچوب اصلی
      navigationItems={visibleNavigationItems}

      // ارسال شناسه صفحه فعال
      activeItem={activePageId ?? ''}

      // دریافت انتخاب جدید از Sidebar
      onPageSelect={handlePageSelect}

      currentUser={currentUser}

      onLogout={onLogout}

      onUserUpdated={onUserUpdated}
    >

      {/* قالب عمومی صفحه انتخاب‌شده */}
      {currentPage && hasCurrentPageAccess ?
        (
          <PageLayout
            title={currentPage.title}
            description={currentPage.description}
            breadcrumbs={currentPage.breadcrumbs}
          >
            {activePageId === 'dashboard' ? (
              <Dashboard currentUser={currentUser} />
            ) : activePageId === 'product-list' ? (
              <ProductList currentUser={currentUser} />
            ) : activePageId === 'categories' ? (
              <CategoryList currentUser={currentUser} />
            ) : activePageId === 'units' ? (
              <UnitList currentUser={currentUser} />
            ) : activePageId === 'inventory-stock-list' ? (
              <InventoryStockList />
            ) : activePageId === 'inventory-entry' ? (
              <InventoryEntry />
            ) : activePageId === 'inventory-documents' ? (
              <InventoryDocuments />
            ) : activePageId === 'sales-list' ? (
              <SalesDocuments
                onEditDraft={(documentId) => {
                  setEditingSalesDraftId(documentId);
                  handlePageSelect('new-sale');
                }}
              />
            ) : activePageId === 'new-sale' ? (
              <SalesEntry
                key={editingSalesDraftId || 'new-sales-entry'}
                currentUser={currentUser}
                draftId={editingSalesDraftId}
                onDraftEditComplete={() => setEditingSalesDraftId(null)}
              />
            ) : activePageId === 'parties' ? (
              <PartyList currentUser={currentUser} />
            ) : activePageId === 'users' ? (
              <UserManagement />
            ) : activePageId === 'category-pricing' ? (
              <CategoryPricingSettings />
            ) : activePageId === 'debtors' ? (
              <FinanceDashboard
                key={activePageId}
                currentUser={currentUser}
                initialView="debtors"
                onPageNavigate={handlePageSelect}
              />
            ) : activePageId === 'creditors' ? (
              <FinanceDashboard
                key={activePageId}
                currentUser={currentUser}
                initialView="creditors"
                onPageNavigate={handlePageSelect}
              />
            ) : activePageId?.startsWith('finance-') ? (
              <FinanceDashboard
                key={activePageId}
                currentUser={currentUser}
                initialView=""
                onPageNavigate={handlePageSelect}
              />
            ) : (
              <div className="page-demo-content">
                <h2>{currentPage.title}</h2>
                <p>{currentPage.description}</p>
              </div>
            )}
          </PageLayout>
        ) : (

          <div className="page-demo-content">
            <h2>دسترسی به صفحه امکان‌پذیر نیست.</h2>

            <p>
              {activePageId
                ? 'برای مشاهده این صفحه مجوز لازم را نداری.'
                : 'برای حساب کاربری فعلی هیچ صفحه مجازی تعریف نشده است.'}
            </p>
          </div>

        )}


    </AppLayout>

  );
}
function App() {

  // وضعیت آغاز برنامه
  const [startupState, setStartupState] = useState('checking');

  const [startupError, setStartupError] = useState('');

  // اطلاعات کاربر احراز هویت‌شده
  const [currentUser, setCurrentUser] = useState(null);

  // بررسی وضعیت کاربران هنگام شروع برنامه
  useEffect(() => {

    let isActive = true;

    async function checkSetupStatus() {

      try {

        // دریافت API از Preload
        const getSetupStatus =
          window.hesabyar?.system?.getSetupStatus;

        if (typeof getSetupStatus !== 'function') {

          throw new Error(
            'ارتباط با هسته Electron برقرار نیست. برنامه را از طریق پنجره دسکتاپ اجرا کن.'
          );

        }


        // دریافت وضعیت راه‌اندازی
        const result = await getSetupStatus();


        if (
          typeof result?.needsInitialSetup !== 'boolean'
        ) {
          throw new Error(
            'پاسخ وضعیت راه‌اندازی معتبر نیست.'
          );
        }


        if (result.needsInitialSetup) {

          if (isActive) {
            setStartupState('setup');
          }

        } else {

          // اگر در همین اجرای Electron نشست فعالی وجود داشته باشد،
          // اطلاعات کاربر را دوباره دریافت می‌کنیم.
          const getCurrentSession =
            window.hesabyar?.auth?.getCurrentSession;

          if (typeof getCurrentSession !== 'function') {
            throw new Error(
              'سرویس بازیابی نشست کاربر در دسترس نیست.'
            );
          }

          const restoredUser = await getCurrentSession();

          if (isActive) {

            if (restoredUser) {
              setCurrentUser(restoredUser);
              setStartupState('authenticated');
            } else {
              setStartupState('login');
            }

          }

        }

      } catch (error) {

        if (isActive) {

          setStartupError(
            error.message ||
            'بررسی وضعیت راه‌اندازی حساب‌یار ناموفق بود.'
          );

          setStartupState('error');

        }

      }

    }


    checkSetupStatus();


    // جلوگیری از تغییر State پس از خروج کامپوننت
    return () => {
      isActive = false;
    };

  }, []);

  // تکمیل ورود موفق کاربر
  function handleLogin(user) {

    setCurrentUser(user);

    setStartupState('authenticated');

  }

  // به‌روزرسانی اطلاعات کاربر پس از تغییر مشخصات امنیتی
  function handleUserUpdated(user) {

    if (!user?.id) {
      return;
    }

    setCurrentUser(user);

  }
  // خروج از حساب کاربری
  async function handleLogout() {

    const logout = window.hesabyar?.auth?.logout;

    if (typeof logout !== 'function') {
      throw new Error(
        'سرویس خروج از حساب در دسترس نیست.'
      );
    }

    const result = await logout();

    if (!result?.success) {
      throw new Error(
        'خروج از حساب انجام نشد.'
      );
    }

    // پاک‌کردن اطلاعات کاربر از رابط React
    setCurrentUser(null);

    // بازگشت به صفحه ورود
    setStartupState('login');

  }

  // وضعیت بررسی اولیه
  if (startupState === 'checking') {

    return (
      <div className="auth-startup-message">
        در حال بررسی وضعیت حساب‌یار...
      </div>
    );

  }


  // نمایش خطای راه‌اندازی
  if (startupState === 'error') {

    return (
      <div className="auth-startup-message">

        <h2>راه‌اندازی حساب‌یار با خطا مواجه شد.</h2>

        <p>{startupError}</p>

        <Button
          type="button"
          variant="primary"
          onClick={() => {
            // بارگذاری مجدد برنامه برای بررسی دوباره وضعیت راه‌اندازی
            window.location.reload();
          }}
        >
          تلاش مجدد
        </Button>

      </div>
    );

  }


  // اولین اجرا: ساخت مدیر اولیه
  if (startupState === 'setup') {

    return (
      <InitialSetup
        onComplete={() => setStartupState('login')}
      />
    );

  }


  if (startupState === 'authenticated' && currentUser) {
    return (
      <ApplicationShell
        currentUser={currentUser}
        onLogout={handleLogout}
        onUserUpdated={handleUserUpdated}
      />
    );
  }

  return <Login onLogin={handleLogin} />;

}

export default App;

