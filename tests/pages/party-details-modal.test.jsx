// @vitest-environment jsdom

import {
  afterEach,
  beforeEach,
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

  roleOptions: [
    {
      code: 'customer',
      name: 'مشتری',
    },
    {
      code: 'supplier',
      name: 'تأمین‌کننده',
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

const adminUser = {
  id: 'admin-1',
  username: 'admin',
  displayName: 'مدیر آزمون',
  role: 'admin',
  permissions: [],
};

let bridge;

afterEach(() => {
  cleanup();
  delete window.hesabyar;
});


describe('فرم یکپارچه ویرایش طرف‌حساب', () => {
  beforeEach(() => {
    bridge = {
      parties: {
        getDetails: vi.fn().mockResolvedValue(party),

        saveDetails: vi.fn().mockResolvedValue(party),
      },
    };

    Object.defineProperty(window, 'hesabyar', {
      configurable: true,
      writable: true,
      value: bridge,
    });
  });


  it(
    'هنگام بازشدن فقط اطلاعات اولیه را دریافت می‌کند',
    async () => {
      render(
        <PartyDetailsModal
          partyId="party-1"
          currentUser={adminUser}
          onClose={vi.fn()}
        />
      );

      expect(
        await screen.findByRole('heading', {
          name: 'شرکت آزمایشی',
          level: 2,
        })
      ).toBeInTheDocument();

      expect(
        bridge.parties.getDetails
      ).toHaveBeenCalledTimes(1);

      expect(
        bridge.parties.saveDetails
      ).not.toHaveBeenCalled();
    }
  );


  it(
    'با تغییر فیلدها هیچ درخواستی به بک‌اند نمی‌فرستد',
    async () => {
      const user = userEvent.setup();

      render(
        <PartyDetailsModal
          partyId="party-1"
          currentUser={adminUser}
          onClose={vi.fn()}
        />
      );

      const nameInput = await screen.findByLabelText(
        'نام طرف‌حساب'
      );

      await user.clear(nameInput);

      await user.type(
        nameInput,
        'شرکت ویرایش‌شده'
      );

      expect(
        bridge.parties.saveDetails
      ).not.toHaveBeenCalled();
    }
  );


  it(
    'با بستن فرم، تغییرات ذخیره‌نشده را ارسال نمی‌کند',
    async () => {
      const user = userEvent.setup();

      const onClose = vi.fn();

      render(
        <PartyDetailsModal
          partyId="party-1"
          currentUser={adminUser}
          onClose={onClose}
        />
      );

      const nameInput = await screen.findByLabelText(
        'نام طرف‌حساب'
      );

      await user.clear(nameInput);

      await user.type(
        nameInput,
        'نام ذخیره‌نشده'
      );

      await user.click(
        screen.getByRole('button', {
          name: 'بستن پنجره',
        })
      );

      expect(onClose).toHaveBeenCalledTimes(1);

      expect(
        bridge.parties.saveDetails
      ).not.toHaveBeenCalled();
    }
  );


  it(
    'فقط با کلیک روی ذخیره، تمام تغییرات را یکجا ارسال می‌کند',
    async () => {
      const user = userEvent.setup();

      const onClose = vi.fn();
      const onChanged = vi.fn();

      const updatedParty = {
        ...party,
        name: 'شرکت ویرایش‌شده',
      };

      bridge.parties.saveDetails.mockResolvedValue(
        updatedParty
      );

      render(
        <PartyDetailsModal
          partyId="party-1"
          currentUser={adminUser}
          onClose={onClose}
          onChanged={onChanged}
        />
      );

      const nameInput = await screen.findByLabelText(
        'نام طرف‌حساب'
      );

      await user.clear(nameInput);

      await user.type(
        nameInput,
        'شرکت ویرایش‌شده'
      );

      expect(
        bridge.parties.saveDetails
      ).not.toHaveBeenCalled();

      await user.click(
        screen.getByRole('button', {
          name: 'ذخیره تغییرات',
        })
      );

      expect(
        bridge.parties.saveDetails
      ).toHaveBeenCalledTimes(1);

      expect(
        bridge.parties.saveDetails
      ).toHaveBeenCalledWith(
        'party-1',
        expect.objectContaining({
          name: 'شرکت ویرایش‌شده',
          isActive: true,
          roles: ['supplier'],
          deactivateContactIds: [],
        })
      );

      expect(onChanged).toHaveBeenCalledTimes(1);

      expect(onClose).toHaveBeenCalledTimes(1);
    }
  );
});