const crypto = require('node:crypto');

const {
  assertPermission,
} = require('./authorizationService.cjs');

const CONTACT_TYPES = new Set([
  'phone',
  'email',
  'address',
  'other',
]);

const MAX_CONTACTS_PER_REQUEST = 20;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

/* =========================================
   ۱. نرمال‌سازی متن فارسی و عربی
========================================= */

function normalizePartyText(value) {

  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[٠-٩]/g, (digit) =>
      String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))
    )
    .replace(/[۰-۹]/g, (digit) =>
      String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))
    )
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u200c\u200d]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

}


/* =========================================
   ۲. نرمال‌سازی اطلاعات تماس
========================================= */

function normalizePartyContact(type, value) {

  if (!CONTACT_TYPES.has(type)) {
    throw new Error('نوع اطلاعات تماس معتبر نیست.');
  }

  const originalValue =
    typeof value === 'string'
      ? value.trim()
      : '';

  if (!originalValue || originalValue.length > 100) {
    throw new Error('مقدار اطلاعات تماس معتبر نیست.');
  }

  if (type === 'phone') {

    const asciiDigits = originalValue
      .replace(/[۰-۹٠-٩]/g, (digit) => {
        const persian = '۰۱۲۳۴۵۶۷۸۹';
        const arabic = '٠١٢٣٤٥٦٧٨٩';

        const persianIndex = persian.indexOf(digit);

        if (persianIndex >= 0) {
          return String(persianIndex);
        }

        return String(arabic.indexOf(digit));
      });

    const normalized = asciiDigits
      .replace(/[^\d+]/g, '')
      .replace(/(?!^)\+/g, '');

    if (!/\+?\d{5,20}/.test(normalized)) {
      throw new Error('شماره تماس معتبر نیست.');
    }

    return normalized;

  }

  if (type === 'email') {

    const normalized = originalValue.toLowerCase();

    if (
      normalized.length > 200 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
      throw new Error('نشانی ایمیل معتبر نیست.');
    }

    return normalized;

  }

  return normalizePartyText(originalValue);

}


/* =========================================
   ۳. اعتبارسنجی اطلاعات تماس
========================================= */

function validatePartyContacts(input) {

  const contacts = input ?? [];

  if (!Array.isArray(contacts)) {
    throw new Error('فهرست اطلاعات تماس معتبر نیست.');
  }

  if (contacts.length > MAX_CONTACTS_PER_REQUEST) {
    throw new Error(
      `در هر درخواست حداکثر ${MAX_CONTACTS_PER_REQUEST} اطلاعات تماس مجاز است.`
    );
  }

  const result = [];

  const uniqueContacts = new Set();
  const primaryTypes = new Set();

  for (const item of contacts) {

    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item)
    ) {
      throw new Error('یکی از اطلاعات تماس معتبر نیست.');
    }

    const type = item.type;

    if (!CONTACT_TYPES.has(type)) {
      throw new Error('نوع اطلاعات تماس معتبر نیست.');
    }

    const value =
      typeof item.value === 'string'
        ? item.value.trim()
        : '';

    const normalizedValue = normalizePartyContact(
      type,
      value
    );

    const uniqueKey = `${type}:${normalizedValue}`;

    if (uniqueContacts.has(uniqueKey)) {
      throw new Error(
        'یک اطلاعات تماس در فهرست ارسالی تکرار شده است.'
      );
    }

    uniqueContacts.add(uniqueKey);

    const label =
      typeof item.label === 'string'
        ? item.label.trim()
        : '';

    if (label.length > 80) {
      throw new Error('عنوان اطلاعات تماس بیش از حد طولانی است.');
    }

    const isPrimary = item.isPrimary === true;

    if (isPrimary && primaryTypes.has(type)) {
      throw new Error(
        'برای هر نوع اطلاعات تماس فقط یک مورد اصلی مجاز است.'
      );
    }

    if (isPrimary) {
      primaryTypes.add(type);
    }

    result.push({
      type,
      value,
      normalizedValue,
      label,
      isPrimary,
    });

  }

  return result;

}


/* =========================================
   ۴. اعتبارسنجی نقش‌ها
========================================= */

function validatePartyRoles(input) {

  const roles = input ?? [];

  if (!Array.isArray(roles)) {
    throw new Error('فهرست نقش‌های طرف‌حساب معتبر نیست.');
  }

  const uniqueRoles = [...new Set(roles)];

  if (uniqueRoles.length !== roles.length) {
    throw new Error('یک نقش در فهرست ارسالی تکرار شده است.');
  }

  for (const role of uniqueRoles) {

    if (
      typeof role !== 'string' ||
      !/^[a-z_]{2,40}$/.test(role)
    ) {
      throw new Error('یکی از نقش‌های انتخاب‌شده معتبر نیست.');
    }

  }

  return uniqueRoles;

}


/* =========================================
   ۵. اعتبارسنجی اطلاعات اصلی طرف‌حساب
========================================= */

function validatePartyInput(input) {

  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new Error('اطلاعات طرف‌حساب معتبر نیست.');
  }

  const name =
    typeof input.name === 'string'
      ? input.name.trim()
      : '';

  if (!name || name.length > 150) {
    throw new Error(
      'نام طرف‌حساب باید بین ۱ تا ۱۵۰ نویسه باشد.'
    );
  }

  const normalizedName = normalizePartyText(name);

  if (!normalizedName) {
    throw new Error('نام طرف‌حساب معتبر نیست.');
  }

  const partyType = input.partyType;

  if (!['person', 'company'].includes(partyType)) {
    throw new Error(
      'نوع طرف‌حساب باید شخص یا شرکت باشد.'
    );
  }

  const pricingGroup = input.pricingGroup ?? 'retail';
  if (!['retail', 'wholesale', 'partner'].includes(pricingGroup)) {
    throw new Error('گروه قیمت‌گذاری مشتری معتبر نیست.');
  }

  return {
    name,
    normalizedName,
    partyType,
    pricingGroup,
    roles: validatePartyRoles(input.roles),
    contacts: validatePartyContacts(input.contacts),
  };

}


/* =========================================
   ۶. ثبت تاریخچه حسابرسی
========================================= */

function writePartyAudit(
  database,
  actor,
  actionKey,
  partyId,
  details,
  createdAt
) {

  database.prepare(`

    INSERT INTO audit_logs (

      id,

      actor_user_id,
      actor_username,
      actor_display_name,

      action_key,
      entity_type,
      entity_id,

      details_json,
      created_at

    )

    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)

  `).run(

    crypto.randomUUID(),

    actor.id,
    actor.username,
    actor.displayName,

    actionKey,
    'party',
    partyId,

    JSON.stringify(details),

    createdAt

  );

}


/* =========================================
   ۷. ثبت تصمیم شناسایی هویت
========================================= */

function writePartyIdentityDecision(
  database,
  actor,
  input,
  candidatePartyIds,
  decisionType,
  resultPartyId,
  notes,
  createdAt
) {

  const firstContact = input.contacts[0] ?? null;

  database.prepare(`

    INSERT INTO party_identity_decisions (

      id,

      input_name_snapshot,
      normalized_input_name,

      input_contact_type,
      input_contact_value_snapshot,
      normalized_input_contact,

      candidate_party_ids_json,

      decision_type,
      result_party_id,

      notes,

      created_at,
      created_by_user_id

    )

    VALUES (

      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?

    )

  `).run(

    crypto.randomUUID(),

    input.name,
    input.normalizedName,

    firstContact?.type ?? null,
    firstContact?.value ?? null,
    firstContact?.normalizedValue ?? null,

    JSON.stringify(candidatePartyIds),

    decisionType,
    resultPartyId,

    notes || null,

    createdAt,
    actor.id

  );

}


