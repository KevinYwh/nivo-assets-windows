import json
import math
import os
import re
import sys
import traceback
import urllib.parse
import hashlib
import time
import shutil
import subprocess
import tempfile
import uuid
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree


if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def failure(request_id, code, message, details=None, recoverable=True):
    return {
        "id": request_id,
        "ok": False,
        "error": {
            "code": code,
            "message": message,
            "details": details,
            "recoverable": recoverable,
        },
    }


def load_image(path):
    extension = Path(path).suffix.lower()
    if extension in {".psd", ".psb"}:
        try:
            from psd_tools import PSDImage
        except ImportError as error:
            raise RuntimeError("当前 Python 环境未安装 psd-tools。") from error
        document = PSDImage.open(path)
        image = document.composite(force=True) or document.topil()
        return image.convert("RGBA"), {
            "width": document.width,
            "height": document.height,
            "layers": len(list(document.descendants())),
            "colorMode": str(getattr(document, "color_mode", "")),
        }

    from PIL import Image

    image = Image.open(path)
    image.load()
    return image.convert("RGBA"), {
        "width": image.width,
        "height": image.height,
        "mode": image.mode,
        "frames": int(getattr(image, "n_frames", 1)),
    }


def find_pdf_renderer():
    configured = os.environ.get("NIVO_PDFTOPPM", "").strip()
    candidates = [
        configured,
        shutil.which("pdftoppm.exe") or "",
        shutil.which("pdftoppm") or "",
        str(Path(__file__).resolve().parent / "poppler" / "Library" / "bin" / "pdftoppm.exe"),
        str(Path(__file__).resolve().parent.parent / "poppler" / "Library" / "bin" / "pdftoppm.exe"),
        str(Path(sys.executable).resolve().parent / "poppler" / "Library" / "bin" / "pdftoppm.exe"),
    ]
    return next((candidate for candidate in candidates if candidate and os.path.isfile(candidate)), "")


def render_pdf_compatible(path, max_size):
    errors = []
    renderer = find_pdf_renderer()
    if renderer:
        try:
            from PIL import Image
            with tempfile.TemporaryDirectory(prefix="nivo-pdf-") as temporary:
                prefix = os.path.join(temporary, "page")
                process = subprocess.run(
                    [renderer, "-f", "1", "-l", "1", "-singlefile", "-png", "-scale-to", str(max_size), path, prefix],
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=30,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
                output = prefix + ".png"
                if process.returncode != 0 or not os.path.isfile(output):
                    raise RuntimeError((process.stderr or process.stdout or "Poppler 渲染失败。").strip())
                with Image.open(output) as rendered:
                    rendered.load()
                    return rendered.convert("RGBA")
        except Exception as error:
            errors.append(f"Poppler: {error}")

    try:
        import fitz
        from PIL import Image
        document = fitz.open(path)
        try:
            if document.page_count < 1:
                raise RuntimeError("文档没有可渲染页面。")
            page = document.load_page(0)
            longest = max(float(page.rect.width), float(page.rect.height), 1.0)
            scale = max_size / longest
            pixels = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=True)
            return Image.frombytes("RGBA", (pixels.width, pixels.height), pixels.samples)
        finally:
            document.close()
    except ImportError:
        errors.append("未安装 PyMuPDF")
    except Exception as error:
        errors.append(f"PyMuPDF: {error}")

    detail = "；".join(errors)
    raise RuntimeError(f"无法渲染 PDF 兼容内容。{detail}")


def inspect_asset(params):
    path = os.path.abspath(params["path"])
    metadata = os.stat(path)
    result = {
        "path": path,
        "name": os.path.basename(path),
        "extension": Path(path).suffix.lower(),
        "size": metadata.st_size,
        "modifiedAt": metadata.st_mtime * 1000,
    }
    extension = result["extension"]
    try:
        if extension in {".mp4", ".mov", ".avi", ".webm"}:
            import cv2
            capture = cv2.VideoCapture(path)
            try:
                if not capture.isOpened():
                    raise RuntimeError("无法打开视频流。")
                width = max(0, round(capture.get(cv2.CAP_PROP_FRAME_WIDTH)))
                height = max(0, round(capture.get(cv2.CAP_PROP_FRAME_HEIGHT)))
                frame_rate = float(capture.get(cv2.CAP_PROP_FPS) or 0)
                frame_count = max(0, round(capture.get(cv2.CAP_PROP_FRAME_COUNT)))
                duration_ms = frame_count / frame_rate * 1000 if frame_rate > 0 and frame_count > 0 else 0
                fourcc_value = int(capture.get(cv2.CAP_PROP_FOURCC) or 0)
                codec = "".join(chr((fourcc_value >> (8 * index)) & 0xFF) for index in range(4)).strip("\x00 ")
                bitrate_property = getattr(cv2, "CAP_PROP_BITRATE", None)
                bitrate = float(capture.get(bitrate_property) or 0) if bitrate_property is not None else 0
                bitrate_estimated = bitrate <= 0 and duration_ms > 0
                if bitrate_estimated:
                    bitrate = metadata.st_size * 8 / duration_ms
                divisor = math.gcd(width, height) if width and height else 1
                result.update({
                    "width": width,
                    "height": height,
                    "aspectRatio": f"{width // divisor}:{height // divisor}" if width and height else "",
                    "durationMs": round(duration_ms),
                    "frameRate": round(frame_rate, 3),
                    "frameCount": frame_count,
                    "codec": codec,
                    "bitrateKbps": round(bitrate, 1),
                    "bitrateEstimated": bitrate_estimated,
                })
            finally:
                capture.release()
        elif extension == ".gif":
            from PIL import Image
            with Image.open(path) as image:
                durations = []
                frame_count = int(getattr(image, "n_frames", 1))
                loop_count = int(image.info.get("loop", 1))
                transparent = "transparency" in image.info or "A" in image.getbands()
                for index in range(frame_count):
                    image.seek(index)
                    durations.append(max(0, int(image.info.get("duration", 0))))
                total_duration = sum(durations)
                divisor = math.gcd(image.width, image.height) if image.width and image.height else 1
                positive_delays = [delay for delay in durations if delay > 0]
                result.update({
                    "width": image.width,
                    "height": image.height,
                    "aspectRatio": f"{image.width // divisor}:{image.height // divisor}",
                    "durationMs": total_duration,
                    "frameRate": round(frame_count * 1000 / total_duration, 3) if total_duration > 0 else 0,
                    "frameCount": frame_count,
                    "frameDelayMinMs": min(positive_delays) if positive_delays else 0,
                    "frameDelayMaxMs": max(positive_delays) if positive_delays else 0,
                    "loopCount": loop_count,
                    "colorMode": image.mode,
                    "transparent": transparent,
                })
        else:
            _image, image_info = load_image(path)
            result.update(image_info)
            width = int(result.get("width") or 0)
            height = int(result.get("height") or 0)
            divisor = math.gcd(width, height) if width and height else 1
            if width and height:
                result["aspectRatio"] = f"{width // divisor}:{height // divisor}"
    except Exception as error:
        result["decodeWarning"] = str(error)
    return result


AUTO_TAG_KEYWORD = "contains-synthetic-performer"
JPEG_XMP_HEADER = b"http://ns.adobe.com/xap/1.0/\x00"
XMP_NS = "adobe:ns:meta/"
RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
DC_NS = "http://purl.org/dc/elements/1.1/"
AUTO_TAG_IMAGE_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".psd", ".psb"
}


from image_tags import _xmp_packet_with_subject, _jpeg_xmp_packet, _jpeg_with_xmp, with_tags, validate_keywords


def _unique_jpg_path(source, output_directory=None, filename_suffix="", extension=".jpg"):
    target_directory = output_directory or source.parent
    output_stem = source.stem if not filename_suffix or source.stem.endswith(filename_suffix) else f"{source.stem}{filename_suffix}"
    candidate = target_directory / f"{output_stem}{extension}"
    same_as_source = os.path.normcase(os.path.abspath(candidate)) == os.path.normcase(os.path.abspath(source))
    if not candidate.exists() or same_as_source:
        return candidate
    index = 1
    while True:
        candidate = target_directory / f"{output_stem} ({index}){extension}"
        if not candidate.exists():
            return candidate
        index += 1


def _atomic_write(path, data):
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        temporary.write_bytes(data)
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()


def auto_tag_images(params):
    raw_paths = params.get("paths") or []
    if not isinstance(raw_paths, list) or not raw_paths:
        raise RuntimeError("请选择至少一个图片文件。")
    keyword = str(params.get("keyword") or AUTO_TAG_KEYWORD).strip()
    keywords = validate_keywords(params.get('keywords', [keyword]))
    if not keyword:
        raise RuntimeError("标签关键词不能为空。")
    filename_suffix = str(params.get("filenameSuffix", ""))
    if any(character in filename_suffix for character in '<>:"/\\|?*') or any(ord(character) < 32 for character in filename_suffix):
        raise RuntimeError("文件名后缀不能包含 \\ / : * ? \" < > | 等字符。")
    if filename_suffix.endswith("."):
        raise RuntimeError("文件名后缀不能以句点结尾。")
    # Keep intentional spacing next to the original stem and extension.
    if not filename_suffix.strip():
        filename_suffix = ""
    results = []
    clear_existing_subjects = bool(params.get("clearExistingSubjects", False))
    output_value = str(params.get("outputDirectory") or "").strip()
    output_directory = Path(os.path.abspath(output_value)) if output_value else None
    if output_directory is not None and not output_directory.is_dir():
        raise RuntimeError("指定的输出目录不存在或不可用。")

    for raw_path in raw_paths:
        source = Path(os.path.abspath(str(raw_path)))
        item = {"source": str(source), "output": "", "converted": False, "ok": False, "error": ""}
        try:
            if not source.is_file():
                raise RuntimeError("文件不存在。")
            extension = source.suffix.lower()
            if extension not in AUTO_TAG_IMAGE_EXTENSIONS:
                raise RuntimeError(f"不支持 {extension or '无扩展名'} 格式。")
            if extension == '.png' and params.get('keepFormat') is True:
                output = _unique_jpg_path(source, output_directory, filename_suffix, '.png')
                jpeg_data = source.read_bytes()
            elif extension in {".jpg", ".jpeg"}:
                output = _unique_jpg_path(source, output_directory, filename_suffix)
                jpeg_data = source.read_bytes()
                item["converted"] = extension != ".jpg"
            else:
                from PIL import Image, ImageOps
                from io import BytesIO
                image, _info = load_image(str(source))
                image = ImageOps.exif_transpose(image)
                if image.mode != "RGBA":
                    image = image.convert("RGBA")
                background = Image.new("RGBA", image.size, "white")
                background.alpha_composite(image)
                image = background.convert("RGB")
                output = _unique_jpg_path(source, output_directory, filename_suffix)
                buffer = BytesIO()
                image.save(buffer, "JPEG", quality=95, subsampling=0, optimize=True)
                jpeg_data = buffer.getvalue()
                item["converted"] = True
            _atomic_write(output, with_tags(jpeg_data, keywords, clear_existing_subjects))
            item.update({"output": str(output), "ok": True})
        except Exception as error:
            item["error"] = str(error)
        results.append(item)
    succeeded = sum(1 for item in results if item["ok"])
    return {
        "keyword": '、'.join(keywords),
        "filenameSuffix": filename_suffix,
        "clearExistingSubjects": clear_existing_subjects,
        "outputDirectory": str(output_directory) if output_directory else "",
        "total": len(results),
        "succeeded": succeeded,
        "failed": len(results) - succeeded,
        "converted": sum(1 for item in results if item["ok"] and item["converted"]),
        "results": results,
    }

