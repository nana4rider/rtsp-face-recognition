# RTSP Face Recognition

[![License: ISC](https://img.shields.io/github/license/nana4rider/rtsp-face-recognition)](LICENSE)
![GitHub Actions Test](https://github.com/nana4rider/rtsp-face-recognition/actions/workflows/test.yml/badge.svg)
![GitHub Actions Release](https://github.com/nana4rider/rtsp-face-recognition/actions/workflows/release.yml/badge.svg)

## 概要

RTSPストリームを常時受信し、映像内の動きを検知すると顔認識を行い、Webhookで結果を通知するアプリケーションです。HTTPサーバーはヘルスチェックのみを提供します。

## 処理の流れ

```mermaid
graph TD
    start[アプリ起動] --> stream[FFmpegでRTSPストリームへ接続]
    stream --> frames[JPEGフレームを受信して最新フレームを保持]
    frames --> motion[200msごとにフレーム差分を確認]
    motion --> detected{動きを検知?}
    detected -->|No| motion
    detected -->|Yes| recognize[顔認識処理を開始]
    recognize --> paused[認識中・クールダウン中は動体検知を休止]
    paused --> motion
    recognize --> webhook[顔検出・認識結果をWebhookで通知]
    frames --> reconnect{ストリーム切断?}
    reconnect -->|Yes| wait[2秒待機して再接続]
    wait --> stream
```

- 動体検知は縮小画像を作らず、受信したJPEGを画素データに展開して比較します
- 縦横4pxおきにサンプリングし、RGBのいずれかの差が40を超えた画素がサンプル全体の1%を超えると動きを検知します
- crop座標を設定した場合はFFmpegで切り出した映像を使います。crop座標が未設定の場合は全画面を使います
- 顔認識中と `RECOGNITION_COOLDOWN` の間は動体検知の画素処理を休止します。再開時は新しい基準フレームから比較します
- 顔認識の最大実行時間は `RECOGNITION_TIMEOUT` です。認識結果が一致しない場合は設定回数まで再試行します
- RTSPストリームは認識処理の終了後も維持し、切断時は2秒後に再接続します

## 使い方

### 設定

`.env` に `RTSP_URL`（RTSP/RTSPS URL）と `WEBHOOK` を設定します。RTSP映像はFFmpegでJPEGフレームへ変換します（Dockerイメージには同梱済みです）。

主な設定:

| 環境変数                       |  既定値 | 説明                                           |
| ------------------------------ | ------: | ---------------------------------------------- |
| `PORT`                         |  `3000` | ヘルスチェックHTTPサーバーのポート             |
| `MOTION_CHECK_INTERVAL`        |   `200` | 動体検知の確認間隔（ms）                       |
| `MOTION_SAMPLE_INTERVAL`       |     `4` | 比較する画素の縦横間隔                         |
| `MOTION_PIXEL_DIFF_THRESHOLD`  |    `40` | 変化画素とみなすRGBチャンネル差                |
| `MOTION_CHANGED_PIXEL_PERCENT` |     `1` | 検知に必要な変化画素の割合（%）                |
| `RECOGNITION_TIMEOUT`          | `60000` | 顔認識処理の最大時間（ms）                     |
| `RECOGNITION_COOLDOWN`         | `60000` | 認識開始から次の認識を許可するまでの時間（ms） |

必要な環境変数の一覧は[こちら](src/env.ts)をご確認ください。

### Native

```sh
npm install
npm run build
node --env-file=.env dist/index
```

### Docker

```sh
# --net=hostの方が安定する
docker run -d \
  --net=host \
  --name rtsp-face-recognition \
  -p 3000:3000 \
  --env-file .env \
  --restart always \
  ghcr.io/nana4rider/rtsp-face-recognition:latest
```

ヘルスチェックは `GET /health` です。

## リンク

- [Face Detector](https://github.com/nana4rider/face-detector)
- [Amazon Rekognition API SearchFacesByImageCommand](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/rekognition/command/SearchFacesByImageCommand/)
