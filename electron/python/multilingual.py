"""Local workbook mapping and transactional Photoshop multilingual generation."""
import hashlib
import copy
import json
import math
import re
import time
import uuid
from pathlib import Path

PLANS = {}
WORKBOOK_CACHE = {}
LANGUAGES = {'EN', 'DE', 'FR', 'IT', 'ES', 'NL', 'PT', 'PL', 'JA', 'KO', 'ZH', 'AR', 'TR', 'SV', 'DA', 'FI', 'NO', 'CS', 'RO', 'HU', 'EL', 'UK', 'RU'}


def normalized(value):
    value = re.sub(r'(^|[\r\n])\s*(?:大标题|小标题|主标题|副标题|标题|正文|headline|title|subtitle|body)\s*[:：]\s*', r'\1', str(value or ''), flags=re.I)
    value = re.sub(r'(^|[\r\n])\s*[✓✔•·]\s*', r'\1', value)
    return re.sub(r'\s+', ' ', value).strip().casefold()


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()


def group_signature(group):
    # Visual obstacles are loaded at preflight, not needed for semantic scan.
    return digest({key:value for key,value in group.items() if key not in ('signature','graphics','scene')})


def fingerprint(path):
    result = hashlib.sha256()
    with open(path, 'rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            result.update(chunk)
    return result.hexdigest()


def header_language(value):
    match = re.match(r'^\s*([A-Za-z]{2})(?=\s|[（(\-_:：/]|$)', str(value or ''))
    code = match.group(1).upper() if match else ''
    return code if code in LANGUAGES else ''


def read_workbook(params):
    import openpyxl
    from openpyxl.utils import get_column_letter, column_index_from_string
    path = Path(params['path']).resolve()
    if path.suffix.lower() != '.xlsx':
        raise ValueError('第一版仅支持 .xlsx 文档。')
    stamp = path.stat()
    cache_key = (str(path), stamp.st_size, stamp.st_mtime_ns, json.dumps({k: params.get(k) for k in ('sheet','headerRow','columns','labelColumn')}, sort_keys=True))
    if cache_key in WORKBOOK_CACHE:
        return copy.deepcopy(WORKBOOK_CACHE[cache_key])
    before = fingerprint(path)
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        # Language headers, rather than a fixed sheet or row number, locate the
        # copy area. Prefer the first strongest header; titles/notes aren't data.
        def detect_header(candidate):
            best=(0,0)
            for index, cells in enumerate(candidate.iter_rows(max_row=min(candidate.max_row,100)),1):
                count=len({header_language(c.value) for c in cells} - {''})
                if count>best[0]:best=(count,index)
            return best
        if params.get('sheet'):
            sheet=book[params['sheet']]
        else:
            sheet=max(book.worksheets,key=lambda candidate:detect_header(candidate)[0])
        header = int(params.get('headerRow') or 0)
        if not header:
            count,header=detect_header(sheet)
            if count<2:raise ValueError('未找到包含至少两个语种代码（如 EN、DE）的表头，请指定表头行和语种列。')
        if header < 1 or header > sheet.max_row:
            raise ValueError('表头行不在工作表范围内。')
        headings = list(next(sheet.iter_rows(min_row=header, max_row=header)))
        codes=[header_language(c.value) for c in headings if header_language(c.value)]
        if params.get('columns') is None and len(codes)!=len(set(codes)):
            raise ValueError('表头存在重复语种列，请明确选择本次使用的文案列。')
        detected = {header_language(c.value): get_column_letter(index) for index, c in enumerate(headings, 1) if header_language(c.value)}
        columns = params.get('columns') if params.get('columns') is not None else detected
        if not columns or len(set(columns.values())) != len(columns):
            raise ValueError('请设置互不重复的语种文案列。')
        columns = {str(code).upper(): str(col).upper() for code, col in columns.items()}
        for code, col in columns.items():
            if not re.fullmatch(r'[A-Z]{2}(?:-[A-Z]{2})?', code):
                raise ValueError('语种代码格式无效。')
            column_index_from_string(col)
        label = params.get('labelColumn') or next((get_column_letter(index) for index, c in enumerate(headings, 1) if str(c.value or '').strip() in {'中文卖点', '卖点', '卖点名称', '图片'}), '')
        indices = {code: column_index_from_string(col) - 1 for code, col in columns.items()}
        label_index = column_index_from_string(label) - 1 if label else None
        rows = []
        occurrences = {}
        for row_number, row in enumerate(sheet.iter_rows(min_row=header + 1), header + 1):
            # Only explicitly selected language columns and the feature label
            # enter the model. Designer notes are never supplied to matching.
            texts = {code: str(row[index].value) if index < len(row) and row[index].value is not None else '' for code, index in indices.items()}
            if sum(header_language(texts[code])==code for code in texts)>=2:
                continue  # Repeated language header, not a selling-point row.
            if not any(texts.values()):
                continue
            name = str(row[label_index].value or '') if label_index is not None and label_index < len(row) else ''
            key = digest({'label': name, 'texts': texts})
            occurrences[key] = occurrences.get(key, 0) + 1
            rows.append({'row': row_number, 'label': name, 'texts': texts, 'key': key + ':' + str(occurrences[key])})
        if before != fingerprint(path):
            raise ValueError('文档在读取期间发生变化，请重新导入。')
        result = {'path': str(path), 'fingerprint': before, 'sheets': book.sheetnames, 'sheet': sheet.title,
                'headerRow': header, 'labelColumn': label, 'columns': columns,
                'headings': [{'column': get_column_letter(index), 'label': str(c.value or '')} for index, c in enumerate(headings, 1)], 'rows': rows}
        WORKBOOK_CACHE[cache_key] = copy.deepcopy(result)
        resolved_config = {'sheet':sheet.title,'headerRow':header,'columns':columns,'labelColumn':label}
        resolved_key = (str(path),stamp.st_size,stamp.st_mtime_ns,json.dumps(resolved_config,sort_keys=True))
        WORKBOOK_CACHE[resolved_key] = copy.deepcopy(result)
        while len(WORKBOOK_CACHE) > 8:
            del WORKBOOK_CACHE[next(iter(WORKBOOK_CACHE))]
        return result
    finally:
        book.close()


def fragments(value):
    return [line.strip() for line in str(value or '').splitlines() if line.strip()]


def bind_fragments(texts, value):
    """Require a unique exact contiguous fragment match for every text layer."""
    parts = fragments(value)
    bindings, used = [], set()
    for layer in texts:
        needle = normalized(layer['text'])
        candidates = [(start, end) for start in range(len(parts)) for end in range(start + 1, len(parts) + 1)
                      if needle and normalized(' '.join(parts[start:end])) == needle]
        if len(candidates) != 1:
            return None
        start, end = candidates[0]
        if used.intersection(range(start, end)):
            return None
        used.update(range(start, end))
        bindings.append({'layerId': layer['id'], 'start': start, 'end': end})
    return bindings if bindings else None


def match_rows(source, rows):
    candidates = []
    for row in rows:
        bindings = bind_fragments(source['texts'], row['texts'].get(source['language'], ''))
        if bindings:
            candidates.append({'rowKey': row['key'], 'row': row['row'], 'bindings': bindings})
    # Permit a distinctive complete headline, but never use short generic terms
    # (even two of them) or fuzzy similarity to authorize an association.
    evidence = ''.join(str(layer['text']) for layer in source['texts'])
    automatic = len(candidates) == 1 and sum(char.isalnum() for char in evidence) >= 12
    return {'status': 'matched' if automatic else 'review', 'candidates': candidates,
            'rowKey': candidates[0]['rowKey'] if automatic else ''}


def scan(params, run_script):
    payload={'languages': params.get('languages') or sorted(LANGUAGES), 'groupIds': params.get('groupIds') or []}
    if params.get('includeGeometry'):payload['includeGeometry']=True
    return run_script('scan',payload)


def invariants(value):
    original=value
    value=re.sub(r'(?<=\d)\s*[-–—−]\s*(?=\d)',' ',value)
    def number(raw):
        return re.sub(r'[.,]', '', raw) if re.fullmatch(r'[+-]?\d{1,3}(?:[.,]\d{3})+', raw) else raw.replace(',', '.')
    result = ['n:' + number(raw) for raw in re.findall(r'[+-]?\d+(?:[.,]\d+)*', value)]
    result += ['m:' + raw for raw in re.findall(r'\b(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*\d)[A-Z0-9]+(?:[-_][A-Z0-9]+)*\b', original) if not re.fullmatch(r'\d+(?:ML|L|KW|W|KG|G|HZ|MM|CM|V|S|MIN|H)',raw)]
    for unit, pattern in [('ml',r'ml\b'),('l',r'l\b'),('kw',r'kw\b'),('w',r'w\b'),('kg',r'kg\b'),('g',r'g\b'),('hz',r'hz\b'),('percent',r'%'),('months',r'(?:months?|monate?n?|mes(?:es)?|mois|mes[ei]|maand(?:en)?)\b'),('years',r'(?:years?|jahre?n?|a[nñ]os?|ans?|anni|jaren)\b')]:
        result += ['u:' + number(raw) + ':' + unit for raw in re.findall(r'([+-]?\d+(?:[.,]\d+)*)\s*' + pattern, value, re.I)]
    if re.search(r'°\s*c\b', value, re.I): result.append('u:c')
    for unit, pattern in [('s',r'(?:s|secs?|sek|seconds?|sekunden?|segundos?|secondes?|secondi|seconden)\b'),('min',r'(?:min|minutes?|minuten?|minutos?|minuti|minuut)\b'),('h',r'(?:h|hours?|stunden?|heures?|horas?|ore|uur)\b'),('um',r'[μµ]m\b'),('mm',r'mm\b'),('cm',r'cm\b'),('v',r'v\b')]:
        result += ['u:' + number(raw) + ':' + unit for raw in re.findall(r'([+-]?\d+(?:[.,]\d+)*)\s*' + pattern, value, re.I)]
    if re.search(r'°\s*f\b', value, re.I): result.append('u:f')
    return sorted(result)


def validate_semantic(binding, row, source_language, actual, language):
    if binding.get('version') != 1 or binding.get('rowKey') != row['key']:
        raise ValueError('AI 来源行已变化。')
    def extract(cell, ref):
        if not isinstance(ref, dict) or type(ref.get('start')) is not int or type(ref.get('end')) is not int or ref['start'] < 0 or ref['end'] <= ref['start']:
            raise ValueError('AI 文案来源范围无效。')
        try: value = cell.encode('utf-16-le')[ref['start']*2:ref['end']*2].decode('utf-16-le')
        except UnicodeError: raise ValueError('AI 文案范围截断字符。')
        if not value.strip() or value != ref.get('text') or ref['end']*2 > len(cell.encode('utf-16-le')):
            raise ValueError('AI 文案不来自指定原表单元格。')
        return value
    source = extract(row['texts'].get(source_language,''), binding.get('source'))
    target = extract(row['texts'].get(language,''), binding.get('targets',{}).get(language))
    if invariants(source) != invariants(actual) or invariants(source) != invariants(target):
        raise ValueError('AI 文案的数字、单位或型号不一致。')
    return target


def validate_region(region):
    if not isinstance(region, dict):
        raise ValueError('请先确认文字区域。')
    for key in ('x', 'y', 'width', 'height'):
        if not isinstance(region.get(key), (int, float)) or not math.isfinite(region[key]):
            raise ValueError('文字区域需要有效的像素数值。')
    if region['width'] < 1 or region['height'] < 1:
        raise ValueError('文字区域宽高必须大于零。')


def prepare(params, run_script):
    workbook = read_workbook(params['workbook'])
    if workbook['fingerprint'] != params['workbook'].get('fingerprint'):
        raise ValueError('表格已变化，请重新读取并确认对应。')
    snapshot = scan({'languages': list(workbook['columns']), 'groupIds': [c['groupId'] for c in params.get('choices',[]) if c.get('selected')]}, run_script)
    if snapshot['documentId'] != params.get('documentId') or snapshot.get('path') != params.get('documentPath'):
        raise ValueError('当前 Photoshop 文档已切换，请重新扫描。')
    sources = {str(group['id']): group for board in snapshot['boards'] for group in board['groups']}
    rows = {row['key']: row for row in workbook['rows']}
    tasks, issues, seen = [], [], set()
    for choice in params.get('choices', []):
        if not choice.get('selected'):
            continue
        source = sources.get(str(choice['groupId']))
        row = rows.get(choice.get('rowKey'))
        if not source or not row or not choice.get('confirmed'):
            issues.append({'groupId': choice['groupId'], 'message': '未找到可安全使用的母版文案对应；已跳过，不会猜测翻译。'})
            continue
        if source['issues']:
            issues.append({'groupId': source['id'], 'message': '母版包含待处理项：' + '；'.join(source['issues'])})
            continue
        if choice.get('signature') != source['signature']:
            raise ValueError('母版图层或排版已变化，请重新扫描。')
        unmatched = [text['text'].replace('\r', ' ') for text in source['texts']
                     if int(choice.get('bindings', {}).get(str(text['id']), {}).get('start', -1)) < 0]
        if unmatched:
            issues.append({'groupId': source['id'], 'message': '表格中未找到可靠对应的文案：' + ' ／ '.join(unmatched[:4]) + (f' 等 {len(unmatched)} 条' if len(unmatched) > 4 else '')})
            continue
        board = next(board for board in snapshot['boards'] if board['id'] == source['boardId'])
        for language in choice.get('targets', []):
            if language == source['language']:
                continue
            task_key = (source['parentId'], language)
            if task_key in seen:
                issues.append({'groupId': source['id'], 'message': f'{language} 被多个母版重复指定，请只保留一个。'})
                continue
            seen.add(task_key)
            try:
                value = row['texts'].get(language, '')
                if not value.strip():
                    raise ValueError(f'{language} 缺少文案。')
                existing = [g for g in board['groups'] if g['parentId'] == source['parentId'] and g['language'] == language]
                if len(existing) > 1:
                    raise ValueError(f'{language} 存在多个同名目标组。')
                target = existing[0] if existing else None
                if target and target['issues']:
                    raise ValueError('目标组包含待处理项：' + '；'.join(target['issues']))
                explicit = choice.get('bindings', {})
                bindings, used_fragments, semantic_ranges = [], set(), {}
                def reserve(code, row_key, start, end):
                    ranges = semantic_ranges.setdefault((row_key,code),[])
                    if any(start < b and end > a for a,b in ranges):
                        raise ValueError('文案片段重复占用。')
                    ranges.append((start,end))
                for text in source['texts']:
                    binding = explicit.get(str(text['id']))
                    if not binding:
                        raise ValueError('存在未对应的母版文字。')
                    text_row = rows.get(binding.get('rowKey')) if binding.get('rowKey') else row
                    if not text_row:
                        raise ValueError('文字绑定的文案来源行已不存在。')
                    src_parts = fragments(text_row['texts'].get(source['language'], ''))
                    start, end = int(binding['start']), int(binding['end'])
                    semantic = binding.get('semantic')
                    if not semantic and (start < 0 or end <= start or end > len(src_parts)):
                        raise ValueError('文案片段对应无效。')
                    slots = set() if semantic else {(text_row['key'], index) for index in range(start, end)}
                    if used_fragments.intersection(slots):
                        raise ValueError('母版文案片段被重复绑定。')
                    used_fragments.update(slots)
                    if not semantic and normalized(' '.join(src_parts[start:end])) != normalized(text['text']) and not binding.get('manual'):
                        raise ValueError('母版内容与片段不符，需要手动确认。')
                    override = binding.get('overrides', {}).get(language)
                    dst_parts = fragments(text_row['texts'].get(language, ''))
                    if semantic:
                        replacement = validate_semantic(semantic, text_row, source['language'], text['text'], language)
                        if override is not None and override != replacement:
                            raise ValueError('AI 译文与已验证原表片段不符。')
                        for code, ref in [('source',semantic['source']), (language,semantic['targets'][language])]:
                            reserve(code,text_row['key'],ref['start'],ref['end'])
                    elif override is not None:
                        replacement = override
                    elif start == 0 and end == len(src_parts):
                        replacement = ' '.join(dst_parts)
                    else:
                        # Equal line counts are not semantic evidence. Without
                        # a verified mapping only an unchanged literal is safe.
                        literal = normalized(' '.join(src_parts[start:end]))
                        same = [part for part in dst_parts if normalized(part) == literal]
                        if len(same) != 1:
                            raise ValueError(f'{language} 文案片段尚未可靠对齐，已跳过以避免按行号误填。')
                        replacement = same[0]
                    if not str(replacement).strip():
                        raise ValueError(f'{language} 目标文案为空。')
                    if not semantic:
                        # AI and local bindings share the same ownership space.
                        raw=text_row['texts'].get(source['language'],'')
                        lines=[match for match in re.finditer(r'[^\r\n]+',raw) if match.group().strip()]
                        first,last=lines[start],lines[end-1]
                        begin=first.start()+len(first.group())-len(first.group().lstrip())
                        finish=last.end()-len(last.group())+len(last.group().rstrip())
                        reserve('source',text_row['key'],len(raw[:begin].encode('utf-16-le'))//2,len(raw[:finish].encode('utf-16-le'))//2)
                        target_cell=text_row['texts'].get(language,'')
                        offset=target_cell.find(str(replacement))
                        if offset>=0 and target_cell.find(str(replacement),offset+1)<0:
                            reserve(language,text_row['key'],len(target_cell[:offset].encode('utf-16-le'))//2,len(target_cell[:offset+len(str(replacement))].encode('utf-16-le'))//2)
                    target_text = None
                    if target:
                        target_id = binding.get('targetIds', {}).get(language)
                        target_text = next((t for t in target['texts'] if str(t['id']) == str(target_id)), None)
                        if not target_text:
                            raise ValueError(f'请确认 {language} 的目标文字图层。')
                    region = binding.get('targetRegions', {}).get(language) if target else binding.get('region')
                    validate_region(region)
                    bindings.append({'sourceId': text['id'], 'indexPath': text['indexPath'],
                                     'targetId': target_text['id'] if target_text else None,
                                     'text': replacement, 'region': region})
                ids = [binding['targetId'] for binding in bindings if binding['targetId'] is not None]
                if len(ids) != len(set(ids)):
                    raise ValueError(f'{language} 的同一文字图层被重复绑定。')
                tasks.append({'id': str(uuid.uuid4()), 'documentId': snapshot['documentId'], 'source': source,
                              'target': target, 'language': language, 'board': board['name'], 'boardRect': board['rect'],
                              'bindings': bindings, 'mode': 'update' if target else 'create'})
            except (ValueError, KeyError, TypeError) as error:
                issues.append({'groupId': source['id'], 'language': language, 'message': str(error)})
    now = time.time()
    for key in list(PLANS):
        if PLANS[key]['expires'] < now:
            del PLANS[key]
    plan_id = str(uuid.uuid4())
    PLANS[plan_id] = {'tasks': {task['id']: task for task in tasks}, 'completed': set(), 'failed': set(),
                      'expires': now + 3600, 'workbook': {'path': workbook['path'], 'fingerprint': workbook['fingerprint']}}
    return {'id': plan_id, 'tasks': [{'id': t['id'], 'board': t['board'], 'language': t['language'], 'mode': t['mode'], 'count': len(t['bindings'])} for t in tasks], 'issues': issues}


def protected_term_count(value, term):
    """Keep names/case exact while allowing existing layout-only whitespace."""
    if not term:
        return 0
    before = r'(?<!\w)' if term[0].isalnum() or term[0] == '_' else ''
    after = r'(?!\w)' if term[-1].isalnum() or term[-1] == '_' else ''
    # Photoshop may wrap a multiword brand with CR while API input has spaces.
    # Only gaps are flexible; words, punctuation, case and counts stay exact.
    pattern = r'\s+'.join(re.escape(part) for part in re.split(r'\s+', term))
    return len(re.findall(before + pattern + after, value))


TRANSLATION_NUMERIC = r'[+-]?[0-9]+(?:(?:[.,][0-9]+)|(?:[ \u00a0\u202f][0-9]{3}(?![0-9])))*'
TRANSLATION_UNITS = [
    ('ml', r'ml\b'), ('l', r'l\b'), ('kw', r'kw\b'), ('w', r'w\b'), ('kg', r'kg\b'), ('g', r'g\b'),
    ('hz', r'hz\b'), ('percent', r'%'), ('c', r'°\s*c\b'), ('f', r'°\s*f\b'),
    ('s', r'(?:s|secs?|sek|seconds?|sekunden?|segundos?|secondes?|secondi|seconden)\b'),
    ('min', r'(?:min|minutes?|minuten?|minutos?|minuti|minuut)\b'),
    ('h', r'(?:h|hours?|stunden?|heures?|horas?|ore|uur)\b'),
    ('months', r'(?:months?|monate?n?|mes(?:es)?|mois|mes[ei]|maand(?:en)?)\b'),
    ('years', r'(?:years?|jahre?n?|a[nñ]os?|ans?|anni|jaren)\b'),
    ('um', r'[μµ]m\b'), ('mm', r'mm\b'), ('cm', r'cm\b'), ('m', r'm\b'), ('v', r'v\b'),
]


def translation_number_value(raw):
    """Mirror translationEvidence.ts; never interpret 0.001 as grouping to 1."""
    raw = re.sub(r'[ \u00a0\u202f]', '', raw)
    sign = '-' if raw.startswith('-') else ''
    raw = re.sub(r'^[+-]', '', raw)
    if ',' in raw and '.' in raw:
        at = max(raw.rfind(','), raw.rfind('.'))
        raw = re.sub(r'[.,]', '', raw[:at]) + '.' + raw[at + 1:]
    elif re.fullmatch(r'[1-9]\d{0,2}(?:[.,]\d{3})+', raw, flags=re.ASCII):
        raw = re.sub(r'[.,]', '', raw)
    else:
        raw = raw.replace(',', '.', 1)
    raw = re.sub(r'^0+(?=\d)', '', raw, flags=re.ASCII)
    raw = re.sub(r'(\.\d*?)0+$', r'\1', raw, flags=re.ASCII)
    raw = re.sub(r'\.$', '', raw)
    return ('' if raw == '0' else sign) + raw


def translation_invariants(text):
    """Direct-translation numeric and unit rules; workbook invariants stay fixed."""
    value = re.sub(r'(?<=[0-9])\s*[-–—−]\s*(?=[0-9])', ' ', text)
    result = ['n:' + translation_number_value(raw) for raw in re.findall(TRANSLATION_NUMERIC, value)]
    for unit, pattern in TRANSLATION_UNITS:
        # JavaScript's non-Unicode \b uses ASCII word boundaries, but \s
        # includes NBSP and narrow NBSP. Retain those separate semantics.
        pattern = pattern.replace(r'\b', r'(?![A-Za-z0-9_])')
        result += ['u:' + translation_number_value(raw) + ':' + unit for raw in re.findall(
            '(' + TRANSLATION_NUMERIC + r')\s*' + pattern, value, flags=re.I)]
    for model in re.findall(r'\b(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*\d)[A-Z0-9]+(?:[-_][A-Z0-9]+)*\b', text, flags=re.ASCII):
        if not re.fullmatch(r'\d+(?:ML|L|KW|W|KG|G|HZ|MM|CM|M|V|S|MIN|H)', model, flags=re.ASCII):
            result.append('m:' + model)
    return sorted(result)


def validate_translation(source, replacement, protected_terms):
    if not isinstance(replacement, str) or not replacement.strip():
        raise ValueError('缺少非空的目标译文。')
    if re.search(r'[\u0000-\u0008\u000b\u000c\u000e-\u001f]', replacement):
        raise ValueError('译文包含不支持的控制字符。')
    if len(replacement.encode('utf-16-le')) // 2 > max(2000, len(source.encode('utf-16-le')) // 2 * 8 + 300):
        raise ValueError('译文明显超出原文长度。')
    if translation_invariants(source) != translation_invariants(replacement):
        raise ValueError('译文的数字、单位或型号与 EN 母版不一致。')
    for term in dict.fromkeys(term.strip() for term in protected_terms if term.strip()):
        if protected_term_count(source, term) != protected_term_count(replacement, term):
            raise ValueError('译文未完整保留受保护词：' + term)
    return replacement


def translation_style_runs(text):
    if not text.get('mixed'):
        return []
    runs = text.get('styleRuns')
    if not isinstance(runs, list) or not runs or len(runs) > 256:
        return []
    raw = text['text'].encode('utf-16-le')
    cursor = 0
    for run in runs:
        if not isinstance(run, dict) or not re.fullmatch(r's\d+', str(run.get('id', ''))) or type(run.get('start')) is not int or type(run.get('end')) is not int or run['start'] != cursor or run['end'] <= cursor or run['end'] * 2 > len(raw):
            return []
        try:
            if raw[run['start']*2:run['end']*2].decode('utf-16-le') != run.get('text'):
                return []
        except UnicodeError:
            return []
        cursor = run['end']
    if cursor * 2 != len(raw):
        return []
    visible = {run['id'] for run in runs if run['text'].strip()}
    if not visible:
        return []
    previous = next(run['id'] for run in runs if run['id'] in visible)
    result = []
    for run in runs:
        if run['id'] in visible:
            previous = run['id']
        result.append({'id': previous, 'text': run['text']})
    return result


def translation_blocking_issues(group):
    supported = {text.get('name', '') + '：包含混合文字样式，需要手动处理' for text in group['texts'] if text.get('mixed') and translation_style_runs(text)}
    return [issue for issue in group.get('issues', []) if issue not in supported]


def validate_translation_style_segments(runs, target, value):
    if not isinstance(value, list) or not value or len(value) > 512:
        raise ValueError('缺少译文单词的样式对应，未猜测分配。')
    expected, actual, segments = {}, {}, []
    for run in runs:
        expected[run['id']] = expected.get(run['id'], '') + run['text']
    for segment in value:
        if not isinstance(segment, dict) or segment.get('styleId') not in expected or not isinstance(segment.get('text'), str) or not segment['text']:
            raise ValueError('译文样式编号无效。')
        segments.append({'styleId': segment['styleId'], 'text': segment['text']})
        actual[segment['styleId']] = actual.get(segment['styleId'], '') + segment['text']
    if ''.join(segment['text'] for segment in segments) != target:
        raise ValueError('译文与单词样式片段不一致。')
    for identity, source in expected.items():
        translated = actual.get(identity, '')
        if source.strip() and not translated.strip():
            raise ValueError('有母版样式未对应到译文单词。')
        if translation_invariants(source) != translation_invariants(translated):
            raise ValueError('数字、单位或型号没有沿用对应原词的样式。')
        for word in set(re.findall(r'[^\W\d_][\w-]+', source)):
            def count(value):
                return len(re.findall(r'(?<!\w)' + re.escape(word) + r'(?!\w)', value))
            if sum(count(value) > 0 for value in expected.values()) == 1 and count(target) and count(translated) != count(target):
                raise ValueError('不变的词语或认证代码没有沿用对应原词的样式。')
    return segments


def prepare_translation(params, run_script):
    """Preflight supplied EN translations without consulting a workbook.

    The live directed scan supplies the entire source group and native layout.
    Callers may provide only literal replacements, never layer paths or geometry.
    Existing language siblings are create-only exclusions, not update targets.
    """
    app = params.get('app', 'PS')
    if app not in ('PS', 'AI'):
        raise ValueError('请选择 Photoshop 或 Illustrator。')
    groups = params.get('groups')
    if not isinstance(groups, list) or not groups:
        raise ValueError('请先选择至少一个 EN 母版组。')
    group_ids = []
    for group in groups:
        if not isinstance(group, dict) or type(group.get('groupId')) is not int or group['groupId'] <= 0:
            raise ValueError('母版组 ID 无效，请重新扫描。')
        if group['groupId'] in group_ids:
            raise ValueError('同一母版组被重复提交。')
        if group.get('sourceLanguage') != 'EN':
            raise ValueError('直接翻译仅支持 EN 母版。')
        if not isinstance(group.get('signature'), str) or not group['signature']:
            raise ValueError('缺少母版校验签名，请重新扫描。')
        group_ids.append(group['groupId'])
    languages = params.get('targetLanguages')
    if not isinstance(languages, list) or not languages:
        raise ValueError('请选择至少一个非 EN 的目标语种。')
    if any(not isinstance(code, str) or code not in LANGUAGES or code == 'EN' for code in languages):
        raise ValueError('目标语种无效；请选择受支持的非 EN 语种。')
    if len(languages) != len(set(languages)):
        raise ValueError('目标语种不可重复。')
    protected_terms = params.get('protectedTerms', [])
    if not isinstance(protected_terms, list) or any(not isinstance(term, str) for term in protected_terms):
        raise ValueError('受保护词必须是文字列表。')
    if type(params.get('documentId')) is not int or not isinstance(params.get('documentPath'), str):
        raise ValueError('缺少当前 Adobe 文档身份，请重新扫描。')

    snapshot = scan({'languages': ['EN'] + languages, 'groupIds': group_ids}, run_script)
    if snapshot['documentId'] != params['documentId'] or snapshot.get('path') != params['documentPath']:
        raise ValueError('当前 Adobe 文档已切换，请重新扫描。')
    live_groups = {group['id']: (board, group) for board in snapshot['boards'] for group in board['groups']}
    checked, parent_ids = [], set()
    for supplied in groups:
        if supplied['groupId'] not in live_groups:
            raise ValueError('EN 母版组已不存在，请重新扫描。')
        board, source = live_groups[supplied['groupId']]
        if source['language'] != 'EN' or supplied['signature'] != source.get('signature'):
            raise ValueError('EN 母版图层或排版已变化，请重新扫描。')
        if source['parentId'] in parent_ids:
            raise ValueError('同一父级包含多个选中的 EN 母版，请只保留一个。')
        parent_ids.add(source['parentId'])
        texts = supplied.get('texts')
        if not isinstance(texts, list) or any(not isinstance(text, dict) or type(text.get('layerId')) is not int for text in texts):
            raise ValueError('母版文字图层 ID 无效，请重新扫描。')
        ids = [text['layerId'] for text in texts]
        if len(ids) != len(set(ids)):
            raise ValueError('母版文字图层被重复提交。')
        live_ids = [text['id'] for text in source['texts']]
        if len(live_ids) != len(set(live_ids)) or set(ids) != set(live_ids):
            raise ValueError('母版文字图层不完整或包含不存在的图层，请重新扫描。')
        replacements = {text['layerId']: text for text in texts}
        for text in source['texts']:
            entry = replacements[text['id']]
            if not isinstance(entry.get('source'), str) or entry['source'] != text['text']:
                raise ValueError('EN 母版文案已变化，请重新扫描后翻译。')
            if not isinstance(entry.get('translations', {}), dict):
                raise ValueError('目标译文需要按语种提供。')
            if not isinstance(entry.get('styleSegments', {}), dict):
                raise ValueError('单词样式对应需要按语种提供。')
        checked.append((board, source, replacements))

    tasks, issues, preserved = [], [], []
    for board, source, replacements in checked:
        rect = board['rect']
        if not isinstance(rect, list) or len(rect) != 4 or any(type(value) not in (int, float) or not math.isfinite(value) for value in rect):
            raise ValueError('画板边界无效，请重新扫描。')
        region = {'x': rect[0], 'y': rect[1], 'width': rect[2] - rect[0], 'height': rect[3] - rect[1]}
        if region['width'] < 1 or region['height'] < 1:
            raise ValueError('画板边界读取异常，尚未生成任何语种组；不是译文或文字框尺寸问题。'
                             f' [NIVO_BOARD app={app} version={snapshot.get("adobeVersion", "unknown")} '
                             f'boardId={board.get("id", 0)} rect={json.dumps(rect, separators=(",", ":"))}] '
                             '请切回 Adobe 确认画板可正常选中，重新扫描；若仍失败，请复制诊断信息反馈。')
        validate_region(region)
        for language in languages:
            existing = [group for group in board['groups'] if group['parentId'] == source['parentId'] and group['language'] == language]
            if len(existing) > 1:
                issues.append({'groupId': source['id'], 'language': language, 'message': f'{language} 存在多个同名目标组，已全部保留；请整理后重新扫描。'})
                continue
            if existing:
                preserved.append({'groupId': source['id'], 'targetId': existing[0]['id'], 'language': language,
                                  'board': board['name'], 'message': f'{language} 已存在，已保留，不覆盖或更新。'})
                continue
            try:
                blocking = translation_blocking_issues(source)
                if blocking:
                    raise ValueError('母版包含待处理项：' + '；'.join(blocking))
                if not source['texts']:
                    raise ValueError('母版没有可编辑文字。')
                bindings = []
                for text in source['texts']:
                    if text.get('missingFont') or text.get('locked'):
                        raise ValueError('母版文字缺失字体或图层已锁定，需要先处理。')
                    path = text.get('indexPath')
                    if not isinstance(path, list) or not path or any(type(index) is not int or index < 0 for index in path):
                        raise ValueError('母版文字图层位置无效，请重新扫描。')
                    entry = replacements[text['id']]
                    replacement = entry.get('translations', {}).get(language)
                    try:
                        validate_translation(text['text'], replacement, protected_terms)
                    except ValueError as error:
                        raise ValueError(f'{language} 图层 {text["id"]}：{error}') from error
                    staged = {'sourceId': text['id'], 'indexPath': list(path), 'targetId': None,
                              'text': replacement, 'region': dict(region)}
                    if text.get('mixed'):
                        runs = translation_style_runs(text)
                        if not runs:
                            raise ValueError('母版样式片段未完整读取，请重新扫描。')
                        supplied_segments = entry.get('styleSegments', {}).get(language)
                        if not supplied_segments and len({run['id'] for run in runs}) == 1:
                            supplied_segments = [{'styleId': runs[0]['id'], 'text': replacement}]
                        staged['styleSegments'] = validate_translation_style_segments(runs, replacement, supplied_segments)
                    bindings.append(staged)
                tasks.append({'id': str(uuid.uuid4()), 'documentId': snapshot['documentId'], 'documentPath': snapshot['path'],
                              'source': copy.deepcopy(source), 'target': None, 'language': language,
                              'board': board['name'], 'boardRect': list(rect), 'bindings': bindings,
                              'mode': 'create', 'preserveExisting': True, 'layoutPolicy': 'frame-fit-v1'})
            except (ValueError, KeyError, TypeError) as error:
                issues.append({'groupId': source['id'], 'language': language, 'message': str(error)})
    now = time.time()
    for key in list(PLANS):
        if PLANS[key]['expires'] < now:
            del PLANS[key]
    plan_id = str(uuid.uuid4())
    PLANS[plan_id] = {'tasks': {task['id']: task for task in tasks}, 'completed': set(), 'failed': set(),
                      'expires': now + 3600, 'kind': 'translation', 'workbook': None, 'app': app}
    return {'id': plan_id, 'tasks': [{'id': task['id'], 'board': task['board'], 'language': task['language'],
                                     'mode': task['mode'], 'count': len(task['bindings'])} for task in tasks],
            'issues': issues, 'preserved': preserved}


def execute(params, run_script):
    plan = PLANS.get(params.get('planId'))
    if not plan or plan['expires'] < time.time():
        raise ValueError('执行预检已过期，请重新预检。')
    task_id = params['taskId']
    if task_id in plan['completed'] or task_id in plan['failed']:
        raise ValueError('该任务已执行，请重新扫描后再执行。')
    if plan.get('workbook') and fingerprint(plan['workbook']['path']) != plan['workbook']['fingerprint']:
        raise ValueError('表格已变化，已停止执行。')
    task = plan['tasks'][task_id]
    try:
        result = run_script('execute', task)
        plan['completed'].add(task_id)
        return result
    except Exception:
        plan['failed'].add(task_id)
        raise


def match(params):
    return {str(group['id']): match_rows(group, params['rows']) for board in params['scan']['boards'] for group in board['groups']}


def script_runner(run_adobe_script, helpers, decode):
    validation_cache = None
    def run(operation, payload):
        nonlocal validation_cache
        if operation == 'execute' and validation_cache:
            payload = {**payload, 'validationCache': validation_cache}
        body = Path(__file__).with_name('multilingual_ps.jsx').read_text(encoding='utf-8')
        script = '(function(){' + helpers() + '\nvar operation=' + json.dumps(operation) + ';var payload=' + json.dumps(payload, ensure_ascii=True) + ';\n' + body + '\n})();'
        data = decode(run_adobe_script('PS', script))
        if '_validation' in data:
            validation_cache = data.pop('_validation')
        if operation == 'scan':
            for board in data['boards']:
                for group in board['groups']:
                    group['signature'] = group_signature(group)
                    if validation_cache is not None:
                        validation_cache.setdefault('signatures',{})[str(group['id'])]=group['signature']
        return data
    return run
