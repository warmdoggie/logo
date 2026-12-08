import { clearUploadThumbnails, uploadThumbnail } from './upload-thumbnails.js';

const suffixes = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif'
};

export function attachmentField(name, label, required = false) {
  return '<div class="aw-attachment-input">' +
    '<label>' + label + '<input type="file" name="' + name + '" multiple' + (required ? ' required' : '') + '></label>' +
    '<div class="aw-paste-zone" tabindex="0" role="group" aria-label="' + label + '粘贴区">' +
    '<span>点击此处后按 Ctrl+V 或 ⌘V</span>' +
    '<button type="button" data-paste-attachment>粘贴附件</button></div>' +
    '<ul class="aw-selected-files" aria-label="已添加附件"></ul>' +
    '<div class="aw-attachment-message" role="status"></div></div>';
}

export function bindAttachmentFields(form) {
  const selections = new WeakMap();

  function setFiles(field, files) {
    const input = field.querySelector('input[type=file]');
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
    selections.set(input, files);
    const list = field.querySelector('.aw-selected-files');
    clearUploadThumbnails(list);
    list.replaceChildren(...files.map((file, index) => {
      const row = document.createElement('li');
      const display = document.createElement('span');
      display.className = 'aw-upload-file';
      const name = document.createElement('span');
      const remove = document.createElement('button');
      name.textContent = file.name;
      remove.type = 'button';
      remove.textContent = '移除';
      remove.setAttribute('aria-label', '移除 ' + file.name);
      remove.dataset.removeAttachment = String(index);
      const thumbnail = uploadThumbnail(file);
      if (thumbnail) display.append(thumbnail);
      display.append(name);
      row.append(display, remove);
      return row;
    }));
  }

  function message(field, text) {
    field.querySelector('.aw-attachment-message').textContent = text;
  }

  function appendFiles(field, files) {
    const input = field.querySelector('input[type=file]');
    setFiles(field, [...(selections.get(input) ?? []), ...files]);
    message(field, '已添加 ' + files.length + ' 个附件。');
  }

  form.addEventListener('change', event => {
    const input = event.target;
    if (!input.matches('.aw-attachment-input input[type=file]') || !input.files.length) return;
    appendFiles(input.closest('.aw-attachment-input'), Array.from(input.files));
  });

  form.addEventListener('paste', event => {
    const field = event.target.closest('.aw-attachment-input');
    if (!field || !event.clipboardData) return;
    const files = Array.from(event.clipboardData.files);
    if (!files.length) {
      for (const item of event.clipboardData.items) {
        const file = item.kind === 'file' ? item.getAsFile() : null;
        if (file) files.push(file);
      }
    }
    event.preventDefault();
    if (files.length) appendFiles(field, files);
    else message(field, '剪贴板未提供可上传的附件，可使用上方的选择文件。');
  });

  form.addEventListener('click', async event => {
    const button = event.target.closest('button');
    const field = button?.closest('.aw-attachment-input');
    if (!field) return;
    if (button.hasAttribute('data-remove-attachment')) {
      const input = field.querySelector('input[type=file]');
      const files = selections.get(input) ?? [];
      setFiles(field, files.filter((file, index) => index !== Number(button.dataset.removeAttachment)));
      message(field, '已移除附件。');
      return;
    }
    if (!button.hasAttribute('data-paste-attachment')) return;
    try {
      const items = await navigator.clipboard.read();
      if (!field.isConnected) return;
      const files = [];
      for (const item of items) {
        const type = item.types.find(type => suffixes[type] || type.startsWith('web '));
        if (!type) continue;
        const blob = await item.getType(type);
        const extension = suffixes[type] ?? 'bin';
        files.push(new File([blob], '粘贴附件-' + Date.now() + '-' + (files.length + 1) + '.' + extension,
          { type: type.replace(/^web /, '') }));
      }
      if (!field.isConnected) return;
      if (files.length) appendFiles(field, files);
      else message(field, '剪贴板未提供可上传的附件。也可在粘贴区按 Ctrl+V 或使用选择文件。');
    } catch {
      if (field.isConnected) message(field, '请点击粘贴区后按 Ctrl+V 或 ⌘V，或使用选择文件。');
    }
  });
}
