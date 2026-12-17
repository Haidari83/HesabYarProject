
/* ==============================
   ماژول‌های موردنیاز
================================ */

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  safeStorage,
} = require('electron');

const {
  createInitialAdmin,
  authenticateUser,
  getSessionUser,
  recordLogout,

  changeUsername,
  changePassword,
  changeDisplayName,
  setUserPin,
  removeUserPin,

  setProfileImage,
  getProfileImage,
} = require('./services/authService.cjs');

const {
  createUser,
  getUsers,
  getPermissionCatalog,
  updateUser,
  setUserActive,
} = require('./services/userService.cjs');

// سرویس مدیریت دسته‌بندی کالاها
const {
  getCategories,
  createCategory,
  createCategories,
  updateCategory,
  setCategoryActive,
  deleteCategory,
} = require('./services/categoryService.cjs');

// سرویس مدیریت واحدهای اندازه‌گیری
const {
  getUnits,
  createUnit,
  createUnits,
  updateUnit,
  setUnitActive,
  deleteUnit,
} = require('./services/unitService.cjs');

// سرویس مدیریت محصولات و واحدهای اختصاصی آن‌ها
const {
  getProducts,
  getProductFormOptions,
  createProduct,
  createProducts,
  updateProduct,
  saveProductPrices,
  setProductActive,
} = require('./services/productService.cjs');

const {
  getCategoryPricingSettings,
  saveCategoryPricingSettings,
} = require('./services/categoryPricingService.cjs');

// سرویس مدیریت موجودی انبار
const {
  getInventoryEntryFormOptions,
  getInventoryEntryPaymentSummary,
  createInventoryEntryDraft,
  postInventoryDocument,
  getInventoryDocuments,
  getInventoryStockList,
} = require('./services/inventoryService.cjs');

// سرویس مدیریت عملیات فروش
const {
  getSalesFormOptions,
  createSalesDraft,
  postSalesDocument,
  getSalesDocuments,
  getSalesDocumentDetails,
} = require('./services/salesService.cjs');

const {
  getOverview: getAccountingOverview,
  getFinancialReports: getAccountingReports,
  getAccounts: getAccountingAccounts,
  getJournalEntries: getAccountingJournalEntries,
  reverseJournalEntry: reverseAccountingJournalEntry,
  getAccountLedger: getAccountingAccountLedger,
  getDashboardAnalytics: getAccountingDashboardAnalytics,
  getDashboardData: getAccountingDashboardData,
  getPartyAccountLedger: getAccountingPartyAccountLedger,
  getMoneyLocationLedger: getAccountingMoneyLocationLedger,
  getMoneyLocations,
  getAccountingOptions,
  createMoneyLocation,
  createCustomAccount,
  updateCustomAccount,
  createFinancialVoucher,
} = require('./services/accountingService.cjs');

// سرویس مدیریت طرف‌حساب‌ها
const {
  findPartyIdentityMatches,
  getParties,
  getPartyDetails,
  createParty,
  updateParty,
  setPartyActive,
  addPartyContact,
  setPartyContactActive,
  setPartyRoleActive,
  getPartyRoleOptions,
  savePartyDetails,
} = require('./services/partyService.cjs');

const {
  getCategoryPricingSettings,
  saveCategoryPricingRules,
} = require('./services/productPricingRulesService.cjs');

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { openDatabase } = require('./database.cjs');


/* ==============================
   تنظیمات عمومی
================================ */

// نام برنامه
app.setName('HesabYar');

// حالت آزمون: جداسازی کامل دیتابیس آزمون از اطلاعات عادی کاربر.
// این قطعه را بلافاصله پس از app.setName('HesabYar'); قرار بده.
if (
  !app.isPackaged &&
  process.env.HESABYAR_TEST_MODE === '1'
) {
  const testUserDataPath = process.env.HESABYAR_TEST_USER_DATA;

  if (
    typeof testUserDataPath !== 'string' ||
    !path.isAbsolute(testUserDataPath)
  ) {
    throw new Error(
      'برای اجرای آزمون Electron باید HESABYAR_TEST_USER_DATA یک مسیر مطلق باشد.'
    );
  }

  fs.mkdirSync(testUserDataPath, {
    recursive: true,
  });

  app.setPath('userData', testUserDataPath);
}


