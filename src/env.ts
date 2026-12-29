import { cleanEnv, makeValidator, num, port, str, url } from "envalid";

/* v8 ignore next */
const rtspUrl = makeValidator<string>((value) => {
  const parsed = new URL(value);
  if (!["rtsp:", "rtsps:"].includes(parsed.protocol)) {
    throw new Error("RTSP_URL must use rtsp or rtsps");
  }
  return value;
});

const env = cleanEnv(process.env, {
  AWS_REKOGNITION_COLLECTION_ID: str({
    desc: "RekognitionのコレクションID",
    testDefault: "test-collection-id",
  }),
  FACE_MATCH_THRESHOLD: num({
    desc: "https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/rekognition/command/SearchFacesByImageCommand/",
    default: undefined,
    testDefault: 95,
  }),
  LOG_LEVEL: str({
    desc: "ログレベル",
    default: "info",
    testDefault: "debug",
  }),
  PORT: port({
    desc: "HTTPサーバーのポート",
    default: 3000,
    testDefault: 0,
  }),
  RTSP_URL: rtspUrl({
    desc: "画像取得元のRTSPストリームURL",
    example: "rtsp://camera.local/stream",
    testDefault: "rtsp://camera.local/stream",
  }),
  RTSP_CROP_START_X: num({
    desc: "FFmpegで切り出す範囲の開始X座標",
    default: undefined,
  }),
  RTSP_CROP_START_Y: num({
    desc: "FFmpegで切り出す範囲の開始Y座標",
    default: undefined,
  }),
  RTSP_CROP_END_X: num({
    desc: "FFmpegで切り出す範囲の終了X座標",
    default: undefined,
  }),
  RTSP_CROP_END_Y: num({
    desc: "FFmpegで切り出す範囲の終了Y座標",
    default: undefined,
  }),
  FFMPEG_JPEG_QUALITY: num({
    desc: "FFmpegのJPEG出力品質",
    default: 1,
  }),
  FACE_DETECTOR_API: url({
    desc: "https://nana4rider.github.io/openapi-ui/?face-detector#/default/post_detect",
    example: "http://face-detector.local",
    testDefault: "http://face-detector.local",
  }),
  DETECT_MIN_SIZE: num({
    desc: "https://nana4rider.github.io/openapi-ui/?face-detector#/default/post_detect minSize + padding * 2 >= 80px でないとRekognitionが受け付けない",
    default: 40,
  }),
  DETECT_MAX_SIZE: num({
    desc: "https://nana4rider.github.io/openapi-ui/?face-detector#/default/post_detect",
    default: undefined,
  }),
  DETECT_PADDING: num({
    desc: "https://nana4rider.github.io/openapi-ui/?face-detector#/default/post_detect",
    default: 20,
  }),
  WEBHOOK: url({
    desc: "顔検出・認識結果を通知するWebhook URL",
    example: "http://webhook.local",
    testDefault: "http://webhook.local",
  }),
  RECOGNITION_TIMEOUT: num({
    desc: "顔認識処理を開始してから自動終了するまでの時間",
    default: 60000,
    testDefault: 500,
  }),
  RECOGNITION_COOLDOWN: num({
    desc: "顔認識処理の開始から次の処理を受け付けるまでの時間",
    default: 60000,
    testDefault: 0,
  }),
  RTSP_FRAME_INTERVAL: num({
    desc: "RTSPフレーム確認の最小間隔",
    default: 100,
    testDefault: 1,
  }),
  MOTION_CHECK_INTERVAL: num({
    desc: "モーション検知の確認間隔(ms)",
    default: 200,
  }),
  MOTION_SAMPLE_INTERVAL: num({
    desc: "モーション検知で比較する画素の間隔",
    default: 4,
  }),
  MOTION_PIXEL_DIFF_THRESHOLD: num({
    desc: "変化画素とみなすRGBチャンネル差",
    default: 40,
  }),
  MOTION_CHANGED_PIXEL_PERCENT: num({
    desc: "モーション検知に必要な変化画素の割合(%)",
    default: 1,
  }),
  RECOGNITION_RETRY_INTERVAL: num({
    desc: "顔認識の初回リトライまでの最小間隔(ms)",
    default: 400,
  }),
  RECOGNITION_RETRY_INTERVAL_STEP: num({
    desc: "顔認識のリトライごとに増やす待機時間(ms)",
    default: 400,
    testDefault: 1,
  }),
  RECOGNITION_FACE_COUNT: num({
    desc: "顔認識APIに渡す顔の数",
    default: 3,
  }),
  RECOGNITION_MAX_RETRIES: num({
    desc: "顔が未検出、または認識エラーの場合に許可する再試行回数(閾値未満は回数に含めない)",
    default: 2,
  }),
});

export default env;
