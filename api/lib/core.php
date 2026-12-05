<?php
declare(strict_types=1);

// ---------------------------------------------------------------------------
// Configuration, database connection, JSON responses, sessions and validation
// ---------------------------------------------------------------------------

/**
 * Settings come from config.php on XAMPP. Online (Vercel), the database address comes from the
 * DATABASE_URL that the Neon integration provides, and there is no config.php at all.
 */
function cfg(): array
{
    static $c = null;
    if ($c !== null) {
        return $c;
    }
    $file = __DIR__ . '/../../config.php';
    $c = is_file($file) ? (array) require $file : [];
    $c += [
        'db_driver' => 'mysql', 'db_host' => '127.0.0.1', 'db_port' => 3306, 'db_name' => 'coolfix',
        'db_user' => 'root', 'db_pass' => '', 'db_sslmode' => '', 'timezone' => 'Asia/Manila', 'setup_key' => '',
    ];
    $url = getenv('DATABASE_URL_UNPOOLED') ?: getenv('POSTGRES_URL_NON_POOLING') ?: getenv('DATABASE_URL') ?: '';
    if ($url !== '') {
        $p = parse_url($url) ?: [];
        $pg = str_starts_with((string) ($p['scheme'] ?? ''), 'postgres');
        parse_str((string) ($p['query'] ?? ''), $qs);
        $c['db_driver'] = $pg ? 'pgsql' : 'mysql';
        $c['db_host'] = (string) ($p['host'] ?? '');
        $c['db_port'] = (int) ($p['port'] ?? ($pg ? 5432 : 3306));
        $c['db_name'] = ltrim((string) ($p['path'] ?? ''), '/');
        $c['db_user'] = rawurldecode((string) ($p['user'] ?? ''));
        $c['db_pass'] = rawurldecode((string) ($p['pass'] ?? ''));
        $c['db_sslmode'] = (string) ($qs['sslmode'] ?? 'require');
    }
    if (getenv('APP_TIMEZONE')) {
        $c['timezone'] = getenv('APP_TIMEZONE');
    }
    if (getenv('SETUP_KEY')) {
        $c['setup_key'] = getenv('SETUP_KEY');
    }
    $c['hosted'] = getenv('VERCEL') ? 'vercel' : 'local';
    return $c;
}

function is_pg(): bool
{
    return cfg()['db_driver'] === 'pgsql';
}

/** Quotes a table or column name for the database in use. */
function qi(string $name): string
{
    return is_pg() ? '"' . str_replace('"', '""', $name) . '"' : '`' . str_replace('`', '``', $name) . '`';
}

date_default_timezone_set(cfg()['timezone'] ?? 'Asia/Manila');

final class ApiError extends Exception
{
    public int $status;
    public array $extra;

    public function __construct(string $message, int $status = 400, array $extra = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->extra = $extra;
    }
}

function fail(string $message, int $status = 400, array $extra = []): never
{
    throw new ApiError($message, $status, $extra);
}

function send_json(array $payload, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
    exit;
}

/**
 * Connection to the database server. For MySQL this skips choosing a database, so setup can
 * create it. A Postgres database (Neon) already exists, so it is the normal connection.
 */
function server_pdo(): PDO
{
    if (is_pg()) {
        return db();
    }
    $c = cfg();
    $dsn = sprintf('mysql:host=%s;port=%d;charset=utf8mb4', $c['db_host'], (int) $c['db_port']);
    return new PDO($dsn, $c['db_user'], $c['db_pass'], pdo_options());
}

