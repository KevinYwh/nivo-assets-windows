"""Local-only, one-image-per-request Adobe export with guarded atomic promotion."""
import hashlib
import io
import json
import os
import re
import tempfile
import time
import uuid
from pathlib import Path

from PIL import Image, ImageCms
from image_tags import validate_keywords, with_tags, read_keywords

SCANS = {}
PLANS = {}
DEFAULT_LANGUAGES = 'EN DE ES FR IT NL PT PL JA KO ZH AR TR SV DA FI NO CS RO HU EL UK RU'.split()


def runner(run_adobe_script, helpers, decode):
    def run(app, operation, payload):
        body = Path(__file__).with_name('batch_export.jsx').read_text(encoding='utf-8')
        script = '(function(){' + helpers() + '\nvar operation=' + json.dumps(operation) + ';var payload=' + json.dumps(payload, ensure_ascii=True) + ';\n' + body + '\n})();'
        return decode(run_adobe_script(app, script))
    return run


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode()).hexdigest()


def fresh(store, key):
    value = store.get(key)
    if not value or time.monotonic() - value['created'] > 7200:
        raise ValueError('导出扫描或预检已过期，请重新扫描。')
    return value


def scan(params, run):
    app = params.get('app')
    if app not in ('PS', 'AI'):
        raise ValueError('Adobe 应用无效。')
    tokens = list(dict.fromkeys(DEFAULT_LANGUAGES + params.get('tokens', [])))
    if len(tokens) > 100 or any(not isinstance(t, str) or not re.fullmatch(r'[A-Z]{2}(?:-[A-Z]{2})?', t) for t in tokens):
        raise ValueError('语种代码无效。')
    data = run(app, 'scan', {'app': app, 'tokens': tokens})
    if not data.get('boards'):
        raise ValueError('当前文档没有原生画板。')
    key = uuid.uuid4().hex
    # Keep bounded, expiring process-local state, never persist live Adobe objects.
    for old in list(SCANS):
        if time.monotonic() - SCANS[old]['created'] > 7200:
            del SCANS[old]
    while len(SCANS) >= 10:
        del SCANS[next(iter(SCANS))]
    SCANS[key] = {'created': time.monotonic(), 'app': app, 'tokens': tokens, 'data': data, 'fingerprint': fingerprint(data)}
    return {'scanId': key, 'app': app, 'document': data['document'], 'boards': [
        {k: board[k] for k in ('id', 'name', 'width', 'height', 'languages', 'issues')} for board in data['boards']]}


def safe_name(value):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', str(value)).strip().rstrip('. ')[:100] or '未命名画板'
    if re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', name, re.I):
        name = '_' + name
    return name


def prepare(params, run):
    source = fresh(SCANS, params.get('scanId'))
    options = params.get('options') or {}
    if options.get('scope') not in ('languages', 'all', 'selected') or options.get('format') not in ('jpg', 'png'):
        raise ValueError('导出范围或格式无效。')
    for field in ('appendLanguage', 'languageFolders'):
        if field in options and type(options[field]) is not bool:
            raise ValueError('文件命名或语种文件夹选项无效。')
    append_language = options.get('appendLanguage', False)
    language_folders = options.get('languageFolders', True)
    directory = Path(options.get('directory', ''))
    if not directory.is_absolute() or not directory.is_dir():
        raise ValueError('请先选择存在的输出文件夹。')
    directory = directory.resolve()
    languages = options.get('languages', [])
    tagging = options.get('tagging') or {}
    tag_boards = tagging.get('boardIds', [])
    if not isinstance(tag_boards, list) or any(type(board_id) is not int for board_id in tag_boards):
        raise ValueError('标签画板选择无效。')
    known_boards = {board['id'] for board in source['data']['boards']}
    if any(board_id not in known_boards for board_id in tag_boards):
        raise ValueError('标签画板已变化，请重新选择。')
    tag_keywords = validate_keywords(tagging.get('keywords')) if tag_boards else []
    if not isinstance(languages, list) or any(code not in source['tokens'] for code in languages):
        raise ValueError('导出语种无效。')
    # Fail before touching an old image if the output directory is not writable.
    with tempfile.TemporaryFile(dir=directory):
        pass
    live = run(source['app'], 'scan', {'app': source['app'], 'tokens': source['tokens']})
    if fingerprint(live) != source['fingerprint']:
        raise ValueError('文档、画板、显示状态或语种结构已变化，请重新扫描。')
    items, skipped, names, destinations = [], [], set(), set()
    for board in source['data']['boards']:
        base, number = safe_name(board['name']), 1
        name = base
        while name.casefold() in names:
            number += 1
            name = f'{base} ({number})'
        names.add(name.casefold())
        # Allocate across the complete scan before filtering, so names stay stable
        # when only a subset of boards/languages is exported. Never overwrite a
        # different language when folders and suffixes are both disabled.
        paths = {}
        for code in board['languages'] or ['']:
            folder = directory / code if code and language_folders else directory
            stem = name + ('-' + code if code and append_language else '')
            target, number = folder / (stem + '.' + options['format']), 1
            while str(target).casefold() in destinations:
                number += 1
                target = folder / (f'{stem} ({number}).' + options['format'])
            destinations.add(str(target).casefold())
            paths[code] = target
        if options['scope'] == 'selected' and board['id'] not in options.get('boardIds', []):
            continue
        if options['scope'] == 'languages' and not board['languages']:
            continue
        if board['issues']:
            skipped.append({'board': board['name'], 'reason': '；'.join(board['issues'])})
            continue
        codes = [code for code in board['languages'] if code in languages] if board['languages'] else ['']
        for code in codes:
            target = paths[code]
            if not target.resolve().is_relative_to(directory):
                raise ValueError('输出路径不安全。')
            items.append({'index': len(items), 'board': board['name'], 'boardId': board['id'], 'language': code, 'path': str(target), 'width': board['width'], 'height': board['height'], 'tagKeywords': tag_keywords if board['id'] in tag_boards else []})
    items.sort(key=lambda row: (row['language'], row['index']))
    for index, item in enumerate(items):
        item['index'] = index
    if not items:
        raise ValueError('没有可导出的图片；请检查语种、画板选择和识别问题。' + (' ' + '；'.join(s['reason'] for s in skipped[:3]) if skipped else ''))
    conflicts = [item['path'] for item in items if Path(item['path']).exists()]
    if any(Path(path).is_dir() for path in conflicts):
        raise ValueError('图片输出路径被同名文件夹占用，请更换输出目录。')
    while len(PLANS) >= 10:
        del PLANS[next(iter(PLANS))]
    key = uuid.uuid4().hex
    PLANS[key] = {'created': time.monotonic(), 'source': source, 'items': items, 'format': options['format'], 'approved': {p: file_stamp(Path(p)) for p in conflicts}, 'done': set()}
    return {'planId': key, 'items': [{k: row[k] for k in ('index', 'board', 'language', 'path', 'tagKeywords')} for row in items], 'conflicts': conflicts, 'skipped': skipped, 'taggedCount': sum(bool(row['tagKeywords']) for row in items)}


