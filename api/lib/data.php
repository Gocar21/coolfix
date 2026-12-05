<?php
declare(strict_types=1);

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const DEFAULT_SETTINGS = [
    'business_name'           => 'CoolFix Aircon & Refrigeration Services',
    'business_phone'          => '',
    'business_email'          => '',
    'business_address'        => '',
    'work_days'               => [1, 2, 3, 4, 5, 6],
    'work_start'              => '08:00',
    'work_end'                => '17:00',
    'default_duration'        => 90,
    'default_travel'          => 30,
    'cal_start_hour'          => 6,
    'cal_end_hour'            => 21,
    'week_start'              => 0,
    'overlap_policy'          => 'ask',
    'currency'                => '₱',
    'invoice_terms_days'      => 7,
    'invoice_note'            => 'Thank you for your business!',
    'remind_upcoming'         => true,
    'remind_upcoming_mins'    => 60,
    'remind_tomorrow'         => true,
    'remind_pending'          => true,
    'remind_rescheduled'      => true,
    'remind_overdue'          => true,
    'remind_maintenance'      => true,
    'remind_maintenance_days' => 14,
    'remind_lowstock'         => true,
    'remind_invoices'         => true,
    'sms_enabled'             => false,
    'email_enabled'           => false,
    // Customer portal
    'portal_enabled'          => true,
    'portal_booking'          => true,
    'portal_days_ahead'       => 30,
    'portal_notice_hours'     => 12,
    'portal_cancel_hours'     => 12,
    'portal_payment_info'     => 'GCash or Maya: send to our business number, then tap "I\'ve paid" and enter the reference number.',
    'portal_welcome'          => 'Book a visit, follow your technician, and see your bills in one place.',
    'remind_messages'         => true,
];

const STATUSES = ['Pending', 'Confirmed', 'On the Way', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled'];
const CATEGORIES = ['aircon', 'refrigerator', 'waterpump', 'maintenance', 'urgent'];
const REPEAT_RULES = ['none', 'daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'semiannual', 'yearly'];

function settings(): array
{
    $s = DEFAULT_SETTINGS;
    foreach (rows('SELECT skey, svalue FROM settings') as $r) {
        if (array_key_exists($r['skey'], $s)) {
            $s[$r['skey']] = json_decode($r['svalue'], true);
        }
    }
    return $s;
}

function save_settings(array $in): void
{
    $current = settings();
    $clean = [];
    foreach ($in as $key => $value) {
        if (!array_key_exists($key, DEFAULT_SETTINGS)) {
            continue;
        }
        $default = DEFAULT_SETTINGS[$key];
        if (is_bool($default)) {
            $value = filter_var($value, FILTER_VALIDATE_BOOLEAN);
        } elseif (is_int($default)) {
            if (filter_var($value, FILTER_VALIDATE_INT) === false) {
                fail(ucfirst(str_replace('_', ' ', $key)) . ' must be a whole number.', 422, ['field' => $key]);
            }
            $value = (int) $value;
        } elseif (is_array($default)) {
            if (!is_array($value)) {
                fail('Choose at least one work day.', 422, ['field' => $key]);
            }
            $value = array_values(array_unique(array_map('intval', array_filter($value, fn ($d) => is_numeric($d) && $d >= 0 && $d <= 6))));
            sort($value);
        } else {
            $value = trim((string) $value);
            $max = in_array($key, ['portal_payment_info', 'portal_welcome', 'invoice_note'], true) ? 600 : 255;
            if (mb_strlen($value) > $max) {
                fail("That setting is too long ($max characters at most).", 422, ['field' => $key]);
            }
        }
        $clean[$key] = $value;
    }

    $merged = array_merge($current, $clean);
    foreach (['work_start', 'work_end'] as $k) {
        if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $merged[$k])) {
            fail('Work hours must be valid times.', 422, ['field' => $k]);
        }
    }
    if ($merged['work_start'] >= $merged['work_end']) {
        fail('Work hours must end after they start.', 422, ['field' => 'work_end']);
    }
    if ($merged['cal_start_hour'] < 0 || $merged['cal_end_hour'] > 24 || $merged['cal_start_hour'] >= $merged['cal_end_hour']) {
        fail('Calendar hours must be between 0 and 24, and end after they start.', 422, ['field' => 'cal_end_hour']);
    }
    if (!in_array($merged['overlap_policy'], ['ask', 'never'], true)) {
        fail('Unknown overlap rule.', 422, ['field' => 'overlap_policy']);
    }
    if (!in_array($merged['week_start'], [0, 1], true)) {
        fail('The week can start on Sunday or Monday.', 422, ['field' => 'week_start']);
    }
    foreach ([
        'default_duration' => [15, 720], 'default_travel' => [0, 240], 'remind_upcoming_mins' => [5, 1440], 'remind_maintenance_days' => [1, 90],
        'invoice_terms_days' => [0, 365], 'portal_days_ahead' => [1, 180], 'portal_notice_hours' => [0, 168], 'portal_cancel_hours' => [0, 168],
    ] as $k => [$lo, $hi]) {
        if ($merged[$k] < $lo || $merged[$k] > $hi) {
            fail(ucfirst(str_replace('_', ' ', $k)) . " must be between $lo and $hi.", 422, ['field' => $k]);
        }
    }

    foreach ($clean as $k => $v) {
        upsert('settings', 'skey', ['skey' => $k, 'svalue' => json_encode($v, JSON_UNESCAPED_UNICODE)], ['svalue' => '%1$s']);
    }
}

