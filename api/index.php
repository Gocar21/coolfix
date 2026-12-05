<?php
declare(strict_types=1);

require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/data.php';
require __DIR__ . '/lib/handlers.php';
require __DIR__ . '/lib/portal.php';
require __DIR__ . '/lib/push.php';

ini_set('display_errors', '0');

$r = (string) ($_GET['r'] ?? '');
$isPortal = str_starts_with($r, 'portal.');

try {
    start_session();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    // Customer portal: its own sign-in, and it only ever sees the signed-in customer's records.
    if ($isPortal) {
        send_json(handle_portal(substr($r, 7), $method));
    }

    if ($r === 'status') {
        send_json(handle_status());
    }
    if ($r === 'backup') {
        require_login();
        handle_backup();
    }

    check_csrf();
    switch ($r) {
        case 'setup':
            if ($method !== 'POST') {
                fail('Method not allowed.', 405);
            }
            send_json(handle_setup());
        case 'login':
            send_json(handle_login());
        case 'logout':
            send_json(handle_logout());
    }

    require_login();
    $id = isset($_GET['id']) ? param_id() : null;
    $action = (string) ($_GET['action'] ?? '');

    if ($r === 'pulse') {
        send_json(['ok' => true, 'sig' => change_sig()]);
    }
    if ($r === 'bootstrap') {
        send_json(['ok' => true, 'data' => bootstrap()]);
    }
    if ($r === 'push') {
        send_json(handle_push($method, $action));
    }

    $result = match (true) {
        $r === 'account' => handle_account($method),
        $r === 'settings' => (function () {
            tx(fn () => save_settings((array) (body()['settings'] ?? [])));
            return ['ok' => true];
        })(),
        $r === 'notifications' => handle_notifications(),
        $r === 'messages' => handle_messages($method, $action),
        $r === 'customers' && $id && str_starts_with($action, 'portal_') => handle_customer_portal($id, $action),
        $r === 'appointments' => handle_appointments($method, $id, $action),
        $r === 'requests' => handle_requests($method, $id, $action),
        $r === 'jobs' => handle_jobs($method, $id, $action),
        $r === 'quotations' => handle_quotations($method, $id, $action),
        $r === 'invoices' => handle_invoices($method, $id, $action),
        $r === 'payments' => handle_payments($method, $id),
        array_key_exists($r, SIMPLE) => handle_simple($r, $method, $id, $action),
        default => fail('Unknown request.', 404),
    };

    send_json(['ok' => true] + $result + ['data' => bootstrap()]);
} catch (ApiError $e) {
    send_json(['ok' => false, 'error' => $e->getMessage()] + $e->extra, $e->status);
} catch (PDOException $e) {
    error_log('CoolFix DB error: ' . $e->getMessage());
    if (db_error_is($e, 'unreachable')) {
        send_json(['ok' => false, 'error' => db_unreachable_message()], 503);
    }
    if (db_error_is($e, 'still_used')) {
        send_json(['ok' => false, 'error' => 'Other records still use this one (appointments, jobs, invoices or payments), so it can\'t be deleted.'], 409);
    }
    if (db_error_is($e, 'missing_link')) {
        send_json(['ok' => false, 'error' => 'A linked record no longer exists. Reload the page and try again.'], 409);
    }
    $detail = $isPortal ? 'Please try again in a moment.' : 'The database refused that change: ' . ($e->errorInfo[2] ?? $e->getMessage());
    send_json(['ok' => false, 'error' => $detail], 500);
} catch (Throwable $e) {
    error_log('CoolFix error: ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    send_json(['ok' => false, 'error' => $isPortal ? 'Something went wrong. Please try again in a moment.' : 'Something went wrong on the server: ' . $e->getMessage()], 500);
}
