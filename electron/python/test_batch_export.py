import copy
import tempfile
import unittest
from pathlib import Path
from PIL import Image
import batch_export as be


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = {'ok': True, 'document': 'test', 'boards': [
            {'id': i, 'name': name, 'width': 20, 'height': 10, 'languages': langs, 'issues': []}
            for i, (name, langs) in enumerate([('图', ['EN', 'DE']), ('图', ['DE']), ('通用', [])])]}
        self.fail = False
        def run(app, operation, payload):
            if operation == 'scan':
                return copy.deepcopy(self.data)
            if self.fail:
                raise RuntimeError('native failure')
            Image.new('RGBA', (20, 10), (255, 0, 0, 100)).convert('RGB' if payload['format'] == 'jpg' else 'RGBA').save(payload['path'])
            return {'ok': True}
        self.run = run
        self.scan = be.scan({'app': 'AI'}, run)

    def plan(self, **extra):
        return be.prepare({'scanId': self.scan['scanId'], 'options': {'scope': 'all', 'format': 'png', 'directory': self.temp.name, 'languages': ['EN', 'DE'], 'boardIds': [], **extra}}, self.run)

    def test_actual_languages_and_stable_duplicate_names(self):
        plan = self.plan()
        self.assertEqual(len(plan['items']), 4)
        self.assertEqual([row['language'] for row in plan['items']], ['', 'DE', 'DE', 'EN'])
        self.assertTrue(any(row['path'].endswith('图 (2).png') for row in plan['items']))
        selected = self.plan(scope='selected', boardIds=[1])
        self.assertEqual(len(selected['items']), 1)
        self.assertTrue(selected['items'][0]['path'].endswith('图 (2).png'))

    def test_filters_and_general(self):
        self.assertEqual(len(self.plan(scope='languages')['items']), 3)
        self.assertEqual(len(self.plan(languages=['EN'])['items']), 2)
        self.assertEqual(len(self.plan(scope='selected', boardIds=[2])['items']), 1)

    def test_language_suffix_and_folder_combinations(self):
        for folders in (True, False):
            for suffix in (True, False):
                with self.subTest(folders=folders, suffix=suffix):
                    plan = self.plan(languageFolders=folders, appendLanguage=suffix)
                    paths = [Path(row['path']) for row in plan['items']]
                    self.assertEqual(len(paths), 4)
                    self.assertEqual(len({str(path).casefold() for path in paths}), 4)
                    for row, path in zip(plan['items'], paths):
                        self.assertEqual(path.parent, Path(self.temp.name) / row['language'] if folders and row['language'] else Path(self.temp.name))
                        if row['language'] and suffix:
                            self.assertTrue(path.stem.endswith('-' + row['language']))
                        if not row['language']:
                            self.assertEqual(path.name, '通用.png')

    def test_flat_names_are_stable_when_filtering_and_suffixes_collide(self):
        full = self.plan(languageFolders=False)
        single = self.plan(languageFolders=False, languages=['DE'], scope='selected', boardIds=[0])
        expected = next(row['path'] for row in full['items'] if row['board'] == '图' and row['language'] == 'DE')
        self.assertEqual(single['items'][0]['path'], expected)
        self.data['boards'][1]['name'] = '图-EN'
        self.data['boards'][1]['languages'] = []
        self.scan = be.scan({'app': 'AI'}, self.run)
        paths = [row['path'] for row in self.plan(languageFolders=False, appendLanguage=True)['items']]
        self.assertEqual(len(paths), len(set(paths)))

    def test_invalid_naming_options_rejected(self):
        for field in ('appendLanguage', 'languageFolders'):
            with self.assertRaisesRegex(ValueError, '选项无效'):
                self.plan(**{field: 'false'})

    def test_atomic_promotion_and_confirmation(self):
        plan = self.plan()
        item = plan['items'][0]
        be.export_item({'planId': plan['planId'], 'index': item['index']}, self.run)
        old = Path(item['path']).read_bytes()
        repeated = self.plan()
        self.assertIn(item['path'], repeated['conflicts'])
        with self.assertRaisesRegex(ValueError, '重新确认'):
            be.export_item({'planId': repeated['planId'], 'index': item['index']}, self.run)
        self.fail = True
        with self.assertRaisesRegex(RuntimeError, 'native failure'):
            be.export_item({'planId': repeated['planId'], 'index': item['index'], 'overwrite': True}, self.run)
        self.assertEqual(old, Path(item['path']).read_bytes())
        self.assertFalse(list(Path(self.temp.name).rglob('.nivo-export-*')))

    def test_external_changes_not_overwritten(self):
        plan = self.plan()
        item = plan['items'][0]
        Path(item['path']).write_bytes(b'old')
        plan = self.plan()
        Path(item['path']).write_bytes(b'changed after preflight')
        with self.assertRaisesRegex(ValueError, '重新确认'):
            be.export_item({'planId': plan['planId'], 'index': 0, 'overwrite': True}, self.run)

    def test_document_changes_and_ambiguity(self):
        self.data['boards'][0]['name'] = 'changed'
        with self.assertRaisesRegex(ValueError, '重新扫描'):
            self.plan()
        self.scan = be.scan({'app': 'AI'}, self.run)
        self.data['boards'][0]['issues'] = ['跨画板']
        self.scan = be.scan({'app': 'AI'}, self.run)
        plan = self.plan()
        self.assertEqual(len(plan['items']), 2)
        self.assertEqual(plan['skipped'][0]['reason'], '跨画板')

    def test_filename_safety(self):
        for name in ('CON', 'nul.png', 'COM1', 'a/b:c?', '..'):
            clean = be.safe_name(name)
            self.assertNotIn('/', clean)
            self.assertNotIn(':', clean)
            self.assertFalse(clean.endswith('.'))

    def test_ps_jpeg_keeps_native_bytes_and_falls_back_only_on_encode_error(self):
        self.scan = be.scan({'app': 'PS'}, self.run)
        for failure in ('', 'PS_JPEG_FAILED: save', 'RESTORE_FAILED: PS_JPEG_FAILED: save'):
            plan = self.plan(format='jpg', languages=['EN'], scope='selected', boardIds=[0])
            row = plan['items'][0]
            calls = []
            def render(app, operation, payload):
                calls.append(payload['format'])
                if failure and payload['format'] == 'jpg':
                    raise RuntimeError(failure)
                self.run(app, operation, payload)
                self.native = Path(payload['path']).read_bytes()
            params = {'planId': plan['planId'], 'index': 0}
            if failure.startswith('RESTORE'):
                with self.assertRaises(RuntimeError):
                    be.export_item(params, render)
                self.assertEqual(calls, ['jpg'])
                continue
            be.export_item(params, render)
            path = Path(row['path'])
            self.assertEqual(calls, ['jpg', 'png'] if failure else ['jpg'])
            if not failure:
                self.assertEqual(path.read_bytes(), self.native)
            with Image.open(path) as image:
                self.assertEqual(image.format, 'JPEG')
            path.unlink()

    def test_wrong_canvas_rejected_before_decode(self):
        from unittest.mock import patch
        self.scan = be.scan({'app': 'PS'}, self.run)
        plan = self.plan(format='jpg')
        with patch.object(be.Image, 'open') as opened:
            image = opened.return_value.__enter__.return_value
            image.size = (17860, 10720)
            with self.assertRaisesRegex(ValueError, '原生导出尺寸异常'):
                be.export_item({'planId': plan['planId'], 'index': 0}, self.run)
            image.load.assert_not_called()
        self.assertFalse(Path(plan['items'][0]['path']).exists())

    def test_jpg_srgb_and_png_transparency(self):
        for fmt in ('jpg', 'png'):
            plan = self.plan(format=fmt)
            row = plan['items'][0]
            be.export_item({'planId': plan['planId'], 'index': 0}, self.run)
            with Image.open(row['path']) as image:
                self.assertEqual(image.size, (20, 10))
                self.assertTrue(image.info.get('icc_profile'))
                if fmt == 'png':
                    self.assertEqual(image.getpixel((0, 0))[3], 100)


if __name__ == '__main__':
    unittest.main()
