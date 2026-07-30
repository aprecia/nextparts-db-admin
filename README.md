# NEXTPARTS 商品DB入力アプリ

Supabase（NEXTPARTSプロジェクト）への商品データ入力用Webアプリ。

## メンバーがアクセスするURL（本番）
https://aprecia.github.io/nextparts-db-admin/

※GitHub Pagesで配信。更新は index.html を修正して git push するだけ。

## 使い方（ローカル）
index.html をブラウザで開くだけでも使えます（要ログイン）。

## 公開する場合（Vercel）
```
cd /Users/mizutani/NEXTPARTS-DB-ADMIN
vercel --prod
```
※静的ファイル1枚なのでビルド設定不要。

## 利用ユーザーの追加（社内メンバー）
Supabaseダッシュボード → Authentication → Users → Add user
https://supabase.com/dashboard/project/mmdindajwedeaseadrnq/auth/users
メールアドレスとパスワードを設定して「Auto Confirm User」にチェック。

## セキュリティ
- 全テーブルにRLS設定済み（ログインユーザーのみ読み書き可）
- ページ内のキーはanonキー（公開前提のキー）のため埋込OK

## 機能
1. バリエーション登録：部品選択＋純正品番＋仕入価格 → Vコード自動採番（v+6桁）
2. 商品登録：V検索選択＋車名検索選択（ゆらぎ対応）＋型式 → 商品コード自動組立
3. 登録直後にNE出力プレビュー（商品名・売価・ヤフオクカテゴリ・キーワード）
4. FAX送信：仕入先選択（FAX番号自動入力）＋ファイル添付 → eFax経由で送信、履歴を記録

## FAX送信タブについて

仕入先マスタ（`suppliers.fax_number`）から宛先を選ぶか、FAX番号を直接入力して
ファイルを添付し、eFax（`81XXXXXXXXX@efaxsend.com`）宛のメールとして送信します。
番号変換は kintone 側の既存ロジックと同じ（数字以外を除去 → 先頭0を落として81を付与）。

- 添付ファイルは Storage の `order-fax` バケットに保存され、履歴から再ダウンロードできます
- 送信結果は `fax送信履歴` テーブルに記録されます（送信中／送信成功／送信失敗＋エラー内容）
- 添付は10MBまで。PDF推奨

### 初回セットアップ（必須）

APIキーは静的ページに置けないため、送信処理は Edge Function `send-fax` が担当します。
以下2つのシークレットを設定しないと送信できません。

Supabaseダッシュボード → Edge Functions → send-fax → Secrets
https://supabase.com/dashboard/project/mmdindajwedeaseadrnq/functions

| シークレット名 | 内容 |
| --- | --- |
| `RESEND_API_KEY` | Resend の APIキー（`re_` で始まる） |
| `FAX_FROM_EMAIL` | 送信元アドレス。**eFaxアカウントに送信元として登録済み**かつ Resend で認証済みドメインのもの |

※eFaxは未登録アドレスからの送信を拒否します。両方の条件を満たす必要があります。

### Edge Function の更新

```
cd /Users/mizutani/NEXTPARTS-DB-ADMIN
supabase functions deploy send-fax --project-ref mmdindajwedeaseadrnq
```
