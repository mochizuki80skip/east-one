<?php
/**
 * East-one 業務サポート API（Xサーバー レンタルサーバー用）
 *
 * データはすべて「種別(coll) + ID + JSON」の形で保存する。
 * シフト・送迎・時間割の自動作成などの計算はブラウザ側で行う。
 */
declare(strict_types=1);

// ---- どんなエラーでも JSON で原因を返す（画面に「サーバーの応答が正しくありません」とだけ出るのを防ぐ） ----
ini_set('display_errors', '0');
header_remove('X-Powered-By');
error_reporting(E_ALL);
ob_start();

function eo_emergency_json(int $status, string $message): void
{
    while (ob_get_level() > 0) ob_end_clean();
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
    }
    // サーバー上のフォルダの場所は表示しない
    $message = preg_replace('#/(?:[^\s\'"/]+/)+#', '', $message) ?? $message;
    echo json_encode(['error' => $message], JSON_UNESCAPED_UNICODE);
}

set_exception_handler(function (Throwable $e): void {
    error_log('[east-one] ' . $e);
    eo_emergency_json(500, 'サーバー内部のエラー: ' . $e->getMessage() . '（' . basename($e->getFile()) . ':' . $e->getLine() . '）');
});

register_shutdown_function(function (): void {
    $e = error_get_last();
    if ($e && in_array($e['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true)) {
        error_log('[east-one] ' . $e['message']);
        eo_emergency_json(500, 'サーバー内部のエラー: ' . $e['message'] . '（' . basename($e['file']) . ':' . $e['line'] . '）');
    }
});

foreach (['lib.php', 'report.php'] as $f) {
    if (!is_file(__DIR__ . '/' . $f)) {
        eo_emergency_json(500, "api フォルダに {$f} がありません。アップロードし直してください。");
        exit;
    }
}

require __DIR__ . '/lib.php';

// 状態の確認（ログイン不要。パスワードや PHP の版などの中身は返さない）
if (($_GET['action'] ?? '') === 'check') {
    $check = server_check();
    unset($check['php']);
    json_out($check);
}

// 接続元の制限（config.php の 'allowed_ips' に IP を書くと、その場所からだけ使える。書かなければ制限なし）
$allowedIps = (array)(config()['allowed_ips'] ?? []);
if ($allowedIps && !in_array(client_ip(), $allowedIps, true)) fail(403, 'この場所（ネットワーク）からは使えません。');

start_session();
$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

switch ($action) {
    case 'login': {
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_ajax();
        $password = (string)(body()['password'] ?? '');
        $loginId = trim((string)(body()['login_id'] ?? ''));
        $expected = (string)(config()['password'] ?? '');
        if ($expected === '' || $expected === 'ここにパスワードを入れる') fail(500, 'config.php でパスワードを設定してください。');
        $pdo = db();
        // 続けて間違えたら、しばらくログインできないようにする（総当たり対策）
        $locked = login_locked_for($pdo);
        if ($locked > 0) {
            fail(429, 'パスワードを続けて間違えたため、ログインを止めています。あと ' . (int)ceil($locked / 60) . ' 分ほど待ってからお試しください。');
        }
        // ログイン ID が空なら config.php のパスワード（本部のアカウントを作るまでの初期設定用）
        $account = null;
        if ($loginId === '') {
            if (!master_login_allowed($pdo)) fail(400, 'ログイン ID を入れてください。');
            if (hash_equals($expected, $password)) $account = master_account();
        } else {
            $found = find_account_by_login($pdo, $loginId);
            // 見つからないときも同じくらい時間をかける（ID があるかどうかを分からないようにする）
            $hash = (string)($found['password_hash'] ?? '$2y$10$XLkfaPf6TjwMb2VG2PvqVuTcUkruVCEuNxuPeJ1cAok//3unD9EQ6');
            if (password_verify($password, $hash) && $found && !empty($found['active'])) $account = $found;
        }
        if ($account === null) {
            usleep(800000);
            $lock = login_failed($pdo);
            $who = $loginId !== '' ? (find_account_by_login($pdo, $loginId) ?? ['name' => "（ID: " . mb_substr($loginId, 0, 32) . "）"]) : ['name' => '（ID なし）'];
            audit_write($pdo, null, $lock ? 'ログイン停止' : 'ログイン失敗', [], $lock ? ['理由' => 'パスワードを' . LOGIN_MAX_FAILS . '回続けて間違えました'] : [], $who);
            if ($lock) fail(429, 'パスワードを ' . LOGIN_MAX_FAILS . ' 回続けて間違えたため、' . (int)($lock / 60) . ' 分間ログインを止めます。');
            fail(401, $loginId === '' ? 'パスワードが違います。' : 'ログイン ID かパスワードが違います。');
        }
        login_succeeded($pdo);
        if (empty($account['master'])) {
            if (password_needs_rehash((string)$account['password_hash'], PASSWORD_DEFAULT)) $account['password_hash'] = password_hash($password, PASSWORD_DEFAULT);
            $account['last_login'] = now();
            $row = $account;
            unset($row['id']);
            put_doc($pdo, 'accounts', (string)$account['id'], $row);
        }
        sign_in($account);
        audit_write($pdo, null, 'ログイン', [], [], $account);
        json_out(['ok' => true, 'idle_minutes' => (int)(idle_seconds() / 60), 'account' => account_public($account)]);
    }

    case 'logout': {
        require_ajax();
        if (!empty($_SESSION['eo_user'])) {
            $pdo = db();
            audit_write($pdo, null, 'ログアウト', [], ['理由' => (string)(body()['reason'] ?? '')], load_session_account($pdo));
        }
        $_SESSION = [];
        session_destroy();
        json_out(['ok' => true]);
    }

    case 'me': {
        require_login();
        db();
        json_out([
            'user' => $_SESSION['eo_user'],
            'ai' => trim((string)(config()['anthropic_api_key'] ?? '')) !== '',
            'idle_minutes' => (int)(idle_seconds() / 60),
            'account' => account_public(acct()),
        ]);
    }

    case 'list': {
        require_login();
        $coll = check_coll((string)($_GET['c'] ?? ''));
        $sql = 'SELECT id, data, updated_at FROM eo_docs WHERE coll = ?';
        $args = [$coll];
        if (isset($_GET['from'])) { $sql .= ' AND id >= ?'; $args[] = check_id((string)$_GET['from']); }
        if (isset($_GET['to'])) { $sql .= ' AND id <= ?'; $args[] = check_id((string)$_GET['to']); }
        if (isset($_GET['prefix'])) { $sql .= ' AND id LIKE ?'; $args[] = check_id((string)$_GET['prefix']) . '%'; }
        if (isset($_GET['suffix'])) { $sql .= ' AND id LIKE ?'; $args[] = '%' . check_id((string)$_GET['suffix']); }
        $pdo = db();
        $stmt = $pdo->prepare($sql . ' ORDER BY id');
        $stmt->execute($args);
        $docs = [];
        foreach ($stmt->fetchAll() as $row) {
            $data = decode_data($row['data']);
            // 受け持ちではない店舗のデータは返さない
            if (!can_see($pdo, $coll, (string)$row['id'], $data)) continue;
            $docs[] = ['id' => $row['id'], 'data' => $data, 'updated_at' => $row['updated_at']];
        }
        json_out(['docs' => $docs]);
    }

    case 'get': {
        require_login();
        $coll = check_coll((string)($_GET['c'] ?? ''));
        $id = check_id((string)($_GET['id'] ?? ''));
        $pdo = db();
        $stmt = $pdo->prepare('SELECT data, updated_at FROM eo_docs WHERE coll = ? AND id = ?');
        $stmt->execute([$coll, $id]);
        $row = $stmt->fetch();
        $data = $row ? decode_data($row['data']) : null;
        if ($row && !can_see($pdo, $coll, $id, $data)) $row = false;
        json_out(['doc' => $row ? ['id' => $id, 'data' => $data, 'updated_at' => $row['updated_at']] : null]);
    }

    case 'batch': {
        // 複数の保存・削除を 1 回でまとめて行う（途中で失敗したら全部取り消し）
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $ops = body()['ops'] ?? null;
        if (!is_array($ops) || count($ops) > 2000) fail(400, '保存内容が正しくありません。');
        $pdo = db();
        // 誰の操作か（担当者番号）を確かめる
        $operator = require_operator($pdo);
        $results = [];
        $logItems = [];
        $staffTouched = false;
        $pdo->beginTransaction();
        try {
            foreach ($ops as $op) {
                $coll = check_coll((string)($op['c'] ?? ''));
                if (($op['op'] ?? '') === 'delete') {
                    $id = check_id((string)($op['id'] ?? ''));
                    $sel = $pdo->prepare('SELECT data FROM eo_docs WHERE coll = ? AND id = ?');
                    $sel->execute([$coll, $id]);
                    $cur = $sel->fetch();
                    if ($cur && ($why = write_problem($pdo, $coll, $id, decode_data($cur['data']) ?: [], null))) fail(403, $why);
                    $logItems[] = ['op' => '削除', 'target' => audit_target($pdo, $coll, $id, null)];
                    $pdo->prepare('DELETE FROM eo_docs WHERE coll = ? AND id = ?')->execute([$coll, $id]);
                    $results[] = ['c' => $coll, 'id' => $id];
                    continue;
                }
                $data = $op['data'] ?? null;
                if (!is_array($data)) fail(400, '保存内容が正しくありません。');
                $rawId = isset($op['id']) && $op['id'] !== null && $op['id'] !== '' ? (string)$op['id'] : '';
                if ($rawId === '') {
                    if (!in_array($coll, NUMBERED, true)) fail(400, 'ID が必要です。');
                    $rawId = (string)next_id($pdo, $coll);
                }
                $id = check_id($rawId);
                if (in_array($coll, NUMBERED, true)) $data['id'] = (int)$id;
                $sel = $pdo->prepare('SELECT data, updated_at FROM eo_docs WHERE coll = ? AND id = ?' . (is_mysql($pdo) ? ' FOR UPDATE' : ''));
                $sel->execute([$coll, $id]);
                $row = $sel->fetch();
                $old = $row ? (decode_data($row['data']) ?: []) : null;
                if ($why = write_problem($pdo, $coll, $id, $old, $data)) fail(403, $why);
                if ($coll === 'staff' && $old !== null && !is_hq()) {
                    // 受け持ちではない店舗の所属は、画面に出ていないので消さずに残す
                    $keep = array_diff(int_list($old['store_ids'] ?? []), acct_store_ids());
                    $data['store_ids'] = implode(',', array_values(array_unique(array_merge(int_list($data['store_ids'] ?? []), $keep))));
                }
                if ($coll === 'staff') {
                    // 担当者番号は画面から送られてこなくても消さない（無ければあとで振る）。"new" は作り直し（カードをなくしたとき）
                    if (($data['code'] ?? '') === 'new') unset($data['code']);
                    elseif (($data['code'] ?? '') === '' && ($old['code'] ?? '') !== '') $data['code'] = $old['code'];
                    $staffTouched = true;
                }
                // 版（rev）付きの保存: 画面を開いたあとに別の端末で保存されていたら、上書きせずに知らせる
                $rev = null;
                if (array_key_exists('rev', $op) && $op['rev'] !== null) {
                    $current = $row ? (int)($old['_rev'] ?? 0) : 0;
                    if ($current !== (int)$op['rev']) {
                        $pdo->rollBack();
                        json_out(['error' => '別のパソコン・端末で先に保存されています。', 'conflict' => ['c' => $coll, 'id' => $id, 'rev' => $current, 'updated_at' => $row['updated_at'] ?? null]], 409);
                    }
                    $rev = $current + 1;
                    $data['_rev'] = $rev;
                }
                $changed = audit_changed_keys($old, $data);
                // 最後に保存した担当者（画面の「最終保存 〇〇さん」に使う）
                $data['_by'] = (string)($operator['name'] ?? '');
                $data['_by_id'] = $operator['id'] ?? null;
                $data['_at'] = now();
                put_doc($pdo, $coll, $id, $data);
                if ($old === null || $changed) {
                    $logItems[] = ['op' => $old === null ? '追加' : '変更', 'target' => audit_target($pdo, $coll, $id, $data), 'fields' => $changed];
                }
                $results[] = ['c' => $coll, 'id' => $id] + ($rev !== null ? ['rev' => $rev] : []);
            }
            if ($staffTouched) {
                sync_staff_names($pdo);
                assign_staff_codes($pdo);
            }
            if ($logItems) audit_write($pdo, $operator, '保存', array_slice($logItems, 0, 300), count($logItems) > 300 ? ['ほか' => count($logItems) - 300 . '件'] : []);
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        json_out(['results' => $results]);
    }

    case 'operator': {
        // 担当者番号（担当者カードのバーコード）を確かめる
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $found = find_operator(db(), (string)(body()['code'] ?? ''));
        if (!$found) {
            usleep(300000);
            fail(404, '担当者が見つかりません。名前を選び直すか、番号を確かめてください。');
        }
        json_out(['id' => $found['id'], 'name' => $found['name']]);
    }

    case 'ensure_codes': {
        // 担当者番号がまだ無いスタッフに番号を振る（担当者カードの印刷・スタッフ一覧で使う）
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $pdo = db();
        $pdo->beginTransaction();
        $n = assign_staff_codes($pdo);
        if ($n) audit_write($pdo, ['id' => null, 'name' => '自動処理'], '担当者番号を発行', [], ['人数' => $n]);
        $pdo->commit();
        json_out(['assigned' => $n]);
    }

    case 'audit': {
        // 画面での操作（書き出し・印刷など）を履歴に残す
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $pdo = db();
        $operator = require_operator($pdo);
        $action = mb_substr(trim((string)(body()['action'] ?? '')), 0, 40);
        $target = mb_substr(trim((string)(body()['target'] ?? '')), 0, 200);
        if ($action === '') fail(400, '操作の内容がありません。');
        audit_write($pdo, $operator, $action, [['op' => $action, 'target' => $target]]);
        json_out(['ok' => true]);
    }

    case 'audit_list': {
        // 操作履歴（新しい順）
        require_login();
        $jst = new DateTimeZone('Asia/Tokyo');
        $from = preg_replace('/\D/', '', (string)($_GET['from'] ?? '')) ?: (new DateTimeImmutable('-7 days', $jst))->format('Ymd');
        $to = preg_replace('/\D/', '', (string)($_GET['to'] ?? '')) ?: (new DateTimeImmutable('now', $jst))->format('Ymd');
        $stmt = db()->prepare("SELECT id, data FROM eo_docs WHERE coll = 'audit' AND id >= ? AND id < ? ORDER BY id DESC LIMIT 2000");
        $stmt->execute([substr($from, 0, 8), substr($to, 0, 8) . '99']);
        $out = [];
        $hq = is_hq();
        $mine = acct_store_ids();
        foreach ($stmt as $row) {
            $e = decode_data($row['data']) ?: [];
            // 本部以外は、受け持ちの店舗のアカウントでの操作だけ
            if (!$hq && !array_intersect(int_list($e['account_stores'] ?? []), $mine)) continue;
            $out[] = ['id' => $row['id']] + $e;
        }
        json_out(['entries' => $out]);
    }

    case 'clear_addresses': {
        // 住所録を消す（全店舗の利用者の住所・位置と、住所から位置を調べたときの控え）
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $pdo = db();
        require_hq();
        $operator = require_operator($pdo);
        $pdo->beginTransaction();
        try {
            $cleared = 0;
            $rows = $pdo->query("SELECT id, data FROM eo_docs WHERE coll = 'clients'" . (is_mysql($pdo) ? ' FOR UPDATE' : ''))->fetchAll();
            foreach ($rows as $row) {
                $c = decode_data($row['data']) ?: [];
                if (($c['address'] ?? '') === '' && ($c['geo_address'] ?? '') === '' && ($c['lat'] ?? null) === null && ($c['lng'] ?? null) === null) continue;
                $c['address'] = '';
                $c['geo_address'] = '';
                $c['lat'] = null;
                $c['lng'] = null;
                put_doc($pdo, 'clients', (string)$row['id'], $c);
                $cleared++;
            }
            $del = $pdo->prepare("DELETE FROM eo_docs WHERE coll = 'geocode'");
            $del->execute();
            $cache = $del->rowCount();
            audit_write($pdo, $operator, '住所録を削除', [['op' => '削除', 'target' => "利用者の住所 {$cleared}名"]], ['位置の控え' => "{$cache}件"]);
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        json_out(['clients' => $cleared, 'cache' => $cache]);
    }

    case 'accounts': {
        // アカウントの一覧（本部だけ）
        require_login();
        require_hq();
        $pdo = db();
        json_out(['accounts' => array_values(array_map('account_public', account_rows($pdo))), 'master_allowed' => master_login_allowed($pdo)]);
    }

    case 'account_save': {
        // アカウントを作る・直す（本部だけ）。password を入れたときだけパスワードを変える
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        require_hq();
        $pdo = db();
        $operator = require_operator($pdo);
        $b = body();
        $id = (int)($b['id'] ?? 0);
        $rows = account_rows($pdo);
        $old = $id ? ($rows[$id] ?? null) : null;
        if ($id && !$old) fail(404, 'アカウントが見つかりません。');
        $loginId = trim((string)($b['login_id'] ?? ''));
        $name = trim((string)($b['name'] ?? ''));
        $role = (string)($b['role'] ?? '');
        $stores = int_list($b['store_ids'] ?? []);
        $active = !empty($b['active']);
        // 1 人で使うか（指定が無ければ、本部・管轄は 1 人用、店舗は複数人）
        $singleUser = array_key_exists('single_user', $b) ? !empty($b['single_user']) : in_array($role, ['hq', 'area'], true);
        $password = (string)($b['password'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_.\-]{3,32}$/', $loginId)) fail(400, 'ログイン ID は半角の英数字（3〜32 文字。- _ . も使えます）にしてください。');
        foreach ($rows as $r) {
            if ($r['id'] !== $id && strcasecmp((string)($r['login_id'] ?? ''), $loginId) === 0) fail(400, 'そのログイン ID はもう使われています。');
        }
        if ($name === '' || mb_strlen($name) > 40) fail(400, 'アカウントの名前（例: 三島店、本部、東部管轄）を入れてください。');
        if (!isset(ACCOUNT_ROLES[$role])) fail(400, '種別（本部・管轄・店舗）を選んでください。');
        if ($role === 'hq') $stores = [];
        if ($role === 'store' && count($stores) !== 1) fail(400, '店舗のアカウントは、店舗を 1 つ選んでください。');
        if ($role === 'area' && count($stores) < 1) fail(400, '管轄のアカウントは、受け持つ店舗を選んでください。');
        if (!$old && $password === '') fail(400, 'パスワードを入れてください。');
        if ($password !== '' && ($why = account_password_problem($password))) fail(400, $why);
        $me = acct();
        if ($old && ($me['id'] ?? null) === $id && ($role !== 'hq' || !$active)) fail(400, '自分のアカウントの種別を変えたり、止めたりすることはできません。');
        if ($old && ($old['role'] ?? '') === 'hq' && !empty($old['active']) && ($role !== 'hq' || !$active) && active_hq_count($pdo, $id) === 0) {
            fail(400, '本部のアカウントが無くなってしまうため変更できません。先に別の本部アカウントを作ってください。');
        }
        $data = [
            'login_id' => $loginId,
            'name' => $name,
            'role' => $role,
            'store_ids' => $stores,
            'active' => $active,
            'single_user' => $singleUser,
            'password_hash' => $password !== '' ? password_hash($password, PASSWORD_DEFAULT) : (string)($old['password_hash'] ?? ''),
            // パスワードを変えた・止めたときは、そのアカウントでログイン中の端末をログアウトさせる
            'ver' => (int)($old['ver'] ?? 0) + ($password !== '' || ($old && !$active) ? 1 : 0),
            'last_login' => (string)($old['last_login'] ?? ''),
            'created_at' => (string)($old['created_at'] ?? now()),
        ];
        $pdo->beginTransaction();
        $newId = $id ?: next_id($pdo, 'accounts');
        put_doc($pdo, 'accounts', (string)$newId, $data);
        $changed = [];
        foreach (['login_id' => 'ログイン ID', 'name' => '名前', 'role' => '種別', 'store_ids' => '店舗', 'active' => '使用中', 'single_user' => '1人で使う'] as $k => $label) {
            if (!$old || json_encode($old[$k] ?? null) !== json_encode($data[$k])) $changed[] = $label;
        }
        if ($password !== '') $changed[] = 'パスワード';
        audit_write($pdo, $operator, '保存', [['op' => $old ? '変更' : '追加', 'target' => 'アカウント ' . $name . '（' . ACCOUNT_ROLES[$role] . '）', 'fields' => $changed]]);
        $pdo->commit();
        // 初期設定（config.php のパスワード）でログイン中に本部アカウントを作ったら、作ったアカウントで入り直してもらう
        json_out(['id' => $newId, 'relogin' => !empty($me['master']) && !master_login_allowed($pdo)]);
    }

    case 'account_delete': {
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        require_hq();
        $pdo = db();
        $operator = require_operator($pdo);
        $id = (int)(body()['id'] ?? 0);
        $old = account_rows($pdo)[$id] ?? null;
        if (!$old) fail(404, 'アカウントが見つかりません。');
        if ((acct()['id'] ?? null) === $id) fail(400, '自分のアカウントは削除できません。');
        if (($old['role'] ?? '') === 'hq' && !empty($old['active']) && active_hq_count($pdo, $id) === 0) fail(400, '本部のアカウントが無くなってしまうため削除できません。');
        $pdo->beginTransaction();
        $pdo->prepare("DELETE FROM eo_docs WHERE coll = 'accounts' AND id = ?")->execute([(string)$id]);
        audit_write($pdo, $operator, '保存', [['op' => '削除', 'target' => 'アカウント ' . ($old['name'] ?? '') . '（' . (ACCOUNT_ROLES[$old['role'] ?? ''] ?? '') . '）']]);
        $pdo->commit();
        json_out(['ok' => true]);
    }

    case 'account_password': {
        // 自分のアカウントのパスワードを変える
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $pdo = db();
        $me = acct();
        if (!empty($me['master'])) fail(400, '初期設定のパスワードは config.php で変えてください。');
        $current = (string)(body()['current'] ?? '');
        $next = (string)(body()['next'] ?? '');
        if (!password_verify($current, (string)($me['password_hash'] ?? ''))) {
            usleep(800000);
            fail(400, '今のパスワードが違います。');
        }
        if ($why = account_password_problem($next)) fail(400, $why);
        if ($current === $next) fail(400, '今と同じパスワードです。');
        $row = $me;
        unset($row['id']);
        $row['password_hash'] = password_hash($next, PASSWORD_DEFAULT);
        $row['ver'] = (int)($me['ver'] ?? 0) + 1;
        $pdo->beginTransaction();
        put_doc($pdo, 'accounts', (string)$me['id'], $row);
        audit_write($pdo, null, 'パスワード変更', [['op' => '変更', 'target' => 'アカウント ' . ($me['name'] ?? '')]]);
        $pdo->commit();
        // この端末はログインしたままにする（ほかの端末はログアウト）
        $_SESSION['eo_account']['ver'] = $row['ver'];
        json_out(['ok' => true]);
    }

    case 'generate': {
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $prompt = trim((string)(body()['prompt'] ?? ''));
        if ($prompt === '' || mb_strlen($prompt) > 20000) fail(400, '作成の材料が正しくありません。');
        require __DIR__ . '/report.php';
        session_write_close();
        json_out(generate_report($prompt));
    }

    case 'geocode': {
        // 住所 → 緯度・経度（送迎の「近い順・遠い順」に使う）
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $q = trim((string)(body()['q'] ?? ''));
        if ($q === '' || mb_strlen($q) > 200) fail(400, '住所が正しくありません。');
        if (!is_file(__DIR__ . '/geocode.php')) fail(500, 'api フォルダに geocode.php がありません。アップロードしてください。');
        require __DIR__ . '/geocode.php';
        session_write_close();
        json_out(['result' => geocode_address($q)]);
    }

    default:
        fail(404, '不明な操作です。');
}
