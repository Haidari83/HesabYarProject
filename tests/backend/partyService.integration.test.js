
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import {
  mkdtempSync,
  rmSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import path from 'node:path';

import databaseModule from '../../electron/database.cjs';
import authServiceModule from '../../electron/services/authService.cjs';
import partyServiceModule from '../../electron/services/partyService.cjs';


const { openDatabase } = databaseModule;

const { createInitialAdmin } = authServiceModule;

const {
  createParty,
  getParties,
  getPartyDetails,
  findPartyIdentityMatches,
  setPartyRoleActive,
  setPartyActive,
  getPartyRoleOptions,
  savePartyDetails,
} = partyServiceModule;


let temporaryDirectory;
let database;
let admin;


const adminInput = {

  displayName: 'مدیر آزمون طرف‌حساب',

  username: 'partyadmin',

  password: 'TestPassword123!',

  confirmPassword: 'TestPassword123!',

};


beforeEach(() => {

  temporaryDirectory = mkdtempSync(
    path.join(tmpdir(), 'hesabyar-party-test-')
  );


  database = openDatabase(
    path.join(
      temporaryDirectory,
      'hesabyar-party-test.sqlite'
    )
  );


  // ساخت مدیر آزمایشی برای استفاده در سرویس
  admin = createInitialAdmin(
    database,
    adminInput
  ).user;

});


afterEach(() => {

  if (database) {

    database.close();

    database = null;

  }


  if (temporaryDirectory) {

    rmSync(
      temporaryDirectory,
      {
        recursive: true,
        force: true,
      }
    );

    temporaryDirectory = null;

  }

  admin = null;

});


function createTestParty(overrides = {}) {

  return createParty(
    database,
    admin,
    {

      name: 'علی احمد حیدری',

      partyType: 'person',

      roles: ['customer'],

      contacts: [

        {
          type: 'phone',
          value: '+93 700 123 456',
          isPrimary: true,
        },

      ],

      ...overrides,

    }
  );

}


describe('سرویس طرف‌حساب‌های حساب‌یار', () => {


  it(
    'طرف‌حساب را با کد یکتا، چند نقش و اطلاعات تماس ایجاد می‌کند',
    () => {

      const party = createTestParty({

        roles: [
          'customer',
          'supplier',
        ],

      });


      expect(party).toMatchObject({

        partyCode: 'PTY-000001',

        partyType: 'person',

        name: 'علی احمد حیدری',

        created: true,

      });


      // ترتیب نقش‌ها در خروجی اهمیت ندارد؛ مهم است هر دو نقش فعال باشند.
      const activeRoleCodes = party.roles
        .filter((role) => role.isActive)
        .map((role) => role.code)
        .sort();

      expect(activeRoleCodes).toEqual([
        'customer',
        'supplier',
      ]);


      expect(party.contacts).toEqual(

        expect.arrayContaining([

          expect.objectContaining({

            type: 'phone',

            value: '+93 700 123 456',

            isPrimary: true,

            isActive: true,

          }),

        ])

      );


      const storedContact = database.prepare(`

        SELECT normalized_value

        FROM party_contacts

        WHERE party_id = ?

      `).get(party.id);


      expect(storedContact.normalized_value).toBe(
        '+93700123456'
      );


    }
  );


  it(
    'در تطبیق دقیق نام و شماره تماس، پرونده موجود را خودکار انتخاب می‌کند',
    () => {

      const first = createTestParty();


      const second = createTestParty({

        roles: ['supplier'],

        contacts: [

          {
            type: 'phone',
            value: '+93700123456',
          },

        ],

      });


      // نباید پرونده تکراری ساخته شود.
      expect(second.id).toBe(first.id);

      expect(second.created).toBe(false);

      expect(second.identityDecision).toBe(
        'matched_existing'
      );


      // نقش جدید به همان هویت اضافه می‌شود.
      expect(
        second.roles.some(
          (role) =>
            role.code === 'supplier' &&
            role.isActive
        )
      ).toBe(true);


      const partyCount = database.prepare(`

        SELECT COUNT(*) AS total

        FROM parties

        WHERE party_type <> 'system'
          AND id NOT LIKE 'system-party-%'

      `).get();


      expect(Number(partyCount.total)).toBe(1);


      // تصمیم هویتی باید در تاریخچه ثبت شده باشد.
      const decision = database.prepare(`

        SELECT decision_type, result_party_id

        FROM party_identity_decisions

        ORDER BY created_at DESC

        LIMIT 1

      `).get();


      expect(decision).toMatchObject({

        decision_type: 'matched_existing',

        result_party_id: first.id,

      });


    }
  );
  it(
    'برای دو نوع هویت متفاوت، تطبیق خودکار انجام نمی‌دهد',
    () => {

      // ابتدا یک شرکت با شماره تماس مشخص ایجاد می‌کنیم.
      const company = createTestParty({
        partyType: 'company',
      });


      // اکنون می‌خواهیم شخصی با همان نام و شماره تماس ثبت کنیم.
      const matches = findPartyIdentityMatches(
        database,
        admin,
        {
          name: company.name,

          partyType: 'person',

          contacts: [
            {
              type: 'phone',
              value: '+93 700 123 456',
              isPrimary: true,
            },
          ],
        }
      );


      // شرکت باید به‌عنوان پرونده مشابه شناسایی شود،
      // اما نباید تطبیق خودکار انجام شود.
      expect(matches).toMatchObject({

        recommendedAction: 'contact_conflict',

        requiresDecision: true,

      });


      expect(matches.candidates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: company.id,
            partyType: 'company',
          }),
        ])
      );


      // با تصمیم صریح کاربر، پرونده شخص جداگانه ایجاد می‌شود.
      const person = createParty(
        database,
        admin,
        {

          name: company.name,

          partyType: 'person',

          roles: ['customer'],

          contacts: [
            {
              type: 'phone',
              value: '+93 700 123 456',
              isPrimary: true,
            },
          ],

          identityResolution: {
            action: 'create_new',
          },

        }
      );


      expect(person.created).toBe(true);

      expect(person.partyType).toBe('person');

      expect(person.id).not.toBe(company.id);

      expect(person.identityDecision).toBe('kept_separate');

    }
  );

  it(
    'در تشابه نام بدون شماره تماس، قبل از ایجاد پرونده تصمیم می‌خواهد',
    () => {

      createTestParty();


      expect(() => {

        createParty(
          database,
          admin,
          {

            name: 'علی احمد حیدری',

            partyType: 'person',

            roles: ['customer'],

          }
        );

      }).toThrow(
        'پرونده‌های مشابه پیدا شده‌اند.'
      );


      // پس از تأیید کاربر، پرونده مستقل ساخته می‌شود.
      const second = createParty(
        database,
        admin,
        {

          name: 'علی احمد حیدری',

          partyType: 'person',

          roles: ['customer'],

          identityResolution: {
            action: 'create_new',
          },

        }
      );


      expect(second.created).toBe(true);

      expect(second.identityDecision).toBe(
        'kept_separate'
      );


      const partyCount = database.prepare(`

        SELECT COUNT(*) AS total

        FROM parties

        WHERE party_type = 'person'

      `).get();


      expect(Number(partyCount.total)).toBe(2);


    }
  );


  it(
    'شماره تماس مشترک با نام متفاوت را بدون تصمیم کاربر نمی‌پذیرد',
    () => {

      const first = createTestParty();


      const input = {

        name: 'محمد احمد',

        partyType: 'person',

        roles: ['customer'],

        contacts: [

          {
            type: 'phone',
            value: '+93700123456',
          },

        ],

      };


      expect(() => {

        createParty(
          database,
          admin,
          input
        );

      }).toThrow(
        'پرونده‌های مشابه پیدا شده‌اند.'
      );


      // کاربر صریحاً حفظ دو هویت مستقل را تأیید می‌کند.
      const second = createParty(
        database,
        admin,
        {

          ...input,

          identityResolution: {
            action: 'create_new',
          },

        }
      );


      expect(second.id).not.toBe(first.id);

      expect(second.created).toBe(true);

      expect(second.identityDecision).toBe(
        'kept_separate'
      );


      // شماره می‌تواند در دو پرونده باشد،
      // اما تصمیم کاربر باید ثبت شده باشد.
      const decision = database.prepare(`

        SELECT decision_type

        FROM party_identity_decisions

        WHERE result_party_id = ?

        ORDER BY created_at DESC

        LIMIT 1

      `).get(second.id);


      expect(decision.decision_type).toBe(
        'kept_separate'
      );


    }
  );


  it(
    'پرونده‌ها را بر اساس نام، شماره تماس و نقش جست‌وجو می‌کند',
    () => {

      const party = createTestParty();

      // جست‌وجو بر اساس نام
      const byName = getParties(
        database,
        admin,
        {
          search: 'علی احمد',
        }
      );

      expect(byName.totalCount).toBe(1);
      expect(byName.parties[0].id).toBe(party.id);


      // جست‌وجو با شماره بین‌المللی
      const byInternationalPhone = getParties(
        database,
        admin,
        {
          search: '+93700123456',
        }
      );

      expect(byInternationalPhone.totalCount).toBe(1);

      expect(
        byInternationalPhone.parties[0].id
      ).toBe(party.id);


      // شماره محلی نباید شماره بین‌المللی را پیدا کند.
      const byLocalPhone = getParties(
        database,
        admin,
        {
          search: '۰۹۳۷۰۰۱۲۳۴۵۶',
        }
      );

      expect(byLocalPhone.totalCount).toBe(0);


      // جست‌وجو بر اساس نقش
      const byRole = getParties(
        database,
        admin,
        {
          roleCode: 'customer',
        }
      );

      expect(byRole.parties[0].id).toBe(party.id);


      // بررسی جزئیات پرونده
      const details = getPartyDetails(
        database,
        admin,
        party.id
      );

      expect(details.id).toBe(party.id);
      expect(details.roles.length).toBe(1);

    }
  );

  it(
    'تاریخچه غیرفعال‌سازی و فعال‌سازی مجدد نقش را حفظ می‌کند',
    () => {

      const party = createTestParty();

      const deactivated = setPartyRoleActive(
        database,
        admin,
        party.id,
        'customer',
        false
      );


      expect(

        deactivated.roles.some(
          (role) =>
            role.code === 'customer' &&
            role.isActive
        )

      ).toBe(false);


      const activated = setPartyRoleActive(
        database,
        admin,
        party.id,
        'customer',
        true
      );


      expect(

        activated.roles.some(
          (role) =>
            role.code === 'customer' &&
            role.isActive
        )

      ).toBe(true);


      const assignments = database.prepare(`

        SELECT COUNT(*) AS total

        FROM party_role_assignments

        WHERE party_id = ?
          AND role_code = 'customer'

      `).get(party.id);


      // تخصیص قدیمی حفظ و تخصیص جدید ایجاد شده است.
      expect(Number(assignments.total)).toBe(2);


    }
  );


  it(
    'طرف‌حساب را غیرفعال و دوباره فعال می‌کند',
    () => {

      const party = createTestParty();


      const deactivated = setPartyActive(
        database,
        admin,
        party.id,
        false
      );


      expect(deactivated.isActive).toBe(false);


      const activated = setPartyActive(
        database,
        admin,
        party.id,
        true
      );


      expect(activated.isActive).toBe(true);


      const stored = database.prepare(`

        SELECT
          is_active,
          deactivated_at,
          deactivated_by_user_id

        FROM parties

        WHERE id = ?

      `).get(party.id);


      expect(stored.is_active).toBe(1);

      expect(stored.deactivated_at).toBeNull();

      expect(stored.deactivated_by_user_id).toBeNull();


    }
  );


  it(
    'بررسی تشابه هویتی را برای کاربر فاقد مجوز رد می‌کند',
    () => {

      const restrictedUser = {

        id: 'restricted-party-user',

        username: 'restricted',

        displayName: 'کاربر محدود',

        role: 'user',

      };


      expect(() => {

        findPartyIdentityMatches(
          database,
          restrictedUser,
          {
            name: 'علی احمد',
          }
        );

      }).toThrow(
        'برای انجام این عملیات مجوز لازم را نداری.'
      );


    }
  );
  it(
    'فهرست طرف‌حساب‌ها را بر اساس نقش انتخاب‌شده فیلتر می‌کند',
    () => {

      // طرف‌حساب دارای نقش مشتری
      const customerParty = createTestParty({

        name: 'طرف‌حساب آزمایشی مشتری',

        roles: ['customer'],

        contacts: [
          {
            type: 'phone',
            value: '+93 700 111 111',
            isPrimary: true,
          },
        ],

      });


      // طرف‌حساب دارای نقش تأمین‌کننده
      const supplierParty = createTestParty({

        name: 'طرف‌حساب آزمایشی تأمین‌کننده',

        roles: ['supplier'],

        contacts: [
          {
            type: 'phone',
            value: '+93 700 222 222',
            isPrimary: true,
          },
        ],

      });


      // دریافت فقط طرف‌حساب‌های دارای نقش مشتری
      const customerResult = getParties(
        database,
        admin,
        {
          status: 'all',
          roleCode: 'customer',
          limit: 20,
          offset: 0,
        }
      );


      const customerIds = customerResult.parties.map(
        (party) => party.id
      );


      expect(customerIds).toContain(customerParty.id);

      expect(customerIds).not.toContain(supplierParty.id);


      // دریافت فقط طرف‌حساب‌های دارای نقش تأمین‌کننده
      const supplierResult = getParties(
        database,
        admin,
        {
          status: 'all',
          roleCode: 'supplier',
          limit: 20,
          offset: 0,
        }
      );


      const supplierIds = supplierResult.parties.map(
        (party) => party.id
      );


      expect(supplierIds).toContain(supplierParty.id);

      expect(supplierIds).not.toContain(customerParty.id);

    }
  );
  it(
    'فهرست نقش‌های فعال را از دیتابیس دریافت می‌کند',
    () => {

      const roles = getPartyRoleOptions(
        database,
        admin
      );

      const roleCodes = roles
        .map((role) => role.code)
        .sort();

      expect(roleCodes).toEqual([
        'customer',
        'employee',
        'landlord',
        'loan_borrower',
        'loan_lender',
        'other',
        'service_provider',
        'supplier',
      ]);

      expect(roles.every(
        (role) =>
          typeof role.name === 'string' &&
          role.name.trim().length > 0
      )).toBe(true);

    }
  );


  it(
    'دریافت فهرست نقش‌ها را برای کاربر فاقد مجوز رد می‌کند',
    () => {

      const restrictedUser = {
        id: 'restricted-role-user',
        username: 'restricted',
        displayName: 'کاربر محدود',
        role: 'user',
        permissions: [],
      };

      expect(() => {
        getPartyRoleOptions(
          database,
          restrictedUser
        );
      }).toThrow(
        'برای انجام این عملیات مجوز لازم را نداری.'
      );

    }
  );

  it(
    'تمام تغییرات طرف‌حساب را در یک عملیات ذخیره می‌کند',
    () => {
      const party = createTestParty();

      const oldContact = party.contacts.find(
        (contact) =>
          contact.type === 'phone' &&
          contact.isActive
      );

      const result = savePartyDetails(
        database,
        admin,
        party.id,
        {
          name: 'علی احمد حیدری ویرایش‌شده',

          isActive: true,

          roles: ['supplier'],

          contacts: [
            {
              id: oldContact.id,
              type: 'phone',
              value: '+93 700 987 654',
              label: 'شماره جدید',
              isPrimary: true,
            },
          ],

          deactivateContactIds: [],
        }
      );

      expect(result.name).toBe(
        'علی احمد حیدری ویرایش‌شده'
      );

      expect(
        result.roles.some(
          (role) =>
            role.code === 'customer' &&
            !role.isActive
        )
      ).toBe(true);

      expect(
        result.roles.some(
          (role) =>
            role.code === 'supplier' &&
            role.isActive
        )
      ).toBe(true);

      expect(
        result.contacts.some(
          (contact) =>
            contact.id === oldContact.id &&
            !contact.isActive
        )
      ).toBe(true);

      expect(
        result.contacts.some(
          (contact) =>
            contact.value === '+93 700 987 654' &&
            contact.isActive
        )
      ).toBe(true);

      const logs = database.prepare(`
      SELECT action_key, details_json
      FROM audit_logs
      WHERE entity_id = ?
    `).all(party.id);

      const auditDetails = logs.map((log) => ({
        action: log.action_key,
        details: JSON.parse(log.details_json),
      }));

      expect(
        auditDetails.some(
          (item) =>
            item.details.previousName === 'علی احمد حیدری' &&
            item.details.newName ===
            'علی احمد حیدری ویرایش‌شده'
        )
      ).toBe(true);

      expect(
        auditDetails.some(
          (item) =>
            item.details.previousValue === oldContact.value &&
            item.details.newValue === '+93 700 987 654'
        )
      ).toBe(true);
    }
  );


  it(
    'در صورت شکست یکی از تغییرات، تمام تغییرات را بازمی‌گرداند',
    () => {
      const party = createTestParty();

      const oldContact = party.contacts.find(
        (contact) =>
          contact.type === 'phone' &&
          contact.isActive
      );

      // ایجاد خطای کنترل‌شده هنگام درج نقش جدید
      database.exec(`
      CREATE TRIGGER test_fail_supplier_assignment
      BEFORE INSERT ON party_role_assignments
      WHEN NEW.role_code = 'supplier'
      BEGIN
        SELECT RAISE(
          ABORT,
          'forced role insertion failure'
        );
      END;
    `);

      expect(() => {
        savePartyDetails(
          database,
          admin,
          party.id,
          {
            name: 'نامی که نباید ذخیره شود',

            isActive: true,

            roles: ['supplier'],

            contacts: [
              {
                id: oldContact.id,
                type: 'phone',
                value: '+93 700 987 654',
                label: 'شماره جدید',
                isPrimary: true,
              },
            ],

            deactivateContactIds: [],
          }
        );
      }).toThrow('forced role insertion failure');

      // نام باید به مقدار قبلی برگشته باشد.
      const details = getPartyDetails(
        database,
        admin,
        party.id
      );

      expect(details.name).toBe('علی احمد حیدری');

      // شماره قبلی باید همچنان فعال باشد.
      expect(
        details.contacts.some(
          (contact) =>
            contact.id === oldContact.id &&
            contact.isActive
        )
      ).toBe(true);

      // شماره جدید نباید در دیتابیس باقی مانده باشد.
      expect(
        details.contacts.some(
          (contact) =>
            contact.value === '+93 700 987 654'
        )
      ).toBe(false);

      // نقش قبلی نیز باید فعال باقی مانده باشد.
      expect(
        details.roles.some(
          (role) =>
            role.code === 'customer' &&
            role.isActive
        )
      ).toBe(true);
    }
  );

});
