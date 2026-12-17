"""Regression for real Illustrator raster artwork with optional undefined attributes."""
import json
from pathlib import Path
import subprocess
import unittest

from nivo_backend import result_helpers_js


class ExportRecognitionTests(unittest.TestCase):
    def js(self, script):
        result = subprocess.run(['node', '-e', script], capture_output=True, text=True, check=True)
        return json.loads(result.stdout)

    def test_optional_appearance_serializes_as_json(self):
        data = self.js(result_helpers_js() + '''
console.log(stringify([undefined, NaN, Infinity, {missing:undefined}, 12]));''')
        self.assertEqual(data, [None, None, None, {'missing': None}, 12])

    def test_hidden_raster_layers_use_preview_matcher_and_actual_boards(self):
        body = Path(__file__).with_name('batch_export.jsx').read_text(encoding='utf-8')
        fixture = '''
var doc={name:"fixture.ai",fullName:{fsName:"fixture.ai"},layers:[],artboards:[
 {name:"First",artboardRect:[0,100,100,0]},
 {name:"Second",artboardRect:[200,100,300,0]}]};
function layer(name,x,visible){var l={name:name,visible:visible,locked:false,layers:[],pageItems:[],parent:doc};
 var raster={name:"embedded",typename:"RasterItem",hidden:false,locked:false,
 geometricBounds:[x,90,x+20,10],parent:l};l.pageItems.push(raster);doc.layers.push(l);}
layer(" en ",10,true);layer("ES",10,false);layer("it",210,false);
var app={documents:[doc],activeDocument:doc},payload={app:"AI",tokens:["EN","ES","IT"]},operation="scan";
'''
        data = self.js(result_helpers_js() + fixture +
                       '\nvar raw=(function(){' + body + '})();console.log(decodeURIComponent(raw));')
        self.assertTrue(data['ok'], data)
        self.assertEqual(data['boards'][0]['languages'], ['EN', 'ES'])
        self.assertEqual(data['boards'][1]['languages'], ['IT'])
        self.assertTrue(all(not board['issues'] for board in data['boards']))


if __name__ == '__main__':
    unittest.main()
