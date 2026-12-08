import { extractSalesOrderFields, salesOrderFields } from './sales-order-fields.js';
import { clearUploadThumbnails, uploadThumbnail } from './upload-thumbnails.js';

const types = ['image/png', 'image/jpeg', 'image/webp'];
const assets = new URL('./vendor/ocr/', import.meta.url);
const asset = path => new URL(path, assets).href;

export const salesOrderImageField = (
  '<fieldset class="aw-ocr" data-sales-ocr><legend>销售单截图识别</legend>' +
  '<label>销售单截图（选填）<input type="file" accept="image/png,image/jpeg,image/webp"></label>' +
  '<div class="aw-paste-zone" tabindex="0" role="group" aria-label="销售单图片粘贴区">' +
  '<span>点此后按 Ctrl+V 或 ⌘V</span><button type="button" data-ocr-paste>粘贴销售单图片</button></div>' +
  '<div class="aw-ocr-controls"><button type="button" data-ocr-run disabled>识别销售单图片</button>' +
  '<span class="aw-upload-file" data-ocr-image></span></div><p class="aw-ocr-result" role="status"></p></fieldset>'
);

async function imageCanvas(image) {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  try {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { canvas, context };
  } finally {
    bitmap.close();
  }
}

function withoutRedMarkup(canvas, context) {
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  let redPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i];
    if (red > 100 && red - data[i + 1] > 26 && red - data[i + 2] > 26) {
      data[i] = data[i + 1] = data[i + 2] = 255;
      redPixels += 1;
    }
  }
  if (redPixels < canvas.width * canvas.height * .0015) return null;
  const cleaned = document.createElement('canvas');
  cleaned.width = canvas.width;
  cleaned.height = canvas.height;
  cleaned.getContext('2d').putImageData(pixels, 0, 0);
  return cleaned;
}

async function recognizeImage(image) {
  const { default: engine } = await import('./vendor/ocr/tesseract.esm.min.js');
  let worker;
  let finish;
  let closed = false;
  let timer;
  const stopped = new Promise((_, reject) => {
    finish = reject;
    timer = setTimeout(() => reject(Error('识别超时。')), 75_000);
  });
  try {
    return await Promise.race([stopped, (async () => {
      worker = await engine.createWorker(['chi_sim', 'eng'], engine.OEM.LSTM_ONLY, {
        workerPath: asset('worker.min.js'),
        corePath: asset('tesseract-core-lstm.js'),
        langPath: asset('tessdata/'),
        workerBlobURL: false,
        errorHandler: finish
      });
      if (closed) {
        await worker.terminate();
        return null;
      }
      const { canvas, context } = await imageCanvas(image);
      const cleaned = withoutRedMarkup(canvas, context);
      const read = async (source, mode) => {
        await worker.setParameters({ tessedit_pageseg_mode: mode });
        const { data } = await worker.recognize(source, {}, { blocks: true });
        return extractSalesOrderFields(data.blocks);
      };
      const source = cleaned ?? canvas;
      const result = await read(source, engine.PSM.SPARSE_TEXT);
      const needsRetry = field => !result.values[field] || result.review.has(field);
      const missingOrderFields = () => ['title', 'order', 'salesperson', 'customerCode'].some(needsRetry);
      function completeFrom(second) {
        for (const field of second.seen) result.seen.add(field);
        for (const [field, value] of Object.entries(second.values)) {
          if (needsRetry(field) && (!result.values[field] || !second.review.has(field))) {
            result.values[field] = value;
            if (second.review.has(field)) result.review.add(field);
            else result.review.delete(field);
          }
        }
      }
      if (missingOrderFields() && result.seen.size) completeFrom(await read(source, engine.PSM.SINGLE_BLOCK));
      if (cleaned && missingOrderFields()) completeFrom(await read(canvas, engine.PSM.SPARSE_TEXT));
      return result;
    })()]);
  } finally {
    closed = true;
    clearTimeout(timer);
    await worker?.terminate();
  }
}