// آدرس سرور Vite در زمان توسعه
const DEV_SERVER_URL = 'http://localhost:5173';

// پایگاه داده
let database = null;

// پنجره اصلی
let mainWindow = null;

// نشست کاربر فعلی؛ فقط در حافظه Main Process
let activeSession = null;


/* ==============================
   ایجاد یا بازکردن پایگاه داده
================================ */

function initializeDatabase() {

  // مسیر اختصاصی اطلاعات حساب‌یار در ویندوز
  const dataDirectory = path.join(
    app.getPath('userData'),
    'data'
  );

  // ایجاد پوشه در صورت نبودن آن
  fs.mkdirSync(dataDirectory, {
    recursive: true,
  });

  // مسیر فایل SQLite
  const databasePath = path.join(
    dataDirectory,
    'hesabyar.sqlite'
  );

  // اتصال به پایگاه داده
  const db = openDatabase(databasePath);

  console.log('SQLite database initialized successfully.');

  console.log('Database location:', databasePath);

  return db;

}


/* ==============================
   بررسی آدرس مجاز رابط کاربری
================================ */

function isAllowedRendererUrl(url) {

  // در نسخه بسته‌بندی‌شده، فقط فایل اصلی برنامه مجاز است
  if (app.isPackaged) {

    const indexPath = path.resolve(
      __dirname,
      '../dist/index.html'
    );

    return url === pathToFileURL(indexPath).href;

  }

  // در حالت توسعه، فقط مبدأ سرور Vite مجاز است
  try {

    const target = new URL(url);
    const allowed = new URL(DEV_SERVER_URL);

    return target.origin === allowed.origin;

  } catch {

    return false;

  }

}


/* ==============================
   اعتبارسنجی فرستنده پیام IPC
================================ */

function isTrustedRenderer(event) {

  if (!mainWindow) {
    return false;
  }

  // پیام باید از پنجره اصلی برنامه آمده باشد
  if (event.sender !== mainWindow.webContents) {
    return false;
  }

  const frame = event.senderFrame;

  // پیام iframe یا فریم ناشناس پذیرفته نمی‌شود
  if (!frame || frame !== event.sender.mainFrame) {
    return false;
  }

  return isAllowedRendererUrl(frame.url);

}



// بررسی معتبر بودن نشست هر کاربر
function requireAuthenticatedSession(event) {

  // بررسی منبع درخواست
  if (!isTrustedRenderer(event)) {
    throw new Error(
      'درخواست از منبع غیرمجاز ارسال شده است.'
    );
  }


  // بررسی وجود نشست
  if (!activeSession) {
    throw new Error(
      'برای انجام این عملیات ابتدا باید وارد حساب‌یار شوی.'
    );
  }


  // دریافت مجدد اطلاعات کاربر از پایگاه داده
  const actor = getSessionUser(
    database,
    activeSession.userId
  );


  // در صورت نامعتبر بودن نشست، آن را باطل می‌کنیم
  if (!actor) {

    activeSession = null;

    throw new Error(
      'نشست کاربر معتبر نیست. دوباره وارد حساب‌یار شو.'
    );

  }


  return actor;

}


// بررسی هویت و نقش مدیر سیستم
function requireAdminSession(event) {

  // ابتدا باید نشست معتبر باشد
  const actor = requireAuthenticatedSession(event);


  // فقط مدیر اجازه مدیریت کاربران را دارد
  if (actor.role !== 'admin') {
    throw new Error(
      'برای انجام این عملیات دسترسی مدیریتی لازم است.'
    );
  }


  return actor;

}




/* ==============================
   مدیریت ارتباط React و Electron
================================ */

