<?php
declare(strict_types=1);

// ---------------------------------------------------------------------------
// Customer portal API. Customers sign in with their cellphone number and see
// only their own bookings, equipment, bills and messages.
// ---------------------------------------------------------------------------

// Limits that keep one account (or a script) from flooding the calendar or the inbox.
const PORTAL_MAX_OPEN = 5;              // open online bookings plus waiting requests
const PORTAL_MAX_MESSAGES_10MIN = 20;   // messages in any 10 minutes

/** Normalizes a phone number so 0917 555 0142, +63 917 555 0142 and 9175550142 match. */
function phone_key(string $phone): string
{
    $d = preg_replace('/\D+/', '', $phone) ?? '';
    if (str_starts_with($d, '63') && strlen($d) === 12) {
        $d = '0' . substr($d, 2);
    } elseif (strlen($d) === 10 && $d[0] === '9') {
        $d = '0' . $d;
    }
    return $d;
}

function current_client(): ?array
{
    $id = (int) ($_SESSION['client_id'] ?? 0);
    if (!$id) {
        return null;
    }
    $a = row('SELECT * FROM client_accounts WHERE id = ?', [$id]);
    if (!$a) {
        unset($_SESSION['client_id']);
        return null;
    }
    return $a;
}

function require_client(): array
{
    $a = current_client();
    if (!$a) {
        fail('Please sign in again.', 401);
    }
    return $a;
}

function portal_customer_name(int $cid): string
{
    return (string) val('SELECT name FROM customers WHERE id = ?', [$cid]);
}