// ---------------------------------------------------------------------------
// Everything the app needs on screen, in one payload (a solo business is small)
// ---------------------------------------------------------------------------

function bootstrap(): array
{
    $dec = ['price', 'qty', 'reorder_level', 'cost', 'labor', 'unit_price', 'discount', 'amount', 'delta'];
    $fetch = function (string $sql) use ($dec): array {
        $rs = rows($sql);
        foreach ($rs as &$r) {
            foreach ($dec as $k) {
                if (array_key_exists($k, $r) && $r[$k] !== null) {
                    $r[$k] = (float) $r[$k];
                }
            }
        }
        return $rs;
    };

    $appointments = $fetch('SELECT * FROM appointments ORDER BY appt_date, start_time, id');
    foreach ($appointments as &$a) {
        $a['start_time'] = substr((string) $a['start_time'], 0, 5);
    }
    unset($a);

    return [
        'settings'         => settings(),
        'owner'            => row('SELECT id, name, username FROM owner WHERE id = ?', [current_owner_id()]),
        'customers'        => $fetch('SELECT * FROM customers ORDER BY name'),
        'equipment'        => $fetch('SELECT * FROM equipment ORDER BY id'),
        'services'         => $fetch('SELECT * FROM services ORDER BY category, name'),
        'inventory'        => $fetch('SELECT * FROM inventory ORDER BY name'),
        'appointments'     => $appointments,
        'requests'         => $fetch('SELECT * FROM service_requests ORDER BY id DESC'),
        'jobs'             => $fetch('SELECT * FROM job_orders ORDER BY id DESC'),
        'job_parts'        => $fetch('SELECT * FROM job_parts ORDER BY id'),
        'quotations'       => $fetch('SELECT * FROM quotations ORDER BY id DESC'),
        'quotation_items'  => $fetch('SELECT * FROM quotation_items ORDER BY quotation_id, sort, id'),
        'invoices'         => $fetch('SELECT * FROM invoices ORDER BY id DESC'),
        'invoice_items'    => $fetch('SELECT * FROM invoice_items ORDER BY invoice_id, sort, id'),
        'payments'         => $fetch('SELECT * FROM payments ORDER BY pay_date DESC, id DESC'),
        'expenses'         => $fetch('SELECT * FROM expenses ORDER BY exp_date DESC, id DESC'),
        'warranties'       => $fetch('SELECT * FROM warranties ORDER BY end_date'),
        'stock_movements'  => $fetch('SELECT * FROM stock_movements ORDER BY id DESC LIMIT 300'),
        'notification_state' => $fetch('SELECT nkey, is_read, dismissed FROM notification_state'),
        'messages'         => $fetch('SELECT * FROM messages ORDER BY id'),
        'client_accounts'  => $fetch('SELECT id, customer_id, created_at, last_login_at FROM client_accounts'),
        'server'           => ['db' => cfg()['db_driver'], 'hosted' => cfg()['hosted']],
        'activity'         => $fetch('SELECT * FROM activity_log ORDER BY id DESC LIMIT 400'),
        'server_time'      => date('Y-m-d\TH:i:s'),
        'sig'              => change_sig(),
    ];
}

/** A short fingerprint that changes whenever something is logged, or a message is sent or read. */
function change_sig(): string
{
    $a = (int) val('SELECT COALESCE(MAX(id), 0) FROM activity_log');
    $m = (int) val('SELECT COALESCE(MAX(id), 0) FROM messages');
    $r = (int) val("SELECT COUNT(*) FROM messages WHERE sender = 'owner' AND client_read_at IS NOT NULL");
    return "$a.$m.$r";
}

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

