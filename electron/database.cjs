const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');

// نسخه ساختار پایگاه داده
const SCHEMA_VERSION = 16;


/* =========================================
   ایجاد ساختار کامل پایگاه داده در نسخه ۱
   (ادغام تمام مهاجرت‌های قبلی نسخه ۳ تا ۹)
========================================= */

function createInitialSchema(database) {

  // زمان اجرای ساخت
  const now = new Date().toISOString();

  // آغاز تراکنش واحد
  database.exec('BEGIN IMMEDIATE');

  try {

    database.exec(`

      /* =====================================
         ۱. کاربران و تنظیمات پایه
      ===================================== */

      /* حساب‌های کاربران */
      CREATE TABLE IF NOT EXISTS users (

        id TEXT PRIMARY KEY,

        username TEXT NOT NULL COLLATE NOCASE UNIQUE,

        display_name TEXT NOT NULL,

        profile_image_data BLOB,

        profile_image_mime TEXT,

        password_hash TEXT NOT NULL,

        password_salt TEXT NOT NULL,

        pin_verifier TEXT,

        pin_failed_attempts INTEGER NOT NULL DEFAULT 0
          CHECK (pin_failed_attempts >= 0),

        pin_locked_until TEXT,

        pin_changed_at TEXT,

        role TEXT NOT NULL
          CHECK (role IN ('admin', 'user')),

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        must_change_password INTEGER NOT NULL DEFAULT 0
          CHECK (must_change_password IN (0, 1)),

        failed_login_attempts INTEGER NOT NULL DEFAULT 0
          CHECK (failed_login_attempts >= 0),

        locked_until TEXT,

        last_login_at TEXT,

        password_changed_at TEXT,

        recovery_code_hash TEXT,

        recovery_code_salt TEXT,

        recovery_code_used_at TEXT,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT,

        updated_at TEXT,

        updated_by_user_id TEXT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (updated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* تنظیمات عمومی برنامه */
      CREATE TABLE IF NOT EXISTS app_settings (

        setting_key TEXT PRIMARY KEY,

        setting_value TEXT NOT NULL,

        updated_at TEXT NOT NULL,

        updated_by_user_id TEXT,

        FOREIGN KEY (updated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* دسترسی‌های اختصاصی کاربران عادی */
      CREATE TABLE IF NOT EXISTS user_permissions (

        user_id TEXT NOT NULL,

        permission_key TEXT NOT NULL,

        granted_at TEXT NOT NULL,

        granted_by_user_id TEXT,

        PRIMARY KEY (user_id, permission_key),

        FOREIGN KEY (user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (granted_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* سابقه عملیات کاربران */
      CREATE TABLE IF NOT EXISTS audit_logs (

        id TEXT PRIMARY KEY,

        actor_user_id TEXT,

        actor_username TEXT NOT NULL,

        actor_display_name TEXT NOT NULL,

        action_key TEXT NOT NULL,

        entity_type TEXT NOT NULL,

        entity_id TEXT,

        details_json TEXT,

        created_at TEXT NOT NULL,

        FOREIGN KEY (actor_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* شاخص‌های کاربران و سوابق */
      CREATE INDEX IF NOT EXISTS idx_users_active
      ON users(is_active);

      CREATE INDEX IF NOT EXISTS idx_user_permissions_user
      ON user_permissions(user_id);

      CREATE INDEX IF NOT EXISTS idx_audit_logs_created
      ON audit_logs(created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
      ON audit_logs(actor_user_id, created_at DESC);


      /* جلوگیری از ویرایش و حذف سوابق */
      CREATE TRIGGER IF NOT EXISTS prevent_audit_update
      BEFORE UPDATE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit records cannot be updated.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
      BEFORE DELETE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit records cannot be deleted.');
      END;


      /* =====================================
         ۲. ارزها، واحدها و دسته‌بندی‌ها
      ===================================== */

      /* جدول ارزها */
      CREATE TABLE IF NOT EXISTS currencies (

        code TEXT PRIMARY KEY COLLATE NOCASE
          CHECK (
            length(code) = 3
            AND code = upper(code)
          ),

        name TEXT NOT NULL
          CHECK (length(trim(name)) > 0),

        symbol TEXT,

        minor_unit_digits INTEGER NOT NULL
          CHECK (minor_unit_digits BETWEEN 0 AND 6),

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL

      );


      /* تاریخچه نرخ ارز */
      CREATE TABLE IF NOT EXISTS exchange_rates (

        id TEXT PRIMARY KEY,

        from_currency_code TEXT NOT NULL,

        to_currency_code TEXT NOT NULL,

        rate_num INTEGER NOT NULL
          CHECK (rate_num > 0),

        rate_den INTEGER NOT NULL
          CHECK (rate_den > 0),

        effective_at TEXT NOT NULL,

        source TEXT,

        note TEXT,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        CHECK (
          upper(from_currency_code) <> upper(to_currency_code)
        ),

        UNIQUE (
          from_currency_code,
          to_currency_code,
          effective_at
        ),

        FOREIGN KEY (from_currency_code)
          REFERENCES currencies(code)
          ON DELETE RESTRICT,

        FOREIGN KEY (to_currency_code)
          REFERENCES currencies(code)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* واحدهای اندازه‌گیری */
      CREATE TABLE IF NOT EXISTS units (

        id TEXT PRIMARY KEY,

        code TEXT NOT NULL UNIQUE COLLATE NOCASE,

        name TEXT NOT NULL
          CHECK (length(trim(name)) > 0),

        symbol TEXT,

        unit_kind TEXT NOT NULL
          CHECK (unit_kind IN ('standard', 'package')),

        dimension_code TEXT,

        reference_factor_num INTEGER,

        reference_factor_den INTEGER,

        default_decimal_places INTEGER NOT NULL DEFAULT 0
          CHECK (default_decimal_places BETWEEN 0 AND 6),

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL,

        created_by_user_id TEXT,

        CHECK (

          (
            unit_kind = 'standard'

            AND dimension_code IS NOT NULL

            AND dimension_code IN (
              'count',
              'mass',
              'volume',
              'length'
            )

            AND reference_factor_num IS NOT NULL
            AND reference_factor_num > 0

            AND reference_factor_den IS NOT NULL
            AND reference_factor_den > 0
          )

          OR

          (
            unit_kind = 'package'

            AND dimension_code IS NULL

            AND reference_factor_num IS NULL
            AND reference_factor_den IS NULL
          )

        ),

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* دسته‌بندی محصولات */
      CREATE TABLE IF NOT EXISTS categories (

        id TEXT PRIMARY KEY,

        name TEXT NOT NULL
          CHECK (length(trim(name)) > 0),

        normalized_name TEXT NOT NULL
          CHECK (length(trim(normalized_name)) > 0),

        description TEXT,

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL,

        created_by_user_id TEXT,

        updated_at TEXT,

        updated_by_user_id TEXT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (updated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* شاخص‌های ارز، واحد و دسته‌بندی */
      CREATE INDEX IF NOT EXISTS idx_exchange_rates_lookup
      ON exchange_rates (
        from_currency_code,
        to_currency_code,
        effective_at DESC
      );

      CREATE INDEX IF NOT EXISTS idx_units_active
      ON units(is_active);

      CREATE UNIQUE INDEX IF NOT EXISTS ux_categories_active_name
      ON categories(normalized_name)
      WHERE is_active = 1;


      /* =====================================
         ۳. کالاها، واحدهای کالا و قیمت‌ها
      ===================================== */

      /* جدول اصلی کالاها */
      CREATE TABLE IF NOT EXISTS products (

        id TEXT PRIMARY KEY,

        code TEXT NOT NULL COLLATE NOCASE UNIQUE
          CHECK (
            length(trim(code)) > 0
            AND code = trim(code)
          ),

        name TEXT NOT NULL
          CHECK (length(trim(name)) > 0),

        normalized_name TEXT NOT NULL
          CHECK (length(trim(normalized_name)) > 0),

        category_id TEXT NOT NULL,

        base_unit_id TEXT NOT NULL,

        base_quantity_decimal_places INTEGER NOT NULL
          CHECK (base_quantity_decimal_places BETWEEN 0 AND 6),

        target_profit_margin_basis_points INTEGER NOT NULL DEFAULT 0
          CHECK (
            typeof(target_profit_margin_basis_points) = 'integer'
            AND target_profit_margin_basis_points BETWEEN 0 AND 100000
          ),

        has_custom_profit_margin INTEGER NOT NULL DEFAULT 0
          CHECK (has_custom_profit_margin IN (0, 1)),

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        updated_at TEXT,

        updated_by_user_id TEXT,

        CHECK (
          (
            updated_at IS NULL
            AND updated_by_user_id IS NULL
          )
          OR
          (
            updated_at IS NOT NULL
            AND updated_by_user_id IS NOT NULL
          )
        ),

        FOREIGN KEY (category_id)
          REFERENCES categories(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (base_unit_id)
          REFERENCES units(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (updated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* واحدهای مجاز هر کالا */
      CREATE TABLE IF NOT EXISTS product_units (

        id TEXT PRIMARY KEY,

        product_id TEXT NOT NULL,

        unit_id TEXT NOT NULL,

        is_base_unit INTEGER NOT NULL DEFAULT 0
          CHECK (is_base_unit IN (0, 1)),

        conversion_num INTEGER,

        conversion_den INTEGER,

        input_decimal_places INTEGER NOT NULL
          CHECK (input_decimal_places BETWEEN 0 AND 6),

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        deactivated_at TEXT,

        deactivated_by_user_id TEXT,

        UNIQUE (id, product_id),

        CHECK (

          (
            conversion_num IS NULL
            AND conversion_den IS NULL
          )

          OR

          (
            typeof(conversion_num) = 'integer'
            AND conversion_num > 0

            AND typeof(conversion_den) = 'integer'
            AND conversion_den > 0
          )

        ),

        CHECK (

          (
            is_active = 1
            AND deactivated_at IS NULL
            AND deactivated_by_user_id IS NULL
          )

          OR

          (
            is_active = 0
            AND deactivated_at IS NOT NULL
            AND deactivated_by_user_id IS NOT NULL
          )

        ),

        FOREIGN KEY (product_id)
          REFERENCES products(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (unit_id)
          REFERENCES units(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (deactivated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* سوابق قیمت کالا */
      CREATE TABLE IF NOT EXISTS product_prices (

        id TEXT PRIMARY KEY,

        product_id TEXT NOT NULL,

        product_unit_id TEXT NOT NULL,

        currency_code TEXT NOT NULL,

        price_type TEXT NOT NULL
          CHECK (price_type IN ('purchase', 'sale')),

        unit_price_scaled INTEGER NOT NULL
          CHECK (
            typeof(unit_price_scaled) = 'integer'
            AND unit_price_scaled >= 0
          ),

        is_current INTEGER NOT NULL DEFAULT 1
          CHECK (is_current IN (0, 1)),

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        note TEXT,

        FOREIGN KEY (product_id)
          REFERENCES products(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (product_unit_id, product_id)
          REFERENCES product_units(id, product_id)
          ON DELETE RESTRICT,

        FOREIGN KEY (currency_code)
          REFERENCES currencies(code)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* قواعد سود پلکانی دسته‌بندی برای گروه‌های مشتری */
      CREATE TABLE IF NOT EXISTS category_profit_rules (
        id TEXT PRIMARY KEY,
        category_id TEXT NOT NULL,
        customer_group TEXT NOT NULL
          CHECK (customer_group IN ('retail', 'wholesale', 'partner')),
        minimum_cost_scaled INTEGER NOT NULL
          CHECK (
            typeof(minimum_cost_scaled) = 'integer'
            AND minimum_cost_scaled >= 0
          ),
        adjustment_type TEXT NOT NULL
          CHECK (adjustment_type IN ('percentage', 'fixed')),
        adjustment_value INTEGER NOT NULL
          CHECK (
            typeof(adjustment_value) = 'integer'
            AND adjustment_value >= 0
          ),
        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        updated_at TEXT,
        updated_by_user_id TEXT,
        UNIQUE (category_id, customer_group, minimum_cost_scaled),
        CHECK (
          (adjustment_type = 'percentage' AND adjustment_value BETWEEN 0 AND 100000)
          OR
          (adjustment_type = 'fixed' AND adjustment_value <= 9007199254740991)
        ),
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
        FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_category_profit_rules_lookup
        ON category_profit_rules(category_id, customer_group, minimum_cost_scaled DESC)
        WHERE is_active = 1;

      /* شاخص‌های کالاها */
      CREATE INDEX IF NOT EXISTS idx_products_normalized_name
      ON products(normalized_name);

      CREATE INDEX IF NOT EXISTS idx_products_category_active
      ON products(category_id, is_active);

      CREATE UNIQUE INDEX IF NOT EXISTS ux_product_units_active_product_unit
      ON product_units(product_id, unit_id)
      WHERE is_active = 1;

      CREATE UNIQUE INDEX IF NOT EXISTS ux_product_units_one_active_base
      ON product_units(product_id)
      WHERE is_active = 1 AND is_base_unit = 1;

      CREATE INDEX IF NOT EXISTS idx_product_units_product_active
      ON product_units(product_id, is_active);

      CREATE UNIQUE INDEX IF NOT EXISTS ux_product_prices_current
      ON product_prices(
        product_id,
        product_unit_id,
        currency_code,
        price_type
      )
      WHERE is_current = 1;

      CREATE INDEX IF NOT EXISTS idx_product_prices_history
      ON product_prices(product_id, price_type, created_at DESC);


      /* اعتبارسنجی کالا در درج */
      CREATE TRIGGER IF NOT EXISTS trg_products_validate_insert
      BEFORE INSERT ON products
      BEGIN
        SELECT CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM categories
            WHERE id = NEW.category_id AND is_active = 1
          )
          THEN RAISE(ABORT, 'Product category must be active.')
        END;

        SELECT CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM units
            WHERE id = NEW.base_unit_id
              AND unit_kind = 'standard'
              AND is_active = 1
          )
          THEN RAISE(ABORT, 'Product base unit must be an active standard unit.')
        END;
      END;


      /* اعتبارسنجی کالا در ویرایش */
      CREATE TRIGGER IF NOT EXISTS trg_products_validate_update
      BEFORE UPDATE OF category_id, base_unit_id ON products
      BEGIN
        SELECT CASE
          WHEN NEW.category_id <> OLD.category_id
            AND NOT EXISTS (
              SELECT 1 FROM categories
              WHERE id = NEW.category_id AND is_active = 1
            )
          THEN RAISE(ABORT, 'Product category must be active.')
        END;

        SELECT CASE
          WHEN NEW.base_unit_id <> OLD.base_unit_id
            AND NOT EXISTS (
              SELECT 1 FROM units
              WHERE id = NEW.base_unit_id
                AND unit_kind = 'standard'
                AND is_active = 1
            )
          THEN RAISE(ABORT, 'Product base unit must be an active standard unit.')
        END;
      END;


      /* جلوگیری از حذف کالا */
      CREATE TRIGGER IF NOT EXISTS trg_products_no_delete
      BEFORE DELETE ON products
      BEGIN
        SELECT RAISE(ABORT, 'Products cannot be deleted; deactivate them instead.');
      END;


      /* اعتبارسنجی واحد کالا در درج */
      CREATE TRIGGER IF NOT EXISTS trg_product_units_validate_insert
      BEFORE INSERT ON product_units
      BEGIN
        SELECT CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM products
            WHERE id = NEW.product_id AND is_active = 1
          )
          THEN RAISE(ABORT, 'Product must be active when adding a product unit.')
        END;

        SELECT CASE
          WHEN NEW.is_active <> 1
            OR NOT EXISTS (
              SELECT 1 FROM units
              WHERE id = NEW.unit_id AND is_active = 1
            )
          THEN RAISE(ABORT, 'A new product unit must use an active unit.')
        END;

        SELECT CASE
          WHEN NEW.is_base_unit = 1
            AND NOT EXISTS (
              SELECT 1
              FROM products p
              JOIN units u ON u.id = p.base_unit_id
              WHERE p.id = NEW.product_id
                AND p.base_unit_id = NEW.unit_id
                AND u.unit_kind = 'standard'
                AND NEW.conversion_num = 1
                AND NEW.conversion_den = 1
            )
          THEN RAISE(ABORT, 'The base product unit must match the product base unit and use ratio 1/1.')
        END;

        SELECT CASE
          WHEN NEW.is_base_unit = 0
            AND EXISTS (
              SELECT 1 FROM products
              WHERE id = NEW.product_id AND base_unit_id = NEW.unit_id
            )
          THEN RAISE(ABORT, 'The product base unit must be marked as the base row.')
        END;

        SELECT CASE
          WHEN EXISTS (
            SELECT 1
            FROM products p
            JOIN units candidate ON candidate.id = NEW.unit_id
            JOIN units base ON base.id = p.base_unit_id
            WHERE p.id = NEW.product_id
              AND candidate.unit_kind = 'standard'
              AND (
                candidate.dimension_code <> base.dimension_code
                OR (
                  NEW.is_base_unit = 0
                  AND (
                    NEW.conversion_num IS NOT NULL
                    OR NEW.conversion_den IS NOT NULL
                  )
                )
              )
          )
          THEN RAISE(ABORT, 'Standard product units must share the base dimension and must not store a product conversion ratio.')
        END;

        SELECT CASE
          WHEN EXISTS (
            SELECT 1 FROM units
            WHERE id = NEW.unit_id AND unit_kind = 'package'
          )
          AND (
            NEW.is_base_unit = 1
            OR NEW.conversion_num IS NULL
            OR NEW.conversion_den IS NULL
            OR NEW.conversion_num <= 0
            OR NEW.conversion_den <= 0
          )
          THEN RAISE(ABORT, 'Package units require a positive product-specific conversion ratio and cannot be the base unit.')
        END;
      END;


      /* حفاظت از فیلدهای واحد کالا */
      CREATE TRIGGER IF NOT EXISTS trg_product_units_immutable_fields
      BEFORE UPDATE OF
        product_id,
        unit_id,
        is_base_unit,
        conversion_num,
        conversion_den,
        input_decimal_places,
        created_at,
        created_by_user_id
      ON product_units
      BEGIN
        SELECT RAISE(ABORT, 'Product unit definitions are immutable; create a new version instead.');
      END;


      /* جلوگیری از فعال‌سازی مجدد واحد کالا */
      CREATE TRIGGER IF NOT EXISTS trg_product_units_no_reactivation
      BEFORE UPDATE OF is_active ON product_units
      WHEN OLD.is_active = 0 AND NEW.is_active = 1
      BEGIN
        SELECT RAISE(ABORT, 'An inactive product unit cannot be reactivated; create a new version instead.');
      END;


      /* جلوگیری از غیرفعال‌سازی واحد مبنای جاری */
      CREATE TRIGGER IF NOT EXISTS trg_product_units_prevent_current_base_deactivation
      BEFORE UPDATE OF is_active ON product_units
      WHEN OLD.is_active = 1
        AND NEW.is_active = 0
        AND OLD.is_base_unit = 1
        AND EXISTS (
          SELECT 1 FROM products
          WHERE id = OLD.product_id AND base_unit_id = OLD.unit_id
        )
      BEGIN
        SELECT RAISE(ABORT, 'The current base unit cannot be deactivated before changing the product base unit.');
      END;


      /* حفاظت از اطلاعات غیرفعال‌سازی */
      CREATE TRIGGER IF NOT EXISTS trg_product_units_deactivation_metadata_immutable
      BEFORE UPDATE OF deactivated_at, deactivated_by_user_id ON product_units
      WHEN OLD.deactivated_at IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'Product unit deactivation history is immutable.');
      END;


      /* جلوگیری از حذف واحد کالا */
      CREATE TRIGGER IF NOT EXISTS trg_product_units_no_delete
      BEFORE DELETE ON product_units
      BEGIN
        SELECT RAISE(ABORT, 'Product unit history cannot be deleted.');
      END;


      /* اعتبارسنجی درج قیمت */
      CREATE TRIGGER IF NOT EXISTS trg_product_prices_validate_insert
      BEFORE INSERT ON product_prices
      BEGIN
        SELECT CASE
          WHEN NOT EXISTS (
            SELECT 1
            FROM products p
            JOIN product_units pu ON pu.product_id = p.id
            JOIN currencies c ON c.code = NEW.currency_code
            WHERE p.id = NEW.product_id
              AND p.is_active = 1
              AND pu.id = NEW.product_unit_id
              AND pu.is_active = 1
              AND c.is_active = 1
          )
          THEN RAISE(ABORT, 'A price requires an active product, active product unit and active currency.')
        END;
      END;


      /* حفاظت از تاریخچه قیمت */
      CREATE TRIGGER IF NOT EXISTS trg_product_prices_immutable_fields
      BEFORE UPDATE OF
        id,
        product_id,
        product_unit_id,
        currency_code,
        price_type,
        unit_price_scaled,
        created_at,
        created_by_user_id,
        note
      ON product_prices
      BEGIN
        SELECT RAISE(ABORT, 'Price history is immutable; create a new price record instead.');
      END;


      CREATE TRIGGER IF NOT EXISTS trg_product_prices_no_reactivation
      BEFORE UPDATE OF is_current ON product_prices
      WHEN OLD.is_current = 0 AND NEW.is_current = 1
      BEGIN
        SELECT RAISE(ABORT, 'A historical price cannot become current again; create a new price record instead.');
      END;


      CREATE TRIGGER IF NOT EXISTS trg_product_prices_no_delete
      BEFORE DELETE ON product_prices
      BEGIN
        SELECT RAISE(ABORT, 'Product price history cannot be deleted.');
      END;


      /* غیرفعال‌سازی قیمت‌های جاری هنگام غیرفعال‌شدن واحد */
      CREATE TRIGGER IF NOT EXISTS trg_product_units_deactivate_current_prices
      AFTER UPDATE OF is_active ON product_units
      WHEN OLD.is_active = 1 AND NEW.is_active = 0
      BEGIN
        UPDATE product_prices
        SET is_current = 0
        WHERE product_unit_id = OLD.id AND is_current = 1;
      END;


      /* =====================================
         ۴. طرف‌حساب‌ها
      ===================================== */

      /* نقش‌های طرف‌حساب */
      CREATE TABLE IF NOT EXISTS party_roles (

        role_code TEXT PRIMARY KEY COLLATE NOCASE
          CHECK (
            length(trim(role_code)) > 0
            AND role_code = lower(role_code)
          ),

        role_name TEXT NOT NULL
          CHECK (length(trim(role_name)) > 0),

        is_system_role INTEGER NOT NULL DEFAULT 1
          CHECK (is_system_role IN (0, 1)),

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL

      );


      /* هویت اصلی طرف‌حساب‌ها */
      CREATE TABLE IF NOT EXISTS parties (

        id TEXT PRIMARY KEY,

        party_code TEXT NOT NULL UNIQUE COLLATE NOCASE,

        party_type TEXT NOT NULL
          CHECK (party_type IN ('person', 'company', 'system')),

        name TEXT NOT NULL
          CHECK (length(trim(name)) > 0),

        normalized_name TEXT NOT NULL
          CHECK (length(trim(normalized_name)) > 0),

        pricing_group TEXT NOT NULL DEFAULT 'retail'
          CHECK (pricing_group IN ('retail', 'wholesale', 'partner')),

        system_code TEXT,

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        deactivated_at TEXT,

        deactivated_by_user_id TEXT,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT,

        updated_at TEXT,

        updated_by_user_id TEXT,

        CHECK (

          (
            party_type = 'system'
            AND system_code IS NOT NULL
            AND length(trim(system_code)) > 0
          )

          OR

          (
            party_type IN ('person', 'company')
            AND system_code IS NULL
          )

        ),

        CHECK (

          (
            updated_at IS NULL
            AND updated_by_user_id IS NULL
          )

          OR

          (
            updated_at IS NOT NULL
            AND updated_by_user_id IS NOT NULL
          )

        ),

        CHECK (

          (
            is_active = 1
            AND deactivated_at IS NULL
            AND deactivated_by_user_id IS NULL
          )

          OR

          (
            is_active = 0
            AND deactivated_at IS NOT NULL
            AND deactivated_by_user_id IS NOT NULL
          )

        ),

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (updated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (deactivated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* نقش‌های اختصاص‌یافته به طرف‌حساب‌ها */
      CREATE TABLE IF NOT EXISTS party_role_assignments (

        id TEXT PRIMARY KEY,

        party_id TEXT NOT NULL,

        role_code TEXT NOT NULL,

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL,

        created_by_user_id TEXT,

        deactivated_at TEXT,

        deactivated_by_user_id TEXT,

        CHECK (

          (
            is_active = 1
            AND deactivated_at IS NULL
            AND deactivated_by_user_id IS NULL
          )

          OR

          (
            is_active = 0
            AND deactivated_at IS NOT NULL
            AND deactivated_by_user_id IS NOT NULL
          )

        ),

        FOREIGN KEY (party_id)
          REFERENCES parties(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (role_code)
          REFERENCES party_roles(role_code)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (deactivated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* اطلاعات تماس طرف‌حساب‌ها */
      CREATE TABLE IF NOT EXISTS party_contacts (

        id TEXT PRIMARY KEY,

        party_id TEXT NOT NULL,

        contact_type TEXT NOT NULL
          CHECK (
            contact_type IN ('phone', 'email', 'address', 'other')
          ),

        contact_value TEXT NOT NULL
          CHECK (length(trim(contact_value)) > 0),

        normalized_value TEXT NOT NULL
          CHECK (length(trim(normalized_value)) > 0),

        label TEXT,

        is_primary INTEGER NOT NULL DEFAULT 0
          CHECK (is_primary IN (0, 1)),

        is_active INTEGER NOT NULL DEFAULT 1
          CHECK (is_active IN (0, 1)),

        created_at TEXT NOT NULL,

        created_by_user_id TEXT,

        deactivated_at TEXT,

        deactivated_by_user_id TEXT,

        CHECK (is_active = 1 OR is_primary = 0),

        CHECK (

          (
            is_active = 1
            AND deactivated_at IS NULL
            AND deactivated_by_user_id IS NULL
          )

          OR

          (
            is_active = 0
            AND deactivated_at IS NOT NULL
            AND deactivated_by_user_id IS NOT NULL
          )

        ),

        FOREIGN KEY (party_id)
          REFERENCES parties(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (deactivated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* تاریخچه تصمیم‌های شناسایی هویت */
      CREATE TABLE IF NOT EXISTS party_identity_decisions (

        id TEXT PRIMARY KEY,

        input_name_snapshot TEXT NOT NULL,

        normalized_input_name TEXT NOT NULL,

        input_contact_type TEXT,

        input_contact_value_snapshot TEXT,

        normalized_input_contact TEXT,

        candidate_party_ids_json TEXT NOT NULL DEFAULT '[]',

        decision_type TEXT NOT NULL
          CHECK (
            decision_type IN (
              'matched_existing',
              'created_new',
              'linked_contact',
              'kept_separate',
              'contact_conflict_resolved',
              'manual_selection'
            )
          ),

        result_party_id TEXT,

        notes TEXT,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        CHECK (

          (
            input_contact_type IS NULL
            AND input_contact_value_snapshot IS NULL
            AND normalized_input_contact IS NULL
          )

          OR

          (
            input_contact_type IS NOT NULL
            AND input_contact_type IN ('phone', 'email', 'address', 'other')
            AND input_contact_value_snapshot IS NOT NULL
            AND normalized_input_contact IS NOT NULL
          )

        ),

        FOREIGN KEY (result_party_id)
          REFERENCES parties(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* شمارنده کد طرف‌حساب‌ها */
      CREATE TABLE IF NOT EXISTS party_counters (

        sequence_key TEXT PRIMARY KEY,

        last_value INTEGER NOT NULL DEFAULT 0
          CHECK (last_value >= 0),

        updated_at TEXT NOT NULL

      );


      /* شاخص‌های طرف‌حساب */
      CREATE INDEX IF NOT EXISTS idx_parties_normalized_name
      ON parties(normalized_name, is_active);

      CREATE INDEX IF NOT EXISTS idx_parties_active
      ON parties(is_active);

      CREATE UNIQUE INDEX IF NOT EXISTS ux_parties_system_code
      ON parties(system_code)
      WHERE system_code IS NOT NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS ux_party_role_assignments_active
      ON party_role_assignments(party_id, role_code)
      WHERE is_active = 1;

      CREATE INDEX IF NOT EXISTS idx_party_role_assignments_party
      ON party_role_assignments(party_id, is_active);

      CREATE INDEX IF NOT EXISTS idx_party_contacts_search
      ON party_contacts(contact_type, normalized_value, is_active);

      CREATE UNIQUE INDEX IF NOT EXISTS ux_party_contacts_active_duplicate
      ON party_contacts(party_id, contact_type, normalized_value)
      WHERE is_active = 1;

      CREATE UNIQUE INDEX IF NOT EXISTS ux_party_contacts_one_primary
      ON party_contacts(party_id, contact_type)
      WHERE is_active = 1 AND is_primary = 1;

      CREATE INDEX IF NOT EXISTS idx_party_identity_decisions_created
      ON party_identity_decisions(created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_party_identity_decisions_result
      ON party_identity_decisions(result_party_id);


      /* حفاظت از هویت طرف‌حساب */
      CREATE TRIGGER IF NOT EXISTS prevent_party_delete
      BEFORE DELETE ON parties
      BEGIN
        SELECT RAISE(ABORT, 'Parties cannot be deleted; deactivate them instead.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_identity_change
      BEFORE UPDATE OF
        id, party_code, party_type, system_code,
        created_at, created_by_user_id
      ON parties
      BEGIN
        SELECT RAISE(ABORT, 'Party identity fields are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_system_party_deactivation
      BEFORE UPDATE OF is_active ON parties
      WHEN OLD.party_type = 'system' AND NEW.is_active = 0
      BEGIN
        SELECT RAISE(ABORT, 'System parties cannot be deactivated.');
      END;


      /* حفاظت از نقش‌ها */
      CREATE TRIGGER IF NOT EXISTS prevent_party_role_delete
      BEFORE DELETE ON party_roles
      BEGIN
        SELECT RAISE(ABORT, 'Party role definitions cannot be deleted.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_role_code_change
      BEFORE UPDATE OF role_code ON party_roles
      BEGIN
        SELECT RAISE(ABORT, 'Party role codes are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS validate_party_role_assignment_insert
      BEFORE INSERT ON party_role_assignments
      BEGIN
        SELECT CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM parties
            WHERE id = NEW.party_id AND is_active = 1
          )
          THEN RAISE(ABORT, 'An active party is required for role assignment.')
        END;

        SELECT CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM party_roles
            WHERE role_code = NEW.role_code AND is_active = 1
          )
          THEN RAISE(ABORT, 'An active party role is required.')
        END;

        SELECT CASE
          WHEN EXISTS (
            SELECT 1 FROM parties
            WHERE id = NEW.party_id AND party_type = 'system'
          )
          AND NEW.role_code <> 'customer'
          THEN RAISE(ABORT, 'System parties can only have the customer role.')
        END;
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_role_assignment_identity_change
      BEFORE UPDATE OF
        party_id, role_code, created_at, created_by_user_id
      ON party_role_assignments
      BEGIN
        SELECT RAISE(ABORT, 'Party role assignment identity is immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_role_assignment_delete
      BEFORE DELETE ON party_role_assignments
      BEGIN
        SELECT RAISE(ABORT, 'Party role assignments cannot be deleted.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_role_assignment_reactivation
      BEFORE UPDATE OF is_active ON party_role_assignments
      WHEN OLD.is_active = 0 AND NEW.is_active = 1
      BEGIN
        SELECT RAISE(ABORT, 'A historical role assignment cannot be reactivated.');
      END;


      /* حفاظت از اطلاعات تماس */
      CREATE TRIGGER IF NOT EXISTS validate_party_contact_insert
      BEFORE INSERT ON party_contacts
      WHEN NOT EXISTS (
        SELECT 1 FROM parties
        WHERE id = NEW.party_id
          AND is_active = 1
          AND party_type <> 'system'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Contact information requires an active person or company.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_contact_identity_change
      BEFORE UPDATE OF
        id, party_id, contact_type, contact_value, normalized_value,
        created_at, created_by_user_id
      ON party_contacts
      BEGIN
        SELECT RAISE(ABORT, 'Party contact identity is immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_contact_delete
      BEFORE DELETE ON party_contacts
      BEGIN
        SELECT RAISE(ABORT, 'Party contacts cannot be deleted; deactivate them instead.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_contact_reactivation
      BEFORE UPDATE OF is_active ON party_contacts
      WHEN OLD.is_active = 0 AND NEW.is_active = 1
      BEGIN
        SELECT RAISE(ABORT, 'An inactive contact cannot be reactivated; create a new contact instead.');
      END;


      /* حفاظت از تاریخچه تصمیم هویتی */
      CREATE TRIGGER IF NOT EXISTS prevent_party_identity_decision_update
      BEFORE UPDATE ON party_identity_decisions
      BEGIN
        SELECT RAISE(ABORT, 'Party identity decisions are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_party_identity_decision_delete
      BEFORE DELETE ON party_identity_decisions
      BEGIN
        SELECT RAISE(ABORT, 'Party identity decisions cannot be deleted.');
      END;


      /* =====================================
         ۵. اسناد انبار، گردش موجودی و FIFO
      ===================================== */

      /* اسناد انبار (با party_id از ابتدا) */
      CREATE TABLE IF NOT EXISTS inventory_documents (

        id TEXT PRIMARY KEY,

        document_number TEXT NOT NULL UNIQUE COLLATE NOCASE
          CHECK (length(trim(document_number)) > 0),

        document_type TEXT NOT NULL
          CHECK (
            document_type IN (
              'purchase',
              'sales_return',
              'opening',
              'other',
              'sale',
              'purchase_return',
              'adjustment_in',
              'adjustment_out'
            )
          ),

        document_date TEXT NOT NULL
          CHECK (
            date(document_date) IS NOT NULL
            AND date(document_date) = document_date
          ),

        status TEXT NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft', 'posted', 'cancelled')),

        source_party_type TEXT
          CHECK (
            source_party_type IS NULL
            OR source_party_type IN ('supplier', 'customer', 'other')
          ),

        source_party_name TEXT,

        source_invoice_number TEXT,

        reason TEXT,

        notes TEXT,

        customer_price_group TEXT NOT NULL DEFAULT 'retail'
          CHECK (customer_price_group IN ('retail', 'wholesale', 'partner')),

        /* اتصال اختیاری به طرف‌حساب */
        party_id TEXT,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        updated_at TEXT,

        updated_by_user_id TEXT,

        posted_at TEXT,

        posted_by_user_id TEXT,

        cancelled_at TEXT,

        cancelled_by_user_id TEXT,

        CHECK (
          (updated_at IS NULL AND updated_by_user_id IS NULL)
          OR
          (updated_at IS NOT NULL AND updated_by_user_id IS NOT NULL)
        ),

        CHECK (

          (
            status = 'draft'
            AND posted_at IS NULL
            AND posted_by_user_id IS NULL
            AND cancelled_at IS NULL
            AND cancelled_by_user_id IS NULL
          )

          OR

          (
            status = 'posted'
            AND posted_at IS NOT NULL
            AND posted_by_user_id IS NOT NULL
            AND cancelled_at IS NULL
            AND cancelled_by_user_id IS NULL
          )

          OR

          (
            status = 'cancelled'
            AND posted_at IS NULL
            AND posted_by_user_id IS NULL
            AND cancelled_at IS NOT NULL
            AND cancelled_by_user_id IS NOT NULL
          )

        ),

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (updated_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (posted_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (cancelled_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (party_id)
          REFERENCES parties(id)
          ON DELETE RESTRICT

      );


      /* اقلام اسناد انبار */
      CREATE TABLE IF NOT EXISTS inventory_document_items (

        id TEXT PRIMARY KEY,

        document_id TEXT NOT NULL,

        line_number INTEGER NOT NULL
          CHECK (line_number > 0),

        product_id TEXT NOT NULL,

        product_unit_id TEXT NOT NULL,

        product_code_snapshot TEXT NOT NULL,

        product_name_snapshot TEXT NOT NULL
          CHECK (length(trim(product_name_snapshot)) > 0),

        unit_name_snapshot TEXT NOT NULL
          CHECK (length(trim(unit_name_snapshot)) > 0),

        unit_symbol_snapshot TEXT,

        conversion_num INTEGER NOT NULL
          CHECK (conversion_num > 0),

        conversion_den INTEGER NOT NULL
          CHECK (conversion_den > 0),

        quantity_scaled INTEGER NOT NULL
          CHECK (
            typeof(quantity_scaled) = 'integer'
            AND quantity_scaled > 0
          ),

        base_quantity_scaled INTEGER NOT NULL
          CHECK (
            typeof(base_quantity_scaled) = 'integer'
            AND base_quantity_scaled > 0
          ),

        unit_price_scaled INTEGER
          CHECK (
            unit_price_scaled IS NULL
            OR (
              typeof(unit_price_scaled) = 'integer'
              AND unit_price_scaled >= 0
            )
          ),

        currency_code TEXT,

        valuation_currency_code TEXT,

        exchange_rate_num INTEGER,

        exchange_rate_den INTEGER,

        notes TEXT,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        UNIQUE (document_id, line_number),

        UNIQUE (id, product_id, document_id),

        CHECK (

          (
            unit_price_scaled IS NULL
            AND currency_code IS NULL
            AND valuation_currency_code IS NULL
            AND exchange_rate_num IS NULL
            AND exchange_rate_den IS NULL
          )

          OR

          (
            unit_price_scaled IS NOT NULL
            AND currency_code IS NOT NULL
            AND valuation_currency_code IS NOT NULL
            AND exchange_rate_num IS NOT NULL
            AND exchange_rate_num > 0
            AND exchange_rate_den IS NOT NULL
            AND exchange_rate_den > 0
          )

        ),

        FOREIGN KEY (document_id)
          REFERENCES inventory_documents(id)
          ON DELETE CASCADE,

        FOREIGN KEY (product_id)
          REFERENCES products(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (product_unit_id, product_id)
          REFERENCES product_units(id, product_id)
          ON DELETE RESTRICT,

        FOREIGN KEY (currency_code)
          REFERENCES currencies(code)
          ON DELETE RESTRICT,

        FOREIGN KEY (valuation_currency_code)
          REFERENCES currencies(code)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* گردش موجودی انبار */
      CREATE TABLE IF NOT EXISTS inventory_movements (

        id TEXT PRIMARY KEY,

        document_id TEXT NOT NULL,

        document_item_id TEXT NOT NULL,

        product_id TEXT NOT NULL,

        movement_direction TEXT NOT NULL
          CHECK (movement_direction IN ('in', 'out')),

        base_quantity_scaled INTEGER NOT NULL
          CHECK (
            typeof(base_quantity_scaled) = 'integer'
            AND base_quantity_scaled > 0
          ),

        movement_at TEXT NOT NULL,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        UNIQUE (document_item_id),

        UNIQUE (id, product_id),

        FOREIGN KEY (document_id)
          REFERENCES inventory_documents(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (document_item_id, product_id, document_id)
          REFERENCES inventory_document_items (id, product_id, document_id)
          ON DELETE RESTRICT,

        FOREIGN KEY (product_id)
          REFERENCES products(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* لایه‌های بهای تمام‌شده FIFO */
      CREATE TABLE IF NOT EXISTS inventory_cost_layers (

        id TEXT PRIMARY KEY,

        source_movement_id TEXT NOT NULL UNIQUE,

        product_id TEXT NOT NULL,

        received_at TEXT NOT NULL,

        original_quantity_base_scaled INTEGER NOT NULL
          CHECK (
            typeof(original_quantity_base_scaled) = 'integer'
            AND original_quantity_base_scaled > 0
          ),

        unit_cost_scaled INTEGER NOT NULL
          CHECK (
            typeof(unit_cost_scaled) = 'integer'
            AND unit_cost_scaled >= 0
          ),

        valuation_currency_code TEXT NOT NULL,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        UNIQUE (id, product_id, valuation_currency_code),

        FOREIGN KEY (source_movement_id, product_id)
          REFERENCES inventory_movements(id, product_id)
          ON DELETE RESTRICT,

        FOREIGN KEY (product_id)
          REFERENCES products(id)
          ON DELETE RESTRICT,

        FOREIGN KEY (valuation_currency_code)
          REFERENCES currencies(code)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* تخصیص خروج کالا به لایه‌های FIFO */
      CREATE TABLE IF NOT EXISTS inventory_fifo_allocations (

        id TEXT PRIMARY KEY,

        outbound_movement_id TEXT NOT NULL,

        cost_layer_id TEXT NOT NULL,

        product_id TEXT NOT NULL,

        allocated_quantity_base_scaled INTEGER NOT NULL
          CHECK (
            typeof(allocated_quantity_base_scaled) = 'integer'
            AND allocated_quantity_base_scaled > 0
          ),

        unit_cost_scaled INTEGER NOT NULL
          CHECK (
            typeof(unit_cost_scaled) = 'integer'
            AND unit_cost_scaled >= 0
          ),

        allocated_cost_scaled INTEGER NOT NULL
          CHECK (
            typeof(allocated_cost_scaled) = 'integer'
            AND allocated_cost_scaled >= 0
          ),

        valuation_currency_code TEXT NOT NULL,

        created_at TEXT NOT NULL,

        created_by_user_id TEXT NOT NULL,

        UNIQUE (outbound_movement_id, cost_layer_id),

        FOREIGN KEY (outbound_movement_id, product_id)
          REFERENCES inventory_movements(id, product_id)
          ON DELETE RESTRICT,

        FOREIGN KEY (cost_layer_id, product_id, valuation_currency_code)
          REFERENCES inventory_cost_layers (id, product_id, valuation_currency_code)
          ON DELETE RESTRICT,

        FOREIGN KEY (created_by_user_id)
          REFERENCES users(id)
          ON DELETE RESTRICT

      );


      /* شاخص‌های انبار */
      CREATE INDEX IF NOT EXISTS idx_inventory_documents_type_date
      ON inventory_documents (document_type, document_date DESC);

      CREATE INDEX IF NOT EXISTS idx_inventory_documents_status_date
      ON inventory_documents (status, document_date DESC);

      CREATE INDEX IF NOT EXISTS idx_inventory_documents_created_by
      ON inventory_documents (created_by_user_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_inventory_documents_party_date
      ON inventory_documents (party_id, document_date DESC);

      CREATE INDEX IF NOT EXISTS idx_inventory_document_items_document
      ON inventory_document_items (document_id, line_number);

      CREATE INDEX IF NOT EXISTS idx_inventory_document_items_product
      ON inventory_document_items(product_id);

      CREATE INDEX IF NOT EXISTS idx_inventory_movements_product_date
      ON inventory_movements (product_id, movement_at, created_at);

      CREATE INDEX IF NOT EXISTS idx_inventory_movements_document
      ON inventory_movements(document_id);

      CREATE INDEX IF NOT EXISTS idx_inventory_cost_layers_product_fifo
      ON inventory_cost_layers (product_id, received_at, created_at, id);

      CREATE INDEX IF NOT EXISTS idx_inventory_fifo_allocations_layer
      ON inventory_fifo_allocations(cost_layer_id);

      CREATE INDEX IF NOT EXISTS idx_inventory_fifo_allocations_outbound
      ON inventory_fifo_allocations(outbound_movement_id);


      /* مشاهده مانده لایه FIFO */
      CREATE VIEW IF NOT EXISTS inventory_cost_layer_balances AS
      SELECT
        layer.id,
        layer.source_movement_id,
        layer.product_id,
        layer.received_at,
        layer.original_quantity_base_scaled,
        layer.unit_cost_scaled,
        layer.valuation_currency_code,
        layer.created_at,
        layer.created_by_user_id,
        layer.original_quantity_base_scaled
          - COALESCE(
              SUM(allocation.allocated_quantity_base_scaled),
              0
            ) AS remaining_quantity_base_scaled
      FROM inventory_cost_layers AS layer
      LEFT JOIN inventory_fifo_allocations AS allocation
        ON allocation.cost_layer_id = layer.id
      GROUP BY layer.id;


      /* محافظت از اسناد ثبت‌شده */
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_update_after_posting
      BEFORE UPDATE ON inventory_documents
      WHEN OLD.status <> 'draft'
      BEGIN
        SELECT RAISE(ABORT, 'Posted or cancelled inventory documents are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_status_reversal
      BEFORE UPDATE OF status ON inventory_documents
      WHEN OLD.status <> 'draft'
        OR NEW.status NOT IN ('posted', 'cancelled')
      BEGIN
        SELECT RAISE(ABORT, 'Invalid inventory document status transition.');
      END;

      CREATE TRIGGER IF NOT EXISTS require_inventory_document_items_before_posting
      BEFORE UPDATE OF status ON inventory_documents
      WHEN OLD.status = 'draft'
        AND NEW.status = 'posted'
        AND NOT EXISTS (
          SELECT 1 FROM inventory_document_items
          WHERE document_id = OLD.id
        )
      BEGIN
        SELECT RAISE(ABORT, 'An inventory document must contain at least one item.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_delete_after_draft
      BEFORE DELETE ON inventory_documents
      WHEN OLD.status <> 'draft'
      BEGIN
        SELECT RAISE(ABORT, 'Only draft inventory documents can be deleted.');
      END;


      /* کنترل اقلام سند */
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_item_insert_after_draft
      BEFORE INSERT ON inventory_document_items
      WHEN COALESCE(
        (SELECT status FROM inventory_documents WHERE id = NEW.document_id),
        ''
      ) <> 'draft'
      BEGIN
        SELECT RAISE(ABORT, 'Inventory document items can only be added to drafts.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_item_update_after_draft
      BEFORE UPDATE ON inventory_document_items
      WHEN
        COALESCE(
          (SELECT status FROM inventory_documents WHERE id = OLD.document_id),
          ''
        ) <> 'draft'
        OR
        COALESCE(
          (SELECT status FROM inventory_documents WHERE id = NEW.document_id),
          ''
        ) <> 'draft'
      BEGIN
        SELECT RAISE(ABORT, 'Only draft inventory document items can be changed.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_item_delete_after_draft
      BEFORE DELETE ON inventory_document_items
      WHEN COALESCE(
        (SELECT status FROM inventory_documents WHERE id = OLD.document_id),
        ''
      ) <> 'draft'
      BEGIN
        SELECT RAISE(ABORT, 'Only draft inventory document items can be deleted.');
      END;


      /* اعتبارسنجی اتصال سند به طرف‌حساب */
      CREATE TRIGGER IF NOT EXISTS validate_inventory_document_party_insert
      BEFORE INSERT ON inventory_documents
      WHEN NEW.party_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM parties
          WHERE id = NEW.party_id AND is_active = 1
        )
      BEGIN
        SELECT RAISE(ABORT, 'An active party is required for a new inventory document.');
      END;

      CREATE TRIGGER IF NOT EXISTS validate_inventory_document_party_update
      BEFORE UPDATE OF party_id ON inventory_documents
      WHEN NEW.party_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM parties
          WHERE id = NEW.party_id AND is_active = 1
        )
      BEGIN
        SELECT RAISE(ABORT, 'An active party is required when assigning a party to a document.');
      END;


      /* کنترل گردش موجودی */
      CREATE TRIGGER IF NOT EXISTS validate_inventory_movement_insert
      BEFORE INSERT ON inventory_movements
      WHEN NOT EXISTS (
        SELECT 1
        FROM inventory_documents AS document
        WHERE document.id = NEW.document_id
          AND document.status = 'posted'
          AND (
            (
              document.document_type IN (
                'purchase', 'sales_return', 'opening',
                'other', 'adjustment_in'
              )
              AND NEW.movement_direction = 'in'
            )
            OR
            (
              document.document_type IN (
                'sale', 'purchase_return', 'adjustment_out'
              )
              AND NEW.movement_direction = 'out'
            )
          )
      )
      BEGIN
        SELECT RAISE(ABORT, 'Inventory movement does not match a posted document type.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_movement_update
      BEFORE UPDATE ON inventory_movements
      BEGIN
        SELECT RAISE(ABORT, 'Inventory movements are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_movement_delete
      BEFORE DELETE ON inventory_movements
      BEGIN
        SELECT RAISE(ABORT, 'Inventory movements cannot be deleted.');
      END;


      /* کنترل ایجاد لایه FIFO */
      CREATE TRIGGER IF NOT EXISTS validate_inventory_cost_layer_insert
      BEFORE INSERT ON inventory_cost_layers
      WHEN NOT EXISTS (
        SELECT 1
        FROM inventory_movements AS movement
        JOIN inventory_documents AS document
          ON document.id = movement.document_id
        WHERE movement.id = NEW.source_movement_id
          AND movement.product_id = NEW.product_id
          AND movement.movement_direction = 'in'
          AND document.status = 'posted'
      )
      BEGIN
        SELECT RAISE(ABORT, 'A FIFO cost layer must originate from a posted inbound movement.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_cost_layer_update
      BEFORE UPDATE ON inventory_cost_layers
      BEGIN
        SELECT RAISE(ABORT, 'FIFO cost layers are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_cost_layer_delete
      BEFORE DELETE ON inventory_cost_layers
      BEGIN
        SELECT RAISE(ABORT, 'FIFO cost layers cannot be deleted.');
      END;


      /* کنترل تخصیص FIFO */
      CREATE TRIGGER IF NOT EXISTS validate_inventory_fifo_allocation_insert
      BEFORE INSERT ON inventory_fifo_allocations
      WHEN
        NOT EXISTS (
          SELECT 1
          FROM inventory_movements AS movement
          JOIN inventory_documents AS document
            ON document.id = movement.document_id
          WHERE movement.id = NEW.outbound_movement_id
            AND movement.product_id = NEW.product_id
            AND movement.movement_direction = 'out'
            AND document.status = 'posted'
        )

        OR

        NOT EXISTS (
          SELECT 1
          FROM inventory_cost_layers AS layer
          WHERE layer.id = NEW.cost_layer_id
            AND layer.product_id = NEW.product_id
            AND layer.valuation_currency_code = NEW.valuation_currency_code
            AND layer.unit_cost_scaled = NEW.unit_cost_scaled
            AND layer.original_quantity_base_scaled
              - COALESCE(
                  (
                    SELECT SUM(allocation.allocated_quantity_base_scaled)
                    FROM inventory_fifo_allocations AS allocation
                    WHERE allocation.cost_layer_id = layer.id
                  ),
                  0
                ) >= NEW.allocated_quantity_base_scaled
        )

        OR

        EXISTS (
          SELECT 1
          FROM inventory_cost_layers AS older_layer
          JOIN inventory_cost_layers AS selected_layer
            ON selected_layer.id = NEW.cost_layer_id
          WHERE older_layer.product_id = NEW.product_id
            AND (
              older_layer.received_at < selected_layer.received_at
              OR (
                older_layer.received_at = selected_layer.received_at
                AND older_layer.created_at < selected_layer.created_at
              )
              OR (
                older_layer.received_at = selected_layer.received_at
                AND older_layer.created_at = selected_layer.created_at
                AND older_layer.id < selected_layer.id
              )
            )
            AND older_layer.original_quantity_base_scaled
              - COALESCE(
                  (
                    SELECT SUM(allocation.allocated_quantity_base_scaled)
                    FROM inventory_fifo_allocations AS allocation
                    WHERE allocation.cost_layer_id = older_layer.id
                  ),
                  0
                ) > 0
        )
      BEGIN
        SELECT RAISE(ABORT, 'FIFO allocation is invalid or violates FIFO order.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_fifo_allocation_update
      BEFORE UPDATE ON inventory_fifo_allocations
      BEGIN
        SELECT RAISE(ABORT, 'FIFO allocations are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_fifo_allocation_delete
      BEFORE DELETE ON inventory_fifo_allocations
      BEGIN
        SELECT RAISE(ABORT, 'FIFO allocations cannot be deleted.');
      END;

    `);


    /* =====================================
       ۶. داده‌های اولیه
    ===================================== */

    /* ثبت ارزهای اولیه */
    const insertCurrency = database.prepare(`
      INSERT OR IGNORE INTO currencies (
        code, name, symbol, minor_unit_digits, is_active, created_at
      )
      VALUES (?, ?, ?, ?, 1, ?)
    `);

    insertCurrency.run('AFN', 'افغانی', '؋', 2, now);
    insertCurrency.run('USD', 'دلار آمریکا', '$', 2, now);


    /* ثبت واحدهای اولیه */
    const initialUnits = [

      { code: 'PIECE', name: 'عدد', symbol: 'عدد', unitKind: 'standard', dimension: 'count', factorNum: 1, factorDen: 1, decimalPlaces: 2 },
      { code: 'PAIR', name: 'جفت', symbol: 'جفت', unitKind: 'standard', dimension: 'count', factorNum: 2, factorDen: 1, decimalPlaces: 2 },
      { code: 'DOZEN', name: 'دوجین', symbol: 'دوجین', unitKind: 'standard', dimension: 'count', factorNum: 12, factorDen: 1, decimalPlaces: 2 },

      { code: 'GRAM', name: 'گرم', symbol: 'g', unitKind: 'standard', dimension: 'mass', factorNum: 1, factorDen: 1, decimalPlaces: 2 },
      { code: 'KG', name: 'کیلوگرم', symbol: 'kg', unitKind: 'standard', dimension: 'mass', factorNum: 1000, factorDen: 1, decimalPlaces: 2 },
      { code: 'TON', name: 'تن', symbol: 't', unitKind: 'standard', dimension: 'mass', factorNum: 1000000, factorDen: 1, decimalPlaces: 2 },

      { code: 'MILLILITER', name: 'میلی‌لیتر', symbol: 'ml', unitKind: 'standard', dimension: 'volume', factorNum: 1, factorDen: 1, decimalPlaces: 2 },
      { code: 'LITER', name: 'لیتر', symbol: 'L', unitKind: 'standard', dimension: 'volume', factorNum: 1000, factorDen: 1, decimalPlaces: 2 },

      { code: 'MILLIMETER', name: 'میلی‌متر', symbol: 'mm', unitKind: 'standard', dimension: 'length', factorNum: 1, factorDen: 1, decimalPlaces: 2 },
      { code: 'CENTIMETER', name: 'سانتی‌متر', symbol: 'cm', unitKind: 'standard', dimension: 'length', factorNum: 10, factorDen: 1, decimalPlaces: 2 },
      { code: 'METER', name: 'متر', symbol: 'm', unitKind: 'standard', dimension: 'length', factorNum: 1000, factorDen: 1, decimalPlaces: 2 },

      { code: 'CARTON', name: 'کارتن', symbol: 'کارتن', unitKind: 'package', dimension: null, factorNum: null, factorDen: null, decimalPlaces: 2 },
      { code: 'BOX', name: 'جعبه', symbol: 'جعبه', unitKind: 'package', dimension: null, factorNum: null, factorDen: null, decimalPlaces: 2 },
      { code: 'PACK', name: 'بسته', symbol: 'بسته', unitKind: 'package', dimension: null, factorNum: null, factorDen: null, decimalPlaces: 2 },
      { code: 'BAG', name: 'کیسه', symbol: 'کیسه', unitKind: 'package', dimension: null, factorNum: null, factorDen: null, decimalPlaces: 2 },

    ];

    const insertUnit = database.prepare(`
      INSERT OR IGNORE INTO units (
        id, code, name, symbol, unit_kind, dimension_code,
        reference_factor_num, reference_factor_den,
        default_decimal_places, is_active, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    for (const unit of initialUnits) {
      insertUnit.run(
        randomUUID(),
        unit.code,
        unit.name,
        unit.symbol,
        unit.unitKind,
        unit.dimension,
        unit.factorNum,
        unit.factorDen,
        unit.decimalPlaces,
        now
      );
    }


    /* ثبت تنظیمات ارز */
    const insertSetting = database.prepare(`
      INSERT OR IGNORE INTO app_settings (
        setting_key, setting_value, updated_at
      )
      VALUES (?, ?, ?)
    `);

    insertSetting.run('base_currency_code', 'AFN', now);
    insertSetting.run('secondary_currency_code', 'USD', now);


    /* ثبت نقش‌های پیش‌فرض طرف‌حساب */
    const initialRoles = [
      { code: 'customer', name: 'مشتری' },
      { code: 'supplier', name: 'تأمین‌کننده' },
      { code: 'employee', name: 'کارمند' },
      { code: 'landlord', name: 'صاحب‌ملک' },
      { code: 'service_provider', name: 'ارائه‌دهنده خدمات' },
      { code: 'other', name: 'سایر' },
      { code: 'loan_lender', name: 'قرض‌دهنده' },
      { code: 'loan_borrower', name: 'قرض‌گیرنده' },
    ];

    const insertRole = database.prepare(`
      INSERT OR IGNORE INTO party_roles (
        role_code, role_name, is_system_role, is_active, created_at
      )
      VALUES (?, ?, 1, 1, ?)
    `);

    for (const role of initialRoles) {
      insertRole.run(role.code, role.name, now);
    }


    /* ایجاد شمارنده طرف‌حساب‌ها */
    database.prepare(`
      INSERT OR IGNORE INTO party_counters (
        sequence_key, last_value, updated_at
      )
      VALUES ('party', 0, ?)
    `).run(now);


    /* ایجاد طرف‌حساب سیستمی مشتری عمومی */
    const publicCustomerId = 'system-party-public-customer';

    database.prepare(`
      INSERT OR IGNORE INTO parties (
        id, party_code, party_type, name, normalized_name,
        system_code, is_active, created_at, created_by_user_id
      )
      VALUES (
        ?, 'SYS-PUBLIC-CUSTOMER', 'system',
        'مشتری عمومی', 'مشتری عمومی',
        'PUBLIC_CUSTOMER', 1, ?, NULL
      )
    `).run(publicCustomerId, now);


    /* اتصال نقش مشتری به مشتری عمومی */
    database.prepare(`
      INSERT OR IGNORE INTO party_role_assignments (
        id, party_id, role_code, is_active, created_at, created_by_user_id
      )
      VALUES (
        'system-public-customer-role', ?, 'customer', 1, ?, NULL
      )
    `).run(publicCustomerId, now);


    /* ثبت نسخه ۱ */
    database.exec('PRAGMA user_version = 1');

    database.exec('COMMIT');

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
   مهاجرت نسخه ۱ به نسخه ۲؛ هسته حسابداری
========================================= */

function migrateVersion1To2(database) {

  const now = new Date().toISOString();

  const accounts = [
    // دارایی‌ها
    ['1000', 'دارایی‌ها', 'asset', 'debit', null, 0, null],
    ['1100', 'دارایی‌های جاری', 'asset', 'debit', '1000', 0, null],
    ['1101', 'صندوق‌ها و وجوه نقد', 'asset', 'debit', '1100', 1, 'cash'],
    ['1102', 'موجودی بانک‌ها', 'asset', 'debit', '1100', 1, 'bank'],
    ['1103', 'وجوه نقد در راه', 'asset', 'debit', '1100', 1, 'cash_in_transit'],
    ['1104', 'دریافتنی از مشتریان', 'asset', 'debit', '1100', 1, 'receivables'],
    ['1105', 'موجودی کالا', 'asset', 'debit', '1100', 1, 'inventory'],
    ['1106', 'پیش‌پرداخت به تأمین‌کنندگان', 'asset', 'debit', '1100', 1, 'supplier_advances'],
    ['1107', 'مالیات قابل بازیافت', 'asset', 'debit', '1100', 1, 'recoverable_tax'],
    ['1108', 'پیش‌پرداخت‌ها و سایر دارایی‌های جاری', 'asset', 'debit', '1100', 1, 'prepayments'],
    ['1200', 'دارایی‌های غیرجاری', 'asset', 'debit', '1000', 0, null],
    ['1201', 'تجهیزات', 'asset', 'debit', '1200', 1, 'equipment'],
    ['1202', 'اثاثیه و لوازم', 'asset', 'debit', '1200', 1, 'furniture'],
    ['1291', 'استهلاک انباشته تجهیزات', 'asset', 'credit', '1200', 1, 'accumulated_depreciation_equipment'],
    ['1292', 'استهلاک انباشته اثاثیه', 'asset', 'credit', '1200', 1, 'accumulated_depreciation_furniture'],

    // بدهی‌ها
    ['2000', 'بدهی‌ها', 'liability', 'credit', null, 0, null],
    ['2100', 'بدهی‌های جاری', 'liability', 'credit', '2000', 0, null],
    ['2101', 'پرداختنی به تأمین‌کنندگان', 'liability', 'credit', '2100', 1, 'payables'],
    ['2102', 'پیش‌دریافت از مشتریان', 'liability', 'credit', '2100', 1, 'customer_advances'],
    ['2103', 'حقوق پرداختنی', 'liability', 'credit', '2100', 1, 'wages_payable'],
    ['2104', 'مالیات پرداختنی', 'liability', 'credit', '2100', 1, 'taxes_payable'],
    ['2105', 'سایر پرداختنی‌ها و هزینه‌های تعهدشده', 'liability', 'credit', '2100', 1, 'other_payables'],
    ['2106', 'وام‌های کوتاه‌مدت', 'liability', 'credit', '2100', 1, 'short_term_loans'],
    ['2200', 'بدهی‌های غیرجاری', 'liability', 'credit', '2000', 0, null],
    ['2201', 'وام‌های بلندمدت', 'liability', 'credit', '2200', 1, 'long_term_loans'],
    ['2202', 'تعهدات اجاره بلندمدت', 'liability', 'credit', '2200', 1, 'long_term_lease'],

    // حقوق مالکانه
    ['3000', 'حقوق مالکانه', 'equity', 'credit', null, 0, null],
    ['3100', 'سرمایه و حقوق مالکانه', 'equity', 'credit', '3000', 0, null],
    ['3101', 'سرمایه مالک', 'equity', 'credit', '3100', 1, 'owner_capital'],
    ['3102', 'آورده اضافی مالک', 'equity', 'credit', '3100', 1, 'additional_owner_contributions'],
    ['3103', 'برداشت مالک', 'equity', 'debit', '3100', 1, 'owner_drawings'],
    ['3104', 'سود و زیان انباشته سنوات قبل', 'equity', 'credit', '3100', 1, 'retained_earnings'],
    ['3199', 'حساب موقت افتتاحیه', 'equity', 'credit', '3100', 1, 'opening_balance_clearing'],

    // درآمدها
    ['4000', 'درآمدها', 'revenue', 'credit', null, 0, null],
    ['4100', 'درآمد عملیاتی', 'revenue', 'credit', '4000', 0, null],
    ['4101', 'فروش کالا', 'revenue', 'credit', '4100', 1, 'sales_revenue'],
    ['4102', 'برگشت از فروش', 'revenue', 'debit', '4100', 1, 'sales_returns'],
    ['4103', 'تخفیف فروش', 'revenue', 'debit', '4100', 1, 'sales_discounts'],
    ['4200', 'سایر درآمدهای عملیاتی', 'revenue', 'credit', '4000', 0, null],
    ['4201', 'سایر درآمدهای عملیاتی', 'revenue', 'credit', '4200', 1, 'other_revenue'],
    ['4202', 'سود حاصل از تعدیل موجودی', 'revenue', 'credit', '4200', 1, 'inventory_adjustment_gain'],
    ['4300', 'درآمدهای غیرعملیاتی و ارزی', 'revenue', 'credit', '4000', 0, null],
    ['4301', 'سود تحقق‌یافته ارز', 'revenue', 'credit', '4300', 1, 'realized_fx_gain'],
    ['4302', 'سود تحقق‌نیافته ارز', 'revenue', 'credit', '4300', 1, 'unrealized_fx_gain'],

    // بهای تمام‌شده و هزینه‌ها
    ['5000', 'بهای تمام‌شده و هزینه‌ها', 'expense', 'debit', null, 0, null],
    ['5100', 'بهای تمام‌شده و زیان موجودی', 'expense', 'debit', '5000', 0, null],
    ['5101', 'بهای تمام‌شده کالای فروش‌رفته', 'expense', 'debit', '5100', 1, 'cost_of_goods_sold'],
    ['5102', 'کسری و ضایعات موجودی', 'expense', 'debit', '5100', 1, 'inventory_loss'],
    ['5103', 'کاهش ارزش موجودی', 'expense', 'debit', '5100', 1, 'inventory_write_down'],
    ['5200', 'هزینه‌های عملیاتی', 'expense', 'debit', '5000', 0, null],
    ['5201', 'حقوق و دستمزد', 'expense', 'debit', '5200', 1, 'wages_expense'],
    ['5202', 'کرایه و اجاره', 'expense', 'debit', '5200', 1, 'rent_expense'],
    ['5203', 'آب، برق و خدمات', 'expense', 'debit', '5200', 1, 'utilities_expense'],
    ['5204', 'حمل و توزیع', 'expense', 'debit', '5200', 1, 'delivery_expense'],
    ['5205', 'بسته‌بندی فروش', 'expense', 'debit', '5200', 1, 'packaging_expense'],
    ['5206', 'تعمیر و نگهداری', 'expense', 'debit', '5200', 1, 'repair_expense'],
    ['5207', 'تبلیغات و بازاریابی', 'expense', 'debit', '5200', 1, 'advertising_expense'],
    ['5208', 'هزینه استهلاک', 'expense', 'debit', '5200', 1, 'depreciation_expense'],
    ['5209', 'مطالبات سوخت‌شده', 'expense', 'debit', '5200', 1, 'bad_debt_expense'],
    ['5210', 'کارمزد بانک و خدمات پرداخت', 'expense', 'debit', '5200', 1, 'bank_charges'],
    ['5211', 'هزینه‌های اداری و عمومی', 'expense', 'debit', '5200', 1, 'administrative_expense'],
    ['5300', 'زیان‌های مالی و ارزی', 'expense', 'debit', '5000', 0, null],
    ['5301', 'زیان تحقق‌یافته ارز', 'expense', 'debit', '5300', 1, 'realized_fx_loss'],
    ['5302', 'زیان تحقق‌نیافته ارز', 'expense', 'debit', '5300', 1, 'unrealized_fx_loss'],
    ['5303', 'سایر هزینه‌های مالی', 'expense', 'debit', '5300', 1, 'other_financial_charges'],
  ];

  const mappings = [
    ['cash', '1101'], ['bank', '1102'], ['cash_in_transit', '1103'],
    ['receivables', '1104'], ['inventory', '1105'],
    ['supplier_advances', '1106'], ['recoverable_tax', '1107'],
    ['payables', '2101'], ['customer_advances', '2102'],
    ['sales_revenue', '4101'], ['sales_returns', '4102'],
    ['sales_discounts', '4103'], ['other_revenue', '4201'],
    ['inventory_adjustment_gain', '4202'],
    ['cost_of_goods_sold', '5101'], ['inventory_loss', '5102'],
    ['opening_balance_clearing', '3199'],
    ['realized_fx_gain', '4301'], ['realized_fx_loss', '5301'],
    ['wages_expense', '5201'], ['rent_expense', '5202'],
    ['utilities_expense', '5203'], ['delivery_expense', '5204'],
    ['packaging_expense', '5205'], ['repair_expense', '5206'],
    ['advertising_expense', '5207'], ['depreciation_expense', '5208'],
    ['bad_debt_expense', '5209'], ['bank_charges', '5210'],
    ['administrative_expense', '5211'],
  ];

  database.exec('BEGIN IMMEDIATE');

  try {

    database.exec(`
      CREATE TABLE IF NOT EXISTS chart_of_accounts (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        account_type TEXT NOT NULL CHECK (
          account_type IN ('asset', 'liability', 'equity', 'revenue', 'expense')
        ),
        normal_side TEXT NOT NULL CHECK (normal_side IN ('debit', 'credit')),
        parent_id TEXT,
        is_postable INTEGER NOT NULL DEFAULT 0 CHECK (is_postable IN (0, 1)),
        is_system INTEGER NOT NULL DEFAULT 1 CHECK (is_system IN (0, 1)),
        system_key TEXT UNIQUE,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT,
        FOREIGN KEY (parent_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS money_locations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        location_type TEXT NOT NULL CHECK (location_type IN ('cash', 'bank')),
        account_id TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        bank_name TEXT,
        account_reference TEXT,
        notes TEXT,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT,
        FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (currency_code) REFERENCES currencies(code) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS account_mappings (
        mapping_key TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY,
        entry_number TEXT NOT NULL UNIQUE,
        entry_date TEXT NOT NULL CHECK (date(entry_date) IS NOT NULL AND date(entry_date) = entry_date),
        loan_due_date TEXT CHECK (
          loan_due_date IS NULL OR
          (date(loan_due_date) IS NOT NULL AND date(loan_due_date) = loan_due_date)
        ),
        loan_id TEXT,
        memo TEXT NOT NULL CHECK (length(trim(memo)) > 0),
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        total_debit_base_scaled INTEGER NOT NULL CHECK (total_debit_base_scaled > 0),
        total_credit_base_scaled INTEGER NOT NULL CHECK (total_credit_base_scaled > 0),
        status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
        reversal_of_entry_id TEXT,
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        UNIQUE (source_type, source_id, event_type),
        CHECK (total_debit_base_scaled = total_credit_base_scaled),
        FOREIGN KEY (reversal_of_entry_id) REFERENCES journal_entries(id) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS journal_lines (
        id TEXT PRIMARY KEY,
        journal_entry_id TEXT NOT NULL,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        account_id TEXT NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('debit', 'credit')),
        amount_scaled INTEGER NOT NULL CHECK (amount_scaled > 0),
        currency_code TEXT NOT NULL,
        rate_num INTEGER NOT NULL CHECK (rate_num > 0),
        rate_den INTEGER NOT NULL CHECK (rate_den > 0),
        base_amount_scaled INTEGER NOT NULL CHECK (base_amount_scaled > 0),
        party_id TEXT,
        money_location_id TEXT,
        description TEXT,
        UNIQUE (journal_entry_id, line_number),
        FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id) ON DELETE RESTRICT,
        FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (currency_code) REFERENCES currencies(code) ON DELETE RESTRICT,
        FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE RESTRICT,
        FOREIGN KEY (money_location_id) REFERENCES money_locations(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS accounting_periods (
        id TEXT PRIMARY KEY,
        period_name TEXT NOT NULL UNIQUE,
        starts_on TEXT NOT NULL CHECK (date(starts_on) IS NOT NULL),
        ends_on TEXT NOT NULL CHECK (date(ends_on) IS NOT NULL),
        is_closed INTEGER NOT NULL DEFAULT 0 CHECK (is_closed IN (0, 1)),
        closed_at TEXT,
        closed_by_user_id TEXT,
        created_at TEXT NOT NULL,
        CHECK (date(starts_on) <= date(ends_on)),
        FOREIGN KEY (closed_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_coa_parent_code
        ON chart_of_accounts(parent_id, code);
      CREATE INDEX IF NOT EXISTS idx_journal_entries_date
        ON journal_entries(entry_date DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_journal_entries_source
        ON journal_entries(source_type, source_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_one_reversal
        ON journal_entries(reversal_of_entry_id)
        WHERE reversal_of_entry_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_journal_lines_account
        ON journal_lines(account_id, journal_entry_id);
      CREATE INDEX IF NOT EXISTS idx_journal_lines_party
        ON journal_lines(party_id, account_id);
      CREATE INDEX IF NOT EXISTS idx_journal_lines_money_location
        ON journal_lines(money_location_id, currency_code);

      CREATE TRIGGER IF NOT EXISTS prevent_journal_entry_update
      BEFORE UPDATE ON journal_entries BEGIN
        SELECT RAISE(ABORT, 'Posted journal entries are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_journal_entry_delete
      BEFORE DELETE ON journal_entries BEGIN
        SELECT RAISE(ABORT, 'Posted journal entries cannot be deleted.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_journal_line_update
      BEFORE UPDATE ON journal_lines BEGIN
        SELECT RAISE(ABORT, 'Posted journal lines are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_journal_line_delete
      BEFORE DELETE ON journal_lines BEGIN
        SELECT RAISE(ABORT, 'Posted journal lines cannot be deleted.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_system_account_delete
      BEFORE DELETE ON chart_of_accounts WHEN OLD.is_system = 1 BEGIN
        SELECT RAISE(ABORT, 'System accounts cannot be deleted.');
      END;
    `);

    const insertAccount = database.prepare(`
      INSERT OR IGNORE INTO chart_of_accounts (
        id, code, name, account_type, normal_side, parent_id,
        is_postable, is_system, system_key, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?)
    `);

    for (const [code, name, type, normalSide, parentCode, isPostable, systemKey] of accounts) {
      const parentId = parentCode ? `account-${parentCode}` : null;
      insertAccount.run(
        `account-${code}`,
        code,
        name,
        type,
        normalSide,
        parentId,
        isPostable,
        systemKey,
        now
      );
    }

    const insertMapping = database.prepare(`
      INSERT OR IGNORE INTO account_mappings (mapping_key, account_id, updated_at)
      VALUES (?, ?, ?)
    `);

    for (const [mappingKey, accountCode] of mappings) {
      insertMapping.run(mappingKey, `account-${accountCode}`, now);
    }

    // تأمین‌کننده عمومی برای خریدهایی که نام تأمین‌کننده در سند ثبت نشده است.
    // این رکورد مانده‌های بدون طرف‌حساب مشخص را در دفتر تفصیلی قابل ردیابی نگه می‌دارد.
    database.prepare(`
      INSERT OR IGNORE INTO parties (
        id, party_code, party_type, name, normalized_name,
        system_code, is_active, created_at, created_by_user_id
      )
      VALUES (
        'system-party-public-supplier', 'SYS-PUBLIC-SUPPLIER', 'company',
        'تأمین‌کننده عمومی', 'تأمین‌کننده عمومی',
        NULL, 1, ?, NULL
      )
    `).run(now);

    database.prepare(`
      INSERT OR IGNORE INTO party_role_assignments (
        id, party_id, role_code, is_active, created_at, created_by_user_id
      )
      VALUES (
        'system-public-supplier-role', 'system-party-public-supplier',
        'supplier', 1, ?, NULL
      )
    `).run(now);

    // صندوق اصلی افغانی به‌صورت خودکار ساخته می‌شود.
    database.prepare(`
      INSERT OR IGNORE INTO money_locations (
        id, name, location_type, account_id, currency_code,
        is_active, created_at, created_by_user_id
      )
      VALUES ('money-location-main-afn', 'صندوق اصلی', 'cash', 'account-1101', 'AFN', 1, ?, ?)
    `).run(now, getSystemActorId(database));

    database.exec('PRAGMA user_version = 2');
    database.exec('COMMIT');

  } catch (error) {

    try {
      database.exec('ROLLBACK');
    } catch {
      // خطای ثانویه بازگشت تراکنش نادیده گرفته می‌شود.
    }

    throw error;

  }

}

/* =========================================
   مهاجرت نسخه ۲ به نسخه ۳؛ حساب‌های قرض
========================================= */
// شناسه مدیر اولیه برای ثبت مالکیت صندوق پیش‌فرض در زمان مهاجرت.
// اگر پایگاه داده هنوز مدیر نداشته باشد (اجرای نصب اولیه)، ایجاد صندوق به پس از setup موکول نمی‌شود؛
// به همین دلیل ستون مالک ایجادکننده برای صندوق پیش‌فرض در نسخه ۲ اختیاری باقی می‌ماند.
function getSystemActorId(database) {
  const row = database.prepare(`
    SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1
  `).get();
  return row?.id || null;
}

/* =========================================
   مهاجرت نسخه ۲ به نسخه ۳؛ پرداخت هنگام ورود خرید
========================================= */
function migrateVersion2To3(database) {
  database.exec('BEGIN IMMEDIATE');

  try {
    const columns = database.prepare('PRAGMA table_info(inventory_documents)').all();
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has('payment_amount_scaled')) {
      database.exec(`
        ALTER TABLE inventory_documents
        ADD COLUMN payment_amount_scaled INTEGER NOT NULL DEFAULT 0
          CHECK (payment_amount_scaled >= 0)
      `);
    }

    if (!existing.has('payment_currency_code')) {
      database.exec(`
        ALTER TABLE inventory_documents
        ADD COLUMN payment_currency_code TEXT
          REFERENCES currencies(code) ON DELETE RESTRICT
      `);
    }

    if (!existing.has('money_location_id')) {
      database.exec(`
        ALTER TABLE inventory_documents
        ADD COLUMN money_location_id TEXT
          REFERENCES money_locations(id) ON DELETE RESTRICT
      `);
    }

    database.exec('PRAGMA user_version = 3');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}



/* =========================================
   مهاجرت نسخه 3 به نسخه 4؛ هزینه‌های جانبی و پرداخت مستقل خرید
========================================= */
function migrateVersion3To4(database) {
  database.exec('BEGIN IMMEDIATE');

  try {
    const columns = database.prepare('PRAGMA table_info(inventory_documents)').all();
    const existing = new Set(columns.map((column) => column.name));

    const additions = [
      ['payment_account_id', 'TEXT REFERENCES chart_of_accounts(id) ON DELETE RESTRICT'],
      ['payment_exchange_rate_num', 'INTEGER'],
      ['payment_exchange_rate_den', 'INTEGER'],
      ['payment_base_amount_scaled', 'INTEGER NOT NULL DEFAULT 0 CHECK (payment_base_amount_scaled >= 0)'],
      ['has_outstanding_balance', 'INTEGER NOT NULL DEFAULT 0 CHECK (has_outstanding_balance IN (0, 1))'],
    ];

    for (const [name, definition] of additions) {
      if (!existing.has(name)) {
        database.exec(`ALTER TABLE inventory_documents ADD COLUMN ${name} ${definition}`);
      }
    }

    // انتقال اسناد قدیمی: صندوق/بانک قبلی به حساب دارایی متناظر متصل می‌شود.
    database.exec(`
      UPDATE inventory_documents
      SET payment_account_id = (
        SELECT account_id FROM money_locations
        WHERE money_locations.id = inventory_documents.money_location_id
      )
      WHERE payment_account_id IS NULL AND money_location_id IS NOT NULL
    `);

    database.exec(`
      UPDATE inventory_documents
      SET
        payment_exchange_rate_num = COALESCE((
          SELECT exchange_rate_num FROM inventory_document_items
          WHERE inventory_document_items.document_id = inventory_documents.id
          ORDER BY line_number ASC LIMIT 1
        ), 1),
        payment_exchange_rate_den = COALESCE((
          SELECT exchange_rate_den FROM inventory_document_items
          WHERE inventory_document_items.document_id = inventory_documents.id
          ORDER BY line_number ASC LIMIT 1
        ), 1)
      WHERE payment_amount_scaled > 0
        AND payment_exchange_rate_num IS NULL
        AND status = 'draft'
    `);

    database.exec(`
      UPDATE inventory_documents
      SET payment_base_amount_scaled = CASE
        WHEN payment_amount_scaled <= 0 THEN 0
        ELSE CAST((
          payment_amount_scaled * payment_exchange_rate_num
          + payment_exchange_rate_den / 2
        ) / payment_exchange_rate_den AS INTEGER)
      END
      WHERE payment_base_amount_scaled = 0
        AND payment_amount_scaled > 0
        AND status = 'draft'
    `);

    database.exec(`
      UPDATE inventory_documents
      SET has_outstanding_balance = 1
      WHERE document_type = 'purchase'
        AND status = 'draft'
    `);

    database.exec(`
      CREATE TABLE IF NOT EXISTS inventory_document_charges (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        description TEXT NOT NULL CHECK (length(trim(description)) > 0),
        amount_scaled INTEGER NOT NULL CHECK (typeof(amount_scaled) = 'integer' AND amount_scaled > 0),
        currency_code TEXT NOT NULL,
        exchange_rate_num INTEGER NOT NULL CHECK (exchange_rate_num > 0),
        exchange_rate_den INTEGER NOT NULL CHECK (exchange_rate_den > 0),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        UNIQUE (document_id, line_number),
        FOREIGN KEY (document_id) REFERENCES inventory_documents(id) ON DELETE CASCADE,
        FOREIGN KEY (currency_code) REFERENCES currencies(code) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_document_charges_document
        ON inventory_document_charges(document_id, line_number);

      CREATE TRIGGER IF NOT EXISTS validate_inventory_document_charge_insert
      BEFORE INSERT ON inventory_document_charges
      WHEN NOT EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = NEW.document_id
          AND document_type = 'purchase'
          AND status = 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Additional purchase costs can only be added to a purchase draft.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_charge_update
      BEFORE UPDATE ON inventory_document_charges
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase costs are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_charge_delete
      BEFORE DELETE ON inventory_document_charges
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase costs cannot be deleted.');
      END;
    `);

    // نگاشت حساب هزینه‌های جانبی خرید برای ثبت هزینه‌های حمل و جابه‌جایی
    const otherPayablesAccount = database.prepare(`
      SELECT id FROM chart_of_accounts
      WHERE code = '2105' AND account_type = 'liability'
        AND is_postable = 1 AND is_active = 1
      LIMIT 1
    `).get();
    if (!otherPayablesAccount) {
      throw new Error('حساب سایر پرداختنی‌ها برای ثبت هزینه‌های جانبی خرید پیدا نشد.');
    }
    database.prepare(`
      INSERT OR IGNORE INTO account_mappings (
        mapping_key, account_id, updated_at
      ) VALUES ('other_payables', ?, ?)
    `).run(otherPayablesAccount.id, new Date().toISOString());

    database.exec('PRAGMA user_version = 4');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}






/* =========================================
   مهاجرت نسخه 4 به 5؛ ثبت چندمنبعی پرداخت خرید
========================================= */
function migrateVersion4To5(database) {
  database.exec('BEGIN IMMEDIATE');

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS inventory_document_payments (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        source_type TEXT NOT NULL
          CHECK (source_type IN ('money_location', 'supplier_advance')),
        account_id TEXT NOT NULL,
        money_location_id TEXT,
        amount_scaled INTEGER NOT NULL
          CHECK (typeof(amount_scaled) = 'integer' AND amount_scaled >= 0),
        currency_code TEXT NOT NULL,
        exchange_rate_num INTEGER NOT NULL CHECK (exchange_rate_num > 0),
        exchange_rate_den INTEGER NOT NULL CHECK (exchange_rate_den > 0),
        base_amount_scaled INTEGER NOT NULL
          CHECK (typeof(base_amount_scaled) = 'integer' AND base_amount_scaled >= 0),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        UNIQUE (document_id, line_number),
        CHECK (
          (source_type = 'money_location' AND money_location_id IS NOT NULL)
          OR
          (source_type = 'supplier_advance' AND money_location_id IS NULL)
        ),
        FOREIGN KEY (document_id) REFERENCES inventory_documents(id) ON DELETE CASCADE,
        FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (money_location_id) REFERENCES money_locations(id) ON DELETE RESTRICT,
        FOREIGN KEY (currency_code) REFERENCES currencies(code) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_document_payments_document
        ON inventory_document_payments(document_id, line_number);

      CREATE TRIGGER IF NOT EXISTS validate_inventory_document_payment_insert
      BEFORE INSERT ON inventory_document_payments
      WHEN NOT EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = NEW.document_id
          AND document_type = 'purchase'
          AND status = 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Purchase payment rows can only be added to a purchase draft.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_payment_update
      BEFORE UPDATE ON inventory_document_payments
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase payments are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_payment_delete
      BEFORE DELETE ON inventory_document_payments
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase payments cannot be deleted.');
      END;
    `);

    database.exec('PRAGMA user_version = 5');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}



/* =========================================
   مهاجرت نسخه 5 به 6؛ قیمت‌گذاری با تاریخ اثرگذاری
========================================= */
function migrateVersion5To6(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    // مهاجرت در پایگاه‌هایی که نسخه فعلی را دارند نیز باید امن و قابل تکرار باشد.
    const existingPriceColumns = new Set(
      database.prepare('PRAGMA table_info(product_prices)').all()
        .map((column) => column.name)
    );
    if (!existingPriceColumns.has('effective_at')) {
      database.exec('ALTER TABLE product_prices ADD COLUMN effective_at TEXT');
    }
    if (!existingPriceColumns.has('is_void')) {
      database.exec(
        'ALTER TABLE product_prices ADD COLUMN is_void INTEGER NOT NULL DEFAULT 0 CHECK (is_void IN (0, 1))'
      );
    }

    database.exec(`
      UPDATE product_prices
      SET effective_at = created_at
      WHERE effective_at IS NULL OR trim(effective_at) = '';
      DROP INDEX IF EXISTS ux_product_prices_current;
      CREATE UNIQUE INDEX IF NOT EXISTS ux_product_prices_effective
        ON product_prices(product_id, product_unit_id, currency_code, price_type, effective_at)
        WHERE is_current = 1;
      CREATE INDEX IF NOT EXISTS idx_product_prices_effective_lookup
        ON product_prices(product_id, product_unit_id, price_type, currency_code, effective_at DESC);
      DROP TRIGGER IF EXISTS trg_product_prices_immutable_fields;
      CREATE TRIGGER trg_product_prices_immutable_fields
      BEFORE UPDATE OF
        id, product_id, product_unit_id, currency_code, price_type,
        unit_price_scaled, effective_at, is_void, created_at,
        created_by_user_id, note
      ON product_prices
      BEGIN
        SELECT RAISE(ABORT, 'Price history is immutable; create a new price record instead.');
      END;
    `);
    database.exec('PRAGMA user_version = 6');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}



/* =========================================
   مهاجرت نسخه 6To7؛ بازسازی قیمت خرید از اسناد ثبت‌شده
========================================= */
function migrateVersion6To7(database) {
  database.exec('BEGIN IMMEDIATE');

  try {
    const purchaseRows = database.prepare(`
      SELECT
        document.document_date AS documentDate,
        document.posted_at AS postedAt,
        COALESCE(document.posted_by_user_id, document.created_by_user_id) AS actorId,
        item.product_id AS productId,
        item.quantity_scaled AS quantityScaled,
        item.base_quantity_scaled AS baseQuantityScaled,
        item.unit_price_scaled AS unitPriceScaled,
        item.currency_code AS currencyCode,
        base_unit.id AS baseProductUnitId
      FROM inventory_document_items AS item
      JOIN inventory_documents AS document
        ON document.id = item.document_id
      JOIN products AS product
        ON product.id = item.product_id
        AND product.is_active = 1
      JOIN product_units AS base_unit
        ON base_unit.product_id = item.product_id
        AND base_unit.is_active = 1
        AND base_unit.is_base_unit = 1
      JOIN currencies AS currency
        ON currency.code = item.currency_code
        AND currency.is_active = 1
      WHERE document.document_type = 'purchase'
        AND document.status = 'posted'
      ORDER BY
        document.document_date ASC,
        document.posted_at ASC,
        item.line_number ASC
    `).all();

    // در هر روز، برای هر کالا و ارز یک میانگین موزون بر مبنای واحد پایه می‌سازیم.
    const groups = new Map();
    for (const row of purchaseRows) {
      const key = `${row.productId}|${row.currencyCode}|${row.documentDate}`;
      let group = groups.get(key);

      if (!group) {
        group = {
          productId: row.productId,
          baseProductUnitId: row.baseProductUnitId,
          currencyCode: row.currencyCode,
          documentDate: row.documentDate,
          purchaseValueNumerator: 0n,
          baseQuantityScaled: 0n,
          postedAt: row.postedAt,
          actorId: row.actorId,
        };
        groups.set(key, group);
      }

      group.purchaseValueNumerator +=
        BigInt(row.quantityScaled) * BigInt(row.unitPriceScaled);
      group.baseQuantityScaled += BigInt(row.baseQuantityScaled);

      if (row.postedAt > group.postedAt) {
        group.postedAt = row.postedAt;
        group.actorId = row.actorId;
      }
    }

    const findExisting = database.prepare(`
      SELECT id
      FROM product_prices
      WHERE product_id = ?
        AND product_unit_id = ?
        AND currency_code = ?
        AND price_type = 'purchase'
        AND effective_at = ?
        AND is_current = 1
      LIMIT 1
    `);

    const insertPrice = database.prepare(`
      INSERT INTO product_prices (
        id,
        product_id,
        product_unit_id,
        currency_code,
        price_type,
        unit_price_scaled,
        is_current,
        effective_at,
        is_void,
        created_at,
        created_by_user_id,
        note
      )
      VALUES (?, ?, ?, ?, 'purchase', ?, 1, ?, 0, ?, ?, ?)
    `);

    for (const group of groups.values()) {
      if (group.baseQuantityScaled <= 0n) continue;

      const priceScaled = (
        group.purchaseValueNumerator +
        group.baseQuantityScaled / 2n
      ) / group.baseQuantityScaled;

      if (
        priceScaled < 0n ||
        priceScaled > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error('قیمت خرید بازسازی‌شده از محدوده مجاز خارج است.');
      }

      // تاریخ سند با نیمه‌شب به وقت کابل مبنای اعتبار قیمت است.
      const effectiveAt = new Date(
        `${group.documentDate}T00:00:00.000+04:30`
      ).toISOString();

      // اگر قیمت دستی دقیقاً در همان لحظه ثبت شده باشد، آن قیمت مقدم است.
      if (findExisting.get(
        group.productId,
        group.baseProductUnitId,
        group.currencyCode,
        effectiveAt
      )) {
        continue;
      }

      insertPrice.run(
        randomUUID(),
        group.productId,
        group.baseProductUnitId,
        group.currencyCode,
        Number(priceScaled),
        effectiveAt,
        group.postedAt || new Date().toISOString(),
        group.actorId,
        'بازسازی‌شده از اسناد خرید ثبت‌شده'
      );
    }

    database.exec('PRAGMA user_version = 7');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}

/* =========================================
   مهاجرت نسخه ۷ به ۸؛ تنظیم درصد سود هدف هر محصول
========================================= */
function migrateVersion7To8(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(
      database.prepare('PRAGMA table_info(products)').all()
        .map((column) => column.name)
    );
    if (!columns.has('target_profit_margin_basis_points')) {
      database.exec(`
        ALTER TABLE products
        ADD COLUMN target_profit_margin_basis_points INTEGER NOT NULL DEFAULT 0
          CHECK (
            typeof(target_profit_margin_basis_points) = 'integer'
            AND target_profit_margin_basis_points BETWEEN 0 AND 100000
          )
      `);
    }
    database.exec('PRAGMA user_version = 8');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* بازگشت تراکنش در صورت شکست */ }
    throw error;
  }
}






/* =========================================
   مهاجرت نسخه 8 به 9؛ ثبت چندمنبعی پرداخت خرید
========================================= */
function migrateVersion8To9(database) {
  database.exec('BEGIN IMMEDIATE');

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS inventory_document_payments (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        source_type TEXT NOT NULL
          CHECK (source_type IN ('money_location', 'supplier_advance')),
        account_id TEXT NOT NULL,
        money_location_id TEXT,
        amount_scaled INTEGER NOT NULL
          CHECK (typeof(amount_scaled) = 'integer' AND amount_scaled >= 0),
        currency_code TEXT NOT NULL,
        exchange_rate_num INTEGER NOT NULL CHECK (exchange_rate_num > 0),
        exchange_rate_den INTEGER NOT NULL CHECK (exchange_rate_den > 0),
        base_amount_scaled INTEGER NOT NULL
          CHECK (typeof(base_amount_scaled) = 'integer' AND base_amount_scaled >= 0),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        UNIQUE (document_id, line_number),
        CHECK (
          (source_type = 'money_location' AND money_location_id IS NOT NULL)
          OR
          (source_type = 'supplier_advance' AND money_location_id IS NULL)
        ),
        FOREIGN KEY (document_id) REFERENCES inventory_documents(id) ON DELETE CASCADE,
        FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (money_location_id) REFERENCES money_locations(id) ON DELETE RESTRICT,
        FOREIGN KEY (currency_code) REFERENCES currencies(code) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_document_payments_document
        ON inventory_document_payments(document_id, line_number);

      CREATE TRIGGER IF NOT EXISTS validate_inventory_document_payment_insert
      BEFORE INSERT ON inventory_document_payments
      WHEN NOT EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = NEW.document_id
          AND document_type = 'purchase'
          AND status = 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Purchase payment rows can only be added to a purchase draft.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_payment_update
      BEFORE UPDATE ON inventory_document_payments
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase payments are immutable.');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_payment_delete
      BEFORE DELETE ON inventory_document_payments
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase payments cannot be deleted.');
      END;
    `);

    database.exec('PRAGMA user_version = 9');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}



/* =========================================
   مهاجرت نسخه 9 به 10؛ قیمت‌گذاری با تاریخ اثرگذاری
========================================= */
function migrateVersion9To10(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    // مهاجرت در پایگاه‌هایی که نسخه فعلی را دارند نیز باید امن و قابل تکرار باشد.
    const existingPriceColumns = new Set(
      database.prepare('PRAGMA table_info(product_prices)').all()
        .map((column) => column.name)
    );
    if (!existingPriceColumns.has('effective_at')) {
      database.exec('ALTER TABLE product_prices ADD COLUMN effective_at TEXT');
    }
    if (!existingPriceColumns.has('is_void')) {
      database.exec(
        'ALTER TABLE product_prices ADD COLUMN is_void INTEGER NOT NULL DEFAULT 0 CHECK (is_void IN (0, 1))'
      );
    }

    database.exec(`
      UPDATE product_prices
      SET effective_at = created_at
      WHERE effective_at IS NULL OR trim(effective_at) = '';
      DROP INDEX IF EXISTS ux_product_prices_current;
      CREATE UNIQUE INDEX IF NOT EXISTS ux_product_prices_effective
        ON product_prices(product_id, product_unit_id, currency_code, price_type, effective_at)
        WHERE is_current = 1;
      CREATE INDEX IF NOT EXISTS idx_product_prices_effective_lookup
        ON product_prices(product_id, product_unit_id, price_type, currency_code, effective_at DESC);
      DROP TRIGGER IF EXISTS trg_product_prices_immutable_fields;
      CREATE TRIGGER trg_product_prices_immutable_fields
      BEFORE UPDATE OF
        id, product_id, product_unit_id, currency_code, price_type,
        unit_price_scaled, effective_at, is_void, created_at,
        created_by_user_id, note
      ON product_prices
      BEGIN
        SELECT RAISE(ABORT, 'Price history is immutable; create a new price record instead.');
      END;
    `);
    database.exec('PRAGMA user_version = 10');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}



/* =========================================
   مهاجرت نسخه 10To11؛ بازسازی قیمت خرید از اسناد ثبت‌شده
========================================= */
function migrateVersion10To11(database) {
  database.exec('BEGIN IMMEDIATE');

  try {
    const purchaseRows = database.prepare(`
      SELECT
        document.document_date AS documentDate,
        document.posted_at AS postedAt,
        COALESCE(document.posted_by_user_id, document.created_by_user_id) AS actorId,
        item.product_id AS productId,
        item.quantity_scaled AS quantityScaled,
        item.base_quantity_scaled AS baseQuantityScaled,
        item.unit_price_scaled AS unitPriceScaled,
        item.currency_code AS currencyCode,
        base_unit.id AS baseProductUnitId
      FROM inventory_document_items AS item
      JOIN inventory_documents AS document
        ON document.id = item.document_id
      JOIN products AS product
        ON product.id = item.product_id
        AND product.is_active = 1
      JOIN product_units AS base_unit
        ON base_unit.product_id = item.product_id
        AND base_unit.is_active = 1
        AND base_unit.is_base_unit = 1
      JOIN currencies AS currency
        ON currency.code = item.currency_code
        AND currency.is_active = 1
      WHERE document.document_type = 'purchase'
        AND document.status = 'posted'
      ORDER BY
        document.document_date ASC,
        document.posted_at ASC,
        item.line_number ASC
    `).all();

    // در هر روز، برای هر کالا و ارز یک میانگین موزون بر مبنای واحد پایه می‌سازیم.
    const groups = new Map();
    for (const row of purchaseRows) {
      const key = `${row.productId}|${row.currencyCode}|${row.documentDate}`;
      let group = groups.get(key);

      if (!group) {
        group = {
          productId: row.productId,
          baseProductUnitId: row.baseProductUnitId,
          currencyCode: row.currencyCode,
          documentDate: row.documentDate,
          purchaseValueNumerator: 0n,
          baseQuantityScaled: 0n,
          postedAt: row.postedAt,
          actorId: row.actorId,
        };
        groups.set(key, group);
      }

      group.purchaseValueNumerator +=
        BigInt(row.quantityScaled) * BigInt(row.unitPriceScaled);
      group.baseQuantityScaled += BigInt(row.baseQuantityScaled);

      if (row.postedAt > group.postedAt) {
        group.postedAt = row.postedAt;
        group.actorId = row.actorId;
      }
    }

    const findExisting = database.prepare(`
      SELECT id
      FROM product_prices
      WHERE product_id = ?
        AND product_unit_id = ?
        AND currency_code = ?
        AND price_type = 'purchase'
        AND effective_at = ?
        AND is_current = 1
      LIMIT 1
    `);

    const insertPrice = database.prepare(`
      INSERT INTO product_prices (
        id,
        product_id,
        product_unit_id,
        currency_code,
        price_type,
        unit_price_scaled,
        is_current,
        effective_at,
        is_void,
        created_at,
        created_by_user_id,
        note
      )
      VALUES (?, ?, ?, ?, 'purchase', ?, 1, ?, 0, ?, ?, ?)
    `);

    for (const group of groups.values()) {
      if (group.baseQuantityScaled <= 0n) continue;

      const priceScaled = (
        group.purchaseValueNumerator +
        group.baseQuantityScaled / 2n
      ) / group.baseQuantityScaled;

      if (
        priceScaled < 0n ||
        priceScaled > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new Error('قیمت خرید بازسازی‌شده از محدوده مجاز خارج است.');
      }

      // تاریخ سند با نیمه‌شب به وقت کابل مبنای اعتبار قیمت است.
      const effectiveAt = new Date(
        `${group.documentDate}T00:00:00.000+04:30`
      ).toISOString();

      // اگر قیمت دستی دقیقاً در همان لحظه ثبت شده باشد، آن قیمت مقدم است.
      if (findExisting.get(
        group.productId,
        group.baseProductUnitId,
        group.currencyCode,
        effectiveAt
      )) {
        continue;
      }

      insertPrice.run(
        randomUUID(),
        group.productId,
        group.baseProductUnitId,
        group.currencyCode,
        Number(priceScaled),
        effectiveAt,
        group.postedAt || new Date().toISOString(),
        group.actorId,
        'بازسازی‌شده از اسناد خرید ثبت‌شده'
      );
    }

    database.exec('PRAGMA user_version = 11');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}


/* =========================================
   اتصال به پایگاه داده یا ایجاد آن
========================================= */

/* =========================================
   اتصال به پایگاه داده یا ایجاد آن
========================================= */




/* =========================================
   مهاجرت نسخه ۱۱ به ۱۲؛ یکپارچه‌سازی شاخه‌های مالی و قیمت‌گذاری
   این مهاجرت برای پایگاه‌های نسخه ۹ شاخه اصلی و نسخه ۱۱ شاخه مالی
   به‌صورت افزایشی و بدون حذف اطلاعات اجرا می‌شود.
========================================= */
function migrateVersion11To12(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const journalColumns = new Set(
      database.prepare('PRAGMA table_info(journal_entries)').all()
        .map((column) => column.name)
    );
    if (!journalColumns.has('loan_id')) {
      database.exec('ALTER TABLE journal_entries ADD COLUMN loan_id TEXT');
    }
    if (!journalColumns.has('loan_due_date')) {
      database.exec(`
        ALTER TABLE journal_entries
        ADD COLUMN loan_due_date TEXT CHECK (
          loan_due_date IS NULL OR
          (date(loan_due_date) IS NOT NULL AND date(loan_due_date) = loan_due_date)
        )
      `);
    }

    // نقش‌های قرض در دیتابیس‌های ساخته‌شده پیش از نسخه مالی نیز باید موجود باشند.
    const loanRoleCreatedAt = new Date().toISOString();
    const insertLoanRole = database.prepare(`
      INSERT OR IGNORE INTO party_roles (
        role_code, role_name, is_system_role, is_active, created_at
      ) VALUES (?, ?, 1, 1, ?)
    `);
    insertLoanRole.run('loan_lender', 'قرض‌دهنده', loanRoleCreatedAt);
    insertLoanRole.run('loan_borrower', 'قرض‌گیرنده', loanRoleCreatedAt);

    const inventoryColumns = new Set(
      database.prepare('PRAGMA table_info(inventory_documents)').all()
        .map((column) => column.name)
    );
    const inventoryAdditions = [
      ['payment_amount_scaled', 'INTEGER NOT NULL DEFAULT 0 CHECK (payment_amount_scaled >= 0)'],
      ['payment_currency_code', 'TEXT REFERENCES currencies(code) ON DELETE RESTRICT'],
      ['money_location_id', 'TEXT REFERENCES money_locations(id) ON DELETE RESTRICT'],
      ['payment_account_id', 'TEXT REFERENCES chart_of_accounts(id) ON DELETE RESTRICT'],
      ['payment_exchange_rate_num', 'INTEGER'],
      ['payment_exchange_rate_den', 'INTEGER'],
      ['payment_base_amount_scaled', 'INTEGER NOT NULL DEFAULT 0 CHECK (payment_base_amount_scaled >= 0)'],
      ['has_outstanding_balance', 'INTEGER NOT NULL DEFAULT 0 CHECK (has_outstanding_balance IN (0, 1))'],
      ['customer_price_group', "TEXT NOT NULL DEFAULT 'retail' CHECK (customer_price_group IN ('retail', 'wholesale', 'partner'))"],
    ];
    for (const [name, definition] of inventoryAdditions) {
      if (!inventoryColumns.has(name)) {
        database.exec(`ALTER TABLE inventory_documents ADD COLUMN ${name} ${definition}`);
      }
    }

    const productColumns = new Set(
      database.prepare('PRAGMA table_info(products)').all()
        .map((column) => column.name)
    );
    if (!productColumns.has('target_profit_margin_basis_points')) {
      database.exec(`
        ALTER TABLE products
        ADD COLUMN target_profit_margin_basis_points INTEGER NOT NULL DEFAULT 0
          CHECK (
            typeof(target_profit_margin_basis_points) = 'integer'
            AND target_profit_margin_basis_points BETWEEN 0 AND 100000
          )
      `);
    }
    if (!productColumns.has('has_custom_profit_margin')) {
      database.exec(`
        ALTER TABLE products
        ADD COLUMN has_custom_profit_margin INTEGER NOT NULL DEFAULT 0
          CHECK (has_custom_profit_margin IN (0, 1))
      `);
      database.exec(`
        UPDATE products
        SET has_custom_profit_margin = 1
        WHERE target_profit_margin_basis_points > 0
      `);
    }

    const partyColumns = new Set(
      database.prepare('PRAGMA table_info(parties)').all()
        .map((column) => column.name)
    );
    if (!partyColumns.has('pricing_group')) {
      database.exec(`
        ALTER TABLE parties
        ADD COLUMN pricing_group TEXT NOT NULL DEFAULT 'retail'
          CHECK (pricing_group IN ('retail', 'wholesale', 'partner'))
      `);
    }

    database.exec(`
      CREATE TABLE IF NOT EXISTS category_profit_rules (
        id TEXT PRIMARY KEY,
        category_id TEXT NOT NULL,
        customer_group TEXT NOT NULL
          CHECK (customer_group IN ('retail', 'wholesale', 'partner')),
        minimum_cost_scaled INTEGER NOT NULL
          CHECK (typeof(minimum_cost_scaled) = 'integer' AND minimum_cost_scaled >= 0),
        adjustment_type TEXT NOT NULL
          CHECK (adjustment_type IN ('percentage', 'fixed')),
        adjustment_value INTEGER NOT NULL
          CHECK (
            typeof(adjustment_value) = 'integer'
            AND (
              (adjustment_type = 'percentage' AND adjustment_value BETWEEN 0 AND 100000)
              OR
              (adjustment_type = 'fixed' AND adjustment_value BETWEEN 0 AND 9007199254740991)
            )
          ),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        updated_at TEXT,
        updated_by_user_id TEXT,
        UNIQUE (category_id, customer_group, minimum_cost_scaled),
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
        FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_category_profit_rules_lookup
        ON category_profit_rules(category_id, customer_group, minimum_cost_scaled DESC)
        WHERE is_active = 1;

      CREATE TABLE IF NOT EXISTS inventory_document_charges (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        description TEXT NOT NULL CHECK (length(trim(description)) > 0),
        amount_scaled INTEGER NOT NULL CHECK (typeof(amount_scaled) = 'integer' AND amount_scaled > 0),
        currency_code TEXT NOT NULL,
        exchange_rate_num INTEGER NOT NULL CHECK (exchange_rate_num > 0),
        exchange_rate_den INTEGER NOT NULL CHECK (exchange_rate_den > 0),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        UNIQUE (document_id, line_number),
        FOREIGN KEY (document_id) REFERENCES inventory_documents(id) ON DELETE CASCADE,
        FOREIGN KEY (currency_code) REFERENCES currencies(code) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_inventory_document_charges_document
        ON inventory_document_charges(document_id, line_number);

      CREATE TABLE IF NOT EXISTS inventory_document_payments (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        line_number INTEGER NOT NULL CHECK (line_number > 0),
        source_type TEXT NOT NULL CHECK (source_type IN ('money_location', 'supplier_advance')),
        account_id TEXT NOT NULL,
        money_location_id TEXT,
        amount_scaled INTEGER NOT NULL CHECK (typeof(amount_scaled) = 'integer' AND amount_scaled >= 0),
        currency_code TEXT NOT NULL,
        exchange_rate_num INTEGER NOT NULL CHECK (exchange_rate_num > 0),
        exchange_rate_den INTEGER NOT NULL CHECK (exchange_rate_den > 0),
        base_amount_scaled INTEGER NOT NULL CHECK (typeof(base_amount_scaled) = 'integer' AND base_amount_scaled >= 0),
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        UNIQUE (document_id, line_number),
        CHECK (
          (source_type = 'money_location' AND money_location_id IS NOT NULL)
          OR (source_type = 'supplier_advance' AND money_location_id IS NULL)
        ),
        FOREIGN KEY (document_id) REFERENCES inventory_documents(id) ON DELETE CASCADE,
        FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
        FOREIGN KEY (money_location_id) REFERENCES money_locations(id) ON DELETE RESTRICT,
        FOREIGN KEY (currency_code) REFERENCES currencies(code) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_inventory_document_payments_document
        ON inventory_document_payments(document_id, line_number);

      CREATE TRIGGER IF NOT EXISTS validate_inventory_document_payment_insert
      BEFORE INSERT ON inventory_document_payments
      WHEN NOT EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = NEW.document_id AND document_type = 'purchase' AND status = 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Purchase payment rows can only be added to a purchase draft.');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_payment_update
      BEFORE UPDATE ON inventory_document_payments
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase payments are immutable.');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_payment_delete
      BEFORE DELETE ON inventory_document_payments
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase payments cannot be deleted.');
      END;

      CREATE TRIGGER IF NOT EXISTS validate_inventory_document_charge_insert
      BEFORE INSERT ON inventory_document_charges
      WHEN NOT EXISTS (
        SELECT 1 FROM inventory_documents
        WHERE id = NEW.document_id AND document_type = 'purchase' AND status = 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Additional purchase costs can only be added to a purchase draft.');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_charge_update
      BEFORE UPDATE ON inventory_document_charges
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase costs are immutable.');
      END;
      CREATE TRIGGER IF NOT EXISTS prevent_inventory_document_charge_delete
      BEFORE DELETE ON inventory_document_charges
      WHEN EXISTS (
        SELECT 1 FROM inventory_documents WHERE id = OLD.document_id AND status <> 'draft'
      )
      BEGIN
        SELECT RAISE(ABORT, 'Posted purchase costs cannot be deleted.');
      END;
    `);

    // حساب‌های قرض اعطایی و نگاشت‌های استاندارد قرض را برای پایگاه‌های قدیمی تکمیل می‌کنیم.
    const loanAccountCreatedAt = new Date().toISOString();
    const insertLoanAccount = database.prepare(`
      INSERT OR IGNORE INTO chart_of_accounts (
        id, code, name, account_type, normal_side, parent_id,
        is_postable, is_system, system_key, is_active, created_at
      ) VALUES (?, ?, ?, 'asset', 'debit', ?, 1, 1, ?, 1, ?)
    `);
    for (const [code, name, parentId, systemKey] of [
      ['1109', 'قرض‌های کوتاه‌مدت دریافتنی', 'account-1100', 'short_term_loan_receivable'],
      ['1203', 'قرض‌های بلندمدت دریافتنی', 'account-1200', 'long_term_loan_receivable'],
    ]) {
      insertLoanAccount.run(
        `account-${code}`, code, name, parentId, systemKey, loanAccountCreatedAt
      );
    }

    const findLoanAccount = database.prepare(
      'SELECT id FROM chart_of_accounts WHERE code = ? LIMIT 1'
    );
    const insertLoanMapping = database.prepare(`
      INSERT OR IGNORE INTO account_mappings (mapping_key, account_id, updated_at)
      VALUES (?, ?, ?)
    `);
    for (const [mappingKey, accountCode] of [
      ['short_term_loan_receivable', '1109'],
      ['long_term_loan_receivable', '1203'],
      ['short_term_loans', '2106'],
      ['long_term_loans', '2201'],
    ]) {
      const account = findLoanAccount.get(accountCode);
      if (!account) {
        throw new Error(`حساب استاندارد قرض با کد ${accountCode} تعریف نشده است.`);
      }
      insertLoanMapping.run(mappingKey, account.id, loanAccountCreatedAt);
    }

    // بازسازی ارجاع حساب و نرخ فقط برای پیش‌نویس‌ها؛ اسناد ثبت‌شده و لغوشده immutable هستند.
    database.exec(`
      UPDATE inventory_documents
      SET payment_account_id = (
        SELECT account_id FROM money_locations
        WHERE money_locations.id = inventory_documents.money_location_id
      )
      WHERE payment_account_id IS NULL
        AND money_location_id IS NOT NULL
        AND status = 'draft';

      UPDATE inventory_documents
      SET
        payment_exchange_rate_num = COALESCE((
          SELECT exchange_rate_num FROM inventory_document_items
          WHERE inventory_document_items.document_id = inventory_documents.id
          ORDER BY line_number ASC LIMIT 1
        ), 1),
        payment_exchange_rate_den = COALESCE((
          SELECT exchange_rate_den FROM inventory_document_items
          WHERE inventory_document_items.document_id = inventory_documents.id
          ORDER BY line_number ASC LIMIT 1
        ), 1)
      WHERE payment_amount_scaled > 0
        AND payment_exchange_rate_num IS NULL
        AND status = 'draft';

      UPDATE inventory_documents
      SET payment_base_amount_scaled = CAST((
        payment_amount_scaled * COALESCE(payment_exchange_rate_num, 1)
        + COALESCE(payment_exchange_rate_den, 1) / 2
      ) / COALESCE(payment_exchange_rate_den, 1) AS INTEGER)
      WHERE payment_amount_scaled > 0
        AND payment_base_amount_scaled = 0
        AND status = 'draft';
    `);

    database.exec('PRAGMA user_version = 12');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}

/* =========================================
   مهاجرت نسخه ۱۲ به ۱۳؛ تخفیف فاکتور فروش
========================================= */
function migrateVersion12To13(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(
      database.prepare('PRAGMA table_info(inventory_documents)').all()
        .map((column) => column.name)
    );
    if (!columns.has('discount_basis_points')) {
      database.exec(`
        ALTER TABLE inventory_documents
        ADD COLUMN discount_basis_points INTEGER NOT NULL DEFAULT 0
        CHECK (discount_basis_points >= 0 AND discount_basis_points <= 10000)
      `);
    }
    database.exec('PRAGMA user_version = 13');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}

/* =========================================
   مهاجرت نسخه ۱۳ به ۱۴؛ نوع و مبلغ تخفیف فاکتور فروش
========================================= */
function migrateVersion13To14(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(
      database.prepare('PRAGMA table_info(inventory_documents)').all()
        .map((column) => column.name)
    );
    if (!columns.has('discount_type')) {
      database.exec(`
        ALTER TABLE inventory_documents
        ADD COLUMN discount_type TEXT NOT NULL DEFAULT 'percent'
        CHECK (discount_type IN ('percent', 'amount'))
      `);
    }
    if (!columns.has('discount_amount_scaled')) {
      database.exec(`
        ALTER TABLE inventory_documents
        ADD COLUMN discount_amount_scaled INTEGER NOT NULL DEFAULT 0
        CHECK (discount_amount_scaled >= 0)
      `);
    }
    database.exec('PRAGMA user_version = 14');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}


/* =========================================
   مهاجرت نسخه ۱۴ به ۱۵؛ اتصال برگشت فروش به فاکتور اصلی و روش تسویه
========================================= */
function migrateVersion14To15(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS sales_return_details (
        return_document_id TEXT PRIMARY KEY,
        source_sale_document_id TEXT NOT NULL,
        settlement_method TEXT NOT NULL
          CHECK (settlement_method IN ('refund', 'customer_credit', 'both')),
        return_total_base_scaled INTEGER NOT NULL
          CHECK (typeof(return_total_base_scaled) = 'integer' AND return_total_base_scaled > 0),
        refund_amount_base_scaled INTEGER NOT NULL DEFAULT 0
          CHECK (typeof(refund_amount_base_scaled) = 'integer' AND refund_amount_base_scaled >= 0),
        money_location_id TEXT,
        created_at TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        UNIQUE (return_document_id, source_sale_document_id),
        FOREIGN KEY (return_document_id) REFERENCES inventory_documents(id) ON DELETE RESTRICT,
        FOREIGN KEY (source_sale_document_id) REFERENCES inventory_documents(id) ON DELETE RESTRICT,
        FOREIGN KEY (money_location_id) REFERENCES money_locations(id) ON DELETE RESTRICT,
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
        CHECK (refund_amount_base_scaled <= return_total_base_scaled),
        CHECK (
          (settlement_method = 'refund' AND refund_amount_base_scaled = return_total_base_scaled AND money_location_id IS NOT NULL)
          OR (settlement_method = 'customer_credit' AND refund_amount_base_scaled = 0 AND money_location_id IS NULL)
          OR (settlement_method = 'both' AND refund_amount_base_scaled > 0 AND refund_amount_base_scaled < return_total_base_scaled AND money_location_id IS NOT NULL)
        )
      );
      CREATE INDEX IF NOT EXISTS idx_sales_return_source_sale
        ON sales_return_details(source_sale_document_id);
      CREATE TABLE IF NOT EXISTS sales_return_item_links (
        return_item_id TEXT PRIMARY KEY,
        return_document_id TEXT NOT NULL,
        source_sale_document_id TEXT NOT NULL,
        source_sale_item_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        returned_base_quantity_scaled INTEGER NOT NULL
          CHECK (typeof(returned_base_quantity_scaled) = 'integer' AND returned_base_quantity_scaled > 0),
        FOREIGN KEY (return_document_id) REFERENCES inventory_documents(id) ON DELETE RESTRICT,
        FOREIGN KEY (source_sale_document_id) REFERENCES inventory_documents(id) ON DELETE RESTRICT,
        FOREIGN KEY (return_item_id, product_id, return_document_id)
          REFERENCES inventory_document_items(id, product_id, document_id) ON DELETE RESTRICT,
        FOREIGN KEY (source_sale_item_id, product_id, source_sale_document_id)
          REFERENCES inventory_document_items(id, product_id, document_id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_sales_return_item_source
        ON sales_return_item_links(source_sale_item_id);

    `);
    database.exec('PRAGMA user_version = 15');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}


/* =========================================
   مهاجرت نسخه ۱۵ به ۱۶؛ اصلاح طبقه‌بندی بهای تمام‌شده فروش
========================================= */
function migrateVersion15To16(database) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const costOfGoodsSoldAccount = database.prepare(`
      SELECT id
      FROM chart_of_accounts
      WHERE system_key = 'cost_of_goods_sold'
        AND account_type = 'expense'
        AND normal_side = 'debit'
        AND is_postable = 1
        AND is_active = 1
      LIMIT 1
    `).get();

    if (!costOfGoodsSoldAccount) {
      throw new Error('حساب استاندارد بهای تمام‌شده فروش (5101) برای اصلاح اطلاعات مالی پیدا نشد.');
    }

    // اسناد فروش قدیمی ممکن است در زمانی ثبت شده باشند که نگاشت بهای تمام‌شده
    // به حساب درآمد یا دارایی اشاره می‌کرده است. سند اصلی تغییر نمی‌کند؛
    // یک سند اصلاحی متوازن در همان تاریخ ثبت می‌شود تا اثر اشتباه خنثی و هزینه درست ثبت شود.
    const misplacedCostLines = database.prepare(`
      SELECT
        line.id AS lineId,
        line.account_id AS incorrectAccountId,
        line.side AS originalSide,
        line.amount_scaled AS amountScaled,
        line.currency_code AS currencyCode,
        line.rate_num AS rateNum,
        line.rate_den AS rateDen,
        line.base_amount_scaled AS baseAmountScaled,
        line.party_id AS partyId,
        line.money_location_id AS moneyLocationId,
        entry.id AS originalEntryId,
        entry.entry_number AS originalEntryNumber,
        entry.entry_date AS entryDate,
        entry.created_by_user_id AS createdByUserId
      FROM journal_lines AS line
      JOIN journal_entries AS entry
        ON entry.id = line.journal_entry_id
       AND entry.status = 'posted'
      JOIN chart_of_accounts AS incorrect_account
        ON incorrect_account.id = line.account_id
      WHERE (
        (
          entry.source_type = 'sales_document'
          AND entry.event_type = 'sales.invoice'
          AND line.side = 'debit'
          AND line.description = 'بهای تمام‌شده کالای فروش‌رفته'
        )
        OR (
          entry.source_type = 'inventory_document'
          AND entry.event_type = 'inventory.sales_return_cost'
          AND line.side = 'credit'
          AND line.description = 'طرف بستانکار سند انبار'
        )
      )
        AND incorrect_account.id <> ?
      ORDER BY entry.entry_date ASC, entry.created_at ASC, line.line_number ASC
    `).all(costOfGoodsSoldAccount.id);

    const insertEntry = database.prepare(`
      INSERT INTO journal_entries (
        id, entry_number, entry_date, loan_due_date, loan_id, memo,
        source_type, source_id, event_type,
        total_debit_base_scaled, total_credit_base_scaled,
        status, reversal_of_entry_id, created_at, created_by_user_id
      ) VALUES (?, ?, ?, NULL, NULL, ?, 'accounting_migration', ?,
        'accounting.migration.cogs_reclassify.v16', ?, ?, 'posted', NULL, ?, ?)
    `);
    const insertLine = database.prepare(`
      INSERT INTO journal_lines (
        id, journal_entry_id, line_number, account_id, side,
        amount_scaled, currency_code, rate_num, rate_den,
        base_amount_scaled, party_id, money_location_id, description
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const row of misplacedCostLines) {
      const amountScaled = Number(row.amountScaled);
      const baseAmountScaled = Number(row.baseAmountScaled);
      if (
        !Number.isSafeInteger(amountScaled) || amountScaled <= 0
        || !Number.isSafeInteger(baseAmountScaled) || baseAmountScaled <= 0
        || !Number.isSafeInteger(Number(row.rateNum)) || Number(row.rateNum) <= 0
        || !Number.isSafeInteger(Number(row.rateDen)) || Number(row.rateDen) <= 0
      ) {
        throw new Error(`مبلغ بهای تمام‌شده در سند ${row.originalEntryNumber} برای اصلاح معتبر نیست.`);
      }

      const entryDateToken = String(row.entryDate).replaceAll('-', '');
      const dailyCount = Number(database.prepare(`
        SELECT COUNT(*) AS total
        FROM journal_entries
        WHERE entry_date = ?
      `).get(row.entryDate).total);
      const correctionEntryId = randomUUID();
      const correctionEntryNumber = `JE-${entryDateToken}-${String(dailyCount + 1).padStart(4, '0')}`;
      const correctionSourceId = `cogs-line-${row.lineId}`;
      const createdAt = new Date().toISOString();
      const memo = `اصلاح طبقه‌بندی بهای تمام‌شده فاکتور فروش ${row.originalEntryNumber}`;
      const description = 'اصلاح طبقه‌بندی بهای تمام‌شده فروش';

      insertEntry.run(
        correctionEntryId,
        correctionEntryNumber,
        row.entryDate,
        memo,
        correctionSourceId,
        baseAmountScaled,
        baseAmountScaled,
        createdAt,
        row.createdByUserId
      );

      // ردیف اول اثر اشتباه حساب قبلی را معکوس می‌کند؛ ردیف دوم همان مبلغ را
      // به حساب هزینه بهای تمام‌شده انتقال می‌دهد. مبلغ و نرخ اصلی عیناً حفظ می‌شوند.
      const reversalSide = row.originalSide === 'debit' ? 'credit' : 'debit';
      insertLine.run(
        randomUUID(), correctionEntryId, 1, row.incorrectAccountId, reversalSide,
        amountScaled, row.currencyCode, row.rateNum, row.rateDen,
        baseAmountScaled, row.partyId, row.moneyLocationId, description
      );
      insertLine.run(
        randomUUID(), correctionEntryId, 2, costOfGoodsSoldAccount.id, row.originalSide,
        amountScaled, row.currencyCode, row.rateNum, row.rateDen,
        baseAmountScaled, row.partyId, null, description
      );
    }

    // نگاشت سیستمی بهای تمام‌شده را حتی در پایگاه‌های قدیمی اصلاح می‌کنیم.
    const mappingUpdate = database.prepare(`
      UPDATE account_mappings
      SET account_id = ?, updated_at = ?
      WHERE mapping_key = 'cost_of_goods_sold'
    `).run(costOfGoodsSoldAccount.id, new Date().toISOString());
    if (mappingUpdate.changes === 0) {
      database.prepare(`
        INSERT INTO account_mappings (mapping_key, account_id, updated_at)
        VALUES ('cost_of_goods_sold', ?, ?)
      `).run(costOfGoodsSoldAccount.id, new Date().toISOString());
    }

    database.exec('PRAGMA user_version = 16');
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* rollback best effort */ }
    throw error;
  }
}

function openDatabase(databasePath) {

  const database = new DatabaseSync(databasePath);

  try {

    // فعال‌کردن کنترل ارتباط میان جداول
    database.exec('PRAGMA foreign_keys = ON');

    // حداکثر زمان انتظار برای آزادشدن قفل
    database.exec('PRAGMA busy_timeout = 5000');

    // استفاده از حالت WAL
    database.exec('PRAGMA journal_mode = WAL');

    // اولویت به ثبت مطمئن تغییرات
    database.exec('PRAGMA synchronous = FULL');


    // بررسی نسخه فعلی
    const result = database
      .prepare('PRAGMA user_version')
      .get();

    const currentVersion = Number(result.user_version);

    // جلوگیری از بازکردن پایگاه داده جدیدتر
    if (currentVersion > SCHEMA_VERSION) {
      throw new Error(
        'نسخه پایگاه داده از نسخه پشتیبانی‌شده برنامه جدیدتر است.'
      );
    }

    // ایجاد ساختار پایه برای پایگاه داده تازه
    if (currentVersion === 0) {
      createInitialSchema(database);
    }

    // اجرای مهاجرت‌های ترتیبی بدون حذف اطلاعات قبلی
    let appliedVersion = Number(
      database.prepare('PRAGMA user_version').get().user_version
    );

    while (appliedVersion < SCHEMA_VERSION) {
      if (appliedVersion === 1) {
        migrateVersion1To2(database);
        appliedVersion = 2;
      } else if (appliedVersion === 2) {
        migrateVersion2To3(database);
        appliedVersion = 3;
      } else if (appliedVersion === 3) {
        migrateVersion3To4(database);
        appliedVersion = 4;
      } else if (appliedVersion === 4) {
        migrateVersion4To5(database);
        appliedVersion = 5;
      } else if (appliedVersion === 5) {
        migrateVersion5To6(database);
        appliedVersion = 6;
      } else if (appliedVersion === 6) {
        migrateVersion6To7(database);
        appliedVersion = 7;
      } else if (appliedVersion === 7) {
        migrateVersion7To8(database);
        appliedVersion = 8;
      } else if (appliedVersion === 8) {
        migrateVersion8To9(database);
        appliedVersion = 9;
      } else if (appliedVersion === 9) {
        migrateVersion9To10(database);
        appliedVersion = 10;
      } else if (appliedVersion === 10) {
        migrateVersion10To11(database);
        appliedVersion = 11;
      } else if (appliedVersion === 11) {
        migrateVersion11To12(database);
        appliedVersion = 12;
      } else if (appliedVersion === 12) {
        migrateVersion12To13(database);
        appliedVersion = 13;
      } else if (appliedVersion === 13) {
        migrateVersion13To14(database);
        appliedVersion = 14;
      } else if (appliedVersion === 14) {
        migrateVersion14To15(database);
        appliedVersion = 15;
      } else if (appliedVersion === 15) {
        migrateVersion15To16(database);
        appliedVersion = 16;
      } else {
        throw new Error(
          `مهاجرت از نسخه ${appliedVersion} پایگاه داده پشتیبانی نمی‌شود.`
        );
      }
    }

    return database;

  } catch (error) {

    database.close();

    throw error;

  }

}


module.exports = {
  openDatabase,
  SCHEMA_VERSION,
};