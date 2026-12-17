"""Offline direct-translation preflight tests; no API or Photoshop is used."""
import copy
import json
import shutil
import subprocess
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import multilingual as ml


class DirectTranslationTests(unittest.TestCase):
    def setUp(self):
        ml.PLANS.clear()
        self.source = {
            'id': 10, 'parentId': 1, 'boardId': 1, 'language': 'EN', 'signature': 'source',
            'issues': [], 'graphics': [], 'scene': [], 'visible': True,
            'texts': [
                {'id': 20, 'text': 'Pure\rwater', 'indexPath': [1, 0], 'size': 24, 'font': 'ArialMT',
                 'position': [500, 120], 'rect': [400, 100, 600, 140], 'alignment': 'Justification.CENTER',
                 'frame': None, 'transform': [1, 0, 0, 1, 0, 0]},
                {'id': 21, 'text': 'Ready in 3 seconds', 'indexPath': [2], 'size': 14, 'font': 'ArialMT',
                 'position': [500, 160], 'alignment': 'Justification.CENTER'},
            ],
        }
        self.snapshot = {'documentId': 1, 'path': 'a.psd', 'boards': [
            {'id': 1, 'name': 'Water', 'rect': [100, 50, 1100, 850], 'groups': [self.source]},
        ]}
        self.params = {
            'documentId': 1, 'documentPath': 'a.psd', 'targetLanguages': ['DE'], 'protectedTerms': [],
            'groups': [{'groupId': 10, 'signature': 'source', 'sourceLanguage': 'EN', 'texts': [
                {'layerId': 21, 'source': 'Ready in 3 seconds', 'translations': {'DE': 'Bereit in 3 Sekunden', 'FR': 'Prêt en 3 secondes'}},
                {'layerId': 20, 'source': 'Pure\rwater', 'translations': {'DE': 'Reines Wasser', 'FR': 'Eau pure'}},
            ]}],
        }
        self.run = Mock(return_value=self.snapshot)

    def prepare(self):
        return ml.prepare_translation(self.params, self.run)

    def test_invalid_artboard_reports_coordinates_without_creating_tasks(self):
        self.snapshot['adobeVersion'] = '20.0.0'
        self.snapshot['boards'][0]['rect'] = [0, 0, 0, 0]
        with self.assertRaisesRegex(ValueError, 'NIVO_BOARD app=PS version=20.0.0') as error:
            self.prepare()
        self.assertIn('rect=[0,0,0,0]', str(error.exception))
        self.assertIn('不是译文或文字框', str(error.exception))
        self.assertFalse(ml.PLANS)
        self.assertEqual(self.run.call_args[0][0], 'scan')

    def task(self, plan):
        return ml.PLANS[plan['id']]['tasks'][plan['tasks'][0]['id']]

    def test_no_workbook_directed_scan_uses_live_layout_and_layer_paths(self):
        with patch.object(ml, 'read_workbook', side_effect=AssertionError('No workbook read')):
            plan = self.prepare()
        self.run.assert_called_once_with('scan', {'languages': ['EN', 'DE'], 'groupIds': [10]})
        self.assertFalse(plan['issues'])
        task = self.task(plan)
        self.assertEqual((task['mode'], task['target'], task['preserveExisting']), ('create', None, True))
        self.assertEqual(task['documentPath'], 'a.psd')
        self.assertEqual(task['layoutPolicy'], 'frame-fit-v1')
        self.assertEqual(task['source'], self.source)
        self.assertIsNot(task['source'], self.source)
        self.assertEqual(task['source']['texts'][0]['position'], [500, 120])
        self.assertEqual(task['bindings'][0], {
            'sourceId': 20, 'indexPath': [1, 0], 'targetId': None, 'text': 'Reines Wasser',
            'region': {'x': 100, 'y': 50, 'width': 1000, 'height': 800},
        })
        self.assertIsNone(ml.PLANS[plan['id']]['workbook'])
        self.assertEqual(plan['tasks'][0]['count'], 2)

    def test_missing_or_source_only_languages_rejected_before_photoshop(self):
        for languages in (None, [], ['EN'], ['DE', 'EN'], ['DE', 'DE'], ['XX'], [123]):
            self.params['targetLanguages'] = languages
            with self.subTest(languages=languages), self.assertRaises(ValueError):
                self.prepare()
        self.run.assert_not_called()

    def test_invalid_or_duplicate_group_ids_and_non_en_source_rejected(self):
        for group_id in (True, 10.0, '10', -1):
            self.params['groups'][0]['groupId'] = group_id
            with self.subTest(group_id=group_id), self.assertRaisesRegex(ValueError, 'ID'):
                self.prepare()
        self.params['groups'][0]['groupId'] = 10
        self.params['groups'].append(copy.deepcopy(self.params['groups'][0]))
        with self.assertRaisesRegex(ValueError, '重复'):
            self.prepare()
        self.params['groups'].pop()
        self.params['groups'][0]['sourceLanguage'] = 'DE'
        with self.assertRaisesRegex(ValueError, 'EN'):
            self.prepare()
        self.run.assert_not_called()

    def test_document_id_and_path_must_still_match(self):
        for key, value in [('documentId', 2), ('documentPath', 'another.psd')]:
            before = self.params[key]
            self.params[key] = value
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, '文档已切换'):
                self.prepare()
            self.params[key] = before

    def test_changed_signature_or_source_text_cannot_be_overridden(self):
        self.source['signature'] = 'changed'
        with self.assertRaisesRegex(ValueError, '已变化'):
            self.prepare()
        self.source['signature'] = 'source'
        self.source['texts'][0]['text'] = 'Pure water'
        with self.assertRaisesRegex(ValueError, '文案已变化'):
            self.prepare()
        self.assertEqual(ml.PLANS, {})

    def test_each_live_source_layer_must_be_provided_exactly_once(self):
        original = copy.deepcopy(self.params['groups'][0]['texts'])
        variants = [original[:1], original + [original[0]],
                    [original[0], {**original[1], 'layerId': 999}],
                    [original[0], {**original[1], 'layerId': True}]]
        for texts in variants:
            self.params['groups'][0]['texts'] = texts
            with self.subTest(ids=[text['layerId'] for text in texts]), self.assertRaises(ValueError):
                self.prepare()
        self.assertEqual(ml.PLANS, {})

    def test_one_incomplete_language_never_stages_a_partial_group(self):
        self.params['targetLanguages'] = ['DE', 'FR']
        del self.params['groups'][0]['texts'][0]['translations']['FR']
        plan = self.prepare()
        self.assertEqual([task['language'] for task in plan['tasks']], ['DE'])
        self.assertEqual(len(self.task(plan)['bindings']), 2)
        self.assertEqual(plan['issues'][0]['language'], 'FR')
        self.assertIn('缺少', plan['issues'][0]['message'])

    def test_existing_language_is_preserved_without_requiring_new_translations(self):
        existing = {'id': 11, 'parentId': 1, 'boardId': 1, 'language': 'DE',
                    'issues': ['manual mixed styling'], 'texts': [{'id': 30, 'text': 'Hand edited'}]}
        self.snapshot['boards'][0]['groups'].append(existing)
        for text in self.params['groups'][0]['texts']:
            text['translations'] = {}
        before = copy.deepcopy(existing)
        plan = self.prepare()
        self.assertFalse(plan['tasks'])
        self.assertFalse(plan['issues'])
        self.assertEqual(plan['preserved'][0]['targetId'], 11)
        self.assertEqual(plan['preserved'][0]['language'], 'DE')
        self.assertEqual(existing, before)

    def test_duplicate_existing_targets_are_rejected_not_updated(self):
        self.snapshot['boards'][0]['groups'] += [
            {'id': 11, 'parentId': 1, 'language': 'DE'},
            {'id': 12, 'parentId': 1, 'language': 'DE'},
        ]
        plan = self.prepare()
        self.assertFalse(plan['tasks'])
        self.assertFalse(plan['preserved'])
        self.assertIn('多个', plan['issues'][0]['message'])

    def test_existing_target_at_another_parent_does_not_block_creation(self):
        self.snapshot['boards'][0]['groups'].append({'id': 11, 'parentId': 99, 'language': 'DE'})
        self.assertEqual(len(self.prepare()['tasks']), 1)

    def test_numbers_units_models_and_protected_terms_checked_locally(self):
        for source, target in [
            ('500 ml of water', '500 L Wasser'),
            ('12 months', '12 Jahre'),
            ('CBBEH3952-2B', 'CBBEH3952-3B'),
            ('RO RO water', 'RO Wasser'),
            ('SUSGREENABLE water', 'Susgreenable Wasser'),
        ]:
            self.source['texts'][0]['text'] = source
            self.params['groups'][0]['texts'][1].update(source=source, translations={'DE': target})
            self.params['protectedTerms'] = ['RO', 'SUSGREENABLE']
            with self.subTest(source=source):
                plan = self.prepare()
                self.assertFalse(plan['tasks'])
                self.assertTrue(plan['issues'])
        self.assertEqual(ml.protected_term_count('Reverse osmosis gives RO water', 'RO'), 1)

    def test_source_literal_can_be_preserved_for_brand_or_technical_layers(self):
        self.source['texts'][0]['text'] = 'SUSGREENABLE 500 ml'
        self.params['groups'][0]['texts'][1].update(
            source='SUSGREENABLE 500 ml', translations={'DE': 'SUSGREENABLE 500 ml'})
        self.params['protectedTerms'] = ['SUSGREENABLE']
        self.assertEqual(len(self.prepare()['tasks']), 1)

    def test_direct_numeric_locales_units_and_zero_decimal_are_safe(self):
        accepted = [
            ('Up to 2,000 L', 'Bis zu 2.000 L'),
            ('2,000.5 ml', '2.000,5 ml'),
            ('2,000 L', '2\u202f000 L'),
            ('2,000 L', '2\u00a0000\u00a0L'),
            ('45-95°C / 2000W', '45–95 °C / 2000 W'),
            ('CBBEH3952-2B / H2O', 'CBBEH3952-2B / H2O'),
            ('2 months', '2 Monate'),
            ('3 m of cable', '3 m Kabel'),
            ('0.001 μm', '0,001 μm'),
        ]
        for source, target in accepted:
            with self.subTest(source=source, target=target):
                self.assertEqual(ml.validate_translation(source, target, []), target)
        rejected = [
            ('0.001 μm', '1 μm'),
            ('45°C and 95°F', '95°C and 45°F'),
            ('3 m of cable', '3 cm Kabel'),
            ('500 ml', '0.5 L'),
        ]
        for source, target in rejected:
            with self.subTest(source=source, target=target), self.assertRaises(ValueError):
                ml.validate_translation(source, target, [])
        self.assertEqual(ml.translation_invariants('0.001 μm'), ['n:0.001', 'u:0.001:um'])

    def test_controls_size_bounds_and_invented_protected_terms_rejected(self):
        for source, target, terms in [
            ('safe', 'safe\u0000text', []),
            ('safe', 'a' * 2001, []),
            ('safe', '😀' * 1001, []),
            ('Pure water', 'RO Wasser', ['RO']),
            ('Pure water', 'Brand Wasser', [' Brand ', 'Brand']),
        ]:
            with self.subTest(target=str(target)[:24]), self.assertRaises(ValueError):
                ml.validate_translation(source, target, terms)
        self.assertEqual(ml.validate_translation('safe', 'line\rbreak\nand\ttab', []), 'line\rbreak\nand\ttab')
        self.assertEqual(ml.validate_translation('Brand water', 'Brand Wasser', [' Brand ', 'Brand', '']), 'Brand Wasser')

    def test_multiword_protection_ignores_only_existing_layout_whitespace(self):
        source = 'Brand\rWater'
        self.assertEqual(ml.validate_translation(source, 'Brand Water', ['Brand Water']), 'Brand Water')
        self.assertEqual(ml.validate_translation(source, 'Brand\u00a0Water', ['Brand Water']), 'Brand\u00a0Water')
        for target in ('Brand Wasser', 'brand Water', 'Brand Water Brand Water', 'BrandWater'):
            with self.subTest(target=target), self.assertRaises(ValueError):
                ml.validate_translation(source, target, ['Brand Water'])

    @unittest.skipUnless(shutil.which('node'), 'Node is unavailable for offline TS/Python parity')
    def test_python_and_typescript_direct_evidence_parity(self):
        """Transpile only the local validator, with no app, API, or PS access."""
        cases = [
            {'source': '2,000 L', 'target': '2\u202f000 L'},
            {'source': '2,000 L', 'target': '2\u00a0000\u00a0L'},
            {'source': '2,000.5 ml', 'target': '2.000,5 ml'},
            {'source': '45-95°C / 2000W', 'target': '45–95 °C / 2000 W'},
            {'source': '45°C and 95°F', 'target': '95°C and 45°F'},
            {'source': '3 m of cable', 'target': '3 cm Kabel'},
            {'source': '3 seconds', 'target': '3 Sek.'},
            {'source': '2 months', 'target': '2 Monate'},
            {'source': '0.001 μm', 'target': '0,001 μm'},
            {'source': '0.001 μm', 'target': '1 μm'},
            {'source': 'CBBEH3952-2B', 'target': 'CBBEH3952-3B'},
            {'source': 'Pure water', 'target': 'RO Wasser', 'terms': ['RO']},
            {'source': '[Brand+] water', 'target': '[Brand+] Wasser', 'terms': ['[Brand+]']},
            {'source': 'Brand water', 'target': 'Brand Wasser', 'terms': [' Brand ', 'Brand', '']},
            {'source': 'Brand Brand', 'target': 'Brand', 'terms': ['Brand']},
            {'source': 'Brand\rWater', 'target': 'Brand Water', 'terms': ['Brand Water']},
            {'source': 'Brand\rWater', 'target': 'Brand\u00a0Water', 'terms': ['Brand Water']},
            {'source': 'Brand\rWater', 'target': 'Brand Wasser', 'terms': ['Brand Water']},
            {'source': 'Brand\rWater', 'target': 'brand Water', 'terms': ['Brand Water']},
            {'source': 'Brand\rWater', 'target': 'Brand Water Brand Water', 'terms': ['Brand Water']},
            {'source': 'safe', 'target': 'safe\u0000text'},
            {'source': 'safe', 'target': '😀' * 1001},
            {'source': 'safe', 'target': 'line\rbreak\nand\ttab'},
            {'source': 'safe', 'target': None},
        ]
        root = Path(__file__).resolve().parent.parent
        if not (root / 'src/shared/translationEvidence.ts').is_file():
            self.skipTest('Local TypeScript evidence module is not bundled')
        script = r'''
const fs=require('node:fs'),ts=require('typescript'),Module=require('node:module');
const path=require('node:path').resolve('src/shared/translationEvidence.ts');
const compiled=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod=new Module(path);mod._compile(compiled,path);
const cases=JSON.parse(fs.readFileSync(0,'utf8'));
process.stdout.write(JSON.stringify(cases.map(item=>({allowed:!mod.exports.validateTranslation(item.source,item.target,item.terms||[]).length,source:mod.exports.translationInvariants(item.source),target:typeof item.target==='string'?mod.exports.translationInvariants(item.target):null}))));
'''
        result = subprocess.run([shutil.which('node'), '-e', script], input=json.dumps(cases),
                                capture_output=True, text=True, encoding='utf-8', cwd=root, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        actual = json.loads(result.stdout)
        for case, expected in zip(cases, actual):
            with self.subTest(source=case['source'], target=str(case['target'])[:24]):
                self.assertEqual(ml.translation_invariants(case['source']), expected['source'])
                if isinstance(case['target'], str):
                    self.assertEqual(ml.translation_invariants(case['target']), expected['target'])
                try:
                    ml.validate_translation(case['source'], case['target'], case.get('terms', []))
                    allowed = True
                except ValueError:
                    allowed = False
                self.assertEqual(allowed, expected['allowed'])

    def test_mixed_missing_font_locked_or_unreadable_geometry_never_written(self):
        for flag in ('mixed', 'missingFont', 'locked'):
            self.source['texts'][0][flag] = True
            with self.subTest(flag=flag):
                self.assertFalse(self.prepare()['tasks'])
            del self.source['texts'][0][flag]
        self.source['issues'] = ['Missing font']
        self.assertFalse(self.prepare()['tasks'])
        self.source['issues'] = []
        self.snapshot['boards'][0]['rect'][2] = float('nan')
        with self.assertRaisesRegex(ValueError, '边界'):
            self.prepare()

    def test_execute_translation_plan_never_reads_workbook_and_is_single_use(self):
        plan = self.prepare()
        run = Mock(return_value={'ok': True, 'layers': []})
        payload = {'planId': plan['id'], 'taskId': plan['tasks'][0]['id']}
        with patch.object(ml, 'fingerprint', side_effect=AssertionError('No workbook hash')):
            result = ml.execute(payload, run)
        self.assertTrue(result['ok'])
        run.assert_called_once_with('execute', self.task(plan))
        with self.assertRaisesRegex(ValueError, '已执行'):
            ml.execute(payload, run)

    def test_execute_failure_remains_failed_and_cannot_be_replayed(self):
        plan = self.prepare()
        run = Mock(side_effect=RuntimeError('Group rolled back'))
        payload = {'planId': plan['id'], 'taskId': plan['tasks'][0]['id']}
        with self.assertRaisesRegex(RuntimeError, 'rolled back'):
            ml.execute(payload, run)
        with self.assertRaisesRegex(ValueError, '已执行'):
            ml.execute(payload, run)
        self.assertEqual(run.call_count, 1)

    def test_backend_registers_translation_preflight_without_photoshop_calls(self):
        import nivo_backend as backend
        expected = {'id': 'plan', 'tasks': [], 'issues': [], 'preserved': []}
        with patch.object(ml, 'prepare_translation', return_value=expected) as prepare:
            result = backend.handle({'id': 'request', 'method': 'multilingual.prepareTranslation', 'params': self.params})
        self.assertEqual(result['result'], expected)
        prepare.assert_called_once_with(self.params, backend.multilingual_run)


if __name__ == '__main__':
    unittest.main()