function fillFields(form, result) {
  const filled = [];
  const kept = [];
  const review = [];
  for (const [name, { label }] of Object.entries(salesOrderFields)) {
    const input = form.elements.namedItem(name);
    if (!input) continue;
    input.classList.remove('aw-ocr-review');
    const value = result.values[name];
    if (input.value.trim()) {
      if (result.seen.has(name)) kept.push(label);
      continue;
    }
    if (value && value.length <= input.maxLength) {
      input.value = value;
      filled.push(label);
      if (result.review.has(name)) {
        input.classList.add('aw-ocr-review');
        review.push(label);
      }
    } else if (input.required || result.seen.has(name)) {
      input.classList.add('aw-ocr-review');
      review.push(label);
    }
  }
  return [
    filled.length ? '已填入' + filled.join('、') + '。请对照销售单核对。' : '未找到可自动填写的空白字段。',
    kept.length ? '保留已填的' + kept.join('、') + '。' : '',
    review.length ? '请核对或补填' + review.join('、') + '。' : ''
  ].join('');
}

export function bindSalesOrderOcr(form) {
  const images = new WeakMap();
  const say = (box, text) => { box.querySelector('.aw-ocr-result').textContent = text; };

  function selectImage(box, image) {
    if (box.getAttribute('aria-busy') === 'true') return;
    const usable = image && types.includes(image.type) && image.size > 0 && image.size <= 15 * 1024 * 1024;
    images.set(box, usable ? image : null);
    const selection = box.querySelector('[data-ocr-image]');
    clearUploadThumbnails(selection);
    selection.replaceChildren();
    if (usable) selection.append(uploadThumbnail(image), image.name);
    box.querySelector('[data-ocr-run]').disabled = !usable;
    say(box, usable || !image ? '' : '请选择 15 MB 以内的 PNG、JPG 或 WebP 图片。');
  }

  form.addEventListener('change', event => {
    const field = event.target;
    field.classList.remove('aw-ocr-review');
    const box = field.closest('[data-sales-ocr]');
    if (box && field.type === 'file') selectImage(box, field.files[0]);
  });
  form.addEventListener('input', event => event.target.classList.remove('aw-ocr-review'));

  form.addEventListener('paste', event => {
    const box = event.target.closest('[data-sales-ocr]');
    if (!box || !event.clipboardData || box.getAttribute('aria-busy') === 'true') return;
    event.preventDefault();
    const image = [...event.clipboardData.files].find(file => types.includes(file.type)) ??
      [...event.clipboardData.items].find(item => item.kind === 'file' && types.includes(item.type))?.getAsFile();
    if (image) {
      box.querySelector('input[type=file]').value = '';
      selectImage(box, image);
    } else {
      say(box, '剪贴板里没有可识别的图片，也可以选择图片文件。');
    }
  });

  form.addEventListener('click', async event => {
    const button = event.target.closest('button');
    const box = button?.closest('[data-sales-ocr]');
    if (!box || button.disabled || box.getAttribute('aria-busy') === 'true') return;
    if (button.hasAttribute('data-ocr-paste')) {
      try {
        const items = await navigator.clipboard.read();
        const item = items.find(item => item.types.some(type => types.includes(type)));
        if (!box.isConnected) return;
        if (!item) {
          say(box, '剪贴板里没有可识别的图片。');
          return;
        }
        const type = item.types.find(type => types.includes(type));
        const blob = await item.getType(type);
        if (!box.isConnected) return;
        box.querySelector('input[type=file]').value = '';
        selectImage(box, new File([blob], '已粘贴的销售单截图', { type }));
      } catch {
        if (box.isConnected) say(box, '请在粘贴区按 Ctrl+V 或 ⌘V，也可以选择图片文件。');
      }
    } else if (button.hasAttribute('data-ocr-run')) {
      const image = images.get(box);
      if (!image) return;
      const controls = box.querySelectorAll('button, input[type=file]');
      box.setAttribute('aria-busy', 'true');
      controls.forEach(control => { control.disabled = true; });
      say(box, '正在识别销售单图片…');
      try {
        const result = await recognizeImage(image);
        if (box.isConnected) say(box, fillFields(form, result));
      } catch {
        if (box.isConnected) say(box, '暂时无法识别，请换一张清晰截图重试，也可以手动填写。');
      } finally {
        box.removeAttribute('aria-busy');
        controls.forEach(control => { control.disabled = false; });
      }
    }
  });
}