/* =========================================
   ۸. دریافت اطلاعات نقش‌های یک طرف‌حساب
========================================= */

function getPartyRoles(database, partyId) {

  const rows = database.prepare(`

    SELECT

      assignment.id,
      assignment.role_code,
      role.role_name,
      assignment.is_active,
      assignment.created_at,
      assignment.deactivated_at

    FROM party_role_assignments AS assignment

    JOIN party_roles AS role
      ON role.role_code = assignment.role_code

    WHERE assignment.party_id = ?

    ORDER BY
      assignment.is_active DESC,
      role.role_name ASC

  `).all(partyId);

  return rows.map((row) => ({

    id: row.id,

    code: row.role_code,

    name: row.role_name,

    isActive: Boolean(row.is_active),

    createdAt: row.created_at,

    deactivatedAt: row.deactivated_at,

  }));

}


/* =========================================
   ۹. دریافت اطلاعات تماس یک طرف‌حساب
========================================= */

function getPartyContacts(database, partyId) {

  const rows = database.prepare(`

    SELECT

      id,
      contact_type,
      contact_value,
      label,
      is_primary,
      is_active,
      created_at,
      deactivated_at

    FROM party_contacts

    WHERE party_id = ?

    ORDER BY
      is_active DESC,
      is_primary DESC,
      created_at ASC

  `).all(partyId);

  return rows.map((row) => ({

    id: row.id,

    type: row.contact_type,

    value: row.contact_value,

    label: row.label || '',

    isPrimary: Boolean(row.is_primary),

    isActive: Boolean(row.is_active),

    createdAt: row.created_at,

    deactivatedAt: row.deactivated_at,

  }));

}


/* =========================================
   ۱۰. تبدیل رکورد دیتابیس به خروجی سرویس
========================================= */

function formatParty(database, row) {

  if (!row) {
    return null;
  }

  return {

    id: row.id,

    partyCode: row.party_code,

    partyType: row.party_type,

    name: row.name,

    pricingGroup: row.pricing_group || 'retail',

    isActive: Boolean(row.is_active),

    createdAt: row.created_at,

    createdByUserId: row.created_by_user_id,

    updatedAt: row.updated_at,

    updatedByUserId: row.updated_by_user_id,

    deactivatedAt: row.deactivated_at,

    deactivatedByUserId: row.deactivated_by_user_id,

    roles: getPartyRoles(database, row.id),

    contacts: getPartyContacts(database, row.id),

  };

}


/* =========================================
   ۱۱. دریافت یک طرف‌حساب با شناسه
========================================= */

function selectPartyById(database, partyId) {

  const row = database.prepare(`

    SELECT *

    FROM parties

    WHERE id = ?

    LIMIT 1

  `).get(partyId);

  return formatParty(database, row);

}


/* =========================================
   ۱۲. یافتن صاحبان یک اطلاعات تماس
========================================= */

function findContactOwners(
  database,
  contactType,
  normalizedValue
) {

  return database.prepare(`

    SELECT DISTINCT

      party.id,
      party.party_code,
      party.name,
      party.normalized_name,
      party.party_type

    FROM party_contacts AS contact

    JOIN parties AS party
      ON party.id = contact.party_id

    WHERE contact.contact_type = ?
      AND contact.normalized_value = ?
      AND contact.is_active = 1
      AND party.is_active = 1

    ORDER BY party.name ASC

  `).all(
    contactType,
    normalizedValue
  );

}


/* =========================================
   ۱۳. جست‌وجوی پرونده‌های مشابه
========================================= */

function findPartyIdentityMatchesInternal(
  database,
  name,
  normalizedName,
  contacts,
  partyType = null
) {

  const candidateMap = new Map();

  function addCandidate(row, reason) {

    if (!candidateMap.has(row.id)) {

      candidateMap.set(row.id, {

        id: row.id,

        partyCode: row.party_code,

        name: row.name,

        partyType: row.party_type,

        reasons: [],

      });

    }

    const candidate = candidateMap.get(row.id);

    if (!candidate.reasons.includes(reason)) {
      candidate.reasons.push(reason);
    }

  }


  // جست‌وجوی نام یکسان یا دارای عبارت مشترک
  const nameRows = database.prepare(`

    SELECT

      id,
      party_code,
      name,
      normalized_name,
      party_type

    FROM parties

    WHERE is_active = 1
      AND party_type <> 'system'

      AND (

        normalized_name = ?

        OR instr(normalized_name, ?) > 0

        OR instr(?, normalized_name) > 0

      )

    ORDER BY

      CASE
        WHEN normalized_name = ? THEN 0
        ELSE 1
      END,

      name COLLATE NOCASE ASC

    LIMIT 50

  `).all(

    normalizedName,
    normalizedName,
    normalizedName,
    normalizedName

  );


  for (const row of nameRows) {

    const reason =
      row.normalized_name === normalizedName
        ? 'exact_name'
        : 'similar_name';

    addCandidate(row, reason);

  }


  // بررسی شماره‌ها و سایر اطلاعات تماس
  const contactMatches = [];

  for (const contact of contacts) {

    const owners = findContactOwners(
      database,
      contact.type,
      contact.normalizedValue
    );

    for (const owner of owners) {
      addCandidate(owner, 'contact_match');
    }

    contactMatches.push({

      type: contact.type,

      value: contact.value,

      normalizedValue: contact.normalizedValue,

      parties: owners.map((owner) => ({

        id: owner.id,

        partyCode: owner.party_code,

        name: owner.name,

      })),

    });

  }


  const candidates = [...candidateMap.values()];

  const exactNameMatches = candidates.filter(
    (candidate) => {

      return candidate.reasons.includes('exact_name');

    }
  );

  const similarNameMatches = candidates.filter(
    (candidate) => {

      return candidate.reasons.includes('similar_name');

    }
  );


  const contactOwnerIds = [

    ...new Set(

      contactMatches.flatMap((contact) =>

        contact.parties.map((party) => party.id)

      )

    ),

  ];


  // تطبیق خودکار فقط با نام دقیق و تماس متعلق به همان هویت
  const autoMatchedPartyId =

    exactNameMatches.length === 1 &&

      (
        !partyType ||
        exactNameMatches[0].partyType === partyType
      ) &&

      contacts.length > 0 &&

      contactOwnerIds.length === 1 &&

      contactOwnerIds[0] === exactNameMatches[0].id

      ? exactNameMatches[0].id

      : null;


  let recommendedAction = 'create_new';

  if (autoMatchedPartyId) {

    recommendedAction = 'auto_select_existing';

  } else if (

    contactOwnerIds.length > 0 &&

    exactNameMatches.length > 0

  ) {

    recommendedAction = 'contact_conflict';

  } else if (candidates.length > 0) {

    recommendedAction = 'user_decision';

  }


  return {

    candidates,

    exactNameMatches,

    similarNameMatches,

    contactMatches,

    candidatePartyIds: candidates.map(
      (candidate) => candidate.id
    ),

    autoMatchedPartyId,

    recommendedAction,

  };

}


/* =========================================
   ۱۴. جست‌وجوی تشابه هویتی برای فرم
========================================= */

