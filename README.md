# CoolFix

A calendar-centered management system for a one-person aircon, refrigerator and water pump repair and installation business. It has two sides:

- **The technician app** (`index.html`): your calendar, jobs, customers and money.
- **The customer portal** (`portal.html`): your customers sign in with their cellphone number to book a visit, follow it, see their bills, tell you they paid, and message you.

It runs on XAMPP (Apache, PHP 8 and MySQL/MariaDB) on your computer, or online on Vercel with a Postgres database. Both work in a computer, tablet or phone browser.

## Start it

1. Open the **XAMPP Control Panel** and click **Start** next to **Apache** and **MySQL**.
2. Go to **http://localhost/coolfix** in your browser.
3. The first time, CoolFix asks for your business name, your name, a username and a password (at least 8 characters). Choose **Sample data** to try every screen with made-up customers and jobs, or **An empty business** to start clean with a starter price list.

That creates the `coolfix` database in MySQL. You stay signed in on that computer for 14 days.

To use it from your phone on the same Wi-Fi, open `http://<this computer's IP address>/coolfix` (find the IP with `ipconfig`). Windows Firewall may ask you to allow Apache.

## What it does

- **Dashboard**: today's appointments, upcoming jobs, pending requests, ongoing jobs, completed jobs this month, revenue, outstanding payments and low stock, above a large calendar with today's agenda and the items that need attention.
- **Calendar**: month, week, day and agenda views. Click a date or time to book, or drag a booking to reschedule it (press and hold on a phone); Undo is offered after each move. Cards are colored by category: blue for aircon, green for refrigerators, orange for water pumps, purple for general maintenance and red for urgent repairs. Search, plus filters by category and status.
- **Bookings** record the customer's full name, cellphone (CP) number, complete address and a **landmark or directions**, along with the equipment, the service, the start time, an estimated duration (the expected finish is worked out for you), travel time, status and notes. Overlaps are blocked, counting travel time, unless you tick "Book anyway". Each booking creates a linked service request, and can also open a job order.
- **Your own time**: personal appointments, blocked time, rest days (including date ranges), emergency slots kept free for urgent repairs, and bookings that repeat (weekly, monthly, every 3 or 6 months, yearly) for maintenance plans.
- **Daily Schedule**: the day in order, with CP numbers, addresses, landmarks, travel gaps, Google Maps directions for the whole route, quick status buttons, Mark completed with repair notes, and a printable day sheet.
- **Customers, Equipment, Service Requests, Job Orders**: all linked to each other. Job orders take parts out of inventory, and changing a job's status also updates the calendar.
- **Services & Pricing, Inventory, Quotations & Invoices, Payments (Cash, GCash, Maya, bank and more), Expenses, Warranties, Reports**: everything for the money side, including printable invoices and quotes and a CSV export of reports.
- **Messages**: chats with customers who use the portal. When a customer says they paid, their notice shows the amount, method and reference with a **Record payment** button that fills in the payment for you. New messages, online bookings, cancellations and changed times pop up while the app is open, and the sidebar shows how many chats are unread.
- **Notifications**: in-app reminders for upcoming jobs, tomorrow's jobs, bookings to confirm, rescheduled jobs, overdue jobs, maintenance due, low stock and overdue payments. Text and email reminders can be marked as wanted in Settings, ready for a future SMS or email service.
- **Phone alerts**: your phone or computer pings you when a customer books, moves or cancels a visit, sends a message, or says they paid, even when CoolFix is closed. Tapping the alert opens that booking or chat. See below for how to turn them on.

## Phone alerts and the home screen