function time_to_min(string $t): int
{
    [$h, $m] = array_map('intval', explode(':', $t));
    return $h * 60 + $m;
}

function min_to_time(int $m): string
{
    return sprintf('%02d:%02d', intdiv($m, 60), $m % 60);
}

function nice_time(string $t): string
{
    $m = time_to_min($t);
    $h = intdiv($m, 60);
    $suffix = $h >= 12 ? 'pm' : 'am';
    $h12 = $h % 12 === 0 ? 12 : $h % 12;
    return sprintf('%d:%02d %s', $h12, $m % 60, $suffix);
}

function nice_date(string $d): string
{
    return date('D, M j', strtotime($d));
}

function uuid(): string
{
    $b = bin2hex(random_bytes(16));
    return sprintf('%s-%s-%s-%s-%s', substr($b, 0, 8), substr($b, 8, 4), substr($b, 12, 4), substr($b, 16, 4), substr($b, 20));
}

function add_months(DateTimeImmutable $d, int $months): DateTimeImmutable
{
    $y = (int) $d->format('Y');
    $m = (int) $d->format('n') + $months;
    $y += intdiv($m - 1, 12);
    $m = ($m - 1) % 12 + 1;
    $last = (int) (new DateTimeImmutable(sprintf('%04d-%02d-01', $y, $m)))->format('t');
    return $d->setDate($y, $m, min((int) $d->format('j'), $last));
}

function occurrence_dates(string $date, string $rule, int $count): array
{
    $dates = [$date];
    if ($rule === 'none' || $count < 2) {
        return $dates;
    }
    $base = new DateTimeImmutable($date);
    for ($i = 1; $i < $count; $i++) {
        $d = match ($rule) {
            'daily'      => $base->modify("+$i day"),
            'weekly'     => $base->modify('+' . (7 * $i) . ' day'),
            'biweekly'   => $base->modify('+' . (14 * $i) . ' day'),
            'monthly'    => add_months($base, $i),
            'quarterly'  => add_months($base, 3 * $i),
            'semiannual' => add_months($base, 6 * $i),
            'yearly'     => add_months($base, 12 * $i),
        };
        $dates[] = $d->format('Y-m-d');
    }
    return $dates;
}

// ---------------------------------------------------------------------------
// Overlap checks. Each entry occupies [start - travel, start + duration).
// Rest days and all-day blocks occupy the whole day.
// Urgent repairs may use an emergency slot, which is what the slot is for.
// ---------------------------------------------------------------------------

function interval_of(array $a): array
{
    if ((int) $a['all_day'] === 1) {
        return [0, 1440];
    }
    $s = time_to_min((string) $a['start_time']);
    return [$s - (int) $a['travel_mins'], $s + (int) $a['duration_mins']];
}

function emergency_pair(array $a, array $b): bool
{
    $urgent = fn ($x) => $x['kind'] === 'service' && ($x['category'] ?? null) === 'urgent';
    return ($a['kind'] === 'emergency' && $urgent($b)) || ($b['kind'] === 'emergency' && $urgent($a));
}

function entry_label(array $b): string
{
    if ($b['kind'] !== 'service') {
        return $b['title'] !== '' ? $b['title'] : ucfirst($b['kind']);
    }
    $name = $b['customer_id'] ? (string) val('SELECT name FROM customers WHERE id = ?', [$b['customer_id']]) : '';
    return trim($b['service_name'] . ($name !== '' ? " for $name" : ''));
}

function find_conflicts(array $a, array $excludeIds = []): array
{
    if (($a['status'] ?? '') === 'Cancelled') {
        return [];
    }
    $list = rows(
        "SELECT id, code, kind, title, category, appt_date, start_time, duration_mins, travel_mins, all_day, status, customer_id, service_name
           FROM appointments WHERE appt_date = ? AND status <> 'Cancelled'",
        [$a['appt_date']]
    );
    [$s1, $e1] = interval_of($a);
    $out = [];
    foreach ($list as $b) {
        if (in_array((int) $b['id'], $excludeIds, true) || emergency_pair($a, $b)) {
            continue;
        }
        [$s2, $e2] = interval_of($b);
        if ($s1 < $e2 && $s2 < $e1) {
            $start = substr((string) $b['start_time'], 0, 5);
            $out[] = [
                'id'     => (int) $b['id'],
                'code'   => $b['code'],
                'kind'   => $b['kind'],
                'label'  => entry_label($b),
                'date'   => $b['appt_date'],
                'all_day'=> (int) $b['all_day'],
                'start'  => $start,
                'end'    => min_to_time(min(1440, time_to_min($start) + (int) $b['duration_mins'])),
                'travel' => (int) $b['travel_mins'],
            ];
        }
    }
    return $out;
}