function pdo_options(): array
{
    $o = [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_STRINGIFY_FETCHES  => false,
    ];
    if (is_pg()) {
        // Client-side statements work with any connection pooler in front of Postgres.
        $o[PDO::ATTR_EMULATE_PREPARES] = true;
        $o[PDO::ATTR_TIMEOUT] = 10;
    } else {
        $o[PDO::ATTR_EMULATE_PREPARES] = false;
        $o[PDO::MYSQL_ATTR_INIT_COMMAND] = "SET time_zone = '+08:00', sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION'";
    }
    return $o;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $c = cfg();
        if (is_pg()) {
            $dsn = sprintf('pgsql:host=%s;port=%d;dbname=%s;sslmode=%s', $c['db_host'], (int) $c['db_port'], $c['db_name'], $c['db_sslmode'] ?: 'prefer');
            // Neon routes by server name; older client libraries need the endpoint passed explicitly.
            if (preg_match('/^(ep-[a-z0-9-]+?)(-pooler)?\./', $c['db_host'], $m)) {
                $dsn .= ";options='endpoint=" . $m[1] . "'";
            }
            $pdo = new PDO($dsn, $c['db_user'], $c['db_pass'], pdo_options());
            $pdo->exec("SET TIME ZONE '" . str_replace("'", '', (string) $c['timezone']) . "'");
        } else {
            $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $c['db_host'], (int) $c['db_port'], $c['db_name']);
            $pdo = new PDO($dsn, $c['db_user'], $c['db_pass'], pdo_options());
        }
    }
    return $pdo;
}

/** Postgres SQLSTATE or MySQL error number, for telling "missing table" and friends apart. */
function db_error_is(PDOException $e, string $what): bool
{
    $state = (string) ($e->errorInfo[0] ?? $e->getCode());
    $num = (int) ($e->errorInfo[1] ?? 0);
    return match ($what) {
        'no_table' => $state === '42P01' || in_array($num, [1049, 1146], true),
        'no_database' => $state === '3D000' || $num === 1049,
        'still_used' => ($state === '23503' && str_contains($e->getMessage(), 'still referenced')) || $num === 1451,
        'missing_link' => ($state === '23503' && !str_contains($e->getMessage(), 'still referenced')) || $num === 1452,
        'unreachable' => str_starts_with($state, '08') || in_array($num, [2002, 2006, 1045], true)
            || str_contains($e->getMessage(), '[2002]') || str_contains($e->getMessage(), 'could not connect')
            || str_contains($e->getMessage(), 'could not translate host'),
        default => false,
    };
}

/**
 * Insert a row, or update it when the key already exists.
 * $merge maps column => expression, where %1$s is the new value and %2$s the current one.
 */
function upsert(string $table, string $key, array $data, array $merge): void
{
    $cols = array_keys($data);
    $sql = sprintf('INSERT INTO %s (%s) VALUES (%s) ', qi($table), implode(',', array_map('qi', $cols)), implode(',', array_fill(0, count($cols), '?')));
    $sets = [];
    foreach ($merge as $col => $expr) {
        $new = is_pg() ? 'EXCLUDED.' . qi($col) : 'VALUES(' . qi($col) . ')';
        $cur = is_pg() ? qi($table) . '.' . qi($col) : qi($col);
        $sets[] = qi($col) . ' = ' . sprintf($expr, $new, $cur);
    }
    $sql .= is_pg()
        ? 'ON CONFLICT (' . qi($key) . ') DO UPDATE SET ' . implode(', ', $sets)
        : 'ON DUPLICATE KEY UPDATE ' . implode(', ', $sets);
    q($sql, array_values($data));
}

function q(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}

function rows(string $sql, array $params = []): array
{
    return q($sql, $params)->fetchAll();
}

function row(string $sql, array $params = []): ?array
{
    $r = q($sql, $params)->fetch();
    return $r === false ? null : $r;
}

function val(string $sql, array $params = []): mixed
{
    $v = q($sql, $params)->fetchColumn();
    return $v === false ? null : $v;
}

function insert(string $table, array $data): int
{
    $cols = array_keys($data);
    $sql = sprintf(
        'INSERT INTO %s (%s) VALUES (%s)',
        qi($table),
        implode(',', array_map('qi', $cols)),
        implode(',', array_fill(0, count($cols), '?'))
    );
    if (is_pg()) {
        return (int) q($sql . ' RETURNING id', array_values($data))->fetchColumn();
    }
    q($sql, array_values($data));
    return (int) db()->lastInsertId();
}

function update(string $table, int $id, array $data): void
{
    if (!$data) {
        return;
    }
    $sets = implode(',', array_map(fn ($c) => qi($c) . ' = ?', array_keys($data)));
    q('UPDATE ' . qi($table) . " SET $sets WHERE id = ?", [...array_values($data), $id]);
}

