import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {englishPhones,DEFAULT,parseScript} from '../src/xsano/core.mjs';
import {normalizeXSanoPhones,correctXSanoPronunciation} from '../src/xsano/model/xsano-runtime.mjs';
import {voiceIds,voiceName} from '../src/voices.js';
test('XSano pronunciation updates and retained controls',async()=>{
 const expected={payroll:'pˈAɹˌOl',payrolls:'pˈAɹˌOlz',parole:'pəɹɹˈOl',overture:'ˈOvəɹʧəɹ',overtures:'ˈOvəɹʧəɹz',piezoelectric:'pizˌOɪlˈɛktɹɪk',button:'bˈʌtən',cotton:'kˈɑtən',kitten:'kˈɪtən',written:'ɹˈɪtən',certain:'sˈɜɹtən',voice:'vˈoɪs',choice:'ʧˈoɪs',mauve:'mˈOv',sirs:'sˈɜɹz'};
 for(const [word,phones] of Object.entries(expected))assert.equal(await englishPhones(word),phones,word);
 assert.equal(normalizeXSanoPhones('vˈQs'),'vˈoɪs');
 assert.equal(correctXSanoPronunciation('pˈAɹOl','unrelated'),'pˈAɹOl');
 assert.equal(DEFAULT.delivery,'standard');
 assert.equal(parseScript('[delivery conversation 70%] Hello.',DEFAULT)[0].settings.delivery,'conversation');
});
test('Existing stable voice IDs and model bytes',async()=>{
 assert.ok(voiceIds.includes('xs_a')&&voiceIds.includes('xs_b')&&voiceIds.includes('af_heart'));
 assert.equal(voiceName('xs_a'),'XSano-Female-English-8-bit-94M-ONNX');
 assert.equal(voiceName('xs_b'),'XSano-Male-English-8-bit-94M-ONNX');
 const files={'onnx/model_quantized.onnx':'a3d50990a901a021ff7341abc4293b09fa732ae0f3020555c5f12b22614e2278','voices/af_xsano_a.bin':'a40d7d519818dcaa0aa4773f65d671d2cfe5b4b7cceb57086b5344bea44f1881','voices/am_xsano_b.bin':'017288caf5fbd934d0d1a0c95be6422b55e3a579002b185169b60cdd9ca08d13'};
 for(const [file,hash] of Object.entries(files))assert.equal(createHash('sha256').update(await readFile(new URL('../public/models/xsano/model/'+file,import.meta.url))).digest('hex'),hash);
});
