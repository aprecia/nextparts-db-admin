# CLAUDE.md — NEXTPARTS 商品DB管理

このファイルはClaude Codeがセッション開始時に自動で読み込む前提知識です。
内容が実態とズレたら随時更新すること（Claudeへの依頼でも可）。

## 事業の前提

- 運営: 株式会社アプレシア（aprecia）
- 事業: 自動車部品（NEXTPARTS）の販売。主な販路はヤフオク
- 商品データの流れ: **Supabase（本リポジトリのDB）→ `ne_export`（ネクストエンジン商品CSV形式のビュー）→ ネクストエンジン → ヤフオク出品**
  - ※NEへの反映方法（CSV手動アップロードかAPI連携か）は要確認

## システム構成

- 本リポジトリは **index.html 1枚の静的Webアプリ**（商品DB入力用）
- 配信: GitHub Pages https://aprecia.github.io/nextparts-db-admin/ （index.html修正→pushで反映）
- バックエンド: Supabase（プロジェクトID: `mmdindajwedeaseadrnq`）
  - 認証: Supabase Auth（社内メンバーをダッシュボードから手動追加）
  - 全テーブルRLS設定済み。ページ埋め込みのキーはanonキーなので公開OK
  - **自動処理（バッチ・cron）を作る場合はservice roleキーが必要になるため、静的ページ内ではなくGitHub ActionsかSupabase Edge Functionsで動かすこと**

## データモデル（Supabaseテーブル）

カラム名は日本語が混在。以下は index.html のクエリ（PostgRESTの埋め込みJOIN・
外部キーエラー処理・upsertのonConflict指定）から確認した構造。
※Supabaseへの直接照会はこの環境のegressポリシーで不可のため、DB内部のみで
完結する定義（ビューのSQL・トリガー・採番ロジック）は「要確認」扱い。

### テーブル一覧と役割

| テーブル | 主なカラム | 役割 |
|---|---|---|
| `parts_master` | 部品コード, 部品名, 種別 | 部品マスタ（起点となる分類） |
| `car_models` | id, maker, model_name, search_keywords | 車名マスタ。search_keywordsで表記ゆらぎ検索（例:「ぷり」→プリウス） |
| `variations` | Vコード, 部品コード, 純正品番, 補助品番, 仕入価格, created_at | 「部品×純正品番」の単位。**原価を持つのはここ** |
| `products` | 商品コード, Vコード, 車種_id, 参考型式, created_at | 「バリエーション×車名×型式」＝出品単位 |
| `suppliers` | supplier_code | 仕入先マスタ |
| `supplier_offers` | supplier_code, 純正品番, 各社品番, 仕入価格, 価格確認日 | 仕入先ごとの見積価格。90日超/180日超でUIに鮮度警告 |
| `ne_export` | syohin_code, syohin_name, genka_tnk, baika_tnk, category_code_yauc, keyword, tenpo_kihon_category1 | NE商品CSV形式の出力用ビュー（実テーブルではなくビューと推定） |

### リレーション（つながり）

```mermaid
erDiagram
    parts_master ||--o{ variations : "部品コード (FK)"
    variations ||--o{ products : "Vコード (FK・商品が紐づくVは削除不可)"
    car_models ||--o{ products : "車種_id → id (FK)"
    suppliers ||--o{ supplier_offers : "supplier_code (FK)"
    variations ||..o{ supplier_offers : "純正品番（FKなし・表記一致による緩い紐付け）"
    products ||--|| ne_export : "商品コード = syohin_code（ビュー）"
```

- `variations.部品コード` → `parts_master.部品コード`（FK。画面では `parts_master(部品名)` で結合表示）
- `products.Vコード` → `variations.Vコード`（FK。**商品が紐づくバリエーションは削除不可**＝削除は商品→バリエーションの順）
- `products.車種_id` → `car_models.id`（FK）
- `supplier_offers` は `(supplier_code, 純正品番)` の複合キーでupsert（同じ組合せは価格更新扱い）
- `supplier_offers.純正品番` と `variations.純正品番` は**FKではなく表記一致**での紐付け。だからUIに「Vの識別キーと同じ表記」の注意書きがある。表記が揺れると突合できないので入力時は要注意
- `ne_export` は products を起点に variations（原価）・parts_master（部品名）・car_models（車名）を
  結合して商品名・カテゴリ・キーワードを組み立てるビュー（SQL定義は要確認）