function registerIpcHandlers() {

  // دریافت وضعیت راه‌اندازی اولیه برنامه
  ipcMain.handle(
    'system:get-setup-status',
    (event) => {

      // بررسی هویت پنجره درخواست‌کننده
      if (!isTrustedRenderer(event)) {

        throw new Error(
          'درخواست از منبع غیرمجاز ارسال شده است.'
        );

      }

      // بررسی تعداد کاربران ثبت‌شده
      const result = database
        .prepare('SELECT COUNT(*) AS userCount FROM users')
        .get();

      const userCount = Number(result.userCount);

      return {
        needsInitialSetup: userCount === 0,
        userCount,
      };

    }
  );

  // دریافت درخواست ایجاد مدیر اولیه
  ipcMain.handle(
    'auth:create-initial-admin',
    (event, input) => {

      // فقط پنجره اصلی و مجاز برنامه می‌تواند درخواست بفرستد
      if (!isTrustedRenderer(event)) {
        throw new Error(
          'درخواست از منبع غیرمجاز ارسال شده است.'
        );
      }

      // ایجاد مدیر در Main Process
      return createInitialAdmin(database, input);

    }
  );


  // ورود کاربر
  ipcMain.handle(
    'auth:login',
    async (event, credentials) => {

      // بررسی معتبر بودن درخواست
      if (!isTrustedRenderer(event)) {
        throw new Error(
          'درخواست از منبع غیرمجاز ارسال شده است.'
        );
      }

      // بررسی نام کاربری و گذرواژه در پایگاه داده
      const result = await authenticateUser(
        database,
        credentials,
        safeStorage
      );

      // فقط در صورت ورود موفق، نشست ایجاد می‌شود
      if (result.success) {

        activeSession = {
          userId: result.user.id,
        };

        result.user.profileImage = getProfileImage(
          database,
          result.user.id
        );

      }

      return result;

    }
  );


  // دریافت اطلاعات کاربر دارای نشست فعال
  ipcMain.handle(
    'auth:get-current-session',
    (event) => {

      if (!isTrustedRenderer(event)) {
        throw new Error(
          'درخواست از منبع غیرمجاز ارسال شده است.'
        );
      }

      // اگر هیچ کاربری وارد نشده باشد
      if (!activeSession) {
        return null;
      }

      // دریافت دوباره اطلاعات کاربر از SQLite
      const currentUser = getSessionUser(
        database,
        activeSession.userId
      );

      // اگر کاربر غیرفعال یا حذف شده باشد، نشست باطل می‌شود
      if (!currentUser) {

        activeSession = null;

        return null;

      }

      return {
        ...currentUser,
        profileImage: getProfileImage(
          database,
          currentUser.id
        ),
      };

    }
  );


  // خروج کاربر
  ipcMain.handle(
    'auth:logout',
    (event) => {

      if (!isTrustedRenderer(event)) {
        throw new Error(
          'درخواست از منبع غیرمجاز ارسال شده است.'
        );
      }

      if (activeSession) {

        // ثبت رویداد خروج
        recordLogout(
          database,
          activeSession.userId
        );

        // پاک‌کردن نشست از حافظه
        activeSession = null;

      }

      return {
        success: true,
      };

    }
  );


  // تغییر نام کاربری حساب فعلی
  ipcMain.handle(
    'auth:change-username',
    (event, input) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      return changeUsername(
        database,
        actor,
        input
      );

    }
  );

  // تغییر نام کاربر حساب فعلی
  ipcMain.handle(
    'auth:change-display-name',
    (event, input) => {

      const actor = requireAuthenticatedSession(event);

      return changeDisplayName(
        database,
        actor,
        input
      );

    }
  );

  // ذخیره تصویر پروفایل حساب فعلی
  ipcMain.handle(
    'auth:set-profile-image',
    (event, input) => {

      // فقط کاربر دارای نشست معتبر اجازه تغییر عکس خود را دارد
      const actor = requireAuthenticatedSession(event);

      return setProfileImage(
        database,
        actor,
        input
      );

    }
  );
  // تغییر گذرواژه اصلی حساب فعلی
  ipcMain.handle(
    'auth:change-password',
    (event, input) => {

      const actor = requireAuthenticatedSession(event);

      return changePassword(
        database,
        actor,
        input
      );

    }
  );


  // تنظیم یا تغییر PIN پنج‌رقمی
  ipcMain.handle(
    'auth:set-pin',
    async (event, input) => {

      const actor = requireAuthenticatedSession(event);

      return setUserPin(
        database,
        actor,
        input,
        safeStorage
      );

    }
  );


  // حذف PIN حساب فعلی
  ipcMain.handle(
    'auth:remove-pin',
    (event, input) => {

      const actor = requireAuthenticatedSession(event);

      return removeUserPin(
        database,
        actor,
        input
      );

    }
  );

  // دریافت فهرست مجوزهای قابل انتخاب
  ipcMain.handle(
    'users:get-permission-catalog',
    (event) => {

      requireAdminSession(event);

      return getPermissionCatalog();

    }
  );


  // دریافت فهرست کاربران
  ipcMain.handle(
    'users:list',
    (event) => {

      requireAdminSession(event);

      return getUsers(database);

    }
  );


  // ایجاد کاربر جدید
  ipcMain.handle(
    'users:create',
    (event, input) => {

      // دریافت مدیر معتبر از نشست Main Process
      const actor = requireAdminSession(event);

      // ثبت کاربر و مجوزها با هویت مدیر فعلی
      return createUser(
        database,
        actor,
        input
      );

    }
  );


  // ویرایش اطلاعات و دسترسی‌های کاربر
  ipcMain.handle(
    'users:update',
    (event, userId, input) => {

      // بررسی نشست و نقش مدیر
      const actor = requireAdminSession(event);

      return updateUser(
        database,
        actor,
        userId,
        input
      );

    }
  );


  // فعال یا غیرفعال کردن حساب کاربری
  ipcMain.handle(
    'users:set-active',
    (event, userId, isActive) => {

      // بررسی نشست و نقش مدیر
      const actor = requireAdminSession(event);

      return setUserActive(
        database,
        actor,
        userId,
        isActive
      );

    }
  );

  /* =========================================
   مدیریت طرف‌حساب‌ها
========================================= */


  // بررسی تشابه هویتی پیش از ایجاد طرف‌حساب
  ipcMain.handle(
    'parties:identity:matches',
    (event, input) => {

      const actor = requireAuthenticatedSession(event);

      return findPartyIdentityMatches(
        database,
        actor,
        input
      );

    }
  );

  // دریافت فهرست نقش‌های فعال طرف‌حساب
  ipcMain.handle(
    'parties:roles:list',
    (event) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // دریافت نقش‌ها با کنترل مجوز مشاهده
      return getPartyRoleOptions(
        database,
        actor
      );

    }
  );
  // دریافت فهرست طرف‌حساب‌ها
  ipcMain.handle(
    'parties:list',
    (event, filters) => {

      const actor = requireAuthenticatedSession(event);

      return getParties(
        database,
        actor,
        filters
      );

    }
  );


  // دریافت جزئیات یک طرف‌حساب
  ipcMain.handle(
    'parties:details',
    (event, partyId) => {

      const actor = requireAuthenticatedSession(event);

      return getPartyDetails(
        database,
        actor,
        partyId
      );

    }
  );
  // ذخیره یکپارچه تمام تغییرات طرف‌حساب
  ipcMain.handle(
    'parties:save-details',
    (event, partyId, input) => {
      const actor = requireAuthenticatedSession(event);

      return savePartyDetails(
        database,
        actor,
        partyId,
        input
      );
    }
  );


  // ایجاد طرف‌حساب
  ipcMain.handle(
    'parties:create',
    (event, input) => {

      const actor = requireAuthenticatedSession(event);

      return createParty(
        database,
        actor,
        input
      );

    }
  );


  // ویرایش اطلاعات طرف‌حساب
  ipcMain.handle(
    'parties:update',
    (event, partyId, input) => {

      const actor = requireAuthenticatedSession(event);

      return updateParty(
        database,
        actor,
        partyId,
        input
      );

    }
  );


  // فعال یا غیرفعال کردن طرف‌حساب
  ipcMain.handle(
    'parties:set-active',
    (event, partyId, isActive) => {

      const actor = requireAuthenticatedSession(event);

      return setPartyActive(
        database,
        actor,
        partyId,
        isActive
      );

    }
  );


  // افزودن اطلاعات تماس
  ipcMain.handle(
    'parties:contacts:add',
    (event, partyId, input) => {

      const actor = requireAuthenticatedSession(event);

      return addPartyContact(
        database,
        actor,
        partyId,
        input
      );

    }
  );


  // فعال یا غیرفعال کردن اطلاعات تماس
  ipcMain.handle(
    'parties:contacts:set-active',
    (event, contactId, isActive) => {

      const actor = requireAuthenticatedSession(event);

      return setPartyContactActive(
        database,
        actor,
        contactId,
        isActive
      );

    }
  );


  // فعال یا غیرفعال کردن نقش طرف‌حساب
  ipcMain.handle(
    'parties:roles:set-active',
    (event, partyId, roleCode, isActive) => {

      const actor = requireAuthenticatedSession(event);

      return setPartyRoleActive(
        database,
        actor,
        partyId,
        roleCode,
        isActive
      );

    }
  );

  // دریافت فهرست دسته‌بندی‌ها
  ipcMain.handle(
    'categories:list',
    (event) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // دریافت فهرست با بررسی مجوز مشاهده
      return getCategories(database, actor);

    }
  );


  // ایجاد یک دسته‌بندی
  ipcMain.handle(
    'categories:create',
    (event, input) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      // ثبت دسته‌بندی در پایگاه داده
      return createCategory(
        database,
        actor,
        input
      );

    }
  );


  // ایجاد گروهی دسته‌بندی‌ها
  ipcMain.handle(
    'categories:create-bulk',
    (event, inputs) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      // ثبت همه دسته‌بندی‌ها در یک تراکنش
      return createCategories(
        database,
        actor,
        inputs
      );

    }
  );


  // ویرایش دسته‌بندی
  ipcMain.handle(
    'categories:update',
    (event, categoryId, input) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return updateCategory(
        database,
        actor,
        categoryId,
        input
      );

    }
  );


  // فعال یا غیرفعال کردن دسته‌بندی
  ipcMain.handle(
    'categories:set-active',
    (event, categoryId, isActive) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return setCategoryActive(
        database,
        actor,
        categoryId,
        isActive
      );

    }
  );


  // حذف دسته‌بندی
  ipcMain.handle(
    'categories:delete',
    (event, categoryId) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return deleteCategory(
        database,
        actor,
        categoryId
      );

    }
  );


  // دریافت فهرست واحدهای اندازه‌گیری
  ipcMain.handle(
    'units:list',
    (event) => {

      // بررسی نشست کاربر
      const actor = requireAuthenticatedSession(event);

      // دریافت واحدها با کنترل مجوز مشاهده
      return getUnits(database, actor);

    }
  );


  // ایجاد یک واحد
  ipcMain.handle(
    'units:create',
    (event, input) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return createUnit(
        database,
        actor,
        input
      );

    }
  );


  // ثبت گروهی واحدها
  ipcMain.handle(
    'units:create-bulk',
    (event, inputs) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return createUnits(
        database,
        actor,
        inputs
      );

    }
  );


  // ویرایش واحد
  ipcMain.handle(
    'units:update',
    (event, unitId, input) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return updateUnit(
        database,
        actor,
        unitId,
        input
      );

    }
  );


  // فعال یا غیرفعال کردن واحد
  ipcMain.handle(
    'units:set-active',
    (event, unitId, isActive) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return setUnitActive(
        database,
        actor,
        unitId,
        isActive
      );

    }
  );


  // حذف واحد سفارشی
  ipcMain.handle(
    'units:delete',
    (event, unitId) => {

      // دریافت هویت کاربر
      const actor = requireAuthenticatedSession(event);

      return deleteUnit(
        database,
        actor,
        unitId
      );

    }
  );
  // دریافت فهرست محصولات
  ipcMain.handle(
    'products:list',
    (event) => {
      const actor = requireAuthenticatedSession(event);

      return getProducts(
        database,
        actor
      );
    }
  );


  // دریافت اطلاعات لازم برای فرم محصولات
  ipcMain.handle(
    'products:form-options',
    (event) => {
      const actor = requireAuthenticatedSession(event);

      return getProductFormOptions(
        database,
        actor
      );
    }
  );


  // ثبت یک محصول
  ipcMain.handle(
    'products:create',
    (event, input) => {
      const actor = requireAuthenticatedSession(event);

      return createProduct(
        database,
        actor,
        input
      );
    }
  );


  // ثبت گروهی محصولات در یک تراکنش
  ipcMain.handle(
    'products:create-bulk',
    (event, inputs) => {
      const actor = requireAuthenticatedSession(event);

      return createProducts(
        database,
        actor,
        inputs
      );
    }
  );


  // ویرایش اطلاعات محصول
  ipcMain.handle(
    'products:update',
    (event, productId, input) => {
      const actor = requireAuthenticatedSession(event);

      return updateProduct(
        database,
        actor,
        productId,
        input
      );
    }
  );

  // ثبت یا تغییر قیمت‌های محصول
  ipcMain.handle(
    'products:prices:save',
    (event, productId, input) => {
      const actor = requireAuthenticatedSession(event);
      return saveProductPrices(database, actor, productId, input);
    }
  );

  // دریافت و ذخیره قواعد سود دسته‌بندی‌ها
  ipcMain.handle('category-pricing:get-settings', (event) => {
    const actor = requireAuthenticatedSession(event);
    return getCategoryPricingSettings(database, actor);
  });

  ipcMain.handle('category-pricing:save-settings', (event, input) => {
    const actor = requireAuthenticatedSession(event);
    return saveCategoryPricingSettings(database, actor, input);
  });

  // فعال یا غیرفعال کردن محصول
  ipcMain.handle(
    'products:set-active',
    (event, productId, isActive) => {
      const actor = requireAuthenticatedSession(event);

      return setProductActive(
        database,
        actor,
        productId,
        isActive
      );
    }
  );
  ipcMain.handle(
    'pricing-rules:list',
    (event) => {
      const actor = requireAuthenticatedSession(event);
      return getCategoryPricingSettings(database, actor);
    }
  );

  ipcMain.handle(
    'pricing-rules:save',
    (event, input) => {
      const actor = requireAuthenticatedSession(event);
      return saveCategoryPricingRules(database, actor, input);
    }
  );

  // دریافت اطلاعات لازم برای فرم ثبت فروش
  ipcMain.handle(
    'sales:form-options',
    (event, priceAsOf) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // دریافت اطلاعات فرم و قیمت مؤثر در تاریخ فاکتور
      return getSalesFormOptions(
        database,
        actor,
        priceAsOf
      );

    }
  );

  // ثبت پیش‌نویس فاکتور فروش
  ipcMain.handle(
    'sales:create-draft',
    (event, input) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // ایجاد پیش‌نویس فروش در پایگاه داده
      return createSalesDraft(
        database,
        actor,
        input
      );

    }
  );
  // ثبت نهایی فاکتور فروش
  ipcMain.handle(
    'sales:document:post',
    (event, documentId) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // ثبت نهایی فاکتور و تخصیص بهای تمام‌شده FIFO
      return postSalesDocument(
        database,
        actor,
        documentId
      );

    }
  );

  // دریافت فهرست فاکتورهای فروش
  ipcMain.handle(
    'sales:documents:list',
    (event, filters) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // دریافت فهرست فاکتورها با بررسی مجوز مشاهده فروش
      return getSalesDocuments(
        database,
        actor,
        filters
      );

    }
  );


  // دریافت جزئیات یک فاکتور فروش
  ipcMain.handle(
    'sales:document:details',
    (event, documentId) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // دریافت جزئیات فاکتور با بررسی مجوز مشاهده فروش
      return getSalesDocumentDetails(
        database,
        actor,
        documentId
      );

    }
  );
  // دریافت اطلاعات لازم برای فرم ورود کالا
  ipcMain.handle(
    'inventory:entry:form-options',
    (event, documentType) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // دریافت اطلاعات فرم از پایگاه داده
      return getInventoryEntryFormOptions(
        database,
        actor,
        documentType
      );

    }
  );

  // محاسبه زنده مجموع پرداخت و بدهی سند خرید
  ipcMain.handle(
    'inventory:entry:payment-summary',
    (event, input) => {
      const actor = requireAuthenticatedSession(event);
      return getInventoryEntryPaymentSummary(database, actor, input);
    }
  );

  // ثبت پیش‌نویس سند ورود کالا
  ipcMain.handle(
    'inventory:entry:create-draft',
    (event, input) => {

      // احراز هویت کاربر درخواست‌کننده
      const actor = requireAuthenticatedSession(event);

      // ثبت پیش‌نویس در پایگاه داده
      return createInventoryEntryDraft(
        database,
        actor,
        input
      );

    }
  );

  // ثبت نهایی سند ورود کالا
  ipcMain.handle(
    'inventory:document:post',
    (event, documentId) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);

      // ثبت نهایی سند با کنترل مجوز و تراکنش کامل
      return postInventoryDocument(
        database,
        actor,
        documentId
      );

    }
  );
  // دریافت فهرست موجودی واقعی کالاها
  ipcMain.handle(
    'inventory:stock:list',
    (event) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);


      // دریافت موجودی از SQLite با بررسی مجوز اختصاصی فهرست موجودی
      return getInventoryStockList(
        database,
        actor
      );

    }
  );
  // دریافت فهرست اسناد انبار
  ipcMain.handle(
    'inventory:documents:list',
    (event, filters) => {

      // دریافت هویت کاربر دارای نشست معتبر
      const actor = requireAuthenticatedSession(event);


      // دریافت فهرست اسناد با کنترل مجوز
      return getInventoryDocuments(
        database,
        actor,
        filters
      );

    }
  );

  /* =========================================
     امور مالی و حسابداری
  ========================================= */

  ipcMain.handle('finance:overview:get', (event) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingOverview(database, actor);
  });

  ipcMain.handle('finance:dashboard:data:get', (event, filters) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingDashboardData(database, actor, filters);
  });

  ipcMain.handle('finance:party-ledger:get', (event, filters) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingPartyAccountLedger(database, actor, filters);
  });

  ipcMain.handle('finance:money-location-ledger:get', (event, filters) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingMoneyLocationLedger(database, actor, filters);
  });

  ipcMain.handle(
    'finance:dashboard:analytics:get',
    (event, filters) => {
      const actor = requireAuthenticatedSession(event);

      return getAccountingDashboardAnalytics(
        database,
        actor,
        filters
      );
    }
  );

  ipcMain.handle('finance:reports:get', (event, filters) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingReports(database, actor, filters);
  });

  ipcMain.handle('finance:accounts:list', (event) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingAccounts(database, actor);
  });

  ipcMain.handle('finance:journal:list', (event, filters) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingJournalEntries(database, actor, filters);
  });

  ipcMain.handle('finance:journal:reverse', (event, entryId, reason) => {
    const actor = requireAuthenticatedSession(event);
    return reverseAccountingJournalEntry(database, actor, entryId, reason);
  });

  ipcMain.handle('finance:account:ledger', (event, accountId) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingAccountLedger(database, actor, accountId);
  });

  ipcMain.handle('finance:money-locations:list', (event) => {
    const actor = requireAuthenticatedSession(event);
    return getMoneyLocations(database, actor);
  });

  ipcMain.handle('finance:options:get', (event) => {
    const actor = requireAuthenticatedSession(event);
    return getAccountingOptions(database, actor);
  });

  ipcMain.handle('finance:money-location:create', (event, input) => {
    const actor = requireAuthenticatedSession(event);
    return createMoneyLocation(database, actor, input);
  });

  ipcMain.handle('finance:account:create', (event, input) => {
    const actor = requireAuthenticatedSession(event);
    return createCustomAccount(database, actor, input);
  });

  ipcMain.handle('finance:account:update', (event, accountId, input) => {
    const actor = requireAuthenticatedSession(event);
    return updateCustomAccount(database, actor, accountId, input);
  });

  ipcMain.handle('finance:voucher:create', (event, input) => {
    const actor = requireAuthenticatedSession(event);
    return createFinancialVoucher(database, actor, input);
  });

}


