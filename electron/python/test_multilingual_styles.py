"""Offline word-style evidence tests: no Photoshop or paid API."""
import unittest
import test_multilingual_translation as fixtures
import multilingual as ml


class StyledDirectTranslationTests(unittest.TestCase):
    setUp = fixtures.DirectTranslationTests.setUp
    prepare = fixtures.DirectTranslationTests.prepare
    task = fixtures.DirectTranslationTests.task
    def styled(self):
        text = self.source['texts'][0]
        text.update({'name': 'Title', 'mixed': True, 'styleRuns': [
            {'id': 's0', 'start': 0, 'end': 5, 'text': 'Pure\r'},
            {'id': 's1', 'start': 5, 'end': 10, 'text': 'water'},
        ]})
        self.source['issues'] = ['Title：包含混合文字样式，需要手动处理']
        entry = next(text for text in self.params['groups'][0]['texts'] if text['layerId'] == 20)
        entry['styleSegments'] = {'DE': [{'styleId': 's0', 'text': 'Reines '}, {'styleId': 's1', 'text': 'Wasser'}]}
        return entry

    def test_styled_translation_preserves_verified_source_ranges_in_task(self):
        entry = self.styled()
        plan = self.prepare()
        self.assertFalse(plan['issues'])
        self.assertEqual(self.task(plan)['bindings'][0]['styleSegments'], entry['styleSegments']['DE'])

    def test_missing_swapped_or_unknown_word_style_evidence_never_stages_a_group(self):
        entry = self.styled()
        for value in (None, [], [{'styleId': 's3', 'text': 'Reines Wasser'}], [{'styleId': 's0', 'text': 'Reines'}]):
            entry['styleSegments']['DE'] = value
            plan = self.prepare()
            self.assertFalse(plan['tasks'])
            self.assertTrue(plan['issues'])

    def test_word_order_can_change_but_numeric_emphasis_cannot_move_to_another_style(self):
        runs = [{'id': 's0', 'text': '4,000\r'}, {'id': 's1', 'text': 'Bottles of 500ml Water'}]
        correct = [{'styleId': 's1', 'text': 'Flaschen mit 500ml Wasser: '}, {'styleId': 's0', 'text': '4.000'}]
        self.assertEqual(ml.validate_translation_style_segments(runs, ''.join(s['text'] for s in correct), correct), correct)
        swapped = [{'styleId': 's0', 'text': correct[0]['text']}, {'styleId': 's1', 'text': correct[1]['text']}]
        with self.assertRaisesRegex(ValueError, '数字'):
            ml.validate_translation_style_segments(runs, ''.join(s['text'] for s in swapped), swapped)

    def test_real_font_or_lock_issues_are_still_blocked(self):
        self.styled()
        self.source['issues'].append('Title：缺少字体 ArialMT')
        self.assertFalse(self.prepare()['tasks'])

    def test_certification_codes_cannot_swap_styles_with_their_heading(self):
        runs = [{'id': 's0', 'text': 'European standards: '}, {'id': 's1', 'text': 'CE/GS/ROHS'}]
        with self.assertRaisesRegex(ValueError, '认证代码'):
            ml.validate_translation_style_segments(runs, 'Normes européennes : CE/GS/ROHS', [
                {'styleId': 's1', 'text': 'Normes européennes : '}, {'styleId': 's0', 'text': 'CE/GS/ROHS'}])

    def test_corrupt_utf16_and_stale_style_ranges_are_rejected(self):
        self.styled()
        self.source['texts'][0]['styleRuns'][0]['end'] = 6
        self.assertFalse(ml.translation_style_runs(self.source['texts'][0]))
        self.assertFalse(self.prepare()['tasks'])

    def test_style_only_on_spaces_does_not_require_ai_correspondence(self):
        runs = ml.translation_style_runs({'text': '1 ', 'mixed': True, 'styleRuns': [
            {'id': 's0', 'start': 0, 'end': 1, 'text': '1'}, {'id': 's1', 'start': 1, 'end': 2, 'text': ' '}]})
        self.assertEqual([run['id'] for run in runs], ['s0', 's0'])