// ---------------------------------------------------------------------------
// Status syncing between appointments, service requests and job orders
// ---------------------------------------------------------------------------

function request_status_for(string $apptStatus): string
{
    return match ($apptStatus) {
        'In Progress' => 'In Progress',
        'Completed'   => 'Completed',
        'Cancelled'   => 'Cancelled',
        default       => 'Scheduled',
    };
}

function job_status_for(string $apptStatus): string
{
    return match ($apptStatus) {
        'In Progress' => 'In Progress',
        'Completed'   => 'Completed',
        'Cancelled'   => 'Cancelled',
        default       => 'Pending',
    };
}

/**
 * Sets an appointment's status and carries it to its service request, job order and equipment.
 * $fromJob = true when the change started on the job order (so the job is not touched again).
 */
function apply_appointment_status(int $apptId, string $status, ?string $repairNotes = null, bool $fromJob = false): void
{
    $a = row('SELECT * FROM appointments WHERE id = ?', [$apptId]);
    if (!$a) {
        return;
    }
    $changes = ['status' => $status];
    if ($status === 'Completed' && !$a['completed_at']) {
        $changes['completed_at'] = date('Y-m-d H:i:s');
    }
    if ($status !== 'Completed') {
        $changes['completed_at'] = null;
    }
    if ($repairNotes !== null) {
        $changes['repair_notes'] = $repairNotes;
    }
    update('appointments', $apptId, $changes);
    if ($a['status'] !== $status) {
        log_activity('appointment', $apptId, 'status', "Status changed from {$a['status']} to $status");
    }

    if ($a['kind'] !== 'service') {
        return;
    }
    if ($a['request_id']) {
        q('UPDATE service_requests SET status = ? WHERE id = ?', [request_status_for($status), $a['request_id']]);
    }
    if ($status === 'Completed' && $a['equipment_id']) {
        q('UPDATE equipment SET last_service_date = ? WHERE id = ? AND (last_service_date IS NULL OR last_service_date < ?)', [$a['appt_date'], $a['equipment_id'], $a['appt_date']]);
    }
    if (!$fromJob && $a['job_id']) {
        $job = row('SELECT * FROM job_orders WHERE id = ?', [$a['job_id']]);
        if ($job) {
            $js = job_status_for($status);
            $jc = ['status' => $js];
            if ($js === 'In Progress' && !$job['started_at']) {
                $jc['started_at'] = date('Y-m-d H:i:s');
            }
            if ($js === 'Completed') {
                $jc['completed_at'] = $job['completed_at'] ?: date('Y-m-d H:i:s');
                if ($repairNotes !== null && trim((string) $job['work_done']) === '') {
                    $jc['work_done'] = $repairNotes;
                }
            } else {
                $jc['completed_at'] = null;
            }
            update('job_orders', (int) $job['id'], $jc);
        }
    }
}

function apply_job_status(int $jobId, string $status): void
{
    $job = row('SELECT * FROM job_orders WHERE id = ?', [$jobId]);
    if (!$job) {
        return;
    }
    $jc = ['status' => $status];
    if ($status === 'In Progress' && !$job['started_at']) {
        $jc['started_at'] = date('Y-m-d H:i:s');
    }
    $jc['completed_at'] = $status === 'Completed' ? ($job['completed_at'] ?: date('Y-m-d H:i:s')) : null;
    update('job_orders', $jobId, $jc);
    if ($job['status'] !== $status) {
        log_activity('job', $jobId, 'status', "Status changed from {$job['status']} to $status");
    }

    if ($job['appointment_id']) {
        $a = row('SELECT status FROM appointments WHERE id = ?', [$job['appointment_id']]);
        if ($a) {
            $target = match ($status) {
                'In Progress' => 'In Progress',
                'Completed'   => 'Completed',
                'Cancelled'   => 'Cancelled',
                default       => in_array($a['status'], ['In Progress', 'Completed', 'Cancelled'], true) ? 'Confirmed' : $a['status'],
            };
            if ($target !== $a['status']) {
                apply_appointment_status((int) $job['appointment_id'], $target, null, true);
            }
        }
    } elseif ($job['request_id']) {
        q('UPDATE service_requests SET status = ? WHERE id = ?', [request_status_for($status === 'Pending' ? 'Confirmed' : $status), $job['request_id']]);
    }
    if ($status === 'Completed' && $job['equipment_id']) {
        q('UPDATE equipment SET last_service_date = CURRENT_DATE WHERE id = ? AND (last_service_date IS NULL OR last_service_date < CURRENT_DATE)', [$job['equipment_id']]);
    }
}

