import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image, PngImagePlugin
import image_tags as tags
import batch_export as be
import nivo_backend as backend

class ImageTagTests(unittest.TestCase):
    def image(self, fmt):
        buffer=io.BytesIO();image=Image.new('RGBA',(20,10),(50,120,200,70))
        if fmt=='JPEG':image=image.convert('RGB')
        metadata=PngImagePlugin.PngInfo();metadata.add_text('Author','preserve me')
        image.save(buffer,fmt,**({'pnginfo':metadata} if fmt=='PNG' else {}))
        return buffer.getvalue()
    def test_jpeg_scan_data_and_pixels_unchanged(self):
        original=self.image('JPEG');tagged=tags.with_tags(original,['contains-synthetic-performer','品牌测试'])
        self.assertEqual(original[original.index(b'\xff\xda'):],tagged[tagged.index(b'\xff\xda'):])
        self.assertEqual(Image.open(io.BytesIO(original)).tobytes(),Image.open(io.BytesIO(tagged)).tobytes())
        self.assertEqual(tags.read_keywords(tagged),['contains-synthetic-performer','品牌测试'])
    def test_png_idat_transparency_and_other_text_unchanged(self):
        original=self.image('PNG');tagged=tags.with_tags(original,['contains-synthetic-performer'])
        idat=lambda data:[raw for kind,_payload,raw in tags.png_chunks(data) if kind==b'IDAT']
        self.assertEqual(idat(original),idat(tagged))
        a,b=Image.open(io.BytesIO(original)),Image.open(io.BytesIO(tagged))
        self.assertEqual(a.tobytes(),b.tobytes());self.assertEqual(b.getpixel((0,0))[3],70)
        self.assertEqual(b.info['Author'],'preserve me')
    def test_append_clear_and_no_duplicates(self):
        for fmt in ('PNG','JPEG'):
            first=tags.with_tags(self.image(fmt),['old','AI'])
            second=tags.with_tags(first,['AI','new'])
            self.assertEqual(tags.read_keywords(second),['old','AI','new'])
            self.assertEqual(tags.read_keywords(tags.with_tags(second,['only'],True)),['only'])
    def test_malformed_data_rejected(self):
        png=bytearray(self.image('PNG'));png[-6]^=1
        with self.assertRaises(ValueError):tags.with_tags(bytes(png),['AI'])
        for keywords in ([],[''],['\x00'],['x'*201]):
            with self.assertRaises(ValueError):tags.with_tags(self.image('PNG'),keywords)
    def test_standalone_png_keep_format(self):
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'source.png';source.write_bytes(self.image('PNG'))
            result=backend.auto_tag_images({'paths':[str(source)],'keywords':['AI'],'keepFormat':True,'filenameSuffix':'-tag'})
            self.assertEqual(result['succeeded'],1)
            output=Path(result['results'][0]['output']);self.assertEqual(output.suffix,'.png')
            self.assertEqual(tags.read_keywords(output.read_bytes()),['AI'])
            self.assertEqual(Image.open(output).getpixel((0,0))[3],70)
    def test_export_all_languages_on_only_marked_board_and_rollback(self):
        with tempfile.TemporaryDirectory() as directory:
            def run(app,operation,payload):
                if operation=='scan':return {'document':'doc','boards':[{'id':1,'name':'AI','width':20,'height':10,'languages':['EN','DE'],'issues':[]},{'id':2,'name':'Common','width':20,'height':10,'languages':[],'issues':[]}]}
                Path(payload['path']).write_bytes(self.image('PNG' if payload['format']=='png' else 'JPEG'));return {'ok':True}
            scan=be.scan({'app':'PS'},run)
            options={'scope':'all','format':'png','directory':directory,'languages':['EN','DE'],'tagging':{'boardIds':[1],'keywords':['AI']}}
            plan=be.prepare({'scanId':scan['scanId'],'options':options},run)
            self.assertEqual(plan['taggedCount'],2)
            for item in plan['items']:
                be.export_item({'planId':plan['planId'],'index':item['index']},run)
                self.assertEqual(tags.read_keywords(Path(item['path']).read_bytes()),['AI'] if item['tagKeywords'] else [])
            plan=be.prepare({'scanId':scan['scanId'],'options':options},run)
            item=next(row for row in plan['items'] if row['tagKeywords']);old=Path(item['path']).read_bytes()
            with patch.object(be,'with_tags',side_effect=ValueError('injected failure')):
                with self.assertRaisesRegex(ValueError,'旧图片未覆盖'):be.export_item({'planId':plan['planId'],'index':item['index'],'overwrite':True},run)
            self.assertEqual(Path(item['path']).read_bytes(),old)
    def test_suffix_preserves_chinese_and_intentional_spaces(self):
        with tempfile.TemporaryDirectory() as directory:
            for extension, fmt in (('jpg', 'JPEG'), ('png', 'PNG')):
                source = Path(directory) / f'样图.{extension}'
                source.write_bytes(self.image(fmt))
                for suffix in ('开始', ' - AI', ' - AI '):
                    with self.subTest(extension=extension, suffix=suffix):
                        result = backend.auto_tag_images({'paths': [str(source)], 'keywords': ['AI'], 'keepFormat': True, 'filenameSuffix': suffix})
                        self.assertEqual(result['succeeded'], 1)
                        self.assertEqual(Path(result['results'][0]['output']).name, f'样图{suffix}.{extension}')
                result = backend.auto_tag_images({'paths': [str(source)], 'keywords': ['AI'], 'keepFormat': True, 'filenameSuffix': '   '})
                self.assertEqual(Path(result['results'][0]['output']), source)
