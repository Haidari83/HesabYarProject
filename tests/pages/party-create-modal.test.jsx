
// @vitest-environment jsdom

import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  cleanup,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import PartyCreateModal from '../../src/pages/Parties/PartyCreateModal.jsx';


afterEach(() => {
  cleanup();
  delete window.hesabyar;
});


describe('فرم ایجاد طرف‌حساب', () => {

  it(
    'نوع هویت را در بررسی تشابه ارسال می‌کند و پرونده ناسازگار را خودکار انتخاب نمی‌کند',
    async () => {

      const user = userEvent.setup();

      const identityResult = {

        candidates: [
          {
            id: 'company-1',
            partyCode: 'PTY-000001',
            name: 'شرکت سپهر',
            partyType: 'company',
            reasons: [
              'exact_name',
              'contact_match',
            ],
          },
        ],

        requiresDecision: true,

        recommendedAction: 'contact_conflict',

      };


      const createdParty = {
        id: 'person-1',
        name: 'شرکت سپهر',
        partyType: 'person',
        created: true,
      };


      const bridge = {

        parties: {

          listRoles: vi.fn().mockResolvedValue([]),

          findIdentityMatches: vi.fn()
            .mockResolvedValue(identityResult),

          create: vi.fn()
            .mockResolvedValue(createdParty),

        },

      };


      Object.defineProperty(window, 'hesabyar', {

        configurable: true,

        writable: true,

        value: bridge,

      });


      const onCreated = vi.fn();


      render(
        <PartyCreateModal
          onClose={vi.fn()}
          onCreated={onCreated}
        />
      );


      // منتظر می‌مانیم دریافت نقش‌ها پایان یابد.
      await screen.findByText(
        'هیچ نقش فعالی برای انتخاب وجود ندارد.'
      );


      // اطلاعات شخص را وارد می‌کنیم.
      await user.type(
        screen.getByRole('textbox', {
          name: 'نام طرف‌حساب',
        }),
        'شرکت سپهر'
      );


      await user.type(
        screen.getByRole('textbox', {
          name: 'شماره تماس',
        }),
        '+93 700 123 456'
      );


      // بررسی تشابه هویتی
      await user.click(
        screen.getByRole('button', {
          name: 'بررسی تشابه و ادامه',
        })
      );


      await waitFor(() => {

        expect(
          bridge.parties.findIdentityMatches
        ).toHaveBeenCalledWith({

          name: 'شرکت سپهر',

          partyType: 'person',

          contacts: [
            {
              type: 'phone',
              value: '+93 700 123 456',
              label: '',
              isPrimary: true,
            },
          ],

        });

      });


      // ورود به مرحله بررسی نتیجه
      expect(
        await screen.findByText('بررسی تشابه هویتی')
      ).toBeInTheDocument();


      // شرکت نباید به‌عنوان شخص قابل انتخاب باشد.
      expect(
        screen.getByDisplayValue('existing:company-1')
      ).toBeDisabled();


      // ایجاد پرونده مستقل باید به‌صورت پیش‌فرض انتخاب شود.
      expect(
        screen.getByDisplayValue('create_new')
      ).toBeChecked();


      // تأیید و ثبت پرونده مستقل
      await user.click(
        screen.getByRole('button', {
          name: 'تأیید و ثبت',
        })
      );


      await waitFor(() => {

        expect(
          bridge.parties.create
        ).toHaveBeenCalledWith({

          name: 'شرکت سپهر',

          partyType: 'person',

          pricingGroup: 'retail',

          roles: [],

          contacts: [
            {
              type: 'phone',
              value: '+93 700 123 456',
              label: '',
              isPrimary: true,
            },
          ],

          identityResolution: {
            action: 'create_new',
          },

        });


        expect(onCreated).toHaveBeenCalledWith(
          createdParty
        );

      });

    }
  );

});