/** Gives a new row its readable code, e.g. APT-0042. */
function assign_code(string $table, int $id, string $prefix): string
{
    $code = $prefix . '-' . str_pad((string) $id, 4, '0', STR_PAD_LEFT);
    q('UPDATE ' . qi($table) . ' SET code = ? WHERE id = ?', [$code, $id]);
    return $code;
}

function log_activity(string $entity, int $id, string $action, string $detail = ''): void
{
    insert('activity_log', [
        'entity' => $entity,
        'entity_id' => $id,
        'action' => $action,
        'detail' => mb_substr($detail, 0, 255),
    ]);
}

function tx(callable $fn): mixed
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $result = $fn();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

// ---------------------------------------------------------------------------
// Sessions, login and CSRF protection
// ---------------------------------------------------------------------------

/**
 * Sessions kept in the database. Online, each request may run on a different server,
 * so session files would be lost between requests.
 */
final class DbSessionHandler implements SessionHandlerInterface, SessionUpdateTimestampHandlerInterface
{
    private static function ensureTable(): void
    {
        db()->exec('CREATE TABLE IF NOT EXISTS app_sessions (id VARCHAR(128) PRIMARY KEY, data TEXT NOT NULL, updated_at BIGINT NOT NULL)');
    }

    public function open(string $path, string $name): bool
    {
        return true;
    }

    public function close(): bool
    {
        return true;
    }

    public function read(string $id): string|false
    {
        try {
            return (string) (val('SELECT data FROM app_sessions WHERE id = ?', [$id]) ?? '');
        } catch (PDOException $e) {
            if (!db_error_is($e, 'no_table')) {
                throw $e;
            }
            self::ensureTable();
            return '';
        }
    }

    public function write(string $id, string $data): bool
    {
        upsert('app_sessions', 'id', ['id' => $id, 'data' => $data, 'updated_at' => time()], ['data' => '%1$s', 'updated_at' => '%1$s']);
        return true;
    }

    public function destroy(string $id): bool
    {
        q('DELETE FROM app_sessions WHERE id = ?', [$id]);
        return true;
    }

    public function gc(int $max_lifetime): int|false
    {
        return q('DELETE FROM app_sessions WHERE updated_at < ?', [time() - $max_lifetime])->rowCount();
    }

    public function validateId(string $id): bool
    {
        try {
            return (bool) val('SELECT 1 FROM app_sessions WHERE id = ?', [$id]);
        } catch (PDOException $e) {
            if (!db_error_is($e, 'no_table')) {
                throw $e;
            }
            self::ensureTable();
            return false;
        }
    }

    public function updateTimestamp(string $id, string $data): bool
    {
        q('UPDATE app_sessions SET updated_at = ? WHERE id = ?', [time(), $id]);
        return true;
    }
}

function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
}

/** The visitor's address. On Vercel the real one is in X-Real-IP, which Vercel sets itself. */
function client_ip(): string
{
    if (cfg()['hosted'] === 'vercel') {
        $ip = trim((string) ($_SERVER['HTTP_X_REAL_IP'] ?? ''));
        if ($ip === '') {
            $ip = trim(explode(',', (string) ($_SERVER['HTTP_X_FORWARDED_FOR'] ?? ''))[0]);
        }
        if ($ip !== '') {
            return substr($ip, 0, 64);
        }
    }
    return substr((string) ($_SERVER['REMOTE_ADDR'] ?? ''), 0, 64);
}

// Password guessing protection. Wrong tries are kept for 15 minutes; too many from one
// address, or at one account from anywhere, and sign-in waits until the oldest ones expire.
const THROTTLE_WINDOW = 900;
const THROTTLE_PER_IP = 10;
const THROTTLE_PER_ACCOUNT = 30;