/* ==============================
   ایجاد پنجره اصلی
================================ */

function createWindow() {

  mainWindow = new BrowserWindow({

    width: 1200,
    height: 800,

    minWidth: 900,
    minHeight: 600,

    webPreferences: {

      // فایل ارتباطی امن
      preload: path.join(__dirname, 'preload.cjs'),

      // عدم دسترسی مستقیم Renderer به Node.js
      nodeIntegration: false,

      // جداسازی زمینه‌ها
      contextIsolation: true,

      // فعال‌سازی Sandbox
      sandbox: true,

      // حفظ امنیت وب
      webSecurity: true,

    },

  });


  // جلوگیری از بازشدن پنجره‌های جدید
  mainWindow.webContents.setWindowOpenHandler(() => ({
    action: 'deny',
  }));


  // جلوگیری از هدایت برنامه به آدرس‌های غیرمجاز
  mainWindow.webContents.on(
    'will-navigate',
    (event, targetUrl) => {

      if (!isAllowedRendererUrl(targetUrl)) {
        event.preventDefault();
      }

    }
  );


  // بارگذاری رابط کاربری
  if (app.isPackaged) {

    mainWindow.loadFile(
      path.join(__dirname, '../dist/index.html')
    );

  } else {

    mainWindow.loadURL(DEV_SERVER_URL);

  }


  // آزادسازی مرجع پنجره پس از بسته‌شدن
  mainWindow.on('closed', () => {

    // با بسته‌شدن پنجره، کاربر از حساب خارج می‌شود
    activeSession = null;

    mainWindow = null;

  });

}


