import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

sys.path.insert(0, str(Path(__file__).parent))

import nivo_backend as backend


class BackendPathTests(unittest.TestCase):
    def test_photoshop_dispatch_marks_javascript_as_method_without_reading_property(self):
        class Dispatch:
            _FlagAsMethod = Mock()

            @property
            def DoJavaScript(self):
                raise AssertionError("Property access prematurely invokes Photoshop")

        app = Dispatch()
        self.assertIs(backend.prepare_photoshop_dispatch(app), app)
        app._FlagAsMethod.assert_called_once_with("DoJavaScript")
        typed = object()
        self.assertIs(backend.prepare_photoshop_dispatch(typed), typed)

    def test_photoshop_dispatch_retries_only_when_com_is_busy(self):
        error = RuntimeError("busy")
        error.hresult = -2147417846
        app = Mock()
        app._FlagAsMethod.side_effect = [error, None]
        with patch.object(backend.time, "sleep"):
            self.assertIs(backend.prepare_photoshop_dispatch(app), app)
        self.assertEqual(app._FlagAsMethod.call_args_list, [call("DoJavaScript"), call("DoJavaScript")])

    def test_promotional_poster_skips_white_intro_and_black_outro(self):
        import cv2
        import numpy as np
        from PIL import Image

        with tempfile.TemporaryDirectory() as root:
            source = str(Path(root) / "demo.mp4")
            writer = cv2.VideoWriter(source, cv2.VideoWriter_fourcc(*"mp4v"), 10, (160, 90))
            self.assertTrue(writer.isOpened())
            intro = np.full((90, 160, 3), 255, dtype=np.uint8)
            outro = np.zeros_like(intro)
            scene = intro.copy()
            scene[18:72, 32:128] = (50, 90, 190)
            try:
                for frame in [intro] * 20 + [scene] * 20 + [outro] * 20:
                    writer.write(frame)
            finally:
                writer.release()
            old = backend.generate_thumbnail({"path": source, "size": 160})
            new = backend.generate_thumbnail({"path": source, "size": 160, "videoPoster": True})
            self.assertNotEqual(old["path"], new["path"])
            with Image.open(old["path"]) as preview:
                self.assertGreater(min(preview.getpixel((80, 45))[:3]), 240)
            with Image.open(new["path"]) as preview:
                self.assertLess(min(preview.getpixel((80, 45))[:3]), 100)
            for frame in (intro, outro, np.full_like(intro, 120)):
                self.assertIsNone(backend._video_poster_score(frame, cv2))

    def test_extract_palette_returns_dominant_colors_and_dimensions(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as root:
            source = os.path.join(root, "palette.png")
            output = os.path.join(root, "palette.thumb.png")
            image = Image.new("RGB", (120, 60), "#E63946")
            image.paste("#1D3557", (0, 0, 40, 60))
            image.save(source)
            result = backend.extract_palette({"path": source, "output": output, "count": 4})
            self.assertEqual((result["width"], result["height"]), (120, 60))
            self.assertIn("#E63946", result["colors"])
            self.assertIn("#1D3557", result["colors"])
            self.assertEqual([len(channel) for channel in result["histogram"]], [256, 256, 256])
            self.assertTrue(all(sum(channel) > 0 for channel in result["histogram"]))

    def test_extract_palette_reads_svg_vector_colors_without_rasterizer(self):
        with tempfile.TemporaryDirectory() as root:
            source = os.path.join(root, "palette.svg")
            Path(source).write_text("""<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120">
              <style>:root { --brand: #E63946; } .accent { fill: rgb(29, 53, 87); stroke: #A8DADC; }</style>
              <defs><linearGradient id="g"><stop stop-color="#F1FAEE"/><stop offset="1" style="stop-color:#457B9D"/></linearGradient></defs>
              <rect width="80" height="120" fill="var(--brand)"/>
              <path class="accent" fill="none" d="M0 0h20v20z"/>
              <circle fill="url(#g)" stroke="transparent" cx="120" cy="60" r="40"/>
            </svg>""", encoding="utf-8")
            result = backend.extract_palette({"path": source, "count": 8})
            self.assertEqual((result["width"], result["height"]), (240, 120))
            self.assertEqual(set(result["colors"]), {"#E63946", "#1D3557", "#A8DADC", "#F1FAEE", "#457B9D"})
            self.assertEqual([len(channel) for channel in result["histogram"]], [256, 256, 256])

    def test_strip_export_extension(self):
        self.assertEqual(backend.strip_export_extension("hero.png", [".png"]), "hero")
        self.assertEqual(backend.strip_export_extension("logo.svg", [".png", ".svg"]), "logo")
        self.assertEqual(backend.strip_export_extension("asset", [".png"]), "asset")

    def test_safe_asset_base_creates_directory_inside_library(self):
        with tempfile.TemporaryDirectory() as root:
            target = os.path.join(root, "品牌")
            base = backend.safe_asset_base(target, "hero", root)
            self.assertTrue(os.path.isdir(target))
            self.assertEqual(base, os.path.join(target, "hero"))

    def test_safe_asset_base_rejects_outside_library(self):
        with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as outside:
            with self.assertRaisesRegex(RuntimeError, "目标目录必须位于当前素材库内"):
                backend.safe_asset_base(outside, "hero", root)

    def test_unique_export_base_skips_existing_files(self):
        with tempfile.TemporaryDirectory() as root:
            base = os.path.join(root, "hero")
            Path(base + ".png").write_text("png", encoding="utf-8")
            self.assertEqual(backend.unique_export_base(base, [".png"]), base + " (1)")

    def test_adobe_place_rejects_unsupported_format_before_com(self):
        with tempfile.TemporaryDirectory() as root:
            audio = os.path.join(root, "sound.mp3")
            Path(audio).write_text("audio", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "不支持置入 Illustrator"):
                backend.adobe_place({"path": audio, "app": "AI"})

    def test_illustrator_png_place_script_uses_placed_item_without_fallback(self):
        script = backend.illustrator_place_script("C:/assets/logo.png")
        self.assertIn("doc.placedItems.add()", script)
        self.assertIn("placed.file = file", script)
        self.assertNotIn("app.open(file)", script)
        self.assertNotIn("app.copy", script)
        self.assertNotIn("app.paste", script)

    def test_illustrator_svg_place_script_opens_and_copies_without_direct_place(self):
        script = backend.illustrator_place_script("C:/assets/logo.svg")
        self.assertNotIn("doc.placedItems.add()", script)
        self.assertNotIn("placed.file = file", script)
        self.assertIn("app.open(file)", script)
        self.assertIn("app.copy", script)
        self.assertIn("app.paste", script)
        self.assertIn('app.executeMenuCommand("group")', script)
        self.assertIn("selectall", script)
        self.assertIn("doc.activate()", script)
        self.assertNotIn("app.activeDocument = doc", script)

    def test_illustrator_ai_place_script_uses_placed_item_without_fallback(self):
        script = backend.illustrator_place_script("C:/assets/logo.ai")
        self.assertIn("doc.placedItems.add()", script)
        self.assertIn("placed.file = file", script)
        self.assertNotIn("app.open(file)", script)
        self.assertNotIn("app.copy", script)
        self.assertNotIn("app.paste", script)
    def test_adobe_english_no_document_error_is_localized(self):
        with self.assertRaisesRegex(RuntimeError, "没有打开文档"):
            backend.ensure_adobe_success("ERROR:there is no document")

    def test_photoshop_language_scan_uses_single_action_manager_pass(self):
        script = backend.photoshop_scan_languages_script(["中文", "English"], "both", "signature")
        self.assertIn('ref.putIndex(layerKey, layerIndex)', script)
        self.assertIn('layerDesc.hasKey(artboardKey)', script)
        self.assertIn('tokenLookup.hasOwnProperty(normalized)', script)
        self.assertNotIn('walk(doc.layers', script)
        self.assertNotIn('isArtboard(layer)', script)

    def test_quick_switch_normalizes_multiple_independent_dimensions(self):
        dimensions = backend.normalize_quick_switch_dimensions([
            {"id": "model", "name": "型号", "tokens": ["IC-A", "IC-B"], "mode": "layers"},
            {"id": "language", "name": "语种", "tokens": ["EN", "DE", "FR"], "mode": "groups"},
        ])
        self.assertEqual([dimension["id"] for dimension in dimensions], ["model", "language"])
        self.assertEqual(dimensions[0]["tokens"], ["IC-A", "IC-B"])
        self.assertEqual([dimension["mode"] for dimension in dimensions], ["layers", "groups"])

    def test_quick_switch_rejects_a_token_shared_by_dimensions(self):
        with self.assertRaisesRegex(RuntimeError, "同时存在于多个分类"):
            backend.normalize_quick_switch_dimensions([
                {"id": "model", "name": "型号", "tokens": ["A"]},
                {"id": "language", "name": "语种", "tokens": ["a"]},
            ])

    def test_quick_switch_script_scans_all_dimensions_in_one_pass(self):
        dimensions = [
            {"id": "model", "name": "型号", "tokens": ["IC-A", "IC-B"], "mode": "layers"},
            {"id": "language", "name": "语种", "tokens": ["EN", "DE"], "mode": "groups"},
        ]
        script = backend.photoshop_scan_quick_switch_script(dimensions, "groups", "signature")
        self.assertIn('result.dimensions[match.dimensionId]', script)
        self.assertIn('eligibleFor(group, match.mode)', script)
        self.assertIn('"mode": "layers"', script)
        self.assertIn('"mode": "groups"', script)
        self.assertIn('ref.putIndex(layerKey, layerIndex)', script)
        self.assertEqual(script.count('for (var layerIndex ='), 1)


    def test_generate_thumbnail_for_pdf_and_pdf_compatible_ai(self):
        try:
            import fitz
            from PIL import Image
        except ImportError:
            self.skipTest("PyMuPDF/Pillow not installed")
        with tempfile.TemporaryDirectory() as root:
            pdf_path = os.path.join(root, "reference.pdf")
            document = fitz.open()
            page = document.new_page(width=360, height=480)
            page.insert_text((48, 72), "Nivo PDF Preview", fontsize=24)
            page.draw_rect((48, 110, 312, 360), color=(0.70, 0.50, 0.18), fill=(0.96, 0.92, 0.82))
            document.save(pdf_path)
            document.close()
            ai_path = os.path.join(root, "compatible.ai")
            Path(ai_path).write_bytes(Path(pdf_path).read_bytes())

            for source in (pdf_path, ai_path):
                output = source + ".electron.thumb.png"
                result = backend.generate_thumbnail({"path": source, "output": output, "size": 320})
                self.assertTrue(os.path.isfile(result["path"]))
                with Image.open(output) as preview:
                    self.assertLessEqual(max(preview.size), 320)
                    self.assertGreater(min(preview.size), 0)


    def test_auto_tag_converts_png_to_jpg_and_writes_dc_subject(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as root:
            source = Path(root) / "transparent.png"
            Image.new("RGBA", (16, 12), (255, 0, 0, 128)).save(source)
            result = backend.auto_tag_images({"paths": [str(source)]})
            self.assertEqual(result["succeeded"], 1)
            self.assertEqual(result["converted"], 1)
            output = Path(result["results"][0]["output"])
            self.assertEqual(output.suffix, ".jpg")
            self.assertEqual(output.name, "transparent.jpg")
            self.assertTrue(output.is_file())
            packet = backend._jpeg_xmp_packet(output.read_bytes()).decode("utf-8")
            self.assertIn("dc:subject", packet)
            self.assertIn("contains-synthetic-performer", packet)

    def test_auto_tag_preserves_existing_jpeg_subject_and_is_idempotent(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as root:
            source = Path(root) / "photo.jpg"
            Image.new("RGB", (10, 10), "navy").save(source)
            original = source.read_bytes()
            packet = backend._xmp_packet_with_subject(b"", "existing-keyword")
            source.write_bytes(backend._jpeg_with_xmp(original, packet))
            backend.auto_tag_images({"paths": [str(source)], "filenameSuffix": ""})
            backend.auto_tag_images({"paths": [str(source)], "filenameSuffix": ""})
            updated = backend._jpeg_xmp_packet(source.read_bytes()).decode("utf-8")
            self.assertIn("existing-keyword", updated)
            self.assertEqual(updated.count("contains-synthetic-performer"), 1)

    def test_auto_tag_supports_custom_keyword_and_output_directory(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as root:
            source_directory = Path(root) / "source"
            output_directory = Path(root) / "output"
            source_directory.mkdir()
            output_directory.mkdir()
            source = source_directory / "campaign.png"
            Image.new("RGB", (12, 8), "orange").save(source)
            result = backend.auto_tag_images({
                "paths": [str(source)],
                "keyword": "custom-synthetic-keyword",
                "filenameSuffix": "-reviewed",
                "outputDirectory": str(output_directory),
            })
            output = Path(result["results"][0]["output"])
            self.assertEqual(output.parent, output_directory)
            self.assertEqual(output.name, "campaign-reviewed.jpg")
            self.assertEqual(result["outputDirectory"], str(output_directory))
            self.assertEqual(result["filenameSuffix"], "-reviewed")
            packet = backend._jpeg_xmp_packet(output.read_bytes()).decode("utf-8")
            self.assertIn("custom-synthetic-keyword", packet)

    def test_auto_tag_deduplicates_subjects_and_can_clear_existing_values(self):
        packet = f'''<x:xmpmeta xmlns:x="{backend.XMP_NS}" xmlns:rdf="{backend.RDF_NS}" xmlns:dc="{backend.DC_NS}">
<rdf:RDF><rdf:Description><dc:subject><rdf:Bag>
<rdf:li>existing</rdf:li><rdf:li>existing</rdf:li><rdf:li>target</rdf:li>
</rdf:Bag></dc:subject></rdf:Description></rdf:RDF></x:xmpmeta>'''.encode("utf-8")
        preserved = backend._xmp_packet_with_subject(packet, "target").decode("utf-8")
        self.assertEqual(preserved.count(">existing<"), 1)
        self.assertEqual(preserved.count(">target<"), 1)
        cleared = backend._xmp_packet_with_subject(packet, "target", True).decode("utf-8")
        self.assertNotIn(">existing<", cleared)
        self.assertEqual(cleared.count(">target<"), 1)

    def test_inspect_asset_reports_detailed_gif_metadata(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as root:
            source = Path(root) / "animated.gif"
            frames = [Image.new("RGBA", (24, 12), color) for color in ("red", "green", "blue")]
            frames[0].save(source, save_all=True, append_images=frames[1:], duration=[100, 200, 300], loop=0, transparency=0)
            result = backend.inspect_asset({"path": str(source)})
            self.assertEqual((result["width"], result["height"]), (24, 12))
            self.assertEqual(result["aspectRatio"], "2:1")
            self.assertEqual(result["frameCount"], 3)
            self.assertEqual(result["durationMs"], 600)
            self.assertEqual(result["frameRate"], 5.0)
            self.assertEqual((result["frameDelayMinMs"], result["frameDelayMaxMs"]), (100, 300))
            self.assertEqual(result["loopCount"], 0)
            self.assertTrue(result["transparent"])

if __name__ == "__main__":
    unittest.main()
