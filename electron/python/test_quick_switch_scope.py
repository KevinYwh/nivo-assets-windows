import unittest
from quick_switch_scope import scoped_targets

class ScopeTests(unittest.TestCase):
    def setUp(self):
        self.targets = {'EN': [{'id': 1, 'scopeKey': '1'}, {'id': 2, 'scopeKey': '2'}], 'DE': [{'id': 3, 'scopeKey': '1'}]}
    def test_stable_scope_not_duplicate_label(self):
        result = scoped_targets(self.targets, 'EN', ['2'])
        self.assertEqual(result['EN'][0]['id'], 2)
        self.assertEqual(result['DE'], [])
    def test_missing_target_branch_is_untouched(self):
        result = scoped_targets(self.targets, 'DE', ['1', '2'])
        self.assertEqual([entry['id'] for entry in result['EN']], [1])
    def test_invalid_or_empty_selection_does_not_expand_to_all(self):
        for keys in ([], ['missing'], '1'):
            with self.assertRaises(ValueError): scoped_targets(self.targets, 'EN', keys)
    def test_missing_target_is_not_a_hide_command(self):
        with self.assertRaises(ValueError): scoped_targets(self.targets, 'DE', ['2'])
    def test_all_preserves_compatibility(self):
        self.assertIs(scoped_targets(self.targets, 'EN', None), self.targets)
