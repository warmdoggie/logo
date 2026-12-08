export function uploadThumbnail(file) {
  if (!file.type.startsWith('image/')) return null;
  const image = document.createElement('img');
  image.className = 'aw-upload-thumbnail';
  image.alt = file.name + ' 缩略预览';
  image.src = image.dataset.uploadPreview = URL.createObjectURL(file);
  image.addEventListener('error', () => {
    URL.revokeObjectURL(image.dataset.uploadPreview);
    image.remove();
  }, { once: true });
  return image;
}

export function clearUploadThumbnails(container) {
  for (const image of container.querySelectorAll('[data-upload-preview]')) {
    URL.revokeObjectURL(image.dataset.uploadPreview);
  }
}