def _video_poster_score(frame, cv2):
    import numpy as np

    small = cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    # Reject fades and virtually flat frames, not bright scenes with visible detail.
    contrast = float(gray.std())
    color_contrast = float(small.std(axis=(0, 1)).max())
    if color_contrast < 6 or max((gray < 12).mean(), (gray > 244).mean()) > 0.995:
        return None
    edges = cv2.Canny(gray, 35, 90) != 0
    coverage = edges.mean()
    active_tiles = (edges.reshape(3, 30, 4, 40).mean(axis=(1, 3)) > 0.015).mean()
    color_range = np.ptp(small, axis=2).mean()
    return min(contrast, 65) / 65 + 3 * min(coverage, 0.16) + 0.45 * active_tiles + 0.15 * min(color_range / 64, 1)


def _select_video_poster(capture, cv2):
    import math

    best, best_score = None, -1
    def consider(frame):
        nonlocal best, best_score
        score = _video_poster_score(frame, cv2)
        if score is not None and score > best_score:
            best, best_score = frame, score

    frame_count = capture.get(cv2.CAP_PROP_FRAME_COUNT)
    if math.isfinite(frame_count) and frame_count > 1:
        samples = (0.08, 0.18, 0.30, 0.42, 0.54, 0.66, 0.78, 0.90, 0.97, 0)
        for index in dict.fromkeys(round((frame_count - 1) * ratio) for ratio in samples):
            if capture.set(cv2.CAP_PROP_POS_FRAMES, index):
                ok, frame = capture.read()
                if ok:
                    consider(frame)
    if best is None:
        # Some containers don't report a duration or support seeking reliably.
        capture.set(cv2.CAP_PROP_POS_FRAMES, 0)
        for index in range(48):
            if not capture.grab():
                break
            if index % 6 == 0:
                ok, frame = capture.retrieve()
                if ok:
                    consider(frame)
    return best


def generate_thumbnail(params):
    path = os.path.abspath(params["path"])
    video_poster = params.get("videoPoster") is True
    output = os.path.abspath(params.get("output") or str(Path(path).with_suffix(".poster.png" if video_poster else ".thumb.png")))
    max_size = max(64, min(2048, int(params.get("size", 512))))
    extension = Path(path).suffix.lower()

    if os.path.isfile(output) and os.path.getmtime(output) >= os.path.getmtime(path):
        from PIL import Image
        with Image.open(output) as cached:
            if max(cached.width, cached.height) >= max_size:
                return {"path": output, "width": cached.width, "height": cached.height}

    if extension in {".mp4", ".mov", ".avi", ".webm"}:
        try:
            import cv2
        except ImportError as error:
            raise RuntimeError("当前 Python 环境未安装 opencv-python。") from error
        capture = cv2.VideoCapture(path)
        try:
            if video_poster:
                frame = _select_video_poster(capture, cv2)
                if frame is None:
                    raise RuntimeError("未找到有画面内容的宣传视频封面。")
            else:
                ok, frame = capture.read()
                if not ok:
                    raise RuntimeError("无法读取视频首帧。")
        finally:
            capture.release()
        frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGBA)
        from PIL import Image
        image = Image.fromarray(frame)
    elif extension in {".pdf", ".ai"}:
        try:
            image = render_pdf_compatible(path, max_size)
        except Exception as pdf_error:
            if extension == ".pdf":
                raise
            try:
                image, _info = load_image(path)
            except Exception as image_error:
                raise RuntimeError(
                    "无法生成 AI 缩略图。请在 Illustrator 保存时启用“创建 PDF 兼容文件”。"
                    f" PDF 渲染错误：{pdf_error}；图像渲染错误：{image_error}"
                ) from image_error
    else:
        image, _info = load_image(path)

    image.thumbnail((max_size, max_size))
    os.makedirs(os.path.dirname(output), exist_ok=True)
    image.save(output, "PNG")
    return {"path": output, "width": image.width, "height": image.height}


SVG_COLOR_PROPERTIES = {"fill", "stroke", "color", "stop-color", "flood-color", "lighting-color"}


def _svg_number(value):
    match = re.match(r"\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))", value or "")
    return float(match.group(1)) if match else 0.0


def _svg_color(value, variables):
    from PIL import ImageColor
    candidate = (value or "").strip().rstrip(";").replace("!important", "").strip()
    variable = re.fullmatch(r"var\(\s*(--[\w-]+)(?:\s*,\s*([^\)]+))?\s*\)", candidate)
    if variable:
        candidate = variables.get(variable.group(1), variable.group(2) or "").strip()
    if not candidate or candidate.lower() in {"none", "transparent", "currentcolor", "inherit", "initial", "unset"} or candidate.lower().startswith("url("):
        return None
    try:
        channels = ImageColor.getrgb(candidate)
    except ValueError:
        return None
    if len(channels) == 4 and channels[3] == 0:
        return None
    return "#{:02X}{:02X}{:02X}".format(*channels[:3])


def extract_svg_palette(path, count):
    text = Path(path).read_text(encoding="utf-8-sig")
    try:
        root = ElementTree.fromstring(text)
    except ElementTree.ParseError as error:
        raise RuntimeError(f"SVG 文件无法解析：{error}") from error

    variables = {}
    for name, value in re.findall(r"(--[\w-]+)\s*:\s*([^;}]+)", text):
        variables[name] = value.strip()

    values = []
    declaration = re.compile(r"(?:^|[;{])\s*(fill|stroke|color|stop-color|flood-color|lighting-color)\s*:\s*([^;}]+)", re.I)
    for element in root.iter():
        for raw_name, raw_value in element.attrib.items():
            name = raw_name.rsplit("}", 1)[-1].lower()
            if name in SVG_COLOR_PROPERTIES:
                values.append(raw_value)
            elif name == "style":
                values.extend(match.group(2) for match in declaration.finditer(";" + raw_value))
        if element.tag.rsplit("}", 1)[-1].lower() == "style" and element.text:
            values.extend(match.group(2) for match in declaration.finditer(element.text))

    colors = Counter()
    for value in values:
        color = _svg_color(value, variables)
        if color:
            colors[color] += 1
    selected = [color for color, _amount in colors.most_common(count)]

    width = _svg_number(root.attrib.get("width", ""))
    height = _svg_number(root.attrib.get("height", ""))
    view_box = [_svg_number(value) for value in re.split(r"[\s,]+", root.attrib.get("viewBox", "").strip()) if value]
    if len(view_box) == 4:
        width = width or view_box[2]
        height = height or view_box[3]
    width = max(1, round(width or 1))
    height = max(1, round(height or 1))

    histogram = [[0] * 256 for _ in range(3)]
    for color, amount in colors.items():
        red, green, blue = int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16)
        histogram[0][red] += amount
        histogram[1][green] += amount
        histogram[2][blue] += amount
    return {"colors": selected, "histogram": histogram, "width": width, "height": height}


def extract_palette(params):
    path = os.path.abspath(params["path"])
    count = max(3, min(10, int(params.get("count", 6))))
    if Path(path).suffix.lower() == ".svg":
        return extract_svg_palette(path, count)
    thumbnail = generate_thumbnail({
        "path": path,
        "output": params.get("output") or f"{path}.electron.palette.thumb.png",
        "size": 320,
    })
    from PIL import Image
    with Image.open(thumbnail["path"]) as source:
        rgba = source.convert("RGBA")
        background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        background.alpha_composite(rgba)
        image = background.convert("RGB")
        image.thumbnail((160, 160))
        histogram = image.histogram()
        quantized = image.quantize(colors=count, method=Image.Quantize.MEDIANCUT)
        palette = quantized.getpalette() or []
        colors = []
        for amount, index in sorted(quantized.getcolors() or [], reverse=True):
            offset = index * 3
            rgb = palette[offset:offset + 3]
            if len(rgb) != 3:
                continue
            value = "#{:02X}{:02X}{:02X}".format(*rgb)
            if value not in colors:
                colors.append(value)
            if len(colors) >= count:
                break
    return {
        "colors": colors,
        "histogram": [histogram[0:256], histogram[256:512], histogram[512:768]],
        "width": thumbnail["width"],
        "height": thumbnail["height"],
    }


def prepare_photoshop_dispatch(app):
    # Photoshop 28's late-bound COM object reports this as a property.
    # Reading it invokes the method without its required script argument.
    flag_method = getattr(app, "_FlagAsMethod", None)
    if not callable(flag_method):
        return app
    for attempt in range(3):
        try:
            flag_method("DoJavaScript")
            return app
        except Exception as error:
            # This only retries method discovery, never a script that might change a document.
            if getattr(error, "hresult", None) not in (-2147418111, -2147417846):
                raise
            if attempt == 2:
                raise RuntimeError("Photoshop 当前正忙，请关闭弹窗或结束正在进行的操作后重试。") from error
            time.sleep(0.25)


