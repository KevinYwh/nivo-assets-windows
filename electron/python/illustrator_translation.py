"""Illustrator adapter for the shared EN translation preflight, no network/save."""
import json
from pathlib import Path

import multilingual


def application(params):
    value = params.get('app', 'PS')
    if value not in ('PS', 'AI'):
        raise ValueError('请选择 Photoshop 或 Illustrator。')
    return value


def script_runner(run_adobe_script, helpers, decode):
    def run(operation, payload):
        body = Path(__file__).with_name('multilingual_ai.jsx').read_text(encoding='utf-8')
        script = '(function(){' + helpers() + '\nvar operation=' + json.dumps(operation) + ';var payload=' + json.dumps(payload, ensure_ascii=True) + ';\n' + body + '\n})();'
        result = decode(run_adobe_script('AI', script))
        if operation == 'scan':
            for board in result['boards']:
                for group in board['groups']:
                    group['signature'] = multilingual.group_signature(group)
        return result
    return run


def execute_runner(params, photoshop, illustrator):
    plan = multilingual.PLANS.get(params.get('planId'))
    # Never trust a caller-supplied app to reroute a prepared task.
    return illustrator if plan and plan.get('app') == 'AI' else photoshop


def quick_scan(params, run):
    dimensions = params.get('dimensions')
    if not isinstance(dimensions, list) or not dimensions or len(dimensions) > 100:
        raise ValueError('快速切换预设至少需要一个分类。')
    normalized, owners, ids = [], set(), set()
    for item in dimensions:
        if not isinstance(item, dict) or not isinstance(item.get('id'), str) or not item['id'] or item['id'] in ids or item['id'] in ('__proto__', 'constructor', 'prototype'):
            raise ValueError('分类 ID 无效。')
        ids.add(item['id'])
        tokens = item.get('tokens')
        if not isinstance(tokens, list) or not tokens or len(tokens) > 1000 or any(not isinstance(token, str) or not token.strip() or len(token) > 200 or token in ('__proto__', 'constructor', 'prototype') for token in tokens):
            raise ValueError('分类词条无效。')
        for token in tokens:
            key = token.strip().casefold()
            if key in owners:
                raise ValueError('分类词条重复，请保持词条唯一。')
            owners.add(key)
        normalized.append({'id': item['id'], 'name': item.get('name') or item['id'], 'tokens': tokens})
    return run('quickScan', {'dimensions': normalized})
