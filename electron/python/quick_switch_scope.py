"""Filter a prepared quick-switch inventory by stable scope keys, never by labels."""
def scoped_targets(targets, target, keys):
    if keys is None:
        return targets
    if not isinstance(keys, list) or not keys or any(not isinstance(key, str) for key in keys):
        raise ValueError('请至少勾选一个切换范围。')
    known = {entry.get('scopeKey') for entries in targets.values() for entry in entries}
    if None in known or any(key not in known for key in keys):
        raise ValueError('范围信息已变化，请重新扫描。')
    available = {entry['scopeKey'] for entry in targets.get(target, [])} & set(keys)
    if not available:
        raise ValueError('所选范围没有该词条，不会隐藏其他已有版本。')
    return {token: [entry for entry in entries if entry['scopeKey'] in available] for token, entries in targets.items()}
