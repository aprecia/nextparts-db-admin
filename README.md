# NEXTPARTS 商品DB入力アプリ（廃止）

**このリポジトリは 2026-08-15 に廃止しました。** 後継は NEXTPARTS 管理画面です。

- 後継: https://nextparts-admin-pi.vercel.app/ （リポジトリ `aprecia/NEXTPARTS-ADMIN` ／ ローカル `~/NEXONE/PORTAL`）
- 旧URL https://aprecia.github.io/nextparts-db-admin/ は転送ページのみを表示

## 廃止の理由

本アプリの3機能（バリエーション登録・商品登録・仕入価格）は、いずれも管理画面の
`バリエーション` / `商品マスタ` / `仕入オファー` に同等以上の形で実装済みで、本アプリ固有の機能はありません。

加えて、本アプリの登録処理は `variations` テーブルへの素の insert であり、
管理画面が登録時に行う検証（エンジン型式の重複チェック、純正品番なし時の本体品番・クラッチ判別、
`f`/`k`/`a` 系の固定仕入先と仕入マスタの突合、手動価格のバリデーション）を経由しません。
このため本アプリから登録すると、ルールを満たさないレコードが本番DB（ref `mmdindajwedeaseadrnq`）に入り、
`ne_export` 経由で楽天・Yahoo!ショッピングの出品CSVに乗る恐れがありました。

FAX送信機能は本アプリで一度試作したのち Revert し（`0e18a81`）、管理画面側で
`lib/efax.ts` ＋ `/fax`（M365 SMTP・`app_flags.efax_send_enabled` によるドライラン切替）として作り直しています。

## 廃止手順の進捗

- [x] index.html を管理画面への転送ページに差し替え（旧画面からのDB書き込みを停止）
- [ ] GitHub Pages を無効化（Settings → Pages → Source: None）※転送の猶予期間の経過後
- [ ] リポジトリを archive ※Pages無効化の後（archive後は設定が読み取り専用になるため順序厳守）
