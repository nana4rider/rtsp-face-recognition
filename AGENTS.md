# リポジトリの作業ガイド

## プロジェクト構成

- TypeScript ESMのプロジェクトです。`src/`内のモジュールをimportするときは`@/`エイリアスを使います。
- サービスコードは機能ごとにまとめます。RTSPの連携処理は`src/service/rtsp/index.ts`、ストリーム管理・認識セッション・モーション検知は同じディレクトリ内に置きます。
- 顔検出とRekognitionの呼び出しは`src/service/face/`に置きます。
- HTTPサーバーはヘルスチェックだけを提供します。

## テスト

- サービスのテストは対応する`tests/service/`の機能別ディレクトリに置きます。RTSPとモーション検知のテストは`tests/service/rtsp/`に置きます。
- VitestのグローバルAPIを使い、FFmpeg・HTTP・AWSなど外部との境界はモックします。
- カバレッジ対象のソースは、ステートメント・分岐・関数・行の各カバレッジを100%に保ちます。`src/index.ts`はカバレッジ対象外です。
- 変更後は`npm run type-check`、`npm run lint`、`npm test -- --coverage`、`npm run build`を実行します。

## 実装

- 運用時に調整する値は`src/env.ts`から読み込み、コード内に直接書き足さないでください。
- 顔認識の実行中とクールダウン中はRTSPモーション検知を休止し、再開時は新しい基準フレームから比較します。
