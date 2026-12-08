<?php
declare(strict_types=1);

/** 保存できるデータの種類 */
const COLLECTIONS = [
    'stores', 'staff', 'offices', 'care_managers', 'vehicles', 'routes', 'clients',
    'shifts', 'shift_requests', 'daily', 'monthly', 'templates',
];
/** 連番の ID を振るデータの種類 */
const NUMBERED = ['stores', 'staff', 'offices', 'care_managers', 'vehicles', 'routes', 'clients'];

function config(): array
{
    static $config = null;
    if ($config === null) {
        $file = __DIR__ . '/config.php';
        if (!is_file($file)) {
            fail(500, 'config.php がありません。config.sample.php をコピーして設定してください。');
        }
        $config = require $file;
    }
    return $config;
}

function json_out(array $data, int $status = 200): never
{
    // 途中で出た警告などを捨てて、JSON だけを返す
    while (ob_get_level() > 0) ob_end_clean();
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function fail(int $status, string $message): never
{
    json_out(['error' => $message], $status);
}

function body(): array
{
    static $data = null;
    if ($data !== null) return $data;
    $raw = file_get_contents('php://input') ?: '';
    $parsed = json_decode($raw, true);
    if (!is_array($parsed)) fail(400, 'リクエストの形式が正しくありません。');
    return $data = $parsed;
}

function now(): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('Asia/Tokyo')))->format('Y-m-d H:i:s');
}

// ---------------- データベース ----------------
function db(): PDO
{
    static $pdo = null;
    if ($pdo) return $pdo;
    $c = config()['db'] ?? [];
    try {
        if (($c['driver'] ?? '') === 'sqlite') {
            $pdo = new PDO('sqlite:' . $c['path']);
            $pdo->exec('PRAGMA journal_mode = WAL');
        } else {
            $dsn = sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', $c['host'] ?? 'localhost', $c['name'] ?? '');
            $pdo = new PDO($dsn, $c['user'] ?? '', $c['pass'] ?? '');
        }
    } catch (PDOException $e) {
        fail(500, 'データベースに接続できません（' . db_error_hint($e) . '）。config.php の設定を確認してください。');
    }
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    migrate($pdo);
    encrypt_existing($pdo);
    return $pdo;
}

/** 接続エラーを、原因が分かる言葉にする（ユーザー名などの中身は出さない） */
function db_error_hint(PDOException $e): string
{
    $m = $e->getMessage();
    return match (true) {
        str_contains($m, '[1045]') => 'ユーザー名かパスワードが違います',
        str_contains($m, '[1044]') => 'このユーザーにデータベースのアクセス権がありません',
        str_contains($m, '[1049]') => 'データベース名が見つかりません',
        str_contains($m, '[2002]'), str_contains($m, '[2005]') => 'ホスト名が違います',
        str_contains($m, 'could not find driver') => 'PHP に MySQL 用の機能がありません',
        default => 'コード ' . (string)$e->getCode(),
    };
}