def file_stamp(path):
    stat = path.stat()
    return (stat.st_size, stat.st_mtime_ns)


def export_item(params, run):
    plan = fresh(PLANS, params.get('planId'))
    index = params.get('index')
    if not isinstance(index, int) or index < 0 or index >= len(plan['items']) or index in plan['done']:
        raise ValueError('导出项无效或已执行。')
    source, item = plan['source'], plan['items'][index]
    target = Path(item['path'])
    # Approval is tied to the exact preflight file, not permission to overwrite a later file.
    if target.exists():
        if params.get('overwrite') is not True or plan['approved'].get(str(target)) != file_stamp(target):
            raise ValueError('目标图片已存在或预检后被修改，请重新确认覆盖。')
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.nivo-export-', dir=target.parent) as temp:
        native_format = plan['format']
        raw = Path(temp) / ('image.' + native_format)
        payload = {'app': source['app'], 'tokens': source['tokens'], 'expected': source['data'], 'boardId': item['boardId'], 'language': item['language'], 'format': native_format, 'path': str(raw)}
        try:
            run(source['app'], 'export', payload)
        except RuntimeError as error:
            if source['app'] != 'PS' or native_format != 'jpg' or 'PS_JPEG_FAILED:' not in str(error) or 'RESTORE_FAILED' in str(error):
                raise
            raw = Path(temp) / 'image.png'
            run('PS', 'export', dict(payload, format='png', path=str(raw)))
        with Image.open(raw) as image:
            expected = (item['width'], item['height'])
            if image.size != expected:
                raise ValueError(f'原生导出尺寸异常：{image.size}，预期 {expected}；旧图片未覆盖。')
            image.load()
            profile = image.info.get('icc_profile')
            # Illustrator embeds its actual document profile; convert locally, not by changing the AI document.
            srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB'))
            # Preserve Photoshop's encoded sRGB JPEG without a second lossy pass.
            native_jpeg = source['app'] == 'PS' and plan['format'] == 'jpg' and raw.suffix == '.jpg'
            if native_jpeg and (image.format != 'JPEG' or image.mode != 'RGB'):
                raise ValueError('Photoshop 未返回 RGB JPEG，旧图片未覆盖。')
            if profile and not native_jpeg:
                alpha = image.getchannel('A') if 'A' in image.getbands() else None
                color_image = image if image.mode in ('RGB', 'CMYK', 'LAB', 'L') else image.convert('RGB')
                image = ImageCms.profileToProfile(color_image, ImageCms.ImageCmsProfile(io.BytesIO(profile)), srgb, outputMode='RGB')
                if alpha is not None:
                    image.putalpha(alpha)
            if plan['format'] == 'jpg' and not native_jpeg:
                if 'A' in image.getbands():
                    matte = Image.new('RGB', image.size, 'white')
                    matte.paste(image, mask=image.getchannel('A'))
                    image = matte
                else:
                    image = image.convert('RGB')
                image.save(raw, format='JPEG', quality=95, subsampling=0, icc_profile=srgb.tobytes())
            elif not native_jpeg:
                image.save(raw, icc_profile=srgb.tobytes())
        if item['tagKeywords']:
            try:
                raw.write_bytes(with_tags(raw.read_bytes(), item['tagKeywords']))
                if not set(item['tagKeywords']).issubset(set(read_keywords(raw.read_bytes()))):
                    raise ValueError('写入校验不一致')
                with Image.open(raw) as tagged_image:
                    tagged_image.verify()
            except Exception as error:
                raise ValueError(f'AI 标签写入或校验失败，旧图片未覆盖：{error}') from error
        # Check again after rendering; no accidental replacement of externally edited files.
        if target.exists():
            if params.get('overwrite') is not True or plan['approved'].get(str(target)) != file_stamp(target):
                raise ValueError('导出期间目标图片发生变化，未覆盖。')
            os.replace(raw, target)
        else:
            # Windows rename refuses an unexpectedly created destination.
            os.rename(raw, target)
    plan['done'].add(index)
    return {'path': str(target)}