/* ==============================
   جلوگیری از اجرای چند نمونه برنامه
================================ */

const gotSingleInstanceLock = app.requestSingleInstanceLock();


if (!gotSingleInstanceLock) {

  app.quit();

} else {


  // اگر برنامه دوباره اجرا شد، پنجره قبلی فعال شود
  app.on('second-instance', () => {

    if (mainWindow) {

      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }

      mainWindow.focus();

    }

  });


  /* ==============================
     آماده‌سازی برنامه
  ================================ */

  app.whenReady().then(() => {

    try {

      // ۱. اتصال به پایگاه داده
      database = initializeDatabase();

      // ۲. ثبت مسیرهای مجاز ارتباطی
      registerIpcHandlers();

      // ۳. ایجاد پنجره اصلی
      createWindow();

    } catch (error) {

      console.error(
        'Application initialization failed:',
        error
      );

      dialog.showErrorBox(
        'خطا در راه‌اندازی حساب‌یار',
        'پایگاه داده یا زیرساخت برنامه با خطا مواجه شده است.'
      );

      app.quit();

    }

  });


  /* ==============================
     مدیریت چرخه برنامه
  ================================ */

  app.on('activate', () => {

    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }

  });


  app.on('window-all-closed', () => {

    if (process.platform !== 'darwin') {
      app.quit();
    }

  });


}


/* ==============================
   بستن پایگاه داده
================================ */

app.on('before-quit', () => {

  if (database) {

    try {
      database.close();
    } catch (error) {
      console.error('Database close failed:', error);
    }

    database = null;

  }

});
