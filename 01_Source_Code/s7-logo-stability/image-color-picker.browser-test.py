"""Run with Python + Playwright and Microsoft Edge; uses an isolated local server."""
import base64
import struct
import subprocess
import unittest
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright, expect


ROOT = Path(__file__).resolve().parent


def reference_png():
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    # Four known source pixels, enlarged without interpolation in the fixture.
    row = b''.join(bytes(rgba) * 300 for rgba in [(155, 23, 23, 255), (129, 148, 166, 255), (238, 232, 222, 255), (0, 0, 0, 0)])
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1200, 400, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress((b'\0' + row) * 400)) + chunk(b'IEND', b''))


class ImageColorPickerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = subprocess.Popen(['node', '--input-type=module', '-e',
            "import {createDemoServer} from './demo-server.mjs'; const server=createDemoServer({authenticate:null}); server.listen(0,'127.0.0.1',()=>console.log(server.address().port));"],
            cwd=ROOT, stdout=subprocess.PIPE, text=True)
        cls.url = 'http://127.0.0.1:' + cls.server.stdout.readline().strip()
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(channel='msedge', headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.terminate()
        cls.server.wait(timeout=10)
        cls.server.stdout.close()

    def setUp(self):
        self.page = self.browser.new_page(viewport={'width':1280, 'height':1000})
        self.errors = []
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.goto(self.url)
        self.page.wait_for_function("document.querySelector('#targets').children.length === 1")
        # Add a carton through the existing target controls before selecting Custom.
        self.page.locator('#add-target').click()
        self.page.locator('#targets .target-row').last.locator('[data-key="carrierType"]').evaluate("el=>{el.value='CARTON_FRONT';el.dispatchEvent(new Event('input',{bubbles:true}));}")
        self.page.locator('#preview-version').evaluate("el=>{el.value='CUSTOM';el.dispatchEvent(new Event('change'));}")
        expect(self.page.locator('#custom-colors')).to_be_visible()

    def tearDown(self):
        self.page.close()
        self.assertEqual(self.errors, [])

    def upload(self):
        self.assertEqual(self.page.locator('[data-color-eyedropper]').count(), 2, 'Each color swatch needs its own eyedropper')
        self.page.locator('[data-color-eyedropper="product"]').click()
        self.page.locator('#color-reference-file').set_input_files({'name':'reference.png','mimeType':'image/png','buffer':reference_png()})
        expect(self.page.locator('#color-reference-loaded')).to_be_visible()

    def pick(self, fraction):
        canvas = self.page.locator('#color-reference-canvas')
        rect = canvas.bounding_box()
        canvas.click(position={'x':rect['width'] * fraction, 'y':rect['height'] / 2})

    def test_source_pixel_updates_only_selected_group_and_keeps_other_schemes(self):
        self.upload()
        self.pick(.125)
        expect(self.page.locator('#custom-product-color')).to_have_value('#9B1717')
        expect(self.page.locator('#custom-product-color-picker')).to_have_value('#9b1717')
        expect(self.page.locator('#custom-carton-color')).to_have_value('#000000')
        self.page.locator('[data-color-eyedropper="carton"]').click()
        self.pick(.375)
        expect(self.page.locator('#custom-carton-color')).to_have_value('#8194A6')
        expect(self.page.locator('#custom-product-color')).to_have_value('#9B1717')
        # Transparent pixels must not silently become black.
        self.pick(.875)
        expect(self.page.locator('#custom-carton-color')).to_have_value('#8194A6')
        self.page.locator('#preview-version').evaluate("el=>{el.value='ORIGINAL';el.dispatchEvent(new Event('change'));}")
        self.assertEqual(self.page.locator('#targets .target-row').evaluate_all('rows=>rows.map(row=>row.dataset.logoColor)'), ['#000000','#000000'])
        self.page.locator('#preview-version').evaluate("el=>{el.value='CUSTOM';el.dispatchEvent(new Event('change'));}")
        expect(self.page.locator('#custom-product-color')).to_have_value('#9B1717')
        expect(self.page.locator('#custom-carton-color')).to_have_value('#8194A6')

    def test_paste_and_drop_do_not_import_reference_into_logo_materials(self):
        self.assertEqual(self.page.locator('[data-color-eyedropper]').count(), 2)
        self.page.locator('[data-color-eyedropper="product"]').click()
        encoded = base64.b64encode(reference_png()).decode()
        self.page.locator('[data-color-eyedropper="product"]').evaluate("""(el, data)=>{
            const transfer=new DataTransfer();transfer.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'pasted.png',{type:'image/png'}));
            el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
        }""", encoded)
        expect(self.page.locator('#color-reference-name')).to_have_text('pasted.png')
        expect(self.page.locator('#selected-logo-preview')).to_be_hidden()
        self.page.locator('#color-reference-remove').click()
        expect(self.page.locator('#color-reference-empty')).to_be_visible()
        self.page.locator('#color-reference-dropzone').evaluate("""(el, data)=>{
            const transfer=new DataTransfer();transfer.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'dropped.png',{type:'image/png'}));
            el.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
        }""", encoded)
        expect(self.page.locator('#color-reference-name')).to_have_text('dropped.png')
        self.pick(.625)
        expect(self.page.locator('#custom-product-color')).to_have_value('#EEE8DE')
        expect(self.page.locator('#selected-logo-preview')).to_be_hidden()

    def test_busy_color_stays_unchanged_and_picker_reopens(self):
        self.upload()
        self.page.locator('#custom-product-color').evaluate('el=>el.disabled=true')
        expect(self.page.locator('[data-color-eyedropper="product"]')).to_be_disabled()
        self.pick(.125)
        expect(self.page.locator('#custom-product-color')).to_have_value('#000000')
        self.page.locator('#custom-product-color').evaluate('el=>el.disabled=false')
        self.page.locator('#color-reference-toggle').click()
        expect(self.page.locator('#color-reference-body')).to_be_hidden()
        self.page.locator('[data-color-eyedropper="carton"]').click()
        expect(self.page.locator('#color-reference-body')).to_be_visible()
        self.pick(.375)
        expect(self.page.locator('#custom-carton-color')).to_have_value('#8194A6')


if __name__ == '__main__':
    unittest.main()
