import {copyFile,cp,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const output=resolve(root,'.local/static/demo');
export const ocrAssets={
  'tesseract.min.js':'tesseract.js/dist/tesseract.min.js',
  'tesseract.min.js.LICENSE.txt':'tesseract.js/dist/tesseract.min.js.LICENSE.txt',
  'worker.min.js':'tesseract.js/dist/worker.min.js',
  'worker.min.js.LICENSE.txt':'tesseract.js/dist/worker.min.js.LICENSE.txt',
  'tesseract-core-lstm.wasm.js':'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js':'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'hun.traineddata.gz':'@tesseract.js-data/hun/4.0.0_best_int/hun.traineddata.gz',
  'core-license.txt':'tesseract.js-core/LICENSE',
  'tesseract-license.md':'tesseract.js/LICENSE.md'
};
export async function prepareAssets(){
  await mkdir(resolve(output,'ocr'),{recursive:true});
  await cp(resolve(root,'demo/visual'),resolve(output,'visual'),{recursive:true});
  await Promise.all(Object.entries(ocrAssets).map(([name,source])=>copyFile(resolve(root,'node_modules',source),resolve(output,'ocr',name))));
}
if(process.argv[1]===fileURLToPath(import.meta.url))await prepareAssets();
