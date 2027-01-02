/* v8 ignore file -- @preserve */
import {
  bool,
  cleanEnv,
  defaultReporter,
  EnvError,
  makeValidator,
  num,
  port,
  str,
} from "envalid";

const MIN_REKOGNITION_FACE_IMAGE_SIZE = 80;

function createProtocolUrlValidator(protocols: readonly string[]) {
  return makeValidator<string>((value) => {
    const parsed = new URL(value);
    if (!protocols.includes(parsed.protocol.replace(/:$/, ""))) {
      throw new Error(`Must use ${protocols.join(" or ")}`);
    }
    return value;
  });
}

const rtspUrl = createProtocolUrlValidator(["rtsp", "rtsps"]);
const httpUrl = createProtocolUrlValidator(["http", "https"]);

const cropIsConfigured = (env: Record<string, unknown>) =>
  [
    env.RTSP_CROP_START_X,
    env.RTSP_CROP_START_Y,
    env.RTSP_CROP_END_X,
    env.RTSP_CROP_END_Y,
  ].some((value) => value !== undefined);

const env = cleanEnv(process.env, {
  // アプリケーション
  PORT: port({
    desc: "HTTPサーバーのポート",
    default: 3000,
    testDefault: 0,
  }),
  LOG_LEVEL: str({
    desc: "ログレベル",
    default: "info",
    testDefault: "debug",
  }),
  DEBUG_SNAPSHOT_ENABLED: bool({
    desc: "デバッグ用のフレーム画像をファイルに保存する",
    default: false,
  }),

  // RTSP / FFmpeg
  RTSP_URL: rtspUrl({
    desc: "画像取得元のRTSPストリームURL",
    example: "rtsp://camera.local/stream",
    testDefault: "rtsp://camera.local/stream",
  }),
  RTSP_CROP_START_X: num({
    desc: "FFmpegで切り出す範囲の開始X座標",
    default: undefined,
    requiredWhen: cropIsConfigured,
  }),
  RTSP_CROP_START_Y: num({
    desc: "FFmpegで切り出す範囲の開始Y座標",
    default: undefined,
    requiredWhen: cropIsConfigured,
  }),
  RTSP_CROP_END_X: num({
    desc: "FFmpegで切り出す範囲の終了X座標",
    default: undefined,
    requiredWhen: cropIsConfigured,
  }),
  RTSP_CROP_END_Y: num({
    desc: "FFmpegで切り出す範囲の終了Y座標",
    default: undefined,
    requiredWhen: cropIsConfigured,
  }),
  RTSP_FRAME_INTERVAL: num({
    desc: "RTSPフレーム確認の最小間隔",
    default: 100,
    testDefault: 1,
  }),
  FFMPEG_JPEG_QUALITY: num({
    desc: "FFmpegのJPEG出力品質(2-31)",
    default: 2,
  }),

  // 動体検知
  MOTION_CHECK_INTERVAL: num({
    desc: "モーション検知の確認間隔(ms)",
    default: 200,
  }),
  MOTION_SAMPLE_INTERVAL: num({
    // NOTE: 値を小さくすると計算量が増える
    desc: "モーション検知で比較する画素の間隔",
    default: 4,
  }),
  MOTION_PIXEL_DIFF_THRESHOLD: num({
    // NOTE: 値が低すぎると日差しの変化でも反応する
    desc: "変化画素とみなすRGBチャンネル差",
    default: 40,
  }),
  MOTION_CHANGED_PIXEL_PERCENT: num({
    // NOTE: 値が低すぎると強風や砂嵐で反応する
    desc: "モーション検知に必要な変化画素の割合(%)",
    default: 3.4,
  }),

  // Face Detector
  FACE_DETECTOR_API_URL: httpUrl({
    desc: "Face DetectorのURL",
    example: "http://face-detector.local",
    testDefault: "http://face-detector.local",
  }),
  FACE_DETECTOR_MIN_SIZE: num({
    desc: "https://nana4rider.github.io/openapi-ui/?face-detector#/default/post_detect",
    default: 40,
  }),
  FACE_DETECTOR_MAX_SIZE: num({
    desc: "https://nana4rider.github.io/openapi-ui/?face-detector#/default/post_detect",
    default: undefined,
  }),
  FACE_DETECTOR_PADDING: num({
    desc: "https://nana4rider.github.io/openapi-ui/?face-detector#/default/post_detect",
    default: 20,
  }),

  // 顔認識
  AWS_REKOGNITION_COLLECTION_ID: str({
    desc: "RekognitionのコレクションID",
    testDefault: "test-collection-id",
  }),
  FACE_MATCH_THRESHOLD: num({
    desc: "https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/rekognition/command/SearchFacesByImageCommand/",
    default: undefined,
    testDefault: 95,
  }),
  RECOGNITION_WINDOW: num({
    desc: "認識処理の最大実行時間と次の認識を許可するまでの時間(ms)",
    default: 60000,
    testDefault: 500,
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
    // NOTE: Face Detectorが服などを顔として検出することがあるので、2以上にすると安定する
    desc: "顔認識APIに渡す顔の数",
    default: 2,
  }),
  RECOGNITION_MAX_RETRIES: num({
    desc: "顔が未検出、または認識エラーの場合に許可する再試行回数(閾値未満は回数に含めない)",
    default: 4,
  }),

  // 通知先
  WEBHOOK_URL: httpUrl({
    desc: "顔検出・認識結果を通知するWebhook URL",
    example: "http://webhook.local",
    testDefault: "http://webhook.local",
  }),
});

const rekognitionFaceImageSize =
  env.FACE_DETECTOR_MIN_SIZE + env.FACE_DETECTOR_PADDING * 2;
if (rekognitionFaceImageSize < MIN_REKOGNITION_FACE_IMAGE_SIZE) {
  const error = new EnvError(
    `FACE_DETECTOR_MIN_SIZE + FACE_DETECTOR_PADDING * 2 must be at least ${MIN_REKOGNITION_FACE_IMAGE_SIZE} (got ${rekognitionFaceImageSize})`,
  );

  defaultReporter({
    errors: { FACE_DETECTOR_MIN_SIZE: error },
    env,
  });
}

export default env;
