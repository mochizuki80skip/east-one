<?php
/**
 * East-one 業務サポート 設定ファイル
 * このファイルを config.php という名前でコピーして、値を書き換えてください。
 * （config.php はブラウザから読めないよう .htaccess で保護しています）
 */
return [
    // ログイン用のパスワード（推測されにくいものにしてください）
    'password' => 'ここにパスワードを入れる',

    // データベース（Xサーバーのサーバーパネル「MySQL設定」で作成したもの）
    'db' => [
        'driver' => 'mysql',
        'host' => 'localhost',
        'name' => 'xxxxx_eastone',   // MySQLデータベース名
        'user' => 'xxxxx_eastone',   // MySQLユーザー名
        'pass' => 'MySQLのパスワード',
    ],
    // MySQL を使わずファイル1つで動かす場合（動作確認用）は上を消して次を使う
    // 'db' => ['driver' => 'sqlite', 'path' => __DIR__ . '/data/east-one.sqlite'],

    // 月次報告の文章作成に使う Claude API キー（空欄なら簡易テンプレートで作成）
    'anthropic_api_key' => '',
    'model' => 'claude-opus-5',

    // ログインの有効時間（時間）
    'session_hours' => 12,
    // 何も操作しないまま、この時間（時間）がたったら自動でログアウトします（書かなければ 4 時間）
    // 'idle_hours' => 4,

    // 使える場所（IP アドレス）を限る場合だけ書きます。例: 事業所の固定 IP
    // 'allowed_ips' => ['203.0.113.10'],

    // 本部のアカウントのパスワードを全員が忘れたときだけ true にします（緊急用）。
    // ログイン ID を空にして、上の password で本部としてログインできます。直したら必ず消してください。
    // 'master_login' => true,
];