1. Open the online copy (https://coolfix-app.vercel.app) on your phone and sign in.
2. **Android (Chrome):** go to **Settings → Phone alerts** and tap **Turn on alerts on this device**, then allow notifications. A test alert arrives within a few seconds.
3. **iPhone or iPad:** Apple only allows alerts for sites on the Home Screen. In Safari, tap **Share → Add to Home Screen**, open CoolFix from the new icon, then turn alerts on in Settings as above.
4. Do the same on each phone or computer you want alerts on. Settings lists every device that gets them, and **Remove** stops alerts to one you no longer use.

Both the app and the portal can be added to a home screen, where they open full screen with their own icons. Customers who add the portal get a "Book repair" icon. Alerts need the online (https) copy; the XAMPP copy on `http://localhost` works only in the browser on that computer.

## The customer portal

Customers open `portal.html` (on Vercel, `/portal`). They can:

- **Create an account** with their name, cellphone number, address and landmark. Existing customers enter a one-time **portal code** so their past visits and bills show up. You make the code on the customer's page under **Online account**, and can text it to them from there. A number that is already in your records can't sign up without the code, so nobody can see someone else's history.
- **Book a visit**: pick a service, the unit, and a free time. They only see times inside your work hours that don't clash with your other jobs, travel time, blocked time, rest days or emergency slots. Every online booking arrives as **Pending** with a "Booked online" tag until you confirm it. If no time suits them, or you turned self-booking off, they send a request with a preferred day instead.
- **Follow it**: Booked, Confirmed, On the way, Working, Done, plus a list of recent updates.
- **Change or cancel** a visit online up to a set number of hours before it starts; after that the portal asks them to call.
- **See bills** with every item and payment, your payment instructions, and an **I've paid** form.
- **Message you**, and see your replies.

Built-in limits keep pranks and password guessing out:

- After 10 wrong passwords or portal codes from one connection, or 30 for one account, sign-in pauses for 15 minutes. This applies to your sign-in, customer sign-in, portal codes and the setup key.
- One connection can create at most 10 customer accounts a day.
- A customer can have at most 5 open online bookings and requests at a time; the portal asks them to message you for more.
- A customer can send at most 20 messages in 10 minutes.

Sharing the portal link on Facebook or Messenger shows a "Book a repair online" preview card with a picture.

Customers only ever see their own records. Turn the portal off, or change its rules (how far ahead, how much notice, the cancel cut-off, a welcome note and how to pay you) under **Settings → Online portal for customers**. To reset a customer's password, open their page and use **Reset password**; you get a temporary one to give them.

Keyboard shortcuts: **N** opens a new appointment, **/** or **Ctrl+K** jumps to search, **Esc** closes a dialog.

## The look

- **Frosted glass:** see-through panels float over a deep navy backdrop with soft cyan glows. Whatever is active or focused glows in neon cyan. All of this lives in `css/glass.css`; remove that file's link from `index.html` to go back to the flat look.
- **Sidebar:** the glowing pill slides to the page you open. The round button on the sidebar's edge collapses it to an icon rail (point at an icon to see its name) and expands it again. CoolFix remembers your choice on that computer.
- **UX laws, built in:**
  - The appointment panel shows the job as connected steps (Booked, Confirmed, On the way, Working, Done) and links its request, job order, invoice and payment in one line.
  - The booking form puts your four most-booked services up front and folds rarely used fields under "More options".
  - Dialogs dim and blur what's behind them, and other bookings fade back while you drag one.
  - On phones, the next number tile peeks in so you can tell the row scrolls.
- If the device can't show transparency, or the person has turned transparency down in their system settings, CoolFix uses solid panels instead.

## Online on Vercel

Live at **https://coolfix-app.vercel.app** (technician app) and **https://coolfix-app.vercel.app/portal** (customers). The online copy has its own database, separate from XAMPP.

The same files run on Vercel. The API uses the community PHP runtime (`vercel-php`, set in `vercel.json`), and the data lives in a free Neon Postgres database added from the Vercel Marketplace, which sets `DATABASE_URL` for you. `config.php` is not uploaded; settings come from environment variables:

| Variable | What it does |
|---|---|
| `DATABASE_URL` (or `POSTGRES_URL_NON_POOLING`) | The database. Set by the Neon integration. |
| `SETUP_KEY` | Asked for on the first-run setup screen, so nobody else can claim a new site before you do. |
| `APP_TIMEZONE` | Optional. Defaults to `Asia/Manila`. |

On Vercel, sign-in sessions are stored in the database, and private files (`api/lib`, `database`, settings files) are blocked. To deploy changes, run `vercel deploy --prod` in this folder.

The free Neon plan sleeps the database when nobody uses it. To keep within the free hours, an open CoolFix or portal tab stops checking for news after 15 minutes without a tap, click or key press, and catches up the moment you come back. Phone alerts still arrive while it rests.

## Your data

- On XAMPP, everything is stored in the MySQL database `coolfix`. You can browse it in phpMyAdmin at http://localhost/phpmyadmin.
- **Settings → Download backup (.sql)** saves the whole database. To restore it, create an empty database named `coolfix` in phpMyAdmin and import the file on the **Import** tab.
- Online, the same button saves a Postgres backup. Restore it by pasting it into the SQL editor in the Neon dashboard (Vercel → Storage → coolfix-db), or with `psql`.
- Upgrading CoolFix never deletes records. New columns are added automatically the next time you open the app.
- The database connection is set in `config.php`. It uses the XAMPP defaults (user `root`, no password); change it there if your MySQL is set up differently.

## Files

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/`, `fonts/`, `img/` | The technician app that runs in the browser |
| `portal.html`, `js/portal.js`, `css/portal.css` | The customer portal |
| `js/calendar.js` | The calendar views, drag to reschedule, search and filters |
| `js/appointment-form.js`, `js/appointment-panel.js` | Booking form and appointment details |
| `js/views/` | One file per page |
| `api/index.php` | The API the app talks to |
| `api/lib/` | Database access, sign-in, booking and overlap rules, sample data; `portal.php` is everything customers can do; `push.php` sends phone alerts |
| `sw.js`, `js/push.js` | Shows phone alerts on the device, and the **Phone alerts** panel in Settings |
| `app.webmanifest`, `portal.webmanifest` | Home-screen names, colors and icons for the app and the portal |
| `database/schema.sql`, `database/schema.pgsql.sql` | Table definitions for MySQL and for Postgres (24 tables, plus sessions on Postgres) |
| `vercel.json`, `.vercelignore`, `package.json`, `api/php.ini` | Settings for running on Vercel |
| `config.php` | MySQL connection settings |

There are no technician or employee tables. CoolFix is built for one owner who does the work; the only other accounts are your customers' portal accounts.
