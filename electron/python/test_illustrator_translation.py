import copy
import unittest
from unittest.mock import Mock

import illustrator_translation as ai
import multilingual as ml


class IllustratorAdapterTests(unittest.TestCase):
    def setUp(self):
        ml.PLANS.clear()

    def test_default_application_preserves_old_ps_clients(self):
        self.assertEqual(ai.application({}), 'PS')
        self.assertEqual(ai.application({'app': 'AI'}), 'AI')
        for value in ('ai', None, 'AE', 0):
            with self.subTest(value=value), self.assertRaises(ValueError):
                ai.application({'app': value})

    def test_execute_cannot_change_application_after_preflight(self):
        ps, illustrator = Mock(), Mock()
        ml.PLANS['ai'] = {'app': 'AI'}
        ml.PLANS['ps'] = {'app': 'PS'}
        self.assertIs(ai.execute_runner({'planId': 'ai', 'app': 'PS'}, ps, illustrator), illustrator)
        self.assertIs(ai.execute_runner({'planId': 'ps', 'app': 'AI'}, ps, illustrator), ps)
        self.assertIs(ai.execute_runner({'planId': 'missing', 'app': 'AI'}, ps, illustrator), ps)

    def test_ai_preflight_uses_top_down_coordinates_and_keeps_native_artboards(self):
        source = {'id': 2, 'name': 'EN', 'parentId': 1, 'boardId': 1, 'language': 'EN', 'signature': 'sig',
                  'issues': [], 'graphics': [], 'artboards': [[-100, -500, 900, 500]], 'texts': [
                      {'id': 3, 'name': 'Water', 'text': 'Pure water', 'indexPath': [0, 0], 'mixed': False}]}
        snapshot = {'app': 'AI', 'documentId': 1, 'path': 'sample.ai', 'boards': [
            {'id': 1, 'name': '项目顶层', 'rect': [-100, -500, 900, 500], 'groups': [source]}]}
        run = Mock(return_value=copy.deepcopy(snapshot))
        params = {'app': 'AI', 'documentId': 1, 'documentPath': 'sample.ai', 'targetLanguages': ['DE'], 'groups': [
            {'groupId': 2, 'signature': 'sig', 'sourceLanguage': 'EN', 'texts': [
                {'layerId': 3, 'source': 'Pure water', 'translations': {'DE': 'Reines Wasser'}}]}]}
        plan = ml.prepare_translation(params, run)
        self.assertFalse(plan['issues'])
        stored = ml.PLANS[plan['id']]
        self.assertEqual(stored['app'], 'AI')
        task = next(iter(stored['tasks'].values()))
        self.assertEqual(task['source']['artboards'], source['artboards'])
        self.assertEqual(task['bindings'][0]['region'], {'x': -100, 'y': -500, 'width': 1000, 'height': 1000})
        params['app'] = 'AE'
        with self.assertRaises(ValueError):
            ml.prepare_translation(params, run)

    def test_quick_switch_ignores_ps_scope_but_rejects_ambiguous_tokens(self):
        run = Mock(return_value={'ok': True})
        ai.quick_scan({'dimensions': [{'id': 'languages', 'name': '语种', 'mode': 'groups', 'tokens': ['EN', 'DE']}]}, run)
        run.assert_called_once_with('quickScan', {'dimensions': [{'id': 'languages', 'name': '语种', 'tokens': ['EN', 'DE']}]})
        for dimensions in ([], [{'id': 'a', 'tokens': ['EN', 'en']}], [{'id': 'a', 'tokens': ['EN']}, {'id': 'b', 'tokens': ['EN']}]):
            with self.subTest(dimensions=dimensions), self.assertRaises(ValueError):
                ai.quick_scan({'dimensions': dimensions}, run)


if __name__ == '__main__':
    unittest.main()