// ---------------------------------------------------------------------------
// Job orders and stock
// ---------------------------------------------------------------------------

function create_job_from_appointment(int $apptId): int
{
    $a = row('SELECT * FROM appointments WHERE id = ?', [$apptId]);
    if (!$a || $a['kind'] !== 'service') {
        fail('Only service appointments can have a job order.');
    }
    if ($a['job_id'] && val('SELECT 1 FROM job_orders WHERE id = ?', [$a['job_id']])) {
        return (int) $a['job_id'];
    }
    $labor = $a['service_id'] ? (float) val('SELECT price FROM services WHERE id = ?', [$a['service_id']]) : 0.0;
    $status = job_status_for($a['status']);
    $id = insert('job_orders', [
        'request_id'     => $a['request_id'],
        'appointment_id' => $apptId,
        'customer_id'    => $a['customer_id'],
        'equipment_id'   => $a['equipment_id'],
        'service_id'     => $a['service_id'],
        'service_name'   => $a['service_name'],
        'status'         => $status,
        'diagnosis'      => $a['description'],
        'work_done'      => $a['repair_notes'],
        'labor'          => $labor,
        'started_at'     => in_array($status, ['In Progress', 'Completed'], true) ? date('Y-m-d H:i:s') : null,
        'completed_at'   => $status === 'Completed' ? ($a['completed_at'] ?: date('Y-m-d H:i:s')) : null,
    ]);
    $code = assign_code('job_orders', $id, 'JO');
    update('appointments', $apptId, ['job_id' => $id]);
    log_activity('appointment', $apptId, 'job', "Job order $code created");
    log_activity('job', $id, 'created', "Created from appointment {$a['code']}");
    return $id;
}

/** Replaces a job's parts and moves the difference in and out of stock. */
function set_job_parts(int $jobId, array $parts): void
{
    $clean = [];
    foreach ($parts as $p) {
        if (!is_array($p)) {
            continue;
        }
        $c = clean($p, ['item_id' => 'id', 'name' => 'str:160', 'qty' => 'dec', 'unit_price' => 'dec']);
        if (($c['name'] ?? '') === '' && empty($c['item_id'])) {
            continue;
        }
        if (($c['qty'] ?? 0) <= 0) {
            fail('Each part needs a quantity above zero.', 422, ['field' => 'parts']);
        }
        if (!empty($c['item_id'])) {
            $item = row('SELECT name FROM inventory WHERE id = ?', [$c['item_id']]);
            if (!$item) {
                fail('One of the parts is no longer in inventory. Reload and try again.', 404);
            }
            if (($c['name'] ?? '') === '') {
                $c['name'] = $item['name'];
            }
        }
        $clean[] = $c + ['item_id' => null, 'unit_price' => 0];
    }

    $old = [];
    foreach (rows('SELECT item_id, qty FROM job_parts WHERE job_id = ? AND item_id IS NOT NULL', [$jobId]) as $r) {
        $old[(int) $r['item_id']] = ($old[(int) $r['item_id']] ?? 0) + (float) $r['qty'];
    }
    $new = [];
    foreach ($clean as $c) {
        if ($c['item_id']) {
            $new[$c['item_id']] = ($new[$c['item_id']] ?? 0) + $c['qty'];
        }
    }
    $code = (string) val('SELECT code FROM job_orders WHERE id = ?', [$jobId]);
    foreach (array_unique([...array_keys($old), ...array_keys($new)]) as $itemId) {
        $delta = round(($old[$itemId] ?? 0) - ($new[$itemId] ?? 0), 2);
        if ($delta == 0) {
            continue;
        }
        $item = row('SELECT name, qty, unit FROM inventory WHERE id = ? FOR UPDATE', [$itemId]);
        if (!$item) {
            continue;
        }
        if ((float) $item['qty'] + $delta < 0) {
            $have = rtrim(rtrim(number_format((float) $item['qty'], 2, '.', ''), '0'), '.');
            fail("Only $have {$item['unit']} of {$item['name']} left in stock.", 422, ['field' => 'parts']);
        }
        q('UPDATE inventory SET qty = qty + ? WHERE id = ?', [$delta, $itemId]);
        insert('stock_movements', [
            'item_id' => $itemId,
            'delta'   => $delta,
            'reason'  => $delta < 0 ? "Used on $code" : "Returned from $code",
            'job_id'  => $jobId,
        ]);
    }

    q('DELETE FROM job_parts WHERE job_id = ?', [$jobId]);
    foreach ($clean as $c) {
        insert('job_parts', ['job_id' => $jobId] + $c);
    }
}