### 制約・自動採番（DB側の仕組み）

- `variations`: `(部品コード, 純正品番)` にユニーク制約（重複登録はエラー）
- `Vコード`: v+6桁で**DB側が自動採番**（アプリはinsertに含めない）
- `商品コード`: DB側で**自動組立**（アプリは Vコード・車種_id・参考型式 のみinsertし、返り値で商品コードを受け取る）
- `baika_tnk`（売価）: 原価からDB側で算出。**算出式（利益率）はDB内にあり要確認** → プライシング戦略で変更対象になる箇所
- `supplier_offers.価格確認日`: 価格更新時に自動更新される想定（要確認）

### データの流れ（登録から出品まで）

1. `parts_master` / `car_models` / `suppliers` はマスタ（事前整備）
2. ① バリエーション登録: 部品＋純正品番＋仕入価格 → `variations`（Vコード採番）
3. ③ 仕入価格登録: 仕入先ごとの見積を `supplier_offers` に蓄積（variationsの仕入価格の根拠情報）
4. ② 商品登録: V＋車名＋型式 → `products`（商品コード組立）→ 即座に `ne_export` ビューでNE出力プレビュー
5. `ne_export` をネクストエンジンに取り込み → ヤフオク出品

- 純正品番はVの「識別キー」。エンジン・ミッションは品番ではなく「型式＋仕様」（例: 1NZ-FE 2型）を入れる運用
- 補助品番: メーカー品番・クラッチ品番・旧品番などをスペース区切りで保持（検索対象）

## 進行中プロジェクト（2026-08 実装決定済み・詳細は追って詰める）

### ① オークファン活用プライシング戦略【実装決定】

ブランチ: `claude/aucfan-pricing-strategy-zovmqd`

- オークファンプロ（ヤフオク落札相場データ）を活用する。**将来はMCPサーバー経由で接続、それまではCSVダウンロードで検証**
- やりたいこと:
  1. 当社未販売商品の発掘・登録（落札データのタイトルから純正品番を抽出し variations と突合 → 未登録リスト）
  2. 全体利益率の調整（一律ではなくカテゴリ/価格帯別の率を推奨、`pricing_rules` テーブル構想）
  3. 売れ筋ベスト10は個別プライシング（`price_overrides` 構想。ベスト10判定には自社販売実績＝NE受注データが必要）
  4. 週次/月次の自動価格調整（最初は「自動計算＋人間承認」。最低利益率フロア・変動幅上限・`price_history` 必須）
- 進め方: Step1 CSV突合検証 → Step2 pricing_rules/price_overrides/price_history＋承認UI → Step3 MCP接続で自動化
- Step1開始に必要: オークファンプロの実CSV 1ファイル（カラム構成が設計の起点）

### ② 問合せメールAI（要約・回答案）【実装決定】

- 問合せメールをAIで要約・分類し、**当社ポリシーに沿った回答案**を生成。送信は必ず人間が確認・修正してから
- 構成: 「④問合せ対応」タブ → Supabase Edge Function（Claude APIキーはsecretsに秘匿）→ Claude API
- テーブル構想: `policies`（ポリシー本文。RLSで**閲覧は全員・変更は管理者のみ**）＋ `admin_users`（管理者リスト）
- ガードレール: ポリシーに無い事項は回答せず「要確認」マーク（AIがルールを発明しない）
- モデル: Claude Opus 5 推奨（1件数円程度。ポリシー部分はプロンプトキャッシュ）
- 進め方: Step1 メール手動コピペで検証 → Step2 取り込み自動化（問合せ経路=取引ナビ/メール/NEのどれかは要確認） → Step3 対応履歴の蓄積・活用
- 開始に必要: Anthropic APIキー / ポリシーの元ネタ（箇条書きでOK） / 問合せサンプル2〜3件

### ③ オペレーター向け「上司AI」チャットボット【検討中】

- ②と同じ基盤（policies＋Edge Function＋Claude API）を流用し、オペレーターが対応中に相談できるチャットを置く構想
- ②の後に載せるのが効率的（詳細は会話ログ参照・未確定）

## 開発ルール

- UIは日本語。既存のスタイル（タブ構成・カード・navy基調）に合わせる
- 依存を増やさない（現状はsupabase-js CDNのみ）。1ファイル構成を維持、肥大化したら相談
- デプロイはpushのみ（GitHub Pages）。ビルド工程なし