function throttle_check(string $scope, string $ident): void
{
    $since = date('Y-m-d H:i:s', time() - THROTTLE_WINDOW);
    try {
        $waits = [];
        foreach ([
            [THROTTLE_PER_IP, "ip = ? AND scope <> 'signup'", [client_ip()]],
            [THROTTLE_PER_ACCOUNT, 'scope = ? AND ident = ?', [$scope, $ident]],
        ] as [$limit, $where, $params]) {
            $times = array_column(rows("SELECT created_at FROM auth_log WHERE $where AND created_at > ? ORDER BY created_at", [...$params, $since]), 'created_at');
            if (count($times) >= $limit) {
                // Allowed again once enough of the oldest tries have expired.
                $waits[] = strtotime((string) $times[count($times) - $limit]) + THROTTLE_WINDOW - time();
            }
        }
    } catch (PDOException $e) {
        if (db_error_is($e, 'no_table')) {
            return; // Database from before this check existed; it is added on the next status call.
        }
        throw $e;
    }
    if ($waits) {
        $mins = max(1, (int) ceil(max($waits) / 60));
        fail('Too many wrong tries. Wait ' . $mins . ' minute' . ($mins === 1 ? '' : 's') . ', then try again.', 429);
    }
}

function auth_log_add(string $scope, string $ident): void
{
    try {
        insert('auth_log', ['scope' => $scope, 'ident' => mb_substr($ident, 0, 120), 'ip' => client_ip(), 'created_at' => date('Y-m-d H:i:s')]);
        if (random_int(1, 25) === 1) {
            q('DELETE FROM auth_log WHERE created_at < ?', [date('Y-m-d H:i:s', time() - 86400)]);
        }
    } catch (PDOException $e) {
        if (!db_error_is($e, 'no_table')) {
            throw $e;
        }
    }
}

function throttle_fail(string $scope, string $ident): void
{
    auth_log_add($scope, $ident);
    usleep(300000);
}

// New portal accounts per internet address per day. Generous, because mobile networks put many
// customers behind one shared address; it only stops scripts from filling the customer list.
const SIGNUPS_PER_IP_PER_DAY = 10;

function signup_limit_check(): void
{
    try {
        $n = (int) val("SELECT COUNT(*) FROM auth_log WHERE scope = 'signup' AND ip = ? AND created_at > ?", [client_ip(), date('Y-m-d H:i:s', time() - 86400)]);
    } catch (PDOException $e) {
        if (db_error_is($e, 'no_table')) {
            return;
        }
        throw $e;
    }
    if ($n >= SIGNUPS_PER_IP_PER_DAY) {
        fail('Too many new accounts were made from this connection today. Please call or message us instead.', 429);
    }
}

function throttle_clear(string $scope, string $ident): void
{
    try {
        q('DELETE FROM auth_log WHERE scope = ? AND ident = ?', [$scope, mb_substr($ident, 0, 120)]);
    } catch (PDOException $e) {
        if (!db_error_is($e, 'no_table')) {
            throw $e;
        }
    }
}

function start_session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    // Stay signed in on this device for two weeks.
    $lifetime = 60 * 60 * 24 * 14;
    if (is_pg()) {
        session_set_save_handler(new DbSessionHandler(), true);
    } else {
        // On XAMPP CoolFix keeps its own session folder so other apps with shorter
        // timeouts can't clear it during a working day.
        $dir = rtrim(sys_get_temp_dir(), '\\/') . DIRECTORY_SEPARATOR . 'coolfix-sessions';
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        if (is_dir($dir) && is_writable($dir)) {
            session_save_path($dir);
        }
    }
    ini_set('session.gc_maxlifetime', (string) $lifetime);
    ini_set('session.gc_probability', '1');
    ini_set('session.gc_divisor', '200');
    ini_set('session.use_strict_mode', '1');
    session_name('coolfix_sid');
    session_set_cookie_params([
        'lifetime' => $lifetime,
        'path' => '/',
        'secure' => is_https(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(24));
    }
}

function current_owner_id(): ?int
{
    return isset($_SESSION['owner_id']) ? (int) $_SESSION['owner_id'] : null;
}

function require_login(): int
{
    $id = current_owner_id();
    if (!$id) {
        fail('Your session has ended. Sign in again to continue.', 401);
    }
    return $id;
}

function check_csrf(): void
{
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'GET') {
        return;
    }
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($sent) || !hash_equals($_SESSION['csrf'] ?? '', $sent)) {
        // 403 + "stale" rather than 419: Apache turns status codes it doesn't know into 500.
        // Both apps fetch a fresh token and retry once when they see "stale".
        fail('This page is out of date. Reload it and try again.', 403, ['stale' => true]);
    }
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

