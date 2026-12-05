<?php
declare(strict_types=1);

// ---------------------------------------------------------------------------
// Status, setup and sign-in
// ---------------------------------------------------------------------------

function is_installed(): bool
{
    try {
        return (int) val('SELECT COUNT(*) FROM owner') > 0;
    } catch (PDOException $e) {
        if (db_error_is($e, 'no_table') || db_error_is($e, 'no_database')) {
            return false;
        }
        throw $e;
    }
}

function db_unreachable_message(): string
{
    return cfg()['hosted'] === 'vercel'
        ? 'CoolFix can\'t reach its online database right now. Wait a moment and try again; if it keeps happening, check the database under Storage in your Vercel dashboard.'
        : 'CoolFix can\'t reach MySQL. Open the XAMPP Control Panel, start MySQL, then reload this page.';
}

function handle_status(): array
{
    try {
        server_pdo();
    } catch (PDOException $e) {
        error_log('CoolFix DB connect: ' . $e->getMessage());
        return ['ok' => true, 'db_error' => db_unreachable_message(), 'hosted' => cfg()['hosted'], 'csrf' => $_SESSION['csrf'] ?? ''];
    }
    $installed = is_installed();
    if ($installed) {
        migrate();
    }
    $owner = null;
    if ($installed && current_owner_id()) {
        $owner = row('SELECT id, name, username FROM owner WHERE id = ?', [current_owner_id()]);
        if (!$owner) {
            unset($_SESSION['owner_id']);
        }
    }
    $business = null;
    if ($installed) {
        $business = settings()['business_name'];
    }
    return [
        'ok' => true, 'installed' => $installed, 'owner' => $owner, 'business_name' => $business, 'csrf' => $_SESSION['csrf'],
        'hosted' => cfg()['hosted'], 'setup_key_required' => !$installed && cfg()['setup_key'] !== '',
    ];
}

const SCHEMA_VERSION = 6;

function schema_statements(): array
{
    $file = __DIR__ . '/../../database/' . (is_pg() ? 'schema.pgsql.sql' : 'schema.sql');
    $sql = preg_replace('/^\s*--.*$/m', '', (string) file_get_contents($file));
    return array_values(array_filter(array_map('trim', explode(';', $sql))));
}

function run_schema(): void
{
    foreach (schema_statements() as $stmt) {
        db()->exec($stmt);
    }
    upsert('settings', 'skey', ['skey' => 'schema_version', 'svalue' => json_encode(SCHEMA_VERSION)], ['svalue' => '%1$s']);
}

/** Brings an older CoolFix database up to date. Only adds tables and columns; never removes data. */
function migrate(): void
{
    $v = (int) json_decode((string) (val("SELECT svalue FROM settings WHERE skey = 'schema_version'") ?? '0'));
    if ($v < SCHEMA_VERSION) {
        run_schema();
    }
}

