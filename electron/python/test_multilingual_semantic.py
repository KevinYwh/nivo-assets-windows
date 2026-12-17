import copy
import unittest
from unittest.mock import Mock, patch
import multilingual as ml


class SemanticTests(unittest.TestCase):
    def test_range_and_unit_formats_do_not_masquerade_as_changed_values_or_models(self):
        for left,right in [('45-95°C','45–95 °C'),('2000W','2000 W'),('3 seconds','3 Sek.'),('3-5 min','3–5 min')]:
            self.assertEqual(ml.invariants(left),ml.invariants(right))
        self.assertNotEqual(ml.invariants('-5°C'),ml.invariants('5°C'))
        self.assertNotEqual(ml.invariants('CBBEH3952-2B'),ml.invariants('CBBEH3952-3B'))

    def test_signature_defers_only_obstacle_geometry(self):
        group={'id':10,'texts':[{'text':'Water','position':[20,30],'size':24}], 'graphics':[{'id':1}], 'scene':[{'id':2}]}
        signature=ml.group_signature(group)
        changed=copy.deepcopy(group);changed['scene']=[];changed['graphics']=[]
        self.assertEqual(signature,ml.group_signature(changed))
        changed['texts'][0]['position']=[21,30]
        self.assertNotEqual(signature,ml.group_signature(changed))

    def test_runner_transports_validation_cache_without_exposing_it_to_renderer(self):
        cache={'docId':1,'history':10,'fontKey':'fonts','fonts':{'ArialMT':True},'groups':{},'scenes':{}}
        responses=iter([{'ok':True,'documentId':1,'boards':[],'_validation':cache},{'ok':True,'_validation':{**cache,'history':11}},{'ok':True}])
        scripts=[]
        run=ml.script_runner(lambda app,script:scripts.append(script),lambda:'',lambda value:next(responses))
        scan=run('scan',{'languages':['EN']});self.assertNotIn('_validation',scan)
        execute=run('execute',{'documentId':1});self.assertNotIn('_validation',execute)
        run('execute',{'documentId':1})
        self.assertIn('"validationCache":',scripts[1]);self.assertIn('"history": 10',scripts[1]);self.assertIn('"history": 11',scripts[2])

    def setUp(self):
        self.row={'key':'r','row':7,'label':'Feature','texts':{'EN':'Pure water\nEasy care','DE':'Einfache Pflege\nReines Wasser'}}
        self.evidence={'version':1,'rowKey':'r','source':{'start':0,'end':10,'text':'Pure water'},'targets':{'DE':{'start':16,'end':29,'text':'Reines Wasser'}}}

    def test_reordered_original_fragments_are_valid(self):
        self.assertEqual(ml.validate_semantic(self.evidence,self.row,'EN','Pure water','DE'),'Reines Wasser')

    def test_forged_quotes_changed_rows_and_numbers_are_rejected(self):
        for key,value in [('rowKey','stale'),('version',2)]:
            bad={**self.evidence,key:value}
            with self.assertRaises(ValueError):ml.validate_semantic(bad,self.row,'EN','Pure water','DE')
        bad=copy.deepcopy(self.evidence);bad['targets']['DE']['text']='Invented'
        with self.assertRaises(ValueError):ml.validate_semantic(bad,self.row,'EN','Pure water','DE')
        with self.assertRaisesRegex(ValueError,'单位'):ml.validate_semantic(self.evidence,self.row,'EN','500 ml','DE')

    def test_utf16_offsets_support_surrogates_and_reject_split_characters(self):
        row={'key':'r','texts':{'EN':'😀 Pure water','DE':'😀 Reines Wasser'}}
        evidence={'version':1,'rowKey':'r','source':{'start':3,'end':13,'text':'Pure water'},'targets':{'DE':{'start':3,'end':16,'text':'Reines Wasser'}}}
        self.assertEqual(ml.validate_semantic(evidence,row,'EN','Pure water','DE'),'Reines Wasser')
        evidence['source']={'start':1,'end':2,'text':'x'}
        with self.assertRaises(ValueError):ml.validate_semantic(evidence,row,'EN','Pure water','DE')

    def test_units_and_models_use_same_strict_invariants(self):
        self.assertNotEqual(ml.invariants('500 ml + 2 L'),ml.invariants('500 L + 2 ml'))
        self.assertNotEqual(ml.invariants('3 months'),ml.invariants('3 years'))
        self.assertEqual(ml.invariants('2 Monate'),ml.invariants('2 months'))

    def test_prepare_rechecks_semantic_provenance_and_duplicate_ownership(self):
        source={'id':10,'parentId':1,'boardId':1,'language':'EN','signature':'s','issues':[],'texts':[{'id':20,'text':'Pure water','indexPath':[0]}]}
        snapshot={'documentId':1,'path':'a.psd','boards':[{'id':1,'name':'A','rect':[0,0,900,900],'groups':[source]}]}
        book={'path':'a.xlsx','fingerprint':'f','rows':[self.row],'columns':{'EN':'A','DE':'B'}}
        binding={'start':0,'end':1,'rowKey':'r','semantic':self.evidence,'overrides':{'DE':'Reines Wasser'},'region':{'x':0,'y':0,'width':900,'height':900}}
        choice={'groupId':10,'signature':'s','rowKey':'r','selected':True,'confirmed':True,'targets':['DE'],'bindings':{'20':binding}}
        params={'workbook':book,'documentId':1,'documentPath':'a.psd','choices':[choice]}
        with patch.object(ml,'read_workbook',return_value=book):
            result=ml.prepare(params,Mock(return_value=snapshot));self.assertEqual(len(result['tasks']),1)
            binding['overrides']['DE']='Invented'
            result=ml.prepare(params,Mock(return_value=snapshot));self.assertEqual(len(result['tasks']),0)
            binding['overrides']['DE']='Reines Wasser'
            source['texts'].append({'id':21,'text':'Pure water','indexPath':[1]});choice['bindings']['21']=binding
            result=ml.prepare(params,Mock(return_value=snapshot));self.assertIn('重复',result['issues'][0]['message'])

    def test_missing_one_semantic_target_does_not_discard_other_language(self):
        source={'id':10,'parentId':1,'boardId':1,'language':'EN','signature':'s','issues':[],'texts':[{'id':20,'text':'Pure water','indexPath':[0]}]}
        snapshot={'documentId':1,'path':'a.psd','boards':[{'id':1,'name':'A','rect':[0,0,900,900],'groups':[source]}]}
        row=copy.deepcopy(self.row);row['texts']['FR']='Eau pure'
        book={'path':'a.xlsx','fingerprint':'f','rows':[row],'columns':{'EN':'A','DE':'B','FR':'C'}}
        binding={'start':0,'end':1,'rowKey':'r','semantic':self.evidence,'overrides':{'DE':'Reines Wasser'},'region':{'x':0,'y':0,'width':900,'height':900}}
        choice={'groupId':10,'signature':'s','rowKey':'r','selected':True,'confirmed':True,'targets':['DE','FR'],'bindings':{'20':binding}}
        with patch.object(ml,'read_workbook',return_value=book):
            result=ml.prepare({'workbook':book,'documentId':1,'documentPath':'a.psd','choices':[choice]},Mock(return_value=snapshot))
        self.assertEqual([task['language'] for task in result['tasks']],['DE'])
        self.assertEqual(result['issues'][0]['language'],'FR')
