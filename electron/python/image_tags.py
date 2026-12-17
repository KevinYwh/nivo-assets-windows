"""Shared local XMP writer. JPEG scan data and PNG IDAT chunks are never re-encoded."""
import struct
import zlib
from xml.etree import ElementTree

JPEG_XMP_HEADER = b"http://ns.adobe.com/xap/1.0/\x00"
XMP_NS = "adobe:ns:meta/"
RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
DC_NS = "http://purl.org/dc/elements/1.1/"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
PNG_XMP_KEY = b"XML:com.adobe.xmp"

def _xmp_packet_with_subject(existing_packet, keyword, clear_existing=False):
    ElementTree.register_namespace("x", XMP_NS)
    ElementTree.register_namespace("rdf", RDF_NS)
    ElementTree.register_namespace("dc", DC_NS)
    root = None
    if existing_packet:
        try:
            root = ElementTree.fromstring(existing_packet.decode("utf-8", errors="replace"))
        except ElementTree.ParseError:
            root = None
    if root is None:
        root = ElementTree.Element(f"{{{XMP_NS}}}xmpmeta")
        rdf = ElementTree.SubElement(root, f"{{{RDF_NS}}}RDF")
        description = ElementTree.SubElement(rdf, f"{{{RDF_NS}}}Description")
    else:
        rdf = root.find(f".//{{{RDF_NS}}}RDF")
        if rdf is None:
            rdf = ElementTree.SubElement(root, f"{{{RDF_NS}}}RDF")
        description = rdf.find(f"{{{RDF_NS}}}Description")
        if description is None:
            description = ElementTree.SubElement(rdf, f"{{{RDF_NS}}}Description")
    subject_tag = f"{{{DC_NS}}}subject"
    item_tag = f"{{{RDF_NS}}}li"
    values = []
    seen = set()
    if not clear_existing:
        for existing_subject in root.findall(f".//{subject_tag}"):
            for item in existing_subject.findall(f".//{item_tag}"):
                value = (item.text or "").strip()
                if value and value not in seen:
                    seen.add(value)
                    values.append(value)
    if keyword not in seen:
        values.append(keyword)
    for parent in root.iter():
        for child in list(parent):
            if child.tag == subject_tag:
                parent.remove(child)
    subject = ElementTree.SubElement(description, subject_tag)
    bag = ElementTree.SubElement(subject, f"{{{RDF_NS}}}Bag")
    for value in values:
        ElementTree.SubElement(bag, item_tag).text = value
    xml = ElementTree.tostring(root, encoding="utf-8", xml_declaration=False)
    return b'<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' + xml + b'\n<?xpacket end="w"?>'


def _jpeg_xmp_packet(data):
    if not data.startswith(b"\xff\xd8"):
        raise RuntimeError("文件不是有效的 JPEG 图像。")
    position = 2
    while position + 4 <= len(data):
        if data[position] != 0xFF:
            break
        marker = data[position + 1]
        if marker in {0xD9, 0xDA}:
            break
        if marker in {0x00, 0x01} or 0xD0 <= marker <= 0xD7:
            position += 2
            continue
        length = int.from_bytes(data[position + 2:position + 4], "big")
        if length < 2 or position + 2 + length > len(data):
            raise RuntimeError("JPEG 文件段结构损坏。")
        payload = data[position + 4:position + 2 + length]
        if marker == 0xE1 and payload.startswith(JPEG_XMP_HEADER):
            return payload[len(JPEG_XMP_HEADER):]
        position += 2 + length
    return b""


def _jpeg_with_xmp(data, packet):
    payload = JPEG_XMP_HEADER + packet
    if len(payload) > 65533:
        raise RuntimeError("XMP 元数据超过 JPEG APP1 字段容量。")
    segment = b"\xff\xe1" + (len(payload) + 2).to_bytes(2, "big") + payload
    position = 2
    parts = [data[:2], segment]
    while position < len(data):
        if position + 4 > len(data) or data[position] != 0xFF:
            parts.append(data[position:])
            break
        marker = data[position + 1]
        if marker in {0xD9, 0xDA}:
            parts.append(data[position:])
            break
        if marker in {0x00, 0x01} or 0xD0 <= marker <= 0xD7:
            parts.append(data[position:position + 2])
            position += 2
            continue
        length = int.from_bytes(data[position + 2:position + 4], "big")
        end = position + 2 + length
        if length < 2 or end > len(data):
            raise RuntimeError("JPEG 文件段结构损坏。")
        marker_payload = data[position + 4:end]
        if not (marker == 0xE1 and marker_payload.startswith(JPEG_XMP_HEADER)):
            parts.append(data[position:end])
        position = end
    return b"".join(parts)


