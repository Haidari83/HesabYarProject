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
} from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import PartyDetailsModal from '../../src/pages/Parties/PartyDetailsModal.jsx';


afterEach(() => {
  cleanup();
  delete window.hesabyar;
});


describe('پنجره جزئیات طرف‌حساب', () => {

  it(
    'جزئیات پرونده را از Backend دریافت و نمایش می‌دهد',
    async () => {

      const user = userEvent.setup();

      const party = {

        id: 'party-1',

        partyCode: 'PTY-000001',

        partyType: 'company',

        name: 'شرکت آزمایشی',

        isActive: true,

        roles: [
          {
            id: 'role-1',
            code: 'supplier',
            name: 'تأمین‌کننده',
            isActive: true,
          },
        ],

        contacts: [
          {
            id: 'contact-1',
            type: 'phone',
            value: '+93700123456',
            label: 'دفتر مرکزی',
            isPrimary: true,
            isActive: true,
          },
        ],

      };


      const getDetails = vi.fn()
        .mockResolvedValue(party);


      Object.defineProperty(window, 'hesabyar', {

        configurable: true,

        writable: true,

        value: {
          parties: {
            getDetails,
          },
        },

      });


      const onClose = vi.fn();


      render(
        <PartyDetailsModal
          partyId="party-1"
          onClose={onClose}
        />
      );


      // انتظار برای دریافت و نمایش عنوان پنجره جزئیات
      expect(
        await screen.findByRole('heading', {
          name: 'شرکت آزمایشی',
          level: 2,
        })
      ).toBeInTheDocument();


      expect(getDetails).toHaveBeenCalledWith(
        'party-1'
      );


      // بررسی اطلاعات اصلی
      expect(
        screen.getByText('PTY-000001')
      ).toBeInTheDocument();


      expect(
        screen.getByText('شرکت')
      ).toBeInTheDocument();


      // بررسی نقش
      expect(
        screen.getByText('تأمین‌کننده')
      ).toBeInTheDocument();


      // بررسی اطلاعات تماس
      expect(
        screen.getByText('+93700123456')
      ).toBeInTheDocument();


      expect(
        screen.getByText('دفتر مرکزی')
      ).toBeInTheDocument();


      // بررسی بسته‌شدن پنجره
      await user.click(
        screen.getByRole('button', {
          name: 'بستن',
        })
      );


      expect(onClose).toHaveBeenCalledTimes(1);

    }
  );

});