function handle_setup(): array
{
    $in = body();
    $c = clean($in, [
        'business_name' => 'str:120!',
        'owner_name'    => 'str:120!',
        'username'      => 'str:60!',
        'password'      => 'str:200!',
        'sample'        => 'bool',
    ]);
    // Online, only someone holding the setup key can claim the owner account.
    $key = (string) cfg()['setup_key'];
    if ($key !== '') {
        // The guessing log is needed before the rest of the tables exist.
        foreach (schema_statements() as $stmt) {
            if (str_contains($stmt, 'auth_log')) {
                db()->exec($stmt);
            }
        }
        throttle_check('setup', 'setup');
        if (!hash_equals($key, trim((string) ($in['setup_key'] ?? '')))) {
            throttle_fail('setup', 'setup');
            fail('That setup key isn\'t right. Use the key you were given for this site.', 403, ['field' => 'setup_key']);
        }
    }
    if (!preg_match('/^[A-Za-z0-9._-]{3,60}$/', $c['username'])) {
        fail('Username must be 3 to 60 letters, numbers, dots, dashes or underscores.', 422, ['field' => 'username']);
    }
    if (mb_strlen($c['password']) < 8) {
        fail('Password must be at least 8 characters.', 422, ['field' => 'password']);
    }

    if (!is_pg()) {
        $name = cfg()['db_name'];
        if (!preg_match('/^[A-Za-z0-9_]+$/', $name)) {
            fail('The database name in config.php can only use letters, numbers and underscores.', 500);
        }
        server_pdo()->exec("CREATE DATABASE IF NOT EXISTS `$name` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    }
    if (is_installed()) {
        fail('CoolFix is already set up. Sign in instead.', 409);
    }
    run_schema();
    if (is_installed()) {
        fail('CoolFix is already set up. Sign in instead.', 409);
    }

    require_once __DIR__ . '/seed.php';
    $ownerId = tx(function () use ($c) {
        $ownerId = insert('owner', [
            'name' => $c['owner_name'],
            'username' => $c['username'],
            'password_hash' => password_hash($c['password'], PASSWORD_DEFAULT),
        ]);
        save_settings(['business_name' => $c['business_name']]);
        if (!empty($c['sample'])) {
            seed_sample_data();
        } else {
            seed_services();
        }
        return $ownerId;
    });

    session_regenerate_id(true);
    $_SESSION['owner_id'] = $ownerId;
    return ['ok' => true];
}

function handle_login(): array
{
    if (!is_installed()) {
        fail('CoolFix is not set up yet.', 409);
    }
    $in = body();
    $username = trim((string) ($in['username'] ?? ''));
    $password = (string) ($in['password'] ?? '');
    $ident = mb_strtolower($username);
    throttle_check('owner', $ident);
    $owner = row('SELECT * FROM owner WHERE username = ?', [$username]);
    if (!$owner || !password_verify($password, $owner['password_hash'])) {
        throttle_fail('owner', $ident);
        fail('That username and password don\'t match. Check them and try again.', 401, ['field' => 'password']);
    }
    throttle_clear('owner', $ident);
    session_regenerate_id(true);
    $_SESSION['owner_id'] = (int) $owner['id'];
    return ['ok' => true];
}

function handle_logout(): array
{
    $_SESSION = [];
    session_regenerate_id(true);
    $_SESSION['csrf'] = bin2hex(random_bytes(24));
    return ['ok' => true, 'csrf' => $_SESSION['csrf']];
}

function handle_account(string $method): array
{
    $ownerId = require_login();
    if ($method === 'PUT') {
        $c = clean(body(), ['name' => 'str:120!']);
        update('owner', $ownerId, $c);
        return ['ok' => true];
    }
    if ($method === 'POST') {
        $in = body();
        $owner = row('SELECT * FROM owner WHERE id = ?', [$ownerId]);
        if (!password_verify((string) ($in['current'] ?? ''), $owner['password_hash'])) {
            fail('Your current password is not right.', 422, ['field' => 'current']);
        }
        $new = (string) ($in['new'] ?? '');
        if (mb_strlen($new) < 8) {
            fail('The new password must be at least 8 characters.', 422, ['field' => 'new']);
        }
        update('owner', $ownerId, ['password_hash' => password_hash($new, PASSWORD_DEFAULT)]);
        return ['ok' => true];
    }
    fail('Method not allowed.', 405);
}

// ---------------------------------------------------------------------------
// Simple record types (customers, equipment, services, inventory, expenses, warranties)
// ---------------------------------------------------------------------------

const SIMPLE = [
    'customers' => [
        'table' => 'customers', 'prefix' => 'CUS', 'label' => 'customer',
        'fields' => ['name' => 'str:120!', 'phone' => 'str:40', 'email' => 'str:120', 'address' => 'str:255', 'landmark' => 'str:255', 'notes' => 'text'],
        'fk' => [],
    ],
    'equipment' => [
        'table' => 'equipment', 'prefix' => 'EQ', 'label' => 'equipment',
        'fields' => [
            'customer_id' => 'id!', 'type' => 'enum:aircon|refrigerator|waterpump|other!', 'brand' => 'str:80', 'model' => 'str:80',
            'serial_no' => 'str:80', 'capacity' => 'str:60', 'location' => 'str:120', 'install_date' => 'date',
            'maintenance_months' => 'int', 'last_service_date' => 'date', 'notes' => 'text',
        ],
        'fk' => ['customer_id' => 'customers'],
    ],
    'services' => [
        'table' => 'services', 'prefix' => null, 'label' => 'service',
        'fields' => [
            'name' => 'str:120!', 'category' => 'enum:aircon|refrigerator|waterpump|maintenance|urgent!', 'price' => 'dec',
            'duration_mins' => 'int', 'description' => 'text', 'active' => 'bool',
        ],
        'fk' => [],
    ],
    'inventory' => [
        'table' => 'inventory', 'prefix' => null, 'label' => 'item',
        'fields' => [
            'sku' => 'str:40', 'name' => 'str:160!', 'category' => 'str:60', 'unit' => 'str:20', 'qty' => 'dec',
            'reorder_level' => 'dec', 'cost' => 'dec', 'price' => 'dec', 'supplier' => 'str:120',
        ],
        'fk' => [],
    ],
    'expenses' => [
        'table' => 'expenses', 'prefix' => null, 'label' => 'expense',
        'fields' => [
            'exp_date' => 'date!', 'category' => 'str:60!', 'description' => 'str:255!', 'vendor' => 'str:120',
            'amount' => 'dec!', 'job_id' => 'id',
        ],
        'fk' => ['job_id' => 'job_orders'],
    ],
    'warranties' => [
        'table' => 'warranties', 'prefix' => 'WR', 'label' => 'warranty',
        'fields' => [
            'customer_id' => 'id!', 'equipment_id' => 'id', 'job_id' => 'id', 'coverage' => 'str:160!',
            'start_date' => 'date!', 'end_date' => 'date!', 'notes' => 'text',
        ],
        'fk' => ['customer_id' => 'customers', 'equipment_id' => 'equipment', 'job_id' => 'job_orders'],
    ],
];

function check_simple(string $r, array $c): void
{
    if ($r === 'equipment' && isset($c['maintenance_months']) && $c['maintenance_months'] !== null
        && ($c['maintenance_months'] < 1 || $c['maintenance_months'] > 60)) {
        fail('Maintenance interval must be between 1 and 60 months.', 422, ['field' => 'maintenance_months']);
    }
    if ($r === 'services' && isset($c['duration_mins']) && ($c['duration_mins'] < 15 || $c['duration_mins'] > 720)) {
        fail('Duration must be between 15 and 720 minutes.', 422, ['field' => 'duration_mins']);
    }
    if ($r === 'expenses' && isset($c['amount']) && $c['amount'] <= 0) {
        fail('Amount must be more than zero.', 422, ['field' => 'amount']);
    }
    if ($r === 'warranties' && isset($c['start_date'], $c['end_date']) && $c['end_date'] < $c['start_date']) {
        fail('The warranty must end on or after its start date.', 422, ['field' => 'end_date']);
    }
}

function handle_simple(string $r, string $method, ?int $id, string $action): array
{
    $spec = SIMPLE[$r];
    $table = $spec['table'];

    if ($r === 'inventory' && $action === 'adjust' && $method === 'POST') {
        $c = clean(body(), ['delta' => 'sdec!', 'reason' => 'str:160']);
        if ($c['delta'] == 0) {
            fail('Enter how many to add or remove.', 422, ['field' => 'delta']);
        }
        return tx(function () use ($id, $c) {
            $item = row('SELECT * FROM inventory WHERE id = ? FOR UPDATE', [$id]);
            if (!$item) {
                fail('That item no longer exists.', 404);
            }
            if ((float) $item['qty'] + $c['delta'] < 0) {
                fail('That would take stock below zero.', 422, ['field' => 'delta']);
            }
            q('UPDATE inventory SET qty = qty + ? WHERE id = ?', [$c['delta'], $id]);
            insert('stock_movements', ['item_id' => $id, 'delta' => $c['delta'], 'reason' => $c['reason'] ?: ($c['delta'] > 0 ? 'Stock added' : 'Stock removed')]);
            return ['id' => $id];
        });
    }

    if ($method === 'POST' && !$id) {
        $c = clean(body(), $spec['fields']);
        check_simple($r, $c);
        foreach ($spec['fk'] as $k => $t) {
            must_exist($t, $c[$k] ?? null, str_replace('_id', '', $k));
        }
        if ($r === 'inventory' && ($c['unit'] ?? '') === '') {
            $c['unit'] = 'pc';
        }
        return tx(function () use ($table, $c, $spec, $r) {
            $newId = insert($table, $c);
            if ($spec['prefix']) {
                assign_code($table, $newId, $spec['prefix']);
            }
            if ($r === 'inventory' && ($c['qty'] ?? 0) > 0) {
                insert('stock_movements', ['item_id' => $newId, 'delta' => $c['qty'], 'reason' => 'Opening stock']);
            }
            return ['id' => $newId];
        });
    }

    if ($method === 'PUT' && $id) {
        $old = row('SELECT * FROM ' . qi($table) . ' WHERE id = ?', [$id]);
        if (!$old) {
            fail("That $spec[label] no longer exists.", 404);
        }
        $c = clean(body(), $spec['fields'], true);
        check_simple($r, $c);
        foreach ($spec['fk'] as $k => $t) {
            must_exist($t, $c[$k] ?? null, str_replace('_id', '', $k));
        }
        if ($r === 'inventory' && array_key_exists('unit', $c) && $c['unit'] === '') {
            $c['unit'] = 'pc';
        }
        return tx(function () use ($table, $id, $c, $old, $r) {
            update($table, $id, $c);
            if ($r === 'inventory' && isset($c['qty']) && round($c['qty'] - (float) $old['qty'], 2) != 0) {
                insert('stock_movements', ['item_id' => $id, 'delta' => round($c['qty'] - (float) $old['qty'], 2), 'reason' => 'Count corrected']);
            }
            return ['id' => $id];
        });
    }

    if ($method === 'DELETE' && $id) {
        if ($r === 'customers') {
            $counts = [
                'appointment' => (int) val('SELECT COUNT(*) FROM appointments WHERE customer_id = ?', [$id]),
                'service request' => (int) val('SELECT COUNT(*) FROM service_requests WHERE customer_id = ?', [$id]),
                'job order' => (int) val('SELECT COUNT(*) FROM job_orders WHERE customer_id = ?', [$id]),
                'invoice' => (int) val('SELECT COUNT(*) FROM invoices WHERE customer_id = ?', [$id]),
                'quotation' => (int) val('SELECT COUNT(*) FROM quotations WHERE customer_id = ?', [$id]),
                'warranty' => (int) val('SELECT COUNT(*) FROM warranties WHERE customer_id = ?', [$id]),
            ];
            $parts = [];
            foreach ($counts as $label => $n) {
                if ($n > 0) {
                    $parts[] = $n . ' ' . ($n === 1 ? $label : ($label === 'warranty' ? 'warranties' : $label . 's'));
                }
            }
            if ($parts) {
                $last = array_pop($parts);
                $list = $parts ? implode(', ', $parts) . ' and ' . $last : $last;
                fail("This customer still has $list. Delete those first, or keep the customer.", 409);
            }
        }
        q('DELETE FROM ' . qi($table) . ' WHERE id = ?', [$id]);
        return ['id' => $id];
    }
    fail('Method not allowed.', 405);
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

const APPT_FIELDS = [
    'kind'           => 'enum:service|personal|block|rest|emergency',
    'title'          => 'str:160',
    'customer_id'    => 'id',
    'equipment_id'   => 'id',
    'service_id'     => 'id',
    'contact_phone'  => 'str:40',
    'equipment_type' => 'enum:aircon|refrigerator|waterpump|other',
    'brand_model'    => 'str:160',
    'service_name'   => 'str:160',
    'category'       => 'enum:aircon|refrigerator|waterpump|maintenance|urgent',
    'address'        => 'str:255',
    'landmark'       => 'str:255',
    'appt_date'      => 'date!',
    'start_time'     => 'time',
    'duration_mins'  => 'int',
    'travel_mins'    => 'int',
    'all_day'        => 'bool',
    'description'    => 'text',
    'status'         => 'enum:Pending|Confirmed|On the Way|In Progress|Completed|Cancelled|Rescheduled',
    'notes'          => 'text',
    'repair_notes'   => 'text',
];

const KIND_TITLES = [
    'personal' => 'Personal appointment',
    'block' => 'Unavailable',
    'rest' => 'Rest day',
    'emergency' => 'Emergency slot',
];

/** Cleans appointment input and fills in the linked customer, equipment and service. */
function prepare_appointment(array $in, ?array $old): array
{
    $a = clean($in, APPT_FIELDS);
    $kind = $old['kind'] ?? ($a['kind'] ?? 'service');
    $a['kind'] = $kind;
    $s = settings();

    $a['equipment_type'] = $a['equipment_type'] ?? '';
    $a['start_time'] = $a['start_time'] ?? '08:00:00';
    $a['duration_mins'] = (int) ($a['duration_mins'] ?? 0) ?: (int) $s['default_duration'];
    $a['travel_mins'] = (int) ($a['travel_mins'] ?? 0);
    $a['all_day'] = (int) ($a['all_day'] ?? 0);
    $a['title'] = $a['title'] ?? '';
    foreach (['contact_phone', 'brand_model', 'service_name', 'address', 'landmark'] as $k) {
        $a[$k] = $a[$k] ?? '';
    }

    if ($kind === 'rest') {
        $a['all_day'] = 1;
    }
    if ($kind !== 'service') {
        $a['customer_id'] = $a['equipment_id'] = $a['service_id'] = null;
        $a['category'] = null;
        $a['equipment_type'] = $a['brand_model'] = $a['service_name'] = $a['contact_phone'] = '';
        $a['travel_mins'] = $kind === 'personal' ? $a['travel_mins'] : 0;
        $a['status'] = in_array($a['status'] ?? '', ['Cancelled', 'Completed'], true) ? $a['status'] : 'Confirmed';
        if ($a['title'] === '') {
            $a['title'] = KIND_TITLES[$kind];
        }
    } else {
        $a['all_day'] = 0;
        $a['status'] = $a['status'] ?? 'Pending';
    }

    if ($a['all_day']) {
        $a['start_time'] = '00:00:00';
        $a['duration_mins'] = 1440;
        $a['travel_mins'] = 0;
    } else {
        if ($a['duration_mins'] < 15 || $a['duration_mins'] > 720) {
            fail('Duration must be between 15 minutes and 12 hours.', 422, ['field' => 'duration_mins']);
        }
        if ($a['travel_mins'] < 0 || $a['travel_mins'] > 240) {
            fail('Travel time must be between 0 and 4 hours.', 422, ['field' => 'travel_mins']);
        }
        if (time_to_min($a['start_time']) + $a['duration_mins'] > 1440) {
            fail('This would end after midnight. Start earlier or shorten the duration.', 422, ['field' => 'duration_mins']);
        }
    }
    return $a;
}

/** For service appointments: creates a new customer/equipment when asked and copies their details. */
function resolve_service_links(array $a, array $in): array
{
    if ($a['kind'] !== 'service') {
        return $a;
    }
    if (!empty($in['new_customer']) && is_array($in['new_customer'])) {
        $nc = clean($in['new_customer'], ['name' => 'str:120!', 'phone' => 'str:40', 'email' => 'str:120', 'address' => 'str:255', 'landmark' => 'str:255']);
        $nc['phone'] = ($nc['phone'] ?? '') !== '' ? $nc['phone'] : $a['contact_phone'];
        $nc['address'] = ($nc['address'] ?? '') !== '' ? $nc['address'] : $a['address'];
        $nc['landmark'] = ($nc['landmark'] ?? '') !== '' ? $nc['landmark'] : $a['landmark'];
        if ($nc['phone'] === '') {
            fail('Add the customer\'s cellphone number so you can reach them.', 422, ['field' => 'contact_phone']);
        }
        $cid = insert('customers', $nc);
        assign_code('customers', $cid, 'CUS');
        $a['customer_id'] = $cid;
        $a['equipment_id'] = null;
    }
    if (empty($a['customer_id'])) {
        fail('Choose a customer or type a new customer\'s name.', 422, ['field' => 'customer']);
    }
    $customer = row('SELECT * FROM customers WHERE id = ?', [$a['customer_id']]);
    if (!$customer) {
        fail('That customer no longer exists. Reload the page and try again.', 404);
    }

    if (!empty($in['new_equipment']) && is_array($in['new_equipment'])) {
        $ne = clean($in['new_equipment'], [
            'type' => 'enum:aircon|refrigerator|waterpump|other!', 'brand' => 'str:80', 'model' => 'str:80', 'serial_no' => 'str:80',
        ]);
        $eid = insert('equipment', $ne + ['customer_id' => $a['customer_id']]);
        assign_code('equipment', $eid, 'EQ');
        $a['equipment_id'] = $eid;
    }
    if (!empty($a['equipment_id'])) {
        $eq = row('SELECT * FROM equipment WHERE id = ?', [$a['equipment_id']]);
        if (!$eq) {
            fail('That equipment no longer exists. Reload the page and try again.', 404);
        }
        if ((int) $eq['customer_id'] !== (int) $a['customer_id']) {
            fail('That equipment belongs to a different customer.', 422, ['field' => 'equipment_id']);
        }
        $a['equipment_type'] = $eq['type'];
        $a['brand_model'] = trim($eq['brand'] . ' ' . $eq['model']);
    }

    if (!empty($a['service_id'])) {
        $sv = row('SELECT * FROM services WHERE id = ?', [$a['service_id']]);
        if (!$sv) {
            fail('That service no longer exists. Reload the page and try again.', 404);
        }
        if ($a['service_name'] === '') {
            $a['service_name'] = $sv['name'];
        }
        if (empty($a['category'])) {
            $a['category'] = $sv['category'];
        }
    }
    if ($a['service_name'] === '') {
        fail('Choose the service requested.', 422, ['field' => 'service_id']);
    }
    if (empty($a['category'])) {
        $a['category'] = match ($a['equipment_type']) {
            'aircon' => 'aircon', 'refrigerator' => 'refrigerator', 'waterpump' => 'waterpump', default => 'maintenance',
        };
    }
    foreach (['contact_phone' => 'phone', 'address' => 'address', 'landmark' => 'landmark'] as $apptKey => $custKey) {
        if ($a[$apptKey] === '') {
            $a[$apptKey] = (string) $customer[$custKey];
        }
    }
    if ($a['contact_phone'] === '') {
        fail('Add the customer\'s cellphone number so you can reach them.', 422, ['field' => 'contact_phone']);
    }
    // Fill in what the customer record is missing, so the details are there next time.
    $fillCustomer = [];
    foreach (['phone' => 'contact_phone', 'address' => 'address', 'landmark' => 'landmark'] as $custKey => $apptKey) {
        if (trim((string) $customer[$custKey]) === '' && $a[$apptKey] !== '') {
            $fillCustomer[$custKey] = $a[$apptKey];
        }
    }
    if ($fillCustomer) {
        update('customers', (int) $customer['id'], $fillCustomer);
    }
    return $a;
}

function overlap_allowed(array $in): bool
{
    return !empty($in['override']) && settings()['overlap_policy'] !== 'never';
}

function conflict_error(array $byDate): never
{
    $policy = settings()['overlap_policy'];
    fail(
        $policy === 'never'
            ? 'This time overlaps another calendar entry, and your settings don\'t allow overlaps. Pick another time.'
            : 'This time overlaps another calendar entry.',
        409,
        ['conflicts' => $byDate, 'can_override' => $policy !== 'never']
    );
}

function appointment_create(array $in): array
{
    $a = prepare_appointment($in, null);
    $rule = (string) ($in['repeat'] ?? 'none');
    if (!in_array($rule, REPEAT_RULES, true)) {
        fail('Unknown repeat option.', 422, ['field' => 'repeat']);
    }
    $count = 1;
    if ($rule === 'daily') {
        $until = (string) ($in['repeat_until'] ?? '');
        if ($until === '' || $until < $a['appt_date']) {
            fail('Choose the last day to block.', 422, ['field' => 'repeat_until']);
        }
        $count = (int) ((new DateTime($a['appt_date']))->diff(new DateTime($until))->days) + 1;
        if ($count > 60) {
            fail('You can block up to 60 days at once.', 422, ['field' => 'repeat_until']);
        }
    } elseif ($rule !== 'none') {
        $count = (int) ($in['repeat_count'] ?? 1);
        if ($count < 2 || $count > 24) {
            fail('Repeat between 2 and 24 times.', 422, ['field' => 'repeat_count']);
        }
    }
    $dates = occurrence_dates($a['appt_date'], $rule, $count);
    $override = overlap_allowed($in);

    $ids = tx(function () use ($a, $in, $dates, $rule, $override) {
        $a = resolve_service_links($a, $in);
        $conflicts = [];
        foreach ($dates as $d) {
            $c = find_conflicts(['appt_date' => $d] + $a);
            if ($c) {
                $conflicts[] = ['date' => $d, 'items' => $c];
            }
        }
        if ($conflicts && !$override) {
            conflict_error($conflicts);
        }

        $series = count($dates) > 1 ? uuid() : null;
        $ids = [];
        foreach ($dates as $i => $d) {
            $row = ['appt_date' => $d] + $a;
            $row['series_id'] = $series;
            $row['repeat_rule'] = $series ? $rule : null;
            $row['overlap_override'] = $conflicts ? 1 : 0;
            if ($i > 0 && !in_array($row['status'], ['Pending', 'Confirmed'], true)) {
                $row['status'] = 'Pending';
            }
            if ($row['status'] === 'Completed') {
                $row['completed_at'] = date('Y-m-d H:i:s');
            }
            $id = insert('appointments', $row);
            $code = assign_code('appointments', $id, 'APT');

            if ($a['kind'] === 'service') {
                $requestId = null;
                if ($i === 0 && !empty($in['request_id'])) {
                    $req = row('SELECT * FROM service_requests WHERE id = ?', [(int) $in['request_id']]);
                    if ($req) {
                        $requestId = (int) $req['id'];
                        update('service_requests', $requestId, [
                            'appointment_id' => $id,
                            'status' => request_status_for($row['status']),
                            'customer_id' => $row['customer_id'],
                            'equipment_id' => $row['equipment_id'] ?? null,
                            'service_id' => $row['service_id'],
                            'service_name' => $row['service_name'],
                            'category' => $row['category'],
                        ]);
                        log_activity('request', $requestId, 'scheduled', "Scheduled as $code on " . nice_date($d));
                    }
                }
                if (!$requestId) {
                    $requestId = insert('service_requests', [
                        'customer_id' => $row['customer_id'],
                        'equipment_id' => $row['equipment_id'] ?? null,
                        'service_id' => $row['service_id'],
                        'service_name' => $row['service_name'],
                        'category' => $row['category'],
                        'description' => $row['description'] ?? '',
                        'priority' => $row['category'] === 'urgent' ? 'Urgent' : 'Normal',
                        'status' => request_status_for($row['status']),
                        'appointment_id' => $id,
                        'requested_at' => date('Y-m-d'),
                    ]);
                    assign_code('service_requests', $requestId, 'SR');
                }
                update('appointments', $id, ['request_id' => $requestId]);
                if ($i === 0 && !empty($in['create_job'])) {
                    create_job_from_appointment($id);
                }
            }
            $when = $row['all_day'] ? nice_date($d) . ' (all day)' : nice_date($d) . ' at ' . nice_time($row['start_time']);
            log_activity('appointment', $id, 'created', "Booked for $when" . ($conflicts ? ' (overlap allowed)' : ''));
            if ($row['status'] === 'Completed' && !empty($row['equipment_id'])) {
                q('UPDATE equipment SET last_service_date = ? WHERE id = ? AND (last_service_date IS NULL OR last_service_date < ?)', [$d, $row['equipment_id'], $d]);
            }
            $ids[] = $id;
        }
        return $ids;
    });
    return ['id' => $ids[0], 'ids' => $ids];
}

function appointment_update(int $id, array $in): array
{
    $old = row('SELECT * FROM appointments WHERE id = ?', [$id]);
    if (!$old) {
        fail('That appointment no longer exists.', 404);
    }
    $a = prepare_appointment($in, $old);
    $override = overlap_allowed($in);

    tx(function () use ($id, $old, $a, $in, $override) {
        $a = resolve_service_links($a, $in);
        $conflicts = find_conflicts($a, [$id]);
        if ($conflicts && !$override) {
            conflict_error([['date' => $a['appt_date'], 'items' => $conflicts]]);
        }
        $newStatus = $a['status'];
        unset($a['status'], $a['kind']);
        $a['overlap_override'] = $conflicts ? 1 : 0;

        $oldStart = substr((string) $old['start_time'], 0, 5);
        $moved = $old['appt_date'] !== $a['appt_date'] || $oldStart !== substr($a['start_time'], 0, 5);
        if ($moved) {
            $a['rescheduled_from'] = $old['appt_date'] . ' ' . $oldStart;
        }
        update('appointments', $id, $a);
        if ($moved) {
            $from = nice_date($old['appt_date']) . ($old['all_day'] ? '' : ' ' . nice_time($oldStart));
            $to = nice_date($a['appt_date']) . ($a['all_day'] ? '' : ' ' . nice_time($a['start_time']));
            log_activity('appointment', $id, 'rescheduled', "Moved from $from to $to");
        } else {
            log_activity('appointment', $id, 'edited', 'Details updated');
        }

        if ($old['kind'] === 'service') {
            if ($old['request_id']) {
                update('service_requests', (int) $old['request_id'], [
                    'customer_id' => $a['customer_id'], 'equipment_id' => $a['equipment_id'], 'service_id' => $a['service_id'],
                    'service_name' => $a['service_name'], 'category' => $a['category'], 'description' => $a['description'],
                    'priority' => $a['category'] === 'urgent' ? 'Urgent' : 'Normal',
                ]);
            }
            if ($old['job_id']) {
                q("UPDATE job_orders SET customer_id = ?, equipment_id = ?, service_id = ?, service_name = ? WHERE id = ? AND status <> 'Completed'",
                    [$a['customer_id'], $a['equipment_id'], $a['service_id'], $a['service_name'], $old['job_id']]);
            }
        }
        if ($newStatus !== $old['status']) {
            apply_appointment_status($id, $newStatus, null);
        }
    });
    return ['id' => $id];
}

function appointment_move(int $id, array $in): array
{
    $old = row('SELECT * FROM appointments WHERE id = ?', [$id]);
    if (!$old) {
        fail('That appointment no longer exists.', 404);
    }
    $c = clean($in, ['appt_date' => 'date!', 'start_time' => 'time', 'status' => 'enum:Pending|Confirmed|On the Way|In Progress|Completed|Cancelled|Rescheduled', 'undo' => 'bool']);
    $start = $old['all_day'] ? '00:00:00' : ($c['start_time'] ?? $old['start_time']);
    $candidate = ['appt_date' => $c['appt_date'], 'start_time' => $start] + $old;
    if (!$old['all_day'] && time_to_min($start) + (int) $old['duration_mins'] > 1440) {
        fail('That would end after midnight. Pick an earlier time.', 422);
    }
    $override = overlap_allowed($in);

    tx(function () use ($id, $old, $c, $start, $candidate, $override, $in) {
        $conflicts = find_conflicts($candidate, [$id]);
        if ($conflicts && !$override) {
            conflict_error([['date' => $c['appt_date'], 'items' => $conflicts]]);
        }
        $oldStart = substr((string) $old['start_time'], 0, 5);
        $changes = [
            'appt_date' => $c['appt_date'],
            'start_time' => $start,
            'overlap_override' => $conflicts ? 1 : 0,
        ];
        if (!empty($c['undo'])) {
            $changes['rescheduled_from'] = isset($in['rescheduled_from']) && is_string($in['rescheduled_from']) ? mb_substr($in['rescheduled_from'], 0, 20) : null;
        } else {
            $changes['rescheduled_from'] = $old['appt_date'] . ' ' . $oldStart;
        }
        update('appointments', $id, $changes);

        $status = $c['status'] ?? null;
        if (!$status && $old['kind'] === 'service' && in_array($old['status'], ['Pending', 'Confirmed'], true)) {
            $status = 'Rescheduled';
        }
        if ($status && $status !== $old['status']) {
            apply_appointment_status($id, $status);
        }
        $to = nice_date($c['appt_date']) . ($old['all_day'] ? '' : ' ' . nice_time($start));
        $from = nice_date($old['appt_date']) . ($old['all_day'] ? '' : ' ' . nice_time($oldStart));
        log_activity('appointment', $id, empty($c['undo']) ? 'rescheduled' : 'undo', (empty($c['undo']) ? 'Moved' : 'Move undone') . " from $from to $to");
    });
    return ['id' => $id];
}

function appointment_status(int $id, array $in): array
{
    $old = row('SELECT * FROM appointments WHERE id = ?', [$id]);
    if (!$old) {
        fail('That appointment no longer exists.', 404);
    }
    $c = clean($in, ['status' => 'enum:Pending|Confirmed|On the Way|In Progress|Completed|Cancelled|Rescheduled!', 'repair_notes' => 'text']);
    tx(function () use ($id, $c, $old) {
        if ($c['status'] !== 'Cancelled' && $old['status'] === 'Cancelled') {
            $conflicts = find_conflicts(['status' => $c['status']] + $old, [$id]);
            if ($conflicts && !overlap_allowed(body())) {
                conflict_error([['date' => $old['appt_date'], 'items' => $conflicts]]);
            }
        }
        apply_appointment_status($id, $c['status'], array_key_exists('repair_notes', $c) ? (string) $c['repair_notes'] : null);
        if (array_key_exists('repair_notes', $c) && $c['status'] === $old['status']) {
            log_activity('appointment', $id, 'notes', 'Repair notes updated');
        }
    });
    return ['id' => $id];
}

function appointment_delete(int $id, string $scope, bool $deleteRequest): array
{
    $a = row('SELECT * FROM appointments WHERE id = ?', [$id]);
    if (!$a) {
        fail('That appointment no longer exists.', 404);
    }
    $targets = [$a];
    if ($scope === 'following' && $a['series_id']) {
        $targets = rows('SELECT * FROM appointments WHERE series_id = ? AND appt_date >= ?', [$a['series_id'], $a['appt_date']]);
    }
    tx(function () use ($targets, $deleteRequest) {
        foreach ($targets as $t) {
            if ($t['job_id']) {
                q('UPDATE job_orders SET appointment_id = NULL WHERE id = ?', [$t['job_id']]);
            }
            if ($t['request_id']) {
                $hasJob = (bool) val('SELECT 1 FROM job_orders WHERE request_id = ?', [$t['request_id']]);
                if ($deleteRequest && !$hasJob) {
                    q('DELETE FROM service_requests WHERE id = ?', [$t['request_id']]);
                } else {
                    q("UPDATE service_requests SET appointment_id = NULL, status = CASE WHEN status IN ('Completed','Cancelled') THEN status ELSE 'Pending' END WHERE id = ?", [$t['request_id']]);
                }
            }
            q('DELETE FROM appointments WHERE id = ?', [$t['id']]);
            q("DELETE FROM activity_log WHERE entity = 'appointment' AND entity_id = ?", [$t['id']]);
        }
    });
    return ['id' => $id, 'count' => count($targets)];
}

function handle_appointments(string $method, ?int $id, string $action): array
{
    $in = $method === 'GET' ? [] : body();
    if ($method === 'POST' && !$id) {
        return appointment_create($in);
    }
    if (!$id) {
        fail('Missing appointment id.');
    }
    if ($method === 'PUT') {
        return appointment_update($id, $in);
    }
    if ($method === 'DELETE') {
        $scope = ($_GET['scope'] ?? 'one') === 'following' ? 'following' : 'one';
        return appointment_delete($id, $scope, ($_GET['delete_request'] ?? '0') === '1');
    }
    if ($method === 'POST') {
        return match ($action) {
            'move' => appointment_move($id, $in),
            'status' => appointment_status($id, $in),
            'job' => ['id' => tx(fn () => create_job_from_appointment($id))],
            default => fail('Unknown action.', 404),
        };
    }
    fail('Method not allowed.', 405);
}

// ---------------------------------------------------------------------------
// Service requests
// ---------------------------------------------------------------------------

function handle_requests(string $method, ?int $id, string $action): array
{
    $fields = [
        'customer_id' => 'id', 'equipment_id' => 'id', 'service_id' => 'id', 'service_name' => 'str:160',
        'category' => 'enum:aircon|refrigerator|waterpump|maintenance|urgent', 'description' => 'text',
        'priority' => 'enum:Normal|Urgent', 'status' => 'enum:Pending|Scheduled|In Progress|Completed|Cancelled', 'requested_at' => 'date',
    ];
    $in = $method === 'GET' ? [] : body();

    $fill = function (array $c) use ($in): array {
        if (!empty($in['new_customer']) && is_array($in['new_customer'])) {
            $nc = clean($in['new_customer'], ['name' => 'str:120!', 'phone' => 'str:40', 'email' => 'str:120', 'address' => 'str:255', 'landmark' => 'str:255']);
            $cid = insert('customers', $nc);
            assign_code('customers', $cid, 'CUS');
            $c['customer_id'] = $cid;
            $c['equipment_id'] = null;
        }
        if (empty($c['customer_id'])) {
            fail('Choose a customer.', 422, ['field' => 'customer_id']);
        }
        must_exist('customers', $c['customer_id'], 'customer');
        if (!empty($c['equipment_id'])) {
            $owner = val('SELECT customer_id FROM equipment WHERE id = ?', [$c['equipment_id']]);
            if ((int) $owner !== (int) $c['customer_id']) {
                fail('That equipment belongs to a different customer.', 422, ['field' => 'equipment_id']);
            }
        }
        if (!empty($c['service_id'])) {
            $sv = row('SELECT * FROM services WHERE id = ?', [$c['service_id']]);
            if (!$sv) {
                fail('That service no longer exists.', 404);
            }
            if (($c['service_name'] ?? '') === '') {
                $c['service_name'] = $sv['name'];
            }
            if (empty($c['category'])) {
                $c['category'] = $sv['category'];
            }
        }
        if (($c['service_name'] ?? '') === '') {
            fail('Choose the service requested.', 422, ['field' => 'service_id']);
        }
        return $c;
    };

    if ($method === 'POST' && !$id) {
        $c = clean($in, $fields);
        $newId = tx(function () use ($c, $fill) {
            $c = $fill($c);
            $c['requested_at'] = $c['requested_at'] ?? date('Y-m-d');
            $c['status'] = 'Pending';
            $c['priority'] = $c['priority'] ?? (($c['category'] ?? '') === 'urgent' ? 'Urgent' : 'Normal');
            $rid = insert('service_requests', $c);
            assign_code('service_requests', $rid, 'SR');
            log_activity('request', $rid, 'created', 'Request received');
            return $rid;
        });
        return ['id' => $newId];
    }
    if (!$id) {
        fail('Missing request id.');
    }
    $old = row('SELECT * FROM service_requests WHERE id = ?', [$id]);
    if (!$old) {
        fail('That service request no longer exists.', 404);
    }
    if ($method === 'PUT') {
        $c = clean($in, $fields, true);
        tx(function () use ($id, $c, $fill, $old, $fields) {
            $merged = $fill($c + array_intersect_key($old, $fields));
            update('service_requests', $id, $merged);
            if (($c['status'] ?? null) === 'Cancelled' && $old['status'] !== 'Cancelled' && $old['appointment_id']) {
                apply_appointment_status((int) $old['appointment_id'], 'Cancelled');
            }
        });
        return ['id' => $id];
    }
    if ($method === 'DELETE') {
        tx(function () use ($id) {
            q('UPDATE appointments SET request_id = NULL WHERE request_id = ?', [$id]);
            q('UPDATE job_orders SET request_id = NULL WHERE request_id = ?', [$id]);
            q('DELETE FROM service_requests WHERE id = ?', [$id]);
        });
        return ['id' => $id];
    }
    if ($method === 'POST' && $action === 'job') {
        $jobId = tx(function () use ($old, $id) {
            if ($old['appointment_id']) {
                return create_job_from_appointment((int) $old['appointment_id']);
            }
            $existing = val('SELECT id FROM job_orders WHERE request_id = ?', [$id]);
            if ($existing) {
                return (int) $existing;
            }
            $labor = $old['service_id'] ? (float) val('SELECT price FROM services WHERE id = ?', [$old['service_id']]) : 0.0;
            $jid = insert('job_orders', [
                'request_id' => $id, 'customer_id' => $old['customer_id'], 'equipment_id' => $old['equipment_id'],
                'service_id' => $old['service_id'], 'service_name' => $old['service_name'], 'diagnosis' => $old['description'],
                'labor' => $labor, 'status' => 'Pending',
            ]);
            $code = assign_code('job_orders', $jid, 'JO');
            log_activity('request', $id, 'job', "Job order $code created");
            return $jid;
        });
        return ['id' => $jobId];
    }
    fail('Method not allowed.', 405);
}

// ---------------------------------------------------------------------------
// Job orders
// ---------------------------------------------------------------------------

function handle_jobs(string $method, ?int $id, string $action): array
{
    $fields = [
        'customer_id' => 'id', 'equipment_id' => 'id', 'service_id' => 'id', 'service_name' => 'str:160',
        'status' => 'enum:Pending|In Progress|Completed|Cancelled', 'diagnosis' => 'text', 'work_done' => 'text', 'labor' => 'dec',
    ];
    $in = $method === 'GET' ? [] : body();

    if ($method === 'POST' && !$id) {
        $c = clean($in, $fields);
        $newId = tx(function () use ($c, $in) {
            if (empty($c['customer_id'])) {
                fail('Choose a customer.', 422, ['field' => 'customer_id']);
            }
            must_exist('customers', $c['customer_id'], 'customer');
            if (!empty($c['service_id']) && ($c['service_name'] ?? '') === '') {
                $c['service_name'] = (string) val('SELECT name FROM services WHERE id = ?', [$c['service_id']]);
            }
            if (($c['service_name'] ?? '') === '') {
                fail('Choose or describe the service.', 422, ['field' => 'service_id']);
            }
            $status = $c['status'] ?? 'Pending';
            unset($c['status']);
            $jid = insert('job_orders', $c + ['status' => 'Pending']);
            $code = assign_code('job_orders', $jid, 'JO');
            set_job_parts($jid, is_array($in['parts'] ?? null) ? $in['parts'] : []);
            if ($status !== 'Pending') {
                apply_job_status($jid, $status);
            }
            log_activity('job', $jid, 'created', "Job order $code opened");
            return $jid;
        });
        return ['id' => $newId];
    }
    if (!$id) {
        fail('Missing job order id.');
    }
    $old = row('SELECT * FROM job_orders WHERE id = ?', [$id]);
    if (!$old) {
        fail('That job order no longer exists.', 404);
    }
    if ($method === 'PUT') {
        $c = clean($in, $fields, true);
        tx(function () use ($id, $c, $in, $old) {
            $status = $c['status'] ?? $old['status'];
            unset($c['status']);
            if (array_key_exists('customer_id', $c) && empty($c['customer_id'])) {
                fail('Choose a customer.', 422, ['field' => 'customer_id']);
            }
            update('job_orders', $id, $c);
            if (array_key_exists('parts', $in) && is_array($in['parts'])) {
                set_job_parts($id, $in['parts']);
            }
            if ($status !== $old['status']) {
                apply_job_status($id, $status);
            }
            if ($old['appointment_id'] && array_key_exists('work_done', $c)) {
                q('UPDATE appointments SET repair_notes = ? WHERE id = ?', [$c['work_done'], $old['appointment_id']]);
            }
        });
        return ['id' => $id];
    }
    if ($method === 'DELETE') {
        tx(function () use ($id, $old) {
            set_job_parts($id, []);
            q('UPDATE appointments SET job_id = NULL WHERE job_id = ?', [$id]);
            q('DELETE FROM job_orders WHERE id = ?', [$id]);
            q("DELETE FROM activity_log WHERE entity = 'job' AND entity_id = ?", [$id]);
            if ($old['appointment_id']) {
                log_activity('appointment', (int) $old['appointment_id'], 'job', "Job order {$old['code']} deleted");
            }
        });
        return ['id' => $id];
    }
    if ($method === 'POST' && $action === 'invoice') {
        return ['id' => tx(fn () => create_invoice_from_job($id))];
    }
    if ($method === 'POST' && $action === 'status') {
        $c = clean($in, ['status' => 'enum:Pending|In Progress|Completed|Cancelled!']);
        tx(fn () => apply_job_status($id, $c['status']));
        return ['id' => $id];
    }
    fail('Method not allowed.', 405);
}

// ---------------------------------------------------------------------------
// Quotations, invoices and payments
// ---------------------------------------------------------------------------

function handle_quotations(string $method, ?int $id, string $action): array
{
    $fields = [
        'customer_id' => 'id!', 'job_id' => 'id', 'quote_date' => 'date!', 'valid_until' => 'date', 'discount' => 'dec',
        'status' => 'enum:Draft|Sent|Accepted|Declined', 'notes' => 'text',
    ];
    $in = $method === 'GET' ? [] : body();
    if ($method === 'POST' && !$id) {
        $c = clean($in, $fields);
        must_exist('customers', $c['customer_id'], 'customer');
        must_exist('job_orders', $c['job_id'] ?? null, 'job order');
        $newId = tx(function () use ($c, $in) {
            $qid = insert('quotations', $c + ['status' => 'Draft']);
            assign_code('quotations', $qid, 'QT');
            set_doc_items('quotation_items', 'quotation_id', $qid, is_array($in['items'] ?? null) ? $in['items'] : []);
            return $qid;
        });
        return ['id' => $newId];
    }
    if (!$id) {
        fail('Missing quotation id.');
    }
    $old = row('SELECT * FROM quotations WHERE id = ?', [$id]);
    if (!$old) {
        fail('That quotation no longer exists.', 404);
    }
    if ($method === 'PUT') {
        $c = clean($in, $fields, true);
        must_exist('customers', $c['customer_id'] ?? null, 'customer');
        tx(function () use ($id, $c, $in) {
            update('quotations', $id, $c);
            if (isset($in['items']) && is_array($in['items'])) {
                set_doc_items('quotation_items', 'quotation_id', $id, $in['items']);
            }
        });
        return ['id' => $id];
    }
    if ($method === 'DELETE') {
        q('UPDATE invoices SET quotation_id = NULL WHERE quotation_id = ?', [$id]);
        q('DELETE FROM quotations WHERE id = ?', [$id]);
        return ['id' => $id];
    }
    if ($method === 'POST' && $action === 'convert') {
        $existing = row('SELECT code FROM invoices WHERE quotation_id = ? AND is_void = 0', [$id]);
        if ($existing) {
            fail("{$old['code']} was already turned into {$existing['code']}.", 409);
        }
        $invId = tx(function () use ($id, $old) {
            $terms = (int) settings()['invoice_terms_days'];
            $invId = insert('invoices', [
                'customer_id' => $old['customer_id'], 'job_id' => $old['job_id'], 'quotation_id' => $id,
                'invoice_date' => date('Y-m-d'), 'due_date' => date('Y-m-d', strtotime("+$terms day")),
                'discount' => $old['discount'], 'notes' => settings()['invoice_note'],
            ]);
            assign_code('invoices', $invId, 'INV');
            $items = rows('SELECT description, qty, unit_price FROM quotation_items WHERE quotation_id = ? ORDER BY sort, id', [$id]);
            set_doc_items('invoice_items', 'invoice_id', $invId, $items);
            update('quotations', $id, ['status' => 'Accepted']);
            return $invId;
        });
        return ['id' => $invId];
    }
    fail('Method not allowed.', 405);
}

function handle_invoices(string $method, ?int $id, string $action): array
{
    $fields = [
        'customer_id' => 'id!', 'job_id' => 'id', 'invoice_date' => 'date!', 'due_date' => 'date', 'discount' => 'dec', 'notes' => 'text',
    ];
    $in = $method === 'GET' ? [] : body();
    if ($method === 'POST' && !$id) {
        $c = clean($in, $fields);
        must_exist('customers', $c['customer_id'], 'customer');
        must_exist('job_orders', $c['job_id'] ?? null, 'job order');
        $newId = tx(function () use ($c, $in) {
            $iid = insert('invoices', $c);
            assign_code('invoices', $iid, 'INV');
            set_doc_items('invoice_items', 'invoice_id', $iid, is_array($in['items'] ?? null) ? $in['items'] : []);
            return $iid;
        });
        return ['id' => $newId];
    }
    if (!$id) {
        fail('Missing invoice id.');
    }
    $old = row('SELECT * FROM invoices WHERE id = ?', [$id]);
    if (!$old) {
        fail('That invoice no longer exists.', 404);
    }
    if ($method === 'PUT') {
        $c = clean($in, $fields, true);
        must_exist('customers', $c['customer_id'] ?? null, 'customer');
        tx(function () use ($id, $c, $in) {
            update('invoices', $id, $c);
            if (isset($in['items']) && is_array($in['items'])) {
                set_doc_items('invoice_items', 'invoice_id', $id, $in['items']);
            }
            $t = invoice_totals($id);
            if ($t['paid'] > $t['total'] + 0.004) {
                fail('The new total is less than what the customer already paid. Adjust the payments first.', 422, ['field' => 'items']);
            }
        });
        return ['id' => $id];
    }
    if ($method === 'DELETE') {
        if (val('SELECT 1 FROM payments WHERE invoice_id = ?', [$id])) {
            fail('This invoice has payments. Delete its payments first, or void it instead.', 409);
        }
        q('DELETE FROM invoices WHERE id = ?', [$id]);
        return ['id' => $id];
    }
    if ($method === 'POST' && $action === 'void') {
        $void = !empty($in['void']) ? 1 : 0;
        if ($void && val('SELECT 1 FROM payments WHERE invoice_id = ?', [$id])) {
            fail('This invoice has payments. Delete its payments before voiding it.', 409);
        }
        update('invoices', $id, ['is_void' => $void]);
        return ['id' => $id];
    }
    fail('Method not allowed.', 405);
}

function handle_payments(string $method, ?int $id): array
{
    $fields = [
        'invoice_id' => 'id!', 'pay_date' => 'date!', 'amount' => 'dec!',
        'method' => 'enum:Cash|GCash|Maya|Bank transfer|Card|Check!', 'reference' => 'str:80', 'notes' => 'text',
    ];
    $in = $method === 'GET' ? [] : body();
    $check = function (array $c, ?int $exclude) {
        $inv = row('SELECT * FROM invoices WHERE id = ?', [$c['invoice_id']]);
        if (!$inv) {
            fail('That invoice no longer exists.', 404);
        }
        if ((int) $inv['is_void'] === 1) {
            fail('That invoice is void, so it can\'t take payments.', 422, ['field' => 'invoice_id']);
        }
        if ($c['amount'] <= 0) {
            fail('Amount must be more than zero.', 422, ['field' => 'amount']);
        }
        $t = invoice_totals((int) $inv['id']);
        $already = $exclude ? (float) val('SELECT amount FROM payments WHERE id = ?', [$exclude]) : 0.0;
        $balance = round($t['balance'] + $already, 2);
        if ($c['amount'] > $balance + 0.004) {
            $cur = settings()['currency'];
            fail('That is more than the balance of ' . $cur . number_format($balance, 2) . '.', 422, ['field' => 'amount']);
        }
    };
    if ($method === 'POST' && !$id) {
        $c = clean($in, $fields);
        $newId = tx(function () use ($c, $check) {
            $check($c, null);
            $pid = insert('payments', $c);
            assign_code('payments', $pid, 'PAY');
            return $pid;
        });
        return ['id' => $newId];
    }
    if (!$id) {
        fail('Missing payment id.');
    }
    if (!val('SELECT 1 FROM payments WHERE id = ?', [$id])) {
        fail('That payment no longer exists.', 404);
    }
    if ($method === 'PUT') {
        $c = clean($in, $fields);
        tx(function () use ($id, $c, $check) {
            $check($c, $id);
            update('payments', $id, $c);
        });
        return ['id' => $id];
    }
    if ($method === 'DELETE') {
        q('DELETE FROM payments WHERE id = ?', [$id]);
        return ['id' => $id];
    }
    fail('Method not allowed.', 405);
}

// ---------------------------------------------------------------------------
// Settings, reminders and backup
// ---------------------------------------------------------------------------

function handle_notifications(): array
{
    $in = body();
    $keys = $in['keys'] ?? [];
    if (!is_array($keys) || count($keys) > 1000) {
        fail('Invalid reminder list.');
    }
    $read = !empty($in['read']) || !empty($in['dismissed']) ? 1 : 0;
    $dismissed = !empty($in['dismissed']) ? 1 : 0;
    foreach ($keys as $k) {
        if (is_string($k) && $k !== '' && strlen($k) <= 120) {
            upsert('notification_state', 'nkey', ['nkey' => $k, 'is_read' => $read, 'dismissed' => $dismissed], [
                'is_read' => 'GREATEST(%2$s, %1$s)',
                'dismissed' => 'GREATEST(%2$s, %1$s)',
            ]);
        }
    }
    if (!empty($in['reset'])) {
        q('DELETE FROM notification_state');
    }
    return ['ok' => true];
}

const BACKUP_TABLES = [
    'owner', 'settings', 'customers', 'equipment', 'services', 'inventory', 'appointments', 'service_requests', 'job_orders',
    'job_parts', 'stock_movements', 'quotations', 'quotation_items', 'invoices', 'invoice_items', 'payments', 'expenses',
    'warranties', 'notification_state', 'activity_log', 'client_accounts', 'messages',
];

function handle_backup(): never
{
    $pdo = db();
    $sqlValue = function ($v) use ($pdo): string {
        return $v === null ? 'NULL' : $pdo->quote((string) $v);
    };
    $out = "-- CoolFix database backup\n-- Created " . date('Y-m-d H:i:s') . "\n";
    if (is_pg()) {
        $out .= "-- PostgreSQL. To restore, run this whole file in an empty database (for example the Neon SQL Editor).\n\n";
        foreach (array_reverse(BACKUP_TABLES) as $t) {
            $out .= 'DROP TABLE IF EXISTS ' . qi($t) . " CASCADE;\n";
        }
        $out .= "\n";
        foreach (schema_statements() as $stmt) {
            $out .= $stmt . ";\n";
        }
        $out .= "\n";
    } else {
        $out .= "-- Import this file in phpMyAdmin (Import tab) into an empty database named `" . cfg()['db_name'] . "`.\n\n";
        $out .= "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n\n";
    }
    foreach (BACKUP_TABLES as $t) {
        if (!is_pg()) {
            $create = $pdo->query('SHOW CREATE TABLE ' . qi($t))->fetch(PDO::FETCH_NUM)[1];
            $out .= 'DROP TABLE IF EXISTS ' . qi($t) . ";\n$create;\n\n";
        }
        $rs = $pdo->query('SELECT * FROM ' . qi($t) . ' ORDER BY 1');
        $batch = [];
        $cols = null;
        while ($r = $rs->fetch(PDO::FETCH_ASSOC)) {
            $cols ??= '(' . implode(',', array_map('qi', array_keys($r))) . ')';
            $batch[] = '(' . implode(',', array_map($sqlValue, array_values($r))) . ')';
            if (count($batch) === 100) {
                $out .= 'INSERT INTO ' . qi($t) . " $cols VALUES\n" . implode(",\n", $batch) . ";\n";
                $batch = [];
            }
        }
        if ($batch) {
            $out .= 'INSERT INTO ' . qi($t) . " $cols VALUES\n" . implode(",\n", $batch) . ";\n";
        }
        if (is_pg() && $t !== 'settings' && $t !== 'notification_state') {
            $out .= "SELECT setval(pg_get_serial_sequence('" . $t . "', 'id'), COALESCE((SELECT MAX(id) FROM " . qi($t) . "), 0) + 1, false);\n";
        }
        $out .= "\n";
    }
    if (!is_pg()) {
        $out .= "SET FOREIGN_KEY_CHECKS = 1;\n";
    }
    header('Content-Type: application/sql; charset=utf-8');
    header('Content-Disposition: attachment; filename="coolfix-backup-' . date('Y-m-d') . '.sql"');
    header('Cache-Control: no-store');
    echo $out;
    exit;
}

// ---------------------------------------------------------------------------
// Messages with customers (technician side)
// ---------------------------------------------------------------------------

function handle_messages(string $method, string $action): array
{
    $in = body();
    $cid = filter_var($in['customer_id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if (!$cid || !val('SELECT 1 FROM customers WHERE id = ?', [$cid])) {
        fail('That customer no longer exists.', 404);
    }
    if ($method === 'POST' && $action === 'read') {
        q('UPDATE messages SET owner_read_at = ? WHERE customer_id = ? AND sender = ? AND owner_read_at IS NULL', [date('Y-m-d H:i:s'), $cid, 'client']);
        return ['ok' => true];
    }
    if ($method === 'POST') {
        $body = trim((string) ($in['body'] ?? ''));
        if ($body === '') {
            fail('Write a message first.', 422, ['field' => 'body']);
        }
        if (mb_strlen($body) > 2000) {
            fail('Keep messages under 2,000 characters.', 422, ['field' => 'body']);
        }
        $id = tx(function () use ($cid, $body) {
            q('UPDATE messages SET owner_read_at = ? WHERE customer_id = ? AND sender = ? AND owner_read_at IS NULL', [date('Y-m-d H:i:s'), $cid, 'client']);
            return insert('messages', ['customer_id' => $cid, 'sender' => 'owner', 'kind' => 'text', 'body' => $body, 'owner_read_at' => date('Y-m-d H:i:s')]);
        });
        return ['id' => $id];
    }
    fail('Method not allowed.', 405);
}

// ---------------------------------------------------------------------------
// Customer portal access (technician side)
// ---------------------------------------------------------------------------

function random_code(int $len = 8): string
{
    $chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    $out = '';
    for ($i = 0; $i < $len; $i++) {
        $out .= $chars[random_int(0, strlen($chars) - 1)];
    }
    return $out;
}

function handle_customer_portal(int $id, string $action): array
{
    $c = row('SELECT * FROM customers WHERE id = ?', [$id]);
    if (!$c) {
        fail('That customer no longer exists.', 404);
    }
    if ($action === 'portal_code') {
        if (val('SELECT 1 FROM client_accounts WHERE customer_id = ?', [$id])) {
            fail('This customer already has a portal account.', 409);
        }
        $code = random_code(8);
        update('customers', $id, ['portal_code' => $code]);
        log_activity('customer', $id, 'portal_code', 'Portal code created');
        return ['id' => $id, 'code' => $code];
    }
    if ($action === 'portal_reset') {
        if (!val('SELECT 1 FROM client_accounts WHERE customer_id = ?', [$id])) {
            fail('This customer has no portal account yet.', 404);
        }
        $temp = strtolower(random_code(4)) . '-' . strtolower(random_code(4));
        q('UPDATE client_accounts SET password_hash = ? WHERE customer_id = ?', [password_hash($temp, PASSWORD_DEFAULT), $id]);
        log_activity('customer', $id, 'portal_reset', 'Portal password reset');
        return ['id' => $id, 'temp_password' => $temp];
    }
    if ($action === 'portal_remove') {
        q('DELETE FROM client_accounts WHERE customer_id = ?', [$id]);
        update('customers', $id, ['portal_code' => null]);
        log_activity('customer', $id, 'portal_remove', 'Portal access removed');
        return ['id' => $id];
    }
    fail('Unknown action.', 404);
}