def get_adobe_app(app_name):
    try:
        import win32com.client
        import pythoncom
        pythoncom.CoInitialize()
    except ImportError as error:
        raise RuntimeError("当前 Python 环境未安装 pywin32。") from error

    if app_name == "AI":
        targets = ["Illustrator.Application", "Illustrator.Application.1"]
        for version in range(16, 40):
            targets.extend([f"Illustrator.Application.{version}", f"Illustrator.Application.{version}.0"])
    else:
        targets = ["Photoshop.Application", "Photoshop.Application.1"]
        for version in range(80, 210, 10):
            targets.extend([f"Photoshop.Application.{version}", f"Photoshop.Application.{version}.0"])
    for target in targets:
        try:
            app = win32com.client.GetActiveObject(target)
        except Exception:
            continue
        return app if app_name == "AI" else prepare_photoshop_dispatch(app)
    raise RuntimeError("未检测到正在运行的 Adobe 应用，请确认权限等级一致。")


def run_adobe_script(app_name, script):
    app = get_adobe_app(app_name)
    if app_name == "PS":
        return app.DoJavaScript(script, None, 1)
    return app.DoJavaScript(script)


ADOBE_ERROR_MESSAGES = {
    "NO_DOC": "当前 Adobe 应用没有打开文档。",
    "NO_DOCUMENT": "当前 Adobe 应用没有打开文档。",
    "NO_SEL_AI_OBJECT": "请先在 Illustrator 中选中画板内的对象。",
    "NO_ARTBOARD_FROM_SELECTION": "选中对象不在任何画板范围内。",
    "NO_TARGETS": "没有找到可处理的画板。",
    "NO_ACTIVE_LAYER": "请先在 Photoshop 中选择一个图层。",
}

AI_PLACE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".psd", ".psb", ".svg", ".ai"}
PS_PLACE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".psd", ".psb", ".svg"}


def strip_export_extension(name, extensions):
    text = str(name or "").strip()
    lower = text.lower()
    for extension in sorted(extensions, key=len, reverse=True):
        if lower.endswith(extension):
            return text[: -len(extension)].strip()
    return text


def cleanup_files(*paths):
    for path in paths:
        if not path:
            continue
        try:
            if os.path.exists(path):
                os.remove(path)
        except Exception:
            pass


def illustrator_place_script(path):
    is_svg = Path(path).suffix.lower() == ".svg"
    place_logic = """
        sourceDoc = app.open(file);
        if (!sourceDoc) return "ERROR:SVG 文件无法打开。";
        sourceDoc.activate();
        sourceDoc.selection = null;
        app.executeMenuCommand("selectall");
        if (!sourceDoc.selection || !sourceDoc.selection.length) return "ERROR:SVG 文件中没有可置入对象。";
        app.copy();
        sourceDoc.close(SaveOptions.DONOTSAVECHANGES);
        sourceDoc = null;
        doc.activate();
        app.paste();
        var pasted = doc.selection;
        if (!pasted || !pasted.length) return "ERROR:SVG 复制到当前文档失败。";
        if (pasted.length > 1) {
          try {
            app.executeMenuCommand("group");
            pasted = doc.selection;
          } catch (groupError) {}
        }
        centerItems(pasted);
        return "SUCCESS";
    """ if is_svg else """
        var placed = doc.placedItems.add();
        try {
          placed.file = file;
        } catch (placeError) {
          try { placed.remove(); } catch (ignored) {}
          return "ERROR:" + placeError.message;
        }
        doc.activate();
        centerItems([placed]);
        return "SUCCESS";
    """
    return f"""
    (function() {{
      var sourceDoc = null;
      var doc = null;
      try {{
        if (!app.documents.length) return "ERROR:NO_DOCUMENT";
        var file = new File({json.dumps(path, ensure_ascii=False)});
        if (!file.exists) return "ERROR:待置入的素材文件不存在。";
        doc = app.activeDocument;
        function centerItems(items) {{
          if (!items || !items.length) return;
          var bounds = [];
          for (var i = 0; i < items.length; i++) {{
            try {{
              var visible = items[i].visibleBounds;
              bounds.push([visible[0], visible[1], visible[2], visible[3]]);
            }} catch (ignored) {{}}
          }}
          if (!bounds.length) return;
          var left = bounds[0][0], top = bounds[0][1], right = bounds[0][2], bottom = bounds[0][3];
          for (var b = 1; b < bounds.length; b++) {{
            left = Math.min(left, bounds[b][0]);
            top = Math.max(top, bounds[b][1]);
            right = Math.max(right, bounds[b][2]);
            bottom = Math.min(bottom, bounds[b][3]);
          }}
          var index = doc.artboards.getActiveArtboardIndex();
          var rect = doc.artboards[index].artboardRect;
          var dx = ((rect[0] + rect[2]) / 2) - ((left + right) / 2);
          var dy = ((rect[1] + rect[3]) / 2) - ((top + bottom) / 2);
          for (var t = 0; t < items.length; t++) {{
            try {{ items[t].translate(dx, dy); }} catch (ignored2) {{}}
          }}
        }}
        {place_logic}
      }} catch (error) {{
        try {{ if (sourceDoc) sourceDoc.close(SaveOptions.DONOTSAVECHANGES); }} catch (ignored3) {{}}
        try {{ if (doc) doc.activate(); }} catch (ignored4) {{}}
        return "ERROR:" + error.message;
      }}
    }})();
    """


def ensure_adobe_success(result):
    text = str(result)
    if not text.startswith("ERROR:"):
        return text
    detail = text[6:]
    code = detail.split(":", 1)[0]
    normalized = detail.strip().lower()
    if normalized in {"there is no document", "no document"}:
        code = "NO_DOCUMENT"

    raise RuntimeError(ADOBE_ERROR_MESSAGES.get(code, detail or "Adobe 脚本执行失败。"))


def target_collection_js(mode):
    ai_selection = Path(__file__).with_name("naming_selection.jsx").read_text(encoding="utf-8") if mode != "all" else ""
    return f"""
      var targets = [];
      var isPS = app.name.indexOf("Photoshop") !== -1;
      if (isPS) {{
        function isArtboard(id) {{
          try {{
            var ref = new ActionReference();
            ref.putIdentifier(stringIDToTypeID("layer"), id);
            var d=executeActionGet(ref),enabled=stringIDToTypeID("artboardEnabled");
            return d.hasKey(enabled)?d.getBoolean(enabled):d.hasKey(stringIDToTypeID("artboard"));
          }} catch (e) {{ return false; }}
        }}
        function selectedIds() {{
          var ids = [];
          try {{
            var ref = new ActionReference();
            ref.putEnumerated(stringIDToTypeID("document"), stringIDToTypeID("ordinal"), stringIDToTypeID("targetEnum"));
            var desc = executeActionGet(ref);
            if (desc.hasKey(stringIDToTypeID("targetLayers"))) {{
              var list = desc.getList(stringIDToTypeID("targetLayers"));
              for (var i = 0; i < list.count; i++) {{
                var layerRef = new ActionReference();
                var index = list.getReference(i).getIndex();
                layerRef.putIndex(stringIDToTypeID("layer"), doc.layers[doc.layers.length - 1].isBackgroundLayer ? index : index + 1);
                ids.push(executeActionGet(layerRef).getInteger(stringIDToTypeID("layerID")));
              }}
            }} else ids.push(doc.activeLayer.id);
          }} catch (e) {{ try {{ ids.push(doc.activeLayer.id); }} catch (ignored) {{}} }}
          return ids;
        }}
        if ({json.dumps(mode)} === "selected") {{
          var selected = selectedIds();
          for (var si = 0; si < selected.length; si++) if (isArtboard(selected[si])) targets.push(selected[si]);
        }} else {{
          function walk(layers) {{
            for (var li = 0; li < layers.length; li++) {{
              if (layers[li].typename === "LayerSet") {{
                if (isArtboard(layers[li].id)) targets.push(layers[li].id);
                else walk(layers[li].layers);
              }}
            }}
          }}
          walk(doc.layers);
        }}
      }} else {{
        if ({json.dumps(mode)} === "all") {{
          for (var ai = 0; ai < doc.artboards.length; ai++) targets.push(ai);
        }} else {{
          {ai_selection}
          var result = namingAiSelectedBoards(doc);
          if (result.error) return "ERROR:" + result.error;
          targets = result.targets;
        }}
      }}
    """


def adobe_read_names(params):
    app_name = params.get("app", "AI")
    mode = params.get("mode", "selected")
    script = f"""
    (function() {{
      if (!app.documents.length) return "ERROR:NO_DOC";
      var doc = app.activeDocument;
      {target_collection_js(mode)}
      var names = [];
      for (var i = 0; i < targets.length; i++) {{
        if (isPS) {{
          var ref = new ActionReference();
          ref.putIdentifier(stringIDToTypeID("layer"), targets[i]);
          names.push(executeActionGet(ref).getString(stringIDToTypeID("name")));
        }} else names.push(doc.artboards[targets[i]].name);
      }}
      return names.join("|||");
    }})();
    """
    result = ensure_adobe_success(run_adobe_script(app_name, script))
    return {"names": [] if not result else result.split("|||"), "count": 0 if not result else len(result.split("|||"))}


def rule_lines(rules):
    lines = []
    for rule in rules:
        kind = str(rule.get("type", ""))
        value = json.dumps(str(rule.get("value", "")), ensure_ascii=False)
        if kind == "自定义文本":
            lines.append(f"parts.push({value});")
        elif kind == "数字顺位":
            lines.append("parts.push(padNum(i + 1, padLen));")
        elif kind == "原画板名":
            lines.append("parts.push(currentName);")
        elif kind == "尺寸 (WxH)":
            lines.append('parts.push(width + "x" + height + sizeUnit.suffix);')
        elif kind == "宽度":
            lines.append("parts.push(width + sizeUnit.suffix);")
        elif kind == "高度":
            lines.append("parts.push(height + sizeUnit.suffix);")
        elif kind == "当日时间":
            lines.append("parts.push(dateText);")
    return "\n".join(lines)


