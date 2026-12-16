
import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';


test(
  'ارتباط امن Renderer، Preload و سرویس طرف‌حساب‌ها',
  async () => {

    test.setTimeout(120000);

    // دیتابیس مستقل برای این آزمون
    const testUserDataPath = await mkdtemp(
      path.join(tmpdir(), 'hesabyar-party-ipc-e2e-')
    );

    let electronApp;

    try {

      // اجرای واقعی Electron با دیتابیس آزمایشی
      electronApp = await electron.launch({
        args: ['.'],
        cwd: process.cwd(),
        env: {
          ...process.env,
          HESABYAR_TEST_MODE: '1',
          HESABYAR_TEST_USER_DATA: testUserDataPath,
        },
        timeout: 60000,
      });

      const page = await electronApp.firstWindow();


      // ========================================
      // ۱. راه‌اندازی اولیه و ورود مدیر
      // ========================================

      await expect(
        page.getByRole(
          'heading',
          { name: 'ایجاد مدیر سیستم' }
        )
      ).toBeVisible({ timeout: 30000 });


      await page.locator('#setup-display-name')
        .fill('مدیر آزمایشی');

      await page.locator('#setup-username')
        .fill('qaadmin');

      await page.locator('#setup-password')
        .fill('TestPassword123!');

      await page.locator('#setup-confirm-password')
        .fill('TestPassword123!');


      await page.getByRole(
        'button',
        { name: 'ایجاد مدیر سیستم' }
      ).click();


      await expect(
        page.getByRole(
          'heading',
          { name: 'مدیر سیستم ایجاد شد' }
        )
      ).toBeVisible();


      await page.getByRole('checkbox').check();

      await page.getByRole(
        'button',
        { name: 'پایان راه‌اندازی' }
      ).click();


      await expect(
        page.getByRole(
          'heading',
          { name: 'خوش آمدید' }
        )
      ).toBeVisible();


      await page.locator('#username').fill('qaadmin');

      await page.locator('#password')
        .fill('TestPassword123!');

      await page.getByRole(
        'button',
        { name: 'ورود به حساب‌یار' }
      ).click();


      await expect(
        page.getByRole(
          'heading',
          { name: 'داشبورد' }
        ).first()
      ).toBeVisible({ timeout: 20000 });


      // ========================================
      // ۲. بررسی API ارائه‌شده توسط Preload
      // ========================================

      const apiMethods = await page.evaluate(() => {

        return Object.keys(
          window.hesabyar.parties
        ).sort();

      });


      expect(apiMethods).toEqual([
        'addContact',
        'create',
        'findIdentityMatches',
        'getDetails',
        'list',
        'listRoles',
        'saveDetails',
        'setActive',
        'setContactActive',
        'setRoleActive',
        'update',
      ]);

      // بررسی دریافت فهرست نقش‌ها از طریق IPC
      const roleOptions = await page.evaluate(async () => {
        return window.hesabyar.parties.listRoles();
      });

      expect(roleOptions.length).toBeGreaterThan(0);

      expect(roleOptions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'customer',
            name: expect.any(String),
          }),
          expect.objectContaining({
            code: 'supplier',
            name: expect.any(String),
          }),
        ])
      );
      // ========================================
      // ۳. آزمون عملیات طرف‌حساب با مدیر
      // ========================================

      const partyResult = await page.evaluate(async () => {

        const api = window.hesabyar.parties;


        // ایجاد طرف‌حساب با دو نقش و یک شماره بین‌المللی
        const created = await api.create({

          name: 'طرف‌حساب آزمایش IPC',

          partyType: 'person',

          roles: [
            'customer',
            'supplier',
          ],

          contacts: [
            {
              type: 'phone',
              value: '+93 700 123 456',
              isPrimary: true,
            },
          ],

        });


        // دریافت فهرست با جست‌وجوی نام
        const listed = await api.list({
          search: 'طرف‌حساب آزمایش IPC',
        });


        // دریافت جزئیات پرونده
        const details = await api.getDetails(
          created.id
        );


        // بررسی تشابه هویتی
        const identityMatches = await api.findIdentityMatches({

          name: 'طرف‌حساب آزمایش IPC',

          contacts: [
            {
              type: 'phone',
              value: '+93 700 123 456',
            },
          ],

        });


        // ویرایش نام طرف‌حساب
        const updated = await api.update(
          created.id,
          {
            name: 'طرف‌حساب ویرایش‌شده IPC',
          }
        );


        // افزودن اطلاعات تماس جدید
        const withEmail = await api.addContact(
          created.id,
          {
            type: 'email',
            value: 'party-ipc@example.test',
            label: 'ایمیل آزمون',
          }
        );


        const emailContact = withEmail.contacts.find(
          (contact) =>
            contact.type === 'email' &&
            contact.value === 'party-ipc@example.test'
        );

        // غیرفعال کردن اطلاعات تماس
        const contactDisabled = await api.setContactActive(
          emailContact.id,
          false
        );


        // تلاش برای فعال‌سازی مجدد همان رکورد باید رد شود.
        const emailReactivationError = await (async () => {

          try {

            await api.setContactActive(
              emailContact.id,
              true
            );

            return '';

          } catch (error) {

            return error.message;

          }

        })();


        // بررسی اینکه رکورد قدیمی همچنان غیرفعال باقی مانده است.
        const detailsAfterContactAttempt = await api.getDetails(
          created.id
        );


        // غیرفعال کردن و فعال کردن نقش تأمین‌کننده
        const roleDisabled = await api.setRoleActive(
          created.id,
          'supplier',
          false
        );

        const roleEnabled = await api.setRoleActive(
          created.id,
          'supplier',
          true
        );


        // غیرفعال کردن و فعال کردن طرف‌حساب
        const partyDisabled = await api.setActive(
          created.id,
          false
        );

        const partyEnabled = await api.setActive(
          created.id,
          true
        );


        // دریافت وضعیت نهایی پرونده
        const finalDetails = await api.getDetails(
          created.id
        );

        // آزمون مسیر جدید ذخیره یکپارچه
        const unifiedSaved = await api.saveDetails(
          created.id,
          {
            name: 'طرف‌حساب ذخیره یکپارچه IPC',

            isActive: true,

            roles: ['customer'],

            contacts: finalDetails.contacts
              .filter((contact) => contact.isActive)
              .map((contact) => ({
                id: contact.id,
                type: contact.type,
                value: contact.value,
                label: contact.label,
                isPrimary: contact.isPrimary,
              })),

            deactivateContactIds: [],
          }
        );

        return {

          partyId: created.id,

          listedCount: listed.totalCount,

          detailsName: details.name,

          initialRoleCount: details.roles.length,

          identityRequiresDecision:
            identityMatches.requiresDecision,

          updatedName: updated.name,

          emailWasAdded: Boolean(emailContact),

          emailWasDeactivated:
            contactDisabled.contacts.find(
              (contact) => contact.id === emailContact.id
            )?.isActive === false,


          emailReactivationWasRejected:
            emailReactivationError.includes(
              'اطلاعات تماس غیرفعال دوباره فعال نمی‌شود'
            ),


          emailRemainedInactive:
            detailsAfterContactAttempt.contacts.find(
              (contact) => contact.id === emailContact.id
            )?.isActive === false,

          roleWasDeactivated:
            roleDisabled.roles.some(
              (role) =>
                role.code === 'supplier' &&
                !role.isActive
            ),

          roleWasReactivated:
            roleEnabled.roles.some(
              (role) =>
                role.code === 'supplier' &&
                role.isActive
            ),

          partyWasDeactivated:
            partyDisabled.isActive === false,

          partyWasReactivated:
            partyEnabled.isActive === true,

          finalPartyName: unifiedSaved.name,

          finalPartyActive: unifiedSaved.isActive,

        };

      });


      expect(partyResult.listedCount).toBe(1);

      expect(partyResult.detailsName)
        .toBe('طرف‌حساب آزمایش IPC');

      expect(partyResult.initialRoleCount).toBe(2);

      expect(partyResult.identityRequiresDecision)
        .toBe(false);

      expect(partyResult.updatedName)
        .toBe('طرف‌حساب ویرایش‌شده IPC');

      expect(partyResult.emailWasAdded).toBe(true);

      expect(partyResult.emailWasDeactivated).toBe(true);

      expect(partyResult.emailReactivationWasRejected).toBe(true);

      expect(partyResult.emailRemainedInactive).toBe(true);
      expect(partyResult.roleWasDeactivated).toBe(true);

      expect(partyResult.roleWasReactivated).toBe(true);

      expect(partyResult.partyWasDeactivated).toBe(true);

      expect(partyResult.partyWasReactivated).toBe(true);

      expect(partyResult.finalPartyName)
        .toBe('طرف‌حساب ذخیره یکپارچه IPC');

      expect(partyResult.finalPartyActive).toBe(true);


      // ========================================
      // ۴. ایجاد کاربر عادی با مجوز محدود
      // ========================================

      const viewer = await page.evaluate(async () => {

        return window.hesabyar.users.create({

          displayName: 'کاربر مشاهده‌گر',

          username: 'ipcviewer',

          password: 'TestPassword123!',

          confirmPassword: 'TestPassword123!',

          role: 'user',

          permissions: [
            'parties.view',
          ],

        });

      });


      expect(viewer.role).toBe('user');

      expect(viewer.permissions).toContain('parties.view');


      // ========================================
      // ۵. آزمون رد درخواست بدون نشست
      // ========================================

      await page.evaluate(async () => {

        await window.hesabyar.auth.logout();

      });


      const noSessionError = await page.evaluate(async () => {

        try {

          await window.hesabyar.parties.list();

          return '';

        } catch (error) {

          return error.message;

        }

      });


      expect(noSessionError).toContain(
        'ابتدا باید وارد حساب‌یار شوی'
      );


      // ========================================
      // ۶. ورود کاربر فاقد مجوز ایجاد
      // ========================================

      const loginResult = await page.evaluate(async () => {

        return window.hesabyar.auth.login({

          username: 'ipcviewer',

          method: 'password',

          password: 'TestPassword123!',

        });

      });


      expect(loginResult.success).toBe(true);


      // کاربر دارای مجوز مشاهده باید بتواند فهرست را دریافت کند.
      const viewerList = await page.evaluate(async () => {

        return window.hesabyar.parties.list({
          search: 'طرف‌حساب ذخیره یکپارچه IPC',
        });

      });


      expect(viewerList.totalCount).toBe(1);


      // اما نباید بتواند طرف‌حساب جدید بسازد.
      const createDeniedMessage = await page.evaluate(async () => {

        try {

          await window.hesabyar.parties.create({

            name: 'نباید ساخته شود',

            partyType: 'person',

            roles: ['customer'],

          });

          return '';

        } catch (error) {

          return error.message;

        }

      });


      expect(createDeniedMessage).toContain(
        'برای انجام این عملیات مجوز لازم را نداری.'
      );


    } finally {

      // بستن Electron
      if (electronApp) {
        await electronApp.close();
      }

      // حذف فقط دیتابیس آزمایشی ساخته‌شده توسط همین آزمون
      await rm(
        testUserDataPath,
        {
          recursive: true,
          force: true,
        }
      );

    }

  }
);
