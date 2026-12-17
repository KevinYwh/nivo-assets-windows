import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import openpyxl
import multilingual as ml


class MultilingualTests(unittest.TestCase):
    def test_detects_language_region_after_cover_sheet_and_late_header(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'regions.xlsx';book=openpyxl.Workbook();book.active['A1']='Cover EN is not a language header'
            sheet=book.create_sheet('Translations');sheet['I42']='EN / English';sheet['J42']='DE';sheet['I43']='Pure water';sheet['J43']='Reines Wasser'
            sheet['I44']='EN';sheet['J44']='DE';sheet['D43']='Ignore these design notes';book.save(path)
            parsed=ml.read_workbook({'path':str(path)})
            self.assertEqual((parsed['sheet'],parsed['headerRow']),('Translations',42))
            self.assertEqual(parsed['columns'],{'EN':'I','DE':'J'});self.assertEqual(len(parsed['rows']),1)
            self.assertNotIn('Ignore these design notes',str(parsed))

    def test_duplicate_language_headers_require_explicit_columns(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'duplicate.xlsx';book=openpyxl.Workbook();sheet=book.active
            sheet.append(['EN','DE','EN']);sheet.append(['Water','Wasser','Different copy']);book.save(path)
            with self.assertRaisesRegex(ValueError,'重复语种'):ml.read_workbook({'path':str(path)})
            self.assertEqual(ml.read_workbook({'path':str(path),'columns':{'EN':'A','DE':'B'}})['columns'],{'EN':'A','DE':'B'})

    def test_detected_workbook_configuration_reuses_readonly_parse(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'copy.xlsx';self.workbook(path)
            with patch('openpyxl.load_workbook',wraps=openpyxl.load_workbook) as load:
                book=ml.read_workbook({'path':str(path)})
                again=ml.read_workbook(book)
                self.assertEqual(load.call_count,1)
                again['rows'][0]['texts']['EN']='not a source edit'
                self.assertNotEqual(ml.read_workbook(book)['rows'][0]['texts']['EN'],'not a source edit')

    def workbook(self, path):
        book = openpyxl.Workbook()
        sheet = book.active
        sheet.title = '需求'
        for cell, value in {'D2':'设计备注','H2':'中文卖点','L2':'EN','M2':'DE','N2':'NL（不用A+）',
                            'D7':'没有boost，删除所有文字','H7':'9档+触控+Boost',
                            'L7':'Boost\n9 Power Levels\nTouch Control',
                            'M7':'Boost\n9 Leistungsstufen\nTouch-Bedienung',
                            'N7':'Boost\n9 vermogensniveaus\nTouchbediening'}.items():
            sheet[cell] = value
        book.save(path)

    def test_workbook_detects_language_columns_without_interpreting_notes(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)/'copy.xlsx'; self.workbook(path)
            result = ml.read_workbook({'path':str(path)})
            self.assertEqual(result['headerRow'],2)
            self.assertEqual(result['labelColumn'],'H')
            self.assertEqual(result['columns'],{'EN':'L','DE':'M','NL':'N'})
            self.assertNotIn('没有boost',str(result))
            self.assertEqual(result['rows'][0]['row'],7)

    def test_row_identity_survives_insertion_and_duplicate_content_remains_distinct(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'copy.xlsx'; self.workbook(path)
            before=ml.read_workbook({'path':str(path)})
            book=openpyxl.load_workbook(path); sheet=book.active
            sheet.insert_rows(4); book.save(path)
            after=ml.read_workbook({'path':str(path)})
            self.assertEqual(before['rows'][0]['key'],after['rows'][0]['key'])
            self.assertEqual(after['rows'][0]['row'],8)
            for col in ('H','L','M','N'):sheet[f'{col}9']=sheet[f'{col}8'].value
            book.save(path)
            duplicate=ml.read_workbook({'path':str(path)})
            self.assertNotEqual(duplicate['rows'][0]['key'],duplicate['rows'][1]['key'])

    def test_mapping_ignores_layer_order_and_layout_breaks_but_not_punctuation(self):
        texts=[{'id':3,'text':'Touch\rControl'},{'id':2,'text':'9 Power\rLevels'},{'id':1,'text':'Boost'}]
        bindings=ml.bind_fragments(texts,'Boost\n9 Power Levels\nTouch Control')
        self.assertEqual([(x['layerId'],x['start']) for x in bindings],[(3,2),(2,1),(1,0)])
        self.assertIsNone(ml.bind_fragments(texts,'Boost\n9 Power Levels!\nTouch Control'))
        self.assertIsNone(ml.bind_fragments([{'id':1,'text':'Boost'}],'Boost\nBoost'))

    def test_single_generic_word_and_multiple_complete_matches_require_review(self):
        source={'language':'EN','texts':[{'id':1,'text':'Boost'}]}
        rows=[{'row':7,'key':'a','texts':{'EN':'Boost'}}]
        self.assertEqual(ml.match_rows(source,rows)['status'],'review')
        source['texts'].append({'id':2,'text':'Touch Control'})
        rows[0]['texts']['EN']='Boost\nTouch Control'
        self.assertEqual(ml.match_rows(source,rows)['status'],'matched')
        rows.append({**rows[0],'key':'b','row':8})
        self.assertEqual(ml.match_rows(source,rows)['status'],'review')

    def test_distinctive_single_headline_matches_but_numbers_and_short_terms_do_not(self):
        source={'language':'EN','texts':[{'id':1,'text':'Pure Water, Anywhere'}]}
        rows=[{'row':7,'key':'a','texts':{'EN':'Pure Water, Anywhere'}}]
        self.assertEqual(ml.match_rows(source,rows)['rowKey'],'a')
        source['texts']=[{'id':1,'text':'Boost'},{'id':2,'text':'9'}]
        rows[0]['texts']['EN']='Boost\n9'
        self.assertEqual(ml.match_rows(source,rows)['status'],'review')
        source['texts']=[{'id':1,'text':'8 Power Levels'}]
        rows[0]['texts']['EN']='9 Power Levels'
        self.assertEqual(ml.match_rows(source,rows)['status'],'review')

    def test_prepare_stages_tasks_and_rejects_stale_or_invalid_bindings(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'copy.xlsx';self.workbook(path)
            book=ml.read_workbook({'path':str(path)})
            source={'id':10,'parentId':1,'boardId':1,'language':'EN','texts':[{'id':20,'text':'Boost','indexPath':[0]}],'issues':[],'signature':'source'}
            target={'id':11,'parentId':1,'boardId':1,'language':'DE','texts':[{'id':21,'text':'old'}],'issues':[],'signature':'target'}
            snapshot={'documentId':1,'path':'a.psd','boards':[{'id':1,'name':'a','rect':[0,0,2500,2500],'groups':[source,target]}]}
            region={'x':100,'y':100,'width':500,'height':100}
            choice={'groupId':10,'rowKey':book['rows'][0]['key'],'signature':'source','selected':True,'confirmed':True,'targets':['DE'],
                    'bindings':{'20':{'start':0,'end':1,'region':region,'targetIds':{'DE':21},'targetRegions':{'DE':region}}}}
            params={'documentId':1,'documentPath':'a.psd','workbook':book,'choices':[choice]}
            run=Mock(return_value=snapshot)
            plan=ml.prepare(params,run)
            self.assertFalse(plan['issues']);self.assertEqual(plan['tasks'][0]['mode'],'update')
            run.assert_called_once_with('scan',{'languages':['EN','DE','NL'],'groupIds':[10]})
            run.reset_mock();run.return_value={'ok':True}
            payload={'planId':plan['id'],'taskId':plan['tasks'][0]['id']}
            ml.execute(payload,run)
            with self.assertRaisesRegex(ValueError,'已执行'):ml.execute(payload,run)
            choice['signature']='stale'
            with self.assertRaisesRegex(ValueError,'已变化'):ml.prepare(params,Mock(return_value=snapshot))
            choice['signature']='source';choice['bindings']['20']['targetIds']={}
            blocked=ml.prepare(params,Mock(return_value=snapshot))
            self.assertEqual(len(blocked['tasks']),0);self.assertIn('目标文字',blocked['issues'][0]['message'])

    def test_regions_reject_nonfinite_or_empty_values(self):
        for region in ({'x':0,'y':0,'width':0,'height':10},{'x':float('nan'),'y':0,'width':100,'height':10}):
            with self.assertRaises(ValueError):ml.validate_region(region)

    def test_equal_line_counts_cannot_bypass_target_alignment(self):
        row={'key':'row','row':7,'label':'Feature','texts':{'EN':'Touch Control\nPower Levels','DE':'Leistungsstufen\nTouch-Bedienung'}}
        workbook={'path':'copy.xlsx','fingerprint':'same','columns':{'EN':'A','DE':'B'},'rows':[row]}
        source={'id':10,'parentId':1,'boardId':1,'language':'EN','texts':[{'id':20,'text':'Touch Control','indexPath':[0]}],'issues':[],'signature':'source'}
        snapshot={'documentId':1,'path':'a.psd','boards':[{'id':1,'name':'Feature','rect':[0,0,1000,800],'groups':[source]}]}
        choice={'groupId':10,'rowKey':'row','signature':'source','selected':True,'confirmed':True,'targets':['DE'],'bindings':{'20':{'start':0,'end':1,'region':{'x':0,'y':0,'width':500,'height':100}}}}
        with patch.object(ml,'read_workbook',return_value=workbook):
            plan=ml.prepare({'workbook':workbook,'documentId':1,'documentPath':'a.psd','choices':[choice]},Mock(return_value=snapshot))
        self.assertFalse(plan['tasks'])
        self.assertIn('避免按行号误填',plan['issues'][0]['message'])

    def test_role_labels_and_layout_breaks_do_not_change_copy_identity(self):
        self.assertEqual(ml.normalized('Headline: Pure\rWater'),'pure water')
        self.assertEqual(ml.normalized('小标题：✓ Clean water'),'clean water')


if __name__=='__main__':unittest.main()