function findPartyIdentityMatches(
  database,
  actor,
  input
) {

  assertPermission(
    database,
    actor,
    'parties.create'
  );

  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new Error('اطلاعات جست‌وجوی طرف‌حساب معتبر نیست.');
  }

  const name =
    typeof input.name === 'string'
      ? input.name.trim()
      : '';

  if (!name) {
    throw new Error('نام طرف‌حساب را وارد کنید.');
  }

  const normalizedName = normalizePartyText(name);

  const contacts = validatePartyContacts(
    input.contacts
  );
  const partyType = input.partyType ?? null;

  if (
    partyType !== null &&
    !['person', 'company'].includes(partyType)
  ) {
    throw new Error(
      'نوع هویت طرف‌حساب معتبر نیست.'
    );
  }
  const matches = findPartyIdentityMatchesInternal(
    database,
    name,
    normalizedName,
    contacts,
    partyType
  );

  return {

    candidates: matches.candidates,

    exactNameMatches: matches.exactNameMatches,

    similarNameMatches: matches.similarNameMatches,

    contactMatches: matches.contactMatches,

    recommendedAction: matches.recommendedAction,

    requiresDecision:
      matches.candidatePartyIds.length > 0 &&
      !matches.autoMatchedPartyId,

  };

}


/* =========================================
   ۱۵. افزودن نقش‌های طرف‌حساب
========================================= */

function addPartyRoles(
  database,
  actor,
  partyId,
  roleCodes,
  createdAt
) {

  const findRole = database.prepare(`

    SELECT role_code

    FROM party_roles

    WHERE role_code = ?
      AND is_active = 1

    LIMIT 1

  `);


  const findAssignment = database.prepare(`

    SELECT id

    FROM party_role_assignments

    WHERE party_id = ?
      AND role_code = ?
      AND is_active = 1

    LIMIT 1

  `);


  const insertAssignment = database.prepare(`

    INSERT INTO party_role_assignments (

      id,
      party_id,
      role_code,
      is_active,
      created_at,
      created_by_user_id

    )

    VALUES (?, ?, ?, 1, ?, ?)

  `);


  for (const roleCode of roleCodes) {

    if (!findRole.get(roleCode)) {
      throw new Error(
        `نقش «${roleCode}» وجود ندارد یا غیرفعال است.`
      );
    }

    const existing = findAssignment.get(
      partyId,
      roleCode
    );

    if (existing) {
      continue;
    }

    insertAssignment.run(
      crypto.randomUUID(),
      partyId,
      roleCode,
      createdAt,
      actor.id
    );

  }

}


/* =========================================
   ۱۶. افزودن اطلاعات تماس
========================================= */

function addPartyContactsInternal(
  database,
  actor,
  partyId,
  contacts,
  createdAt,
  allowSharedContact = false
) {

  const findExisting = database.prepare(`

    SELECT id, is_primary

    FROM party_contacts

    WHERE party_id = ?
      AND contact_type = ?
      AND normalized_value = ?
      AND is_active = 1

    LIMIT 1

  `);


  const clearPrimary = database.prepare(`

    UPDATE party_contacts

    SET is_primary = 0

    WHERE party_id = ?
      AND contact_type = ?
      AND is_active = 1
      AND is_primary = 1

  `);


  const updatePrimary = database.prepare(`

    UPDATE party_contacts

    SET is_primary = 1

    WHERE id = ?

  `);


  const insertContact = database.prepare(`

    INSERT INTO party_contacts (

      id,
      party_id,

      contact_type,
      contact_value,
      normalized_value,

      label,

      is_primary,
      is_active,

      created_at,
      created_by_user_id

    )

    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)

  `);


  for (const contact of contacts) {

    const existing = findExisting.get(

      partyId,
      contact.type,
      contact.normalizedValue

    );


    if (existing) {

      if (contact.isPrimary && !existing.is_primary) {

        clearPrimary.run(
          partyId,
          contact.type
        );

        updatePrimary.run(existing.id);

      }

      continue;

    }


    const owners = findContactOwners(
      database,
      contact.type,
      contact.normalizedValue
    );


    const otherOwners = owners.filter(
      (owner) => owner.id !== partyId
    );


    if (
      otherOwners.length > 0 &&
      !allowSharedContact
    ) {

      throw new Error(
        'این اطلاعات تماس در پرونده طرف‌حساب دیگری وجود دارد. ابتدا تعارض را بررسی کنید.'
      );

    }


    if (contact.isPrimary) {

      clearPrimary.run(
        partyId,
        contact.type
      );

    }


    insertContact.run(

      crypto.randomUUID(),

      partyId,

      contact.type,
      contact.value,
      contact.normalizedValue,

      contact.label || null,

      contact.isPrimary ? 1 : 0,

      createdAt,
      actor.id

    );

  }

}


/* =========================================
   ۱۷. تولید کد داخلی طرف‌حساب
========================================= */

function getNextPartyCode(database, updatedAt) {

  const update = database.prepare(`

    UPDATE party_counters

    SET
      last_value = last_value + 1,
      updated_at = ?

    WHERE sequence_key = 'party'

  `).run(updatedAt);


  if (Number(update.changes) !== 1) {
    throw new Error(
      'شمارنده کد طرف‌حساب در پایگاه داده موجود نیست.'
    );
  }


  const row = database.prepare(`

    SELECT last_value

    FROM party_counters

    WHERE sequence_key = 'party'

  `).get();


  return `PTY-${String(row.last_value).padStart(6, '0')}`;

}


/* =========================================
   ۱۸. ایجاد طرف‌حساب و حل تشابه هویتی
========================================= */

