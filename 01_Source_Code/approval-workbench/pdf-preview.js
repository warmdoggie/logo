const assets = new URL('./vendor/pdfjs/', import.meta.url);
const localAsset = name => new URL(name, assets).href;
const zoomLevels = [0.75, 1, 1.25, 1.5, 2, 3];
const defaultZoom = zoomLevels.indexOf(1);

export function mountPdfPreview(container, source, fileName) {
  const viewer = document.createElement('section');
  viewer.className = 'aw-pdf-viewer';
  viewer.innerHTML =
    '<div class="aw-pdf-toolbar" aria-label="PDF 预览操作" hidden>' +
    '<button type="button" data-previous>上一页</button>' +
    '<span class="aw-pdf-count" aria-live="polite"></span>' +
    '<button type="button" data-next>下一页</button>' +
    '<button type="button" data-zoom-out>缩小</button>' +
    '<button type="button" data-fit>适合宽度</button>' +
    '<button type="button" data-zoom-in>放大</button></div>' +
    '<p class="aw-pdf-message" role="status">正在打开 PDF…</p>' +
    '<div class="aw-pdf-page" aria-label="PDF 页面" hidden></div>';
  container.replaceChildren(viewer);
  const toolbar = viewer.querySelector('.aw-pdf-toolbar');
  const message = viewer.querySelector('.aw-pdf-message');
  const surface = viewer.querySelector('.aw-pdf-page');
  const count = toolbar.querySelector('.aw-pdf-count');
  const previous = toolbar.querySelector('[data-previous]');
  const next = toolbar.querySelector('[data-next]');
  const zoomOut = toolbar.querySelector('[data-zoom-out]');
  const fit = toolbar.querySelector('[data-fit]');
  const zoomIn = toolbar.querySelector('[data-zoom-in]');
  let closed = false;
  let request = 0;
  let pageNumber = 1;
  let zoomIndex = defaultZoom;
  let pdf;
  let loading;
  let rendering;
  let observer;

  function showError(error, pageFailed = false) {
    viewer.removeAttribute('aria-busy');
    message.hidden = false;
    message.textContent = pageFailed ? '这一页暂时无法预览，可以下载原文件查看。'
      : error?.name === 'PasswordException' ? '这份 PDF 需要密码，可以下载后在本机打开。'
      : '无法预览这份 PDF，可以下载原文件查看。';
  }

  async function drawPage() {
    const revision = ++request;
    const targetPage = pageNumber;
    rendering?.cancel();
    count.textContent = '第 ' + targetPage + ' 页 / 共 ' + pdf.numPages + ' 页';
    previous.disabled = targetPage <= 1;
    next.disabled = targetPage >= pdf.numPages;
    zoomOut.disabled = zoomIndex === 0;
    fit.disabled = zoomIndex === defaultZoom;
    zoomIn.disabled = zoomIndex === zoomLevels.length - 1;
    viewer.setAttribute('aria-busy', 'true');
    let canvas;
    try {
      const page = await pdf.getPage(targetPage);
      if (closed || revision !== request) return;
      const natural = page.getViewport({ scale: 1 });
      const width = Math.max(1, surface.clientWidth - 32);
      const scale = (width / natural.width) * zoomLevels[zoomIndex];
      const viewport = page.getViewport({ scale });
      const pixelScale = Math.min(window.devicePixelRatio || 1, 2, 8192 / viewport.width,
        8192 / viewport.height, Math.sqrt(16_000_000 / (viewport.width * viewport.height)));
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width * pixelScale));
      canvas.height = Math.max(1, Math.floor(viewport.height * pixelScale));
      canvas.style.width = viewport.width + 'px';
      canvas.style.height = viewport.height + 'px';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', fileName + ' · 第 ' + targetPage + ' 页');

      rendering = page.render({ canvas, viewport, transform: [pixelScale, 0, 0, pixelScale, 0, 0], background: '#ffffff' });
      await rendering.promise;
      if (closed || revision !== request) return;
      const oldCanvas = surface.querySelector('canvas');
      surface.replaceChildren(canvas);
      if (oldCanvas) oldCanvas.width = oldCanvas.height = 0;
      surface.scrollTo({ top: 0, left: 0 });
      message.hidden = true;
      viewer.removeAttribute('aria-busy');
    } catch (error) {
      if (!closed && revision === request) {
        surface.replaceChildren();
        showError(error, true);
      }
    } finally {
      if (canvas && !canvas.isConnected) canvas.width = canvas.height = 0;
    }
  }

  previous.addEventListener('click', () => { pageNumber -= 1; void drawPage(); });
  next.addEventListener('click', () => { pageNumber += 1; void drawPage(); });
  zoomOut.addEventListener('click', () => { zoomIndex -= 1; void drawPage(); });
  fit.addEventListener('click', () => { zoomIndex = defaultZoom; void drawPage(); });
  zoomIn.addEventListener('click', () => { zoomIndex += 1; void drawPage(); });

  async function load() {
    try {
      const engine = await import('./vendor/pdfjs/pdf.min.mjs');
      if (closed) return;
      engine.GlobalWorkerOptions.workerSrc = localAsset('pdf.worker.min.mjs');
      const input = typeof source === 'string' ? { url: source } : { data: new Uint8Array(await source.arrayBuffer()) };
      if (closed) return;
      loading = engine.getDocument({
        ...input,
        cMapUrl: localAsset('cmaps/'),
        standardFontDataUrl: localAsset('standard_fonts/'),
        wasmUrl: localAsset('wasm/'),
        iccUrl: localAsset('iccs/')
      });
      pdf = await loading.promise;
      if (closed) return;
      toolbar.hidden = false;
      surface.hidden = false;
      let measured = surface.clientWidth;
      if ('ResizeObserver' in window) {
        observer = new ResizeObserver(() => {
          if (surface.clientWidth === measured) return;
          measured = surface.clientWidth;
          void drawPage();
        });
        observer.observe(surface);
      }
      await drawPage();
    } catch (error) {
      if (!closed) showError(error);
    }
  }

  void load();
  return () => {
    closed = true;
    observer?.disconnect();
    rendering?.cancel();
    const canvas = surface.querySelector('canvas');
    if (canvas) canvas.width = canvas.height = 0;
    void loading?.destroy().catch(() => {});
    viewer.remove();
  };
}