function job_total(int $jobId): float
{
    $labor = (float) val('SELECT labor FROM job_orders WHERE id = ?', [$jobId]);
    $parts = (float) val('SELECT COALESCE(SUM(qty * unit_price), 0) FROM job_parts WHERE job_id = ?', [$jobId]);
    return round($labor + $parts, 2);
}

// ---------------------------------------------------------------------------
// Quotations and invoices
// ---------------------------------------------------------------------------

function set_doc_items(string $table, string $fk, int $docId, array $items): void
{
    $clean = [];
    foreach ($items as $i => $it) {
        if (!is_array($it)) {
            continue;
        }
        $c = clean($it, ['description' => 'str:255', 'qty' => 'dec', 'unit_price' => 'dec']);
        if (($c['description'] ?? '') === '') {
            continue;
        }
        if (($c['qty'] ?? 0) <= 0) {
            fail('Each line needs a quantity above zero.', 422, ['field' => 'items']);
        }
        $clean[] = $c + ['unit_price' => 0, 'sort' => $i];
    }
    if (!$clean) {
        fail('Add at least one line item.', 422, ['field' => 'items']);
    }
    q('DELETE FROM ' . qi($table) . ' WHERE ' . qi($fk) . ' = ?', [$docId]);
    foreach ($clean as $c) {
        insert($table, [$fk => $docId] + $c);
    }
}

function invoice_totals(int $invoiceId): array
{
    $inv = row('SELECT discount, is_void FROM invoices WHERE id = ?', [$invoiceId]);
    $sub = (float) val('SELECT COALESCE(SUM(qty * unit_price), 0) FROM invoice_items WHERE invoice_id = ?', [$invoiceId]);
    $total = max(0, round($sub - (float) ($inv['discount'] ?? 0), 2));
    $paid = (float) val('SELECT COALESCE(SUM(amount), 0) FROM payments WHERE invoice_id = ?', [$invoiceId]);
    return ['total' => $total, 'paid' => round($paid, 2), 'balance' => round($total - $paid, 2), 'void' => (int) ($inv['is_void'] ?? 0)];
}

function create_invoice_from_job(int $jobId): int
{
    $job = row('SELECT * FROM job_orders WHERE id = ?', [$jobId]);
    if (!$job) {
        fail('That job order no longer exists.', 404);
    }
    $existing = row('SELECT code FROM invoices WHERE job_id = ? AND is_void = 0', [$jobId]);
    if ($existing) {
        fail("{$job['code']} already has invoice {$existing['code']}.", 409);
    }
    $terms = (int) settings()['invoice_terms_days'];
    $id = insert('invoices', [
        'customer_id'  => $job['customer_id'],
        'job_id'       => $jobId,
        'invoice_date' => date('Y-m-d'),
        'due_date'     => date('Y-m-d', strtotime("+$terms day")),
        'discount'     => 0,
        'notes'        => settings()['invoice_note'],
    ]);
    $code = assign_code('invoices', $id, 'INV');
    $items = [];
    if ((float) $job['labor'] > 0 || !$job['service_name']) {
        $items[] = ['description' => $job['service_name'] ?: 'Service and labor', 'qty' => 1, 'unit_price' => (float) $job['labor']];
    }
    foreach (rows('SELECT name, qty, unit_price FROM job_parts WHERE job_id = ?', [$jobId]) as $p) {
        $items[] = ['description' => $p['name'], 'qty' => (float) $p['qty'], 'unit_price' => (float) $p['unit_price']];
    }
    if (!$items) {
        $items[] = ['description' => $job['service_name'], 'qty' => 1, 'unit_price' => 0];
    }
    set_doc_items('invoice_items', 'invoice_id', $id, $items);
    log_activity('job', $jobId, 'invoice', "Invoice $code created");
    return $id;
}
