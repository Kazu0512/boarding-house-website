# TCC Boarding House

## Run with XAMPP

1. Start **Apache** and **MySQL** in the XAMPP Control Panel.
2. The `boarding_house` database and starter rooms are initialized by importing `database.sql` in phpMyAdmin. Re-importing it is safe; existing records are not deleted.
3. Open PowerShell in this folder and create the first manager account:

   ```powershell
   C:\xampp\php\php.exe create-admin.php
   ```

   Follow the prompts for the manager name, email, and password. Password input is visible in the Windows terminal.
4. Visit [http://localhost/BoardingHouse/](http://localhost/BoardingHouse/) for the public website.
   Managers and tenants can sign in through [http://localhost/BoardingHouse/login.html](http://localhost/BoardingHouse/login.html).

Do not open `index.html` directly as a file; PHP API requests need Apache.

## MySQL configuration

`config.php` uses XAMPP's usual local settings by default: host `127.0.0.1`, port `3306`, database `boarding_house`, user `root`, and an empty password. If your MySQL credentials differ, set these environment variables for Apache/PHP:

- `BOARDING_HOUSE_DB_HOST`
- `BOARDING_HOUSE_DB_PORT`
- `BOARDING_HOUSE_DB_NAME`
- `BOARDING_HOUSE_DB_USER`
- `BOARDING_HOUSE_DB_PASSWORD`

The application requires PHP's PDO MySQL extension. Sign-in, dashboard data, room availability, tenants, rent payments, and maintenance records are served by `api.php`; tenants and rooms are saved in MySQL. Adding a tenant also creates their first rent-due record.

## GitHub Pages

The GitHub Pages workflow publishes only the public static website (`index.html`, its stylesheet, and the login screen assets). Configure the repository's Pages source to **GitHub Actions**; pushes to `main` and manual workflow runs deploy the public site.

GitHub Pages cannot run PHP or MySQL. The public landing page works there, but signing in and using the manager or resident portal requires this project's PHP/MySQL backend on a PHP-capable host. The Pages deployment intentionally excludes the application and server files.

## Tenant portal

For an existing database, import `tenant_portal_migration.sql` once in phpMyAdmin after selecting the `boarding_house` database. A new database receives the portal tables when `database.sql` is imported.

As a manager, open **Tenants** and select **Create invite link** beside a tenant. Copy and share the link with that resident yourself; the link expires after 48 hours and works once. Email delivery is not configured. The tenant opens the link, creates a password of at least 12 characters, then signs in on the main page with their tenant email and password.

The Tenant Portal has a Dashboard, rent and payment history, a maintenance issue form, maintenance request history, and account settings. Its header includes a current date, notification menu, and tenant profile menu, with a breadcrumb beside the portal name. Notifications link to the tenant's upcoming or overdue rent and open maintenance requests. It shows only the signed-in tenant's room, rent records, and maintenance requests. Tenants can submit maintenance issues and change their password there.

Managers can configure GCash, PayPal, Maya, bank transfer, and cash instructions under **Payments**. Tenants select one of these methods, submit a reference and optional receipt, and wait for manager confirmation; these are manual payment instructions, not live checkout integrations.

Managers can **Archive** a tenant from the Tenants list. This removes them from active counts and blocks portal access while preserving their payment and maintenance history. Their assigned room becomes available when no other active tenant occupies it.

## Account settings

Managers and tenants can open **Settings** from the profile menu to update their name, email, profile picture, city, timezone, and date/time format. Changing the email requires the current password; password changes remain in the Password & security section. For an existing database, import `account_settings_migration.sql` once in phpMyAdmin after selecting `boarding_house`. New databases receive these fields from `database.sql`.

Managers and tenants can edit or remove their JPG, PNG, or WebP profile picture (up to 2 MB) from **Settings**. The manager's Tenants directory displays a tenant's uploaded picture and falls back to initials when no picture is available. For an existing database, import `profile_picture_migration.sql` once in phpMyAdmin after selecting `boarding_house`. New databases receive the required columns from `database.sql`.
