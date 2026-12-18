
const {
  contextBridge,
  ipcRenderer,
} = require('electron');


// ارائه API محدود و مشخص به رابط کاربری
contextBridge.exposeInMainWorld('hesabyar', {

  system: {

    // بررسی اینکه آیا مدیر اولیه قبلاً ساخته شده است
    getSetupStatus: () =>
      ipcRenderer.invoke('system:get-setup-status'),

  },
  auth: {

    // ایجاد نخستین مدیر سیستم
    createInitialAdmin: (data) =>
      ipcRenderer.invoke('auth:create-initial-admin', data),

    // بررسی اطلاعات ورود
    login: (credentials) =>
      ipcRenderer.invoke('auth:login', credentials),

    // دریافت کاربر دارای نشست فعال
    getCurrentSession: () =>
      ipcRenderer.invoke('auth:get-current-session'),

    // خروج از حساب کاربری
    logout: () =>
      ipcRenderer.invoke('auth:logout'),


    // تغییر نام کاربری
    changeUsername: (input) =>
      ipcRenderer.invoke(
        'auth:change-username',
        input
      ),

    // تغییر نام کاربر
    changeDisplayName: (input) =>
      ipcRenderer.invoke(
        'auth:change-display-name',
        input
      ),

    // ذخیره تصویر پروفایل
    setProfileImage: (input) =>
      ipcRenderer.invoke(
        'auth:set-profile-image',
        input
      ),
    // تغییر گذرواژه اصلی
    changePassword: (input) =>
      ipcRenderer.invoke(
        'auth:change-password',
        input
      ),


    // تنظیم یا تغییر PIN
    setPin: (input) =>
      ipcRenderer.invoke(
        'auth:set-pin',
        input
      ),


    // حذف PIN
    removePin: (input) =>
      ipcRenderer.invoke(
        'auth:remove-pin',
        input
      ),

  },
  users: {

    // دریافت فهرست مجوزهای قابل انتخاب
    getPermissionCatalog: () =>
      ipcRenderer.invoke('users:get-permission-catalog'),

    // دریافت فهرست کاربران
    list: () =>
      ipcRenderer.invoke('users:list'),

    // ایجاد کاربر جدید
    create: (input) =>
      ipcRenderer.invoke('users:create', input),


    // ویرایش اطلاعات و دسترسی‌های کاربر
    update: (userId, input) =>
      ipcRenderer.invoke(
        'users:update',
        userId,
        input
      ),


    // فعال یا غیرفعال کردن حساب کاربری
    setActive: (userId, isActive) =>
      ipcRenderer.invoke(
        'users:set-active',
        userId,
        isActive
      ),

  },
  // API مدیریت طرف‌حساب‌ها
  parties: {

    // بررسی تشابه هویتی پیش از ایجاد طرف‌حساب
    findIdentityMatches: (input) =>
      ipcRenderer.invoke(
        'parties:identity:matches',
        input
      ),

    // دریافت فهرست نقش‌های فعال
    listRoles: () =>
      ipcRenderer.invoke(
        'parties:roles:list'
      ),
    // دریافت فهرست طرف‌حساب‌ها
    list: (filters) =>
      ipcRenderer.invoke(
        'parties:list',
        filters
      ),


    // دریافت جزئیات طرف‌حساب
    getDetails: (partyId) =>
      ipcRenderer.invoke(
        'parties:details',
        partyId
      ),
    // ذخیره یکپارچه اطلاعات طرف‌حساب
    saveDetails: (partyId, input) =>
      ipcRenderer.invoke(
        'parties:save-details',
        partyId,
        input
      ),


    // ایجاد طرف‌حساب
    create: (input) =>
      ipcRenderer.invoke(
        'parties:create',
        input
      ),


    // ویرایش اطلاعات طرف‌حساب
    update: (partyId, input) =>
      ipcRenderer.invoke(
        'parties:update',
        partyId,
        input
      ),


    // فعال یا غیرفعال کردن طرف‌حساب
    setActive: (partyId, isActive) =>
      ipcRenderer.invoke(
        'parties:set-active',
        partyId,
        isActive
      ),


    // افزودن اطلاعات تماس
    addContact: (partyId, input) =>
      ipcRenderer.invoke(
        'parties:contacts:add',
        partyId,
        input
      ),


    // فعال یا غیرفعال کردن اطلاعات تماس
    setContactActive: (contactId, isActive) =>
      ipcRenderer.invoke(
        'parties:contacts:set-active',
        contactId,
        isActive
      ),


    // فعال یا غیرفعال کردن نقش طرف‌حساب
    setRoleActive: (partyId, roleCode, isActive) =>
      ipcRenderer.invoke(
        'parties:roles:set-active',
        partyId,
        roleCode,
        isActive
      ),

  },

  // API مدیریت دسته‌بندی‌ها
  categories: {

    // دریافت فهرست دسته‌بندی‌ها
    list: () =>
      ipcRenderer.invoke('categories:list'),


    // ایجاد یک دسته‌بندی
    create: (input) =>
      ipcRenderer.invoke(
        'categories:create',
        input
      ),


    // ایجاد گروهی دسته‌بندی‌ها
    createBulk: (inputs) =>
      ipcRenderer.invoke(
        'categories:create-bulk',
        inputs
      ),


    // ویرایش دسته‌بندی
    update: (categoryId, input) =>
      ipcRenderer.invoke(
        'categories:update',
        categoryId,
        input
      ),


    // فعال یا غیرفعال کردن دسته‌بندی
    setActive: (categoryId, isActive) =>
      ipcRenderer.invoke(
        'categories:set-active',
        categoryId,
        isActive
      ),


    // حذف دسته‌بندی
    delete: (categoryId) =>
      ipcRenderer.invoke(
        'categories:delete',
        categoryId
      ),

  },


  // API مدیریت واحدهای اندازه‌گیری
  units: {

    // دریافت فهرست واحدها
    list: () =>
      ipcRenderer.invoke('units:list'),


    // ایجاد یک واحد
    create: (input) =>
      ipcRenderer.invoke(
        'units:create',
        input
      ),


    // ثبت گروهی واحدها
    createBulk: (inputs) =>
      ipcRenderer.invoke(
        'units:create-bulk',
        inputs
      ),


    // ویرایش اطلاعات واحد
    update: (unitId, input) =>
      ipcRenderer.invoke(
        'units:update',
        unitId,
        input
      ),


    // فعال یا غیرفعال کردن واحد
    setActive: (unitId, isActive) =>
      ipcRenderer.invoke(
        'units:set-active',
        unitId,
        isActive
      ),


    // حذف واحد سفارشی
    delete: (unitId) =>
      ipcRenderer.invoke(
        'units:delete',
        unitId
      ),

  },

  // API تنظیمات قواعد قیمت‌گذاری دسته‌بندی‌ها
  categoryPricing: {
    getSettings: () =>
      ipcRenderer.invoke('category-pricing:get-settings'),
    saveSettings: (input) =>
      ipcRenderer.invoke('category-pricing:save-settings', input),
    listProducts: () =>
      ipcRenderer.invoke('category-pricing:products'),
  },

  // API مدیریت محصولات
  products: {

    // دریافت فهرست محصولات
    list: () =>
      ipcRenderer.invoke('products:list'),


    // دریافت دسته‌بندی‌ها، واحدها و ارزهای فعال
    getFormOptions: () =>
      ipcRenderer.invoke('products:form-options'),


    // ثبت یک محصول
    create: (input) =>
      ipcRenderer.invoke(
        'products:create',
        input
      ),


    // ثبت گروهی محصولات
    createBulk: (inputs) =>
      ipcRenderer.invoke(
        'products:create-bulk',
        inputs
      ),


    // ویرایش محصول
    update: (productId, input) =>
      ipcRenderer.invoke(
        'products:update',
        productId,
        input
      ),

    // ثبت یا تغییر قیمت‌های محصول
    savePrices: (productId, input) =>
      ipcRenderer.invoke(
        'products:prices:save',
        productId,
        input
      ),

    // فعال یا غیرفعال کردن محصول
    setActive: (productId, isActive) =>
      ipcRenderer.invoke(
        'products:set-active',
        productId,
        isActive
      ),

  },


  // API مدیریت فروش و فاکتورها
  sales: {

    // دریافت کالاها، قیمت‌های فروش، موجودی و ارزها
    getFormOptions: (priceAsOf) =>
      ipcRenderer.invoke(
        'sales:form-options',
        priceAsOf
      ),
    // ثبت پیش‌نویس فاکتور فروش
    createDraft: (input) =>
      ipcRenderer.invoke(
        'sales:create-draft',
        input
      ),
    // ثبت نهایی فاکتور فروش
    postDocument: (documentId) =>
      ipcRenderer.invoke(
        'sales:document:post',
        documentId
      ),
    // دریافت فهرست فاکتورهای فروش
    listDocuments: (filters) =>
      ipcRenderer.invoke(
        'sales:documents:list',
        filters
      ),

    // دریافت داده‌های واقعی فروش برای داشبورد اصلی
    getDashboardSummary: (filters) =>
      ipcRenderer.invoke(
        'sales:dashboard:summary:get',
        filters
      ),


    // دریافت جزئیات یک فاکتور فروش
    getDocumentDetails: (documentId) =>
      ipcRenderer.invoke(
        'sales:document:details',
        documentId
      ),
    generatePdf: (documentId) =>
      ipcRenderer.invoke(
        'sales:document:pdf',
        documentId
      ),

  },
  // API مدیریت موجودی انبار
  inventory: {

    // دریافت محصولات، واحدها و ارزهای موردنیاز فرم ورود کالا
    getEntryFormOptions: (documentType) =>
      ipcRenderer.invoke(
        'inventory:entry:form-options',
        documentType
      ),

    // محاسبه زنده مجموع پرداخت و بدهی خرید
    getEntryPaymentSummary: (input) =>
      ipcRenderer.invoke(
        'inventory:entry:payment-summary',
        input
      ),

    // ثبت پیش‌نویس سند ورود کالا
    createEntryDraft: (input) =>
      ipcRenderer.invoke(
        'inventory:entry:create-draft',
        input
      ),
    // ثبت نهایی سند ورود کالا
    postDocument: (documentId) =>
      ipcRenderer.invoke(
        'inventory:document:post',
        documentId
      ),
    // دریافت فهرست اسناد انبار
    listDocuments: (filters) =>
      ipcRenderer.invoke(
        'inventory:documents:list',
        filters
      ),

    // دریافت فهرست موجودی کالاها
    listStock: () =>
      ipcRenderer.invoke(
        'inventory:stock:list'
      ),
  },

  // API محدود و امن بخش مالی و حسابداری
  finance: {
    getOverview: () => ipcRenderer.invoke('finance:overview:get'),
    getDashboardAnalytics: (filters) =>
      ipcRenderer.invoke('finance:dashboard:analytics:get', filters),
    getDashboardData: (filters) =>
      ipcRenderer.invoke('finance:dashboard:data:get', filters),
    getPartyAccountLedger: (filters) =>
      ipcRenderer.invoke('finance:party-ledger:get', filters),
    getMoneyLocationLedger: (filters) =>
      ipcRenderer.invoke('finance:money-location-ledger:get', filters),
    getReports: (filters) => ipcRenderer.invoke('finance:reports:get', filters),
    listAccounts: () => ipcRenderer.invoke('finance:accounts:list'),
    listJournalEntries: (filters) => ipcRenderer.invoke('finance:journal:list', filters),
    reverseJournalEntry: (entryId, reason) => ipcRenderer.invoke('finance:journal:reverse', entryId, reason),
    getAccountLedger: (accountId) => ipcRenderer.invoke('finance:account:ledger', accountId),
    listMoneyLocations: () => ipcRenderer.invoke('finance:money-locations:list'),
    getOptions: () => ipcRenderer.invoke('finance:options:get'),
    createMoneyLocation: (input) => ipcRenderer.invoke('finance:money-location:create', input),
    createAccount: (input) => ipcRenderer.invoke('finance:account:create', input),
    updateAccount: (accountId, input) => ipcRenderer.invoke('finance:account:update', accountId, input),
    createVoucher: (input) => ipcRenderer.invoke('finance:voucher:create', input),
  },
});
