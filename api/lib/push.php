<?php
declare(strict_types=1);

// ---------------------------------------------------------------------------
// Phone and computer alerts (Web Push). When a customer books, moves or cancels a visit, writes,
// or says they paid in the portal, every device the owner turned alerts on for gets a notification,
// even when CoolFix isn't open. Standard VAPID signing (RFC 8292) and aes128gcm encryption
// (RFC 8291), so it works with Chrome, Edge, Firefox, Android and iPhone home-screen apps.
// ---------------------------------------------------------------------------

function b64u_encode(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

function b64u_decode(string $text): string
{
    $text = strtr(trim($text), '-_', '+/');
    return (string) base64_decode($text . str_repeat('=', (4 - strlen($text) % 4) % 4), true);
}

/** A new P-256 key. XAMPP on Windows needs its OpenSSL settings file pointed out. */
function ec_new_key(): OpenSSLAsymmetricKey
{
    $opts = ['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC];
    if (PHP_OS_FAMILY === 'Windows') {
        foreach ([(string) getenv('OPENSSL_CONF'), dirname(PHP_BINARY) . '/extras/ssl/openssl.cnf', 'C:/xampp/php/extras/ssl/openssl.cnf', dirname(PHP_BINARY) . '/../conf/openssl.cnf'] as $cnf) {
            if ($cnf !== '' && is_file($cnf)) {
                $opts['config'] = $cnf;
                break;
            }
        }
    }
    $key = openssl_pkey_new($opts);
    if (!$key) {
        throw new RuntimeException('Could not make an encryption key: ' . openssl_error_string());
    }
    return $key;
}

/** The 65-byte uncompressed public point of a P-256 key. */
function ec_public_raw(OpenSSLAsymmetricKey $key): string
{
    $ec = openssl_pkey_get_details($key)['ec'];
    return "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
}

function ec_public_from_raw(string $raw): OpenSSLAsymmetricKey
{
    if (strlen($raw) !== 65 || $raw[0] !== "\x04") {
        throw new RuntimeException('Bad device key.');
    }
    // SubjectPublicKeyInfo header for a P-256 point, then the point itself.
    $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $raw;
    $key = openssl_pkey_get_public("-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n");
    if (!$key) {
        throw new RuntimeException('Bad device key.');
    }
    return $key;
}

/** RFC 8291 message encryption: one aes128gcm record for the device's keys. */
function push_encrypt(string $payload, string $uaPublic, string $authSecret, ?OpenSSLAsymmetricKey $asKey = null, ?string $salt = null): string
{
    $asKey ??= ec_new_key();
    $salt ??= random_bytes(16);
    $asPublic = ec_public_raw($asKey);
    $ecdh = openssl_pkey_derive(ec_public_from_raw($uaPublic), $asKey, 32);
    if ($ecdh === false) {
        throw new RuntimeException('Key agreement failed.');
    }
    $ikm = hash_hkdf('sha256', $ecdh, 32, "WebPush: info\0" . $uaPublic . $asPublic, $authSecret);
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
    $tag = '';
    $cipher = openssl_encrypt($payload . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
    return $salt . pack('N', 4096) . chr(65) . $asPublic . $cipher . $tag;
}

/** This site's VAPID key pair: made once, kept in the settings table (never sent to browsers). */
function vapid_keys(): array
{
    static $keys = null;
    if ($keys) {
        return $keys;
    }
    $pem = val("SELECT svalue FROM settings WHERE skey = 'vapid_private'");
    $pem = $pem ? json_decode((string) $pem, true) : null;
    $key = is_string($pem) ? openssl_pkey_get_private($pem) : false;
    if (!$key) {
        $key = ec_new_key();
        openssl_pkey_export($key, $pem, null, PHP_OS_FAMILY === 'Windows' && is_file('C:/xampp/php/extras/ssl/openssl.cnf') ? ['config' => 'C:/xampp/php/extras/ssl/openssl.cnf'] : null);
        upsert('settings', 'skey', ['skey' => 'vapid_private', 'svalue' => json_encode($pem)], ['svalue' => '%1$s']);
    }
    return $keys = [$key, ec_public_raw($key)];
}

/** Turns OpenSSL's DER signature into the 64-byte r||s that JWT ES256 uses. */
function ecdsa_der_to_raw(string $der): string
{
    $pos = 2;
    $out = '';
    for ($i = 0; $i < 2; $i++) {
        $len = ord($der[$pos + 1]);
        $out .= str_pad(ltrim(substr($der, $pos + 2, $len), "\0"), 32, "\0", STR_PAD_LEFT);
        $pos += 2 + $len;
    }
    return $out;
}

/** Who push services can contact about this sender: the site address, or the business email. */
function push_subject(): string
{
    $host = (string) ($_SERVER['HTTP_HOST'] ?? '');
    if (is_https() && $host !== '') {
        return 'https://' . $host;
    }
    $email = trim((string) settings()['business_email']);
    return filter_var($email, FILTER_VALIDATE_EMAIL) ? 'mailto:' . $email : 'https://localhost';
}

function vapid_authorization(string $endpoint): string
{
    [$key, $public] = vapid_keys();
    $u = parse_url($endpoint);
    $aud = $u['scheme'] . '://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '');
    $head = b64u_encode('{"typ":"JWT","alg":"ES256"}');
    $claims = b64u_encode(json_encode(['aud' => $aud, 'exp' => time() + 12 * 3600, 'sub' => push_subject()], JSON_UNESCAPED_SLASHES));
    openssl_sign("$head.$claims", $der, $key, OPENSSL_ALGO_SHA256);
    return 'vapid t=' . "$head.$claims." . b64u_encode(ecdsa_der_to_raw($der)) . ', k=' . b64u_encode($public);
}

/**
 * Sends one alert to the given devices (all of them by default) at the same time.
 * Returns the push service's HTTP status per device id; devices that unsubscribed are forgotten.
 */
function push_send(array $alert, ?array $subs = null): array
{
    $subs ??= rows('SELECT * FROM push_subscriptions');
    if (!$subs) {
        return [];
    }
    $body = json_encode($alert, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $multi = curl_multi_init();
    $handles = [];
    $results = [];
    foreach ($subs as $s) {
        try {
            $data = push_encrypt($body, b64u_decode($s['p256dh']), b64u_decode($s['auth']));
            $auth = vapid_authorization($s['endpoint']);
        } catch (Throwable $e) {
            error_log('CoolFix push: ' . $e->getMessage());
            $results[(int) $s['id']] = 0;
            continue;
        }
        $ch = curl_init($s['endpoint']);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $data,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT => 6,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/octet-stream',
                'Content-Encoding: aes128gcm',
                'TTL: 86400',
                'Urgency: high',
                'Authorization: ' . $auth,
            ],
        ]);
        curl_multi_add_handle($multi, $ch);
        $handles[(int) $s['id']] = $ch;
    }
    do {
        $state = curl_multi_exec($multi, $running);
        if ($running) {
            curl_multi_select($multi, 0.5);
        }
    } while ($running && $state === CURLM_OK);
    foreach ($handles as $id => $ch) {
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $results[$id] = $code;
        if ($code === 404 || $code === 410) {
            q('DELETE FROM push_subscriptions WHERE id = ?', [$id]); // the device turned alerts off or reset
        } elseif ($code >= 200 && $code < 300) {
            q('UPDATE push_subscriptions SET last_ok_at = ? WHERE id = ?', [date('Y-m-d H:i:s'), $id]);
        } else {
            error_log("CoolFix push: device $id answered HTTP $code " . substr((string) curl_multi_getcontent($ch), 0, 200));
        }
        curl_multi_remove_handle($multi, $ch);
        curl_close($ch);
    }
    curl_multi_close($multi);
    return $results;
}

/** Tells the owner's devices about something a customer did. Never gets in the customer's way. */
function notify_owner(string $title, string $body, string $url, string $tag = ''): void
{
    try {
        push_send(['title' => $title, 'body' => $body, 'url' => $url, 'tag' => $tag ?: $url]);
    } catch (Throwable $e) {
        if (!($e instanceof PDOException && db_error_is($e, 'no_table'))) {
            error_log('CoolFix push: ' . $e->getMessage());
        }
    }
}

function push_devices(): array
{
    return rows('SELECT id, endpoint_hash, label, created_at, last_ok_at FROM push_subscriptions ORDER BY id');
}

/** Owner API: r=push. GET lists devices and gives the public key; POST turns a device on or off, or tests it. */
function handle_push(string $method, string $action): array
{
    if ($method === 'GET') {
        return ['ok' => true, 'public_key' => b64u_encode(vapid_keys()[1]), 'devices' => push_devices()];
    }
    $in = body();
    $endpoint = trim((string) ($in['endpoint'] ?? ''));
    if ($action === 'remove') {
        q('DELETE FROM push_subscriptions WHERE id = ?', [(int) ($in['id'] ?? 0)]);
        return ['ok' => true, 'devices' => push_devices()];
    }
    if (!preg_match('~^https://[^\s/]+/~', $endpoint) || strlen($endpoint) > 1000) {
        fail('This device gave an alert address CoolFix can\'t use.', 422);
    }
    $hash = hash('sha256', $endpoint);
    if ($action === 'subscribe') {
        $p256dh = (string) ($in['keys']['p256dh'] ?? '');
        $auth = (string) ($in['keys']['auth'] ?? '');
        if (strlen(b64u_decode($p256dh)) !== 65 || strlen(b64u_decode($auth)) !== 16) {
            fail('This device gave alert keys CoolFix can\'t use.', 422);
        }
        $label = mb_substr(trim((string) ($in['label'] ?? '')), 0, 80);
        upsert('push_subscriptions', 'endpoint_hash', [
            'endpoint_hash' => $hash, 'endpoint' => $endpoint, 'p256dh' => $p256dh, 'auth' => $auth, 'label' => $label,
        ], ['p256dh' => '%1$s', 'auth' => '%1$s', 'label' => '%1$s']);
        return ['ok' => true, 'devices' => push_devices()];
    }
    if ($action === 'unsubscribe') {
        q('DELETE FROM push_subscriptions WHERE endpoint_hash = ?', [$hash]);
        return ['ok' => true, 'devices' => push_devices()];
    }
    if ($action === 'test') {
        $sub = rows('SELECT * FROM push_subscriptions WHERE endpoint_hash = ?', [$hash]);
        if (!$sub) {
            fail('Alerts aren\'t on for this device. Turn them on first.', 409);
        }
        $code = push_send(['title' => 'CoolFix alerts are on', 'body' => 'You\'ll get an alert like this when a customer books, writes or pays online.', 'url' => '#/settings', 'tag' => 'test'], $sub)[(int) $sub[0]['id']] ?? 0;
        if ($code < 200 || $code >= 300) {
            fail($code === 0
                ? 'CoolFix couldn\'t reach this device\'s alert service. Check the internet connection and try again.'
                : "This device's alert service refused the test (HTTP $code). Turn alerts off and on again.", 502);
        }
        return ['ok' => true, 'devices' => push_devices()];
    }
    fail('Unknown alert action.', 404);
}