function createParty(database, actor, input) {

  assertPermission(
    database,
    actor,
    'parties.create'
  );


  const validated = validatePartyInput(input);

  const matches = findPartyIdentityMatchesInternal(

    database,

    validated.name,

    validated.normalizedName,

    validated.contacts,

    validated.partyType

  );


  const resolution = input.identityResolution ?? null;

  let selectedPartyId = null;

  let decisionType;


  // تطبیق خودکار فقط وقتی نام و تماس به یک هویت واحد برسند.
  if (matches.autoMatchedPartyId) {

    selectedPartyId = matches.autoMatchedPartyId;

    decisionType = 'matched_existing';

  } else if (matches.candidatePartyIds.length > 0) {

    if (
      !resolution ||
      typeof resolution !== 'object'
    ) {

      throw new Error(
        'پرونده‌های مشابه پیدا شده‌اند. ابتدا آن‌ها را بررسی و تصمیم خود را مشخص کنید.'
      );

    }


    if (resolution.action === 'use_existing') {

      if (
        typeof resolution.partyId !== 'string' ||
        !matches.candidatePartyIds.includes(resolution.partyId)
      ) {

        throw new Error(
          'طرف‌حساب انتخاب‌شده در میان پرونده‌های مشابه وجود ندارد.'
        );

      }

      selectedPartyId = resolution.partyId;

      decisionType = 'manual_selection';

    } else if (resolution.action === 'create_new') {

      decisionType = 'kept_separate';

    } else {

      throw new Error(
        'تصمیم مربوط به تشابه هویتی معتبر نیست.'
      );

    }

  } else if (resolution?.action === 'use_existing') {

    throw new Error(
      'پرونده انتخاب‌شده در فهرست نتایج شناسایی وجود ندارد.'
    );

  } else {

    decisionType = 'created_new';

  }


  const createdAt = new Date().toISOString();

  database.exec('BEGIN IMMEDIATE');

  try {

    let partyId = selectedPartyId;

    let created = false;


    if (selectedPartyId) {

      const existing = database.prepare(`

        SELECT id, party_type, is_active

        FROM parties

        WHERE id = ?

        LIMIT 1

      `).get(selectedPartyId);


      if (!existing || !existing.is_active) {
        throw new Error(
          'طرف‌حساب انتخاب‌شده وجود ندارد یا غیرفعال است.'
        );
      }

      if (existing.party_type !== validated.partyType) {
        throw new Error(
          'نوع هویت طرف‌حساب انتخاب‌شده با اطلاعات جدید مطابقت ندارد.'
        );
      }

    } else {

      partyId = crypto.randomUUID();

      const partyCode = getNextPartyCode(
        database,
        createdAt
      );


      database.prepare(`

        INSERT INTO parties (

          id,
          party_code,

          party_type,
          name,
          normalized_name,

          pricing_group,
          system_code,

          is_active,

          created_at,
          created_by_user_id

        )

        VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)

      `).run(

        partyId,
        partyCode,

        validated.partyType,
        validated.name,
        validated.normalizedName,
        validated.pricingGroup,

        createdAt,
        actor.id

      );

      created = true;

    }


    // نقش‌ها و تماس‌ها در همان تراکنش ثبت می‌شوند.
    addPartyRoles(
      database,
      actor,
      partyId,
      validated.roles,
      createdAt
    );


    addPartyContactsInternal(

      database,
      actor,
      partyId,

      validated.contacts,

      createdAt,

      !selectedPartyId &&
      resolution?.action === 'create_new'

    );


    // ثبت تصمیم شناسایی هویت
    writePartyIdentityDecision(

      database,
      actor,

      validated,

      matches.candidatePartyIds,

      decisionType,

      partyId,

      created
        ? 'ایجاد پرونده جدید'
        : 'استفاده از هویت موجود',

      createdAt

    );


    writePartyAudit(

      database,
      actor,

      created
        ? 'parties.created'
        : 'parties.identity.resolved',

      partyId,

      {
        partyType: validated.partyType,
        name: validated.name,
        roles: validated.roles,
        contactCount: validated.contacts.length,
        decisionType,
        candidatePartyIds: matches.candidatePartyIds,
      },

      createdAt

    );


    database.exec('COMMIT');


    return {

      ...selectPartyById(database, partyId),

      created,

      identityDecision: decisionType,

    };


  } catch (error) {

    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}


/* =========================================
   ۱۹. دریافت فهرست طرف‌حساب‌ها
========================================= */

function getParties(database, actor, filters = {}) {

  assertPermission(
    database,
    actor,
    'parties.view'
  );


  if (
    !filters ||
    typeof filters !== 'object' ||
    Array.isArray(filters)
  ) {
    throw new Error('فیلترهای طرف‌حساب معتبر نیستند.');
  }


  const search =
    typeof filters.search === 'string'
      ? filters.search.trim()
      : '';

  if (search.length > 150) {
    throw new Error('عبارت جست‌وجو بیش از حد طولانی است.');
  }


  const status = filters.status ?? 'active';

  if (!['active', 'inactive', 'all'].includes(status)) {
    throw new Error('وضعیت فهرست معتبر نیست.');
  }


  const roleCode =
    typeof filters.roleCode === 'string' &&
      filters.roleCode.trim()
      ? filters.roleCode.trim()
      : null;


  const limit = filters.limit === undefined
    ? DEFAULT_PAGE_SIZE
    : Number(filters.limit);

  const offset = filters.offset === undefined
    ? 0
    : Number(filters.offset);


  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_PAGE_SIZE
  ) {
    throw new Error('تعداد نتایج درخواستی معتبر نیست.');
  }

  if (
    !Number.isSafeInteger(offset) ||
    offset < 0
  ) {
    throw new Error('شماره صفحه معتبر نیست.');
  }


  const normalizedSearch = normalizePartyText(search);

  // فقط عبارت‌هایی که عدد دارند برای جست‌وجوی شماره تماس نرمال می‌شوند.
  const hasPhoneSearch = /[0-9۰-۹٠-٩]/.test(search);

  const phoneSearch = hasPhoneSearch
    ? normalizePartyContact('phone', search)
    : '';

  const where = [];

  const params = [];


  if (status === 'active') {
    where.push('party.is_active = 1');
  } else if (status === 'inactive') {
    where.push('party.is_active = 0');
  }


  if (search) {

    const searchConditions = [

      'party.name LIKE ?',

      'party.normalized_name LIKE ?',

      'party.party_code LIKE ?',

    ];

    const searchParams = [

      `%${search}%`,

      `%${normalizedSearch}%`,

      `%${search}%`,

    ];


    // شرط شماره تماس فقط برای جست‌وجوی عددی اضافه می‌شود.
    if (phoneSearch) {

      searchConditions.push(`EXISTS (

        SELECT 1

        FROM party_contacts AS contact

        WHERE contact.party_id = party.id
          AND contact.is_active = 1
          AND contact.normalized_value LIKE ?

      )`);

      searchParams.push(`%${phoneSearch}%`);

    }


    where.push(`(${searchConditions.join(' OR ')})`);

    params.push(...searchParams);

  }



  if (roleCode) {

    where.push(`EXISTS (

      SELECT 1

      FROM party_role_assignments AS assignment

      WHERE assignment.party_id = party.id
        AND assignment.role_code = ?
        AND assignment.is_active = 1

    )`);

    params.push(roleCode);

  }


  const whereSql = where.length
    ? `WHERE ${where.join(' AND ')}`
    : '';


  const totalCount = database.prepare(`

    SELECT COUNT(*) AS total

    FROM parties AS party

    ${whereSql}

  `).get(...params);


  const rows = database.prepare(`

    SELECT party.*

    FROM parties AS party

    ${whereSql}

    ORDER BY
      party.is_active DESC,
      party.created_at DESC,
      party.name COLLATE NOCASE ASC

    LIMIT ?
    OFFSET ?

  `).all(
    ...params,
    limit,
    offset
  );


  return {

    parties: rows.map((row) =>
      formatParty(database, row)
    ),

    totalCount: Number(totalCount.total),

    limit,

    offset,

  };

}


/* =========================================
   ۲۰. دریافت جزئیات طرف‌حساب
========================================= */

function getPartyDetails(
  database,
  actor,
  partyId
) {

  assertPermission(
    database,
    actor,
    'parties.view'
  );


  if (
    typeof partyId !== 'string' ||
    !partyId.trim()
  ) {
    throw new Error('شناسه طرف‌حساب معتبر نیست.');
  }


  const party = selectPartyById(
    database,
    partyId.trim()
  );


  if (!party) {
    throw new Error('طرف‌حساب موردنظر پیدا نشد.');
  }

  return {
    ...party,
    roleOptions: getPartyRoleOptions(database, actor),
  };

}


/* =========================================
   ۲۱. ویرایش نام طرف‌حساب
========================================= */

