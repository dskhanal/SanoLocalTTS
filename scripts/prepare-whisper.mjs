import { installModel } from './model-assets.mjs';

import { whisperRevision as revision, soundDirectory, soundRevision } from '../src/voice-models.js';
const model = 'Xenova/whisper-tiny.en';
const files = {
  'config.json': '8170b9ae19fe3eec3501b3179afafd2e09ea7731',
  'generation_config.json': 'd390b4b113dc8cb9018e9f8e7f2616fa6f1f7af1',
  'preprocessor_config.json': '91876762a536a746d268353c5cba57286e76b058',
  'tokenizer.json': 'ba4bb296bdaeeda36b8ce0e6e94c986a156090b2',
  'tokenizer_config.json': '0009400790fd6ae115b0c4fa1e7bf19140bcc5fc',
  'onnx/encoder_model_quantized.onnx': '8cc3c6f8563d1b3fbd2c5af9f64c2bed8b020bc593c402d1ef53b9f08fbf1b90',
  'onnx/decoder_model_merged_quantized.onnx': 'dbb2e063b7fbc41d9803b9698f93ecb035c50cbb3fb87b56cb131e4a5eb99059'
};
await installModel({ repo: model, revision, directory: model, files });
console.log('Local Whisper model is ready.');

await installModel({
  repo: 'mydubber-org/yamnet-onnx', revision: soundRevision, directory: soundDirectory,
  files: {
    'yamnet.onnx': '844ee869ca5426d12c6aa1876280c40099487bda74827da1ccbeeaffbe7143dd',
    'yamnet_class_map.csv': 'cdf24d193e196d9e95912a2667051ae203e92a2ba09449218ccb40ef787c6df2',
    LICENSE: '4f10acc209addacfad28293315c74c4cd648f771ee1263a748f1781d1e0265e4'
  }
});