def validate_keywords(keywords):
    if not isinstance(keywords, list) or not keywords or len(keywords) > 20:
        raise ValueError('标签预设需包含 1—20 个关键词。')
    if any(not isinstance(word, str) or not word.strip() or len(word) > 200 or any(ord(c) < 32 for c in word) for word in keywords):
        raise ValueError('标签关键词无效。')
    return list(dict.fromkeys(word.strip() for word in keywords))


def png_chunks(data):
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError('不是有效的 PNG 图片。')
    pos = 8
    result = []
    while pos + 12 <= len(data):
        size = int.from_bytes(data[pos:pos+4], 'big')
        end = pos + size + 12
        if end > len(data):
            raise ValueError('PNG 数据块不完整。')
        kind, payload = data[pos+4:pos+8], data[pos+8:pos+8+size]
        if zlib.crc32(kind + payload) & 0xffffffff != int.from_bytes(data[end-4:end], 'big'):
            raise ValueError('PNG 校验失败。')
        result.append((kind, payload, data[pos:end]))
        pos = end
        if kind == b'IEND':
            if pos != len(data):
                raise ValueError('PNG 结束标记后存在未知数据，未修改。')
            return result
    raise ValueError('PNG 缺少结束标记。')


def png_xmp(payload):
    if not payload.startswith(PNG_XMP_KEY + b'\x00'):
        return None
    rest = payload[len(PNG_XMP_KEY)+1:]
    if len(rest) < 2 or rest[0] not in (0, 1) or rest[1] != 0:
        raise ValueError('PNG XMP 压缩字段无效。')
    compressed, rest = rest[0], rest[2:]
    for _ in range(2):
        boundary = rest.find(b'\x00')
        if boundary < 0:
            raise ValueError('PNG XMP 文本字段不完整。')
        rest = rest[boundary+1:]
    if compressed:
        decoder = zlib.decompressobj()
        rest = decoder.decompress(rest, 1024 * 1024 + 1)
        if not decoder.eof:
            raise ValueError('PNG XMP 过大或压缩数据不完整。')
    if len(rest) > 1024 * 1024:
        raise ValueError('PNG XMP 超过安全上限。')
    return rest


def read_packet(data):
    if data.startswith(b'\xff\xd8'):
        return _jpeg_xmp_packet(data)
    for kind, payload, _raw in png_chunks(data):
        if kind == b'iTXt':
            packet = png_xmp(payload)
            if packet is not None:
                return packet
    return b''


def read_keywords(data):
    packet = read_packet(data)
    if not packet:
        return []
    root = ElementTree.fromstring(packet)
    return [(entry.text or '').strip() for subject in root.findall('.//{' + DC_NS + '}subject') for entry in subject.findall('.//{' + RDF_NS + '}li')]


def with_tags(data, keywords, clear_existing=False):
    keywords = validate_keywords(keywords)
    packet = read_packet(data)
    if packet:
        ElementTree.fromstring(packet)  # Never silently discard malformed metadata.
    for index, keyword in enumerate(keywords):
        packet = _xmp_packet_with_subject(packet, keyword, clear_existing and index == 0)
    if data.startswith(b'\xff\xd8'):
        updated = _jpeg_with_xmp(data, packet)
    else:
        payload = PNG_XMP_KEY + b'\x00\x00\x00\x00\x00' + packet
        chunk = struct.pack('>I', len(payload)) + b'iTXt' + payload + struct.pack('>I', zlib.crc32(b'iTXt' + payload) & 0xffffffff)
        parts = [PNG_SIGNATURE]
        for kind, value, raw in png_chunks(data):
            if kind == b'iTXt' and png_xmp(value) is not None:
                continue
            parts.append(raw)
            if kind == b'IHDR':
                parts.append(chunk)
        updated = b''.join(parts)
    if not set(keywords).issubset(set(read_keywords(updated))):
        raise ValueError('标签写入后校验失败。')
    return updated