def adobe_rename(params):
    app_name = params.get("app", "AI")
    mode = params.get("mode", "selected")
    separator = json.dumps(str(params.get("separator", "-")), ensure_ascii=False)
    pad = max(1, min(8, int(params.get("pad", 2))))
    text_format = json.dumps(str(params.get("format", "保持原样")), ensure_ascii=False)
    no_space = "true" if params.get("noSpace") else "false"
    rules_js = rule_lines(params.get("rules") or [])
    units_js = Path(__file__).with_name('naming_units.jsx').read_text(encoding='utf-8')
    needs_size = any(rule.get('type') in ('尺寸 (WxH)', '宽度', '高度') for rule in params.get('rules') or [])
    if not rules_js:
        raise RuntimeError("至少需要一条命名规则。")
    script = f"""
    (function() {{
      if (!app.documents.length) return "ERROR:NO_DOC";
      var doc = app.activeDocument;
      var expected={json.dumps(params.get('expectedDocument'),ensure_ascii=True)},livePath="";try{{livePath=doc.fullName.fsName;}}catch(_){{}}
      if(expected&&(String(doc.name)!==String(expected.document)||livePath!==expected.path||({str(app_name == 'PS').lower()}&&doc.id!==expected.documentId)))return "ERROR:当前工程已切换，请重新读取画板后再命名。";
      var separator = {separator}, padLen = {pad}, textFormat = {text_format}, noSpace = {no_space};
      function padNum(value, width) {{
        value = String(value);
        return value.length >= width ? value : new Array(width - value.length + 1).join("0") + value;
      }}
      var now = new Date();
      var dateText = now.getFullYear() + padNum(now.getMonth() + 1, 2) + padNum(now.getDate(), 2);
      {target_collection_js(mode)}
      if (!targets.length) return "ERROR:NO_TARGETS";
      {units_js}
      var sizeUnit={{suffix:"",factor:1}};try {{if({str(needs_size).lower()})sizeUnit=namingUnits(doc,isPS);}} catch(e) {{return "ERROR:"+e.message;}}
      var count = 0, unchanged = 0;
      for (var i = 0; i < targets.length; i++) {{
        var target, currentName = "", width = 0, height = 0;
        if (isPS) {{
          var ref = new ActionReference();
          ref.putIdentifier(stringIDToTypeID("layer"), targets[i]);
          var desc = executeActionGet(ref);
          currentName = desc.getString(stringIDToTypeID("name"));
          try {{
            var bounds = desc.getObjectValue(stringIDToTypeID("bounds"));
            var left = bounds.getUnitDoubleValue(stringIDToTypeID("left"));
            var top = bounds.getUnitDoubleValue(stringIDToTypeID("top"));
            var right = bounds.getUnitDoubleValue(stringIDToTypeID("right"));
            var bottom = bounds.getUnitDoubleValue(stringIDToTypeID("bottom"));
            width = namingSize(right - left,sizeUnit);
            height = namingSize(bottom - top,sizeUnit);
          }} catch (e) {{}}
        }} else {{
          target = doc.artboards[targets[i]];
          currentName = target.name;
          var rect = target.artboardRect;
          width = namingSize(rect[2] - rect[0],sizeUnit);
          height = namingSize(rect[1] - rect[3],sizeUnit);
        }}
        var parts = [];
        {rules_js}
        var nextName = parts.join(separator);
        if (textFormat === "全部大写") nextName = nextName.toUpperCase();
        else if (textFormat === "全部小写") nextName = nextName.toLowerCase();
        else if (textFormat === "首字母大写") nextName = nextName.toLowerCase().replace(/(^|[^a-zA-Z0-9])([a-z])/g, function(m, p1, p2) {{ return p1 + p2.toUpperCase(); }});
        nextName = nextName.replace(/(\\d)(\\s*)[Xx](\\s*)(\\d)/g, "$1$2x$3$4");
        if (noSpace) nextName = nextName.replace(/\\s+/g, "");
        if (nextName === currentName) {{ unchanged++; continue; }}
        if (isPS) {{
          var targetRef = new ActionReference();
          targetRef.putIdentifier(stringIDToTypeID("layer"), targets[i]);
          var setDescriptor = new ActionDescriptor();
          setDescriptor.putReference(stringIDToTypeID("null"), targetRef);
          var layerDescriptor = new ActionDescriptor();
          layerDescriptor.putString(stringIDToTypeID("name"), nextName);
          setDescriptor.putObject(stringIDToTypeID("to"), stringIDToTypeID("layer"), layerDescriptor);
          executeAction(stringIDToTypeID("set"), setDescriptor, DialogModes.NO);
        }} else target.name = nextName;
        count++;
      }}
      return String(count) + "|" + String(unchanged);
    }})();
    """
    result = ensure_adobe_success(run_adobe_script(app_name, script))
    count, unchanged = map(int, result.split("|", 1))
    return {"count": count, "unchanged": unchanged}


def adobe_place(params):
    source_path = os.path.abspath(str(params.get("path") or ""))
    if not os.path.isfile(source_path):
        raise RuntimeError("待置入的素材文件不存在。")
    extension = Path(source_path).suffix.lower()
    path = source_path.replace("\\", "/")
    app_name = str(params.get("app", "AI")).upper()
    if app_name == "PS":
        if extension not in PS_PLACE_EXTENSIONS:
            raise RuntimeError("该素材格式不支持置入 Photoshop。")
        script = f"""
        (function() {{
          try {{
            if (!app.documents.length) return "ERROR:NO_DOCUMENT";
            var file = new File({json.dumps(path, ensure_ascii=False)});
            if (!file.exists) return "ERROR:待置入的素材文件不存在。";
            var descriptor = new ActionDescriptor();
            descriptor.putPath(charIDToTypeID("null"), file);
            executeAction(stringIDToTypeID("placeEvent"), descriptor, DialogModes.NO);
            return "SUCCESS";
          }} catch (error) {{
            return "ERROR:" + error.message;
          }}
        }})();
        """
        result = ensure_adobe_success(run_adobe_script("PS", script))
        if result != "SUCCESS":
            raise RuntimeError("Photoshop 置入失败。")
        return {"placed": True, "path": path, "app": "PS"}
    if app_name != "AI":
        raise RuntimeError("不支持的 Adobe 应用。")
    if extension not in AI_PLACE_EXTENSIONS:
        raise RuntimeError("该素材格式不支持置入 Illustrator。")
    script = illustrator_place_script(path)
    result = ensure_adobe_success(run_adobe_script("AI", script))
    if result != "SUCCESS":
        raise RuntimeError("Illustrator 置入失败。")
    return {"placed": True, "path": path, "app": "AI"}


def execute_adobe_script(params):
    app_name = params.get("app", "AI")
    script = params.get("script")
    if not script:
        raise RuntimeError("该操作需要由 Electron 端提供已验证的 JSX 脚本。")
    app = get_adobe_app(app_name)
    return {"value": app.DoJavaScript(script)}


def safe_asset_base(target_directory, name, library_root=None):
    target_directory = os.path.abspath(str(target_directory or ""))
    clean_name = str(name or "").strip()
    if not target_directory:
        raise RuntimeError("目标素材分类目录不存在。")
    if library_root:
        library_root = os.path.abspath(str(library_root))
        try:
            within_library = os.path.normcase(
                os.path.commonpath([target_directory, library_root])
            ) == os.path.normcase(library_root)
        except ValueError:
            within_library = False
        if not within_library:
            raise RuntimeError("目标目录必须位于当前素材库内。")
    os.makedirs(target_directory, exist_ok=True)
    if not os.path.isdir(target_directory):
        raise RuntimeError("目标素材分类目录不存在。")
    reserved_names = {
        "CON", "PRN", "AUX", "NUL",
        *(f"COM{index}" for index in range(1, 10)),
        *(f"LPT{index}" for index in range(1, 10)),
    }
    stem = clean_name.split(".", 1)[0].upper()
    if (
        not clean_name
        or clean_name in {".", ".."}
        or clean_name.endswith((".", " "))
        or stem in reserved_names
        or any(char in clean_name for char in '<>:"/\\|?*')
    ):
        raise RuntimeError("素材名称无效，不能包含 Windows 文件名保留字符。")
    return os.path.join(target_directory, clean_name)


def unique_export_base(base_path, extensions):
    candidate = base_path
    index = 1
    while any(os.path.exists(candidate + extension) for extension in extensions):
        candidate = f"{base_path} ({index})"
        index += 1
    return candidate