function body(): array
{
    static $data = null;
    if ($data === null) {
        $raw = file_get_contents('php://input') ?: '';
        $data = $raw === '' ? [] : json_decode($raw, true);
        if (!is_array($data)) {
            fail('The request body is not valid JSON.');
        }
    }
    return $data;
}

function param_id(string $key = 'id'): int
{
    $id = filter_var($_GET[$key] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if (!$id) {
        fail('Missing record id.');
    }
    return (int) $id;
}

/**
 * Validates and cleans input against a field spec.
 * Rule format: "type[:arg][!]" where ! means required.
 *   str:N  trimmed text up to N characters    text   long text
 *   int    whole number                       dec    decimal amount (>= 0)
 *   date   YYYY-MM-DD                          time   HH:MM
 *   bool   true/false                          id     optional record id (null when empty)
 *   enum:a|b|c  one of the listed values
 */
function clean(array $in, array $spec, bool $partial = false): array
{
    $out = [];
    foreach ($spec as $key => $rule) {
        $required = str_ends_with($rule, '!');
        $rule = rtrim($rule, '!');
        [$type, $arg] = array_pad(explode(':', $rule, 2), 2, null);
        $label = ucfirst(str_replace('_', ' ', $key));

        if (!array_key_exists($key, $in)) {
            if ($required && !$partial) {
                fail("$label is required.", 422, ['field' => $key]);
            }
            continue;
        }
        $v = $in[$key];
        $empty = $v === null || (is_string($v) && trim($v) === '');

        if ($empty) {
            if ($required) {
                fail("$label is required.", 422, ['field' => $key]);
            }
            $out[$key] = match ($type) {
                'str' => '',
                'int', 'dec' => in_array($key, ['maintenance_months'], true) ? null : 0,
                'bool' => 0,
                default => null,
            };
            continue;
        }

        switch ($type) {
            case 'str':
                $s = trim((string) $v);
                $max = (int) ($arg ?: 255);
                if (mb_strlen($s) > $max) {
                    fail("$label must be $max characters or fewer.", 422, ['field' => $key]);
                }
                $out[$key] = $s;
                break;
            case 'text':
                $out[$key] = trim((string) $v);
                break;
            case 'int':
                if (filter_var($v, FILTER_VALIDATE_INT) === false) {
                    fail("$label must be a whole number.", 422, ['field' => $key]);
                }
                $out[$key] = (int) $v;
                break;
            case 'dec':
                if (!is_numeric($v) || (float) $v < 0) {
                    fail("$label must be a number of zero or more.", 422, ['field' => $key]);
                }
                $out[$key] = round((float) $v, 2);
                break;
            case 'sdec':
                if (!is_numeric($v)) {
                    fail("$label must be a number.", 422, ['field' => $key]);
                }
                $out[$key] = round((float) $v, 2);
                break;
            case 'date':
                $d = DateTime::createFromFormat('!Y-m-d', (string) $v);
                if (!$d || $d->format('Y-m-d') !== $v) {
                    fail("$label must be a valid date.", 422, ['field' => $key]);
                }
                $out[$key] = $v;
                break;
            case 'time':
                if (!preg_match('/^([01]\d|2[0-3]):([0-5]\d)(:00)?$/', (string) $v)) {
                    fail("$label must be a valid time.", 422, ['field' => $key]);
                }
                $out[$key] = substr((string) $v, 0, 5) . ':00';
                break;
            case 'bool':
                $out[$key] = filter_var($v, FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
                break;
            case 'id':
                $id = filter_var($v, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
                if ($id === false) {
                    fail("$label is not a valid record.", 422, ['field' => $key]);
                }
                $out[$key] = (int) $id;
                break;
            case 'enum':
                $allowed = explode('|', (string) $arg);
                if (!in_array($v, $allowed, true)) {
                    fail("$label has an unknown value.", 422, ['field' => $key]);
                }
                $out[$key] = $v;
                break;
            default:
                throw new LogicException("Unknown rule $type");
        }
    }
    return $out;
}

function must_exist(string $table, ?int $id, string $label): void
{
    if ($id === null) {
        return;
    }
    if (!val('SELECT 1 FROM ' . qi($table) . ' WHERE id = ?', [$id])) {
        fail("That $label no longer exists. Reload the page and try again.", 404);
    }
}