function updateParty(
  database,
  actor,
  partyId,
  input
) {

  assertPermission(
    database,
    actor,
    'parties.update'
  );


  if (
    typeof partyId !== 'string' ||
    !partyId.trim()
  ) {
    throw new Error('شناسه طرف‌حساب معتبر نیست.');
  }


  const name =
    typeof input?.name === 'string'
      ? input.name.trim()
      : '';

  if (!name || name.length > 150) {
    throw new Error('نام جدید طرف‌حساب معتبر نیست.');
  }


  const normalizedName = normalizePartyText(name);

  const existing = database.prepare(`

    SELECT id, name, normalized_name, party_type

    FROM parties

    WHERE id = ?

    LIMIT 1

  `).get(partyId);


  if (!existing) {
    throw new Error('طرف‌حساب موردنظر پیدا نشد.');
  }

  if (existing.party_type === 'system') {
    throw new Error('نام طرف‌حساب سیستمی قابل ویرایش نیست.');
  }


  const matches = findPartyIdentityMatchesInternal(

    database,

    name,

    normalizedName,

    []

  );

  const otherCandidates = matches.candidates.filter(
    (candidate) => candidate.id !== partyId
  );


  if (
    otherCandidates.length > 0 &&
    input.confirmNameConflict !== true
  ) {

    throw new Error(
      'نام مشابه در پرونده دیگری وجود دارد. برای حفظ هویت مستقل، ابتدا تشابه را بررسی و تأیید کنید.'
    );

  }


  const updatedAt = new Date().toISOString();

  database.exec('BEGIN IMMEDIATE');

  try {

    database.prepare(`

      UPDATE parties

      SET

        name = ?,

        normalized_name = ?,

        updated_at = ?,

        updated_by_user_id = ?

      WHERE id = ?

    `).run(

      name,

      normalizedName,

      updatedAt,

      actor.id,

      partyId

    );


    if (otherCandidates.length > 0) {

      writePartyIdentityDecision(

        database,

        actor,

        {

          name,
          normalizedName,
          contacts: [],

        },

        otherCandidates.map(
          (candidate) => candidate.id
        ),

        'kept_separate',

        partyId,

        'تأیید حفظ هویت مستقل هنگام ویرایش نام',

        updatedAt

      );

    }


    writePartyAudit(

      database,
      actor,
      'parties.updated',
      partyId,

      {
        previousName: existing.name,
        newName: name,
        confirmedNameConflict: otherCandidates.length > 0,
      },

      updatedAt

    );


    database.exec('COMMIT');


    return selectPartyById(database, partyId);


  } catch (error) {

    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}


/* =========================================
   ۲۲. فعال یا غیرفعال‌کردن طرف‌حساب
========================================= */

function setPartyActive(
  database,
  actor,
  partyId,
  isActive
) {

  assertPermission(
    database,
    actor,
    'parties.deactivate'
  );


  if (
    typeof partyId !== 'string' ||
    !partyId.trim()
  ) {
    throw new Error('شناسه طرف‌حساب معتبر نیست.');
  }

  if (typeof isActive !== 'boolean') {
    throw new Error('وضعیت جدید طرف‌حساب معتبر نیست.');
  }


  const updatedAt = new Date().toISOString();

  database.exec('BEGIN IMMEDIATE');

  try {

    const existing = database.prepare(`

      SELECT id, party_type, is_active

      FROM parties

      WHERE id = ?

    `).get(partyId);


    if (!existing) {
      throw new Error('طرف‌حساب موردنظر پیدا نشد.');
    }


    if (Boolean(existing.is_active) === isActive) {

      database.exec('COMMIT');

      return selectPartyById(database, partyId);

    }


    if (
      existing.party_type === 'system' &&
      !isActive
    ) {

      throw new Error(
        'طرف‌حساب سیستمی قابل غیرفعال‌کردن نیست.'
      );

    }


    database.prepare(`

      UPDATE parties

      SET

        is_active = ?,

        deactivated_at = ?,

        deactivated_by_user_id = ?,

        updated_at = ?,

        updated_by_user_id = ?

      WHERE id = ?

    `).run(

      isActive ? 1 : 0,

      isActive ? null : updatedAt,

      isActive ? null : actor.id,

      updatedAt,

      actor.id,

      partyId

    );


    writePartyAudit(

      database,
      actor,

      isActive
        ? 'parties.activated'
        : 'parties.deactivated',

      partyId,

      {
        previousStatus: Boolean(existing.is_active),
        newStatus: isActive,
      },

      updatedAt

    );


    database.exec('COMMIT');

    return selectPartyById(database, partyId);


  } catch (error) {

    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}


/* =========================================
   ۲۳. افزودن اطلاعات تماس جدید
========================================= */

function addPartyContact(
  database,
  actor,
  partyId,
  input
) {

  assertPermission(
    database,
    actor,
    'parties.contacts.manage'
  );


  if (
    typeof partyId !== 'string' ||
    !partyId.trim()
  ) {
    throw new Error('شناسه طرف‌حساب معتبر نیست.');
  }


  const contacts = validatePartyContacts([input]);

  const contact = contacts[0];

  const createdAt = new Date().toISOString();

  database.exec('BEGIN IMMEDIATE');

  try {

    const party = database.prepare(`

      SELECT id, name, normalized_name, is_active

      FROM parties

      WHERE id = ?

    `).get(partyId);


    if (!party || !party.is_active) {
      throw new Error(
        'اطلاعات تماس فقط برای طرف‌حساب فعال قابل ثبت است.'
      );
    }


    const owners = findContactOwners(
      database,
      contact.type,
      contact.normalizedValue
    );


    const otherOwners = owners.filter(
      (owner) => owner.id !== partyId
    );


    if (
      otherOwners.length > 0 &&
      input.confirmSharedContact !== true
    ) {

      throw new Error(
        'این اطلاعات تماس به پرونده دیگری متصل است. برای ثبت مشترک آن باید تعارض را تأیید کنید.'
      );

    }


    addPartyContactsInternal(
      database,
      actor,
      partyId,
      contacts,
      createdAt,
      input.confirmSharedContact === true
    );


    if (otherOwners.length > 0) {

      writePartyIdentityDecision(

        database,
        actor,

        {
          name: party.name,
          normalizedName: party.normalized_name,
          contacts,
        },

        otherOwners.map((owner) => owner.id),

        'kept_separate',

        partyId,

        'تأیید استفاده از اطلاعات تماس مشترک',

        createdAt

      );

    }


    writePartyAudit(

      database,
      actor,
      'parties.contact.added',
      partyId,

      {
        contactType: contact.type,
        normalizedValue: contact.normalizedValue,
        sharedContactConfirmed: otherOwners.length > 0,
      },

      createdAt

    );


    database.exec('COMMIT');

    return selectPartyById(database, partyId);


  } catch (error) {

    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}


/* =========================================
   ۲۴. فعال یا غیرفعال‌کردن اطلاعات تماس
========================================= */

function setPartyContactActive(
  database,
  actor,
  contactId,
  isActive
) {

  assertPermission(
    database,
    actor,
    'parties.contacts.manage'
  );


  if (
    typeof contactId !== 'string' ||
    !contactId.trim()
  ) {
    throw new Error('شناسه اطلاعات تماس معتبر نیست.');
  }

  if (typeof isActive !== 'boolean') {
    throw new Error('وضعیت اطلاعات تماس معتبر نیست.');
  }


  const updatedAt = new Date().toISOString();

  database.exec('BEGIN IMMEDIATE');

  try {

    const contact = database.prepare(`

      SELECT

        id,
        party_id,
        contact_type,
        is_active

      FROM party_contacts

      WHERE id = ?

    `).get(contactId);


    if (!contact) {
      throw new Error('اطلاعات تماس موردنظر پیدا نشد.');
    }


    if (Boolean(contact.is_active) === isActive) {
      database.exec('COMMIT');

      return selectPartyById(database, contact.party_id);
    }


    if (isActive) {

      throw new Error(
        'اطلاعات تماس غیرفعال دوباره فعال نمی‌شود؛ آن را به‌عنوان اطلاعات تماس جدید ثبت کنید.'
      );

    }


    database.prepare(`

      UPDATE party_contacts

      SET

        is_active = 0,

        is_primary = 0,

        deactivated_at = ?,

        deactivated_by_user_id = ?

      WHERE id = ?

    `).run(
      updatedAt,
      actor.id,
      contactId
    );


    writePartyAudit(

      database,
      actor,
      'parties.contact.deactivated',
      contact.party_id,

      {
        contactId,
        contactType: contact.contact_type,
      },

      updatedAt

    );


    database.exec('COMMIT');

    return selectPartyById(
      database,
      contact.party_id
    );


  } catch (error) {

    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}


/* =========================================
   ۲۵. مدیریت فعال‌بودن نقش طرف‌حساب
========================================= */

function setPartyRoleActive(
  database,
  actor,
  partyId,
  roleCode,
  isActive
) {

  assertPermission(
    database,
    actor,
    'parties.roles.manage'
  );


  if (
    typeof partyId !== 'string' ||
    !partyId.trim()
  ) {
    throw new Error('شناسه طرف‌حساب معتبر نیست.');
  }

  if (
    typeof roleCode !== 'string' ||
    !/^[a-z_]{2,40}$/.test(roleCode)
  ) {
    throw new Error('نقش انتخاب‌شده معتبر نیست.');
  }

  if (typeof isActive !== 'boolean') {
    throw new Error('وضعیت نقش معتبر نیست.');
  }


  const updatedAt = new Date().toISOString();

  database.exec('BEGIN IMMEDIATE');

  try {

    const party = database.prepare(`

      SELECT id, party_type, is_active

      FROM parties

      WHERE id = ?

    `).get(partyId);


    if (!party || !party.is_active) {
      throw new Error(
        'نقش فقط برای طرف‌حساب فعال قابل مدیریت است.'
      );
    }


    // بررسی وجود تعریف نقش؛ وضعیت فعال‌بودن آن جداگانه بررسی می‌شود.
    const role = database.prepare(`

  SELECT
    role_code,
    is_active

  FROM party_roles

  WHERE role_code = ?

`).get(roleCode);


    if (!role) {

      throw new Error(
        'نقش انتخاب‌شده وجود ندارد.'
      );

    }


    // اختصاص نقش جدید فقط در صورت فعال‌بودن تعریف آن مجاز است.
    // اما غیرفعال‌کردن تخصیص قدیمی حتی برای نقش غیرفعال مجاز می‌ماند.
    if (isActive && !role.is_active) {

      throw new Error(
        'نقش انتخاب‌شده غیرفعال است و امکان اختصاص دوباره آن وجود ندارد.'
      );

    }


    if (
      party.party_type === 'system' &&
      roleCode !== 'customer'
    ) {

      throw new Error(
        'طرف‌حساب سیستمی فقط می‌تواند نقش مشتری داشته باشد.'
      );

    }


    const activeAssignment = database.prepare(`

      SELECT id

      FROM party_role_assignments

      WHERE party_id = ?
        AND role_code = ?
        AND is_active = 1

      LIMIT 1

    `).get(partyId, roleCode);


    if (isActive && !activeAssignment) {

      // سابقه غیرفعال دوباره فعال نمی‌شود.
      // برای فعال‌سازی مجدد، یک تخصیص جدید ساخته می‌شود.

      database.prepare(`

        INSERT INTO party_role_assignments (

          id,
          party_id,
          role_code,
          is_active,
          created_at,
          created_by_user_id

        )

        VALUES (?, ?, ?, 1, ?, ?)

      `).run(

        crypto.randomUUID(),
        partyId,
        roleCode,
        updatedAt,
        actor.id

      );

    } else if (!isActive && activeAssignment) {

      database.prepare(`

        UPDATE party_role_assignments

        SET

          is_active = 0,

          deactivated_at = ?,

          deactivated_by_user_id = ?

        WHERE id = ?

      `).run(

        updatedAt,
        actor.id,
        activeAssignment.id

      );

    }


    writePartyAudit(

      database,
      actor,

      isActive
        ? 'parties.role.activated'
        : 'parties.role.deactivated',

      partyId,

      {
        roleCode,
        isActive,
      },

      updatedAt

    );


    database.exec('COMMIT');

    return selectPartyById(database, partyId);


  } catch (error) {

    try {
      database.exec('ROLLBACK');
    } catch {
      // نادیده‌گرفتن خطای احتمالی بازگشت تراکنش
    }

    throw error;

  }

}

function savePartyDetails(database, actor, partyId, input) {
  if (
    typeof partyId !== 'string' ||
    !partyId.trim()
  ) {
    throw new Error('شناسه طرف‌حساب معتبر نیست.');
  }

  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new Error('اطلاعات ویرایش طرف‌حساب معتبر نیست.');
  }

  const name =
    typeof input.name === 'string'
      ? input.name.trim()
      : '';

  if (!name || name.length > 150) {
    throw new Error('نام طرف‌حساب معتبر نیست.');
  }

  if (typeof input.isActive !== 'boolean') {
    throw new Error('وضعیت طرف‌حساب معتبر نیست.');
  }

  if (!Array.isArray(input.contacts)) {
    throw new Error('فهرست اطلاعات تماس معتبر نیست.');
  }

  if (!Array.isArray(input.deactivateContactIds)) {
    throw new Error('فهرست اطلاعات تماس غیرفعال‌شونده معتبر نیست.');
  }

  if (!Array.isArray(input.roles)) {
    throw new Error(
      'فهرست نقش‌های طرف‌حساب معتبر نیست.'
    );
  }

  const roles = validatePartyRoles(input.roles);

  const validatedContacts = validatePartyContacts(
    input.contacts.map((contact) => ({
      type: contact?.type,
      value: contact?.value,
      label: contact?.label,
      isPrimary: contact?.isPrimary,
    }))
  ).map((contact, index) => ({
    ...contact,
    id: input.contacts[index]?.id ?? null,
  }));

  const normalizedName = normalizePartyText(name);
  const updatedAt = new Date().toISOString();

  database.exec('BEGIN IMMEDIATE');

  try {
    const party = database.prepare(`
      SELECT
        id,
        party_type,
        name,
        normalized_name,
        pricing_group,
        is_active
      FROM parties
      WHERE id = ?
      LIMIT 1
    `).get(partyId);

    if (!party) {
      throw new Error('طرف‌حساب موردنظر پیدا نشد.');
    }

    const isActive = input.isActive;
    const pricingGroup = input.pricingGroup ?? party.pricing_group ?? 'retail';
    if (!['retail', 'wholesale', 'partner'].includes(pricingGroup)) {
      throw new Error('گروه قیمت‌گذاری مشتری معتبر نیست.');
    }
    const pricingGroupChanged = pricingGroup !== (party.pricing_group || 'retail');

    if (
      party.party_type === 'system' &&
      pricingGroupChanged
    ) {
      throw new Error('گروه قیمت‌گذاری مشتری عمومی قابل تغییر نیست.');
    }

    if (
      party.party_type === 'system' &&
      (
        name !== party.name ||
        !isActive
      )
    ) {
      throw new Error(
        'اطلاعات هویتی یا وضعیت طرف‌حساب سیستمی قابل تغییر نیست.'
      );
    }

    const nameChanged = name !== party.name;
    const statusChanged =
      Boolean(party.is_active) !== isActive;

    const activeContacts = database.prepare(`
      SELECT
        id,
        contact_type,
        contact_value,
        normalized_value,
        label,
        is_primary
      FROM party_contacts
      WHERE party_id = ?
        AND is_active = 1
    `).all(partyId);

    const activeContactMap = new Map(
      activeContacts.map((contact) => [
        contact.id,
        contact,
      ])
    );

    const requestedIds = new Set();
    const deactivateIds = new Set();

    for (const id of input.deactivateContactIds) {
      if (
        typeof id !== 'string' ||
        !id.trim() ||
        deactivateIds.has(id)
      ) {
        throw new Error(
          'شناسه اطلاعات تماس برای غیرفعال‌سازی معتبر نیست.'
        );
      }

      deactivateIds.add(id);
    }

    const contactsToUpdate = [];
    const contactsToAdd = [];
    const contactsToReplace = [];

    for (const contact of validatedContacts) {
      if (contact.id === null) {
        contactsToAdd.push(contact);
        continue;
      }

      if (
        typeof contact.id !== 'string' ||
        !contact.id.trim() ||
        requestedIds.has(contact.id)
      ) {
        throw new Error(
          'شناسه اطلاعات تماس تکراری یا نامعتبر است.'
        );
      }

      requestedIds.add(contact.id);

      if (deactivateIds.has(contact.id)) {
        throw new Error(
          'یک اطلاعات تماس هم‌زمان برای فعال‌بودن و غیرفعال‌شدن انتخاب شده است.'
        );
      }

      const existing = activeContactMap.get(contact.id);

      if (!existing) {
        throw new Error(
          'اطلاعات تماس انتخاب‌شده متعلق به این پرونده نیست یا قبلاً غیرفعال شده است.'
        );
      }

      const identityChanged =
        existing.contact_type !== contact.type ||
        existing.contact_value !== contact.value;

      if (identityChanged) {
        contactsToReplace.push({
          previous: existing,
          next: contact,
        });
        contactsToAdd.push(contact);
      } else {
        contactsToUpdate.push({
          previous: existing,
          next: contact,
        });
      }
    }

    for (const id of deactivateIds) {
      if (!activeContactMap.has(id)) {
        throw new Error(
          'اطلاعات تماس برای غیرفعال‌سازی پیدا نشد.'
        );
      }
    }

    const contactsToDeactivate = new Set([
      ...deactivateIds,
      ...contactsToReplace.map(
        (item) => item.previous.id
      ),
    ]);

    for (const contact of activeContacts) {
      if (
        !requestedIds.has(contact.id) &&
        !contactsToDeactivate.has(contact.id)
      ) {
        throw new Error(
          'فهرست اطلاعات تماس ناقص است؛ لطفاً فرم را دوباره باز کنید.'
        );
      }
    }

    const currentRoleRows = database.prepare(`
      SELECT role_code
      FROM party_role_assignments
      WHERE party_id = ?
        AND is_active = 1
    `).all(partyId);

    const currentRoleCodes = new Set(
      currentRoleRows.map((row) => row.role_code)
    );

    const desiredRoleCodes = new Set(roles);

    const rolesToDeactivate = [
      ...currentRoleCodes,
    ].filter((code) => !desiredRoleCodes.has(code));

    const rolesToAdd = roles.filter(
      (code) => !currentRoleCodes.has(code)
    );

    if (
      party.party_type === 'system' &&
      roles.some((code) => code !== 'customer')
    ) {
      throw new Error(
        'طرف‌حساب سیستمی فقط می‌تواند نقش مشتری داشته باشد.'
      );
    }

    for (const code of rolesToAdd) {
      const role = database.prepare(`
        SELECT role_code, is_active
        FROM party_roles
        WHERE role_code = ?
      `).get(code);

      if (!role || !role.is_active) {
        throw new Error(
          'یکی از نقش‌های انتخاب‌شده وجود ندارد یا غیرفعال است.'
        );
      }
    }

    const contactsChanged =
      contactsToAdd.length > 0 ||
      contactsToDeactivate.size > 0 ||
      contactsToUpdate.some(({ previous, next }) => (
        previous.label !== next.label ||
        Boolean(previous.is_primary) !== next.isPrimary
      ));

    const rolesChanged =
      rolesToAdd.length > 0 ||
      rolesToDeactivate.length > 0;

    if (nameChanged) {
      assertPermission(
        database,
        actor,
        'parties.update'
      );
    }

    if (statusChanged) {
      assertPermission(
        database,
        actor,
        'parties.deactivate'
      );
    }

    if (contactsChanged) {
      assertPermission(
        database,
        actor,
        'parties.contacts.manage'
      );
    }

    if (rolesChanged) {
      assertPermission(
        database,
        actor,
        'parties.roles.manage'
      );
    }

    if (pricingGroupChanged) {
      assertPermission(database, actor, 'parties.update');
    }

    const hasChanges =
      nameChanged ||
      statusChanged ||
      contactsChanged ||
      rolesChanged ||
      pricingGroupChanged;

    if (!hasChanges) {
      database.exec('COMMIT');
      return selectPartyById(database, partyId);
    }

    if (nameChanged) {
      const matches = findPartyIdentityMatchesInternal(
        database,
        name,
        normalizedName,
        []
      );

      const otherCandidates = matches.candidates.filter(
        (candidate) => candidate.id !== partyId
      );

      if (
        otherCandidates.length > 0 &&
        input.confirmNameConflict !== true
      ) {
        throw new Error(
          'نام مشابه در پرونده دیگری وجود دارد. پس از بررسی، تأیید تشابه را انتخاب و دوباره ذخیره کنید.'
        );
      }

      if (otherCandidates.length > 0) {
        writePartyIdentityDecision(
          database,
          actor,
          {
            name,
            normalizedName,
            contacts: [],
          },
          otherCandidates.map((candidate) => candidate.id),
          'kept_separate',
          partyId,
          'تأیید حفظ هویت مستقل هنگام ویرایش اطلاعات',
          updatedAt
        );
      }
    }

    const sharedContactDecisions = [];

    for (const contact of contactsToAdd) {
      const owners = findContactOwners(
        database,
        contact.type,
        contact.normalizedValue
      );

      const otherOwners = owners.filter(
        (owner) => owner.id !== partyId
      );

      if (
        otherOwners.length > 0 &&
        input.confirmSharedContacts !== true
      ) {
        throw new Error(
          'یکی از اطلاعات تماس در پرونده دیگری نیز ثبت شده است. پس از بررسی، استفاده مشترک را تأیید و دوباره ذخیره کنید.'
        );
      }

      if (otherOwners.length > 0) {
        sharedContactDecisions.push({
          contact,
          otherOwners,
        });
      }
    }

    if (
      !party.is_active &&
      !isActive &&
      (
        contactsToAdd.length > 0 ||
        rolesToAdd.length > 0
      )
    ) {
      throw new Error(
        'برای افزودن اطلاعات تماس یا نقش جدید، ابتدا پرونده را فعال کنید.'
      );
    }

    // فعال‌سازی زودتر انجام می‌شود تا درج تماس و نقش جدید مجاز باشد.
    if (!party.is_active && isActive) {
      database.prepare(`
        UPDATE parties
        SET
          is_active = 1,
          deactivated_at = NULL,
          deactivated_by_user_id = NULL
        WHERE id = ?
      `).run(partyId);

      writePartyAudit(
        database,
        actor,
        'parties.activated',
        partyId,
        {
          previousStatus: false,
          newStatus: true,
        },
        updatedAt
      );
    }

    if (nameChanged) {
      database.prepare(`
        UPDATE parties
        SET
          name = ?,
          normalized_name = ?
        WHERE id = ?
      `).run(name, normalizedName, partyId);

      writePartyAudit(
        database,
        actor,
        'parties.updated',
        partyId,
        {
          previousName: party.name,
          newName: name,
        },
        updatedAt
      );
    }

    // غیرفعال‌سازی تماس‌های حذف‌شده یا جایگزین‌شده
    for (const contactId of contactsToDeactivate) {
      const previous = activeContactMap.get(contactId);

      database.prepare(`
        UPDATE party_contacts
        SET
          is_active = 0,
          is_primary = 0,
          deactivated_at = ?,
          deactivated_by_user_id = ?
        WHERE id = ?
      `).run(updatedAt, actor.id, contactId);

      const replacement = contactsToReplace.find(
        (item) => item.previous.id === contactId
      );

      writePartyAudit(
        database,
        actor,
        replacement
          ? 'parties.contact.replaced'
          : 'parties.contact.deactivated',
        partyId,
        {
          contactId,
          previousValue: previous.contact_value,
          previousType: previous.contact_type,
          newValue: replacement?.next.value ?? null,
          newType: replacement?.next.type ?? null,
        },
        updatedAt
      );
    }

    // ویرایش عنوان و وضعیت اصلی تماس بدون تغییر هویت رکورد
    for (const { previous, next } of contactsToUpdate) {
      const labelChanged =
        (previous.label || '') !== next.label;

      const primaryChanged =
        Boolean(previous.is_primary) !== next.isPrimary;

      if (!labelChanged && !primaryChanged) {
        continue;
      }

      if (next.isPrimary) {
        database.prepare(`
          UPDATE party_contacts
          SET is_primary = 0
          WHERE party_id = ?
            AND contact_type = ?
            AND is_active = 1
            AND id <> ?
        `).run(partyId, next.type, previous.id);
      }

      database.prepare(`
        UPDATE party_contacts
        SET
          label = ?,
          is_primary = ?
        WHERE id = ?
      `).run(
        next.label || null,
        next.isPrimary ? 1 : 0,
        previous.id
      );

      writePartyAudit(
        database,
        actor,
        'parties.contact.updated',
        partyId,
        {
          contactId: previous.id,
          previousValue: previous.contact_value,
          newValue: next.value,
          previousLabel: previous.label || '',
          newLabel: next.label,
          previousPrimary: Boolean(previous.is_primary),
          newPrimary: next.isPrimary,
        },
        updatedAt
      );
    }

    // افزودن تماس‌های جدید و نسخه جدید تماس‌های ویرایش‌شده
    for (const contact of contactsToAdd) {
      if (contact.isPrimary) {
        database.prepare(`
          UPDATE party_contacts
          SET is_primary = 0
          WHERE party_id = ?
            AND contact_type = ?
            AND is_active = 1
        `).run(partyId, contact.type);
      }

      const newContactId = crypto.randomUUID();

      database.prepare(`
        INSERT INTO party_contacts (
          id,
          party_id,
          contact_type,
          contact_value,
          normalized_value,
          label,
          is_primary,
          is_active,
          created_at,
          created_by_user_id
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(
        newContactId,
        partyId,
        contact.type,
        contact.value,
        contact.normalizedValue,
        contact.label || null,
        contact.isPrimary ? 1 : 0,
        updatedAt,
        actor.id
      );

      const replacement = contactsToReplace.find(
        (item) => item.next === contact
      );

      if (!replacement) {
        writePartyAudit(
          database,
          actor,
          'parties.contact.added',
          partyId,
          {
            contactId: newContactId,
            previousValue: null,
            newValue: contact.value,
            contactType: contact.type,
          },
          updatedAt
        );
      }
    }

    for (const { contact, otherOwners } of sharedContactDecisions) {
      const currentParty = {
        name,
        normalizedName,
      };

      writePartyIdentityDecision(
        database,
        actor,
        {
          name: currentParty.name,
          normalizedName: currentParty.normalizedName,
          contacts: [contact],
        },
        otherOwners.map((owner) => owner.id),
        'kept_separate',
        partyId,
        'تأیید استفاده مشترک از اطلاعات تماس',
        updatedAt
      );
    }

    // غیرفعال‌سازی نقش‌هایی که از فرم برداشته شده‌اند
    for (const roleCode of rolesToDeactivate) {
      const assignment = database.prepare(`
        SELECT id
        FROM party_role_assignments
        WHERE party_id = ?
          AND role_code = ?
          AND is_active = 1
        LIMIT 1
      `).get(partyId, roleCode);

      if (!assignment) {
        continue;
      }

      database.prepare(`
        UPDATE party_role_assignments
        SET
          is_active = 0,
          deactivated_at = ?,
          deactivated_by_user_id = ?
        WHERE id = ?
      `).run(updatedAt, actor.id, assignment.id);

      writePartyAudit(
        database,
        actor,
        'parties.role.deactivated',
        partyId,
        {
          roleCode,
          isActive: false,
        },
        updatedAt
      );
    }

    // افزودن نقش‌های جدید؛ سوابق قبلی دست‌نخورده باقی می‌مانند.
    for (const roleCode of rolesToAdd) {
      database.prepare(`
        INSERT INTO party_role_assignments (
          id,
          party_id,
          role_code,
          is_active,
          created_at,
          created_by_user_id
        )
        VALUES (?, ?, ?, 1, ?, ?)
      `).run(
        crypto.randomUUID(),
        partyId,
        roleCode,
        updatedAt,
        actor.id
      );

      writePartyAudit(
        database,
        actor,
        'parties.role.activated',
        partyId,
        {
          roleCode,
          isActive: true,
        },
        updatedAt
      );
    }

    // غیرفعال‌سازی پرونده در انتها انجام می‌شود.
    if (party.is_active && !isActive) {
      database.prepare(`
        UPDATE parties
        SET
          is_active = 0,
          deactivated_at = ?,
          deactivated_by_user_id = ?
        WHERE id = ?
      `).run(updatedAt, actor.id, partyId);

      writePartyAudit(
        database,
        actor,
        'parties.deactivated',
        partyId,
        {
          previousStatus: true,
          newStatus: false,
        },
        updatedAt
      );
    }

    if (pricingGroupChanged) {
      database.prepare(`
        UPDATE parties
        SET pricing_group = ?
        WHERE id = ?
      `).run(pricingGroup, partyId);

      writePartyAudit(
        database,
        actor,
        'parties.pricing_group.updated',
        partyId,
        {
          previousPricingGroup: party.pricing_group || 'retail',
          newPricingGroup: pricingGroup,
        },
        updatedAt
      );
    }

    database.prepare(`
      UPDATE parties
      SET
        updated_at = ?,
        updated_by_user_id = ?
      WHERE id = ?
    `).run(updatedAt, actor.id, partyId);

    database.exec('COMMIT');

    return selectPartyById(database, partyId);

  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      // خطای احتمالی بازگشت تراکنش نادیده گرفته می‌شود.
    }

    throw error;
  }
}
/* =========================================
   دریافت فهرست نقش‌های فعال طرف‌حساب
========================================= */

function getPartyRoleOptions(database, actor) {

  // فقط کاربر دارای مجوز مشاهده طرف‌حساب‌ها
  // اجازه دریافت فهرست نقش‌ها را دارد.
  assertPermission(
    database,
    actor,
    'parties.view'
  );

  // دریافت نقش‌های فعال از منبع اصلی اطلاعات
  const rows = database.prepare(`

    SELECT
      role_code,
      role_name

    FROM party_roles

    WHERE is_active = 1

    ORDER BY
      role_name COLLATE NOCASE ASC

  `).all();

  // تبدیل ساختار دیتابیس به خروجی مناسب رابط کاربری
  return rows.map((row) => ({
    code: row.role_code,
    name: row.role_name,
  }));

}


/* =========================================
   توابع قابل استفاده در سایر بخش‌های Electron
========================================= */

module.exports = {

  findPartyIdentityMatches,

  getParties,

  getPartyDetails,

  createParty,

  updateParty,

  setPartyActive,

  addPartyContact,

  setPartyContactActive,

  setPartyRoleActive,

  normalizePartyText,

  normalizePartyContact,

  getPartyRoleOptions,
  savePartyDetails,

};
