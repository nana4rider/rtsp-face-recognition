# RTSP Face Recognition

[![License: ISC](https://img.shields.io/github/license/nana4rider/rtsp-face-recognition)](LICENSE)
![GitHub Actions Test](https://github.com/nana4rider/rtsp-face-recognition/actions/workflows/test.yml/badge.svg)
![GitHub Actions Release](https://github.com/nana4rider/rtsp-face-recognition/actions/workflows/release.yml/badge.svg)

## 概要

RTSPストリームを常時受信し、APIリクエストを契機に顔認識を行ってWebhookで結果を通知するアプリケーションです。

## フローチャート

```mermaid
graph TD
    processStart(アプリ起動) --> startStream[FFmpegでRTSPストリームへ接続]
    startStream --> readFrames[JPEGを読み取り最新フレームを保持]
    readFrames --> readFrames
    readFrames --> reconnect{ストリーム切断?}
    reconnect -->|Yes| waitReconnect[2秒待機して再接続]
    waitReconnect --> startStream

    trigger(POST /trigger) --> timeout[RECOGNITION_TIMEOUTを計測]
    trigger --> pollFrame[最新フレームを確認]
    pollFrame --> detectFace[Face Detectorで顔を検出]
    detectFace --> faceCount{必要な顔画像数に達した?}
    faceCount -->|No| pollFrame
    faceCount -->|Yes| detectWebhook[検出Webhookを送信]
    detectWebhook --> composeImages[顔画像を合成]
    composeImages --> recognize[Amazon Rekognitionで顔認識]
    recognize --> matched{顔一致あり?}
    matched -->|Yes| notifyWebhook[一致したIDをWebhookで通知]
    notifyWebhook --> endRecognition[認識処理を終了]
    matched -->|No| retry{再試行可能?}
    retry -->|Yes| clearFace[顔画像をクリア]
    clearFace --> pollFrame
    retry -->|No| endRecognition
    timeout -->|時間切れ| endRecognition
```

- AWSのコストを抑えるため、Face Detectorでローカルの顔検出を行います
- RTSPストリームはアプリ起動中、常時接続します。認識処理が終わっても接続を維持し、切断時は2秒後に再接続します
- `/trigger` は認識処理を開始します。`RECOGNITION_TIMEOUT` は認識処理に適用され、時間切れ後もRTSPストリームは維持されます。処理中、または開始から `RECOGNITION_COOLDOWN` が経過していない場合は `429 Too Many Requests` を返します
- 顔未検出時は次のフレームを確認し続け、認識結果が一致しない場合は設定回数まで再試行します。閾値未満は再試行回数に含めません

## 使い方

### 設定

`.env` に `RTSP_URL`（RTSP/RTSPS URL）と `WEBHOOK` を設定します。RTSP映像はFFmpegでJPEGフレームへ変換します（Dockerイメージには同梱済みです）。アプリ起動時にストリームへ接続し、最新フレームを保持します。外部から認識処理を開始する受信用エンドポイントは `POST /trigger` です。リクエストを受け付けるとすぐ `202 Accepted` を返し、接続済みストリームのフレームを使って認識処理を開始します。

FFmpeg側で映像を切り抜く場合は `RTSP_CROP_START_X`、`RTSP_CROP_START_Y`、`RTSP_CROP_END_X`、`RTSP_CROP_END_Y` をすべて設定します。値は元映像上のピクセル座標で、開始位置を含み終了位置を含まない範囲です。これらを省略すると映像全体を使います。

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

必要な環境変数については[こちら](src/env.ts)をご確認ください。

## リンク

- [Face Detector](https://github.com/nana4rider/face-detector)
- [Amazon Rekognition API SearchFacesByImageCommand](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/rekognition/command/SearchFacesByImageCommand/)

## ドキュメント

- [API Document](https://nana4rider.github.io/openapi-ui/?rtsp-face-recognition)
