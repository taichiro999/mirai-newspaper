# みらい新聞（音読WEB版）

毎日（または週2〜3回）声に出して音読し、「一次情報を自分の目で確認する力」「問いを立てる力」「仮説と理由を持って決断する力」「画面の外で行動するリアル体験」を楽しく鍛えるための静的Webこども新聞アプリです。

ビルド不要の Vanilla HTML / CSS / ES Modules で構成されており、GitHub Pages や Cloudflare Pages にそのまま公開して iPad Safari の「ホーム画面に追加」からアプリ感覚で利用できます。

---

## 主な機能

- **音読モード（デフォルトON）**: ルビと行が重ならないゆったり行間・段落タップハイライト（「いまここを読む」）・音読タイマー・Web Speech API お手本読み上げ（ゆっくり 0.8x / ふつう 1.0x）
- **ふりがな（ルビ）＆タップ辞書**: `{漢字|ふりがな}` と `[[辞書語句]]` / `[[辞書キー|{漢字|ふりがな}]]` 記法に対応。タップで意味・身近なたとえを表示し、緑のチェック済み状態に変化
- **かんたんことば辞典モーダル**: 検索・カテゴリ絞り込み・「わかった！」チェック対応
- **脱線防止 YouTube プレイヤー**: `youtube-nocookie.com` を利用し、再生終了と同時に全面オーバーレイで関連動画を完全ブロック
- **一次情報確認クッション**: 外部リンク遷移前にドメインとURLを確認するクッションモーダルを表示
- **思考アウトプット＆6スタンプカード**: 2ステップ決断ミッション、問いノート（ヒント・追加・削除・コピー）、今日の1語ミニクイズ、リアル・ミッション、全6スタンプ達成の「マスター達成！」バッジ
- **バックナンバー切替**: `data/issues/index.json` から自動生成（`?issue=YYYY-MM-DD` の直接指定にも対応）
- **プライバシー配慮**: `<meta name="robots" content="noindex, nofollow">` および `robots.txt`（`Disallow: /`）を設定済み。学習記録は端末の `localStorage` のみに保存

---

## ディレクトリ構成

```text
mirai-newspaper/
├── index.html                  # メインシェル（マストヘッド・ナビ・各モーダル）
├── manifest.json               # iPad / スマホ ホーム画面追加用 PWA 設定
├── robots.txt                  # 検索エンジン除け（Disallow: /）
├── css/
│   └── style.css               # クリーム紙面テーマ、ルビ調整、音読ハイライト、スタンプ演出
├── js/
│   ├── app.js                  # エントリーポイント・状態管理・描画統括
│   ├── markup.js               # {漢字|ふりがな} & [[辞書語句]] リッチテキストパーサー
│   ├── ondoku.js               # 音読タイマー・Web Speech API 読み上げ
│   └── youtube-guard.js        # 脱線防止 YouTube IFrame Player API 制御
├── data/
│   └── issues/
│       ├── index.json          # 発行号一覧（バックナンバー切替用）
│       └── 2026-12-20.json     # 創刊第1号データ
├── assets/
│   ├── icons/                  # ファビコン・iPad ホーム画面用アプリアイコン
│   └── images/
│       ├── 2026-12-20_space.jpg
│       └── 2026-12-20_rail.jpg
└── README.md
```

---

## ローカルでの動作確認

`fetch()` で JSON を読み込むため、ローカル HTTP サーバー経由で開きます。

```bash
cd mirai-newspaper
python3 -m http.server 8765
```

ブラウザで `http://localhost:8765/` を開いて確認してください。

---

## GitHub Pages への公開手順（無料・push 自動公開）

1. GitHub で新規リポジトリ（例：`mirai-newspaper`）を作成します。
2. ローカルの `mirai-newspaper/` ディレクトリを push します。
   ```bash
   cd mirai-newspaper
   git init
   git add .
   git commit -m "創刊第1号を公開"
   git branch -M main
   git remote add origin https://github.com/<ユーザー名>/mirai-newspaper.git
   git push -u origin main
   ```
3. GitHub リポジトリの **Settings → Pages** を開きます。
4. **Build and deployment** の Source を **Deploy from a branch** にし、Branch を **`main` / `/ (root)`** に設定して **Save** をクリックします。
5. 1〜2分ほどで `https://<ユーザー名>.github.io/mirai-newspaper/` が公開されます。

---

## Cloudflare Pages への公開手順（身内限定アクセスが必要な場合）

将来的に家族限定記事などを載せる場合は Cloudflare Pages + Cloudflare Access の組み合わせがおすすめです。

1. Cloudflare ダッシュボードで **Workers & Pages → Create → Pages → Connect to Git** を選択し、上記 GitHub リポジトリを連携します。
2. ビルド設定は以下のようにします（ビルド不要のため空欄でOK）：
   - **Framework preset**: `None`
   - **Build command**: （空欄）
   - **Build output directory**: `/`（または `.`）
3. デプロイ後、必要に応じて **Zero Trust → Access → Applications** から家族のメールアドレスのみ許可するポリシーを追加すると、家族限定の安全公開ができます。

---

## iPad でアプリのように使う（ホーム画面に追加）

1. iPad の **Safari** で公開URLを開きます。
2. 画面右上の **共有ボタン（□↑）** をタップします。
3. **「ホーム画面に追加」** を選び、名前を確認して「追加」をタップします。
4. アプリアイコンがホーム画面に並び、タップするとアドレスバーなしのフルスクリーンで起動します。

---

## 毎号の更新手順（JSON追加のみ）

UI（HTML/CSS/JS）を触らず、以下の2ファイルだけで新号を追加できます。

1. 記事イラストを `assets/images/YYYY-MM-DD_*.jpg` に配置します。
2. 新しい号の JSON ファイルを `data/issues/YYYY-MM-DD.json` として作成します（`2026-12-20.json` をテンプレートに流用）。
3. `data/issues/index.json` の `latest` を新しい号IDに変更し、`issues` 配列の先頭に1件追加します。
4. `git add . && git commit -m "第2号を追加" && git push` で自動公開されます。

---

## 毎週日曜あさ8時 自動発刊（GitHub Actions）

`.github/workflows/weekly-issue.yml` により、**毎週日曜 あさ 07:00（日本時間）** に自動で発刊処理が走り、あさ8時までに GitHub Pages へ公開されます。

### 仕組み
- **今週末（2026年12月20日 日曜）**：すでに用意済みの `data/issues/2026-12-20.json`（創刊 第1号）を自動で最新号（`latest`）に切り替えて公開します（APIキー不要）。
- **来週以降（2026年12月27日〜毎週日曜）**：Gemini API（Google検索グラウンディング付き）で直近1週間の実ニュースから新号JSONを自動生成し、`index.json` を更新して公開します。

### 初期設定（1回だけ・来週以降の新号自動生成用）
1. [Google AI Studio](https://aistudio.google.com/apikey) で Gemini API キーを発行します。
2. GitHub リポジトリ `taichiro999/mirai-newspaper` の **Settings → Secrets and variables → Actions** を開きます。
3. **New repository secret** をクリックし、以下のように登録します：
   - **Name**: `GEMINI_API_KEY`
   - **Secret**: 発行した API キー
4. いつでも **Actions →「毎週日曜 みらい新聞 自動発刊」→ Run workflow** から手動テスト・テーマ指定発刊もできます。
