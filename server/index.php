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
        $expected = (string)(config()['password'] ?? '');
        if ($expected === '' || $expected === 'ここにパスワードを入れる') fail(500, 'config.php でパスワードを設定してください。');
        $pdo = db();
        // 続けて間違えたら、しばらくログインできないようにする（総当たり対策）
        $locked = login_locked_for($pdo);
        if ($locked > 0) {
            fail(429, 'パスワードを続けて間違えたため、ログインを止めています。あと ' . (int)ceil($locked / 60) . ' 分ほど待ってからお試しください。');
        }
        if (!hash_equals($expected, $password)) {
            usleep(800000);
            $lock = login_failed($pdo);
            audit_write($pdo, null, $lock ? 'ログイン停止' : 'ログイン失敗', [], $lock ? ['理由' => 'パスワードを' . LOGIN_MAX_FAILS . '回続けて間違えました'] : []);
            if ($lock) fail(429, 'パスワードを ' . LOGIN_MAX_FAILS . ' 回続けて間違えたため、' . (int)($lock / 60) . ' 分間ログインを止めます。');
            fail(401, 'パスワードが違います。');
        }
        login_succeeded($pdo);
        session_regenerate_id(true);
        $_SESSION['eo_user'] = 'staff';
        $_SESSION['eo_last'] = time();
        audit_write($pdo, null, 'ログイン', []);
        json_out(['ok' => true, 'idle_minutes' => (int)(idle_seconds() / 60)]);
    }

    case 'logout': {
        require_ajax();
        if (!empty($_SESSION['eo_user'])) audit_write(db(), null, 'ログアウト', [], ['理由' => (string)(body()['reason'] ?? '')]);
        $_SESSION = [];
        session_destroy();
        json_out(['ok' => true]);
    }

    case 'me': {
        require_login();
        db();
        json_out(['user' => $_SESSION['eo_user'], 'ai' => trim((string)(config()['anthropic_api_key'] ?? '')) !== '', 'idle_minutes' => (int)(idle_seconds() / 60)]);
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
        $stmt = db()->prepare($sql . ' ORDER BY id');
        $stmt->execute($args);
        $docs = [];
        foreach ($stmt as $row) {
            $docs[] = ['id' => $row['id'], 'data' => decode_data($row['data']), 'updated_at' => $row['updated_at']];
        }
        json_out(['docs' => $docs]);
    }

    case 'get': {
        require_login();
        $coll = check_coll((string)($_GET['c'] ?? ''));
        $id = check_id((string)($_GET['id'] ?? ''));
        $stmt = db()->prepare('SELECT data, updated_at FROM eo_docs WHERE coll = ? AND id = ?');
        $stmt->execute([$coll, $id]);
        $row = $stmt->fetch();
        json_out(['doc' => $row ? ['id' => $id, 'data' => decode_data($row['data']), 'updated_at' => $row['updated_at']] : null]);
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
            if ($staffTouched) assign_staff_codes($pdo);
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
        foreach ($stmt as $row) $out[] = ['id' => $row['id']] + (decode_data($row['data']) ?: []);
        json_out(['entries' => $out]);
    }

    case 'clear_addresses': {
        // 住所録を消す（全店舗の利用者の住所・位置と、住所から位置を調べたときの控え）
        if ($method !== 'POST') fail(405, 'POST で送信してください。');
        require_login();
        require_ajax();
        $pdo = db();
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
