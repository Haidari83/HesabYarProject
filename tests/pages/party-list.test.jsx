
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
  act,
  cleanup,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import PartyList from '../../src/pages/Parties/PartyList.jsx';


// مدیر آزمایشی
const adminUser = {
  id: 'admin-test',
  username: 'qaadmin',
  displayName: 'مدیر آزمایشی',
  role: 'admin',
  permissions: [],
};


// ساخت طرف‌حساب آزمایشی
function createParty(index) {

  return {

    id: `party-${index}`,

    partyCode: `PTY-${String(index).padStart(6, '0')}`,

    partyType: 'person',

    name: `طرف‌حساب ${index}`,

    isActive: true,

    roles: [
      {
        id: `assignment-${index}`,
        code: 'customer',
        name: 'مشتری',
        isActive: true,
      },
    ],

    contacts: [],

  };

}


// ساخت پاسخ فهرست
function createListResult(
  parties,
  totalCount,
  offset = 0
) {

  return {
    parties,
    totalCount,
    limit: 20,
    offset,
  };

}


// شبیه‌سازی IntersectionObserver
let activeIntersectionObserver = null;


class MockIntersectionObserver {

  constructor(callback, options) {

    this.callback = callback;

    this.options = options;

    this.target = null;

    activeIntersectionObserver = this;

  }


  observe(target) {
    this.target = target;
  }


  disconnect() { }


  trigger() {

    this.callback([
      {
        isIntersecting: true,
        target: this.target,
      },
    ]);

  }

}


let bridge;


beforeEach(() => {

  activeIntersectionObserver = null;

  vi.stubGlobal(
    'IntersectionObserver',
    MockIntersectionObserver
  );


  bridge = {

    parties: {

      list: vi.fn().mockResolvedValue(
        createListResult(
          [createParty(1)],
          1
        )
      ),

      listRoles: vi.fn().mockResolvedValue([

        {
          code: 'customer',
          name: 'مشتری',
        },

        {
          code: 'supplier',
          name: 'تأمین‌کننده',
        },

      ]),

    },

  };


  Object.defineProperty(window, 'hesabyar', {

    configurable: true,

    writable: true,

    value: bridge,

  });

});


afterEach(() => {

  cleanup();

  delete window.hesabyar;

  vi.unstubAllGlobals();

});


describe('فهرست طرف‌حساب‌ها', () => {


  it(
    'فهرست اولیه را با اندازه درخواست ۲۰ دریافت می‌کند',
    async () => {

      render(
        <PartyList currentUser={adminUser} />
      );


      expect(
        await screen.findByText('طرف‌حساب 1')
      ).toBeInTheDocument();


      expect(
        bridge.parties.list
      ).toHaveBeenCalledWith({

        search: '',

        status: 'active',

        roleCode: null,

        limit: 20,

        offset: 0,

      });


      expect(
        bridge.parties.listRoles
      ).toHaveBeenCalledTimes(1);

    }
  );


  it(
    'با انتخاب نقش، فهرست را بر اساس همان نقش دریافت می‌کند',
    async () => {

      const user = userEvent.setup();


      bridge.parties.list.mockImplementation(
        async (filters) => {

          const index =
            filters.roleCode === 'supplier'
              ? 2
              : 1;

          return createListResult(
            [createParty(index)],
            1
          );

        }
      );


      render(
        <PartyList currentUser={adminUser} />
      );


      // منتظر دریافت نخستین فهرست
      expect(
        await screen.findByText('طرف‌حساب 1')
      ).toBeInTheDocument();


      const roleSelect = screen.getByRole('button', {
        name: 'فیلتر نقش طرف‌حساب‌ها',
      });


      await waitFor(() => {
        expect(roleSelect).not.toBeDisabled();
      });


      // بازکردن انتخاب‌گر نقش
      await user.click(roleSelect);


      // انتخاب تأمین‌کننده
      await user.click(
        screen.getByRole('option', {
          name: 'تأمین‌کننده',
        })
      );


      // انتظار برای دریافت فهرست جدید
      expect(
        await screen.findByText('طرف‌حساب 2')
      ).toBeInTheDocument();


      await waitFor(() => {

        expect(
          bridge.parties.list
        ).toHaveBeenLastCalledWith({

          search: '',

          status: 'active',

          roleCode: 'supplier',

          limit: 20,

          offset: 0,

        });

      });

    }
  );


  it(
    'با نزدیک‌شدن به انتهای فهرست، ۲۰ رکورد بعدی را دریافت می‌کند',
    async () => {

      const firstPage = Array.from(
        { length: 20 },
        (_, index) => createParty(index + 1)
      );


      bridge.parties.list.mockImplementation(
        async ({ offset }) => {

          return createListResult(

            offset === 0
              ? firstPage
              : [createParty(21)],

            21,

            offset

          );

        }
      );


      render(
        <PartyList currentUser={adminUser} />
      );


      // منتظر دریافت صفحه نخست
      expect(
        await screen.findByText('طرف‌حساب 20')
      ).toBeInTheDocument();


      // منتظر آماده‌شدن نشانگر اسکرول
      await waitFor(() => {

        expect(
          activeIntersectionObserver
        ).not.toBeNull();

        expect(
          activeIntersectionObserver.target
        ).not.toBeNull();

      });

      // IntersectionObserver باید به‌طور صریح فعال شود؛ صرف observe کردن، رویداد را تولید نمی‌کند.
      await act(async () => {
        activeIntersectionObserver.trigger();
      });

      // رکورد بیست‌ویکم باید به انتهای فهرست اضافه شود.
      expect(
        await screen.findByText('طرف‌حساب 21')
      ).toBeInTheDocument();


      expect(
        bridge.parties.list
      ).toHaveBeenLastCalledWith({

        search: '',

        status: 'active',

        roleCode: null,

        limit: 20,

        offset: 20,

      });

    }
  );


});