/** サーバーの状態（設定ファイル・PHP・データベース・AI 用ライブラリ）を確認する */
function server_check(): array
{
    $file = __DIR__ . '/config.php';
    $out = [
        'php' => PHP_VERSION,
        'php_ok' => version_compare(PHP_VERSION, '8.1.0', '>='),
        'config' => is_file($file),
        'password_set' => false,
        'database' => '未確認',
        'ai_library' => is_file(__DIR__ . '/vendor/autoload.php'),
        'ai_key' => false,
        'session' => is_writable(session_save_path() ?: sys_get_temp_dir()),
    ];
    if (!$out['config']) return $out;
    try {
        $c = require $file;
    } catch (Throwable $e) {
        $out['config_error'] = 'config.php の書き方に誤りがあります（' . $e->getLine() . '行目付近）';
        return $out;
    }
    if (!is_array($c)) {
        $out['config_error'] = 'config.php の書き方に誤りがあります';
        return $out;
    }
    $pw = (string)($c['password'] ?? '');
    $out['password_set'] = $pw !== '' && $pw !== 'ここにパスワードを入れる';
    // 12 文字以上で、数字だけ・英字だけではないこと
    $out['password_strong'] = mb_strlen($pw) >= 12 && !preg_match('/^\d+$/', $pw) && !preg_match('/^[A-Za-z]+$/', $pw);
    $out['encryption'] = !empty($c['data_key']) || is_file(key_file()) ? '有効' : (function_exists('openssl_encrypt') ? '次に使ったときに有効になります' : '使えません（openssl がありません）');
    $out['ai_key'] = trim((string)($c['anthropic_api_key'] ?? '')) !== '';
    $d = $c['db'] ?? [];
    try {
        if (($d['driver'] ?? '') === 'sqlite') {
            new PDO('sqlite:' . $d['path']);
        } else {
            new PDO(sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', $d['host'] ?? 'localhost', $d['name'] ?? ''), $d['user'] ?? '', $d['pass'] ?? '');
        }
        $out['database'] = '接続できます';
    } catch (PDOException $e) {
        $out['database'] = '接続できません（' . db_error_hint($e) . '）';
    }
    return $out;
}

function is_mysql(PDO $pdo): bool
{
    return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
}

function migrate(PDO $pdo): void
{
    $suffix = is_mysql($pdo) ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin' : '';
    $pdo->exec("CREATE TABLE IF NOT EXISTS eo_docs (
        coll VARCHAR(32) NOT NULL,
        id VARCHAR(100) NOT NULL,
        data MEDIUMTEXT NOT NULL,
        updated_at VARCHAR(19) NOT NULL,
        PRIMARY KEY (coll, id)
    )$suffix");
    $pdo->exec("CREATE TABLE IF NOT EXISTS eo_counters (
        coll VARCHAR(32) NOT NULL PRIMARY KEY,
        next_id INTEGER NOT NULL
    )$suffix");
}

function check_coll(string $c): string
{
    if (!in_array($c, COLLECTIONS, true)) fail(400, "不明なデータ種別です: $c");
    return $c;
}

function check_id(string $id): string
{
    if ($id === '' || strlen($id) > 100 || !preg_match('/^[0-9A-Za-z:\-_]+$/', $id)) fail(400, 'ID が正しくありません。');
    return $id;
}

function next_id(PDO $pdo, string $coll): int
{
    $up = $pdo->prepare('UPDATE eo_counters SET next_id = next_id + 1 WHERE coll = ?');
    $up->execute([$coll]);
    if ($up->rowCount() === 0) {
        // 既存データの最大 ID の次から
        $max = 0;
        foreach ($pdo->query('SELECT id FROM eo_docs WHERE coll = ' . $pdo->quote($coll)) as $row) {
            $max = max($max, (int)$row['id']);
        }
        $pdo->prepare('INSERT INTO eo_counters (coll, next_id) VALUES (?, ?)')->execute([$coll, $max + 2]);
        return $max + 1;
    }
    $sel = $pdo->prepare('SELECT next_id FROM eo_counters WHERE coll = ?');
    $sel->execute([$coll]);
    return (int)$sel->fetchColumn() - 1;
}

function put_doc(PDO $pdo, string $coll, string $id, array $data): void
{
    $json = encode_data($data);
    $sql = is_mysql($pdo)
        ? 'INSERT INTO eo_docs (coll, id, data, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at)'
        : 'INSERT INTO eo_docs (coll, id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at';
    $pdo->prepare($sql)->execute([$coll, $id, $json, now()]);
}

// ---------------- ログイン ----------------
function start_session(): void
{
    $hours = (int)(config()['session_hours'] ?? 12);
    $secure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    session_name('EASTONE');
    session_set_cookie_params([
        'lifetime' => $hours * 3600,
        'path' => '/',
        'secure' => $secure,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    ini_set('session.gc_maxlifetime', (string)($hours * 3600));
    session_start();
}

/** 何も操作しないまま、この時間がたったら自動でログアウトする（config.php の idle_hours。初期値 4 時間） */
function idle_seconds(): int
{
    return (int)round((float)(config()['idle_hours'] ?? 4) * 3600);
}

function require_login(): void
{
    if (empty($_SESSION['eo_user'])) fail(401, 'ログインが必要です。');
    $last = (int)($_SESSION['eo_last'] ?? 0);
    if ($last > 0 && time() - $last > idle_seconds()) {
        $_SESSION = [];
        session_destroy();
        audit_write(db(), null, '自動ログアウト', [], ['理由' => '一定時間操作がありませんでした']);
        fail(401, '一定時間操作が無かったため、自動でログアウトしました。もう一度ログインしてください。');
    }
    $account = load_session_account(db());
    if ($account === null) {
        $_SESSION = [];
        session_destroy();
        fail(401, 'アカウントが変更されたため、ログアウトしました。もう一度ログインしてください。');
    }
    $GLOBALS['eo_account'] = $account;
    $_SESSION['eo_last'] = time();
}

/** 書き込み系のリクエストは JSON と専用ヘッダーを必須にする（他サイトからの送信対策） */
function require_ajax(): void
{
    if (($_SERVER['HTTP_X_EAST_ONE'] ?? '') !== '1') fail(403, '不正なリクエストです。');
}

// ---------------- ログインの試行回数（パスワードの総当たり対策） ----------------
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_SECONDS = 15 * 60;

function client_ip(): string
{
    return (string)($_SERVER['REMOTE_ADDR'] ?? '');
}
function login_state(PDO $pdo): array
{
    $stmt = $pdo->prepare('SELECT data FROM eo_docs WHERE coll = ? AND id = ?');
    $stmt->execute(['auth', sha1(client_ip())]);
    $row = $stmt->fetch();
    return $row ? (decode_data($row['data']) ?: []) : [];
}
/** ロック中なら残りの秒数（ロックしていなければ 0） */
function login_locked_for(PDO $pdo): int
{
    $s = login_state($pdo);
    return max(0, (int)($s['locked_until'] ?? 0) - time());
}
/** 失敗を記録し、回数が上限に届いたらロックする。戻り値はロックした秒数（まだなら 0） */
function login_failed(PDO $pdo): int
{
    $s = login_state($pdo);
    $fails = (time() - (int)($s['first'] ?? 0) > LOGIN_LOCK_SECONDS) ? 0 : (int)($s['fails'] ?? 0);
    $first = $fails === 0 ? time() : (int)$s['first'];
    $fails++;
    $locked = $fails >= LOGIN_MAX_FAILS ? time() + LOGIN_LOCK_SECONDS : 0;
    put_doc($pdo, 'auth', sha1(client_ip()), ['fails' => $locked ? 0 : $fails, 'first' => $first, 'locked_until' => $locked]);
    return $locked ? LOGIN_LOCK_SECONDS : 0;
}
function login_succeeded(PDO $pdo): void
{
    $pdo->prepare('DELETE FROM eo_docs WHERE coll = ? AND id = ?')->execute(['auth', sha1(client_ip())]);
}

// ---------------- 担当者（誰が操作したか） ----------------
/** 在籍中のスタッフ（担当者番号がまだ無い人がいれば、先に番号を振る） */
function active_staff(PDO $pdo): array
{
    $load = function () use ($pdo): array {
        $out = [];
        foreach ($pdo->query("SELECT data FROM eo_docs WHERE coll = 'staff'") as $row) {
            $s = decode_data($row['data']) ?: [];
            if (($s['status'] ?? '在籍') === '在籍') $out[] = $s;
        }
        return $out;
    };
    $list = $load();
    foreach ($list as $s) {
        if (($s['code'] ?? '') === '') {
            assign_staff_codes($pdo);
            return $load();
        }
    }
    return $list;
}
/** 在籍中のスタッフ（担当者番号 → スタッフ） */
function staff_by_code(PDO $pdo): array
{
    $out = [];
    foreach (active_staff($pdo) as $s) if (($s['code'] ?? '') !== '') $out[(string)$s['code']] = $s;
    return $out;
}
/**
 * 担当者を見つける。"id:12" は画面で名前を選んだとき、数字だけは担当者番号（カード・手入力）。
 * @return array{id: int, name: string, how: string}|null
 */
function find_operator(PDO $pdo, string $value): ?array
{
    $value = trim($value);
    if ($value === '') return null;
    foreach (active_staff($pdo) as $s) {
        if (str_starts_with($value, 'id:') && (string)($s['id'] ?? '') === substr($value, 3)) return ['id' => (int)$s['id'], 'name' => (string)$s['name'], 'how' => '名前を選択'];
        if (($s['code'] ?? '') !== '' && (string)$s['code'] === $value) return ['id' => (int)$s['id'], 'name' => (string)$s['name'], 'how' => '担当者番号'];
    }
    return null;
}

/** 担当者番号がまだ無い（または重なっている）スタッフに、4 桁の番号を振る。振った人数を返す */
function assign_staff_codes(PDO $pdo): int
{
    $rows = [];
    foreach ($pdo->query("SELECT id, data FROM eo_docs WHERE coll = 'staff' ORDER BY id") as $row) $rows[] = [$row['id'], decode_data($row['data']) ?: []];
    $used = [];
    $changed = 0;
    foreach ($rows as [$id, $s]) {
        $code = (string)($s['code'] ?? '');
        if (preg_match('/^\d{4,8}$/', $code) && !isset($used[$code])) {
            $used[$code] = true;
            continue;
        }
        do {
            $code = (string)random_int(1000, 9999);
        } while (isset($used[$code]));
        $used[$code] = true;
        $s['code'] = $code;
        put_doc($pdo, 'staff', (string)$id, $s);
        $changed++;
    }
    return $changed;
}

/**
 * 書き込みの担当者を確かめる。
 *  - 在籍中のスタッフがまだ 1 人もいない（使い始め）ときは、担当者なしで通す
 *  - "id:12" は画面で名前を選んだとき、数字だけは担当者番号
 *  - "system" は画面が自動で行う処理（データの形の移し替えなど）
 *  - それ以外は、在籍中のスタッフの担当者番号でなければ 428 を返す（画面が担当者の読み取りを求める）
 * @return array{id: int|null, name: string, how?: string}
 */
function require_operator(PDO $pdo): array
{
    $code = trim((string)(body()['operator'] ?? ''));
    if ($code === 'system') return ['id' => null, 'name' => '自動処理'];
    // 1 人で使うアカウント（本部・管轄など）は、アカウントの名前を担当者として記録する
    $account = $GLOBALS['eo_account'] ?? null;
    if (is_array($account) && account_single_user($account)) return ['id' => null, 'name' => (string)($account['name'] ?? ''), 'how' => 'アカウント（1人用）'];
    if (!active_staff($pdo)) return ['id' => null, 'name' => '担当者未登録（使い始め）'];
    $found = find_operator($pdo, $code);
    if ($found) return $found;
    json_out(['error' => $code === '' ? '担当者の確認が必要です。' : '担当者が見つかりません。', 'need_operator' => true], 428);
}

// ---------------- 操作履歴 ----------------
const AUDIT_LABELS = [
    'stores' => '店舗', 'staff' => 'スタッフ', 'offices' => '居宅', 'care_managers' => 'ケアマネ', 'vehicles' => '車両',
    'routes' => '送迎ルート', 'clients' => '利用者', 'shifts' => 'シフト表', 'shift_requests' => '希望休',
    'daily' => '日々のスケジュール', 'monthly' => '月次報告', 'templates' => '送迎テンプレート',
];

/** @param array{id: int|null, name: string}|null $operator */
function audit_write(PDO $pdo, ?array $operator, string $action, array $items, array $extra = [], ?array $account = null): void
{
    // どのアカウントでの操作か（ログイン前の操作は、渡されたアカウント）
    $account ??= $GLOBALS['eo_account'] ?? null;
    $id = (new DateTimeImmutable('now', new DateTimeZone('Asia/Tokyo')))->format('YmdHis') . '-' . bin2hex(random_bytes(4));
    put_doc($pdo, 'audit', $id, [
        'at' => now(),
        'staff_id' => $operator['id'] ?? null,
        'staff_name' => $operator['name'] ?? '',
        'staff_how' => $operator['how'] ?? '',
        'account' => $account['name'] ?? '',
        'account_login' => $account['login_id'] ?? '',
        'account_role' => ACCOUNT_ROLES[$account['role'] ?? ''] ?? '',
        'account_stores' => int_list($account['store_ids'] ?? []),
        'action' => $action,
        'items' => $items,
        'extra' => $extra,
        'ip' => client_ip(),
    ]);
}

/** 履歴に載せる「何を」（データの種類と名前） */
function audit_target(PDO $pdo, string $coll, string $id, ?array $data): string
{
    static $names = [];
    $nameOf = function (string $c, string $i) use ($pdo, &$names): string {
        $k = "$c:$i";
        if (!isset($names[$k])) {
            $stmt = $pdo->prepare('SELECT data FROM eo_docs WHERE coll = ? AND id = ?');
            $stmt->execute([$c, $i]);
            $row = $stmt->fetch();
            $names[$k] = $row ? (string)((decode_data($row['data']) ?: [])['name'] ?? '') : '';
        }
        return $names[$k];
    };
    $label = AUDIT_LABELS[$coll] ?? $coll;
    if (in_array($coll, ['daily', 'shifts'], true) && str_contains($id, ':')) {
        [$store, $when] = explode(':', $id, 2);
        return trim("$label {$nameOf('stores', $store)} $when");
    }
    if ($coll === 'templates' && str_contains($id, ':')) {
        [$store, $wd] = explode(':', $id, 2);
        $wdName = ['日', '月', '火', '水', '木', '金', '土'][(int)$wd] ?? $wd;
        return trim("$label {$nameOf('stores', $store)} {$wdName}曜");
    }
    if ($coll === 'monthly' && str_contains($id, ':')) {
        [$client, $ym] = explode(':', $id, 2);
        return trim("$label {$nameOf('clients', $client)} 様 $ym");
    }
    if ($coll === 'shift_requests') return "$label $id";
    $name = (string)($data['name'] ?? '') ?: $nameOf($coll, $id);
    return trim("$label $name");
}

/** 変わった項目（いちばん上の階層の名前だけ。中身は残さない） */
function audit_changed_keys(?array $old, ?array $new): array
{
    $skip = ['_rev', '_by', '_by_id', '_at', 'updated_at', 'id'];
    $keys = array_unique(array_merge(array_keys($old ?? []), array_keys($new ?? [])));
    $out = [];
    foreach ($keys as $k) {
        if (in_array($k, $skip, true)) continue;
        if (json_encode($old[$k] ?? null) !== json_encode($new[$k] ?? null)) $out[] = (string)$k;
    }
    return $out;
}

// ---------------- データの暗号化（データベースの中身を、鍵が無ければ読めない形で保存する） ----------------
// 鍵は api/data/key.php（ブラウザからは読めない）に自動で作る。config.php に 'data_key'（base64）があればそちらを使う。
// ★ 鍵ファイルを消すとデータが読めなくなる。バックアップを取っておくこと。
const ENC_PREFIX = 'enc1:';

function key_file(): string
{
    return __DIR__ . '/data/key.php';
}

/** データの鍵（32 バイト）。作れない環境では null（暗号化せずに保存） */
function data_key(): ?string
{
    static $key = false;
    if ($key !== false) return $key;
    $configured = (string)(config()['data_key'] ?? '');
    if ($configured !== '') {
        $raw = base64_decode($configured, true);
        return $key = ($raw !== false && strlen($raw) === 32) ? $raw : null;
    }
    $file = key_file();
    if (is_file($file)) {
        $b64 = require $file;
        $raw = is_string($b64) ? base64_decode($b64, true) : false;
        if ($raw === false || strlen($raw) !== 32) fail(500, '暗号化の鍵ファイル（api/data/key.php）が壊れています。バックアップから戻してください。');
        return $key = $raw;
    }
    if (!function_exists('openssl_encrypt')) return $key = null;
    $dir = dirname($file);
    if (!is_dir($dir) && @mkdir($dir, 0700, true)) {
        // フォルダを作ったときは、ブラウザから見られないようにする
        @file_put_contents($dir . '/.htaccess', "Require all denied\n");
    }
    if (!is_dir($dir) || !is_writable($dir)) return $key = null;
    $raw = random_bytes(32);
    $php = "<?php\n// East-one 業務サポート データの暗号化の鍵。消したり書き換えたりするとデータが読めなくなります。必ずバックアップを取ってください。\nreturn '" . base64_encode($raw) . "';\n";
    if (@file_put_contents($file, $php, LOCK_EX) === false) return $key = null;
    @chmod($file, 0600);
    return $key = $raw;
}

/** 保存する形にする（鍵があれば AES-256-GCM で暗号化） */
function encode_data(array $data): string
{
    $json = (string)json_encode($data, JSON_UNESCAPED_UNICODE);
    $key = data_key();
    if ($key === null) return $json;
    $iv = random_bytes(12);
    $tag = '';
    $ct = openssl_encrypt($json, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
    if ($ct === false) fail(500, 'データの暗号化に失敗しました。');
    return ENC_PREFIX . base64_encode($iv . $tag . $ct);
}

/** 保存された形から元に戻す（暗号化される前の古いデータもそのまま読める） */
function decode_data(?string $raw): ?array
{
    if ($raw === null) return null;
    if (str_starts_with($raw, ENC_PREFIX)) {
        $key = data_key();
        $bin = base64_decode(substr($raw, strlen(ENC_PREFIX)), true);
        if ($key === null || $bin === false || strlen($bin) < 29) fail(500, '暗号化されたデータを読めません（鍵ファイル api/data/key.php を確認してください）。');
        $json = openssl_decrypt(substr($bin, 28), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, substr($bin, 0, 12), substr($bin, 12, 16));
        if ($json === false) fail(500, '暗号化されたデータを読めません（鍵が違う可能性があります）。');
        $raw = $json;
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : null;
}

/** まだ暗号化していない古いデータを暗号化する（鍵があるとき、1 回だけ） */
function encrypt_existing(PDO $pdo): void
{
    if (data_key() === null) return;
    $done = $pdo->prepare('SELECT next_id FROM eo_counters WHERE coll = ?');
    $done->execute(['__encrypted']);
    if ($done->fetchColumn() !== false) return;
    $pdo->beginTransaction();
    try {
        $rows = $pdo->query("SELECT coll, id, data FROM eo_docs WHERE data NOT LIKE 'enc1:%'")->fetchAll();
        $up = $pdo->prepare('UPDATE eo_docs SET data = ? WHERE coll = ? AND id = ?');
        foreach ($rows as $r) {
            $d = json_decode($r['data'], true);
            if (is_array($d)) $up->execute([encode_data($d), $r['coll'], $r['id']]);
        }
        $pdo->prepare((is_mysql($pdo) ? 'INSERT IGNORE' : 'INSERT OR IGNORE') . ' INTO eo_counters (coll, next_id) VALUES (?, ?)')->execute(['__encrypted', 1]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

// ---------------- アカウント（本部・管轄・店舗） ----------------
/**
 * ログインのアカウント。種別ごとに見られる店舗が変わる。
 *  - hq（本部）: 全店舗。アカウントの管理、住所録の一括削除、店舗の追加・削除ができる
 *  - area（管轄）: 受け持ちの店舗（複数）
 *  - store（店舗）: その店舗だけ
 * アカウントは種別 accounts に保存する（一覧・保存の共通の窓口からは読めない。パスワードはハッシュで保存）。
 * 本部のアカウントが 1 つも無い間は、config.php の password で「本部（初期設定）」としてログインできる。
 * 本部のアカウントを作ったあとは、config.php に 'master_login' => true を書いたときだけ使える（緊急用）。
 */
const ACCOUNT_ROLES = ['hq' => '本部', 'area' => '管轄', 'store' => '店舗'];

/** @return array<int, array> アカウント（id → 内容） */
function account_rows(PDO $pdo): array
{
    $out = [];
    foreach ($pdo->query("SELECT id, data FROM eo_docs WHERE coll = 'accounts' ORDER BY id") as $row) {
        $a = decode_data($row['data']) ?: [];
        $a['id'] = (int)$row['id'];
        $out[(int)$row['id']] = $a;
    }
    return $out;
}

function find_account_by_login(PDO $pdo, string $loginId): ?array
{
    foreach (account_rows($pdo) as $a) {
        if (strcasecmp((string)($a['login_id'] ?? ''), $loginId) === 0) return $a;
    }
    return null;
}

function active_hq_count(PDO $pdo, ?int $exceptId = null): int
{
    $n = 0;
    foreach (account_rows($pdo) as $a) {
        if ($a['id'] !== $exceptId && ($a['role'] ?? '') === 'hq' && !empty($a['active'])) $n++;
    }
    return $n;
}

/** config.php のパスワードで（本部として）ログインできるか */
function master_login_allowed(PDO $pdo): bool
{
    return !empty(config()['master_login']) || active_hq_count($pdo) === 0;
}

/** アカウントのパスワードの決まり（10 文字以上、英字と数字をまぜる） */
function account_password_problem(string $pw): ?string
{
    if (mb_strlen($pw) < 10) return 'パスワードは 10 文字以上にしてください。';
    if (!preg_match('/[A-Za-z]/', $pw) || !preg_match('/\d/', $pw)) return 'パスワードは英字と数字をまぜてください。';
    return null;
}

/** 店舗 ID の一覧をそろえる */
function int_list(mixed $v): array
{
    $list = is_array($v) ? $v : explode(',', (string)$v);
    $out = [];
    foreach ($list as $x) {
        $x = (int)trim((string)$x);
        if ($x > 0) $out[$x] = $x;
    }
    return array_values($out);
}

/** 画面に返すアカウントの内容（パスワードは返さない） */
function account_public(array $a): array
{
    return [
        'id' => $a['id'] ?? null,
        'login_id' => (string)($a['login_id'] ?? ''),
        'name' => (string)($a['name'] ?? ''),
        'role' => (string)($a['role'] ?? ''),
        'role_label' => ACCOUNT_ROLES[$a['role'] ?? ''] ?? '',
        'store_ids' => int_list($a['store_ids'] ?? []),
        'active' => !empty($a['active']),
        'last_login' => (string)($a['last_login'] ?? ''),
        'master' => !empty($a['master']),
        'single_user' => account_single_user($a),
    ];
}

/**
 * 1 人で使うアカウントか（担当者の選択を省き、アカウントの名前で記録する）。
 * 設定が無いときは、本部・管轄は 1 人用、店舗は複数人で使う。初期設定（config.php のパスワード）は選択あり。
 */
function account_single_user(array $a): bool
{
    if (!empty($a['master'])) return false;
    if (array_key_exists('single_user', $a)) return (bool)$a['single_user'];
    return in_array($a['role'] ?? '', ['hq', 'area'], true);
}

/** config.php のパスワードでログインしたとき（本部・初期設定） */
function master_account(): array
{
    return ['id' => null, 'login_id' => '', 'name' => '本部（初期設定）', 'role' => 'hq', 'store_ids' => [], 'active' => true, 'master' => true];
}

/** ログイン中のアカウントをセッションに入れる */
function sign_in(array $account): void
{
    session_regenerate_id(true);
    $_SESSION['eo_user'] = !empty($account['master']) ? 'master' : (string)$account['login_id'];
    $_SESSION['eo_account'] = ['id' => $account['id'], 'ver' => (int)($account['ver'] ?? 0)];
    $_SESSION['eo_last'] = time();
}

/**
 * セッションのアカウントを読み直す（止めた・パスワードを変えたアカウントは、その時点でログアウトさせる）。
 * 読めなければ null。
 */
function load_session_account(PDO $pdo): ?array
{
    $s = $_SESSION['eo_account'] ?? null;
    if (!is_array($s) || ($s['id'] ?? null) === null) {
        // config.php のパスワードでのログイン（本部のアカウントができたら使えなくなる）
        return master_login_allowed($pdo) ? master_account() : null;
    }
    $a = account_rows($pdo)[(int)$s['id']] ?? null;
    if (!$a || empty($a['active']) || (int)($a['ver'] ?? 0) !== (int)($s['ver'] ?? -1)) return null;
    return $a;
}

/** いまのアカウント（require_login のあとで使う） */
function acct(): array
{
    $a = $GLOBALS['eo_account'] ?? null;
    if (!is_array($a)) fail(401, 'ログインが必要です。');
    return $a;
}
function is_hq(): bool
{
    return (acct()['role'] ?? '') === 'hq';
}
function require_hq(): void
{
    if (!is_hq()) fail(403, 'この操作は本部のアカウントだけができます。');
}
function acct_store_ids(): array
{
    return int_list(acct()['store_ids'] ?? []);
}

/**
 * そのデータがどの店舗のものか。店舗に関係なく共通のデータ（居宅・ケアマネ・希望休など）は null。
 * スタッフは所属店舗（複数・空もある）。
 */
function doc_stores(PDO $pdo, string $coll, string $id, ?array $data): ?array
{
    static $clientStore = [];
    switch ($coll) {
        case 'stores':
            return [(int)$id];
        case 'clients':
        case 'vehicles':
        case 'routes':
            return [(int)($data['store_id'] ?? 0)];
        case 'staff':
            return int_list($data['store_ids'] ?? []);
        case 'shifts':
        case 'daily':
        case 'templates':
            return [(int)explode(':', $id)[0]];
        case 'monthly':
            $cid = explode(':', $id)[0];
            if (!array_key_exists($cid, $clientStore)) {
                $stmt = $pdo->prepare("SELECT data FROM eo_docs WHERE coll = 'clients' AND id = ?");
                $stmt->execute([$cid]);
                $row = $stmt->fetch();
                $clientStore[$cid] = $row ? (int)((decode_data($row['data']) ?: [])['store_id'] ?? 0) : 0;
            }
            return [$clientStore[$cid]];
        default:
            return null;
    }
}

/** いまのアカウントで見られるデータか */
function can_see(PDO $pdo, string $coll, string $id, ?array $data): bool
{
    if (is_hq()) return true;
    $stores = doc_stores($pdo, $coll, $id, $data);
    return $stores === null || (bool)array_intersect($stores, acct_store_ids());
}

/**
 * 保存・削除してよいか（本部以外）。だめなら理由を返す。
 * $old は今のデータ（新しく作るときは null）、$new は保存する内容（削除のときは null）。
 */
function write_problem(PDO $pdo, string $coll, string $id, ?array $old, ?array $new): ?string
{
    if (is_hq()) return null;
    if ($coll === 'stores' && ($old === null || $new === null)) return '店舗の追加・削除は本部のアカウントでしてください。';
    if ($old !== null && !can_see($pdo, $coll, $id, $old)) return 'ほかの店舗のデータは変更できません。';
    if ($new !== null && !can_see($pdo, $coll, $id, $new)) return 'ほかの店舗のデータは保存できません。';
    if ($coll === 'staff') {
        $mine = acct_store_ids();
        $before = int_list($old['store_ids'] ?? []);
        if ($new === null) {
            if (array_diff($before, $mine)) return 'ほかの店舗にも所属しているスタッフは、本部・管轄のアカウントで削除してください。';
        } else {
            $added = array_diff(int_list($new['store_ids'] ?? []), $before);
            if (array_diff($added, $mine)) return '受け持ちではない店舗にスタッフを追加することはできません。';
        }
    }
    return null;
}

// ---------------- スタッフの表示名 ----------------
/**
 * スタッフの表示名をそろえる（苗字だけ。退職以外で同じ苗字の人がいれば、見分けられるまで名前の頭の文字を付ける）。
 * 画面（src/lib/staff-name.ts）と同じ決まり。店舗のアカウントでは全員が見えないため、サーバーで全員分を決め直す。
 * 変えた人数を返す。
 */
function sync_staff_names(PDO $pdo): int
{
    $clean = fn($s) => preg_replace('/[\s\x{3000}]+/u', '', (string)$s) ?? '';
    $rows = [];
    foreach ($pdo->query("SELECT id, data FROM eo_docs WHERE coll = 'staff' ORDER BY id") as $row) $rows[(string)$row['id']] = decode_data($row['data']) ?: [];
    $names = [];
    $groups = [];
    foreach ($rows as $id => $s) {
        $f = $clean($s['family_name'] ?? '');
        if ($f === '') continue;
        $names[$id] = $f;
        if (($s['status'] ?? '在籍') !== '退職') $groups[$f][] = $id;
    }
    foreach ($groups as $family => $ids) {
        if (count($ids) < 2) continue;
        foreach ($ids as $id) {
            $given = mb_str_split($clean($rows[$id]['given_name'] ?? ''));
            $others = [];
            foreach ($ids as $o) if ($o !== $id) $others[] = $clean($rows[$o]['given_name'] ?? '');
            $k = 1;
            while ($k < count($given)) {
                $prefix = implode('', array_slice($given, 0, $k));
                $clash = false;
                foreach ($others as $o) if (str_starts_with($o, $prefix)) $clash = true;
                if (!$clash) break;
                $k++;
            }
            $names[$id] = $family . implode('', array_slice($given, 0, $k));
        }
    }
    $changed = 0;
    foreach ($names as $id => $name) {
        if (($rows[$id]['name'] ?? '') === $name) continue;
        $rows[$id]['name'] = $name;
        put_doc($pdo, 'staff', (string)$id, $rows[$id]);
        $changed++;
    }
    return $changed;
}