/** Upcoming bookings and waiting requests the customer made online (owner-made ones don't count). */
function portal_open_count(int $cid): int
{
    return (int) val("SELECT COUNT(*) FROM appointments WHERE customer_id = ? AND kind = 'service' AND source = 'portal'
                         AND status IN ('Pending', 'Confirmed', 'Rescheduled') AND appt_date >= ?", [$cid, date('Y-m-d')])
        + (int) val("SELECT COUNT(*) FROM service_requests WHERE customer_id = ? AND source = 'portal' AND status = 'Pending'
                        AND appointment_id IS NULL", [$cid]);
}

function portal_settings(): array
{
    $s = settings();
    return [
        'business_name' => $s['business_name'],
        'business_phone' => $s['business_phone'],
        'business_email' => $s['business_email'],
        'business_address' => $s['business_address'],
        'currency' => $s['currency'],
        'work_start' => $s['work_start'],
        'work_end' => $s['work_end'],
        'booking' => (bool) $s['portal_booking'],
        'days_ahead' => (int) $s['portal_days_ahead'],
        'notice_hours' => (int) $s['portal_notice_hours'],
        'cancel_hours' => (int) $s['portal_cancel_hours'],
        'payment_info' => $s['portal_payment_info'],
        'welcome' => $s['portal_welcome'],
    ];
}

/** Everything the signed-in customer may see. */
function portal_data(array $acct): array
{
    $cid = (int) $acct['customer_id'];
    $dec = fn (array $r, array $keys) => array_merge($r, array_map(fn ($k) => $r[$k] === null ? null : (float) $r[$k], array_combine($keys, $keys)));

    $customer = row('SELECT id, code, name, phone, email, address, landmark FROM customers WHERE id = ?', [$cid]);
    $appts = rows(
        "SELECT id, code, appt_date, start_time, duration_mins, travel_mins, status, service_name, category, equipment_id,
                equipment_type, brand_model, address, landmark, contact_phone, description, repair_notes, source,
                rescheduled_from, completed_at, created_at
           FROM appointments WHERE customer_id = ? AND kind = 'service' ORDER BY appt_date DESC, start_time DESC",
        [$cid]
    );
    foreach ($appts as &$a) {
        $a['start_time'] = substr((string) $a['start_time'], 0, 5);
    }
    unset($a);

    $requests = rows(
        "SELECT id, code, service_name, category, description, status, requested_at, preferred_date, preferred_window
           FROM service_requests WHERE customer_id = ? AND appointment_id IS NULL AND status IN ('Pending', 'Cancelled')
          ORDER BY id DESC LIMIT 20",
        [$cid]
    );

    $invoices = [];
    foreach (rows('SELECT i.id, i.code, i.invoice_date, i.due_date, i.discount, i.notes, j.appointment_id
                     FROM invoices i LEFT JOIN job_orders j ON j.id = i.job_id
                    WHERE i.customer_id = ? AND i.is_void = 0 ORDER BY i.invoice_date DESC, i.id DESC', [$cid]) as $inv) {
        $items = array_map(fn ($r) => $dec($r, ['qty', 'unit_price']), rows('SELECT description, qty, unit_price FROM invoice_items WHERE invoice_id = ? ORDER BY sort, id', [$inv['id']]));
        $pays = array_map(fn ($r) => $dec($r, ['amount']), rows('SELECT pay_date, amount, method FROM payments WHERE invoice_id = ? ORDER BY pay_date, id', [$inv['id']]));
        $sub = array_sum(array_map(fn ($i) => $i['qty'] * $i['unit_price'], $items));
        $total = max(0, round($sub - (float) $inv['discount'], 2));
        $paid = round(array_sum(array_column($pays, 'amount')), 2);
        $inv['discount'] = (float) $inv['discount'];
        $invoices[] = $inv + ['items' => $items, 'payments' => $pays, 'total' => $total, 'paid' => $paid, 'balance' => round($total - $paid, 2)];
    }

    $equipment = rows('SELECT id, code, type, brand, model, capacity, location, install_date, maintenance_months, last_service_date FROM equipment WHERE customer_id = ? ORDER BY id', [$cid]);
    $warranties = rows('SELECT code, coverage, start_date, end_date, equipment_id FROM warranties WHERE customer_id = ? ORDER BY end_date DESC', [$cid]);
    $messages = array_map(
        fn ($r) => $dec($r, ['amount']),
        rows('SELECT id, sender, kind, body, amount, method, reference, invoice_id, created_at, client_read_at FROM messages WHERE customer_id = ? ORDER BY id', [$cid])
    );

    // Recent changes to their bookings, in words meant for the customer.
    $updates = [];
    $ids = array_column($appts, 'id');
    if ($ids) {
        $codes = array_column($appts, 'code', 'id');
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $logs = rows("SELECT entity_id, action, detail, created_at FROM activity_log WHERE entity = 'appointment' AND entity_id IN ($marks)
                        AND action IN ('created', 'status', 'rescheduled', 'client_booked', 'client_cancel', 'client_reschedule') ORDER BY id DESC LIMIT 60", $ids);
        // When the customer did something themselves, skip the matching automatic status line.
        $own = [];
        foreach ($logs as $l) {
            if (str_starts_with($l['action'], 'client_')) {
                $own[$l['entity_id'] . '|' . $l['created_at']] = true;
            }
        }
        foreach ($logs as $l) {
            if (!str_starts_with($l['action'], 'client_') && isset($own[$l['entity_id'] . '|' . $l['created_at']])) {
                continue;
            }
            if (count($updates) >= 40) {
                break;
            }
            $text = match ($l['action']) {
                'status' => preg_match('/to (.+)$/', (string) $l['detail'], $m) ? 'Status: ' . $m[1] : $l['detail'],
                'created' => 'Booking received',
                'client_booked' => 'You booked this online',
                'client_cancel' => 'You cancelled this booking',
                'client_reschedule' => 'You asked for a new time',
                default => $l['detail'],
            };
            $updates[] = ['appointment_id' => (int) $l['entity_id'], 'code' => $codes[$l['entity_id']] ?? '', 'text' => $text, 'at' => $l['created_at']];
        }
    }

    return [
        'customer' => $customer,
        'account' => ['created_at' => $acct['created_at']],
        'appointments' => $appts,
        'requests' => $requests,
        'invoices' => $invoices,
        'equipment' => $equipment,
        'warranties' => $warranties,
        'messages' => $messages,
        'updates' => $updates,
        'services' => array_map(fn ($r) => $dec($r, ['price']), rows('SELECT id, name, category, price, duration_mins, description FROM services WHERE active = 1 ORDER BY category, name')),
        'settings' => portal_settings(),
        'limits' => ['open' => portal_open_count($cid), 'max_open' => PORTAL_MAX_OPEN],
        'today' => date('Y-m-d'),
        'now' => date('H:i'),
    ];
}

/**
 * Free start times for a job of $duration minutes between two dates, using the same rules as the
 * technician's calendar: work days and hours, rest days, blocked time, other jobs and travel time.
 */
function portal_free_slots(int $duration, string $from, string $to, ?int $excludeId = null): array
{
    $s = settings();
    $travel = (int) $s['default_travel'];
    $ws = time_to_min($s['work_start']);
    $we = time_to_min($s['work_end']);
    $earliest = time() + (int) $s['portal_notice_hours'] * 3600;
    $byDate = [];
    foreach (rows("SELECT id, appt_date, start_time, duration_mins, travel_mins, all_day, kind, category, status
                     FROM appointments WHERE appt_date BETWEEN ? AND ? AND status <> 'Cancelled'", [$from, $to]) as $e) {
        if ($excludeId && (int) $e['id'] === $excludeId) {
            continue;
        }
        $byDate[$e['appt_date']][] = $e;
    }
    $out = [];
    for ($d = new DateTimeImmutable($from); $d->format('Y-m-d') <= $to; $d = $d->modify('+1 day')) {
        $date = $d->format('Y-m-d');
        if (!in_array((int) $d->format('w'), $s['work_days'], true)) {
            continue;
        }
        $slots = [];
        for ($m = $ws; $m + $duration <= $we; $m += 30) {
            if (strtotime($date . ' ' . min_to_time($m)) < $earliest) {
                continue;
            }
            $cand = ['kind' => 'service', 'category' => 'portal', 'all_day' => 0, 'start_time' => min_to_time($m), 'travel_mins' => $travel, 'duration_mins' => $duration];
            [$s1, $e1] = interval_of($cand);
            $free = true;
            foreach ($byDate[$date] ?? [] as $b) {
                [$s2, $e2] = interval_of($b);
                if ($s1 < $e2 && $s2 < $e1) {
                    $free = false;
                    break;
                }
            }
            if ($free) {
                $slots[] = min_to_time($m);
            }
        }
        if ($slots) {
            $out[] = ['date' => $date, 'slots' => $slots];
        }
    }
    return $out;
}

function portal_slot_is_free(int $duration, string $date, string $start, ?int $excludeId = null): bool
{
    foreach (portal_free_slots($duration, $date, $date, $excludeId) as $day) {
        if (in_array(substr($start, 0, 5), $day['slots'], true)) {
            return true;
        }
    }
    return false;
}

function portal_window_check(string $date): void
{
    $s = settings();
    $last = date('Y-m-d', strtotime('+' . (int) $s['portal_days_ahead'] . ' day'));
    if ($date < date('Y-m-d') || $date > $last) {
        fail('Pick a date between today and ' . nice_date($last) . '.', 422, ['field' => 'appt_date']);
    }
}

function portal_own_appointment(array $acct, int $id): array
{
    $a = row("SELECT * FROM appointments WHERE id = ? AND customer_id = ? AND kind = 'service'", [$id, $acct['customer_id']]);
    if (!$a) {
        fail('That booking was not found.', 404);
    }
    return $a;
}

function portal_check_cutoff(array $a, string $what): void
{
    $s = settings();
    if (!in_array($a['status'], ['Pending', 'Confirmed', 'Rescheduled'], true)) {
        fail('This booking can\'t be ' . $what . ' online anymore. Please message or call ' . $s['business_name'] . '.', 409);
    }
    $start = strtotime($a['appt_date'] . ' ' . substr((string) $a['start_time'], 0, 5));
    $hours = (int) $s['portal_cancel_hours'];
    if ($start - time() < $hours * 3600) {
        $who = $s['business_phone'] ? ' at ' . $s['business_phone'] : '';
        fail("It's less than $hours hours before your visit, so please call {$s['business_name']}$who instead.", 409);
    }
}

function handle_portal(string $op, string $method): array
{
    if ($op === 'status') {
        try {
            $installed = is_installed();
        } catch (PDOException $e) {
            return ['ok' => true, 'installed' => false, 'unavailable' => true, 'csrf' => $_SESSION['csrf']];
        }
        if (!$installed) {
            return ['ok' => true, 'installed' => false, 'csrf' => $_SESSION['csrf']];
        }
        migrate();
        $s = settings();
        $acct = current_client();
        $name = $acct ? val('SELECT name FROM customers WHERE id = ?', [$acct['customer_id']]) : null;
        return [
            'ok' => true, 'installed' => true, 'enabled' => (bool) $s['portal_enabled'], 'csrf' => $_SESSION['csrf'],
            'settings' => portal_settings(), 'signed_in' => (bool) $acct, 'name' => $name,
        ];
    }

    check_csrf();
    if (!is_installed()) {
        fail('This service is not set up yet.', 503);
    }
    if (!settings()['portal_enabled']) {
        fail('Online accounts are turned off right now. Please call or message us directly.', 403);
    }

    if ($op === 'signup' && $method === 'POST') {
        $in = body();
        $c = clean($in, [
            'name' => 'str:120!', 'phone' => 'str:40!', 'password' => 'str:200!', 'email' => 'str:120',
            'address' => 'str:255!', 'landmark' => 'str:255', 'code' => 'str:20',
        ]);
        $key = phone_key($c['phone']);
        if (strlen($key) < 7 || strlen($key) > 15) {
            fail('Enter a valid cellphone number, like 0917 123 4567.', 422, ['field' => 'phone']);
        }
        if (mb_strlen($c['password']) < 8) {
            fail('Use at least 8 characters for your password.', 422, ['field' => 'password']);
        }
        if (($c['email'] ?? '') !== '' && !filter_var($c['email'], FILTER_VALIDATE_EMAIL)) {
            fail('That email address doesn\'t look right.', 422, ['field' => 'email']);
        }
        if (val('SELECT 1 FROM client_accounts WHERE phone_key = ?', [$key])) {
            fail('This number already has an account. Sign in instead.', 409, ['field' => 'phone']);
        }
        signup_limit_check();
        $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) ($c['code'] ?? '')));
        if ($code !== '') {
            // Portal codes connect to someone's history, so guessing them is slowed down like passwords.
            throttle_check('code', $key);
            $match = val('SELECT id FROM customers WHERE portal_code = ?', [$code]);
            if (!$match || val('SELECT 1 FROM client_accounts WHERE customer_id = ?', [$match])) {
                throttle_fail('code', $key);
                fail('That portal code isn\'t valid. Check it with your technician, or leave it blank.', 422, ['field' => 'code']);
            }
        }
        $acctId = tx(function () use ($c, $key, $code) {
            if ($code !== '') {
                $cust = row('SELECT * FROM customers WHERE portal_code = ?', [$code]);
                if (!$cust || val('SELECT 1 FROM client_accounts WHERE customer_id = ?', [$cust['id']])) {
                    fail('That portal code isn\'t valid. Check it with your technician, or leave it blank.', 422, ['field' => 'code']);
                }
                $fill = ['portal_code' => null, 'phone' => $c['phone']];
                foreach (['email', 'address', 'landmark'] as $k) {
                    if (trim((string) $cust[$k]) === '' && ($c[$k] ?? '') !== '') {
                        $fill[$k] = $c[$k];
                    }
                }
                update('customers', (int) $cust['id'], $fill);
                $cid = (int) $cust['id'];
            } else {
                foreach (rows('SELECT id, phone FROM customers') as $other) {
                    if ($other['phone'] !== '' && phone_key((string) $other['phone']) === $key) {
                        $s = settings();
                        fail('This number is already in our customer records. Ask ' . $s['business_name'] . ' for your portal code and enter it below to connect your history.', 409, ['field' => 'code']);
                    }
                }
                $cid = insert('customers', [
                    'name' => $c['name'], 'phone' => $c['phone'], 'email' => $c['email'] ?? '', 'address' => $c['address'],
                    'landmark' => $c['landmark'] ?? '', 'source' => 'portal',
                ]);
                assign_code('customers', $cid, 'CUS');
            }
            $id = insert('client_accounts', ['customer_id' => $cid, 'phone_key' => $key, 'password_hash' => password_hash($c['password'], PASSWORD_DEFAULT)]);
            log_activity('customer', $cid, 'client_signup', 'Created a portal account');
            return $id;
        });
        if ($code !== '') {
            throttle_clear('code', $key);
        }
        auth_log_add('signup', $key);
        session_regenerate_id(true);
        $_SESSION['client_id'] = $acctId;
        q('UPDATE client_accounts SET last_login_at = ? WHERE id = ?', [date('Y-m-d H:i:s'), $acctId]);
        $acct = require_client();
        notify_owner('New online account', $c['name'] . ($code !== '' ? ' connected their customer record to the portal.' : ' signed up to book online.'), '#/customers?customer=' . $acct['customer_id']);
        return ['ok' => true, 'data' => portal_data($acct)];
    }

    if ($op === 'login' && $method === 'POST') {
        $in = body();
        $pkey = phone_key((string) ($in['phone'] ?? ''));
        throttle_check('client', $pkey);
        $acct = row('SELECT * FROM client_accounts WHERE phone_key = ?', [$pkey]);
        if (!$acct || !password_verify((string) ($in['password'] ?? ''), $acct['password_hash'])) {
            throttle_fail('client', $pkey);
            fail('That number and password don\'t match. Check them and try again.', 401, ['field' => 'password']);
        }
        throttle_clear('client', $pkey);
        session_regenerate_id(true);
        $_SESSION['client_id'] = (int) $acct['id'];
        q('UPDATE client_accounts SET last_login_at = ? WHERE id = ?', [date('Y-m-d H:i:s'), $acct['id']]);
        return ['ok' => true, 'data' => portal_data($acct)];
    }

    if ($op === 'logout') {
        unset($_SESSION['client_id']);
        return ['ok' => true];
    }

    $acct = require_client();
    $cid = (int) $acct['customer_id'];
    $in = $method === 'GET' ? [] : body();

    switch ($op) {
        case 'me':
            return ['ok' => true, 'data' => portal_data($acct)];

        case 'slots':
            $svc = row('SELECT duration_mins FROM services WHERE id = ? AND active = 1', [(int) ($_GET['service_id'] ?? 0)]);
            $duration = $svc ? (int) $svc['duration_mins'] : (int) settings()['default_duration'];
            $days = (int) settings()['portal_days_ahead'];
            $from = date('Y-m-d');
            $to = date('Y-m-d', strtotime("+$days day"));
            $exclude = isset($_GET['exclude']) ? (int) $_GET['exclude'] : null;
            if ($exclude) {
                // Moving a booking: look for room for that visit's own length.
                $duration = (int) portal_own_appointment($acct, $exclude)['duration_mins'];
            }
            return ['ok' => true, 'duration' => $duration, 'days' => portal_free_slots($duration, $from, $to, $exclude)];

        case 'book':
            $c = clean($in, [
                'service_id' => 'id!', 'equipment_id' => 'id', 'appt_date' => 'date', 'start_time' => 'time',
                'address' => 'str:255!', 'landmark' => 'str:255', 'contact_phone' => 'str:40!', 'description' => 'text',
                'preferred_date' => 'date', 'preferred_window' => 'enum:Any time|Morning|Afternoon',
            ]);
            if (mb_strlen((string) ($c['description'] ?? '')) > 1000) {
                fail('Keep the description under 1,000 characters.', 422, ['field' => 'description']);
            }
            $svc = row('SELECT * FROM services WHERE id = ? AND active = 1', [$c['service_id']]);
            if (!$svc) {
                fail('That service is no longer offered. Pick another one.', 422, ['field' => 'service_id']);
            }
            if (!empty($c['equipment_id']) && !val('SELECT 1 FROM equipment WHERE id = ? AND customer_id = ?', [$c['equipment_id'], $cid])) {
                fail('That unit was not found.', 404);
            }
            // One customer can't fill the calendar: a few open online bookings at a time is plenty.
            $open = portal_open_count($cid);
            if ($open >= PORTAL_MAX_OPEN) {
                fail('You already have ' . $open . ' open bookings and requests. Please message us to add more.', 409, ['limit' => true]);
            }
            $withSlot = !empty($c['appt_date']) && !empty($c['start_time']);
            if ($withSlot) {
                if (!settings()['portal_booking']) {
                    fail('Online booking is turned off right now. Send a request instead.', 403);
                }
                portal_window_check($c['appt_date']);
                if (!portal_slot_is_free((int) $svc['duration_mins'], $c['appt_date'], $c['start_time'])) {
                    fail('Sorry, that time was just taken. Please pick another time.', 409, ['field' => 'start_time']);
                }
            }
            $newEq = is_array($in['new_equipment'] ?? null) ? clean($in['new_equipment'], [
                'type' => 'enum:aircon|refrigerator|waterpump|other!', 'brand' => 'str:80', 'model' => 'str:80',
            ]) : null;
            $id = tx(function () use ($c, $svc, $cid, $newEq, $withSlot) {
                $eqId = $c['equipment_id'] ?? null;
                if ($newEq) {
                    $eqId = insert('equipment', $newEq + ['customer_id' => $cid]);
                    assign_code('equipment', $eqId, 'EQ');
                }
                $eq = $eqId ? row('SELECT * FROM equipment WHERE id = ?', [$eqId]) : null;
                $cust = row('SELECT * FROM customers WHERE id = ?', [$cid]);
                $fill = [];
                foreach (['address' => 'address', 'landmark' => 'landmark'] as $ck => $ak) {
                    if (trim((string) $cust[$ck]) === '' && ($c[$ak] ?? '') !== '') {
                        $fill[$ck] = $c[$ak];
                    }
                }
                if ($fill) {
                    update('customers', $cid, $fill);
                }
                $req = [
                    'customer_id' => $cid, 'equipment_id' => $eqId, 'service_id' => $svc['id'], 'service_name' => $svc['name'],
                    'category' => $svc['category'], 'description' => $c['description'] ?? null,
                    'priority' => $svc['category'] === 'urgent' ? 'Urgent' : 'Normal', 'source' => 'portal', 'requested_at' => date('Y-m-d'),
                ];
                if (!$withSlot) {
                    $rid = insert('service_requests', $req + [
                        'status' => 'Pending', 'preferred_date' => $c['preferred_date'] ?? null, 'preferred_window' => $c['preferred_window'] ?? '',
                    ]);
                    assign_code('service_requests', $rid, 'SR');
                    log_activity('request', $rid, 'client_request', 'Requested online by the customer');
                    return $rid;
                }
                $apptId = insert('appointments', [
                    'kind' => 'service', 'customer_id' => $cid, 'equipment_id' => $eqId, 'service_id' => $svc['id'],
                    'contact_phone' => $c['contact_phone'], 'equipment_type' => $eq['type'] ?? '', 'brand_model' => $eq ? trim($eq['brand'] . ' ' . $eq['model']) : '',
                    'service_name' => $svc['name'], 'category' => $svc['category'], 'address' => $c['address'], 'landmark' => $c['landmark'] ?? '',
                    'appt_date' => $c['appt_date'], 'start_time' => $c['start_time'], 'duration_mins' => (int) $svc['duration_mins'],
                    'travel_mins' => (int) settings()['default_travel'], 'all_day' => 0, 'description' => $c['description'] ?? null,
                    'status' => 'Pending', 'source' => 'portal',
                ]);
                $code = assign_code('appointments', $apptId, 'APT');
                $rid = insert('service_requests', $req + ['status' => 'Scheduled', 'appointment_id' => $apptId, 'preferred_date' => $c['appt_date']]);
                assign_code('service_requests', $rid, 'SR');
                update('appointments', $apptId, ['request_id' => $rid]);
                log_activity('appointment', $apptId, 'client_booked', 'Booked online by the customer for ' . nice_date($c['appt_date']) . ' at ' . nice_time($c['start_time']));
                return $apptId;
            });
            $who = portal_customer_name($cid);
            if ($withSlot) {
                notify_owner('New online booking', "$who: {$svc['name']}, " . nice_date($c['appt_date']) . ' at ' . nice_time($c['start_time']) . '.', '#/dashboard?appt=' . $id);
            } else {
                $pref = implode(' ', array_filter([
                    !empty($c['preferred_date']) ? nice_date($c['preferred_date']) : '',
                    ($c['preferred_window'] ?? 'Any time') !== 'Any time' ? strtolower((string) $c['preferred_window']) : '',
                ]));
                notify_owner('New service request', "$who: {$svc['name']}" . ($pref !== '' ? ", prefers $pref" : '') . '. Pick a time for it.', '#/requests?request=' . $id);
            }
            return ['ok' => true, 'id' => $id, 'scheduled' => $withSlot, 'data' => portal_data($acct)];

        case 'cancel':
            $a = portal_own_appointment($acct, (int) ($in['id'] ?? 0));
            portal_check_cutoff($a, 'cancelled');
            tx(function () use ($a) {
                apply_appointment_status((int) $a['id'], 'Cancelled');
                log_activity('appointment', (int) $a['id'], 'client_cancel', 'Cancelled by the customer');
            });
            notify_owner('Booking cancelled', portal_customer_name($cid) . " cancelled {$a['service_name']} on " . nice_date($a['appt_date']) . ' at ' . nice_time((string) $a['start_time']) . '.', '#/dashboard?appt=' . $a['id']);
            return ['ok' => true, 'data' => portal_data($acct)];

        case 'cancel_request':
            $rid = (int) ($in['id'] ?? 0);
            if (!val("SELECT 1 FROM service_requests WHERE id = ? AND customer_id = ? AND status = 'Pending' AND appointment_id IS NULL", [$rid, $cid])) {
                fail('That request was not found or is already being handled.', 404);
            }
            q("UPDATE service_requests SET status = 'Cancelled' WHERE id = ?", [$rid]);
            log_activity('request', $rid, 'client_cancel', 'Cancelled by the customer');
            notify_owner('Request cancelled', portal_customer_name($cid) . ' cancelled their ' . val('SELECT service_name FROM service_requests WHERE id = ?', [$rid]) . ' request.', '#/requests?request=' . $rid);
            return ['ok' => true, 'data' => portal_data($acct)];

        case 'reschedule':
            $c = clean($in, ['id' => 'id!', 'appt_date' => 'date!', 'start_time' => 'time!']);
            $a = portal_own_appointment($acct, $c['id']);
            portal_check_cutoff($a, 'moved');
            portal_window_check($c['appt_date']);
            if (!portal_slot_is_free((int) $a['duration_mins'], $c['appt_date'], $c['start_time'], (int) $a['id'])) {
                fail('Sorry, that time was just taken. Please pick another time.', 409, ['field' => 'start_time']);
            }
            tx(function () use ($a, $c) {
                $old = substr((string) $a['start_time'], 0, 5);
                update('appointments', (int) $a['id'], [
                    'appt_date' => $c['appt_date'], 'start_time' => $c['start_time'], 'rescheduled_from' => $a['appt_date'] . ' ' . $old,
                ]);
                apply_appointment_status((int) $a['id'], 'Rescheduled');
                log_activity('appointment', (int) $a['id'], 'client_reschedule', 'Customer moved it from ' . nice_date($a['appt_date']) . ' ' . nice_time($old) . ' to ' . nice_date($c['appt_date']) . ' ' . nice_time($c['start_time']));
            });
            notify_owner('Booking moved', portal_customer_name($cid) . " moved {$a['service_name']} to " . nice_date($c['appt_date']) . ' at ' . nice_time($c['start_time']) . '.', '#/dashboard?appt=' . $a['id']);
            return ['ok' => true, 'data' => portal_data($acct)];

        case 'message':
            $kind = ($in['kind'] ?? 'text') === 'payment' ? 'payment' : 'text';
            $body = trim((string) ($in['body'] ?? ''));
            $row = ['customer_id' => $cid, 'sender' => 'client', 'kind' => $kind, 'client_read_at' => date('Y-m-d H:i:s')];
            if ($kind === 'payment') {
                $p = clean($in, ['invoice_id' => 'id!', 'amount' => 'dec!', 'method' => 'enum:Cash|GCash|Maya|Bank transfer|Card|Check!', 'reference' => 'str:80']);
                $inv = row('SELECT code FROM invoices WHERE id = ? AND customer_id = ? AND is_void = 0', [$p['invoice_id'], $cid]);
                if (!$inv) {
                    fail('That bill was not found.', 404);
                }
                if ($p['amount'] <= 0) {
                    fail('Enter the amount you paid.', 422, ['field' => 'amount']);
                }
                $cur = settings()['currency'];
                $body = 'I paid ' . $cur . number_format($p['amount'], 2) . ' by ' . $p['method'] . ' for ' . $inv['code']
                    . (($p['reference'] ?? '') !== '' ? ' (reference ' . $p['reference'] . ')' : '') . '.' . ($body !== '' ? "\n" . $body : '');
                $row += ['invoice_id' => $p['invoice_id'], 'amount' => $p['amount'], 'method' => $p['method'], 'reference' => $p['reference'] ?? ''];
            } elseif ($body === '') {
                fail('Write a message first.', 422, ['field' => 'body']);
            }
            if (mb_strlen($body) > 2000) {
                fail('Keep messages under 2,000 characters.', 422, ['field' => 'body']);
            }
            $recent = (int) val("SELECT COUNT(*) FROM messages WHERE customer_id = ? AND sender = 'client' AND created_at > ?", [$cid, date('Y-m-d H:i:s', time() - 600)]);
            if ($recent >= PORTAL_MAX_MESSAGES_10MIN) {
                fail('You\'ve sent a lot of messages in the last few minutes. Please wait a little, or call us if it\'s urgent.', 429);
            }
            insert('messages', $row + ['body' => $body]);
            $who = portal_customer_name($cid);
            if ($kind === 'payment') {
                notify_owner("$who says they paid", settings()['currency'] . number_format($p['amount'], 2) . " by {$p['method']} for {$inv['code']}" . (($p['reference'] ?? '') !== '' ? ", reference {$p['reference']}" : '') . '. Check it and record the payment.', '#/messages?chat=' . $cid, 'chat-' . $cid);
            } else {
                notify_owner("Message from $who", mb_strimwidth($body, 0, 160, '…'), '#/messages?chat=' . $cid, 'chat-' . $cid);
            }
            return ['ok' => true, 'data' => portal_data($acct)];

        case 'read':
            q("UPDATE messages SET client_read_at = ? WHERE customer_id = ? AND sender = 'owner' AND client_read_at IS NULL", [date('Y-m-d H:i:s'), $cid]);
            return ['ok' => true, 'data' => portal_data($acct)];

        case 'profile':
            $c = clean($in, ['name' => 'str:120!', 'phone' => 'str:40!', 'email' => 'str:120', 'address' => 'str:255!', 'landmark' => 'str:255']);
            if (($c['email'] ?? '') !== '' && !filter_var($c['email'], FILTER_VALIDATE_EMAIL)) {
                fail('That email address doesn\'t look right.', 422, ['field' => 'email']);
            }
            $key = phone_key($c['phone']);
            if (strlen($key) < 7 || strlen($key) > 15) {
                fail('Enter a valid cellphone number, like 0917 123 4567.', 422, ['field' => 'phone']);
            }
            if (val('SELECT 1 FROM client_accounts WHERE phone_key = ? AND id <> ?', [$key, $acct['id']])) {
                fail('Another account already uses that number.', 409, ['field' => 'phone']);
            }
            tx(function () use ($c, $cid, $key, $acct) {
                update('customers', $cid, $c);
                q('UPDATE client_accounts SET phone_key = ? WHERE id = ?', [$key, $acct['id']]);
                log_activity('customer', $cid, 'client_profile', 'Customer updated their details');
            });
            return ['ok' => true, 'data' => portal_data(require_client())];

        case 'password':
            if (!password_verify((string) ($in['current'] ?? ''), $acct['password_hash'])) {
                fail('Your current password is not right.', 422, ['field' => 'current']);
            }
            $new = (string) ($in['new'] ?? '');
            if (mb_strlen($new) < 8) {
                fail('Use at least 8 characters for your new password.', 422, ['field' => 'new']);
            }
            q('UPDATE client_accounts SET password_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $acct['id']]);
            return ['ok' => true];
    }
    fail('Unknown request.', 404);
}
