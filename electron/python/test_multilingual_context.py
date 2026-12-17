"""Exercise the actual early Photoshop context script and production decoder offline."""
import json
import shutil
import subprocess
import unittest

import multilingual as ml
import nivo_backend as backend


@unittest.skipUnless(shutil.which('node'), 'Node is required for the Photoshop protocol fixture')
class PhotoshopContextProtocolTests(unittest.TestCase):
    def runner(self, document):
        def adobe(app_name, script):
            self.assertEqual(app_name, 'PS')
            # No Photoshop, file access, network or editing APIs are exposed.
            fixture = r'''
const vm=require('node:vm'),fs=require('node:fs');
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const doc=input.document;
if(doc && !doc.fullName)Object.defineProperty(doc,'fullName',{get(){throw Error('Unsaved document')}});
const app={documents:doc?[doc]:[],activeDocument:doc};
process.stdout.write(String(vm.runInNewContext(input.script,{app,stringIDToTypeID:value=>value},{timeout:1000})));
'''
            result = subprocess.run([shutil.which('node'), '-e', fixture],
                                    input=json.dumps({'document': document, 'script': script}),
                                    capture_output=True, text=True, check=True, timeout=5)
            return result.stdout
        return ml.script_runner(adobe, backend.result_helpers_js, backend.decode_adobe_result)

    def test_saved_context_passes_real_decoder_without_scanning_layers(self):
        result = self.runner({'id': 42, 'name': 'Project.psb', 'fullName': {'fsName': 'E:/test/Project.psb'}})('context', {})
        self.assertEqual(result, {'ok': True, 'documentId': 42, 'document': 'Project.psb', 'path': 'E:/test/Project.psb'})

    def test_unsaved_document_still_has_success_and_identity(self):
        result = self.runner({'id': 7, 'name': 'Untitled'})('context', {})
        self.assertTrue(result['ok'])
        self.assertEqual((result['documentId'], result['path']), (7, ''))

    def test_no_document_remains_an_explicit_failure(self):
        with self.assertRaisesRegex(RuntimeError, 'Photoshop'):
            self.runner(None)('context', {})

    def test_missing_success_flag_is_not_silently_accepted(self):
        with self.assertRaises(RuntimeError):
            backend.decode_adobe_result(json.dumps({'documentId': 42, 'path': 'E:/test/Project.psb'}))