def wait_for_file(path, timeout=20.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if os.path.isfile(path) and os.path.getsize(path) > 0:
            return
        time.sleep(0.15)
    raise RuntimeError(f"Adobe 未在预期时间内生成文件：{os.path.basename(path)}")


def illustrator_extract(target_directory, name, library_root=None):
    clean_name = strip_export_extension(name, [".png", ".svg"])
    base_path = unique_export_base(
        safe_asset_base(target_directory, clean_name, library_root),
        [".png", ".svg", ".thumb.png"],
    )
    app = get_adobe_app("AI")
    if app.Documents.Count == 0:
        raise RuntimeError("Illustrator 当前没有打开文档。")
    document = app.ActiveDocument
    selection = list(document.Selection or [])
    if not selection:
        raise RuntimeError("请先在 Illustrator 中选中要提取的对象。")
    raster_only = True
    for item in selection:
        if str(item.Typename) not in {"RasterItem", "PlacedItem"}:
            raster_only = False
            break

    temporary = None
    output = ""
    thumbnail = ""
    try:
        try:
            app.ActiveDocument = document
        except Exception:
            pass
        app.Copy()
        temporary = app.Documents.Add()
        try:
            app.ActiveDocument = temporary
        except Exception:
            pass
        app.Paste()
        pasted = temporary.Selection
        if not pasted:
            raise RuntimeError("Illustrator 复制后没有得到可导出的对象。")
        bounds = []
        for item in pasted:
            try:
                visible = item.VisibleBounds
                bounds.append((visible[0], visible[1], visible[2], visible[3]))
            except Exception:
                continue
        if not bounds:
            raise RuntimeError("无法读取选中对象边界，不能裁切画板。")
        temporary.Artboards.Item(1).ArtboardRect = (
            min(item[0] for item in bounds),
            max(item[1] for item in bounds),
            max(item[2] for item in bounds),
            min(item[3] for item in bounds),
        )

        if raster_only:
            output = base_path + ".png"
            export_script = f"""
            (function() {{
              var options = new ExportOptionsPNG24();
              options.antiAliasing = true;
              options.transparency = true;
              options.artBoardClipping = true;
              app.activeDocument.exportFile(
                new File({json.dumps(output.replace("\\", "/"), ensure_ascii=False)}),
                ExportType.PNG24,
                options
              );
              return "SUCCESS";
            }})();
            """
            if str(app.DoJavaScript(export_script)) != "SUCCESS":
                raise RuntimeError("Illustrator PNG 导出失败。")
            wait_for_file(output)
            return {"path": output, "extension": ".png", "kind": "image", "thumbnail": ""}

        output = base_path + ".svg"
        thumbnail = base_path + ".thumb.png"
        export_script = f"""
        (function() {{
          var svgOptions = new ExportOptionsSVG();
          svgOptions.embedRasterImages = true;
          app.activeDocument.exportFile(
            new File({json.dumps(output.replace("\\", "/"), ensure_ascii=False)}),
            ExportType.SVG,
            svgOptions
          );
          var pngOptions = new ExportOptionsPNG24();
          pngOptions.antiAliasing = true;
          pngOptions.transparency = true;
          pngOptions.artBoardClipping = true;
          app.activeDocument.exportFile(
            new File({json.dumps(thumbnail.replace("\\", "/"), ensure_ascii=False)}),
            ExportType.PNG24,
            pngOptions
          );
          return "SUCCESS";
        }})();
        """
        if str(app.DoJavaScript(export_script)) != "SUCCESS":
            raise RuntimeError("Illustrator SVG 导出失败。")
        wait_for_file(output)
        wait_for_file(thumbnail)
        return {"path": output, "extension": ".svg", "kind": "vector", "thumbnail": thumbnail}
    except Exception:
        cleanup_files(output, thumbnail)
        raise
    finally:
        if temporary is not None:
            try:
                temporary.Close(2)
            except Exception:
                pass
        try:
            app.ActiveDocument = document
        except Exception:
            pass


def photoshop_extract(target_directory, name, library_root=None):
    clean_name = strip_export_extension(name, [".png"])
    base_path = unique_export_base(
        safe_asset_base(target_directory, clean_name, library_root),
        [".png"],
    )
    get_adobe_app("PS")
    output = base_path + ".png"
    script = f"""
    (function() {{
      var source = null;
      var temporary = null;
      try {{
        if (!app.documents.length) return "ERROR:NO_DOCUMENT";
        source = app.activeDocument;
        var layer = source.activeLayer;
        if (!layer) return "ERROR:NO_ACTIVE_LAYER";
        temporary = app.documents.add(source.width, source.height, source.resolution, "NivoAssetsExtract", NewDocumentMode.RGB, DocumentFill.TRANSPARENT);
        app.activeDocument = source;
        try {{
          layer.duplicate(temporary, ElementPlacement.PLACEATBEGINNING);
        }} catch (copyError) {{
          throw new Error("当前图层不可复制，可能为空图层、锁定图层或受 Photoshop 限制。");
        }}
        app.activeDocument = temporary;
        while (temporary.layers.length > 1) temporary.layers[temporary.layers.length - 1].remove();
        try {{
          temporary.trim(TrimType.TRANSPARENT);
        }} catch (trimError) {{
          throw new Error("透明区域裁切失败，当前图层可能没有可导出的像素。");
        }}
        var file = new File({json.dumps(output.replace("\\", "/"), ensure_ascii=False)});
        var options = new ExportOptionsSaveForWeb();
        options.format = SaveDocumentType.PNG;
        options.PNG8 = false;
        options.transparency = true;
        temporary.exportDocument(file, ExportType.SAVEFORWEB, options);
        temporary.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = source;
        return "SUCCESS";
      }} catch (error) {{
        try {{ if (temporary) temporary.close(SaveOptions.DONOTSAVECHANGES); }} catch (ignored) {{}}
        try {{ if (source) app.activeDocument = source; }} catch (ignored2) {{}}
        return "ERROR:" + error.message;
      }}
    }})();
    """
    try:
        result = ensure_adobe_success(run_adobe_script("PS", script))
        if result != "SUCCESS":
            raise RuntimeError("Photoshop 图层提取失败。")
        wait_for_file(output)
        return {"path": output, "extension": ".png", "kind": "image", "thumbnail": ""}
    except Exception:
        cleanup_files(output)
        raise


def adobe_extract(params):
    app_name = str(params.get("app", "AI")).upper()
    target_directory = params.get("targetDirectory")
    library_root = params.get("libraryRoot")
    name = params.get("name")
    if app_name == "AI":
        return illustrator_extract(target_directory, name, library_root)
    if app_name == "PS":
        return photoshop_extract(target_directory, name, library_root)
    raise RuntimeError("不支持的 Adobe 应用。")

def result_helpers_js():
    return r"""
      function quote(value) {
        var text = String(value), out = '"';
        for (var i = 0; i < text.length; i++) {
          var ch = text.charAt(i), code = text.charCodeAt(i);
          if (ch === '"') out += '\\"';
          else if (ch === '\\') out += '\\\\';
          else if (ch === '\n') out += '\\n';
          else if (ch === '\r') out += '\\r';
          else if (ch === '\t') out += '\\t';
          else if (code < 32) out += '\\u' + ('0000' + code.toString(16)).slice(-4);
          else out += ch;
        }
        return out + '"';
      }
      function stringify(value) {
        // Illustrator optional appearance properties can return undefined (not throw).
        // JSON arrays must keep their positions rather than failing the whole scan.
        if (value === null || typeof value === "undefined") return "null";
        if (typeof value === "number" && !isFinite(value)) return "null";
        if (typeof value === "string") return quote(value);
        if (typeof value === "number" || typeof value === "boolean") return String(value);
        if (value instanceof Array) {
          var items = [];
          for (var i = 0; i < value.length; i++) items.push(stringify(value[i]));
          return "[" + items.join(",") + "]";
        }
        var pairs = [];
        for (var key in value) if (value.hasOwnProperty(key)) pairs.push(quote(key) + ":" + stringify(value[key]));
        return "{" + pairs.join(",") + "}";
      }
      function encoded(value) { return encodeURIComponent(stringify(value)); }
      function nivoLanguageToken(name, tokens) {
        var normalized = String(name).replace(/^\s+|\s+$/g, "").toLowerCase();
        for (var i = 0; i < tokens.length; i++)
          if (String(tokens[i]).replace(/^\s+|\s+$/g, "").toLowerCase() === normalized) return tokens[i];
        return "";
      }
    """


def decode_adobe_result(raw):
    decoded = urllib.parse.unquote(str(raw or ""))
    data = json.loads(decoded)
    if not data.get("ok"):
        raise RuntimeError(data.get("message") or data.get("error") or "Adobe 脚本执行失败。")
    return data


def photoshop_scan_languages_legacy(params):
    tokens = [str(token).strip() for token in params.get("tokens", []) if str(token).strip()]
    mode = params.get("mode", "groups")
    if mode not in {"groups", "layers", "both"}:
        mode = "groups"
    if not tokens:
        raise RuntimeError("语言预设至少需要一个识别词条。")
    signature = hashlib.sha1(json.dumps({"mode": mode, "tokens": tokens}, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    script = f"""
    (function() {{
      {result_helpers_js()}
      try {{
        if (!app.documents.length) return encoded({{ok:false,error:"NO_DOCUMENT",message:"Photoshop 当前没有打开文档。"}});
        var doc = app.activeDocument;
        var tokenDefs = {json.dumps([{"key": token, "normalized": token.lower()} for token in tokens], ensure_ascii=False)};
        var mode = {json.dumps(mode)};
        var result = {{
          ok:true, app:"PS", document:String(doc.name || ""), counts:{{}}, visibleCounts:{{}},
          hiddenParentCounts:{{}}, artboardsByLanguage:{{}}, targetsByLanguage:{{}},
          artboardEntriesByLanguage:{{}}, duplicatesByLanguage:{{}}, duplicateCount:0, unmatched:[],
          current:"", documentId:0, layerCount:0, presetSignature:{json.dumps(signature)}
        }};
        var docRef = new ActionReference();
        docRef.putEnumerated(stringIDToTypeID("document"), stringIDToTypeID("ordinal"), stringIDToTypeID("targetEnum"));
        var docDesc = executeActionGet(docRef);
        result.documentId = docDesc.getInteger(stringIDToTypeID("documentID"));
        result.layerCount = docDesc.getInteger(stringIDToTypeID("numberOfLayers"));
        function languageFor(name) {{
          var normalized = String(name || "").replace(/^\\s+|\\s+$/g, "").toLowerCase();
          for (var i = 0; i < tokenDefs.length; i++) if (normalized === tokenDefs[i].normalized) return tokenDefs[i].key;
          return "";
        }}
        function isArtboard(layer) {{
          if (!layer || layer.typename !== "LayerSet") return false;
          try {{
            var ref = new ActionReference();
            ref.putIdentifier(stringIDToTypeID("layer"), layer.id);
            var d=executeActionGet(ref),enabled=stringIDToTypeID("artboardEnabled");
            return d.hasKey(enabled)?d.getBoolean(enabled):d.hasKey(stringIDToTypeID("artboard"));
          }} catch (e) {{ return false; }}
        }}
        function walk(layers, parentVisible, artboardName, artboardKey) {{
          for (var i = 0; i < layers.length; i++) {{
            var layer = layers[i], group = layer.typename === "LayerSet";
            var ownVisible = !!layer.visible;
            var board = artboardName;
            var boardId = artboardKey;
            if (group && isArtboard(layer)) {{
              board = String(layer.name || "(未命名画板)");
              boardId = String(layer.id);
            }}
            var eligible = (group && (mode === "groups" || mode === "both")) || (!group && (mode === "layers" || mode === "both"));
            if (eligible) {{
              var language = languageFor(layer.name);
              if (language) {{
                result.counts[language] = (result.counts[language] || 0) + 1;
                if (parentVisible && ownVisible) result.visibleCounts[language] = (result.visibleCounts[language] || 0) + 1;
                if (!parentVisible) result.hiddenParentCounts[language] = (result.hiddenParentCounts[language] || 0) + 1;
                if (!result.artboardsByLanguage[language]) result.artboardsByLanguage[language] = [];
                var boardLabel = board || "画板外";
                var boardKnown = false;
                for (var bi = 0; bi < result.artboardsByLanguage[language].length; bi++) {{
                  if (result.artboardsByLanguage[language][bi] === boardLabel) {{ boardKnown = true; break; }}
                }}
                if (!boardKnown) result.artboardsByLanguage[language].push(boardLabel);
                if (!result.artboardEntriesByLanguage[language]) result.artboardEntriesByLanguage[language] = [];
                var entryKey = boardId || "__outside__";
                var boardEntry = null;
                for (var ei = 0; ei < result.artboardEntriesByLanguage[language].length; ei++) {{
                  if (result.artboardEntriesByLanguage[language][ei].key === entryKey) {{
                    boardEntry = result.artboardEntriesByLanguage[language][ei];
                    break;
                  }}
                }}
                if (boardEntry) boardEntry.count++;
                else result.artboardEntriesByLanguage[language].push({{
                  key:entryKey, artboard:boardLabel, count:1
                }});
                if (!result.targetsByLanguage[language]) result.targetsByLanguage[language] = [];
                result.targetsByLanguage[language].push({{
                  id:layer.id, name:String(layer.name || ""), type:group ? "group" : "layer",
                  artboard:boardLabel, visible:ownVisible
                }});
              }} else if (result.unmatched.length < 100) result.unmatched.push(String(layer.name || "(未命名图层)"));
            }}
            if (group) walk(layer.layers, parentVisible && ownVisible, board, boardId);
          }}
        }}
        walk(doc.layers, true, "", "");
        for (var duplicateLanguage in result.artboardEntriesByLanguage) {{
          if (!result.artboardEntriesByLanguage.hasOwnProperty(duplicateLanguage)) continue;
          var boardEntries = result.artboardEntriesByLanguage[duplicateLanguage];
          for (var di = 0; di < boardEntries.length; di++) {{
            if (boardEntries[di].count < 2) continue;
            if (!result.duplicatesByLanguage[duplicateLanguage]) result.duplicatesByLanguage[duplicateLanguage] = [];
            result.duplicatesByLanguage[duplicateLanguage].push({{
              artboard:boardEntries[di].artboard,
              count:boardEntries[di].count
            }});
            result.duplicateCount += boardEntries[di].count - 1;
          }}
        }}
        var visible = [];
        for (var key in result.counts) if ((result.visibleCounts[key] || 0) > 0) visible.push(key);
        if (visible.length === 1) result.current = visible[0];
        return encoded(result);
      }} catch (error) {{
        return encoded({{ok:false,error:"SCRIPT_ERROR",message:error.message,line:error.line || 0}});
      }}
    }})();
    """
    return decode_adobe_result(run_adobe_script("PS", script))


def photoshop_scan_languages_script(tokens, mode, signature):
    token_lookup = {token.lower(): token for token in tokens}
    return f"""
    (function() {{
      {result_helpers_js()}
      try {{
        if (!app.documents.length) return encoded({{ok:false,error:"NO_DOCUMENT",message:"Photoshop 当前没有打开文档。"}});
        var doc = app.activeDocument;
        var tokenLookup = {json.dumps(token_lookup, ensure_ascii=False)};
        var mode = {json.dumps(mode)};
        var result = {{
          ok:true, app:"PS", document:String(doc.name || ""), counts:{{}}, visibleCounts:{{}},
          hiddenParentCounts:{{}}, artboardsByLanguage:{{}}, targetsByLanguage:{{}},
          artboardEntriesByLanguage:{{}}, duplicatesByLanguage:{{}}, duplicateCount:0, unmatched:[],
          current:"", documentId:0, layerCount:0, presetSignature:{json.dumps(signature)}
        }};
        var s2t = stringIDToTypeID;
        var docRef = new ActionReference();
        docRef.putEnumerated(s2t("document"), s2t("ordinal"), s2t("targetEnum"));
        var docDesc = executeActionGet(docRef);
        result.documentId = docDesc.getInteger(s2t("documentID"));
        result.layerCount = docDesc.getInteger(s2t("numberOfLayers"));
        var layerKey = s2t("layer");
        var sectionKey = s2t("layerSection");
        var sectionStart = s2t("layerSectionStart");
        var sectionEnd = s2t("layerSectionEnd");
        var nameKey = s2t("name");
        var idKey = s2t("layerID");
        var visibleKey = s2t("visible");
        var artboardKey = s2t("artboard");
        var boardEntryLookup = {{}};
        var boardNameLookup = {{}};
        function languageFor(name) {{
          var normalized = String(name || "").replace(/^\\s+|\\s+$/g, "").toLowerCase();
          return tokenLookup.hasOwnProperty(normalized) ? tokenLookup[normalized] : "";
        }}
        function record(language, id, name, group, ownVisible, parentVisible, board, boardId) {{
          result.counts[language] = (result.counts[language] || 0) + 1;
          if (parentVisible && ownVisible) result.visibleCounts[language] = (result.visibleCounts[language] || 0) + 1;
          if (!parentVisible) result.hiddenParentCounts[language] = (result.hiddenParentCounts[language] || 0) + 1;
          var boardLabel = board || "画板外";
          var entryKey = boardId || "__outside__";
          if (!result.artboardsByLanguage[language]) {{
            result.artboardsByLanguage[language] = [];
            boardNameLookup[language] = {{}};
          }}
          if (!boardNameLookup[language].hasOwnProperty(boardLabel)) {{
            boardNameLookup[language][boardLabel] = true;
            result.artboardsByLanguage[language].push(boardLabel);
          }}
          if (!result.artboardEntriesByLanguage[language]) {{
            result.artboardEntriesByLanguage[language] = [];
            boardEntryLookup[language] = {{}};
          }}
          var boardEntry = boardEntryLookup[language][entryKey];
          if (boardEntry) boardEntry.count++;
          else {{
            boardEntry = {{key:entryKey, artboard:boardLabel, count:1}};
            boardEntryLookup[language][entryKey] = boardEntry;
            result.artboardEntriesByLanguage[language].push(boardEntry);
          }}
          if (!result.targetsByLanguage[language]) result.targetsByLanguage[language] = [];
          result.targetsByLanguage[language].push({{
            id:id, name:name, type:group ? "group" : "layer",
            artboard:boardLabel, visible:ownVisible
          }});
        }}
        var firstIndex = 1;
        try {{
          if (docDesc.hasKey(s2t("hasBackgroundLayer")) && docDesc.getBoolean(s2t("hasBackgroundLayer"))) firstIndex = 0;
        }} catch (backgroundError) {{}}
        var stack = [];
        for (var layerIndex = result.layerCount; layerIndex >= firstIndex; layerIndex--) {{
          var ref = new ActionReference();
          ref.putIndex(layerKey, layerIndex);
          var layerDesc;
          try {{ layerDesc = executeActionGet(ref); }} catch (readError) {{ continue; }}
          var section = layerDesc.hasKey(sectionKey) ? layerDesc.getEnumerationValue(sectionKey) : 0;
          if (section === sectionEnd) {{
            if (stack.length) stack.pop();
            continue;
          }}
          var group = section === sectionStart;
          var name = layerDesc.hasKey(nameKey) ? String(layerDesc.getString(nameKey)) : "";
          var id = layerDesc.hasKey(idKey) ? layerDesc.getInteger(idKey) : 0;
          var ownVisible = !layerDesc.hasKey(visibleKey) || layerDesc.getBoolean(visibleKey);
          var parent = stack.length ? stack[stack.length - 1] : null;
          var parentVisible = parent ? parent.effectiveVisible : true;
          var board = parent ? parent.board : "";
          var boardId = parent ? parent.boardId : "";
          if (group && (layerDesc.hasKey(stringIDToTypeID("artboardEnabled"))?layerDesc.getBoolean(stringIDToTypeID("artboardEnabled")):layerDesc.hasKey(artboardKey))) {{
            board = name || "(未命名画板)";
            boardId = String(id);
          }}
          var eligible = (group && (mode === "groups" || mode === "both")) || (!group && (mode === "layers" || mode === "both"));
          if (eligible) {{
            var language = languageFor(name);
            if (language) record(language, id, name, group, ownVisible, parentVisible, board, boardId);
            else if (result.unmatched.length < 100) result.unmatched.push(name || "(未命名图层)");
          }}
          if (group) stack.push({{effectiveVisible:parentVisible && ownVisible, board:board, boardId:boardId}});
        }}
        for (var duplicateLanguage in result.artboardEntriesByLanguage) {{
          if (!result.artboardEntriesByLanguage.hasOwnProperty(duplicateLanguage)) continue;
          var boardEntries = result.artboardEntriesByLanguage[duplicateLanguage];
          for (var duplicateIndex = 0; duplicateIndex < boardEntries.length; duplicateIndex++) {{
            if (boardEntries[duplicateIndex].count < 2) continue;
            if (!result.duplicatesByLanguage[duplicateLanguage]) result.duplicatesByLanguage[duplicateLanguage] = [];
            result.duplicatesByLanguage[duplicateLanguage].push({{
              artboard:boardEntries[duplicateIndex].artboard,
              count:boardEntries[duplicateIndex].count
            }});
            result.duplicateCount += boardEntries[duplicateIndex].count - 1;
          }}
        }}
        var visible = [];
        for (var key in result.counts) if ((result.visibleCounts[key] || 0) > 0) visible.push(key);
        if (visible.length === 1) result.current = visible[0];
        return encoded(result);
      }} catch (error) {{
        return encoded({{ok:false,error:"SCRIPT_ERROR",message:error.message,line:error.line || 0}});
      }}
    }})();
    """


def photoshop_scan_languages(params):
    tokens = [str(token).strip() for token in params.get("tokens", []) if str(token).strip()]
    mode = params.get("mode", "groups")
    if mode not in {"groups", "layers", "both"}:
        mode = "groups"
    if not tokens:
        raise RuntimeError("语言预设至少需要一个识别词条。")
    signature = hashlib.sha1(json.dumps({"mode": mode, "tokens": tokens}, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    try:
        return decode_adobe_result(run_adobe_script("PS", photoshop_scan_languages_script(tokens, mode, signature)))
    except RuntimeError as error:
        message = str(error)
        if "未检测到正在运行" in message or "没有打开文档" in message:
            raise
        # Older Photoshop builds can expose incomplete Action Manager descriptors.
        # Preserve the DOM implementation as a compatibility fallback for those builds.
        return photoshop_scan_languages_legacy(params)


def normalize_quick_switch_dimensions(value, default_mode="groups"):
    if default_mode not in {"groups", "layers", "both"}:
        default_mode = "groups"
    dimensions = []
    token_owners = {}
    for index, entry in enumerate(value or []):
        if not isinstance(entry, dict):
            continue
        dimension_id = str(entry.get("id") or f"dimension-{index + 1}").strip()
        name = str(entry.get("name") or f"分类 {index + 1}").strip()
        mode = str(entry.get("mode") or default_mode)
        if mode not in {"groups", "layers", "both"}:
            mode = default_mode
        tokens = []
        for raw_token in entry.get("tokens") or []:
            token = str(raw_token).strip()
            normalized = token.lower()
            if not token or normalized in [item.lower() for item in tokens]:
                continue
            if normalized in token_owners:
                raise RuntimeError(f"词条“{token}”同时存在于多个分类中，请保持词条唯一。")
            token_owners[normalized] = dimension_id
            tokens.append(token)
        if tokens:
            dimensions.append({"id": dimension_id, "name": name, "tokens": tokens, "mode": mode})
    if not dimensions:
        raise RuntimeError("快速切换预设至少需要一个分类和一个识别词条。")
    return dimensions


def photoshop_scan_quick_switch_script(dimensions, mode, signature):
    lookup = {}
    initial_dimensions = {}
    order = []
    group_scope_enabled = False
    layer_scope_enabled = False
    for dimension in dimensions:
        dimension_id = dimension["id"]
        dimension_mode = dimension.get("mode", mode)
        if dimension_mode not in {"groups", "layers", "both"}:
            dimension_mode = mode
        group_scope_enabled = group_scope_enabled or dimension_mode in {"groups", "both"}
        layer_scope_enabled = layer_scope_enabled or dimension_mode in {"layers", "both"}
        order.append(dimension_id)
        initial_dimensions[dimension_id] = {
            "id": dimension_id, "name": dimension["name"], "tokens": dimension["tokens"], "mode": dimension_mode,
            "counts": {}, "visibleCounts": {}, "hiddenParentCounts": {},
            "artboardsByToken": {}, "targetsByToken": {}, "artboardEntriesByToken": {},
            "duplicatesByToken": {}, "current": ""
        }
        for token in dimension["tokens"]:
            lookup[token.lower()] = {"dimensionId": dimension_id, "token": token, "mode": dimension_mode}
    return f"""
    (function() {{
      {result_helpers_js()}
      try {{
        if (!app.documents.length) return encoded({{ok:false,error:"NO_DOCUMENT",message:"Photoshop 当前没有打开文档。"}});
        var doc = app.activeDocument;
        var tokenLookup = {json.dumps(lookup, ensure_ascii=False)};
        var mode = {json.dumps(mode)};
        var result = {{
          ok:true, app:"PS", document:String(doc.name || ""),
          dimensions:{json.dumps(initial_dimensions, ensure_ascii=False)},
          dimensionOrder:{json.dumps(order, ensure_ascii=False)},
          duplicateCount:0, unmatched:[], documentId:0, layerCount:0,
          presetSignature:{json.dumps(signature)}
        }};
        var s2t = stringIDToTypeID;
        var docRef = new ActionReference();
        docRef.putEnumerated(s2t("document"), s2t("ordinal"), s2t("targetEnum"));
        var docDesc = executeActionGet(docRef);
        result.documentId = docDesc.getInteger(s2t("documentID"));
        result.layerCount = docDesc.getInteger(s2t("numberOfLayers"));
        var layerKey = s2t("layer"), sectionKey = s2t("layerSection");
        var sectionStart = s2t("layerSectionStart"), sectionEnd = s2t("layerSectionEnd");
        var nameKey = s2t("name"), idKey = s2t("layerID"), visibleKey = s2t("visible");
        var artboardKey = s2t("artboard"), boardEntryLookup = {{}}, boardNameLookup = {{}};
        function matchFor(name) {{
          var normalized = String(name || "").replace(/^\\s+|\\s+$/g, "").toLowerCase();
          return tokenLookup.hasOwnProperty(normalized) ? tokenLookup[normalized] : null;
        }}
        function eligibleFor(group, scope) {{
          return (group && (scope === "groups" || scope === "both")) || (!group && (scope === "layers" || scope === "both"));
        }}
        function record(match, id, name, group, ownVisible, parentVisible, board, boardId) {{
          var dimension = result.dimensions[match.dimensionId], token = match.token;
          dimension.counts[token] = (dimension.counts[token] || 0) + 1;
          if (parentVisible && ownVisible) dimension.visibleCounts[token] = (dimension.visibleCounts[token] || 0) + 1;
          if (!parentVisible) dimension.hiddenParentCounts[token] = (dimension.hiddenParentCounts[token] || 0) + 1;
          var boardLabel = board || "画板外", entryKey = boardId || "__outside__";
          var lookupKey = match.dimensionId + "::" + token;
          if (!dimension.artboardsByToken[token]) {{
            dimension.artboardsByToken[token] = [];
            boardNameLookup[lookupKey] = {{}};
          }}
          if (!boardNameLookup[lookupKey].hasOwnProperty(boardLabel)) {{
            boardNameLookup[lookupKey][boardLabel] = true;
            dimension.artboardsByToken[token].push(boardLabel);
          }}
          if (!dimension.artboardEntriesByToken[token]) {{
            dimension.artboardEntriesByToken[token] = [];
            boardEntryLookup[lookupKey] = {{}};
          }}
          var boardEntry = boardEntryLookup[lookupKey][entryKey];
          if (boardEntry) boardEntry.count++;
          else {{
            boardEntry = {{key:entryKey, artboard:boardLabel, count:1}};
            boardEntryLookup[lookupKey][entryKey] = boardEntry;
            dimension.artboardEntriesByToken[token].push(boardEntry);
          }}
          if (!dimension.targetsByToken[token]) dimension.targetsByToken[token] = [];
          dimension.targetsByToken[token].push({{
            id:id, name:name, type:group ? "group" : "layer", artboard:boardLabel, scopeKey:String(entryKey), visible:ownVisible
          }});
        }}
        var firstIndex = 1;
        try {{ if (docDesc.hasKey(s2t("hasBackgroundLayer")) && docDesc.getBoolean(s2t("hasBackgroundLayer"))) firstIndex = 0; }} catch (backgroundError) {{}}
        var stack = [];
        for (var layerIndex = result.layerCount; layerIndex >= firstIndex; layerIndex--) {{
          var ref = new ActionReference();
          ref.putIndex(layerKey, layerIndex);
          var layerDesc;
          try {{ layerDesc = executeActionGet(ref); }} catch (readError) {{ continue; }}
          var section = layerDesc.hasKey(sectionKey) ? layerDesc.getEnumerationValue(sectionKey) : 0;
          if (section === sectionEnd) {{ if (stack.length) stack.pop(); continue; }}
          var group = section === sectionStart;
          var name = layerDesc.hasKey(nameKey) ? String(layerDesc.getString(nameKey)) : "";
          var id = layerDesc.hasKey(idKey) ? layerDesc.getInteger(idKey) : 0;
          var ownVisible = !layerDesc.hasKey(visibleKey) || layerDesc.getBoolean(visibleKey);
          var parent = stack.length ? stack[stack.length - 1] : null;
          var parentVisible = parent ? parent.effectiveVisible : true;
          var board = parent ? parent.board : "", boardId = parent ? parent.boardId : "";
          if (group && (layerDesc.hasKey(stringIDToTypeID("artboardEnabled"))?layerDesc.getBoolean(stringIDToTypeID("artboardEnabled")):layerDesc.hasKey(artboardKey))) {{ board = name || "(未命名画板)"; boardId = String(id); }}
          var match = matchFor(name);
          var eligible = match
            ? eligibleFor(group, match.mode)
            : (group ? {str(group_scope_enabled).lower()} : {str(layer_scope_enabled).lower()});
          if (match && eligible) record(match, id, name, group, ownVisible, parentVisible, board, boardId);
          else if (!match && eligible && result.unmatched.length < 100) result.unmatched.push(name || "(未命名图层)");
          if (group) stack.push({{effectiveVisible:parentVisible && ownVisible, board:board, boardId:boardId}});
        }}
        for (var dimensionIndex = 0; dimensionIndex < result.dimensionOrder.length; dimensionIndex++) {{
          var dimension = result.dimensions[result.dimensionOrder[dimensionIndex]], visible = [];
          for (var token in dimension.artboardEntriesByToken) {{
            if (!dimension.artboardEntriesByToken.hasOwnProperty(token)) continue;
            var entries = dimension.artboardEntriesByToken[token];
            for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {{
              if (entries[entryIndex].count < 2) continue;
              if (!dimension.duplicatesByToken[token]) dimension.duplicatesByToken[token] = [];
              dimension.duplicatesByToken[token].push({{artboard:entries[entryIndex].artboard, count:entries[entryIndex].count}});
              result.duplicateCount += entries[entryIndex].count - 1;
            }}
          }}
          for (var visibleToken in dimension.counts) if ((dimension.visibleCounts[visibleToken] || 0) > 0) visible.push(visibleToken);
          if (visible.length === 1) dimension.current = visible[0];
        }}
        return encoded(result);
      }} catch (error) {{
        return encoded({{ok:false,error:"SCRIPT_ERROR",message:error.message,line:error.line || 0}});
      }}
    }})();
    """


def photoshop_scan_quick_switch(params):
    mode = params.get("mode", "groups")
    if mode not in {"groups", "layers", "both"}:
        mode = "groups"
    dimensions = normalize_quick_switch_dimensions(params.get("dimensions"), mode)
    signature = hashlib.sha1(json.dumps({"mode": mode, "dimensions": dimensions}, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    return decode_adobe_result(run_adobe_script("PS", photoshop_scan_quick_switch_script(dimensions, mode, signature)))


def photoshop_switch_quick_switch(params):
    from quick_switch_scope import scoped_targets
    dimension_id = str(params.get("dimensionId", ""))
    target = str(params.get("target", ""))
    cache = params.get("scanData") or {}
    dimension = (cache.get("dimensions") or {}).get(dimension_id) or {}
    targets = scoped_targets(dimension.get("targetsByToken") or {}, target, params.get("scopeKeys"))
    if not dimension_id or not target or not targets.get(target):
        raise RuntimeError("目标分类词条不存在，请重新扫描。")
    script = f"""
    (function() {{
      {result_helpers_js()}
      try {{
        if (!app.documents.length) return encoded({{ok:false,error:"CACHE_STALE",message:"Photoshop 当前没有打开文档。"}});
        var docRef = new ActionReference();
        docRef.putEnumerated(stringIDToTypeID("document"), stringIDToTypeID("ordinal"), stringIDToTypeID("targetEnum"));
        var docDesc = executeActionGet(docRef);
        if (docDesc.getInteger(stringIDToTypeID("documentID")) !== {int(cache.get("documentId", 0))}
            || docDesc.getInteger(stringIDToTypeID("numberOfLayers")) !== {int(cache.get("layerCount", 0))}) {{
          return encoded({{ok:false,error:"CACHE_STALE",message:"PSD 图层结构已变化，请重新扫描。"}});
        }}
        var targets = {json.dumps(targets, ensure_ascii=False)}, target = {json.dumps(target, ensure_ascii=False)}, changed = 0, staged = [], affectedIds = [];
        function setVisible(id, visible) {{
          var ref = new ActionReference(); ref.putIdentifier(stringIDToTypeID("layer"), id);
          var desc = new ActionDescriptor(), refs = new ActionList(); refs.putReference(ref);
          desc.putList(stringIDToTypeID("null"), refs);
          executeAction(stringIDToTypeID(visible ? "show" : "hide"), desc, DialogModes.NO);
        }}
        for (var token in targets) {{
          if (!targets.hasOwnProperty(token)) continue;
          for (var i = 0; i < targets[token].length; i++) {{
            var entry = targets[token][i], ref = new ActionReference();
            ref.putIdentifier(stringIDToTypeID("layer"), entry.id);
            var layerDesc;
            try {{ layerDesc = executeActionGet(ref); }} catch (readError) {{ return encoded({{ok:false,error:"CACHE_STALE",message:"PSD 图层结构已变化，请重新扫描。"}}); }}
            if (String(layerDesc.getString(stringIDToTypeID("name"))) !== String(entry.name)) return encoded({{ok:false,error:"CACHE_STALE",message:"PSD 图层名称已变化，请重新扫描。"}});
            var desired = token === target, current = layerDesc.getBoolean(stringIDToTypeID("visible"));
            staged.push({{id:entry.id,current:current,desired:desired}}); affectedIds.push(entry.id);
          }}
        }}
        try {{for(var si=0;si<staged.length;si++)if(staged[si].current!==staged[si].desired){{setVisible(staged[si].id,staged[si].desired);changed++;}}}}
        catch(switchError){{for(var ri=0;ri<staged.length;ri++)try{{setVisible(staged[ri].id,staged[ri].current);}}catch(restoreError){{throw new Error("切换失败且回滚失败，请检查文档。");}}throw switchError;}}
        return encoded({{ok:true,dimensionId:{json.dumps(dimension_id, ensure_ascii=False)},current:target,changed:changed,affectedIds:affectedIds}});
      }} catch (error) {{ return encoded({{ok:false,error:"SCRIPT_ERROR",message:error.message,line:error.line || 0}}); }}
    }})();
    """
    return decode_adobe_result(run_adobe_script("PS", script))


def photoshop_switch_language(params):
    target = str(params.get("target", ""))
    cache = params.get("scanData") or {}
    if not target or not cache.get("targetsByLanguage", {}).get(target):
        raise RuntimeError("目标语言不存在，请重新扫描。")
    script = f"""
    (function() {{
      {result_helpers_js()}
      try {{
        if (!app.documents.length) return encoded({{ok:false,error:"CACHE_STALE",message:"Photoshop 当前没有打开文档。"}});
        var docRef = new ActionReference();
        docRef.putEnumerated(stringIDToTypeID("document"), stringIDToTypeID("ordinal"), stringIDToTypeID("targetEnum"));
        var docDesc = executeActionGet(docRef);
        if (docDesc.getInteger(stringIDToTypeID("documentID")) !== {int(cache.get("documentId", 0))}
            || docDesc.getInteger(stringIDToTypeID("numberOfLayers")) !== {int(cache.get("layerCount", 0))}) {{
          return encoded({{ok:false,error:"CACHE_STALE",message:"PSD 图层结构已变化，请重新扫描。"}});
        }}
        var targets = {json.dumps(cache.get("targetsByLanguage", {}), ensure_ascii=False)};
        var target = {json.dumps(target, ensure_ascii=False)};
        var changed = 0;
        function setVisible(id, visible) {{
          var ref = new ActionReference();
          ref.putIdentifier(stringIDToTypeID("layer"), id);
          var desc = new ActionDescriptor();
          var refs = new ActionList();
          refs.putReference(ref);
          desc.putList(stringIDToTypeID("null"), refs);
          executeAction(stringIDToTypeID(visible ? "show" : "hide"), desc, DialogModes.NO);
        }}
        for (var language in targets) {{
          if (!targets.hasOwnProperty(language)) continue;
          for (var i = 0; i < targets[language].length; i++) {{
            var entry = targets[language][i];
            var ref = new ActionReference();
            ref.putIdentifier(stringIDToTypeID("layer"), entry.id);
            var layerDesc;
            try {{ layerDesc = executeActionGet(ref); }} catch (error) {{
              return encoded({{ok:false,error:"CACHE_STALE",message:"PSD 图层结构已变化，请重新扫描。"}});
            }}
            if (String(layerDesc.getString(stringIDToTypeID("name"))) !== String(entry.name)) {{
              return encoded({{ok:false,error:"CACHE_STALE",message:"PSD 图层名称已变化，请重新扫描。"}});
            }}
            var desired = language === target;
            var current = layerDesc.getBoolean(stringIDToTypeID("visible"));
            if (current !== desired) {{ setVisible(entry.id, desired); changed++; }}
          }}
        }}
        return encoded({{ok:true,current:target,changed:changed}});
      }} catch (error) {{
        return encoded({{ok:false,error:"SCRIPT_ERROR",message:error.message,line:error.line || 0}});
      }}
    }})();
    """
    return decode_adobe_result(run_adobe_script("PS", script))


import multilingual
import illustrator_translation
import batch_export
batch_export_run = batch_export.runner(run_adobe_script, result_helpers_js, decode_adobe_result)
multilingual_run = multilingual.script_runner(run_adobe_script, result_helpers_js, decode_adobe_result)
illustrator_translation_run = illustrator_translation.script_runner(run_adobe_script, result_helpers_js, decode_adobe_result)


def translation_runner(params):
    return illustrator_translation_run if illustrator_translation.application(params) == 'AI' else multilingual_run

HANDLERS = {
    "batchExport.scan": lambda params: batch_export.scan(params, batch_export_run),
    "batchExport.prepare": lambda params: batch_export.prepare(params, batch_export_run),
    "batchExport.item": lambda params: batch_export.export_item(params, batch_export_run),
    "multilingual.readWorkbook": multilingual.read_workbook,
    "multilingual.context": lambda params: translation_runner(params)('context', {}),
    "multilingual.scan": lambda params: multilingual.scan(params, translation_runner(params)),
    "multilingual.match": multilingual.match,
    "multilingual.prepare": lambda params: multilingual.prepare(params, multilingual_run),
    "multilingual.prepareTranslation": lambda params: multilingual.prepare_translation(params, translation_runner(params)),
    "multilingual.execute": lambda params: multilingual.execute(params, illustrator_translation.execute_runner(params, multilingual_run, illustrator_translation_run)),
    "multilingual.focus": lambda params: translation_runner(params)('focus', params),
    "illustrator.scanQuickSwitch": lambda params: illustrator_translation.quick_scan(params, illustrator_translation_run),
    "illustrator.switchQuickSwitch": lambda params: illustrator_translation_run('quickSwitch', params),
    "asset.inspect": inspect_asset,
    "thumbnail.generate": generate_thumbnail,
    "palette.extract": extract_palette,
    "adobe.place": adobe_place,
    "adobe.extract": adobe_extract,
    "adobe.readNames": adobe_read_names,
    "adobe.rename": adobe_rename,
    "photoshop.scanLanguages": photoshop_scan_languages,
    "photoshop.switchLanguage": photoshop_switch_language,
    "photoshop.scanQuickSwitch": photoshop_scan_quick_switch,
    "photoshop.switchQuickSwitch": photoshop_switch_quick_switch,
    "image.autoTag": auto_tag_images,
}


def handle(request):
    request_id = str(request.get("id", ""))
    method = request.get("method")
    handler = HANDLERS.get(method)
    if not request_id or handler is None:
        return failure(request_id, "INVALID_REQUEST", "未知或不完整的后端请求。", recoverable=False)
    try:
        return {"id": request_id, "ok": True, "result": handler(request.get("params") or {})}
    except NotImplementedError as error:
        return failure(request_id, "CAPABILITY_PENDING", str(error))
    except Exception as error:
        return failure(
            request_id,
            "BACKEND_ERROR",
            str(error),
            traceback.format_exc(limit=8),
        )


def main():
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            emit(handle(request))
        except Exception as error:
            emit(failure("", "INVALID_JSON", str(error), recoverable=False))


if __name__ == "__main__":
    main()
